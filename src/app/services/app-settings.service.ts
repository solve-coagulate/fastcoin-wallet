import { Injectable } from '@angular/core';
import * as url from 'url';
import { TranslocoService, getBrowserCultureLang, getBrowserLang } from '@ngneat/transloco';
import { environment } from '../../environments/environment';

export type WalletStore = 'localStorage'|'none';
export type PoWSource = 'server'|'clientCPU'|'clientWebGL'|'best'|'custom';
export type LedgerConnectionType = 'usb'|'bluetooth';

function defaultBitcoinElectrumServers(): string {
  if (environment.fastcoinBitcoinNetwork === 'mainnet') return 'ssl://electrum.mineracks.com:50002';
  if (environment.fastcoinBitcoinNetwork === 'testnet4') return 'ssl://testnet4-electrum.mineracks.com:50002';
  return '';
}

interface AppSettings {
  language: string;
  displayDenomination: string;
  // displayPrefix: string | null;
  walletStore: string;
  displayCurrency: string;
  defaultRepresentative: string | null;
  lockOnClose: number;
  lockInactivityMinutes: number;
  ledgerReconnect: LedgerConnectionType;
  powSource: PoWSource;
  multiplierSource: number;
  customWorkServer: string;
  pendingOption: string;
  decentralizedAliasesOption: string;
  serverName: string;
  serverAPI: string | null;
  serverWS: string | null;
  serverAuth: string | null;
  bitcoinElectrumAPI: string | null;
  bitcoinElectrumServers: string;
  minimumReceive: string | null;
  walletVersion: number | null;
  lightModeEnabled: boolean;
  identiconsStyle: string;
}

@Injectable()
export class AppSettingsService {
  storeKey = `nanovault-appsettings`;

  settings: AppSettings = {
    language: null,
    displayDenomination: 'mnano',
    // displayPrefix: 'xrb',
    walletStore: 'localStorage',
    displayCurrency: '',
    defaultRepresentative: null,
    lockOnClose: 1,
    lockInactivityMinutes: 30,
    ledgerReconnect: 'usb',
    powSource: 'best',
    multiplierSource: 1,
    customWorkServer: '',
    pendingOption: 'amount',
    decentralizedAliasesOption: 'disabled',
    serverName: 'fastcoin',
    serverAPI: environment.fastcoinNodeApi,
    serverWS: environment.fastcoinNodeWs,
    serverAuth: null,
    bitcoinElectrumAPI: environment.bitcoinElectrumApi || null,
    bitcoinElectrumServers: defaultBitcoinElectrumServers(),
    minimumReceive: '0.000001',
    walletVersion: 1,
    lightModeEnabled: false,
    identiconsStyle: 'nanoidenticons',
  };

  serverOptions = [
    { name: 'Fastcoin node', value: 'fastcoin', api: null, ws: environment.fastcoinNodeWs, auth: null, shouldRandom: false },
    {
      name: 'Custom',
      value: 'custom',
      api: null,
      ws: null,
      auth: null,
      shouldRandom: false,
    },
    {
      name: 'Offline Mode',
      value: 'offline',
      api: null,
      ws: null,
      auth: null,
      shouldRandom: false,
    }
  ];

  // Simplified list for comparison in other classes
  knownApiEndpoints = this.serverOptions.reduce((acc, server) => {
    if (!server.api) return acc;
    acc.push( server.api.replace(/https?:\/\//g, '') );
    return acc;
  }, ['[::1]:45100', '127.0.0.1:45100']);

  constructor(private translate: TranslocoService) { }

  loadAppSettings() {
    let settings: AppSettings = this.settings;
    const settingsStore = localStorage.getItem(this.storeKey);
    if (settingsStore) {
      settings = JSON.parse(settingsStore);
    }
    this.settings = Object.assign(this.settings, settings);
    if (!this.settings.bitcoinElectrumServers) {
      this.settings.bitcoinElectrumServers = defaultBitcoinElectrumServers();
    }
    // Fastcoin has no market-price feed yet. Never reuse a cached Nano quote.
    this.settings.displayCurrency = '';

    if (this.settings.language === null) {
      const browserCultureLang = getBrowserCultureLang();
      const browserLang = getBrowserLang();

      if (this.translate.getAvailableLangs().some(lang => lang['id'] === browserCultureLang)) {
        this.settings.language = browserCultureLang;
      } else if (this.translate.getAvailableLangs().some(lang => lang['id'] === browserCultureLang)) {
        this.settings.language = browserLang;
      } else {
        this.settings.language = this.translate.getDefaultLang();
      }

      console.log('No language configured, setting to: ' + this.settings.language);
      console.log('Browser culture language: ' + browserCultureLang);
      console.log('Browser language: ' + browserLang);
    }

    this.loadServerSettings();

    return this.settings;
  }

  loadServerSettings() {
    const matchingServerOption = this.serverOptions.find(d => d.value === this.settings.serverName);

    if (this.settings.serverName === 'random' || !matchingServerOption) {
      this.useFastcoinServer(true);
    } else if (this.settings.serverName === 'custom') {
      console.log('SETTINGS: Custom');
    } else if (this.settings.serverName === 'offline') {
      console.log('SETTINGS: Offline Mode');
      this.settings.serverName = matchingServerOption.value;
      this.settings.serverAPI = matchingServerOption.api;
      this.settings.serverWS = matchingServerOption.ws;
    } else {
      console.log('SETTINGS: Found', matchingServerOption);
      if (matchingServerOption.value === 'fastcoin') this.useFastcoinServer(false);
      else {
        this.settings.serverName = matchingServerOption.value;
        this.settings.serverAPI = matchingServerOption.api;
        this.settings.serverWS = matchingServerOption.ws;
      }
    }
  }

  private useFastcoinServer(resetEndpoint: boolean): void {
    const endpoint = environment.fastcoinNodeApi;
    this.settings.serverName = 'fastcoin';
    // Migrate the previous local RPC defaults when switching the built-in
    // Fastcoin profile to the C++ testnet node's published ports.
    if (resetEndpoint || !this.settings.serverAPI || this.settings.serverAPI === 'http://[::1]:45100') {
      this.settings.serverAPI = endpoint;
    }
    if (resetEndpoint || !this.settings.serverWS || this.settings.serverWS === 'ws://[::1]:45101') {
      this.settings.serverWS = environment.fastcoinNodeWs;
    }
  }

  saveAppSettings() {
    localStorage.setItem(this.storeKey, JSON.stringify(this.settings));
  }

  getAppSetting(key) {
    return this.settings[key] || null;
  }

  setAppSetting(key, value) {
    this.settings[key] = value;
    this.saveAppSettings();
  }

  setAppSettings(settingsObject) {
    for (const key in settingsObject) {
      if (!settingsObject.hasOwnProperty(key)) continue;
      this.settings[key] = settingsObject[key];
    }

    this.saveAppSettings();
  }

  clearAppSettings() {
    localStorage.removeItem(this.storeKey);
    this.settings = {
      language: 'en',
      displayDenomination: 'mnano',
      // displayPrefix: 'xrb',
      walletStore: 'localStorage',
      displayCurrency: '',
      defaultRepresentative: null,
      lockOnClose: 1,
      lockInactivityMinutes: 30,
      ledgerReconnect: 'usb',
      powSource: 'best',
      multiplierSource: 1,
      customWorkServer: '',
      pendingOption: 'amount',
      decentralizedAliasesOption: 'disabled',
      serverName: 'fastcoin',
      serverAPI: environment.fastcoinNodeApi,
      serverWS: environment.fastcoinNodeWs,
      serverAuth: null,
      bitcoinElectrumAPI: environment.bitcoinElectrumApi || null,
      bitcoinElectrumServers: defaultBitcoinElectrumServers(),
      minimumReceive: '0.000001',
      walletVersion: 1,
      lightModeEnabled: false,
      identiconsStyle: 'nanoidenticons',
    };
  }

  // Get the base URL part of the serverAPI, e.g. https://nanovault.io from https://nanovault.io/api/node-api.
  getServerApiBaseUrl(): string {
    const u = url.parse(this.settings.serverAPI);
    u.pathname = '/';
    return url.format(u);
  }
}
