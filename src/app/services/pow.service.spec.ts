import { TestBed, inject } from '@angular/core/testing';

import { PowService, baseThreshold } from './pow.service';
import { AppSettingsService } from './app-settings.service';
import { ApiService } from './api.service';
import { NotificationService } from './notification.service';
import { UtilService } from './util.service';

describe('PowService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        PowService,
        { provide: AppSettingsService, useValue: { settings: { serverName: 'fastcoin', serverAPI: 'http://fastcoin.local:45100', powSource: 'server', multiplierSource: 1 } } },
        { provide: ApiService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        { provide: UtilService, useValue: { nano: {} } }
      ]
    });
  });

  it('should be created', inject([PowService], (service: PowService) => {
    expect(service).toBeTruthy();
  }));

  function makeService(serverName = 'fastcoin', endpoint = 'http://fastcoin.local:45100') {
    const settings: any = { settings: { serverName, serverAPI: endpoint, powSource: 'server', multiplierSource: 1 } };
    const api: any = {
      activeDifficulty: jasmine.createSpy('activeDifficulty').and.returnValue(Promise.resolve({ network_minimum: 'fffffff000000000' })),
      workGenerate: jasmine.createSpy('workGenerate').and.returnValue(Promise.resolve({ work: '0123456789abcdef' }))
    };
    const util: any = { nano: {
      difficultyFromMultiplier: jasmine.createSpy('difficultyFromMultiplier')
        .and.callFake((_multiplier: number, minimum: string) => minimum),
      validateWork: jasmine.createSpy('validateWork').and.returnValue(true)
    } };
    const service = new PowService(settings, api, {} as any, util);
    return { service, settings, api, util };
  }

  it('uses the configured endpoint network minimum and refreshes when the endpoint changes', async () => {
    const { service, settings, api } = makeService();
    const first = await service.prepareWorkDifficulty(1);
    expect(first.networkMinimum).toBe('fffffff000000000');
    expect(first.difficulty).toBe('fffffff000000000');
    expect(api.activeDifficulty).toHaveBeenCalledWith(first.endpoint);
    await service.prepareWorkDifficulty(1);
    expect(api.activeDifficulty).toHaveBeenCalledTimes(1);

    settings.settings.serverAPI = 'https://other-fastcoin.example/rpc';
    api.activeDifficulty.and.returnValue(Promise.resolve({ network_minimum: 'ffffffe000000000' }));
    const second = await service.prepareWorkDifficulty(1);
    expect(second.endpoint).toBe(settings.settings.serverAPI);
    expect(second.networkMinimum).toBe('ffffffe000000000');
    expect(api.activeDifficulty).toHaveBeenCalledTimes(2);
  });

  it('restarts a difficulty lookup if the configured endpoint changes while it is pending', async () => {
    const { service, settings, api } = makeService();
    let finishFirst;
    api.activeDifficulty.and.callFake((endpoint: string) => endpoint === 'http://fastcoin.local:45100'
      ? new Promise(resolve => { finishFirst = resolve; })
      : Promise.resolve({ network_minimum: 'ffffffe000000000' }));

    const pending = service.prepareWorkDifficulty(1);
    await Promise.resolve();
    settings.settings.serverAPI = 'https://other-fastcoin.example/rpc';
    finishFirst({ network_minimum: 'fffffff000000000' });

    const prepared = await pending;
    expect(prepared.endpoint).toBe(settings.settings.serverAPI);
    expect(prepared.networkMinimum).toBe('ffffffe000000000');
    expect(api.activeDifficulty).toHaveBeenCalledTimes(2);
  });

  it('keeps same-hash queue jobs separate when their endpoint or difficulty differs', async () => {
    const { service } = makeService();
    service.processingQueueItem = true;
    const first = { endpoint: 'http://fastcoin.local:45100', networkMinimum: 'fffffff000000000',
      multiplier: 1, difficulty: 'fffffff000000000' };
    const second = { endpoint: 'http://fastcoin.local:45100', networkMinimum: 'fffffff000000000',
      multiplier: 2, difficulty: 'fffffff800000000' };
    const firstPromise = service.addQueueItem('same-hash', first);
    const duplicatePromise = service.addQueueItem('same-hash', first);
    const strongerPromise = service.addQueueItem('same-hash', second);

    expect(service.PoWPool.length).toBe(2);
    expect(duplicatePromise).toBe(firstPromise);
    expect(strongerPromise).not.toBe(firstPromise);
  });

  it('reprepares and regenerates work when the endpoint changes during queued work', async () => {
    const { service, settings, api } = makeService();
    let finishFirst;
    api.workGenerate.and.callFake((_hash: string, _difficulty: string, _workServer: string, endpoint: string) => {
      if (endpoint === 'http://fastcoin.local:45100') {
        return new Promise(resolve => { finishFirst = resolve; });
      }
      return Promise.resolve({ work: '0123456789abcdef' });
    });
    const pending = service.getPow('frontier-hash', 1);
    while (!finishFirst) await new Promise(resolve => setTimeout(resolve, 0));

    settings.settings.serverAPI = 'https://other-fastcoin.example/rpc';
    finishFirst({ work: '0123456789abcdef' });
    const result: any = await pending;

    expect(api.activeDifficulty).toHaveBeenCalledWith('https://other-fastcoin.example/rpc');
    expect(api.workGenerate.calls.allArgs().map(args => args[3]))
      .toEqual(['http://fastcoin.local:45100', 'https://other-fastcoin.example/rpc']);
    expect(result.work).toBe('0123456789abcdef');
  });

  it('rejects server work that does not meet the requested threshold', async () => {
    const { service, api, util } = makeService();
    util.nano.validateWork.and.returnValue(false);
    await expectAsync(service.getPow('frontier-hash', 1)).toBeRejected();
    expect(api.workGenerate).toHaveBeenCalled();
  });

  it('clamps Fastcoin receive work to the node minimum and preserves Nano receive work', async () => {
    const fastcoin = makeService('fastcoin');
    const receive = await fastcoin.service.prepareWorkDifficulty(1 / 64);
    expect(receive.multiplier).toBe(1);
    expect(receive.difficulty).toBe('fffffff000000000');

    const nano = makeService('nano');
    const nanoReceive = await nano.service.prepareWorkDifficulty(1 / 64);
    expect(nanoReceive.multiplier).toBe(1 / 64);
    expect(nanoReceive.networkMinimum).toBe(baseThreshold);
    expect(nano.api.activeDifficulty).not.toHaveBeenCalled();
  });

  it('rejects malformed active difficulty with a clear endpoint error', async () => {
    const { service, api } = makeService();
    api.activeDifficulty.and.returnValue(Promise.resolve({ network_minimum: 'not-hex' }));
    await expectAsync(service.prepareWorkDifficulty(1))
      .toBeRejectedWithError(/Unable to read proof-of-work minimum.*invalid active_difficulty\.network_minimum/);
  });

  it('uses the resolved network minimum when requesting server work', async () => {
    const { service, api } = makeService();
    await service.getHashServer('frontier', 1, '', 'ffffffe000000000');
    expect(api.workGenerate).toHaveBeenCalledWith('frontier', 'ffffffe000000000', '', '');
  });

  it('passes the same endpoint minimum to CPU and WebGL work generation', async () => {
    for (const source of ['clientCPU', 'clientWebGL']) {
      const { service, settings } = makeService();
      settings.settings.powSource = source;
      service.shouldContinueQueue = false;
      const generate = source === 'clientCPU'
        ? spyOn(service, 'getHashCPUWorker').and.returnValue(Promise.resolve('0123456789abcdef'))
        : spyOn(service, 'getHashWebGL').and.returnValue(Promise.resolve('0123456789abcdef'));
      const resolved = jasmine.createSpy('resolved');
      service.PoWPool.push({ hash: 'frontier', multiplier: 1, networkMinimum: 'fffffff000000000',
        promise: { resolve: resolved, reject: jasmine.createSpy('rejected') } });

      await (service as any).processNextQueueItem();
      expect(generate).toHaveBeenCalledWith('frontier', 1, 'fffffff000000000');
      expect(resolved).toHaveBeenCalled();
    }
  });
});
