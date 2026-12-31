import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { FastcoinNodeService } from './fastcoin-node.service';
import { AppSettingsService } from './app-settings.service';

const apiEndpoint = 'http://127.0.0.1:45100';
const account = 'nano_1111111111111111111111111111111111111111111111111111hifc8npp';
const fastAccount = account.replace(/^nano_/, 'fast_');
const txid = 'ab'.repeat(32);

describe('FastcoinNodeService', () => {
  let service: FastcoinNodeService;
  let http: HttpTestingController;
  let appSettings: any;
  beforeEach(() => {
    appSettings = { settings: { serverAPI: apiEndpoint,
      serverWS: 'ws://127.0.0.1:45325', serverAuth: '', serverName: 'fastcoin', defaultRepresentative: null },
      saveAppSettings: jasmine.createSpy('saveAppSettings'),
      setAppSetting: (key: string, value: any) => { appSettings.settings[key] = value; } };
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule], providers: [FastcoinNodeService,
      { provide: AppSettingsService, useValue: appSettings }] });
    service = TestBed.inject(FastcoinNodeService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    localStorage.removeItem(FastcoinNodeService.configKey);
    localStorage.removeItem('nanovault-appsettings');
  });

  async function verifyRegtestProfile() {
    const request = service.syncNodeProfile();
    http.expectOne(apiEndpoint).flush(JSON.stringify({ bitcoin_network: 'regtest',
      network_identifier: txid, maturity_confirmations: '1008' }));
    await request;
  }

  it('discovers deposits through the selected Fastcoin node RPC', async () => {
    await verifyRegtestProfile();
    const request = service.candidates(account);
    const req = http.expectOne(apiEndpoint);
    expect(req.request.body).toEqual({ action: 'fastcoin_deposits', account: fastAccount });
    req.flush(JSON.stringify({ providers_configured: true, history_complete: true, truncated: false,
      required_confirmations: 1008, bitcoin_tip_height: '1010', deposits: [] }));
    expect(await request).toEqual({ candidates: [], next: { historyOffset: 0, historyOutputOffset: 0 },
      hasMore: false, providersConfigured: true, claimedOutputs: [], requiredConfirmations: 1008, revision: '1010:0' });
  });

  it('sends the Fastcoin account prefix when asking the node for work', async () => {
    const request = service.work(account, txid, '');
    const req = http.expectOne(apiEndpoint);
    expect(req.request.body).toEqual({ action: 'work_generate', hash: txid, account: fastAccount });
    req.flush(JSON.stringify({ work: 'ab'.repeat(8) }));
    expect(await request).toBe('ab'.repeat(8));
  });

  it('submits a signed discovery block with Fastcoin account addresses', async () => {
    const block = { type: 'state', account, representative: account, signature: 'ab'.repeat(64), work: 'ab'.repeat(8) };
    const request = service.announceBitcoinAccount(block);
    const req = http.expectOne(apiEndpoint);
    expect(req.request.body).toEqual({ action: 'process', json_block: true, async: true,
      block: { ...block, account: fastAccount, representative: fastAccount } });
    req.flush(JSON.stringify({ started: '1' }));
    await request;
    expect(block.account).toBe(account);
  });

  it('uses node verified output claims and preserves unclaimed outputs', async () => {
    await verifyRegtestProfile();
    const request = service.candidates(account);
    const req = http.expectOne(apiEndpoint);
    req.flush(JSON.stringify({ providers_configured: true, history_complete: true, truncated: false,
      required_confirmations: 1008, bitcoin_tip_height: '1010', deposits: [{ txid, height: '10',
        confirmations: '1008', status: 'verified', claimable: false, outputs: [
          { vout: '0', satoshis: '1200', fastcoin_raw: '12000000000000000000000000', claimed_by: txid },
          { vout: '1', satoshis: '1200', fastcoin_raw: '12000000000000000000000000', claimed_by: null }
        ] }] }));
    const result = await request;
    expect(result.candidates.map(candidate => candidate.vout)).toEqual([1]);
    expect(result.candidates[0]).toEqual(jasmine.objectContaining({ output_value_satoshis: 1200,
      required_confirmations: 1008, claimable: false, unconfirmed: false }));
  });

  it('preserves partial history status and rejects a node maturity mismatch', async () => {
    await verifyRegtestProfile();
    const syncing = service.candidates(account);
    http.expectOne(apiEndpoint).flush(JSON.stringify({ providers_configured: true, history_complete: false,
      truncated: true, required_confirmations: 1008, deposits: [{ txid, height: '10', confirmations: '1008',
        status: 'verified', claimable: true, outputs: [
          { vout: '0', satoshis: '1200', claimed_by: null }, { vout: '1', satoshis: '1200', claimed_by: txid }
        ] }] }));
    await expectAsync(syncing).toBeResolvedTo(jasmine.objectContaining({
      candidates: [jasmine.objectContaining({ claimable: false })], providersConfigured: true, complete: false,
      claimedOutputs: [{ txid, vout: 1 }],
    }));
    const peerOnly = service.candidates(account);
    http.expectOne(apiEndpoint).flush(JSON.stringify({ providers_configured: false, history_complete: false,
      truncated: false, required_confirmations: 1008, deposits: [{ txid, height: '10', confirmations: '1008',
        status: 'verified', claimable: true, outputs: [{ vout: '0', satoshis: '1200', claimed_by: null }] }] }));
    await expectAsync(peerOnly).toBeResolvedTo(jasmine.objectContaining({
      candidates: [jasmine.objectContaining({ claimable: true })], providersConfigured: false, complete: false,
    }));
    const wrongMaturity = service.candidates(account);
    http.expectOne(apiEndpoint).flush(JSON.stringify({ providers_configured: true, history_complete: true,
      truncated: false, required_confirmations: 6, deposits: [] }));
    await expectAsync(wrongMaturity).toBeRejectedWithError(/profile changed/);
  });

  it('reads Bitcoin health from the Fastcoin node version response', async () => {
    await verifyRegtestProfile();
    const request = service.bitcoinStatus();
    http.expectOne(apiEndpoint).flush(JSON.stringify({ bitcoin_network: 'regtest', network_identifier: txid,
      maturity_confirmations: '1008',
      bitcoin_spv_source_ready: '1', bitcoin_header_height: '1010' }));
    expect(await request).toEqual({ status: 'synchronized', revision: 'regtest:1010', localHeight: 1010, remoteTipHeight: null });
  });

  it('returns a deferred marker when the node queues a claim for Bitcoin synchronization', async () => {
    const request = service.process({ type: 'state' }, 'open');
    const req = http.expectOne(apiEndpoint);
    expect(req.request.body).toEqual({ action: 'process', json_block: true, subtype: 'open', block: { type: 'state' } });
    req.flush(JSON.stringify({ hash: txid, status: 'fastcoin_deferred' }));
    expect(await request).toBe(`deferred:${txid}`);
  });

  it('uses standard Nault API authorization only for a non-loopback node', async () => {
    localStorage.setItem('nanovault-appsettings', JSON.stringify({ serverAuth: 'Bearer fastcoin-token' }));
    appSettings.settings.serverAuth = 'Bearer fastcoin-token';
    const local = service.process({ type: 'state' }, 'open');
    const localReq = http.expectOne(apiEndpoint);
    expect(localReq.request.headers.has('Authorization')).toBe(false);
    localReq.flush(JSON.stringify({ hash: txid }));
    await local;

    const remoteEndpoint = 'https://fastcoin-proxy.example/rpc';
    appSettings.settings.serverAPI = remoteEndpoint;
    const remote = service.process({ type: 'state' }, 'open');
    const remoteReq = http.expectOne(remoteEndpoint);
    expect(remoteReq.request.headers.get('Authorization')).toBe('Bearer fastcoin-token');
    remoteReq.flush(JSON.stringify({ hash: txid }));
    await remote;
  });

  it('treats C++ peer-only deposit results as incomplete until the provider scan completes', async () => {
    await verifyRegtestProfile();
    const request = service.candidates(account);
    http.expectOne(apiEndpoint).flush(JSON.stringify({ providers_available: false,
      local_scan_complete: true, provider_scan_complete: false, deposits: [] }));
    expect(await request).toEqual(jasmine.objectContaining({ complete: false, providersConfigured: false }));
  });

  it('keeps both services offline in Nault Offline Mode', async () => {
    appSettings.settings.serverName = 'offline';
    await expectAsync(service.candidates(account)).toBeRejectedWithError(/Offline Mode/);
    await expectAsync(service.process({ type: 'state' }, 'open')).toBeRejectedWithError(/Offline Mode/);
    http.expectNone(apiEndpoint);
  });

  it('rejects unsupported continuation cursors', async () => {
    await verifyRegtestProfile();
    await expectAsync(service.candidates(account, { historyOffset: 1, historyOutputOffset: 0 }))
      .toBeRejectedWithError(/does not support a continuation cursor/);
  });

  it('uses the selected node link as the standard API endpoint', () => {
    service.useEndpointFromNodeLink('http://[::1]:45207');
    expect(appSettings.settings.serverName).toBe('fastcoin');
    expect(appSettings.settings.serverAPI).toBe('http://[::1]:45207');
    expect(appSettings.settings.serverWS).toBe('ws://[::1]:45208');
    expect(appSettings.saveAppSettings).toHaveBeenCalled();
    expect(() => service.useEndpointFromNodeLink('javascript:alert(1)')).toThrow();
  });

  it('maps the production API port to the configured production WebSocket port', () => {
    expect(FastcoinNodeService.websocketFor('http://[::1]:18076')).toBe('ws://[::1]:18078');
    expect(FastcoinNodeService.websocketFor('https://wallet.example:28076')).toBe('wss://wallet.example:28078');
  });

  it('accepts only the canonical mainnet identity and maturity', () => {
    const production = { bitcoinNetwork: 'mainnet' as const, networkId: '0'.repeat(64),
      requiredConfirmations: 1008, representative: 'fast_3hjhwuyi77z5ogiud6iiz7tasqpyepwqages8qhpuyhkejm4qidcjq3obpmu' };
    service.saveConfig(production);
    expect(service.config).toEqual(production);
    expect(() => service.saveConfig({ ...production, requiredConfirmations: undefined })).toThrowError(/1008 confirmations/);
    expect(() => service.saveConfig({ ...production, networkId: '1'.repeat(64) })).toThrowError(/1008 confirmations/);
  });

  it('reads the profile from node version while preserving the configured Fastcoin WebSocket', async () => {
    const representative = 'fast_3hjhwuyi77z5ogiud6iiz7tasqpyepwqages8qhpuyhkejm4qidcjq3obpmu';
    let profileUpdated = false;
    service.profileUpdated.subscribe(() => profileUpdated = true);
    const request = service.syncNodeProfile(true);
    const req = http.expectOne(apiEndpoint);
    expect(req.request.body).toEqual({ action: 'version' });
    req.flush(JSON.stringify({ bitcoin_network: 'testnet4', network_identifier: txid,
      maturity_confirmations: '6', node_representative: representative.replace(/^fast_/, 'nano_') }));
    await request;
    expect(service.config).toEqual({ bitcoinNetwork: 'testnet4', networkId: txid, representative, requiredConfirmations: 6 });
    expect(appSettings.settings.defaultRepresentative).toBe(representative.replace(/^fast_/, 'nano_'));
    expect(appSettings.settings.serverWS).toBe('ws://127.0.0.1:45325');
    expect(profileUpdated).toBeTrue();
  });

  it('coalesces overlapping node profile verification requests', async () => {
    const first = service.syncNodeProfile();
    const second = service.syncNodeProfile(true);
    const req = http.expectOne(apiEndpoint);
    req.flush(JSON.stringify({ bitcoin_network: 'testnet4', network_identifier: txid,
      maturity_confirmations: '6' }));
    await Promise.all([first, second]);
    expect(appSettings.settings.defaultRepresentative).toBeNull();
    expect(service.hasVerifiedNetwork).toBeTrue();
  });

  it('does not reuse a profile request after authentication settings change', async () => {
    const oldProfileRequest = service.syncNodeProfile();
    appSettings.settings.serverAuth = 'new-token';
    const newProfileRequest = service.syncNodeProfile();
    const requests = http.match(apiEndpoint);
    expect(requests.length).toBe(2);
    requests[0].flush(JSON.stringify({ bitcoin_network: 'mainnet', network_identifier: '11'.repeat(32),
      maturity_confirmations: '1008' }));
    requests[1].flush(JSON.stringify({ bitcoin_network: 'testnet4', network_identifier: txid,
      maturity_confirmations: '6' }));
    await Promise.all([oldProfileRequest, newProfileRequest]);
    expect(service.config.networkId).toBe(txid);
    expect(service.hasVerifiedNetwork).toBeTrue();
  });

  it('clears a stale default representative when a linked node has no voting key', async () => {
    appSettings.settings.defaultRepresentative = account;
    const request = service.syncNodeProfile(true);
    http.expectOne(apiEndpoint).flush(JSON.stringify({ bitcoin_network: 'regtest',
      network_identifier: txid, maturity_confirmations: '1008', node_representative: '' }));
    await request;
    expect(appSettings.settings.defaultRepresentative).toBeNull();
  });

  it('ignores a profile response from an RPC endpoint that is no longer selected', async () => {
    const initial = service.config;
    const request = service.syncNodeProfile();
    const pending = http.expectOne(apiEndpoint);
    appSettings.settings.serverAPI = 'http://127.0.0.1:28076';
    pending.flush(JSON.stringify({ bitcoin_network: 'testnet4', network_identifier: txid,
      maturity_confirmations: '6' }));
    await request;
    expect(service.config).toBe(initial);
    await expectAsync(service.candidates(account)).toBeRejectedWithError(/profile is unavailable/);
    http.expectNone(apiEndpoint);
  });
});
