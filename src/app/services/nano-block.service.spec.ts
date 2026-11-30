import { NanoBlockService } from './nano-block.service';
import { UtilService } from './util.service';
import { FastcoinNodeService } from './fastcoin-node.service';

describe('NanoBlockService Fastcoin frontier handling', () => {
  function serviceWithNodeRep(representative: string): NanoBlockService {
    const service: any = Object.create(NanoBlockService.prototype);
    service.fastcoinNode = { config: { representative } };
    return service;
  }

  it('uses only the configured Fastcoin node representative for an unopened account', () => {
    expect(serviceWithNodeRep('fast_test').getInitialRepresentative()).toBe('nano_test');
  });

  it('fails clearly instead of selecting a Nano production representative when none is configured', () => {
    expect(() => serviceWithNodeRep('').getInitialRepresentative()).toThrowError(/Configure a Fastcoin node voting representative/);
  });

  it('uses the Fastcoin dev epoch signer and not Nano production authority', () => {
    expect(FastcoinNodeService.epochSignerAddress).toBe('fast_1i6cbheobadkir9fcn5mttgpwqwaw5tom1yf3f4mfbs9moska5zfan6mkar6');
    expect(FastcoinNodeService.epochSignerAddress).not.toContain('nano_');
    expect(new UtilService().account.getAccountPublicKey(FastcoinNodeService.epochSignerAddress))
      .toBe('408a4bd954a172860ed55073d69d6e5f88e0f55983cd0b4536a7279d73240fed');
  });

  it('aborts a send before signing when Server Settings changes during frontier verification', async () => {
    let serverAPI = 'http://fast-a.local:45100';
    const service: any = Object.create(NanoBlockService.prototype);
    const api: any = {
      accountInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ frontier: 'a'.repeat(64), balance: '100', representative: 'fast_rep' })),
      process: jasmine.createSpy().and.returnValue(Promise.resolve({ hash: 'b'.repeat(64) }))
    };
    service.settings = { settings: { serverName: 'fastcoin', get serverAPI() { return serverAPI; } } };
    service.api = api;
    service.util = { account: { getAccountPublicKey: () => '01'.repeat(32) } };
    service.validateAccount = async () => { serverAPI = 'http://fast-b.local:45100'; };
    service.signStateBlock = jasmine.createSpy();
    service.workPool = { workExists: () => true, getWork: jasmine.createSpy().and.returnValue(Promise.resolve('0'.repeat(16))) };
    service.notifications = { sendInfo: jasmine.createSpy(), removeNotification: jasmine.createSpy() };

    await expectAsync(service.generateSend({ id: 'nano_account', index: 0, keyPair: {} }, 'nano_destination', '1'))
      .toBeRejectedWithError(/API Server changed/);
    expect(api.accountInfo).toHaveBeenCalledWith('nano_account', 'http://fast-a.local:45100');
    expect(service.signStateBlock).not.toHaveBeenCalled();
    expect(api.process).not.toHaveBeenCalled();
  });

  it('aborts a receive before submission when Server Settings changes while work is generated', async () => {
    let serverAPI = 'http://fast-a.local:45100';
    const service: any = Object.create(NanoBlockService.prototype);
    const api: any = {
      accountInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ frontier: 'a'.repeat(64), balance: '100', representative: 'fast_rep' })),
      blocksInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ blocks: { ['c'.repeat(64)]: { amount: '1' } } })),
      process: jasmine.createSpy().and.returnValue(Promise.resolve({ hash: 'b'.repeat(64) }))
    };
    service.settings = { settings: { serverName: 'fastcoin', get serverAPI() { return serverAPI; } } };
    service.api = api;
    service.zeroHash = '0'.repeat(64);
    service.util = { account: { getAccountPublicKey: () => '01'.repeat(32) } };
    service.validateAccount = jasmine.createSpy().and.returnValue(Promise.resolve());
    service.getInitialRepresentative = () => 'nano_rep';
    service.signStateBlock = jasmine.createSpy();
    service.workPool = {
      workExists: () => true,
      getWork: jasmine.createSpy().and.callFake(async () => { serverAPI = 'http://fast-b.local:45100'; return '0'.repeat(16); }),
      removeFromCache: jasmine.createSpy()
    };
    service.notifications = { sendInfo: jasmine.createSpy(), removeNotification: jasmine.createSpy() };

    await expectAsync(service.generateReceive({ id: 'nano_account', index: 0, keyPair: {} }, 'c'.repeat(64)))
      .toBeRejectedWithError(/API Server changed/);
    expect(api.blocksInfo).toHaveBeenCalledWith(['c'.repeat(64)], 'http://fast-a.local:45100');
    expect(service.signStateBlock).toHaveBeenCalled();
    expect(api.process).not.toHaveBeenCalled();
  });
});
