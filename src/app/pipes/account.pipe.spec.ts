import { AccountPipe } from './account.pipe';
import { UtilService } from '../services/util.service';
import { AppSettingsService } from '../services/app-settings.service';

describe('AccountPipe', () => {
  it('create an instance', () => {
    const pipe = new AccountPipe({} as UtilService, {} as AppSettingsService);
    expect(pipe).toBeTruthy();
  });
});
