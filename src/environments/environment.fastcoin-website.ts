export const environment = {
  production: true,
  desktop: false,
  donationAddress: '',
  // The public site reverse proxies these same-origin paths to the node's
  // loopback-only wallet API and WebSocket listener.
  fastcoinNodeApi: '/rpc',
  fastcoinNodeWs: `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`,
  fastcoinBitcoinNetwork: 'testnet4',
  fastcoinNetworkId: '0000000000000000000000000000000000000000000000000000000000000001',
  fastcoinRequiredConfirmations: 6,
};
