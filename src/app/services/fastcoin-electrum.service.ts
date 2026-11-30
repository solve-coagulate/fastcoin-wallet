import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { timeout } from 'rxjs/operators';
import { AppSettingsService } from './app-settings.service';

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
  constructor(private http: HttpClient, private settings: AppSettingsService) {}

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
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Bitcoin Electrum service returned an invalid response');
    return data;
  }

  private integer(value: unknown, name: string, maximum: number, minimum = 0): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new Error(`Bitcoin Electrum service returned invalid ${name}`);
    }
    return value;
  }

  private readView(data: any, network: FastcoinBitcoinNetwork, expectedMaturity?: number) {
    const maturity = this.integer(data.maturity_confirmations, 'maturity confirmations', 1_000_000, 1);
    if (data.bitcoin_network !== network) throw new Error('Bitcoin Electrum service and Fastcoin node use different Bitcoin networks');
    if (expectedMaturity !== undefined && maturity !== expectedMaturity) {
      throw new Error('Bitcoin Electrum service and Fastcoin node use different confirmation thresholds');
    }
    if (typeof data.view_revision !== 'string' || !data.view_revision || data.view_revision.length > 128) {
      throw new Error('Bitcoin Electrum service returned an invalid view revision');
    }
    return { maturity, revision: data.view_revision as string };
  }

  async status(network: FastcoinBitcoinNetwork, expectedMaturity?: number, endpoint = this.endpoint) {
    const data = await this.get('/v1/status', endpoint);
    const { revision } = this.readView(data, network, expectedMaturity);
    return {
      revision,
      status: data.bitcoin_view_available === true && data.history_synced === true ? 'synchronized' : 'syncing',
      localHeight: data.verified_header_height ?? null,
      remoteTipHeight: data.server_header_height ?? null
    };
  }

  async candidates(publicKey: string, cursor: FastcoinCandidateCursor, network: FastcoinBitcoinNetwork,
                   expectedMaturity?: number): Promise<FastcoinCandidatePage> {
    if (!/^[0-9a-f]{64}$/i.test(publicKey)) throw new Error('Invalid FAST account public key');
    this.integer(cursor.historyOffset, 'history cursor', 1_000_000);
    this.integer(cursor.historyOutputOffset, 'history output cursor', 100_000);
    const query = `limit=16&history_offset=${cursor.historyOffset}&history_output_offset=${cursor.historyOutputOffset}`;
    const data = await this.get(`/v1/account/${publicKey.toLowerCase()}/deposits?${query}`);
    const { maturity, revision } = this.readView(data, network, expectedMaturity);
    if (data.status !== 'ready') throw new Error('Bitcoin Electrum history is synchronizing');
    if (!Array.isArray(data.deposits) || data.deposits.length > 16 || typeof data.has_more !== 'boolean') {
      throw new Error('Bitcoin Electrum service returned an invalid candidate page');
    }
    const candidates = data.deposits.map(candidate => {
      if (!candidate || typeof candidate.txid !== 'string' || !/^[0-9a-f]{64}$/i.test(candidate.txid)) {
        throw new Error('Bitcoin Electrum service returned an invalid deposit txid');
      }
      const vout = this.integer(candidate.vout, 'output index', 0xffffffff);
      const output = this.integer(candidate.output_value_satoshis, 'deposit amount', 2_100_000_000_000_000, 1);
      const confirmations = this.integer(candidate.confirmations, 'confirmation count', 0xffffffff);
      const height = this.integer(candidate.bitcoin_height, 'inclusion height', 0xffffffff);
      const txid = candidate.txid.toLowerCase();
      if ((confirmations > 0 && candidate.verified_inclusion !== true)
        || (confirmations >= maturity && candidate.mature !== true)) {
        throw new Error('Bitcoin Electrum service returned inconsistent deposit maturity');
      }
      return { txid, txid_display: txid, vout, output_value_satoshis: output, confirmations,
        bitcoin_height: height, required_confirmations: maturity, unconfirmed: confirmations === 0 };
    });
    const next = {
      historyOffset: this.integer(data.next_history_offset, 'next history offset', 1_000_000),
      historyOutputOffset: this.integer(data.next_history_output_offset, 'next history output offset', 100_000)
    };
    if (data.has_more && next.historyOffset === cursor.historyOffset && next.historyOutputOffset === cursor.historyOutputOffset) {
      throw new Error('Bitcoin deposit discovery cursor made no progress');
    }
    return { candidates, next, hasMore: data.has_more, requiredConfirmations: maturity, revision };
  }
}
