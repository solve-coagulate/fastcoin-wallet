import { TestBed, inject } from '@angular/core/testing';

import { AppSettingsService } from './app-settings.service';

describe('AppSettingsService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [AppSettingsService]
    });
  });

  it('should be created', inject([AppSettingsService], (service: AppSettingsService) => {
    expect(service).toBeTruthy();
  }));

  it('moves an old named Nano provider to the local Fastcoin node', () => {
    const service: any = new AppSettingsService(null as any);
    service.settings = { serverName: 'rainstorm', serverAPI: 'https://nano.example/rpc', serverWS: 'wss://nano.example/ws' };
    service.loadServerSettings();
    expect(service.settings.serverName).toBe('fastcoin');
    expect(service.settings.serverAPI).toBe('http://[::1]:45100');
  });

  it('preserves an explicitly selected Fastcoin API URL from standard Server Settings', () => {
    const service: any = new AppSettingsService(null as any);
    service.settings = { serverName: 'fastcoin', serverAPI: 'http://127.0.0.1:45100/custom' };
    service.loadServerSettings();
    expect(service.settings.serverAPI).toBe('http://127.0.0.1:45100/custom');
  });
});
