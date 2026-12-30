import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import {AppSettingsService} from './app-settings.service';
import {FastcoinNodeService} from './fastcoin-node.service';

@Injectable()
export class WebsocketService {

  keepaliveTimeout = 60 * 1000;
  reconnectTimeout = 5 * 1000;

  keepaliveSet = false;

  socket = {
    connected: false,
    ws: null,
  };

  subscribedAccounts = [];

  newTransactions$ = new BehaviorSubject(null);
  connected$ = new BehaviorSubject(false);

  constructor(private appSettings: AppSettingsService, private fastcoinNode: FastcoinNodeService) {
    this.fastcoinNode.profileUpdated.subscribe(() => this.forceReconnect());
  }

  forceReconnect() {
    console.log('Reconnecting Websocket...');
    const oldSocket = this.socket.ws;
    if (oldSocket) {
      oldSocket.onopen = null;
      oldSocket.onerror = null;
      oldSocket.onclose = null;
      oldSocket.onmessage = null;
      if (oldSocket.readyState === WebSocket.CONNECTING || oldSocket.readyState === WebSocket.OPEN) oldSocket.close();
    }
    this.socket.ws = null;
    this.socket.connected = false;
    this.connected$.next(false);
    this.connect();
  }

  connect() {
    if (this.socket.ws) {
      if (this.socket.ws.readyState === WebSocket.CONNECTING || this.socket.ws.readyState === WebSocket.OPEN) return;
      this.socket.ws = null;
    }
    if (!this.appSettings.settings.serverWS) {
      console.log('No Websocket server available.');
      return;
    }
    if (this.fastcoinNode.requiresPinnedNetworkVerification && !this.fastcoinNode.hasVerifiedNetwork) {
      this.socket.connected = false;
      this.connected$.next(false);
      return;
    }
    const wsUrl = this.appSettings.settings.serverWS;
    const ws = new WebSocket(wsUrl);
    this.socket.ws = ws;

    ws.onopen = event => {
      if (this.socket.ws !== ws) return;
      this.socket.connected = true;
      this.connected$.next(true);

      if (this.subscribedAccounts.length) {
        ws.send(JSON.stringify({ action: 'subscribe', topic: 'confirmation', options: {
          accounts: this.subscribedAccounts.map(account => this.transportAccount(account))
        } }));
      }

      if (!this.keepaliveSet) {
        this.keepalive(); // Start keepalives!
      }
    };
    ws.onerror = event => {
      if (this.socket.ws !== ws) return;
      // this.socket.connected = false;
      console.log(`Socket error`, event);
    };
    ws.onclose = event => {
      if (this.socket.ws !== ws) return;
      this.socket.connected = false;
      this.socket.ws = null;
      this.connected$.next(false);
      console.log(`Socket close`, event);

      // Start attempting to recconect
      setTimeout(() => this.attemptReconnect(), this.reconnectTimeout);
    };
    ws.onmessage = event => {
      if (this.socket.ws !== ws) return;
      try {
        const newEvent = JSON.parse(event.data);
        console.log('WS', newEvent);

        if (newEvent.topic === 'confirmation') {
          this.newTransactions$.next(this.normalizeFastcoinAddresses(newEvent.message));
        }
      } catch (err) {
        console.log(`Error parsing message`, err);
      }
    };
  }

  attemptReconnect() {
    this.connect();
    if (this.reconnectTimeout < 30 * 1000) {
      this.reconnectTimeout += 5 * 1000; // Slowly increase the timeout up to 30 seconds
    }
  }

  keepalive() {
    this.keepaliveSet = true;
    if (this.socket.connected) {
      this.socket.ws.send(JSON.stringify({ action: 'ping' }));
    }

    setTimeout(() => {
      this.keepalive();
    }, this.keepaliveTimeout);
  }



  subscribeAccounts(accountIDs: string[]) {
    accountIDs.forEach(account => {
      if (this.subscribedAccounts.indexOf(account) === -1) {
        this.subscribedAccounts.push(account); // Keep a unique list of subscriptions for reconnecting
      }
    });
    const event = {
      action: 'subscribe',
      topic: 'confirmation',
      options: {
        accounts: this.subscribedAccounts.map(account => this.transportAccount(account))
      }
    };
    if (!this.socket.connected) {
      return;
    }
    this.socket.ws.send(JSON.stringify(event));
  }

  unsubscribeAccounts(accountIDs: string[]) {
    accountIDs.forEach(account => {
      const existingIndex = this.subscribedAccounts.indexOf(account);
      if (existingIndex !== -1) {
        this.subscribedAccounts.splice(existingIndex, 1); // Remove from our internal subscription list
      }
    });
    // The server replaces the full topic filter on subscribe, so refresh it
    // with the remaining accounts. If none remain, remove the topic itself.
    if (this.socket.connected) {
      const event = this.subscribedAccounts.length ? {
        action: 'subscribe', topic: 'confirmation',
        options: { accounts: this.subscribedAccounts.map(account => this.transportAccount(account)) }
      } : { action: 'unsubscribe', topic: 'confirmation' };
      this.socket.ws.send(JSON.stringify(event));
    }
  }

  private transportAccount(account: string): string {
    return this.isFastcoinServer() ? account.replace(/^nano_/, 'fast_') : account;
  }

  private normalizeFastcoinAddresses(value: any): any {
    if (!this.isFastcoinServer()) return value;
    if (typeof value === 'string') return value.replace(/^fast_/, 'nano_');
    if (Array.isArray(value)) return value.map(item => this.normalizeFastcoinAddresses(item));
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(key => value[key] = this.normalizeFastcoinAddresses(value[key]));
    }
    return value;
  }

  private isFastcoinServer(): boolean {
    return this.appSettings.settings.serverName === 'fastcoin' || this.fastcoinNode.hasVerifiedNetwork;
  }
}
