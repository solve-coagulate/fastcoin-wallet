import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';

import { QrModalComponent } from './qr-modal.component';

describe('QrModalComponent', () => {
  let component: QrModalComponent;
  let fixture: ComponentFixture<QrModalComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ QrModalComponent ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(QrModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('parses Fastcoin payment URI addresses as FAST accounts', () => {
    component.type = 'account';
    const close = spyOn(component.activeModal, 'close');
    (component as any).util = {
      account: { isValidAccount: (value: string) => value.startsWith('fast_') },
      nano: { isValidHash: () => false }
    };
    component.onCodeResult('fast:fast_example?amount=100');
    expect(close).toHaveBeenCalledWith({ reference: component.reference, content: 'fast_example' });
  });
});
