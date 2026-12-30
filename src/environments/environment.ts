// The file contents for the current environment will overwrite these during build.
// The build system defaults to the dev environment which uses `environment.ts`, but if you do
// `ng build --env=prod` then `environment.prod.ts` will be used instead.
// The list of which env maps to which file can be found in `.angular-cli.json`.

export const environment = {
  production: false,
  desktop: false,
  donationAddress: '',
  fastcoinNodeApi: 'http://[::1]:28076',
  fastcoinNodeWs: 'ws://[::1]:28078',
  bitcoinElectrumApi: '',
  fastcoinBitcoinNetwork: 'testnet4',
  fastcoinNetworkId: '0000000000000000000000000000000000000000000000000000000000000001',
  fastcoinRequiredConfirmations: 6,
};
