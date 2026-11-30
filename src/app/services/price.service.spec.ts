import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';

import { PriceService } from './price.service';

describe('PriceService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [PriceService]
    });
  });

  it('does not fetch Nano market prices or retain cached Nano quotes', async () => {
    localStorage.setItem('nanovault-price', JSON.stringify({ lastPrice: 12, lastPriceBTC: 0.0001 }));
    const service = TestBed.inject(PriceService);
    const http = TestBed.inject(HttpTestingController);
    expect(localStorage.getItem('nanovault-price')).toBeNull();
    expect(await service.getPrice('USD')).toBe(0);
    http.expectNone(service.apiUrl);
  });
});
