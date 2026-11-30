import { FastcoinWalletComponent } from './fastcoin-wallet.component';

describe('FastcoinWalletComponent funding address', () => {
  it('derives an address without unlocking or querying node account state', async () => {
    const addresses: any = {decode: jasmine.createSpy().and.returnValue('public-key'),
      depositAddress: jasmine.createSpy().and.returnValue(Promise.resolve('tb1qaddress'))};
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'testnet4'}} as any, addresses);
    component.naultAccount = {id: 'nano_account'};
    await component.refresh();
    expect(addresses.decode).toHaveBeenCalledWith('fast_account');
    expect(addresses.depositAddress).toHaveBeenCalledWith('public-key', 'testnet4');
    expect(component.fundingNetwork).toBe('Bitcoin Testnet4');
    expect(component.fundingAccount).toBe('fast_account');
    expect(component.fundingAddress).toBe('tb1qaddress');
    expect(component.fundingQr).toContain('data:image/png');
  });
  it('derives a mainnet funding address and labels the real-Bitcoin network', async () => {
    const addresses: any = {decode: jasmine.createSpy().and.returnValue('public-key'),
      depositAddress: jasmine.createSpy().and.returnValue(Promise.resolve('bc1qaddress'))};
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'mainnet'}} as any, addresses);
    component.naultAccount = {id: 'nano_account'};
    await component.refresh();
    expect(addresses.depositAddress).toHaveBeenCalledWith('public-key', 'mainnet');
    expect(component.fundingNetwork).toBe('Bitcoin mainnet');
    expect(component.fundingAddress).toBe('bc1qaddress');
    expect(component.fundingQr).toContain('data:image/png');
  });
  it('ignores a late address result after changing accounts', async () => {
    let resolve: any;
    const addresses: any = {decode: () => 'key', depositAddress: () => new Promise(done => resolve = done)};
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'regtest'}} as any, addresses);
    component.naultAccount = {id: 'nano_old'};
    const loading = component.refresh();
    component.naultAccount = null;
    await component.refresh();
    resolve('bcrt1qold');
    await loading;
    expect(component.account).toBe(null);
    expect(component.fundingAddress).toBe('');
  });
});
