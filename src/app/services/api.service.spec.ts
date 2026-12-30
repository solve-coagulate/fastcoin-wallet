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
});
