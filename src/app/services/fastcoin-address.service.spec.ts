import { UtilService } from './util.service';
import { FastcoinAddressService } from './fastcoin-address.service';

describe('FastcoinAddressService', () => {
  let service: FastcoinAddressService;
  beforeEach(() => service = new FastcoinAddressService(new UtilService()));

  it('round trips fast_ addresses while translating RPC identities explicitly', () => {
    const key = '58e3ec60070dd5d991b899e4bab6cfd97657ab79a388a9276e4456108e13d6bb';
    const fast = service.fromPublicKeyHex(key);
    expect(fast.startsWith('fast_')).toBe(true);
    expect(service.decode(fast)).toBe(key.toUpperCase());
    expect(service.toTransport(key).startsWith('nano_')).toBe(true);
    expect(service.isValid(fast)).toBe(true);
    expect(service.isValid(fast.slice(0, -1) + '1')).toBe(false);
    expect(service.isValid(service.toTransport(key))).toBe(false);
  });

  it('encodes the account public key directly as a SegWit v0 witness program', async () => {
    const publicKey = '58e3ec60070dd5d991b899e4bab6cfd97657ab79a388a9276e4456108e13d6bb';
    const address = await service.depositAddress(publicKey, 'regtest');
    expect(address).toBe('bcrt1qtr37ccq8ph2anydcn8jt4dk0m9m902me5wy2jfmwg3tpprsn66asx3f90s');
  });

  it('uses the Bitcoin mainnet human-readable prefix for production deposit addresses', async () => {
    const publicKey = '58e3ec60070dd5d991b899e4bab6cfd97657ab79a388a9276e4456108e13d6bb';
    const address = await service.depositAddress(publicKey, 'mainnet');
    expect(address.startsWith('bc1q')).toBe(true);
    expect(address.length).toBe(62);
  });
});
