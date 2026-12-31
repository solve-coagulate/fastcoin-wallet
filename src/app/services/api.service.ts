import { Injectable } from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {HttpHeaders} from '@angular/common/http';
import {NodeService} from './node.service';
import {AppSettingsService} from './app-settings.service';
import { TxType } from './util.service';
import { FastcoinNodeService } from './fastcoin-node.service';

@Injectable()
export class ApiService {
  storeKey = `nanovault-active-difficulty`;
  constructor(private http: HttpClient, private node: NodeService, private appSettings: AppSettingsService,
    private fastcoinNode: FastcoinNodeService) { }

  private async request(action, data, skipError, url = '', validateResponse?, forceEndpoint = false,
    forceFastcoinAddressFormat = false, normalizeAddresses = true): Promise<any> {
    if (this.fastcoinNode.requiresPinnedNetworkVerification && !this.fastcoinNode.hasVerifiedNetwork) {
      throw new Error('The built-in Fastcoin node has not passed the website network check');
    }
    data.action = action;
    if (normalizeAddresses) data = this.normalizeFastcoinAddresses(data, forceFastcoinAddressFormat);
    // Fastcoin must never send account reads or blocks to a public Nano RPC.
    // Keep explicit work-server URLs intact. Standard wallet RPC and Fastcoin
    // proof calls share the API URL selected in Nault Server Settings.
    const isOffline = url === '' && this.appSettings.settings.serverName === 'offline';
    const useFastcoinEndpoint = (url === '' || forceEndpoint) && !isOffline;
    const apiUrl = forceEndpoint ? url : useFastcoinEndpoint ? this.appSettings.settings.serverAPI : url;
    if (isOffline) {
      this.node.setOffline(null);
      return;
    }
    if (!apiUrl) {
      this.node.setOffline(null); // offline mode
      return;
    }
    if (this.node.node.status === false) {
      if (!skipError) {
        this.node.setLoading();
      }
    }
    let options: any = {
      responseType: 'json',
    };
    if (this.shouldSendAuthorization(apiUrl) && this.appSettings.settings.serverAuth != null && this.appSettings.settings.serverAuth !== '') {
      options =
        Object.assign(
          {},
          options,
          {
            headers: new HttpHeaders()
              .set('Authorization', this.appSettings.settings.serverAuth)
          }
        );
    }
    return await this.http.post(apiUrl, data, options).toPromise()
      .then((res: any) => {
        if ( typeof validateResponse === 'function' ) {
          const { err } = validateResponse(res);
          const isValidResponse = (err == null);

          if (isValidResponse === false) {
            throw {
              isValidationFailure: true,
              status: 500,
              reason: err,
              res,
            };
          };
        };

        // Nault's transaction views parse block contents as JSON strings.
        const entries = action === 'blocks_info' ? Object.values(res?.blocks || {}) : action === 'block_info' ? [res] : [];
        for (const entry of entries as any[]) {
          if (entry?.contents && typeof entry.contents === 'object') entry.contents = JSON.stringify(entry.contents);
        }
        if (action === 'accounts_balances' && res?.balances) {
          for (const balance of Object.values(res.balances) as any[]) balance.pending ??= balance.receivable;
        }
        if (action === 'account_info' && res?.receivable != null) res.pending ??= res.receivable;
        this.node.setOnline();
        return res;
      })
      .catch(async err => {
        if (skipError) return;

        if ( err.isValidationFailure === true ) {
          console.log(
            'Node response failed validation.',
            err.reason,
            err.res
          );
        } else {
          console.error('Fastcoin RPC request failed', { endpoint: apiUrl, action, status: err.status || 0,
            response: typeof err.error === 'string' ? err.error.slice(0, 512) : err.message });
        }

        if (!useFastcoinEndpoint && this.appSettings.settings.serverName === 'random') {
          // choose a new backend and do the request again
          this.appSettings.loadServerSettings();
          await this.sleep(1000); // delay if all servers are down
          return this.request(action, data, skipError, '', validateResponse);
        } else {
          // hard exit
          if (err.status === 429) {
            this.node.setOffline('The Fastcoin node rate limited this request. Try again later.');
          } else {
            this.node.setOffline(`Unable to read the Fastcoin node at ${apiUrl} (HTTP ${err.status || 'network error'}).`);
          }
          throw err;
        }
      });
  }

  private shouldSendAuthorization(apiUrl: string): boolean {
    // The built-in Fastcoin node is loopback-only and its CORS policy does not
    // allow Authorization preflights. Remote reverse proxies may use it, but
    // must explicitly allow the header in their CORS response.
    try {
      const host = new URL(apiUrl, window.location.href).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      return !['localhost', '127.0.0.1', '::1'].includes(host);
    } catch (_) { return true; }
  }

  private normalizeFastcoinAddresses(value: any, forceFastcoinAddressFormat = false): any {
    const fastcoinWire = forceFastcoinAddressFormat || this.appSettings.settings.serverName === 'fastcoin'
      || this.fastcoinNode.hasVerifiedNetwork;
    if (typeof value === 'string') return fastcoinWire
      ? value.replace(/^nano_/, 'fast_') : value.replace(/^fast_/, 'nano_');
    if (Array.isArray(value)) return value.map(item => this.normalizeFastcoinAddresses(item, forceFastcoinAddressFormat));
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(key => value[key] = this.normalizeFastcoinAddresses(value[key], forceFastcoinAddressFormat));
    }
    return value;
  }

  /** Keep account-indexed RPC response maps aligned with Nault's internal nano_ IDs. */
  private normalizeFastcoinAccountMap(map: any): any {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return map;
    const normalized = {};
    Object.keys(map).forEach(account => {
      normalized[account.replace(/^fast_/, 'nano_')] = map[account];
    });
    return normalized;
  }

  private ensureRpcMap(response: any, action: string, field: string): any {
    // Offline mode intentionally short-circuits RPC calls without a response.
    if (response === undefined) return response;
    if (!response || typeof response !== 'object' || typeof response.error === 'string') {
      throw new Error(typeof response?.error === 'string' ? response.error : `Node returned an invalid ${action} response`);
    }
    if (response[field] === undefined && action === 'accounts_balances' && response.errors) response[field] = {};
    if (response[field] === undefined && action === 'accounts_frontiers' && response.errors) response[field] = {};
    if (response[field] === '' && action === 'accounts_receivable') response[field] = {};
    if (!response[field] || typeof response[field] !== 'object' || Array.isArray(response[field])) {
      throw new Error(`Node returned an invalid ${action} response`);
    }
    return response;
  }

  async accountsBalances(accounts: string[]): Promise<{balances: any; scan_complete?: boolean|string }> {
    if (!accounts.length) return { balances: {} };
    const balances = {};
    let scanComplete: boolean | string = true;
    for (let offset = 0; offset < accounts.length; offset += 128) {
      const response = this.ensureRpcMap(await this.request('accounts_balances', { accounts: accounts.slice(offset, offset + 128) }, false), 'accounts_balances', 'balances');
      if (!response) return response;
      Object.assign(balances, this.normalizeFastcoinAccountMap(response.balances));
      if (response.scan_complete === false || response.scan_complete === '0') scanComplete = response.scan_complete;
    }
    return { balances, scan_complete: scanComplete };
  }
  async accountsFrontiers(accounts: string[]): Promise<{frontiers: any }> {
    if (!accounts.length) return { frontiers: {} };
    const frontiers = {};
    for (let offset = 0; offset < accounts.length; offset += 128) {
      const response = this.ensureRpcMap(await this.request('accounts_frontiers', { accounts: accounts.slice(offset, offset + 128) }, false), 'accounts_frontiers', 'frontiers');
      if (!response) return response;
      Object.assign(frontiers, this.normalizeFastcoinAccountMap(response.frontiers));
    }
    return { frontiers };
  }
  async accountsPending(accounts: string[], count: number = 50): Promise<{blocks: any }> {
    if (!accounts.length) return { blocks: {} };
    const blocks = {};
    for (let offset = 0; offset < accounts.length; offset += 128) {
      const response = this.ensureRpcMap(await this.request('accounts_receivable', { accounts: accounts.slice(offset, offset + 128), count, source: true, include_only_confirmed: true }, false), 'accounts_receivable', 'blocks');
      if (!response) return response;
      Object.assign(blocks, this.normalizeFastcoinAccountMap(response.blocks));
    }
    return { blocks };
  }
  async accountsPendingLimit(accounts: string[], threshold: string, count: number = 50): Promise<{blocks: any }> {
    if (!accounts.length) return { blocks: {} };
    const blocks = {};
    for (let offset = 0; offset < accounts.length; offset += 128) {
      const response = this.ensureRpcMap(await this.request('accounts_receivable', { accounts: accounts.slice(offset, offset + 128), count, threshold, source: true, include_only_confirmed: true }, false), 'accounts_receivable', 'blocks');
      if (!response) return response;
      Object.assign(blocks, this.normalizeFastcoinAccountMap(response.blocks));
    }
    return { blocks };
  }
  async accountsPendingSorted(accounts: string[], count: number = 50): Promise<{blocks: any; scan_complete?: boolean|string }> {
    if (!accounts.length) return { blocks: {} };
    const blocks = {};
    let scanComplete: boolean | string = true;
    for (let offset = 0; offset < accounts.length; offset += 128) {
      const response = this.ensureRpcMap(await this.request('accounts_receivable',
        { accounts: accounts.slice(offset, offset + 128), count, source: true, include_only_confirmed: true, sorting: true }, false), 'accounts_receivable', 'blocks');
      if (!response) return response;
      Object.assign(blocks, this.normalizeFastcoinAccountMap(response.blocks));
      if (response.scan_complete === false || response.scan_complete === '0') scanComplete = response.scan_complete;
    }
    return { blocks, scan_complete: scanComplete };
  }
  async accountsPendingLimitSorted(accounts: string[], threshold: string, count: number = 50): Promise<{blocks: any; scan_complete?: boolean|string }> {
    if (!accounts.length) return { blocks: {} };
    const blocks = {};
    let scanComplete: boolean | string = true;
    for (let offset = 0; offset < accounts.length; offset += 128) {
      const response = this.ensureRpcMap(await this.request('accounts_receivable',
        { accounts: accounts.slice(offset, offset + 128), count, threshold, source: true, include_only_confirmed: true, sorting: true }, false), 'accounts_receivable', 'blocks');
      if (!response) return response;
      Object.assign(blocks, this.normalizeFastcoinAccountMap(response.blocks));
      if (response.scan_complete === false || response.scan_complete === '0') scanComplete = response.scan_complete;
    }
    return { blocks, scan_complete: scanComplete };
  }

  private ensureCompleteScan(response: any): void {
    if (response?.scan_complete === false || response?.scan_complete === '0') {
      throw new Error('Node stopped this ledger scan at its safety limit. Narrow the query or retry later.');
    }
  }
  private ensureReceivableResponse(response: any): any {
    if (!response || typeof response.error === 'string') {
      throw new Error(typeof response?.error === 'string' ? response.error : 'Node did not return pending FAST transfers');
    }
    if (response.blocks === '') response.blocks = {};
    if (!response.blocks || typeof response.blocks !== 'object' || Array.isArray(response.blocks)) {
      throw new Error('Node returned an invalid pending FAST transfer list');
    }
    this.ensureCompleteScan(response);
    return response;
  }
  async delegatorsCount(account: string): Promise<{ count: string }> {
    const response = await this.request('delegators_count', { account }, false);
    this.ensureCompleteScan(response);
    return response;
  }
  async representativesOnline(): Promise<{ representatives: any }> {
    return await this.request('representatives_online', { }, false);
  }

  async blocksInfo(blocks, endpoint = ''): Promise<{blocks: any, error?: string}> {
    const result = { blocks: {} };
    for (let offset = 0; offset < blocks.length; offset += 128) {
      const response = await this.request('blocks_info', { hashes: blocks.slice(offset, offset + 128), receivable: true, source: true }, false, endpoint, undefined, !!endpoint);
      // Preserve the existing error/offline response contract for callers that
      // render a missing block as unavailable instead of rejecting the view.
      if (!response || response.error || !response.blocks || typeof response.blocks !== 'object') return response;
      Object.assign(result.blocks, response.blocks);
    }
    return result;
  }
  async blockInfo(hash): Promise<any> {
    return await this.request('block_info', { hash: hash }, false);
  }
  async blockCount(): Promise<{count: number, unchecked: number, cemented: number }> {
    return await this.request('block_count', { include_cemented: 'true'}, false);
  }
  async workGenerate(hash, difficulty, workServer = '', endpoint = ''): Promise<{ work: string }> {
    const validateResponse = (res) => {
      if(res.work == null) {
        return {
          err: `Missing field "work".`,
        };
      };

      if(typeof res.work !== 'string') {
        return {
          err: `Invalid type of field "work", expected "string", got "${ typeof res.work }".`,
        };
      };

      if(res.work.length !== 16) {
        return {
          err: `Invalid length of field "work", expected 16, got ${ res.work.length }.`,
        };
      };

      if( /^[0-9A-F]+$/i.test(res.work) === false ) {
        return {
          err: `Invalid contents of field "work", expected hex characters.`,
        };
      };

      return {
        err: null,
      };
    };

    if (workServer !== '') {
      return await this.request('work_generate', { hash, difficulty }, true, workServer, validateResponse);
    }
    // Rust's work_generate takes a decimal RpcU64. The C++ RPC expects hex.
    const nodeVendor = this.fastcoinNode.nodeVendor.toLowerCase();
    if (nodeVendor.includes('rsnano') || nodeVendor.includes('rsfast')) {
      difficulty = BigInt('0x' + difficulty).toString();
    }
    if (endpoint !== '') {
      return await this.request('work_generate', { hash, difficulty }, false, endpoint, validateResponse, true);
    }
    return await this.request('work_generate', { hash, difficulty }, false, '', validateResponse);
  }
  async activeDifficulty(endpoint = ''): Promise<any> {
    return await this.request('active_difficulty', {}, false, endpoint);
  }
  async process(block, subtype: TxType, endpoint = ''): Promise<{ hash: string, error?: string }> {
    // Send Fastcoin block addresses with the public fast_ prefix. The node
    // normalizes them at its RPC boundary before core block deserialization.
    const blockForRpc = { ...block };
    const fastcoinWire = !!endpoint || this.appSettings.settings.serverName === 'fastcoin'
      || this.fastcoinNode.hasVerifiedNetwork;
    for (const key of ['account', 'representative', 'destination']) {
      if (typeof blockForRpc[key] === 'string') {
        blockForRpc[key] = fastcoinWire
          ? blockForRpc[key].replace(/^nano_/, 'fast_') : blockForRpc[key].replace(/^fast_/, 'nano_');
      }
    }
    return await this.request('process', { json_block: true, block: blockForRpc, watch_work: 'false', subtype: TxType[subtype] },
      false, endpoint, undefined, !!endpoint, false, false);
  }
  async accountHistory(account, count = 25, raw = false, offset = 0, reverse = false, head?: string): Promise<{history: any; next?: string; previous?: string }> {
    // use unlimited count if 0
    let response;
    if (count === 0) {
      response = await this.request('account_history', { account, raw, offset, reverse, ...(head ? { head } : {})}, false);
    } else {
      response = await this.request('account_history', { account, count, raw, offset, reverse, ...(head ? { head } : {})}, false);
    }
    this.ensureCompleteScan(response);
    return response;
  }
  async accountInfo(account, endpoint = '', includeReceivable = true): Promise<any> {
    const response = await this.request('account_info', { account, receivable: includeReceivable, representative: true, weight: true }, false, endpoint, undefined, !!endpoint);
    if (includeReceivable) this.ensureCompleteScan(response);
    return response;
  }
  async pending(account, count): Promise<any> {
    return this.ensureReceivableResponse(await this.request('receivable', { account, count, source: true, include_only_confirmed: true }, false));
  }
  async pendingLimit(account, count, threshold): Promise<any> {
    return this.ensureReceivableResponse(await this.request('receivable', { account, count, threshold, source: true, include_only_confirmed: true }, false));
  }
  async pendingSorted(account, count): Promise<any> {
    return this.ensureReceivableResponse(await this.request('receivable', { account, count, source: true, include_only_confirmed: true, sorting: true }, false));
  }
  async pendingLimitSorted(account, count, threshold): Promise<any> {
    return this.ensureReceivableResponse(await this.request('receivable', { account, count, threshold, source: true, include_only_confirmed: true, sorting: true }, false));
  }
  async version(): Promise<{rpc_version: number, store_version: number, protocol_version: number, node_vendor: string, network: string,
    network_identifier: string, build_info: string }> {
    return await this.request('version', { }, true);
  }
  async confirmationQuorum(): Promise<{quorum_delta: string, online_weight_quorum_percent: number, online_weight_minimum: string,
    online_stake_total: string, trended_stake_total: string, peers_stake_total: string }> {
    return await this.request('confirmation_quorum', { }, true);
  }
  public deleteCache() {
    localStorage.removeItem(this.storeKey);
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
