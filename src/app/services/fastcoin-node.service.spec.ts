import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { FastcoinNodeService } from './fastcoin-node.service';
import { AppSettingsService } from './app-settings.service';

const apiEndpoint = 'http://127.0.0.1:45100';
const electrumEndpoint = 'https://wallet.example/electrum';
const account = 'nano_1111111111111111111111111111111111111111111111111111hifc8npp';
const txid = 'ab'.repeat(32);
const candidateUrl = (offset = 0, output = 0) =>
  `${electrumEndpoint}/v1/account/${'00'.repeat(32)}/deposits?limit=16&history_offset=${offset}&history_output_offset=${output}`;
const page = (extra = {}) => JSON.stringify({
  status: 'ready', bitcoin_network: 'regtest', maturity_confirmations: 1008, view_revision: 'epoch:1',
  deposits: [], next_history_offset: 0, next_history_output_offset: 0, has_more: false, ...extra
});

describe('FastcoinNodeService', () => {
  let service: FastcoinNodeService;
  let http: HttpTestingController;
  let appSettings: any;
  beforeEach(() => {
    appSettings = { settings: { serverAPI: apiEndpoint, bitcoinElectrumAPI: electrumEndpoint,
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

  it('discovers deposits through Electrum without node authorization or node RPC', async () => {
    await verifyRegtestProfile();
    localStorage.setItem('nanovault-appsettings', JSON.stringify({ serverAuth: 'Bearer fastcoin-token' }));
    const request = service.candidates(account);
    const req = http.expectOne(candidateUrl());
    expect(req.request.method).toBe('GET');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush(page());
    expect(await request).toEqual({ candidates: [], next: { historyOffset: 0, historyOutputOffset: 0 },
      hasMore: false, requiredConfirmations: 1008, revision: 'epoch:1' });
    http.expectNone(apiEndpoint);
  });

  it('filters consumed outputs using the ledger without losing other outputs or cursor progress', async () => {
    await verifyRegtestProfile();
    const request = service.candidates(account);
    const output = { txid, output_value_satoshis: 1200, confirmations: 1008, bitcoin_height: 10,
      verified_inclusion: true, mature: true };
    http.expectOne(candidateUrl()).flush(page({ deposits: [{ ...output, vout: 0 }, { ...output, vout: 1 }],
      next_history_offset: 64, next_history_output_offset: 3, has_more: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    const claim = http.expectOne(apiEndpoint);
    expect(claim.request.body).toEqual({ action: 'fastcoin_claimed_outputs', outputs: [{ txid, vout: 0 }, { txid, vout: 1 }] });
    claim.flush(JSON.stringify({ claimed: [{ txid: txid.toUpperCase(), vout: '0' }] }));
    const result = await request;
    expect(result.candidates.map(candidate => candidate.vout)).toEqual([1]);
    expect(result.candidates[0].required_confirmations).toBe(1008);
    const next = service.candidates(account, result.next);
    http.expectOne(candidateUrl(64, 3)).flush(page());
    expect((await next).hasMore).toBeFalse();
  });

  it('keeps syncing history and mismatched network or maturity out of wallet discovery', async () => {
    await verifyRegtestProfile();
    const syncing = service.candidates(account);
    http.expectOne(candidateUrl()).flush(page({ status: 'syncing' }));
    await expectAsync(syncing).toBeRejectedWithError(/history is synchronizing/);
    const wrongNetwork = service.candidates(account);
    http.expectOne(candidateUrl()).flush(page({ bitcoin_network: 'testnet4' }));
    await expectAsync(wrongNetwork).toBeRejectedWithError(/different Bitcoin networks/);
    const wrongMaturity = service.candidates(account);
    http.expectOne(candidateUrl()).flush(page({ maturity_confirmations: 6 }));
    await expectAsync(wrongMaturity).toBeRejectedWithError(/different confirmation thresholds/);
  });

  it('reads wallet Bitcoin health from its Electrum endpoint', async () => {
    await verifyRegtestProfile();
    const request = service.bitcoinStatus();
    http.expectOne(`${electrumEndpoint}/v1/status`).flush(JSON.stringify({ bitcoin_network: 'regtest',
      maturity_confirmations: 1008, view_revision: 'epoch:2', bitcoin_view_available: true, history_synced: true,
      verified_header_height: 1010, server_header_height: 1010 }));
    expect(await request).toEqual({ status: 'synchronized', revision: 'epoch:2', localHeight: 1010, remoteTipHeight: 1010 });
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

  it('keeps both services offline in Nault Offline Mode', async () => {
    appSettings.settings.serverName = 'offline';
    await expectAsync(service.candidates(account)).toBeRejectedWithError(/Offline Mode/);
    await expectAsync(service.process({ type: 'state' }, 'open')).toBeRejectedWithError(/Offline Mode/);
    http.expectNone(apiEndpoint);
    http.expectNone(candidateUrl());
  });

  it('rejects a candidate page claiming more history without advancing its cursor', async () => {
    await verifyRegtestProfile();
    const request = service.candidates(account);
    http.expectOne(candidateUrl()).flush(page({ has_more: true }));
    await expectAsync(request).toBeRejectedWithError(/cursor made no progress/);
  });

  it('uses the selected node link as the standard API endpoint', () => {
    service.useEndpointFromNodeLink('http://[::1]:45207');
    expect(appSettings.settings.serverName).toBe('fastcoin');
    expect(appSettings.settings.serverAPI).toBe('http://[::1]:45207');
    expect(appSettings.settings.serverWS).toBe('ws://[::1]:45208');
    expect(appSettings.settings.bitcoinElectrumAPI).toBe(electrumEndpoint);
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
    http.expectNone(candidateUrl());
  });
});
