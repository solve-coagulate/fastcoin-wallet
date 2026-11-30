import { TestBed, inject } from '@angular/core/testing';

import { WorkPoolService } from './work-pool.service';
import { PowService, workState } from './pow.service';
import { NotificationService } from './notification.service';
import { UtilService } from './util.service';

describe('WorkPoolService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        WorkPoolService,
        { provide: PowService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        { provide: UtilService, useValue: { nano: {} } }
      ]
    });
  });

  it('should be created', inject([WorkPoolService], (service: WorkPoolService) => {
    expect(service).toBeTruthy();
  }));

  it('validates cached work against the prepared endpoint threshold', async () => {
    const hash = 'frontier-hash';
    const prepared = { endpoint: 'http://fastcoin.local:45100', networkMinimum: 'fffffff000000000',
      multiplier: 1, difficulty: 'network-minimum-target' };
    const pow: any = { shouldContinueQueue: true, isEndpointCurrent: () => true,
      prepareWorkDifficulty: jasmine.createSpy('prepareWorkDifficulty').and.returnValue(Promise.resolve(prepared)),
      getPow: jasmine.createSpy('getPow') };
    const notifications: any = { sendWarning: jasmine.createSpy('sendWarning') };
    const util: any = { nano: { validateWork: jasmine.createSpy('validateWork').and.returnValue(true) } };
    const service = new WorkPoolService(pow, notifications, util);
    service.workCache = [{ hash, endpoint: prepared.endpoint, difficulty: prepared.difficulty, work: '0123456789abcdef' }];

    const work = await service.getWork(hash, 1 / 64);

    expect(pow.prepareWorkDifficulty).toHaveBeenCalledWith(1 / 64);
    expect(util.nano.validateWork).toHaveBeenCalledWith(hash, 'network-minimum-target', '0123456789abcdef');
    expect(work).toBe('0123456789abcdef');
    expect(pow.getPow).not.toHaveBeenCalled();
  });

  it('does not reuse cached work for the same hash at a different threshold', async () => {
    const hash = 'frontier-hash';
    const prepared = { endpoint: 'http://fastcoin.local:45100', networkMinimum: 'fffffff000000000',
      multiplier: 1, difficulty: 'ffffffe000000000' };
    const pow: any = { shouldContinueQueue: true, isEndpointCurrent: () => true,
      prepareWorkDifficulty: jasmine.createSpy('prepareWorkDifficulty').and.returnValue(Promise.resolve(prepared)),
      getPow: jasmine.createSpy('getPow').and.returnValue(Promise.resolve({state: workState.success,
        endpoint: prepared.endpoint, difficulty: prepared.difficulty, work: 'fedcba9876543210'})) };
    const notifications: any = { sendWarning: jasmine.createSpy('sendWarning') };
    const util: any = { nano: { validateWork: jasmine.createSpy('validateWork').and.returnValue(true) } };
    const service = new WorkPoolService(pow, notifications, util);
    service.workCache = [{ hash, endpoint: prepared.endpoint, difficulty: 'fffffff000000000', work: '0123456789abcdef' }];

    const work = await service.getWork(hash, 1);

    expect(pow.getPow).toHaveBeenCalledWith(hash, 1, prepared);
    expect(util.nano.validateWork).not.toHaveBeenCalled();
    expect(work).toBe('fedcba9876543210');
    expect(service.workCache.length).toBe(2);
  });

  it('retries work when the endpoint changes while a queued job is pending', async () => {
    let endpoint = 'http://fastcoin.local:45100';
    let finishFirst;
    const preparedFor = (selectedEndpoint: string) => ({ endpoint: selectedEndpoint,
      networkMinimum: selectedEndpoint === 'http://fastcoin.local:45100' ? 'fffffff000000000' : 'ffffffe000000000',
      multiplier: 1, difficulty: selectedEndpoint === 'http://fastcoin.local:45100' ? 'fffffff000000000' : 'ffffffe000000000' });
    const pow: any = { shouldContinueQueue: true, isEndpointCurrent: selected => selected === endpoint,
      prepareWorkDifficulty: jasmine.createSpy('prepareWorkDifficulty').and.callFake(() => Promise.resolve(preparedFor(endpoint))),
      getPow: jasmine.createSpy('getPow').and.callFake((_hash, _multiplier, prepared) => {
        if (prepared.endpoint === 'http://fastcoin.local:45100') {
          return new Promise(resolve => { finishFirst = () => resolve({state: workState.success,
            endpoint: prepared.endpoint, difficulty: prepared.difficulty, work: '0123456789abcdef'}); });
        }
        return Promise.resolve({state: workState.success, endpoint: prepared.endpoint,
          difficulty: prepared.difficulty, work: 'fedcba9876543210'});
      }) };
    const notifications: any = { sendWarning: jasmine.createSpy('sendWarning') };
    const util: any = { nano: { validateWork: jasmine.createSpy('validateWork').and.returnValue(true) } };
    const service = new WorkPoolService(pow, notifications, util);
    const pending = service.getWork('frontier-hash', 1);
    while (!finishFirst) await new Promise(resolve => setTimeout(resolve, 0));

    endpoint = 'https://other-fastcoin.example/rpc';
    finishFirst();
    const work = await pending;

    expect(pow.prepareWorkDifficulty).toHaveBeenCalledTimes(2);
    expect(pow.getPow.calls.allArgs().map(args => args[2].endpoint))
      .toEqual(['http://fastcoin.local:45100', 'https://other-fastcoin.example/rpc']);
    expect(work).toBe('fedcba9876543210');
  });
});
