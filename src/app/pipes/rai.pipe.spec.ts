import { RaiPipe } from './rai.pipe';

describe('RaiPipe', () => {
  it('create an instance', () => {
    const pipe = new RaiPipe();
    expect(pipe).toBeTruthy();
  });

  it('formats FAST without hiding satoshis or raw precision', () => {
    const pipe = new RaiPipe();
    expect(pipe.transform('10000000000000000000000', 'mnano,true')).toBe('0.00000001');
    expect(pipe.transform('3900000', 'mnano,true')).toBe('0.0000000000000000000000039');
    expect(pipe.transform('1000000000000000000000000000000', 'mnano,true')).toBe('1');
  });
});
