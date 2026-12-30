import { UtilService } from './util.service';
import { FastcoinAddressService } from './fastcoin-address.service';
import { FastcoinWalletService } from './fastcoin-wallet.service';

describe('FastcoinWalletService immature claims', () => {
  const endpoint = 'http://fastcoin-testnet.local:45100';
  const candidate = {
    required_confirmations: 1008,
    confirmations: 1,
    unconfirmed: false,
    claimable: true,
    output_value_satoshis: '1000',
    txid: '03'.repeat(32)
  };

  function createFixture() {
    const util = new UtilService();
    const addresses = new FastcoinAddressService(util);
    const publicKey = '00'.repeat(32);
    const accountAddress = addresses.fromPublicKeyHex(publicKey);
    const node: any = {
      assertNetworkVerified: jasmine.createSpy(),
      endpoint,
      accountInfo: jasmine.createSpy().and.returnValue(Promise.resolve({ unopened: true, balance: '0' })),
      work: jasmine.createSpy().and.returnValue(Promise.resolve('00'.repeat(8))),
      process: jasmine.createSpy().and.returnValue(Promise.resolve('claim-hash'))
    };
    const service = new FastcoinWalletService(util, addresses, node);
    service.account = {
      address: accountAddress,
      publicKey,
      keyPair: { publicKey: new Uint8Array(32), secretKey: new Uint8Array(64) },
      index: 0
    };
    spyOn(service as any, 'sign').and.returnValue('aa'.repeat(64));
    return { service, node, accountAddress, addresses };
  }

  it('rejects a claim before Bitcoin maturity', async () => {
    const { service, node, accountAddress } = createFixture();

    await expectAsync(service.claim({ ...candidate }, { unopened: true, balanceRaw: BigInt(0) }, accountAddress))
      .toBeRejectedWithError(/not ready/);
    expect(node.work).not.toHaveBeenCalled();
    expect(node.process).not.toHaveBeenCalled();
  });

  it('rejects a mempool-only claim at zero confirmations', async () => {
    const { service, node, accountAddress } = createFixture();

    await expectAsync(service.claim({ ...candidate, confirmations: 0, unconfirmed: true }, { unopened: true, balanceRaw: BigInt(0) }, accountAddress))
      .toBeRejectedWithError(/not ready/);
    expect(node.work).not.toHaveBeenCalled();
    expect(node.process).not.toHaveBeenCalled();
  });

  it('rejects a mempool-only claim for an existing account', async () => {
    const { service, node, accountAddress, addresses } = createFixture();
    const frontier = '11'.repeat(32);
    const representativePublicKey = '22'.repeat(32);
    const currentBalance = BigInt(7) * BigInt(10) ** BigInt(30);
    const snapshot = {
      unopened: false,
      frontier,
      balanceRaw: currentBalance,
      representativePublicKey
    };
    spyOn(service as any, 'validateCurrentFrontier').and.returnValue(Promise.resolve());

    await expectAsync(service.claim({ ...candidate, confirmations: 0, unconfirmed: true }, snapshot, accountAddress))
      .toBeRejectedWithError(/not ready/);
    expect(node.work).not.toHaveBeenCalled();
    expect(node.process).not.toHaveBeenCalled();
  });

  it('rejects a claim before signing when the pinned node network is unverified', async () => {
    const { service, node, accountAddress } = createFixture();
    node.assertNetworkVerified.and.throwError('network check failed');

    await expectAsync(service.claim({ ...candidate, confirmations: 1008 },
      { unopened: true, balanceRaw: BigInt(0) }, accountAddress)).toBeRejectedWithError(/network check failed/);

    expect((service as any).sign).not.toHaveBeenCalled();
    expect(node.work).not.toHaveBeenCalled();
    expect(node.process).not.toHaveBeenCalled();
  });
});
