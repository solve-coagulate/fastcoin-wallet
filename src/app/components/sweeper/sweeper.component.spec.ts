import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';

import { SweeperComponent } from './sweeper.component';

describe('SweeperComponent', () => {
  let component: SweeperComponent;
  let fixture: ComponentFixture<SweeperComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ SweeperComponent ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(SweeperComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('skips the pending lookup when zero incoming blocks are selected', async () => {
    const pending = jasmine.createSpy('pending');
    (component as any).api = { pending };
    const send = jasmine.createSpy('send').and.returnValue(Promise.resolve());
    (component as any).processSend = send;
    component.maxIncoming = '0';
    component.adjustedBalance = '100';

    await component.createPendingBlocks('private-key', 'nano_account', '100', 'frontier', 'receive');

    expect(pending).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('private-key', 'frontier');
  });

  it('propagates pending processing failures so the account handler can advance', async () => {
    component.maxIncoming = '1';
    (component as any).appSettings = { settings: { minimumReceive: null, pendingOption: 'count' } };
    (component as any).api = { pending: async () => ({ blocks: { ["ab".repeat(32)]: { amount: '1' } } }) };
    (component as any).processPending = jasmine.createSpy('processPending')
      .and.returnValue(Promise.reject(new Error('public API rate limit reached')));
    component.adjustedBalance = '0';
    await expectAsync(component.createPendingBlocks('private-key', 'nano_account', '0', null, 'open'))
      .toBeRejectedWithError(/public API rate limit/);
  });
});
