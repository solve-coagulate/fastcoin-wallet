import { TestBed, inject } from '@angular/core/testing';
import BigNumber from 'bignumber.js';
import { EMPTY } from 'rxjs';
import { NoPaddingZerosPipe } from '../pipes/no-padding-zeros.pipe';

import { AddressBookService } from './address-book.service';
import { ApiService } from './api.service';
import { AppSettingsService } from './app-settings.service';
import { BitcoinReceiveService } from './bitcoin-receive.service';
import { FastcoinNodeService } from './fastcoin-node.service';
import { FastcoinWalletService } from './fastcoin-wallet.service';
import { LedgerService } from './ledger.service';
import { NanoBlockService } from './nano-block.service';
import { NotificationService } from './notification.service';
import { PriceService } from './price.service';
import { UtilService } from './util.service';
import { WalletService } from './wallet.service';
import { WebsocketService } from './websocket.service';
import { WorkPoolService } from './work-pool.service';

describe('WalletService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [WalletService,
        { provide: AddressBookService, useValue: { addressBook$: EMPTY } },
        { provide: WebsocketService, useValue: { connected$: EMPTY, newTransactions$: EMPTY } },
        ...[ApiService, AppSettingsService, FastcoinNodeService, FastcoinWalletService, LedgerService, NanoBlockService, NoPaddingZerosPipe,
          NotificationService, PriceService, UtilService, WorkPoolService].map(provide => ({ provide, useValue: {} }))]
    });
  });

  it('should be created', inject([WalletService], (service: WalletService) => {
    expect(service).toBeTruthy();
  }));

  it('restores cached Bitcoin deposits into the account and total on wallet reload', async () => {
    const account = 'nano_' + 'a'.repeat(60);
    const config = { bitcoinNetwork: 'testnet4', networkId: 'b'.repeat(64) };
    const deposit = { txid: 'c'.repeat(64), vout: 0, output_value_satoshis: '9000' };
    const cacheKey = `fastcoin-bitcoin-deposits:direct-key-v2:${JSON.stringify([config.bitcoinNetwork, config.networkId, null, null])}:${account}`;
    localStorage.setItem(cacheKey, JSON.stringify([deposit]));

    const service: any = Object.create(WalletService.prototype);
    service.fastcoinNode = { config };
    service.addressBook = { getAccountName: () => null };
    service.wallet = {
      accounts: [],
      bitcoinDeposits: [],
      bitcoinPending: new BigNumber(0),
      bitcoinDepositError: ''
    };
    const restored = await service.loadWalletAccount(3, account);

    expect(restored.bitcoinDeposits).toEqual([{ ...deposit, stale: true }]);
    expect(restored.bitcoinPending.toString()).toBe('0');
    expect(service.wallet.bitcoinDeposits).toEqual([{ ...deposit, stale: true }]);
    expect(service.wallet.bitcoinPending.toString()).toBe('0');
    localStorage.removeItem(cacheKey);
  });

  it('clears claimed Bitcoin deposits from the wallet totals and cache', () => {
    const accountID = 'nano_' + 'a'.repeat(60);
    const config = { bitcoinNetwork: 'testnet4', networkId: 'b'.repeat(64) };
    const cacheKey = `fastcoin-bitcoin-deposits:direct-key-v2:${JSON.stringify([config.bitcoinNetwork, config.networkId, null, null])}:${accountID}`;
    const account = { id: accountID, bitcoinDeposits: [{ txid: 'c'.repeat(64), vout: 0 }], bitcoinPending: new BigNumber('0.00009') };
    localStorage.setItem(cacheKey, JSON.stringify(account.bitcoinDeposits));
    const service: any = Object.create(WalletService.prototype);
    service.fastcoinNode = { config };
    service.wallet = { accounts: [account], bitcoinDeposits: account.bitcoinDeposits, bitcoinPending: account.bitcoinPending };

    service.rememberBitcoinDeposits(accountID, []);

    expect(account.bitcoinDeposits).toEqual([]);
    expect(account.bitcoinPending.toString()).toBe('0');
    expect(service.wallet.bitcoinDeposits).toEqual([]);
    expect(service.wallet.bitcoinPending.toString()).toBe('0');
    expect(localStorage.getItem(cacheKey)).toBe('[]');
    localStorage.removeItem(cacheKey);
  });

  it('queries the selected node without unlocking or signing a discovery request', async () => {
    const account: any = { id: 'nano_' + 'a'.repeat(60), frontier: null, bitcoinDeposits: [], bitcoinDepositError: '',
      keyPair: { secretKey: new Uint8Array(32) } };
    const announceBitcoinAccount = jasmine.createSpy('announceBitcoinAccount').and.resolveTo();
    const accountInfo = jasmine.createSpy('accountInfo');
    const onStatus = jasmine.createSpy('onStatus');
    const service: any = Object.create(WalletService.prototype);
    Object.assign(service, {
      wallet: { type: 'seed', accounts: [account], locked: true },
      requestWalletUnlock: jasmine.createSpy('requestWalletUnlock'),
      fastcoinWallet: { announceBitcoinAccount, clearAccount: jasmine.createSpy('clearAccount') },
      fastcoinNode: { config: {}, accountInfo },
      refreshBitcoinDeposits: jasmine.createSpy('refreshBitcoinDeposits').and.callFake(async () => {
        account.bitcoinDeposits = [{ txid: 'c'.repeat(64), vout: 1 }];
      })
    });

    await service.searchBitcoinDeposits(account.id, onStatus);

    expect(accountInfo).not.toHaveBeenCalled();
    expect(service.requestWalletUnlock).not.toHaveBeenCalled();
    expect(announceBitcoinAccount).not.toHaveBeenCalled();
    expect(service.refreshBitcoinDeposits).toHaveBeenCalledWith([account.id]);
    expect(onStatus).toHaveBeenCalledOnceWith('lookup');
  });

  it('does not check for discovery or unlock when the account is not in the wallet', async () => {
    const service: any = Object.create(WalletService.prototype);
    Object.assign(service, {
      wallet: { type: 'seed', accounts: [{ id: 'nano_' + 'a'.repeat(60) }], locked: true },
      requestWalletUnlock: jasmine.createSpy('requestWalletUnlock'),
      fastcoinWallet: { announceBitcoinAccount: jasmine.createSpy('announceBitcoinAccount') },
      fastcoinNode: { accountInfo: jasmine.createSpy('accountInfo') }
    });

    await expectAsync(service.searchBitcoinDeposits('nano_' + 'b'.repeat(60))).toBeRejectedWithError(/select a wallet account/i);

    expect(service.fastcoinNode.accountInfo).not.toHaveBeenCalled();
    expect(service.requestWalletUnlock).not.toHaveBeenCalled();
    expect(service.fastcoinWallet.announceBitcoinAccount).not.toHaveBeenCalled();
  });

  it('cancels node lookup if the account changes while the request is pending', async () => {
    const account: any = { id: 'nano_' + 'a'.repeat(60), frontier: null, bitcoinDeposits: [], bitcoinDepositError: '' };
    const controller = new AbortController();
    const service: any = Object.create(WalletService.prototype);
    Object.assign(service, {
      wallet: { type: 'seed', accounts: [account], locked: true },
      requestWalletUnlock: jasmine.createSpy('requestWalletUnlock'),
      fastcoinNode: { config: { bitcoinNetwork: 'testnet4', networkId: 'b'.repeat(64) }, endpoint: 'http://node.test' },
      refreshBitcoinDeposits: jasmine.createSpy('refreshBitcoinDeposits').and.resolveTo()
    });

    const search = service.searchBitcoinDeposits(account.id, undefined, controller.signal);
    controller.abort();
    await expectAsync(search).toBeRejectedWithError(/cancelled/);

    expect(service.requestWalletUnlock).not.toHaveBeenCalled();
  });

  it('refreshes a changed Electrum view and keeps deposits marked stale when the service goes offline', async () => {
    const deposit = { txid: 'c'.repeat(64), vout: 0, output_value_satoshis: '9000' };
    const account = { id: 'nano_' + 'a'.repeat(60), bitcoinDeposits: [deposit], bitcoinPending: new BigNumber('0.00009'),
      bitcoinDepositsStale: false, bitcoinDepositError: '' };
    const service: WalletService = Object.create(WalletService.prototype);
    const getStatus = jasmine.createSpy('getStatus');
    const refresh = spyOn(service, 'refreshBitcoinDeposits').and.resolveTo();
    Object.assign(service, {
      fastcoinNode: { config: { bitcoinNetwork: 'testnet4', networkId: 'b'.repeat(64) },
        bitcoinElectrumEndpoint: 'https://wallet.example/electrum', bitcoinStatus: getStatus },
      appSettings: { settings: { serverName: 'fastcoin' } },
      wallet: { accounts: [account], bitcoinPending: account.bitcoinPending },
      bitcoinDepositsUpdated$: { next: jasmine.createSpy('next') }
    });

    getStatus.and.resolveTo({ revision: 'epoch:1', status: 'synchronized' });
    await service.pollBitcoinDeposits();
    await service.pollBitcoinDeposits();
    expect(refresh).toHaveBeenCalledTimes(1);

    getStatus.and.resolveTo({ revision: 'epoch:2', status: 'synchronized' });
    await service.pollBitcoinDeposits();
    expect(refresh).toHaveBeenCalledTimes(2);

    getStatus.and.rejectWith(new Error('Temporarily unavailable'));
    await service.pollBitcoinDeposits();
    expect(account.bitcoinDeposits).toEqual([deposit]);
    expect(account.bitcoinDepositsStale).toBeTrue();
    expect(account.bitcoinDepositError).toBe('Temporarily unavailable');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous rows visible and only enables a mature claim after collecting both pages', async () => {
    const accountID = 'nano_' + 'a'.repeat(60);
    const deposit = { txid: 'c'.repeat(64), vout: 0, output_value_satoshis: 100,
      confirmations: 8, required_confirmations: 6, unconfirmed: false, claimable: true };
    const previous = { ...deposit, txid: 'd'.repeat(64) };
    const account = { id: accountID, bitcoinDeposits: [previous], bitcoinPending: new BigNumber('0.000001'),
      bitcoinDepositsStale: false, bitcoinDepositError: '', bitcoinDepositScope: '' };
    const cursor = { historyOffset: 0, historyOutputOffset: 16 };
    const firstPage = {
      candidates: Array.from({ length: 16 }, (_, vout) => ({ ...deposit, vout })),
      hasMore: true, next: cursor, revision: 'epoch:1'
    };
    const lastPage = {
      candidates: [{ ...deposit, vout: 16 }],
      hasMore: false, next: { historyOffset: 1, historyOutputOffset: 0 }, revision: 'epoch:1'
    };
    let finishLastPage: (page: typeof lastPage) => void;
    const pendingLastPage = new Promise<typeof lastPage>(resolve => { finishLastPage = resolve; });
    const candidates = jasmine.createSpy('candidates').and.returnValues(Promise.resolve(firstPage), pendingLastPage);
    const wallet = Object.create(WalletService.prototype);
    Object.assign(wallet, {
      fastcoinNode: { config: { bitcoinNetwork: 'testnet4', networkId: 'b'.repeat(64) }, candidates },
      wallet: { accounts: [account] },
      claimedBitcoinDepositTxids: new Map(),
      notifications: { sendInfo: jasmine.createSpy('sendInfo') },
      bitcoinDepositsUpdated$: { next: jasmine.createSpy('next') }
    });
    account.bitcoinDepositScope = wallet.bitcoinDepositCacheKey(accountID);
    spyOn(wallet, 'cacheBitcoinDeposits');
    const receives = Object.assign(Object.create(BitcoinReceiveService.prototype), { wallet }) as BitcoinReceiveService;

    const scan = wallet.refreshBitcoinDepositAccount(account);
    await Promise.resolve();
    expect(candidates).toHaveBeenCalledWith(accountID, cursor);
    const visible = receives.deposits(accountID);
    expect(visible.map(row => row.txid)).toEqual([previous.txid]);
    expect(receives.canClaim(visible[0])).toBeFalse();

    finishLastPage(lastPage);
    expect(await scan).toBeTrue();
    const completed = receives.deposits(accountID);
    expect(completed.map(row => row.txid)).toEqual([deposit.txid]);
    expect(completed[0].output_value_satoshis).toBe('1700');
    expect(receives.canClaim(completed[0])).toBeTrue();
  });

  it('preserves unmatched deposits as stale when peer-only Rust history is incomplete', async () => {
    const accountID = 'nano_' + 'a'.repeat(60);
    const previous = { txid: 'd'.repeat(64), vout: 0, output_value_satoshis: '1000', claimable: true };
    const found = { txid: 'c'.repeat(64), vout: 1, output_value_satoshis: '2000', claimable: true };
    const account: any = { id: accountID, bitcoinDeposits: [previous], bitcoinPending: new BigNumber('0.00001'),
      bitcoinDepositsStale: false, bitcoinDepositError: '', bitcoinDepositScope: '' };
    const candidates = jasmine.createSpy('candidates').and.resolveTo({ candidates: [found], hasMore: false,
      complete: false, next: { historyOffset: 0, historyOutputOffset: 0 }, revision: 'peer:1' });
    const wallet: any = Object.create(WalletService.prototype);
    Object.assign(wallet, {
      fastcoinNode: { config: { bitcoinNetwork: 'testnet4', networkId: 'b'.repeat(64) }, candidates },
      wallet: { accounts: [account] }, claimedBitcoinDepositTxids: new Map(),
      notifications: { sendInfo: jasmine.createSpy('sendInfo') },
      bitcoinDepositsUpdated$: { next: jasmine.createSpy('next') }
    });
    account.bitcoinDepositScope = wallet.bitcoinDepositCacheKey(accountID);
    spyOn(wallet, 'cacheBitcoinDeposits');

    expect(await wallet.refreshBitcoinDepositAccount(account)).toBeFalse();
    expect(account.bitcoinDeposits).toEqual([
      jasmine.objectContaining({ txid: previous.txid, stale: true }),
      jasmine.objectContaining({ txid: found.txid, stale: false })
    ]);
    expect(account.bitcoinDepositsStale).toBeTrue();
  });

});
