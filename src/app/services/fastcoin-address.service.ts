import { Injectable } from '@angular/core';
import { UtilService } from './util.service';

/** Fastcoin account and prototype Bitcoin deposit address codecs. */
@Injectable()
export class FastcoinAddressService {
  constructor(private util: UtilService) {}

  fromPublicKey(publicKey: Uint8Array): string {
    return this.util.account.getPublicAccountID(publicKey, 'fast');
  }
  fromPublicKeyHex(publicKeyHex: string): string {
    if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) throw new Error('Expected a 32-byte public key');
    return this.fromPublicKey(this.util.hex.toUint8(publicKeyHex));
  }

  decode(address: string): string {
    if (typeof address !== 'string' || !address.startsWith('fast_')) throw new Error('Invalid Fastcoin address');
    return this.util.account.getAccountPublicKey(address.replace(/^fast_/, 'nano_')).toUpperCase();
  }

  isValid(address: string): boolean {
    try { this.decode(address); return true; } catch (_) { return false; }
  }

  toTransport(publicKeyHex: string): string {
    if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) throw new Error('Expected a 32-byte public key');
    return this.util.account.getPublicAccountID(this.util.hex.toUint8(publicKeyHex), 'nano');
  }

  async depositAddress(publicKeyHex: string, network: 'mainnet'|'regtest'|'testnet4'): Promise<string> {
    if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) throw new Error('Public key must be 32-byte hex');
    const hrp = network === 'mainnet' ? 'bc' : network === 'regtest' ? 'bcrt' : 'tb';
    return this.segwitAddress(hrp, new Uint8Array(this.hexBytes(publicKeyHex)));
  }

  private hexBytes(hex: string): number[] { return (hex.match(/.{2}/g) || []).map(x => parseInt(x, 16)); }
  private segwitAddress(hrp: string, program: Uint8Array): string {
    const data = [0, ...this.convertBits(Array.from(program), 8, 5, true)];
    const values = [...Array.from(hrp, c => c.charCodeAt(0) >> 5), 0, ...Array.from(hrp, c => c.charCodeAt(0) & 31), ...data, 0,0,0,0,0,0];
    let chk = 1;
    for (const value of values) {
      const top = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ value;
      [0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3].forEach((g, i) => { if ((top >>> i) & 1) chk ^= g; });
    }
    chk ^= 1;
    return hrp + '1' + [...data, ...Array.from({length:6}, (_, i) => (chk >>> (5 * (5 - i))) & 31)].map(v => 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'[v]).join('');
  }
  private convertBits(data: number[], from: number, to: number, pad: boolean): number[] {
    let acc = 0, bits = 0; const out: number[] = []; const max = (1 << to) - 1;
    for (const value of data) { if (value < 0 || (value >> from) !== 0) throw new Error('Invalid Bech32 data'); acc = (acc << from) | value; bits += from; while (bits >= to) { bits -= to; out.push((acc >> bits) & max); } }
    if (pad && bits) out.push((acc << (to - bits)) & max);
    else if (!pad && (bits >= from || ((acc << (to - bits)) & max))) throw new Error('Invalid Bech32 padding');
    return out;
  }
}
