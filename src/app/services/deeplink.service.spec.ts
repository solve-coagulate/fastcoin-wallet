import { TestBed, inject } from '@angular/core/testing';

import { DeeplinkService } from './deeplink.service';

describe('DeeplinkService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [DeeplinkService]
    });
  });

  it('should be created', inject([DeeplinkService], (service: DeeplinkService) => {
    expect(service).toBeTruthy();
  }));

  it('routes a fast: payment URI with a FAST address', () => {
    const service: any = Object.create(DeeplinkService.prototype);
    service.util = {
      account: { isValidAccount: (value: string) => value.startsWith('fast_') },
      nano: { isValidSeed: () => false, rawToMnano: (value: string) => value }
    };
    service.router = { navigate: jasmine.createSpy('navigate') };
    expect(service.navigate('fast:fast_example?amount=123')).toBeTrue();
    expect(service.router.navigate).toHaveBeenCalledWith(['send'], { queryParams: { to: 'fast_example', amount: '123' } });
  });

  it('does not interpret nano: payment URIs as Fastcoin receive links', () => {
    const service: any = Object.create(DeeplinkService.prototype);
    service.util = { account: { isValidAccount: () => false }, nano: { isValidSeed: () => false } };
    service.router = { navigate: jasmine.createSpy('navigate') };
    expect(service.navigate('nano:nano_example')).toBeFalse();
    expect(service.router.navigate).not.toHaveBeenCalled();
  });
});
