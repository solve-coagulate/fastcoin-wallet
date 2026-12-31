import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import { WebsocketService } from './websocket.service';
import { AppSettingsService } from './app-settings.service';
import { FastcoinNodeService } from './fastcoin-node.service';

describe('WebsocketService', () => {
  let service: WebsocketService;
  let socket: any;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [WebsocketService,
        { provide: AppSettingsService, useValue: { settings: { serverName: 'fastcoin' } } },
        { provide: FastcoinNodeService, useValue: { profileUpdated: new Subject(), hasVerifiedNetwork: false } }]
    });
    service = TestBed.inject(WebsocketService);
    socket = { send: jasmine.createSpy('send') };
    service.socket = { connected: true, ws: socket };
  });

  it('batches large confirmation subscription filters below the node frame limit', () => {
    expect(service).toBeTruthy();
    const accounts = Array.from({ length: 1200 }, (_, index) => `nano_${index.toString().padStart(60, '0')}`);
    service.subscribeAccounts(accounts);

    expect(socket.send).toHaveBeenCalledTimes(3);
    const messages = socket.send.calls.allArgs().map(args => JSON.parse(args[0]));
    expect(messages[0].action).toBe('subscribe');
    expect(messages[0].options.accounts.length).toBe(512);
    expect(messages[1].action).toBe('update');
    expect(messages[1].options.accounts_add.length).toBe(512);
    expect(messages[2].options.accounts_add.length).toBe(176);
    socket.send.calls.allArgs().forEach(args => expect(args[0].length).toBeLessThan(64 * 1024));
    expect(service.subscribedAccounts.length).toBe(1200);
  });

  it('limits retained subscriptions to the node account filter cap', () => {
    service.subscribeAccounts(Array.from({ length: 4100 }, (_, index) => `nano_${index.toString().padStart(60, '0')}`));
    expect(service.subscribedAccounts.length).toBe(4096);
  });
});
