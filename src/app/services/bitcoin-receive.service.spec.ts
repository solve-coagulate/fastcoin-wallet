import { BitcoinReceiveService } from './bitcoin-receive.service';
import { BehaviorSubject } from 'rxjs';

describe('BitcoinReceiveService', () => {
  let service: BitcoinReceiveService;
  let wallet: any; let claims: any; let notifications: any;
  let deposit: any; let account: any;
  beforeEach(() => {
    deposit = { txid: 'a'.repeat(64), vout: 0, output_value_satoshis: '100', confirmations: 6, required_confirmations: 6, claimable: true };
    account = { id: 'nano_account', bitcoinDeposits: [deposit], keyPair: null };
    wallet = { wallet: { accounts: [account], locked$: new BehaviorSubject(false) }, isLocked: () => false,
      getWalletAccount: () => account, requestWalletUnlock: jasmine.createSpy().and.returnValue(Promise.resolve(true)),
      markBitcoinDepositClaimed: jasmine.createSpy(), reloadBalances: jasmine.createSpy().and.returnValue(Promise.resolve()),
      refreshBitcoinDeposits: jasmine.createSpy().and.returnValue(Promise.resolve()) };
    claims = { attachAccount: jasmine.createSpy(), snapshot: jasmine.createSpy().and.returnValue(Promise.resolve({unopened: true})),
      claim: jasmine.createSpy().and.returnValue(Promise.resolve('b'.repeat(64))), clearAccount: jasmine.createSpy() };
    notifications = {sendSuccess: jasmine.createSpy(), sendWarning: jasmine.createSpy(), sendError: jasmine.createSpy()};
    service = new BitcoinReceiveService(wallet, claims, {getInitialRepresentative: () => 'nano_rep'} as any, notifications);
  });
  it('shows immature deposits but never unlocks or submits them', async () => {
    for (const change of [{confirmations: 5}, {confirmations: 0, unconfirmed: true}, {required_confirmations: 0}, {required_confirmations: undefined}]) {
      const row = {...service.deposits()[0], ...change};
      expect(service.canClaim(row)).toBe(false);
      expect(service.status(row)).not.toBe('Ready to receive');
      await service.receive(row);
    }
    expect(wallet.requestWalletUnlock).not.toHaveBeenCalled();
    expect(claims.claim).not.toHaveBeenCalled();
  });
  it('groups matching outputs once per account and txid with exact integer amounts', () => {
    account.bitcoinDeposits.push({...deposit, vout: 1, output_value_satoshis: '9007199254740993'});
    wallet.wallet.accounts.push({...account, id: 'nano_other', bitcoinDeposits: [deposit]});
    const rows = service.deposits();
    expect(rows.length).toBe(2);
    expect(rows[0].output_value_satoshis).toBe('9007199254741093');
    expect(service.deposits('nano_other').length).toBe(1);
  });
  it('prompts a locked wallet and attaches the new signing account after unlock', async () => {
    wallet.isLocked = () => true;
    const unlocked = {...account, keyPair: {secretKey: 'new-key'}};
    wallet.requestWalletUnlock.and.callFake(async () => { account = unlocked; return true; });
    await service.receive(service.deposits()[0]);
    expect(wallet.requestWalletUnlock).toHaveBeenCalledTimes(1);
    expect(claims.attachAccount).toHaveBeenCalledWith(unlocked);
    expect(claims.claim).toHaveBeenCalledWith(jasmine.objectContaining({confirmations: 6}), {unopened: true}, 'fast_rep');
    expect(wallet.markBitcoinDepositClaimed).toHaveBeenCalledWith('nano_account', deposit.txid);
  });
  it('cancels cleanly when unlock is declined', async () => {
    wallet.isLocked = () => true;
    wallet.requestWalletUnlock.and.returnValue(Promise.resolve(false));
    const row = service.deposits()[0];
    await service.receive(row);
    expect(claims.claim).not.toHaveBeenCalled();
    expect(service.isSubmitting(row)).toBe(false);
  });
  it('clears the signer if the wallet locks during an in-flight claim', async () => {
    let finishWork: () => void;
    let signingAccount: any;
    const workPending = new Promise<void>(resolve => { finishWork = resolve; });
    claims.attachAccount.and.callFake(value => { signingAccount = value; });
    claims.clearAccount.and.callFake(() => { signingAccount = null; });
    claims.claim.and.callFake(async () => {
      await workPending;
      if (!signingAccount) throw new Error('Unlock the Nault wallet to sign Fastcoin transactions');
      return 'b'.repeat(64);
    });
    const receiving = service.receive(service.deposits()[0]);
    // Let the serialized operation resolve its account and snapshot before locking.
    await Promise.resolve();
    await Promise.resolve();
    expect(claims.claim).toHaveBeenCalled();
    wallet.wallet.locked$.next(true);
    expect(claims.clearAccount).toHaveBeenCalledWith(true);
    finishWork();
    await receiving;
    expect(wallet.markBitcoinDepositClaimed).not.toHaveBeenCalled();
    expect(notifications.sendError).toHaveBeenCalledWith(
      'Error claiming transaction: Unlock the Nault wallet to sign Fastcoin transactions');
    expect(service.isSubmitting(service.deposits()[0])).toBe(false);
  });
  it('rechecks maturity after unlocking and blocks stale cached deposits', async () => {
    wallet.isLocked = () => true;
    wallet.requestWalletUnlock.and.callFake(async () => { deposit.confirmations = 5; return true; });
    await service.receive(service.deposits()[0]);
    expect(claims.claim).not.toHaveBeenCalled();
    account.bitcoinDepositsStale = true;
    expect(service.canClaim(service.deposits()[0])).toBe(false);
  });
  it('serializes claims and suppresses duplicate clicks across views', async () => {
    const row = service.deposits()[0];
    await Promise.all([service.receive(row), service.receive(row)]);
    expect(claims.claim).toHaveBeenCalledTimes(1);
    expect(service.isSubmitting(row)).toBe(false);
  });
  it('keeps deferred claims visible and reports signing errors', async () => {
    claims.claim.and.returnValue(Promise.resolve('deferred:hash'));
    await service.receive(service.deposits()[0]);
    expect(wallet.markBitcoinDepositClaimed).not.toHaveBeenCalled();
    expect(notifications.sendWarning).toHaveBeenCalled();
    claims.claim.and.returnValue(Promise.reject(new Error('signing failed')));
    await service.receive(service.deposits()[0]);
    expect(notifications.sendError).toHaveBeenCalledWith('Error claiming transaction: signing failed');
    expect(service.isSubmitting(service.deposits()[0])).toBe(false);
  });
});
