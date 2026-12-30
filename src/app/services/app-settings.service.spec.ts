import { AppSettingsService } from './app-settings.service';
import { environment } from '../../environments/environment';

describe('AppSettingsService', () => {
  it('should be created', () => expect(new AppSettingsService(null as any)).toBeTruthy());

  it('moves an old named Nano provider to the local Fastcoin node', () => {
    const service: any = new AppSettingsService(null as any);
    service.settings = { serverName: 'rainstorm', serverAPI: 'https://nano.example/rpc', serverWS: 'wss://nano.example/ws' };
    service.loadServerSettings();
    expect(service.settings.serverName).toBe('fastcoin');
    expect(service.settings.serverAPI).toBe(environment.fastcoinNodeApi);
  });

  it('preserves an explicitly selected Fastcoin API URL from standard Server Settings', () => {
    const service: any = new AppSettingsService(null as any);
    service.settings = { serverName: 'fastcoin', serverAPI: 'http://127.0.0.1:45100/custom' };
    service.loadServerSettings();
    expect(service.settings.serverAPI).toBe('http://127.0.0.1:45100/custom');
  });

  it('fills the Testnet4 Electrum default when older saved settings contain an empty provider list', () => {
    const service: any = new AppSettingsService(null as any);
    localStorage.setItem(service.storeKey, JSON.stringify({ language: 'en', serverName: 'fastcoin', bitcoinElectrumServers: '' }));
    service.loadAppSettings();
    expect(service.settings.bitcoinElectrumServers).toBe('ssl://testnet4-electrum.mineracks.com:50002');
    localStorage.removeItem(service.storeKey);
  });
});
