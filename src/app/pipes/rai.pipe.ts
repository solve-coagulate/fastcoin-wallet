import { Pipe, PipeTransform } from '@angular/core';
import BigNumber from 'bignumber.js';

@Pipe({
  name: 'rai'
})
export class RaiPipe implements PipeTransform {
  precision = 6;

  mrai = 1000000000000000000000000000000;
  krai = 1000000000000000000000000000;
  rai  = 1000000000000000000000000;

  transform(value: any, args?: any): any {
    const opts = args.split(',');
    const denomination = opts[0] || 'mrai';
    const hideText = opts[1] || false;

    switch (denomination.toLowerCase()) {
      default:
      case 'xrb': return `${(value / this.mrai).toFixed(6)}${!hideText ? ' FAST' : ''}`;
      case 'mnano':
        return `${this.formatFast(value)}${!hideText ? ' FAST' : ''}`;
      case 'knano': return `${(value / this.krai).toFixed(3)}${!hideText ? ' knano' : ''}`;
      case 'nano': return `${(value / this.rai).toFixed(0)}${!hideText ? ' nano' : ''}`;
      case 'raw': return `${value}${!hideText ? ' raw' : ''}`;
      case 'dynamic':
        const rai = (value / this.rai);
        if (rai >= 1000000) {
          return `${(value / this.mrai).toFixed(this.precision)}${!hideText ? ' mRai' : ''}`;
        } else if (rai >= 1000) {
          return `${(value / this.krai).toFixed(this.precision)}${!hideText ? ' kRai' : ''}`;
        } else if (rai >= 0.00001) {
          return `${(value / this.rai).toFixed(this.precision)}${!hideText ? ' Rai' : ''}`;
        } else if (rai === 0) {
          return `${value}${!hideText ? ' mRai' : ''}`;
        } else {
          return `${value}${!hideText ? ' raw' : ''}`;
        }
    }
  }

  private formatFast(value: any): string {
    const raw = new BigNumber(value || 0);
    if (!raw.isFinite()) return '0';

    const absoluteRaw = raw.absoluteValue();
    const whole = absoluteRaw.dividedToIntegerBy('1e30').toFixed(0);
    const fraction = absoluteRaw.mod('1e30').toFixed(0).padStart(30, '0').replace(/0+$/, '');
    return `${raw.isNegative() ? '-' : ''}${whole}${fraction ? '.' + fraction : ''}`;
  }

  toFixed(num, fixed) {
    if (isNaN(num)) {
      return 0;
    }
    const re = new RegExp('^-?\\d+(?:\.\\d{0,' + (fixed || -1) + '})?');
    return num.toString().match(re)[0];
  }

}
