import { Injectable } from '@angular/core';
import { UtilService } from './util.service';
import { FastcoinAddressService } from './fastcoin-address.service';
import { FastcoinNodeService } from './fastcoin-node.service';
import { FastcoinCandidateCursor } from './fastcoin-node.service';

export interface FastcoinAccount { address: string; publicKey: string; keyPair: any; index: number; }

/** Fastcoin claim and account-chain operations over Nault's existing wallet keys. */
@Injectable()
export class FastcoinWalletService {
  static readonly zero = '0000000000000000000000000000000000000000000000000000000000000000';
  static readonly maxRaw = (BigInt(1) << BigInt(128)) - BigInt(1);
  static readonly rawPerFast = BigInt(10) ** BigInt(30);
  account: FastcoinAccount|null = null;
  constructor(private util: UtilService, private addresses: FastcoinAddressService, private node: FastcoinNodeService) {}

  /** Bind to the account selected by Nault; never create or persist a second seed/key vault. */
  attachAccount(naultAccount: any): FastcoinAccount|null {
    const nextKeyPair = naultAccount && naultAccount.keyPair || null;
    const sameKeyPair = !!(this.account && this.account.keyPair && this.account.keyPair === nextKeyPair);
    if (!sameKeyPair) this.clearAccount(false);
    if (!naultAccount) return null;
    const keyPair = nextKeyPair;
    const publicKey = keyPair
      ? this.util.hex.fromUint8(keyPair.publicKey).toUpperCase()
      : this.addresses.decode(naultAccount.id.replace(/^nano_/, 'fast_')).toUpperCase();
    this.account = { address: this.addresses.fromPublicKeyHex(publicKey), publicKey, keyPair, index: naultAccount.index };
    return this.account;
  }

  /** Drop cached signing material when Nault locks or changes the selected account. */
  clearAccount(zeroizeSecret = false): void {
    const key = this.account && this.account.keyPair && this.account.keyPair.secretKey;
    if (zeroizeSecret && key && typeof key.fill === 'function') key.fill(0);
    this.account = null;
  }

  canSign(): boolean { return !!(this.account && this.account.keyPair && this.account.keyPair.secretKey); }

  async snapshot(): Promise<any> {
    const account = this.requireAccount();
    const data = await this.node.accountInfo(this.addresses.toTransport(account.publicKey));
    return { ...data, balanceRaw: BigInt(data.balance || '0'), representativePublicKey: data.representative ? this.addresses.decode(data.representative.replace(/^nano_/, 'fast_')) : null };
  }

  async candidates(cursor?: FastcoinCandidateCursor): Promise<any> {
    const account = this.requireAccount();
    return this.node.candidates(this.addresses.toTransport(account.publicKey), cursor);
  }

  async claim(candidate: any, snapshot: any, representativeAddress: string): Promise<string> {
    this.node.assertNetworkVerified();
    const account = this.requireSigner();
    if (!candidate || candidate.claimable !== true) throw new Error('Fastcoin node has not verified this Bitcoin deposit as claimable');
    const endpoint = this.node.endpoint;
    await this.validateCurrentFrontier(account, snapshot, endpoint);
    this.node.assertNetworkVerified();
    const confirmations = this.uint(candidate.confirmations, 0xffffffff);
    const required = this.uint(candidate.required_confirmations, 1_000_000);
    if (candidate.stale || candidate.unconfirmed || !required || confirmations < required) {
      throw new Error('Bitcoin deposit is not ready to receive');
    }
    const representative = snapshot.unopened
      ? this.addresses.decode(representativeAddress || account.address)
      : snapshot.representativePublicKey;
    if (!representative) throw new Error('Node omitted the account representative');
    const previous = snapshot.unopened ? '0' : snapshot.frontier;
    if (!previous) throw new Error('Node omitted the account frontier');
    this.assertEndpoint(endpoint);
    const work = await this.node.work(this.addresses.toTransport(account.publicKey), account.publicKey,
      snapshot.unopened ? account.publicKey : previous, endpoint);
    const value = BigInt(candidate.output_value_satoshis);
    if (value <= BigInt(0)) throw new Error('Bitcoin deposit output must have positive value');
    const balance = snapshot.balanceRaw + value * BigInt(10) ** BigInt(22);
    if (balance > FastcoinWalletService.maxRaw) throw new Error('Claim exceeds the Fastcoin balance range');
    const block: any = {
      type: 'state', account: this.addresses.toTransport(account.publicKey),
      previous: previous === '0' ? FastcoinWalletService.zero : this.hex32(previous),
      representative: this.addresses.toTransport(representative), balance: balance.toString(),
      link: this.hex32(candidate.txid), work
    };
    this.assertEndpoint(endpoint);
    this.node.assertNetworkVerified();
    block.signature = this.sign(this.util.nano.hashStateBlock(block));
    this.assertEndpoint(endpoint);
    this.node.assertNetworkVerified();
    return this.node.process(block, snapshot.unopened ? 'open' : 'receive', endpoint);
  }

  /** Ask Fastcoin peers to look for Bitcoin deposits to an unopened account. */
  async announceBitcoinAccount(naultAccount: any, signal?: AbortSignal): Promise<void> {
    this.node.assertNetworkVerified();
    const assertNotAborted = () => { if (signal?.aborted) throw new Error('Bitcoin peer search cancelled'); };
    assertNotAborted();
    const account = this.attachAccount(naultAccount);
    if (!account) throw new Error('Select a Fastcoin account to announce');
    const endpoint = this.node.endpoint;
    const previous = account.publicKey.toLowerCase();
    const block: any = {
      type: 'state', account: this.addresses.toTransport(account.publicKey),
      previous: FastcoinWalletService.zero, representative: this.addresses.toTransport(FastcoinWalletService.zero),
      balance: '0', link: FastcoinWalletService.zero, work: FastcoinWalletService.zero.slice(0, 16)
    };
    const signatureKey = `fastcoin-bitcoin-announcement-signature-v1:${this.node.config.networkId}:${account.publicKey.toLowerCase()}`;
    let signature = '';
    this.node.assertNetworkVerified();
    if (account.keyPair && account.keyPair.secretKey) {
      signature = this.sign(this.util.nano.hashStateBlock(block));
      try { localStorage.setItem(signatureKey, signature); } catch (_) { /* The in-memory signature still supports this session. */ }
    } else {
      try { signature = localStorage.getItem(signatureKey) || ''; } catch (_) { signature = ''; }
    }
    if (!/^[0-9a-f]{128}$/.test(signature)) {
      throw new Error('Unlock the Nault wallet once to authorize Bitcoin peer discovery for this account');
    }
    block.signature = signature;
    this.node.assertNetworkVerified();
    assertNotAborted();
    const work = await this.node.work(this.addresses.toTransport(account.publicKey), account.publicKey, previous, endpoint);
    assertNotAborted();
    this.assertEndpoint(endpoint);
    this.node.assertNetworkVerified();
    block.work = work;
    assertNotAborted();
    this.node.assertNetworkVerified();
    await this.node.announceBitcoinAccount(block, endpoint);
  }

  /** Re-read and verify the frontier before signing against RPC-provided state. */
  private async validateCurrentFrontier(account: FastcoinAccount, snapshot: any, endpoint = this.node.endpoint): Promise<void> {
    const accountId = this.addresses.toTransport(account.publicKey);
    const current = await this.node.accountInfo(accountId, endpoint);
    this.assertEndpoint(endpoint);
    const sameState = !!snapshot && !!current
      && !!snapshot.unopened === !!current.unopened
      && String(snapshot.balanceRaw) === String(current.balance || '0')
      && (snapshot.frontier || null) === (current.frontier || null)
      && (snapshot.representative || null) === (current.representative || null);
    if (!sameState) throw new Error('Fastcoin account changed or RPC state does not match the displayed snapshot; refresh before signing');
    if (current.unopened) {
      if (BigInt(current.balance || '0') !== BigInt(0) || current.frontier || current.representative) {
        throw new Error('Node returned inconsistent unopened-account state');
      }
      return;
    }
    if (!current.frontier || !current.representative) throw new Error('Node omitted the account frontier or representative');
    const result = await this.node.blockInfo(current.frontier, endpoint);
    this.assertEndpoint(endpoint);
    const block = result.contents;
    if (String(block.balance) !== String(current.balance) || block.representative !== current.representative) {
      throw new Error('Frontier block does not match the node account balance and representative');
    }
    if (block.type !== 'state') throw new Error('Unsupported Fastcoin account frontier type');
    const blockAccount = this.addresses.decode(String(block.account).replace(/^nano_/, 'fast_')).toLowerCase();
    if (blockAccount !== account.publicKey.toLowerCase()) throw new Error('Frontier block belongs to a different Fastcoin account');
    const hash = this.util.hex.fromUint8(this.util.nano.hashStateBlock(block)).toLowerCase();
    if (hash !== current.frontier.toLowerCase()) throw new Error('Frontier block hash does not match account info');
    const epochSigner = this.epochSignerForFrontier(block.link, result.subtype);
    const signingKey = epochSigner
      ? this.util.hex.toUint8(this.addresses.decode(FastcoinNodeService.epochSignerAddress))
      : (account.keyPair ? account.keyPair.publicKey : this.util.hex.toUint8(account.publicKey));
    if (typeof block.signature !== 'string' || !/^[0-9a-fA-F]{128}$/.test(block.signature)
      || !window['nacl'].sign.detached.verify(this.util.hex.toUint8(hash), this.util.hex.toUint8(block.signature), signingKey)) {
      throw new Error(epochSigner ? 'Fastcoin epoch frontier signature is invalid' : 'Frontier block signature is invalid');
    }
  }

  private assertEndpoint(endpoint: string): void {
    if (this.node.endpoint !== endpoint) {
      throw new Error('Fastcoin API Server changed during this operation; refresh the account and retry');
    }
  }

  private epochSignerForFrontier(link: string, subtype: string|undefined): boolean {
    const epochLinks = ['epoch v1 block', 'epoch v2 block'].map(value =>
      Array.from(value, character => character.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0'));
    const normalizedLink = typeof link === 'string' ? link.toLowerCase() : '';
    const isKnownEpochLink = epochLinks.includes(normalizedLink);
    if (subtype === 'epoch' && !isKnownEpochLink) throw new Error('Fastcoin epoch frontier has an unsupported epoch link');
    return isKnownEpochLink;
  }

  private requireAccount(): FastcoinAccount { if (!this.account) throw new Error('Select a Fastcoin account in the Nault wallet'); return this.account; }
  private requireSigner(): FastcoinAccount { const account = this.requireAccount(); if (!account.keyPair || !account.keyPair.secretKey) throw new Error('Unlock the Nault wallet to sign Fastcoin transactions'); return account; }
  private sign(hash: Uint8Array): string {
    const keyPair = this.requireSigner().keyPair;
    return this.util.hex.fromUint8(window['nacl'].sign.detached(hash, keyPair.secretKey, keyPair.expanded)).toLowerCase();
  }
  private hex32(value: any): string { if (typeof value !== 'string' || !/^[0-9a-fA-F]{64}$/.test(value)) throw new Error('Node returned invalid 32-byte hash'); return value.toLowerCase(); }
  private uint(value: any, max: number): number { const n = Number(value); if (!Number.isSafeInteger(n) || n < 0 || n > max) throw new Error('Node returned an invalid integer'); return n; }
}
