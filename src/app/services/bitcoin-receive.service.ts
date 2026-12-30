import { Injectable } from '@angular/core';
import BigNumber from 'bignumber.js';
import { WalletService } from './wallet.service';
import { FastcoinWalletService } from './fastcoin-wallet.service';
import { NanoBlockService } from './nano-block.service';
import { NotificationService } from './notification.service';

/** Wallet receive policy only; the node independently validates every claim. */
@Injectable({ providedIn: 'root' })
export class BitcoinReceiveService {
  private queue: Promise<void> = Promise.resolve();
  private submitting = new Set<string>();
  constructor(private wallet: WalletService, private claims: FastcoinWalletService,
    private blocks: NanoBlockService, private notifications: NotificationService) {
    // This service lives for the application lifetime. Clear any in-flight signing
    // material as soon as the user locks, including while proof of work is pending.
    this.wallet.wallet.locked$.subscribe(locked => {
      if (locked) this.claims.clearAccount(true);
    });
  }

  deposits(accountID?: string): any[] {
    const grouped = new Map<string, any>();
    for (const account of this.wallet.wallet.accounts) {
      if (accountID && account.id !== accountID) continue;
      for (const deposit of account.bitcoinDeposits || []) {
        const key = `${account.id}:${deposit.txid}`;
        const row = grouped.get(key);
        if (row) {
          row.output_value_satoshis = new BigNumber(row.output_value_satoshis).plus(deposit.output_value_satoshis).toFixed(0);
          row.confirmations = Math.min(Number(row.confirmations), Number(deposit.confirmations));
          row.required_confirmations = Math.max(Number(row.required_confirmations), Number(deposit.required_confirmations));
          row.unconfirmed = row.unconfirmed || deposit.unconfirmed;
          row.stale = row.stale || (deposit.stale === undefined
            ? !!account.bitcoinDepositsStale || !!account.bitcoinDepositError
            : !!deposit.stale || !!account.bitcoinDepositError);
        } else grouped.set(key, { ...deposit, account: account.id,
          stale: deposit.stale === undefined
            ? !!account.bitcoinDepositsStale || !!account.bitcoinDepositError
            : !!deposit.stale || !!account.bitcoinDepositError });
      }
    }
    return Array.from(grouped.values()).map(row => ({ ...row,
      fast_amount_display: new BigNumber(row.output_value_satoshis).div(100000000).toFixed(),
    }));
  }

  canClaim(deposit: any): boolean {
    const required = Number(deposit && deposit.required_confirmations);
    const confirmations = Number(deposit && deposit.confirmations);
    return this.wallet.wallet.type !== 'ledger' && !!deposit && deposit.claimable === true && !deposit.stale && !deposit.unconfirmed
      && Number.isSafeInteger(required) && required > 0
      && Number.isSafeInteger(confirmations) && confirmations >= required;
  }
  status(deposit: any): string {
    if (this.wallet.wallet.type === 'ledger') return 'Bitcoin claims are unavailable on Ledger';
    if (deposit.stale) return 'Checking Bitcoin maturity';
    if (this.canClaim(deposit)) return 'Ready to receive';
    if (deposit.bitcoinStatus === 'invalid_evidence') return 'Invalid Bitcoin proof';
    if (deposit.bitcoinStatus === 'headers_not_synced') return 'Syncing Bitcoin headers';
    if (deposit.bitcoinStatus === 'evidence_unavailable') return 'Waiting for Bitcoin proof';
    if (deposit.unconfirmed) return 'Waiting for the first confirmation';
    if (deposit.confirmations < deposit.required_confirmations) return 'Waiting for confirmations';
    return 'Waiting for node verification';
  }
  isSubmitting(deposit: any): boolean { return this.submitting.has(this.key(deposit)); }
  private key(deposit: any): string { return `${deposit.account}:${deposit.txid}`; }
  trackDeposit(_index: number, deposit: any): string { return `${deposit.account}:${deposit.txid}`; }

  async receive(deposit: any): Promise<void> {
    if (!this.canClaim(deposit) || this.isSubmitting(deposit)) return;
    const key = this.key(deposit);
    this.submitting.add(key);
    const operation = this.queue.then(async () => {
      try {
        const wasLocked = this.wallet.isLocked();
        if (wasLocked) {
          if (await this.wallet.requestWalletUnlock() === false) return;
          // Unlock starts a background deposit refresh and marks cached rows stale.
          // Wait for it before rechecking, or the claim exits here without feedback.
          await this.wallet.refreshBitcoinDeposits([deposit.account]);
        }
        // Unlock replaces signing keys. Resolve both account and deposit again after it.
        const current = this.deposits(deposit.account).find(row => row.txid === deposit.txid);
        if (!this.canClaim(current)) {
          this.notifications.sendWarning(current
            ? 'Bitcoin deposit is no longer ready to receive. Refresh deposits and try again.'
            : 'Bitcoin deposit is no longer listed for this wallet account. Refresh deposits and try again.');
          return;
        }
        const account = this.wallet.getWalletAccount(deposit.account);
        if (!account) return;
        this.claims.attachAccount(account);
        const snapshot = await this.claims.snapshot();
        const representative = snapshot.unopened ? this.blocks.getInitialRepresentative(account.id).replace(/^nano_/, 'fast_') : '';
        const hash = await this.claims.claim(current, snapshot, representative);
        if (hash.startsWith('deferred:')) {
          this.notifications.sendWarning('Claim queued for local Bitcoin verification. Refresh before retrying.');
        } else {
          this.wallet.markBitcoinDepositClaimed(account.id, current.txid);
          this.notifications.sendSuccess('Successfully received FAST!', { identifier: 'success-receive' });
        }
        await this.wallet.reloadBalances();
        await this.wallet.refreshBitcoinDeposits([account.id]);
      } catch (error) {
        this.notifications.sendError('Error claiming transaction: ' + error.message);
      } finally {
        this.claims.clearAccount(false);
        this.submitting.delete(key);
      }
    });
    this.queue = operation.catch(() => undefined);
    await operation;
  }
}
