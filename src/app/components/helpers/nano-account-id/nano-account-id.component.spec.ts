import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';

import { NanoAccountIdComponent } from './nano-account-id.component';

describe('NanoAccountIdComponent', () => {
  let component: NanoAccountIdComponent;
  let fixture: ComponentFixture<NanoAccountIdComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ NanoAccountIdComponent ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(NanoAccountIdComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('formats a nano-prefixed account without duplicating the displayed Fastcoin prefix', () => {
    component.accountID = 'nano_12345678901234567890';
    component.ngOnChanges();

    expect(component.firstCharacters).toBe('1234567890');
    expect(component.middleCharacters).toBe('12345');
    expect(component.lastCharacters).toBe('67890');
  });

  it('formats a fast-prefixed account without duplicating the displayed Fastcoin prefix', () => {
    component.accountID = 'fast_12345678901234567890';
    component.ngOnChanges();

    expect(component.firstCharacters).toBe('1234567890');
    expect(component.middleCharacters).toBe('12345');
    expect(component.lastCharacters).toBe('67890');
  });
});
