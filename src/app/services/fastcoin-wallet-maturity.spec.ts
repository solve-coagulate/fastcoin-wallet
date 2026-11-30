import { UtilService } from './util.service';
import { FastcoinAddressService } from './fastcoin-address.service';
import { FastcoinWalletService } from './fastcoin-wallet.service';

describe('FastcoinWalletService immature claims', () => {
  const endpoint = 'http://fastcoin-testnet.local:45100';
  const candidate = {
    required_confirmations: 1008,
    confirmations: 1,
    unconfirmed: false,
    output_value_satoshis: '1000',
    txid: '03'.repeat(32)
  };

  function createFixture() {
    const util = new UtilService();
    const addresses = new FastcoinAddressService(util);
    const publicKey = '00'.repeat(32);
    const accountAddress = addresses.fromPublicKeyHex(publicKey);
    const node: any = {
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

  it('submits an included claim before Bitcoin maturity', async () => {
    const { service, node, accountAddress } = createFixture();

    await expectAsync(service.claim({ ...candidate }, { unopened: true, balanceRaw: BigInt(0) }, accountAddress))
      .toBeResolvedTo('claim-hash');

    const block = node.process.calls.mostRecent().args[0];
    expect(block.type).toBe('state');
    expect(block.link).toBe(candidate.txid);
    expect(block.balance).toBe((BigInt(candidate.output_value_satoshis) * BigInt(10) ** BigInt(22)).toString());
  });

  it('submits a mempool-only claim at zero confirmations', async () => {
    const { service, node, accountAddress } = createFixture();

    await expectAsync(service.claim({ ...candidate, confirmations: 0, unconfirmed: true }, { unopened: true, balanceRaw: BigInt(0) }, accountAddress))
      .toBeResolvedTo('claim-hash');

    const block = node.process.calls.mostRecent().args[0];
    expect(block.type).toBe('state');
    expect(block.link).toBe(candidate.txid);
    expect(block.balance).toBe((BigInt(candidate.output_value_satoshis) * BigInt(10) ** BigInt(22)).toString());
    expect(node.work).toHaveBeenCalled();
    expect(node.process.calls.mostRecent().args[1]).toBe('open');
  });

  it('submits a mempool-only claim as a normal receive for an existing account', async () => {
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
      .toBeResolvedTo('claim-hash');

    const block = node.process.calls.mostRecent().args[0];
    expect(block.type).toBe('state');
    expect(block.previous).toBe(frontier);
    expect(block.representative).toBe(addresses.toTransport(representativePublicKey));
    expect(block.balance).toBe((currentBalance + BigInt(candidate.output_value_satoshis) * BigInt(10) ** BigInt(22)).toString());
    expect(block.link).toBe(candidate.txid);
    expect(node.work.calls.mostRecent().args[2]).toBe(frontier);
    expect(node.process.calls.mostRecent().args[1]).toBe('receive');
  });
});
