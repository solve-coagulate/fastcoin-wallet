import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { timeout } from 'rxjs/operators';
import { Subject } from 'rxjs';
import { AppSettingsService } from './app-settings.service';
import { environment } from '../../environments/environment';

export type FastcoinBitcoinNetwork = 'mainnet' | 'regtest' | 'testnet4';
export interface FastcoinCandidateCursor { historyOffset: number; historyOutputOffset: number; }
export interface FastcoinCandidatePage {
  candidates: any[];
  next: FastcoinCandidateCursor;
  hasMore: boolean;
  complete?: boolean;
  requiredConfirmations: number;
  revision: string;
}

export interface FastcoinConfig {
  bitcoinNetwork: FastcoinBitcoinNetwork;
  networkId: string;
  representative?: string;
  requiredConfirmations?: number;
}

export interface FastcoinDepositPage extends FastcoinCandidatePage {
  providersConfigured: boolean;
  claimedOutputs: Array<{ txid: string; vout: number }>;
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
  private profileSyncKey?: string;
  private profileSyncPromise?: Promise<void>;
  nodeVendor = '';
  private verifiedProfile?: { endpoint: string; config: FastcoinConfig; key: string };
  constructor(private http: HttpClient, private appSettings: AppSettingsService) {}

  get endpoint(): string { return this.appSettings.settings.serverAPI || environment.fastcoinNodeApi; }

  private currentProfileKey(): string {
    return JSON.stringify({ endpoint: this.endpoint, serverName: this.appSettings.settings.serverName,
      serverAuth: this.appSettings.settings.serverAuth || '' });
  }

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
    const relativeEndpoint = endpoint.startsWith('/');
    const ws = new URL(endpoint, window.location.origin);
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:';
    if (advertisedPort !== undefined) {
      if (!Number.isInteger(advertisedPort) || advertisedPort < 1 || advertisedPort > 65535) {
        throw new Error('Node returned an invalid WebSocket port');
      }
      ws.port = String(advertisedPort);
    } else if (relativeEndpoint) {
      ws.pathname = '/ws';
      ws.search = '';
      ws.hash = '';
      ws.port = '';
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
    const data = await this.post({ action: 'account_info', account: account.replace(/^nano_/, 'fast_'), receivable: false, representative: true, weight: false }, endpoint);
    if (data.error) {
      if (/account not found/i.test(data.error)) return { unopened: true, balance: '0', frontier: null, representative: null };
      throw new Error(data.error);
    }
    if (this.boolean(data.scan_complete) === false && Object.prototype.hasOwnProperty.call(data, 'scan_complete')) {
      throw new Error('Fastcoin node stopped the account lookup at its ledger safety limit');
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
  async bitcoinStatus() {
    if (!this.currentProfile()) await this.syncNodeProfile();
    const profile = this.requireCurrentProfile();
    const data = await this.post({ action: 'version' }, this.endpoint, 5000);
    if (this.verifiedProfile !== profile || this.currentProfile() !== profile) {
      throw new Error('Fastcoin node profile changed during Bitcoin status check');
    }
    if (data.error) throw new Error(data.error);
    const network = data.bitcoin_network;
    const confirmations = Number(data.maturity_confirmations);
    const height = data.bitcoin_header_height;
    const profileMismatch = network !== profile.config.bitcoinNetwork
      || typeof data.network_identifier !== 'string'
      || data.network_identifier.toLowerCase() !== profile.config.networkId
      || confirmations !== profile.config.requiredConfirmations;
    if (profileMismatch) this.invalidateVerifiedProfile();
    if (!['mainnet', 'regtest', 'testnet4'].includes(network)
      || !Number.isSafeInteger(confirmations) || confirmations < 1 || confirmations > 1_000_000
      || profileMismatch
      || (height !== 'unknown' && !/^\d+$/.test(String(height)))) {
      throw new Error('Node returned invalid Bitcoin status');
    }
    const sourceReady = data.bitcoin_spv_source_ready === '1';
    const localHeight = height === 'unknown' ? null : this.uint(height, 0xffffffff);
    return { revision: `${network}:${height || 'unknown'}`,
      status: sourceReady && height !== 'unknown' ? 'synchronized' : 'syncing',
      localHeight,
      remoteTipHeight: null };
  }

  get hasVerifiedNetwork(): boolean {
    return this.appSettings.settings.serverName !== 'offline' && !!this.currentProfile();
  }

  /** The built-in website endpoint must match its compiled-in ledger profile before use. */
  get requiresPinnedNetworkVerification(): boolean {
    return environment.production && !environment.desktop
      && this.appSettings.settings.serverName === 'fastcoin';
  }

  assertNetworkVerified(): void {
    if (this.requiresPinnedNetworkVerification && !this.hasVerifiedNetwork) {
      throw new Error('The built-in Fastcoin node has not passed the website network check');
    }
  }

  private invalidateVerifiedProfile(): void {
    if (!this.verifiedProfile) return;
    this.verifiedProfile = undefined;
    this.profileUpdated.next();
  }

  private currentProfile() {
    const profile = this.verifiedProfile;
    return profile && profile.endpoint === this.endpoint && profile.key === this.currentProfileKey()
      && profile.config === this.config ? profile : undefined;
  }

  private requireCurrentProfile() {
    if (this.appSettings.settings.serverName === 'offline') throw new Error('Fastcoin RPC is unavailable while Offline Mode is enabled');
    const profile = this.currentProfile();
    if (!profile) throw new Error('Fastcoin node profile is unavailable for the selected RPC endpoint');
    return profile;
  }

  /** Adopt the chain settings and optional representative from the Fastcoin ledger endpoint. */
  async syncNodeProfile(setDefaultRepresentative = false): Promise<void> {
    const endpoint = this.endpoint;
    const key = this.currentProfileKey();
    let profileSync = this.profileSyncPromise;
    if (!profileSync || this.profileSyncKey !== key) {
      const request = ++this.profileRequest;
      this.invalidateVerifiedProfile();
      profileSync = this.loadNodeProfile(endpoint, request, key);
      this.profileSyncPromise = profileSync;
      this.profileSyncKey = key;
      profileSync.then(() => {
        if (this.profileSyncPromise === profileSync) {
          this.profileSyncPromise = undefined;
          this.profileSyncKey = undefined;
        }
      }, () => {
        if (this.profileSyncPromise === profileSync) {
          this.profileSyncPromise = undefined;
          this.profileSyncKey = undefined;
        }
      });
    }
    await profileSync;
    if (key !== this.currentProfileKey() || !this.currentProfile()) return;
    const representative = this.config.representative;
    if (setDefaultRepresentative || (representative && !this.appSettings.settings.defaultRepresentative)) {
      this.appSettings.setAppSetting('defaultRepresentative', representative ? representative.replace(/^fast_/, 'nano_') : null);
    }
  }

  private async loadNodeProfile(endpoint: string, request: number, key: string): Promise<void> {
    const data = await this.post({ action: 'version' }, endpoint, 5000);
    if (request !== this.profileRequest || key !== this.currentProfileKey()) return;
    if (data.error) throw new Error(data.error);
    if (environment.production && !environment.desktop && this.appSettings.settings.serverName === 'fastcoin'
      && (data.bitcoin_network !== environment.fastcoinBitcoinNetwork
        || data.network_identifier !== environment.fastcoinNetworkId)) {
      throw new Error(`The built-in wallet requires the configured ${environment.fastcoinBitcoinNetwork} Fastcoin ledger`);
    }
    this.nodeVendor = String(data.node_vendor || '');
    const confirmations = Number(data.maturity_confirmations);
    if (!Number.isSafeInteger(confirmations) || confirmations < 1 || confirmations > 1_000_000) {
      throw new Error('Node returned an invalid Bitcoin confirmation threshold');
    }
    // The Rust Fastcoin version response does not expose a node representative.
    // Keep the wallet's existing choice when the optional field is absent.
    const configuredRepresentative = this.config.representative
      || (this.appSettings.settings.defaultRepresentative || '').replace(/^nano_/, 'fast_');
    const representative = typeof data.node_representative === 'string'
      ? data.node_representative.replace(/^nano_/, 'fast_') : configuredRepresentative;
    this.saveConfig({ bitcoinNetwork: data.bitcoin_network, networkId: data.network_identifier,
      representative, requiredConfirmations: confirmations });
    this.verifiedProfile = { endpoint, config: this.config, key };
    this.profileUpdated.next();
  }

  async candidates(account: string, cursor: FastcoinCandidateCursor = { historyOffset: 0, historyOutputOffset: 0 }): Promise<FastcoinDepositPage> {
    if (this.appSettings.settings.serverName === 'offline') throw new Error('Fastcoin RPC is unavailable while Offline Mode is enabled');
    const profile = this.requireCurrentProfile();
    const { endpoint, config: { bitcoinNetwork, requiredConfirmations } } = profile;
    if (cursor.historyOffset !== 0 || cursor.historyOutputOffset !== 0) {
      throw new Error('Fastcoin node deposit discovery does not support a continuation cursor');
    }
    const response = await this.post({ action: 'fastcoin_deposits', account: account.replace(/^nano_/, 'fast_') }, endpoint);
    if (this.currentProfile() !== profile) throw new Error('Fastcoin node profile changed during discovery');
    if (response.error) throw new Error(response.error);
    const cppResponse = Object.prototype.hasOwnProperty.call(response, 'providers_available');
    const providersConfigured = this.boolean(cppResponse ? response.providers_available : response.providers_configured);
    const complete = cppResponse
      ? this.boolean(response.local_scan_complete)
        && (!providersConfigured || this.boolean(response.provider_scan_complete))
      : (Object.prototype.hasOwnProperty.call(response, 'history_complete')
        ? this.boolean(response.history_complete) : !providersConfigured)
        && !this.boolean(response.truncated);
    if (!Array.isArray(response.deposits)) throw new Error('Node returned an invalid Bitcoin deposit list');
    const requiredValue = cppResponse ? requiredConfirmations : response.required_confirmations;
    const required = requiredValue == null && !providersConfigured ? requiredConfirmations :
      cppResponse ? requiredConfirmations : this.uint(requiredValue, 1_000_000, 1);
    if (required !== requiredConfirmations || response.bitcoin_network && response.bitcoin_network !== bitcoinNetwork) {
      throw new Error('Fastcoin node Bitcoin profile changed during discovery');
    }
    const candidates = [];
    const claimedOutputs = [];
    const transactions = new Set<string>();
    for (const deposit of response.deposits) {
      if (!deposit || typeof deposit.txid !== 'string' || !/^[0-9a-f]{64}$/i.test(deposit.txid)
        || !Array.isArray(deposit.outputs)) throw new Error('Node returned an invalid Bitcoin deposit');
      const txid = deposit.txid.toLowerCase();
      if (transactions.has(txid)) throw new Error('Node returned a duplicate Bitcoin transaction');
      transactions.add(txid);
      const confirmations = this.uint(deposit.confirmations ?? 0, 0xffffffff);
      const indices = new Set<number>();
      const consumed = deposit.outputs.some(output => cppResponse ? this.boolean(output?.claimed) : output?.claimed_by != null);
      for (const output of deposit.outputs) {
        const vout = this.uint(output?.vout, 0xffffffff);
        if (indices.has(vout)) throw new Error('Node returned a duplicate Bitcoin output');
        indices.add(vout);
        if (cppResponse ? this.boolean(output.claimed) : output.claimed_by != null) {
          claimedOutputs.push({ txid, vout });
          continue;
        }
        const value = this.uint(output.satoshis, 2_100_000_000_000_000, 1);
        const claimable = cppResponse ? this.boolean(deposit.claim_eligible) : this.boolean(deposit.claimable) && deposit.status === 'verified';
        const bitcoinStatus = cppResponse
          ? (!this.boolean(deposit.proof_verified) ? 'evidence_unavailable' : claimable ? 'verified' : 'immature')
          : deposit.status;
        candidates.push({ txid, txid_display: txid, vout, bitcoinStatus, output_value_satoshis: value, confirmations,
          bitcoin_height: (cppResponse ? deposit.provider_height : deposit.height) == null ? 0
            : this.uint(cppResponse ? deposit.provider_height : deposit.height, 0xffffffff),
          required_confirmations: required, unconfirmed: confirmations === 0,
          claimable: !consumed && confirmations >= required && claimable });
      }
    }
    return { candidates, providersConfigured, claimedOutputs, ...(!complete ? { complete: false } : {}),
      next: { historyOffset: 0, historyOutputOffset: 0 }, hasMore: false,
      requiredConfirmations: required,
      revision: `${response.bitcoin_tip_height || response.provider_scan_complete || response.local_scan_complete || 'unknown'}:${candidates.length}` };
  }
  async work(account: string, publicKey: string, previous: string, endpoint = this.endpoint): Promise<string> {
    const data = await this.post({ action: 'work_generate', hash: previous || publicKey, account: account.replace(/^nano_/, 'fast_') }, endpoint);
    if (data.error) throw new Error(data.error);
    if (!/^[0-9a-fA-F]{16}$/.test(data.work || '')) throw new Error('Node returned invalid work');
    return data.work.toLowerCase();
  }
  async process(block: any, subtype: 'send'|'receive'|'open', endpoint = this.endpoint): Promise<string> {
    const rpcBlock = { ...block,
      ...(typeof block.account === 'string' ? { account: block.account.replace(/^nano_/, 'fast_') } : {}),
      ...(typeof block.representative === 'string' ? { representative: block.representative.replace(/^nano_/, 'fast_') } : {}) };
    return this.submission(await this.post({ action: 'process', json_block: true, subtype, block: rpcBlock }, endpoint));
  }
  async announceBitcoinAccount(block: any, endpoint = this.endpoint): Promise<void> {
    const rpcBlock = { ...block, account: block.account.replace(/^nano_/, 'fast_'),
      representative: block.representative.replace(/^nano_/, 'fast_') };
    const data = await this.post({ action: 'process', json_block: true, async: true, block: rpcBlock }, endpoint);
    if (data.error) throw new Error(data.error);
    if (data.started !== true && data.started !== '1' && data.started !== 'true') {
      throw new Error('Fastcoin node did not start Bitcoin account discovery');
    }
  }
  async pending(account: string): Promise<any[]> {
    const data = await this.post({ action: 'receivable', account, count: 32, source: true });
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
  private uint(value: any, max: number, min = 0): number {
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error('Node returned an invalid Bitcoin deposit integer');
    return n;
  }
  private post(body: any, endpoint = this.endpoint, timeoutMs = 20000): Promise<any> {
    if (this.appSettings.settings.serverName === 'offline') {
      return Promise.reject(new Error('Fastcoin RPC is unavailable while Offline Mode is enabled'));
    }
    if (body.action !== 'version' && this.requiresPinnedNetworkVerification && !this.hasVerifiedNetwork) {
      return Promise.reject(new Error('The built-in Fastcoin node has not passed the website network check'));
    }
    const auth = this.appSettings.settings.serverAuth || '';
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
  private boolean(value: any): boolean {
    return value === true || value === 'true' || value === '1';
  }
}
