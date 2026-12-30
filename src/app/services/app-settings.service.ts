import { Injectable } from '@angular/core';
import * as url from 'url';
import { TranslocoService, getBrowserCultureLang, getBrowserLang } from '@ngneat/transloco';
import { environment } from '../../environments/environment';

export type WalletStore = 'localStorage'|'none';
export type PoWSource = 'server'|'clientCPU'|'clientWebGL'|'best'|'custom';
export type LedgerConnectionType = 'usb'|'bluetooth';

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
  minimumReceive: string | null;
  walletVersion: number | null;
  lightModeEnabled: boolean;
  identiconsStyle: string;
}

@Injectable()
export class AppSettingsService {
  storeKey = `nanovault-appsettings`;
  serverSettingsRevision = 0;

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
    const previous = this.serverSettingsSnapshot();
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
    this.bumpServerSettingsRevision(previous);
  }

  private serverSettingsSnapshot(): string {
    return JSON.stringify([this.settings.serverName, this.settings.serverAPI, this.settings.serverWS, this.settings.serverAuth]);
  }

  private bumpServerSettingsRevision(previous: string): void {
    if (previous !== this.serverSettingsSnapshot()) this.serverSettingsRevision++;
  }

  private useFastcoinServer(resetEndpoint: boolean): void {
    const endpoint = environment.fastcoinNodeApi;
    const websiteEndpoint = endpoint.startsWith('/');
    const oldLocalApi = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::(?:28076|45100))?$/i;
    const oldLocalWs = /^wss?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::(?:28078|45101))?$/i;
    this.settings.serverName = 'fastcoin';
    // Migrate the previous local RPC defaults when switching the built-in
    // Fastcoin profile to the C++ testnet node's published ports.
    if (resetEndpoint || !this.settings.serverAPI || this.settings.serverAPI === 'http://[::1]:45100'
      || (websiteEndpoint && oldLocalApi.test(this.settings.serverAPI))) {
      this.settings.serverAPI = endpoint;
    }
    if (resetEndpoint || !this.settings.serverWS || this.settings.serverWS === 'ws://[::1]:45101'
      || (websiteEndpoint && oldLocalWs.test(this.settings.serverWS))) {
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
    const previous = this.serverSettingsSnapshot();
    this.settings[key] = value;
    this.bumpServerSettingsRevision(previous);
    this.saveAppSettings();
  }

  setAppSettings(settingsObject) {
    const previous = this.serverSettingsSnapshot();
    for (const key in settingsObject) {
      if (!settingsObject.hasOwnProperty(key)) continue;
      this.settings[key] = settingsObject[key];
    }
    this.bumpServerSettingsRevision(previous);

    this.saveAppSettings();
  }

  clearAppSettings() {
    const previous = this.serverSettingsSnapshot();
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
      minimumReceive: '0.000001',
      walletVersion: 1,
      lightModeEnabled: false,
      identiconsStyle: 'nanoidenticons',
    };
    this.bumpServerSettingsRevision(previous);
  }

  // Get the base URL part of the serverAPI, e.g. https://nanovault.io from https://nanovault.io/api/node-api.
  getServerApiBaseUrl(): string {
    const u = url.parse(this.settings.serverAPI);
    u.pathname = '/';
    return url.format(u);
  }
}
