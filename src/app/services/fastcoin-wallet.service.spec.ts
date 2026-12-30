import { UtilService } from './util.service';
import { FastcoinAddressService } from './fastcoin-address.service';
import { FastcoinNodeService } from './fastcoin-node.service';
import { FastcoinWalletService } from './fastcoin-wallet.service';

describe('FastcoinWalletService', () => {
  let service: FastcoinWalletService;
  let address: string;

  beforeEach(() => {
    const util = new UtilService();
    const addresses = new FastcoinAddressService(util);
    address = addresses.fromPublicKeyHex('00'.repeat(32)).replace(/^fast_/, 'nano_');
    service = new FastcoinWalletService(util, addresses, {} as any);
  });

  it('attaches to the selected Nault account without creating a second seed vault', () => {
    const keyPair = { publicKey: new Uint8Array(32), secretKey: new Uint8Array(64) };
    const account = service.attachAccount({ id: address, keyPair, secret: keyPair.secretKey, index: 2 });
    expect(account.address.startsWith('fast_')).toBeTrue();
    expect(account.keyPair).toBe(keyPair);
    expect(account.index).toBe(2);
    expect(service.canSign()).toBeTrue();
  });

  it('keeps watch-only selected accounts available for reads but not signing', () => {
    const account = service.attachAccount({ id: address, index: 0 });
    expect(account.address.startsWith('fast_')).toBeTrue();
    expect(service.canSign()).toBeFalse();
    expect(() => (service as any).requireSigner()).toThrowError(/Unlock the Nault wallet/);
  });

  it('clears and zeroes cached signing material when Nault locks the selected account', () => {
    const secretKey = new Uint8Array(64).fill(7);
    const keyPair = { publicKey: new Uint8Array(32), secretKey };
    service.attachAccount({ id: address, keyPair, index: 0 });
    expect(service.canSign()).toBeTrue();
    service.clearAccount(true);
    service.attachAccount({ id: address, keyPair: null, secret: null, index: 0 });
    expect(service.canSign()).toBeFalse();
    expect(Array.from(secretKey).every(value => value === 0)).toBeTrue();
    expect(service.account.keyPair).toBeNull();
  });

  it('reuses the cached announcement signature while the wallet is locked', async () => {
    const util = new UtilService();
    const addresses = new FastcoinAddressService(util);
    const keyPair = util.account.generateAccountKeyPair(util.hex.toUint8('ab'.repeat(32)), true);
    const accountID = util.account.getPublicAccountID(keyPair.publicKey);
    const node: any = {
      assertNetworkVerified: jasmine.createSpy(),
      endpoint: 'http://127.0.0.1:45100',
      config: { networkId: 'test-network' },
      work: jasmine.createSpy().and.returnValue(Promise.resolve('f'.repeat(16))),
      announceBitcoinAccount: jasmine.createSpy().and.returnValue(Promise.resolve())
    };
    service = new FastcoinWalletService(util, addresses, node);
    const signatureKey = `fastcoin-bitcoin-announcement-signature-v1:test-network:${util.hex.fromUint8(keyPair.publicKey).toLowerCase()}`;
    try {
      await service.announceBitcoinAccount({ id: accountID, keyPair, index: 0 });
      const unlockedBlock = node.announceBitcoinAccount.calls.mostRecent().args[0];
      service.clearAccount(true);
      await service.announceBitcoinAccount({ id: accountID, keyPair: null, index: 0 });
      const lockedBlock = node.announceBitcoinAccount.calls.mostRecent().args[0];
      expect(lockedBlock.signature).toBe(unlockedBlock.signature);
      expect(lockedBlock.work).toBe('f'.repeat(16));
      expect(node.work).toHaveBeenCalledTimes(2);
      expect(Array.from(keyPair.secretKey).every(value => value === 0)).toBeTrue();
    } finally {
      localStorage.removeItem(signatureKey);
      service.clearAccount(false);
    }
  });

  it('clears the attached account when Nault has no selected account', () => {
    service.attachAccount({ id: address, index: 0 });
    expect(service.attachAccount(null)).toBeNull();
    expect(service.account).toBeNull();
  });

  it('forwards the expanded-key flag when signing a claim with an expanded-key wallet', () => {
    const expanded = new Uint8Array(64).fill(9);
    const secretKey = new Uint8Array(64).fill(3);
    service.account = { address, publicKey: '00'.repeat(32), index: 0, keyPair: { publicKey: new Uint8Array(32), secretKey, expanded } };
    const detached = spyOn(window['nacl'].sign, 'detached').and.returnValue(new Uint8Array(64));
    (service as any).sign(new Uint8Array(32).fill(1));
    expect(detached).toHaveBeenCalledWith(jasmine.any(Uint8Array), secretKey, expanded);
  });

  it('produces a verifiable signature with a deterministic expanded-key fixture', () => {
    const util = new UtilService();
    const keyPair = util.account.generateAccountKeyPair(util.hex.toUint8('ab'.repeat(32)), true);
    service.account = { address, publicKey: util.hex.fromUint8(keyPair.publicKey), index: 0, keyPair };
    const hash = util.hex.toUint8('cd'.repeat(32));
    const signature = util.hex.toUint8((service as any).sign(hash));
    expect(window['nacl'].sign.detached.verify(hash, signature, keyPair.publicKey)).toBeTrue();
  });

  function epochFrontierFixture(signatureIsValid: boolean): any {
    const util = new UtilService();
    const signer = new Uint8Array(32).fill(0);
    const keyPair = { publicKey: signer, secretKey: new Uint8Array(64) };
    const account: any = { address, publicKey: '00'.repeat(32), keyPair, index: 0 };
    const frontier = '01'.repeat(32);
    const current = { unopened: false, balance: '5', frontier, representative: address.replace(/^fast_/, 'nano_') };
    const epochLink = Array.from('epoch v2 block', c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0');
    const block = { type: 'state', account: current.representative, previous: '02'.repeat(32), representative: current.representative,
      balance: '5', link: epochLink, signature: '03'.repeat(64) };
    spyOn(util.nano, 'hashStateBlock').and.returnValue(util.hex.toUint8(frontier));
    const verifySignature = spyOn(window['nacl'].sign.detached, 'verify').and.returnValue(signatureIsValid);
    const node: any = {
      assertNetworkVerified: jasmine.createSpy(),
      accountInfo: jasmine.createSpy().and.returnValue(Promise.resolve(current)),
      blockInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ subtype: 'epoch', contents: block }))
    };
    (service as any).node = node;
    (service as any).util = util;
    const snapshot = { unopened: false, balanceRaw: BigInt(5), frontier, representative: current.representative };
    return {
      result: (service as any).validateCurrentFrontier(account, snapshot),
      verifySignature,
      epochPublicKey: util.hex.toUint8(util.account.getAccountPublicKey(FastcoinNodeService.epochSignerAddress))
    };
  }

  it('accepts a correctly signed Fastcoin epoch frontier before another claim', async () => {
    const fixture = epochFrontierFixture(true);
    await expectAsync(fixture.result).toBeResolved();
    expect(fixture.verifySignature.calls.mostRecent().args[2]).toEqual(fixture.epochPublicKey);
  });

  it('rejects a forged Fastcoin epoch frontier before another claim', async () => {
    const fixture = epochFrontierFixture(false);
    await expectAsync(fixture.result).toBeRejectedWithError(/epoch frontier signature is invalid/);
    expect(fixture.verifySignature.calls.mostRecent().args[2]).toEqual(fixture.epochPublicKey);
  });

  it('aborts a Bitcoin claim before signing if Server Settings changes during work generation', async () => {
    let endpoint = 'http://fast-a.local:45100';
    const util = new UtilService();
    const addresses = new FastcoinAddressService(util);
    const keyPair = util.account.generateAccountKeyPair(util.hex.toUint8('ab'.repeat(32)), true);
    const repAddress = addresses.fromPublicKeyHex('11'.repeat(32));
    const node: any = {
      assertNetworkVerified: jasmine.createSpy(),
      get endpoint() { return endpoint; },
      accountInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ unopened: true, balance: '0' })),
      work: jasmine.createSpy().and.callFake(async () => { endpoint = 'http://fast-b.local:45100'; return '0'.repeat(16); }),
      process: jasmine.createSpy().and.returnValue(Promise.resolve('aa'.repeat(32)))
    };
    service = new FastcoinWalletService(util, addresses, node);
    service.account = { address: addresses.fromPublicKeyHex(util.hex.fromUint8(keyPair.publicKey)),
      publicKey: util.hex.fromUint8(keyPair.publicKey), keyPair, index: 0 };
    const sign = spyOn(service as any, 'sign').and.returnValue('bb'.repeat(64));
    const candidate = {
      claimable: true, required_confirmations: 1008, confirmations: 1008, output_value_satoshis: '1000', fastcoin_network_id: '01'.repeat(32),
      bitcoin_genesis: '02'.repeat(32), raw_transaction: '01', txid: '03'.repeat(32), vout: 0,
      bitcoin_header: '04'.repeat(32), bitcoin_height: 1008, transaction_index: 0, merkle_branch: []
    };

    await expectAsync(service.claim(candidate, { unopened: true, balanceRaw: BigInt(0) }, repAddress))
      .toBeRejectedWithError(/API Server changed/);
    expect(node.accountInfo).toHaveBeenCalledWith(jasmine.any(String), 'http://fast-a.local:45100');
    expect(node.work).toHaveBeenCalledWith(jasmine.any(String), jasmine.any(String), jasmine.any(String), 'http://fast-a.local:45100');
    expect(sign).not.toHaveBeenCalled();
    expect(node.process).not.toHaveBeenCalled();
  });

  it('submits an ordinary Nano state block with only the Bitcoin txid in link', async () => {
    const util = new UtilService();
    const addresses = new FastcoinAddressService(util);
    const keyPair = util.account.generateAccountKeyPair(util.hex.toUint8('ab'.repeat(32)), true);
    const accountPublicKey = util.hex.fromUint8(keyPair.publicKey).toLowerCase();
    const accountAddress = addresses.fromPublicKeyHex(accountPublicKey);
    const process = jasmine.createSpy().and.returnValue(Promise.resolve('aa'.repeat(32)));
    const node: any = {
      assertNetworkVerified: jasmine.createSpy(),
      endpoint: 'http://fast.local:45100',
      accountInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ unopened: true, balance: '0' })),
      work: jasmine.createSpy().and.returnValue(Promise.resolve('00'.repeat(8))), process
    };
    service = new FastcoinWalletService(util, addresses, node);
    service.account = { address: accountAddress, publicKey: accountPublicKey, keyPair, index: 0 };
    const txid = '23'.repeat(32);
    const candidate = { claimable: true, required_confirmations: 1008, confirmations: 1008, output_value_satoshis: '1000', txid };
    const hash = spyOn(util.nano, 'hashStateBlock').and.callThrough();
    await service.claim(candidate, { unopened: true, balanceRaw: BigInt(0) }, accountAddress);
    const block = process.calls.mostRecent().args[0];
    expect(block.type).toBe('state');
    expect(block.account).toBe(addresses.toTransport(accountPublicKey));
    expect(block.representative).toBe(addresses.toTransport(addresses.decode(accountAddress)));
    expect(block.link).toBe(txid);
    expect(block.balance).toBe((BigInt(1000) * BigInt(10) ** BigInt(22)).toString());
    expect(block.fastcoin_network_id).toBeUndefined();
    expect(block.raw_transaction).toBeUndefined();
    expect(block.vout).toBeUndefined();
    expect(process.calls.mostRecent().args[1]).toBe('open');
    expect(hash).toHaveBeenCalledWith(jasmine.objectContaining({ type: 'state', link: txid }));
  });
});
