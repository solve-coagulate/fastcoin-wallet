import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { timeout } from 'rxjs/operators';
import { AppSettingsService } from './app-settings.service';
import { DesktopService } from './desktop.service';
import { FastcoinAddressService } from './fastcoin-address.service';
import { environment } from '../../environments/environment';

export type FastcoinBitcoinNetwork = 'mainnet' | 'regtest' | 'testnet4';
export interface FastcoinCandidateCursor { historyOffset: number; historyOutputOffset: number; }
export interface FastcoinCandidatePage {
  candidates: any[];
  next: FastcoinCandidateCursor;
  hasMore: boolean;
  requiredConfirmations: number;
  revision: string;
}

@Injectable({ providedIn: 'root' })
export class FastcoinElectrumService {
  constructor(private http: HttpClient, private settings: AppSettingsService, private desktop: DesktopService,
    private addresses: FastcoinAddressService) {}

  static normalizeEndpoint(value: string): string {
    const endpoint = new URL(value);
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error('Enter a Bitcoin Electrum service HTTP or HTTPS base URL without credentials, a query, or a fragment.');
    }
    return endpoint.href.replace(/\/$/, '');
  }

  get endpoint(): string { return this.settings.settings.bitcoinElectrumAPI || ''; }

  private async get(path: string, endpoint = this.endpoint): Promise<any> {
    if (this.settings.settings.serverName === 'offline') throw new Error('Bitcoin discovery is unavailable while Offline Mode is enabled');
    if (!endpoint) throw new Error('Set the Bitcoin Electrum service URL in Server Settings.');
    const text = await this.http.get(FastcoinElectrumService.normalizeEndpoint(endpoint) + path, { responseType: 'text' })
      .pipe(timeout(15000)).toPromise();
    if (typeof text !== 'string' || text.length > 524288) throw new Error('Bitcoin Electrum response exceeded the 512 KiB limit');
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') throw new Error('Bitcoin provider returned an invalid response');
    return data;
  }

  private fromHex(hex: string): Uint8Array {
    if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error('Bitcoin provider returned malformed proof data');
    return new Uint8Array((hex.match(/.{2}/g) || []).map(byte => parseInt(byte, 16)));
  }

  private async hash256(data: Uint8Array): Promise<Uint8Array> {
    const first = await crypto.subtle.digest('SHA-256', data);
    return new Uint8Array(await crypto.subtle.digest('SHA-256', first));
  }

  private reverse(bytes: Uint8Array): Uint8Array { return new Uint8Array(Array.from(bytes).reverse()); }

  private async verifyEsploraInclusion(txid: string, height: number, base: string): Promise<boolean> {
    const proof = await this.get(`/tx/${txid}/merkle-proof`, base);
    if (!proof || proof.block_height !== height || !Array.isArray(proof.merkle)
      || !Number.isSafeInteger(proof.pos) || proof.pos < 0 || proof.pos > 0xffffffff || proof.merkle.length > 32
      || proof.merkle.some(item => typeof item !== 'string' || !/^[0-9a-f]{64}$/i.test(item))) return false;
    const blockHash = await this.http.get(FastcoinElectrumService.normalizeEndpoint(base) + `/block-height/${height}`,
      { responseType: 'text' }).pipe(timeout(15000)).toPromise();
    if (!/^[0-9a-f]{64}$/i.test(blockHash)) return false;
    const headerHex = await this.http.get(FastcoinElectrumService.normalizeEndpoint(base) + `/block/${blockHash}/header`,
      { responseType: 'text' }).pipe(timeout(15000)).toPromise();
    if (!/^[0-9a-f]{160}$/i.test(headerHex)) return false;
    const header = this.fromHex(headerHex);
    const computedBlockHash = Array.from(this.reverse(await this.hash256(header)))
      .map(x => x.toString(16).padStart(2, '0')).join('');
    if (computedBlockHash.toLowerCase() !== String(blockHash).toLowerCase()) return false;
    const bits = header[72] | (header[73] << 8) | (header[74] << 16) | (header[75] << 24);
    const exponent = bits >>> 24;
    const mantissa = bits & 0x007fffff;
    if ((bits & 0x00800000) || exponent < 3 || exponent > 32 || !mantissa) return false;
    const target = BigInt(mantissa) << BigInt(8 * (exponent - 3));
    const pow = await this.hash256(header);
    const hashValue = BigInt('0x' + Array.from(this.reverse(pow)).map(x => x.toString(16).padStart(2, '0')).join(''));
    if (hashValue > target) return false;
    let root = this.reverse(this.fromHex(txid));
    let position = proof.pos;
    for (const siblingHex of proof.merkle) {
      const sibling = this.reverse(this.fromHex(siblingHex));
      const pair = new Uint8Array(64);
      pair.set(position & 1 ? sibling : root, 0);
      pair.set(position & 1 ? root : sibling, 32);
      root = await this.hash256(pair);
      position = Math.floor(position / 2);
    }
    return Array.from(root).join(',') === Array.from(header.slice(36, 68)).join(',');
  }

  async candidates(publicKey: string, cursor: FastcoinCandidateCursor, network: FastcoinBitcoinNetwork,
                   expectedMaturity?: number): Promise<FastcoinCandidatePage> {
    if (!/^[0-9a-f]{64}$/i.test(publicKey)) throw new Error('Invalid FAST account public key');
    const maturity = expectedMaturity || 6;
    if (!Number.isSafeInteger(maturity) || maturity < 1 || maturity > 1_000_000) throw new Error('Invalid Bitcoin confirmation threshold');
    if (environment.desktop) {
      const servers = String(this.settings.settings.bitcoinElectrumServers || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      const result = await this.desktop.invoke('fastcoin-electrum-history', { servers, scriptHex: `0020${publicKey.toLowerCase()}`, maturity });
      if (!result) throw new Error('Native Electrum transport is unavailable');
      return { candidates: result.candidates || [], next: { historyOffset: 0, historyOutputOffset: 0 }, hasMore: false,
        requiredConfirmations: maturity, revision: result.revision || String(Date.now()) };
    }
    const address = await this.addresses.depositAddress(publicKey, network);
    const base = this.endpoint || (network === 'mainnet' ? 'https://mempool.space/api'
      : network === 'testnet4' ? 'https://mempool.space/testnet4/api' : '');
    if (!base) throw new Error('Configure an HTTPS Bitcoin provider for regtest');
    const data = [];
    let page = await this.get(`/address/${encodeURIComponent(address)}/txs`, base);
    if (!Array.isArray(page) || page.length > 25) throw new Error('Bitcoin provider returned an invalid transaction history');
    data.push(...page);
    let pages = 1;
    while (page.length === 25) {
      if (++pages > 128) throw new Error('Reached the bounded Bitcoin history scan limit');
      const last = page[page.length - 1];
      if (!last || !/^[0-9a-f]{64}$/i.test(last.txid || '')) throw new Error('Bitcoin provider returned an invalid transaction cursor');
      page = await this.get(`/address/${encodeURIComponent(address)}/txs/chain/${last.txid}`, base);
      if (!Array.isArray(page) || page.length > 25) throw new Error('Bitcoin provider returned an invalid transaction history');
      data.push(...page);
    }
    const tipText = await this.http.get(FastcoinElectrumService.normalizeEndpoint(base) + '/blocks/tip/height',
      { responseType: 'text' }).pipe(timeout(15000)).toPromise();
    const tipHeight = Number(tipText);
    if (!Number.isSafeInteger(tipHeight) || tipHeight < 0) throw new Error('Bitcoin provider returned an invalid tip height');
    const candidates = [];
    for (const tx of data) {
      if (!tx || !/^[0-9a-f]{64}$/i.test(tx.txid || '') || !Array.isArray(tx.vout)) continue;
      const confirmed = tx.status?.confirmed === true;
      const height = confirmed ? Number(tx.status.block_height) : 0;
      if (confirmed && (!Number.isSafeInteger(height) || height < 0 || height > tipHeight)) continue;
      const confirmations = confirmed ? Math.max(0, tipHeight - height + 1) : 0;
      const proofVerified = confirmed ? await this.verifyEsploraInclusion(tx.txid, height, base) : false;
      tx.vout.forEach((output, vout) => {
        if (output.scriptpubkey?.toLowerCase() !== `0020${publicKey.toLowerCase()}` || !Number.isSafeInteger(output.value) || output.value <= 0) return;
        candidates.push({ txid: tx.txid.toLowerCase(), txid_display: tx.txid.toLowerCase(), vout,
          output_value_satoshis: String(output.value), confirmations, bitcoin_height: height,
          required_confirmations: maturity, unconfirmed: !confirmed,
          claimable: proofVerified && confirmations >= maturity, proof_verified: proofVerified,
          bitcoinStatus: proofVerified ? 'verified' : confirmed ? 'evidence_unavailable' : 'unconfirmed' });
      });
    }
    return { candidates, next: { historyOffset: 0, historyOutputOffset: 0 }, hasMore: false,
      requiredConfirmations: maturity, revision: `${Date.now()}:${candidates.length}` };
  }
}
