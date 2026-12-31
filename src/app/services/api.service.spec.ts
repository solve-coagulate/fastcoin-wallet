import { TestBed, inject } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';

import { ApiService } from './api.service';
import { AppSettingsService } from './app-settings.service';
import { FastcoinNodeService } from './fastcoin-node.service';
import { NodeService } from './node.service';

describe('ApiService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ApiService,
        { provide: HttpClient, useValue: {} },
        { provide: AppSettingsService, useValue: {} },
        { provide: FastcoinNodeService, useValue: {} },
        { provide: NodeService, useValue: {} }]
    });
  });

  it('should be created', inject([ApiService], (service: ApiService) => {
    expect(service).toBeTruthy();
  }));

  it('normalizes fast_ account-balance response keys to wallet IDs', async () => {
    const account = 'fast_' + 'a'.repeat(60);
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.resolveTo({ balances: { [account]: { balance: '123' } } });

    const result = await service.accountsBalances([account]);

    expect(result.balances['nano_' + 'a'.repeat(60)].balance).toBe('123');
    expect(result.balances[account]).toBeUndefined();
  });

  it('normalizes account keys in frontier and receivable response maps', async () => {
    const account = 'fast_' + 'a'.repeat(60);
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.resolveTo({ frontiers: { [account]: 'f'.repeat(64) } });

    const frontiers = await service.accountsFrontiers([account]);
    expect(frontiers.frontiers['nano_' + 'a'.repeat(60)]).toBe('f'.repeat(64));

    service.request.and.resolveTo({ blocks: { [account]: { ['b'.repeat(64)]: { amount: '1' } } } });
    const receivable = await service.accountsPending([account]);
    expect(receivable.blocks['nano_' + 'a'.repeat(60)]['b'.repeat(64)].amount).toBe('1');
  });

  it('can read transaction state without making a bounded receivable scan', async () => {
    const account = 'nano_' + 'a'.repeat(60);
    const response = { frontier: 'f'.repeat(64), balance: '42', representative: account, scan_complete: false };
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.resolveTo(response);

    await expectAsync(service.accountInfo(account, 'http://node/rpc', false)).toBeResolvedTo(response);
    expect(service.request).toHaveBeenCalledWith('account_info',
      { account, receivable: false, representative: true, weight: true }, false,
      'http://node/rpc', undefined, true);
  });

  it('rejects incomplete receivable totals when they are requested', async () => {
    const account = 'nano_' + 'a'.repeat(60);
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.resolveTo({ balance: '42', scan_complete: false });

    await expectAsync(service.accountInfo(account)).toBeRejectedWithError(/safety limit/);
  });

  it('chunks public blocks_info requests at the node item limit', async () => {
    const hashes = Array.from({ length: 130 }, (_, i) => i.toString(16).padStart(64, '0'));
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.callFake(async (_action, payload) => ({
      blocks: Object.fromEntries(payload.hashes.map(hash => [hash, { contents: hash }]))
    }));

    const response = await service.blocksInfo(hashes);

    expect(service.request).toHaveBeenCalledTimes(2);
    expect(service.request.calls.argsFor(0)[1].hashes.length).toBe(128);
    expect(service.request.calls.argsFor(1)[1].hashes.length).toBe(2);
    expect(Object.keys(response.blocks).length).toBe(130);
  });

  it('preserves blocks_info offline and RPC error responses', async () => {
    const hash = 'a'.repeat(64);
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.resolveTo(undefined);
    expect(await service.blocksInfo([hash])).toBeUndefined();

    const error = { error: 'Block not found' };
    service.request.and.resolveTo(error);
    expect(await service.blocksInfo([hash])).toBe(error);
  });

  it('rejects pending RPC errors while accepting an empty pending list', async () => {
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.resolveTo({ error: 'node unavailable' });
    await expectAsync(service.pendingSorted('nano_' + 'a'.repeat(60), 50)).toBeRejectedWithError(/node unavailable/);
    service.request.and.resolveTo({ blocks: '' });
    await expectAsync(service.pendingSorted('nano_' + 'a'.repeat(60), 50)).toBeResolvedTo({ blocks: {} });
  });

  it('chunks public wallet account-map requests at the node item limit', async () => {
    const accounts = Array.from({ length: 130 }, (_, i) => 'nano_' + i.toString(16).padStart(60, '0'));
    const service: any = Object.create(ApiService.prototype);
    service.request = jasmine.createSpy('request').and.callFake(async (_action, payload) => ({
      balances: Object.fromEntries(payload.accounts.map(account => [account, { balance: '1' }]))
    }));

    const response = await service.accountsBalances(accounts);

    expect(service.request).toHaveBeenCalledTimes(2);
    expect(service.request.calls.argsFor(0)[1].accounts.length).toBe(128);
    expect(service.request.calls.argsFor(1)[1].accounts.length).toBe(2);
    expect(Object.keys(response.balances).length).toBe(130);
  });
});
