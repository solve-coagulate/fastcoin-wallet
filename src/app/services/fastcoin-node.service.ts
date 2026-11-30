import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { timeout } from 'rxjs/operators';
import { Subject } from 'rxjs';
import { AppSettingsService } from './app-settings.service';
import { derivePublicKey } from 'nanocurrency';
import { FastcoinBitcoinNetwork, FastcoinCandidateCursor, FastcoinCandidatePage, FastcoinElectrumService } from './fastcoin-electrum.service';
import { environment } from '../../environments/environment';

export { FastcoinBitcoinNetwork } from './fastcoin-electrum.service';

export interface FastcoinConfig {
  bitcoinNetwork: FastcoinBitcoinNetwork;
  networkId: string;
  representative?: string;
  requiredConfirmations?: number;
}

@Injectable()
export class FastcoinNodeService {
  readonly profileUpdated = new Subject<void>();
  static readonly requiredConfirmations = 1008;
  static readonly epochSignerAddress = 'fast_1i6cbheobadkir9fcn5mttgpwqwaw5tom1yf3f4mfbs9moska5zfan6mkar6';
  static readonly configKey = 'fastcoin-node-config-v1';
  static readonly defaultConfig: FastcoinConfig = {
    bitcoinNetwork: environment.fastcoinBitcoinNetwork as FastcoinBitcoinNetwork,
    networkId: environment.fastcoinNetworkId,
    representative: '',
    requiredConfirmations: environment.fastcoinRequiredConfirmations,
  };
  config: FastcoinConfig = this.loadConfig();
  private profileRequest = 0;
  private verifiedProfile?: { endpoint: string; config: FastcoinConfig };
  constructor(private http: HttpClient, private appSettings: AppSettingsService, private electrum: FastcoinElectrumService) {}

  get endpoint(): string { return this.appSettings.settings.serverAPI || environment.fastcoinNodeApi; }

  get homeUrl(): string {
    try { return localStorage.getItem('fastcoin-node-home-url-v1') || ''; }
    catch (_) { return ''; }
  }

  /** Store the monitor homepage supplied by the Fastcoin node that opened Nault. */
  setHomeUrlFromNodeLink(homeUrl: string): void {
    let parsed: URL;
    try { parsed = new URL(homeUrl); } catch (_) { throw new Error('Fastcoin node link contains an invalid homepage'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password
      || parsed.search || parsed.hash || (parsed.pathname !== '' && parsed.pathname !== '/')) {
      throw new Error('Fastcoin node link contains an invalid homepage');
    }
    localStorage.setItem('fastcoin-node-home-url-v1', `${parsed.origin}/`);
  }

  /** Apply the node endpoint explicitly selected by the wallet link on a Fastcoin node homepage. */
  useEndpointFromNodeLink(endpoint: string): void {
    let parsed: URL;
    try { parsed = new URL(endpoint); } catch (_) { throw new Error('Fastcoin node link contains an invalid endpoint'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password
      || parsed.search || parsed.hash || (parsed.pathname !== '' && parsed.pathname !== '/')) {
      throw new Error('Fastcoin node link contains an invalid endpoint');
    }
    const api = parsed.origin;
    if (this.appSettings.settings.serverAPI !== api || !this.appSettings.settings.serverWS) {
      this.appSettings.settings.serverWS = FastcoinNodeService.websocketFor(api);
    }
    this.appSettings.settings.serverName = 'fastcoin';
    this.appSettings.settings.serverAPI = api;
    this.appSettings.settings.serverAuth = null;
    this.appSettings.saveAppSettings();
  }

  websocketEndpoint(): string {
    return FastcoinNodeService.websocketFor(this.endpoint);
  }

  static websocketFor(endpoint: string, advertisedPort?: number): string {
    const ws = new URL(endpoint);
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:';
    if (advertisedPort !== undefined) {
      if (!Number.isInteger(advertisedPort) || advertisedPort < 1 || advertisedPort > 65535) {
        throw new Error('Node returned an invalid WebSocket port');
      }
      ws.port = String(advertisedPort);
    } else {
      const port = Number(ws.port || (ws.protocol === 'wss:' ? 443 : 80));
      const standardPorts: { [api: number]: number } = { 18076: 18078, 28076: 28078 };
      ws.port = String(standardPorts[port] || (port === 443 || port === 80 ? 45101 : port + 1));
    }
    return ws.toString().replace(/\/$/, '');
  }

  loadConfig(): FastcoinConfig {
    try {
      const saved = JSON.parse(localStorage.getItem(FastcoinNodeService.configKey) || '{}');
      const config: FastcoinConfig = {
        bitcoinNetwork: saved.bitcoinNetwork || FastcoinNodeService.defaultConfig.bitcoinNetwork,
        networkId: saved.networkId || FastcoinNodeService.defaultConfig.networkId,
        representative: typeof saved.representative === 'string' ? saved.representative : '',
        ...(Number.isSafeInteger(saved.requiredConfirmations) && saved.requiredConfirmations > 0
          && saved.requiredConfirmations <= 1_000_000 ? { requiredConfirmations: saved.requiredConfirmations } : {})
      };
      // Older prototypes duplicated the endpoint here. The standard Nault
      // Server Settings `serverAPI` is now its only source of truth.
      if (Object.prototype.hasOwnProperty.call(saved, 'endpoint')) {
        localStorage.setItem(FastcoinNodeService.configKey, JSON.stringify(config));
      }
      return config;
    } catch (_) { return { ...FastcoinNodeService.defaultConfig }; }
  }
  saveConfig(config: FastcoinConfig): void {
    if (!['mainnet', 'regtest', 'testnet4'].includes(config.bitcoinNetwork)) throw new Error('Unsupported Bitcoin network');
    if (!/^[0-9a-fA-F]{64}$/.test(config.networkId)) throw new Error('Fastcoin network ID must be 32-byte hex');
    if (config.bitcoinNetwork === 'mainnet'
      && (config.networkId.toLowerCase() !== '0'.repeat(64)
        || config.requiredConfirmations !== 1008)) {
      throw new Error('Bitcoin mainnet requires the all-zero Fastcoin network ID and 1008 confirmations');
    }
    if (typeof config.representative !== 'string' || (config.representative && !/^fast_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/.test(config.representative))) {
      throw new Error('Fastcoin node representative must be a valid fast_ address');
    }
    this.config = { bitcoinNetwork: config.bitcoinNetwork,
      networkId: config.networkId.toLowerCase(), representative: config.representative || '',
      ...(config.requiredConfirmations === undefined ? {} : { requiredConfirmations: config.requiredConfirmations }) };
    localStorage.setItem(FastcoinNodeService.configKey, JSON.stringify(this.config));
  }

  async accountInfo(account: string, endpoint = this.endpoint): Promise<any> {
    const data = await this.post({ action: 'account_info', account, pending: true, representative: true, weight: true }, endpoint);
    if (data.error) {
      if (/account not found/i.test(data.error)) return { unopened: true, balance: '0', frontier: null, representative: null };
      throw new Error(data.error);
    }
    if (typeof data.balance !== 'string' || !/^\d+$/.test(data.balance)) throw new Error('Node returned an invalid account balance');
    return data;
  }
  async blockInfo(hash: string, endpoint = this.endpoint): Promise<any> {
    const data = await this.post({ action: 'blocks_info', hashes: [hash], json_block: true }, endpoint);
    if (data.error) throw new Error(data.error);
    const entry = data.blocks && data.blocks[hash];
    if (!entry || !entry.contents) throw new Error('Node omitted the account frontier block');
    let contents: any;
    try { contents = typeof entry.contents === 'string' ? JSON.parse(entry.contents) : entry.contents; }
    catch (_) { throw new Error('Node returned malformed frontier block data'); }
    if (!contents || typeof contents !== 'object' || Array.isArray(contents)) throw new Error('Node returned invalid frontier block data');
    return { ...entry, contents };
  }
  get bitcoinElectrumEndpoint(): string { return this.electrum.endpoint; }

  async bitcoinStatus(endpoint = this.electrum.endpoint) {
    if (!this.currentProfile()) await this.syncNodeProfile();
    const profile = this.requireCurrentProfile();
    return this.electrum.status(profile.config.bitcoinNetwork, profile.config.requiredConfirmations, endpoint);
  }

  private currentProfile() {
    const profile = this.verifiedProfile;
    return profile && profile.endpoint === this.endpoint && profile.config === this.config ? profile : undefined;
  }

  private requireCurrentProfile() {
    if (this.appSettings.settings.serverName === 'offline') throw new Error('Fastcoin RPC is unavailable while Offline Mode is enabled');
    const profile = this.currentProfile();
    if (!profile) throw new Error('Fastcoin node profile is unavailable for the selected RPC endpoint');
    return profile;
  }

  /** Adopt the chain settings and voting representative from the Fastcoin ledger endpoint. */
  async syncNodeProfile(setDefaultRepresentative = false): Promise<void> {
    const endpoint = this.endpoint;
    const request = ++this.profileRequest;
    const data = await this.post({ action: 'version' }, endpoint, 5000);
    if (request !== this.profileRequest || endpoint !== this.endpoint) return;
    if (data.error) throw new Error(data.error);
    const confirmations = Number(data.maturity_confirmations);
    if (!Number.isSafeInteger(confirmations) || confirmations < 1 || confirmations > 1_000_000) {
      throw new Error('Node returned an invalid Bitcoin confirmation threshold');
    }
    const representative = (data.node_representative || '').replace(/^nano_/, 'fast_');
    this.saveConfig({ bitcoinNetwork: data.bitcoin_network, networkId: data.network_identifier,
      representative, requiredConfirmations: confirmations });
    this.verifiedProfile = { endpoint, config: this.config };
    if (setDefaultRepresentative || (representative && !this.appSettings.settings.defaultRepresentative)) {
      this.appSettings.setAppSetting('defaultRepresentative', representative ? representative.replace(/^fast_/, 'nano_') : null);
    }
    this.profileUpdated.next();
  }

  async candidates(account: string, cursor: FastcoinCandidateCursor = { historyOffset: 0, historyOutputOffset: 0 }): Promise<FastcoinCandidatePage> {
    const profile = this.requireCurrentProfile();
    const { endpoint, config: { bitcoinNetwork, requiredConfirmations } } = profile;
    const page = await this.electrum.candidates(derivePublicKey(account.replace(/^fast_/, 'nano_')),
      cursor, bitcoinNetwork, requiredConfirmations);
    if (this.currentProfile() !== profile) throw new Error('Fastcoin node profile changed during discovery');
    if (!page.candidates.length) return page;
    const outputs = page.candidates.map(({ txid, vout }) => ({ txid, vout }));
    const response = await this.post({ action: 'fastcoin_claimed_outputs', outputs }, endpoint);
    if (this.currentProfile() !== profile) throw new Error('Fastcoin node profile changed during discovery');
    if (response.error) throw new Error(response.error);
    const claims = response.claimed === '' ? [] : response.claimed;
    if (!Array.isArray(claims) || claims.length > outputs.length) throw new Error('Node returned an invalid claimed output list');
    const keys = new Set(outputs.map(({ txid, vout }) => `${txid}:${vout}`));
    const consumed = new Set<string>();
    for (const claim of claims) {
      const key = claim && `${String(claim.txid).toLowerCase()}:${claim.vout}`;
      if (!keys.has(key) || consumed.has(key)) throw new Error('Node returned an invalid claimed output');
      consumed.add(key);
    }
    return { ...page, candidates: page.candidates.filter(({ txid, vout }) => !consumed.has(`${txid}:${vout}`)) };
  }
  async work(account: string, publicKey: string, previous: string, endpoint = this.endpoint): Promise<string> {
    const data = await this.post({ action: 'work_generate', hash: previous || publicKey, account }, endpoint);
    if (data.error) throw new Error(data.error);
    if (!/^[0-9a-fA-F]{16}$/.test(data.work || '')) throw new Error('Node returned invalid work');
    return data.work.toLowerCase();
  }
  async process(block: any, subtype: 'send'|'receive'|'open', endpoint = this.endpoint): Promise<string> {
    return this.submission(await this.post({ action: 'process', json_block: true, subtype, block }, endpoint));
  }
  async pending(account: string): Promise<any[]> {
    const data = await this.post({ action: 'pending', account, count: 32, source: true });
    if (data.error) throw new Error(data.error);
    if (!data.blocks || data.blocks === '') return [];
    if (typeof data.blocks !== 'object' || Array.isArray(data.blocks) || Object.keys(data.blocks).length > 32) throw new Error('Node returned an invalid pending list');
    return Object.entries(data.blocks).map(([hash, info]: [string, any]) => ({ hash, amount: info.amount, source: info.source }));
  }
  private submission(data: any): string {
    if (data.error) throw new Error(data.error);
    if (!/^[0-9a-fA-F]{64}$/.test(data.hash || '')) throw new Error('Node returned an invalid block hash');
    const hash = data.hash.toLowerCase();
    return data.status === 'fastcoin_deferred' ? `deferred:${hash}` : hash;
  }
  private post(body: any, endpoint = this.endpoint, timeoutMs = 20000): Promise<any> {
    if (this.appSettings.settings.serverName === 'offline') {
      return Promise.reject(new Error('Fastcoin RPC is unavailable while Offline Mode is enabled'));
    }
    let auth = '';
    try { auth = JSON.parse(localStorage.getItem('nanovault-appsettings') || '{}').serverAuth || ''; } catch (_) { /* Ignore invalid optional settings */ }
    const options: any = { responseType: 'text' };
    let loopback = false;
    try { loopback = ['localhost', '127.0.0.1', '::1'].includes(new URL(endpoint).hostname.toLowerCase().replace(/^\[|\]$/g, '')); } catch (_) { /* Standard settings validates the URL. */ }
    if (auth && !loopback) options.headers = new HttpHeaders().set('Authorization', auth);
    return this.http.post(endpoint, body, options).pipe(timeout(timeoutMs)).toPromise().then((text: any) => {
      if (typeof text !== 'string' || text.length > 524288) throw new Error('Node response exceeded the 512 KiB limit');
      let data: any; try { data = JSON.parse(text); } catch (_) { throw new Error('Node returned malformed JSON'); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Node returned a malformed JSON response');
      return data;
    });
  }
}
