import * as tls from 'tls';
import { createHash } from 'crypto';

interface Server { host: string; port: number; }

function hash256(data: Buffer): Buffer {
  return createHash('sha256').update(createHash('sha256').update(data).digest()).digest();
}

function verifyHeader(headerHex: string): Buffer {
  if (!/^[0-9a-f]{160}$/i.test(headerHex)) throw new Error('Electrum returned an invalid Bitcoin header');
  const header = Buffer.from(headerHex, 'hex');
  const bits = header.readUInt32LE(72);
  const exponent = bits >>> 24;
  const mantissa = bits & 0x007fffff;
  if ((bits & 0x00800000) !== 0 || exponent < 3 || exponent > 32 || !mantissa) throw new Error('Electrum returned invalid proof-of-work bits');
  const target = BigInt(mantissa) << BigInt(8 * (exponent - 3));
  const digest = hash256(header);
  const hashValue = BigInt('0x' + Buffer.from(digest).reverse().toString('hex'));
  if (hashValue > target) throw new Error('Electrum block header fails proof of work');
  return header.subarray(36, 68);
}

function verifyMerkle(txid: string, proof: any, headerHex: string): boolean {
  if (!proof || !Array.isArray(proof.merkle) || proof.merkle.length > 32
    || !Number.isSafeInteger(proof.pos) || proof.pos < 0 || proof.pos > 0xffffffff) return false;
  let hash = Buffer.from(txid, 'hex').reverse();
  let position = proof.pos;
  for (const siblingHex of proof.merkle) {
    if (!/^[0-9a-f]{64}$/i.test(siblingHex)) return false;
    const sibling = Buffer.from(siblingHex, 'hex').reverse();
    hash = hash256((position & 1) ? Buffer.concat([sibling, hash]) : Buffer.concat([hash, sibling]));
    position = Math.floor(position / 2);
  }
  const root = verifyHeader(headerHex);
  return hash.equals(root);
}

function parseServer(value: string): Server {
  const match = /^ssl:\/\/([^/:]+):(\d{1,5})$/.exec(String(value || '').trim());
  if (!match) throw new Error('Electrum servers must use ssl://host:port');
  const port = Number(match[2]);
  if (port < 1 || port > 65535) throw new Error('Invalid Electrum server port');
  return { host: match[1], port };
}

async function discoverSslPeers(seed: Server): Promise<string[]> {
  const peers = await call(seed, 'server.peers.subscribe', []);
  if (!Array.isArray(peers)) return [];
  const endpoints = [];
  for (const peer of peers) {
    if (!Array.isArray(peer) || !Array.isArray(peer[2])) continue;
    const ssl = peer[2].find((feature: unknown) => typeof feature === 'string' && /^s\d{1,5}$/.test(feature));
    const host = typeof peer[1] === 'string' && peer[1] ? peer[1] : peer[0];
    if (!ssl || typeof host !== 'string' || host.length > 253
      || !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)) continue;
    const port = Number(ssl.slice(1));
    if (port > 0 && port <= 65535) endpoints.push(`ssl://${host}:${port}`);
  }
  return endpoints.slice(0, 32);
}

function call(server: Server, method: string, params: any[]): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: server.host, port: server.port, servername: server.host, rejectUnauthorized: true });
    let buffer = '';
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('Electrum request timed out')); }, 10000);
    socket.once('secureConnect', () => socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      if (buffer.length > 2 * 1024 * 1024) {
        clearTimeout(timer);
        socket.destroy();
        reject(new Error('Electrum response exceeded the 2 MiB limit'));
        return;
      }
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      try {
        const response = JSON.parse(buffer.slice(0, newline));
        clearTimeout(timer);
        socket.end();
        if (response.error) reject(new Error(String(response.error.message || 'Electrum request failed')));
        else resolve(response.result);
      } catch (error) { clearTimeout(timer); socket.destroy(); reject(error); }
    });
    socket.once('error', error => { clearTimeout(timer); reject(error); });
    socket.once('close', () => clearTimeout(timer));
  });
}

export async function queryElectrumDepositHistory(args: { servers: string[]; scriptHex: string; maturity: number }) {
  if (!/^0020[0-9a-f]{64}$/i.test(args.scriptHex)) throw new Error('Invalid Bitcoin deposit output script');
  if (!Number.isSafeInteger(args.maturity) || args.maturity < 1 || args.maturity > 1_000_000) throw new Error('Invalid Bitcoin confirmation threshold');
  if (!Array.isArray(args.servers) || args.servers.length > 32) throw new Error('Invalid Electrum server list');
  const scriptHash = createHash('sha256').update(Buffer.from(args.scriptHex, 'hex')).digest().reverse().toString('hex');
  let lastError: any;
  const pending = [...args.servers];
  if (pending.length) {
    try {
      const peers = await discoverSslPeers(parseServer(pending[0]));
      for (const endpoint of peers) if (!pending.includes(endpoint)) pending.push(endpoint);
    } catch { /* A seed may not support peer discovery; configured servers still work. */ }
  }
  const attempted = new Set<string>();
  for (let index = 0; index < pending.length && index < 64; index++) {
    const value = pending[index];
    if (attempted.has(value)) continue;
    attempted.add(value);
    try {
      const server = parseServer(value);
      const version = await call(server, 'server.version', ['Fastcoin Wallet', '1.4']);
      if (!version) throw new Error('Electrum server did not return a version');
      const tip = await call(server, 'blockchain.headers.subscribe', []);
      const height = Number(tip?.height);
      if (!Number.isSafeInteger(height) || height < 0) throw new Error('Electrum server returned an invalid header height');
      const history = await call(server, 'blockchain.scripthash.get_history', [scriptHash]);
      if (!Array.isArray(history) || history.length > 10000) throw new Error('Electrum server returned invalid script history');
      const candidates: any[] = [];
      const seenTransactions = new Set<string>();
      for (const item of history) {
        if (!item || !/^[0-9a-f]{64}$/i.test(item.tx_hash) || !Number.isSafeInteger(item.height)) continue;
        if (seenTransactions.has(item.tx_hash.toLowerCase())) continue;
        seenTransactions.add(item.tx_hash.toLowerCase());
        const tx = await call(server, 'blockchain.transaction.get', [item.tx_hash, true]);
        if (!tx || String(tx.txid || '').toLowerCase() !== item.tx_hash.toLowerCase()) continue;
        let proofVerified = false;
        if (item.height > 0) {
          const [proof, header] = await Promise.all([
            call(server, 'blockchain.transaction.get_merkle', [item.tx_hash, item.height]),
            call(server, 'blockchain.block.header', [item.height])
          ]);
          proofVerified = verifyMerkle(item.tx_hash, proof, header);
        }
        const outputs = Array.isArray(tx?.vout) ? tx.vout : [];
        outputs.forEach((output: any, vout: number) => {
          const script = output?.scriptPubKey?.hex;
          const satoshis = Math.round(Number(output?.value) * 100000000);
          if (String(script).toLowerCase() !== args.scriptHex.toLowerCase() || !Number.isSafeInteger(satoshis) || satoshis <= 0) return;
          const confirmations = item.height > 0 ? Math.max(0, height - item.height + 1) : 0;
          candidates.push({ txid: item.tx_hash.toLowerCase(), txid_display: item.tx_hash.toLowerCase(), vout,
            output_value_satoshis: String(satoshis), confirmations, required_confirmations: args.maturity,
            bitcoin_height: Math.max(0, item.height), unconfirmed: item.height <= 0,
            claimable: proofVerified && confirmations >= args.maturity, proof_verified: proofVerified,
            bitcoinStatus: proofVerified ? 'verified' : 'evidence_unavailable' });
        });
      }
      return { candidates, revision: `${height}:${history.length}`, requiredConfirmations: args.maturity };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(lastError?.message || 'No configured Electrum server is available');
}
