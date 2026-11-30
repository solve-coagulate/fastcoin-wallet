import { Injectable } from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {BehaviorSubject} from 'rxjs';

@Injectable()
export class PriceService {
  storeKey = `nanovault-price`;
  apiUrl = `https://api.coingecko.com/api/v3/coins/nano?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`;

  price = {
    lastPrice: 0,
    lastPriceBTC: 0,
  };
  lastPrice$ = new BehaviorSubject(0);

  constructor(private http: HttpClient) {
    this.loadSavedPrice();
  }

  async getPrice(currency = 'USD') {
    // Fastcoin has no verified pricing source. Keep this service offline until one exists.
    this.clearSavedPrice();
    this.price = { lastPrice: 0, lastPriceBTC: 0 };
    this.lastPrice$.next(0);
    return 0;
  }

  loadSavedPrice() {
    this.clearSavedPrice();
    return false;
  }

  savePrice() {
    this.clearSavedPrice();
  }

  clearSavedPrice() { localStorage.removeItem(this.storeKey); }

}
