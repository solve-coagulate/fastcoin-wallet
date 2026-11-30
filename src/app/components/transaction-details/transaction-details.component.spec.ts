import { TransactionDetailsComponent } from './transaction-details.component';
import { RaiPipe } from '../../pipes/rai.pipe';

describe('TransactionDetailsComponent', () => {
  function createComponent(): TransactionDetailsComponent {
    return Object.create(TransactionDetailsComponent.prototype) as TransactionDetailsComponent;
  }

  it('formats a Fastcoin claim balance from decimal raw units', () => {
    const component = createComponent();
    component.blockType = 'state';
    component.isStateBlock = false;

    const rawBalance = component.getBalanceForDisplay('10000000000000000000000000000');
    expect(rawBalance.toFixed(0)).toBe('10000000000000000000000000000');
    expect(new RaiPipe().transform(rawBalance, 'mnano,true')).toBe('0.01');
  });

  it('keeps legacy non-state block balances in hexadecimal', () => {
    const component = createComponent();
    component.blockType = 'send';
    component.isStateBlock = false;

    expect(component.getBalanceForDisplay('10').toFixed(0)).toBe('16');
  });

  it('recognizes an open Bitcoin claim when the node reports an unresolved source as zero', () => {
    const component = createComponent();
    expect(component.isBitcoinClaimBlock('state', 'open', '0', '294ED1817AA754B154AD93DD81677624C88FC7F225D31FA643FDEF3F4BF101FC')).toBeTrue();
  });

  it('keeps a state receive with a known Nano source as an ordinary Nano receive', () => {
    const component = createComponent();
    expect(component.isBitcoinClaimBlock('state', 'receive', 'nano_1source', '294ED1817AA754B154AD93DD81677624C88FC7F225D31FA643FDEF3F4BF101FC')).toBeFalse();
  });
});
