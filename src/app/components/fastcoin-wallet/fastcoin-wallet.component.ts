import { Component, Input, OnChanges, OnDestroy } from '@angular/core';
import { FastcoinAddressService } from '../../services/fastcoin-address.service';
import { FastcoinNodeService } from '../../services/fastcoin-node.service';
import { WalletService } from '../../services/wallet.service';
import { Subscription } from 'rxjs';
import * as QRCode from 'qrcode';

@Component({ selector: 'app-fastcoin-wallet', templateUrl: './fastcoin-wallet.component.html', styleUrls: ['./fastcoin-wallet.component.scss'] })
export class FastcoinWalletComponent implements OnChanges, OnDestroy {
  @Input() naultAccount: any = null;
  account: any = null;
  fundingAccount = ''; fundingNetwork = ''; fundingError = '';
  fundingAddress = ''; fundingQr = ''; showFundingQr = false; notice = '';
  depositCheckStatus = '';
  private generation = 0;
  private depositSearch: AbortController | null = null;
  private profileSubscription: Subscription;
  constructor(public node: FastcoinNodeService, private addresses: FastcoinAddressService, private wallet: WalletService) {
    this.profileSubscription = node.profileUpdated?.subscribe(() => this.refresh());
  }
  ngOnChanges(): void {
    this.resetDepositSearch();
    this.refresh();
  }
  ngOnDestroy(): void {
    this.resetDepositSearch();
    this.generation++;
    this.profileSubscription?.unsubscribe();
  }
  get checkingDeposits(): boolean { return !!this.depositSearch; }
  get canCheckDeposits(): boolean {
    if (!this.account) return false;
    const account = this.wallet.getWalletAccount(this.account.id);
    return !!account && !account.frontier && !(account.bitcoinDeposits?.length)
      && !(account.bitcoinPending && account.bitcoinPending.gt(0));
  }

  private resetDepositSearch(): void {
    this.depositSearch?.abort();
    this.depositSearch = null;
    this.depositCheckStatus = '';
  }
  async refresh(): Promise<void> {
    const generation = ++this.generation;
    this.account = this.naultAccount;
    this.fundingAddress = ''; this.fundingQr = ''; this.showFundingQr = false;
    this.fundingAccount = ''; this.fundingNetwork = ''; this.fundingError = ''; this.notice = '';
    if (!this.account) return;
    const network = this.node.config.bitcoinNetwork;
    this.fundingNetwork = network === 'mainnet' ? 'Bitcoin mainnet'
      : network === 'testnet4' ? 'Bitcoin Testnet4' : 'Bitcoin regtest';
    try {
      const account = this.account.id.replace(/^nano_/, 'fast_');
      const publicKey = this.addresses.decode(account);
      const address = await this.addresses.depositAddress(publicKey, network);
      if (generation !== this.generation || network !== this.node.config.bitcoinNetwork) return;
      this.fundingAccount = account;
      this.fundingAddress = address;
    } catch (_) {
      if (generation === this.generation) this.fundingError = 'Could not derive a Bitcoin address for this Fastcoin account.';
      return;
    }
    try {
      const qr = await QRCode.toDataURL(this.fundingAddress, { errorCorrectionLevel: 'M', margin: 1, scale: 4 }) as string;
      if (generation === this.generation && network === this.node.config.bitcoinNetwork) this.fundingQr = qr;
    } catch (_) { /* The address can still be copied if QR generation fails. */ }
  }

  async checkBitcoinDeposits(): Promise<void> {
    const account = this.naultAccount;
    if (!account || this.checkingDeposits) return;
    const search = new AbortController();
    this.depositSearch = search;
    this.depositCheckStatus = 'Checking the selected Fastcoin account…';
    let nodeLookupOnly = false;
    try {
      await this.wallet.searchBitcoinDeposits(account.id, status => {
        if (search.signal.aborted) return;
        nodeLookupOnly = status === 'lookup';
        this.depositCheckStatus = status === 'unlock'
          ? 'Unlock your wallet to authorize the Bitcoin deposit search.'
          : nodeLookupOnly ? 'Checking the node for Bitcoin deposits…' : 'Searching connected Fastcoin peers…';
      }, search.signal);
      if (search.signal.aborted) return;
      const current = this.wallet.getWalletAccount(account.id);
      const deposits = current?.bitcoinDeposits || [];
      if (deposits.length) {
        this.depositCheckStatus = `${deposits.length} Bitcoin deposit${deposits.length === 1 ? '' : 's'} found. Review it under Incoming Transactions.`;
      } else if (current?.bitcoinDepositError) {
        this.depositCheckStatus = current.bitcoinDepositError;
      } else {
        this.depositCheckStatus = nodeLookupOnly
          ? 'This node has not found a Bitcoin deposit yet. Check again shortly.'
          : 'No Bitcoin deposit found yet. Check again shortly.';
      }
    } catch (error) {
      if (!search.signal.aborted) this.depositCheckStatus = error?.message || 'Could not search Fastcoin peers for Bitcoin deposits.';
    } finally {
      if (this.depositSearch === search) this.depositSearch = null;
    }
  }
}
