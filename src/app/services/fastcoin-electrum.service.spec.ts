import { of } from 'rxjs';
import { FastcoinElectrumService } from './fastcoin-electrum.service';

describe('FastcoinElectrumService', () => {
  const genesisTxid = '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b';
  const genesisHash = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
  const genesisHeader = '01000000' + '00'.repeat(32)
    + '3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a'
    + '29ab5f49ffff001d1dac2b7c';

  it('accepts a valid Bitcoin Merkle inclusion proof and proof-of-work header', async () => {
    const service: any = Object.create(FastcoinElectrumService.prototype);
    service.get = async () => ({ block_height: 0, merkle: [], pos: 0 });
    service.http = { get: (url: string) => of(url.includes('/block-height/') ? genesisHash : genesisHeader) };
    const header = service.fromHex(genesisHeader);
    expect(genesisTxid.length).toBe(64);
    expect(Array.from(service.reverse(service.fromHex(genesisTxid)))).toEqual(Array.from(header.slice(36, 68)));
    expect(Array.from(service.reverse(await service.hash256(header))).map(x => Number(x).toString(16).padStart(2, '0')).join('')).toBe(genesisHash);

    expect(await service.verifyEsploraInclusion(genesisTxid, 0, 'https://bitcoin.example/api')).toBeTrue();
  });

  it('rejects a proof when the provider gives a different block hash for its header', async () => {
    const service: any = Object.create(FastcoinElectrumService.prototype);
    service.get = async () => ({ block_height: 0, merkle: [], pos: 0 });
    service.http = { get: (url: string) => of(url.includes('/block-height/') ? '11'.repeat(32) : genesisHeader) };

    expect(await service.verifyEsploraInclusion(genesisTxid, 0, 'https://bitcoin.example/api')).toBeFalse();
  });

  it('only accepts HTTP or HTTPS base URLs without credentials or path tricks', () => {
    expect(FastcoinElectrumService.normalizeEndpoint('https://mempool.space/api')).toBe('https://mempool.space/api');
    expect(() => FastcoinElectrumService.normalizeEndpoint('ftp://mempool.space/api')).toThrow();
    expect(() => FastcoinElectrumService.normalizeEndpoint('https://user:pass@mempool.space/api')).toThrow();
  });

  it('accepts Esplora transaction history arrays from the browser provider', async () => {
    const service: any = Object.create(FastcoinElectrumService.prototype);
    service.settings = { settings: { serverName: 'fastcoin' } };
    service.http = { get: () => of('[{"txid":"' + 'a'.repeat(64) + '"}]') };

    expect(await service.get('/address/example/txs', 'https://bitcoin.example/api')).toEqual([{ txid: 'a'.repeat(64) }]);
  });
});
