// The file contents for the current environment will overwrite these during build.
// The build system defaults to the dev environment which uses `environment.ts`, but if you do
// `ng build --env=prod` then `environment.prod.ts` will be used instead.
// The list of which env maps to which file can be found in `.angular-cli.json`.

export const environment = {
  production: false,
  desktop: false,
  donationAddress: '',
  fastcoinNodeApi: 'http://[::1]:45100',
  fastcoinNodeWs: 'ws://[::1]:45101',
  bitcoinElectrumApi: '',
  fastcoinBitcoinNetwork: 'regtest',
  fastcoinNetworkId: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  fastcoinRequiredConfirmations: 1,
};
