import { TestBed, inject } from '@angular/core/testing';

import { RepresentativeService } from './representative.service';
import { WalletService } from './wallet.service';
import { ApiService } from './api.service';
import { UtilService } from './util.service';
import { NinjaService } from './ninja.service';
import { AppSettingsService } from './app-settings.service';
import BigNumber from 'bignumber.js';

describe('RepresentativeService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [RepresentativeService]
    });
  });

  it('should be created', inject([RepresentativeService], (service: RepresentativeService) => {
    expect(service).toBeTruthy();
  }));

  it('uses the selected Fastcoin node for representative labels and online status', async () => {
    const representative = 'nano_3hjhwuyi77z5ogiud6iiz7tasqpyepwqages8qhpuyhkejm4qidcjq3obpmu';
    const wallet = { getAccountsDetails: async () => [{ representative, balance: '1000000000000000000000000000' }] };
    const api = {
      accountInfo: async () => ({}),
      representativesOnline: async () => ({ representatives: [representative] }),
      confirmationQuorum: async () => ({ online_stake_total: '1000000000000000000000000000' })
    };
    const util = { nano: { rawToMnano: (raw: string) => new BigNumber(raw).div('1e30').toString() } };
    const ninja = { getAccount: jasmine.createSpy('getAccount') };
    const settings = { settings: { serverName: 'fastcoin' } };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [RepresentativeService,
      { provide: WalletService, useValue: wallet }, { provide: ApiService, useValue: api },
      { provide: UtilService, useValue: util }, { provide: NinjaService, useValue: ninja },
      { provide: AppSettingsService, useValue: settings }] });
    const service = TestBed.inject(RepresentativeService);
    const [rep] = await service.getRepresentativesOverview();
    expect(rep.label).toContain('fast_3hjhw');
    expect(rep.statusText).toBe('online');
    expect(rep.status.online).toBeTrue();
    expect(ninja.getAccount).not.toHaveBeenCalled();
  });
});
