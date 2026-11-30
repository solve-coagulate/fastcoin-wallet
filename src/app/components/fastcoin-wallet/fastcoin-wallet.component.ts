import { Component, Input, OnChanges, OnDestroy } from '@angular/core';
import { FastcoinAddressService } from '../../services/fastcoin-address.service';
import { FastcoinNodeService } from '../../services/fastcoin-node.service';
import * as QRCode from 'qrcode';

@Component({ selector: 'app-fastcoin-wallet', templateUrl: './fastcoin-wallet.component.html', styleUrls: ['./fastcoin-wallet.component.scss'] })
export class FastcoinWalletComponent implements OnChanges, OnDestroy {
  @Input() naultAccount: any = null;
  account: any = null;
  fundingAccount = ''; fundingNetwork = ''; fundingError = '';
  fundingAddress = ''; fundingQr = ''; showFundingQr = false; notice = '';
  private generation = 0;
  constructor(private node: FastcoinNodeService, private addresses: FastcoinAddressService) {}
  ngOnChanges(): void { this.refresh(); }
  ngOnDestroy(): void { this.generation++; }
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
}
