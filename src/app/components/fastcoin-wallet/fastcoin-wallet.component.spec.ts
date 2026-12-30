import { FastcoinWalletComponent } from './fastcoin-wallet.component';

describe('FastcoinWalletComponent funding address', () => {
  it('derives an address without unlocking or querying node account state', async () => {
    const addresses: any = {decode: jasmine.createSpy().and.returnValue('public-key'),
      depositAddress: jasmine.createSpy().and.returnValue(Promise.resolve('tb1qaddress'))};
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'testnet4'}} as any, addresses, {} as any);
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
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'mainnet'}} as any, addresses, {} as any);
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
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'regtest'}} as any, addresses, {} as any);
    component.naultAccount = {id: 'nano_old'};
    const loading = component.refresh();
    component.naultAccount = null;
    await component.refresh();
    resolve('bcrt1qold');
    await loading;
    expect(component.account).toBe(null);
    expect(component.fundingAddress).toBe('');
  });
  it('requests a peer search for the account shown beside the Bitcoin address', async () => {
    const wallet: any = {
      searchBitcoinDeposits: jasmine.createSpy().and.resolveTo(),
      getWalletAccount: () => ({ bitcoinDeposits: [{ txid: 'a'.repeat(64) }] })
    };
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'testnet4'}} as any,
      {decode: () => 'public-key', depositAddress: () => Promise.resolve('tb1qaddress')} as any, wallet);
    component.naultAccount = { id: 'nano_account' };

    await component.checkBitcoinDeposits();

    expect(wallet.searchBitcoinDeposits).toHaveBeenCalledWith('nano_account', jasmine.any(Function), jasmine.any(AbortSignal));
    expect(component.depositCheckStatus).toContain('1 Bitcoin deposit found');
  });

  it('tells the user the search is waiting for wallet authorization', async () => {
    let finishSearch: () => void;
    const wallet: any = {
      getWalletAccount: () => ({}),
      searchBitcoinDeposits: (_id, onStatus) => {
        onStatus('unlock');
        return new Promise<void>(resolve => finishSearch = resolve);
      }
    };
    const component = new FastcoinWalletComponent({} as any, {} as any, wallet);
    component.naultAccount = { id: 'nano_account' };

    const search = component.checkBitcoinDeposits();
    expect(component.depositCheckStatus).toContain('Unlock your wallet');
    finishSearch();
    await search;
  });

  it('exposes the search control only for an account in the wallet', () => {
    const account = { id: 'nano_account' };
    const wallet = { getWalletAccount: (id: string) => id === account.id ? account : undefined };
    const component = new FastcoinWalletComponent({} as any, {} as any, wallet as any);

    component.account = { id: 'nano_other' };
    expect(component.canCheckDeposits).toBeFalse();
    component.account = account;
    expect(component.canCheckDeposits).toBeTrue();
  });

  it('hides the search control after the account has ledger or Bitcoin transaction history', () => {
    const account: any = { id: 'nano_account', frontier: 'f'.repeat(64), bitcoinDeposits: [] };
    const wallet: any = { getWalletAccount: () => account };
    const component = new FastcoinWalletComponent({} as any, {} as any, wallet);
    component.account = account;
    expect(component.canCheckDeposits).toBeFalse();

    account.frontier = null;
    account.bitcoinDeposits = [{ txid: 'a'.repeat(64), vout: 1 }];
    expect(component.canCheckDeposits).toBeFalse();

    account.bitcoinDeposits = [];
    account.bitcoinPending = { gt: () => true };
    expect(component.canCheckDeposits).toBeFalse();
  });

  it('lets the new account start its own search while the old one finishes', async () => {
    let finishFirst: () => void;
    let firstSignal: AbortSignal;
    const wallet: any = {
      getWalletAccount: () => ({}),
      searchBitcoinDeposits: jasmine.createSpy().and.callFake((id, onStatus, signal) => {
        if (id === 'nano_first') {
          firstSignal = signal;
          return new Promise<void>(resolve => finishFirst = () => {
            onStatus('unlock');
            resolve();
          });
        }
        onStatus('lookup');
        return Promise.resolve();
      })
    };
    const component = new FastcoinWalletComponent({config: {bitcoinNetwork: 'testnet4'}} as any,
      {decode: () => 'key', depositAddress: () => Promise.resolve('tb1qaddress')} as any, wallet);
    component.naultAccount = { id: 'nano_first' };
    const firstSearch = component.checkBitcoinDeposits();
    expect(component.checkingDeposits).toBeTrue();

    component.naultAccount = { id: 'nano_second' };
    component.ngOnChanges();
    expect(firstSignal.aborted).toBeTrue();
    expect(component.checkingDeposits).toBeFalse();
    expect(component.depositCheckStatus).toBe('');

    await component.checkBitcoinDeposits();
    finishFirst();
    await firstSearch;
    expect(component.depositCheckStatus).toContain('This node has not found');
  });
});
