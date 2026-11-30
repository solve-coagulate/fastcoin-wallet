import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';

import { AccountDetailsComponent } from './account-details.component';

describe('AccountDetailsComponent', () => {
  let component: AccountDetailsComponent;
  let fixture: ComponentFixture<AccountDetailsComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ AccountDetailsComponent ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(AccountDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('AccountDetailsComponent Bitcoin deposits', () => {
  it('binds to a wallet account restored after the account page starts', () => {
    const accountID = 'nano_' + 'a'.repeat(60);
    const restoredAccount = { id: accountID, bitcoinDeposits: [{ txid: 'b'.repeat(64) }] };
    const component: any = Object.create(AccountDetailsComponent.prototype);
    component.accountID = accountID;
    component.fastcoinWalletAccount = { id: accountID, index: null };
    component.wallet = { getWalletAccount: jasmine.createSpy().and.returnValue(restoredAccount) };

    expect(component.fastcoinWalletAccountView).toBe(restoredAccount);
  });

  it('places cached Bitcoin candidates in the account transaction list on refresh', () => {
    const accountID = 'nano_' + 'a'.repeat(60);
    const deposits = [{ txid: 'b'.repeat(64), vout: 0, fast_amount_display: '0.00009' }];
    const component: any = Object.create(AccountDetailsComponent.prototype);
    component.accountID = accountID;
    component.bitcoinReceives = { deposits: jasmine.createSpy().and.returnValue(deposits) };

    expect(component.fastcoinDeposits).toEqual(deposits);
    expect(component.bitcoinReceives.deposits).toHaveBeenCalledWith(accountID);
  });
});
