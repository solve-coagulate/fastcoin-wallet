# Nault

## Fastcoin fork status

This fork adapts the Nault browser wallet for Fastcoin accounts, Bitcoin
deposit discovery, and signed claim submission. The dedicated
`fastcoinProduction` build defaults to a local Fastcoin node at
`http://[::1]:18076` and WebSocket at `ws://[::1]:18078`. Bitcoin discovery and
claim verification are provided by the selected Fastcoin node; the wallet has
no separate verifier service. Operators must run and configure the node
themselves; this repository does not provide a hosted node.

Bitcoin mainnet addresses are irreversible burns with no redemption path.
Public Fastcoin peer bootstrap and live claim settlement are not yet validated.
Do not treat this branch as a live deposit service.

Build the mainnet-profile browser bundle with `npm ci` followed by
`npx ng build --configuration fastcoinProduction`. It is a local integration
build; the default endpoints are loopback addresses and will refer to the
viewer’s own machine.

For the public Testnet4 website profile, build with
`npm run wallet:build-website`. It uses same-origin `/rpc` and `/ws` paths;
the web server must reverse proxy those paths to the node's loopback public
wallet API (port 28176) and Testnet4 WebSocket listener (port 28078). During
local development, `npm run wallet:website` applies `proxy.conf.json` for the
same routes.

The production Nginx config proxies `/rpc` to `http://[::1]:28176/` and WebSocket
upgrades from `/ws` to `http://[::1]:28078/`. It allows short wallet startup
bursts (20 requests/second with a 100-request burst) and limits simultaneous
WebSockets by visitor IP. Run this Nginx container with host networking (or an
equivalent shared network namespace) so `::1` reaches the node's loopback
listeners. It serves on `127.0.0.1:8080`; point the site's HTTPS ingress at
that local address. Keep the normal RPC listener and raw node WebSocket port
private; expose the WebSocket only through the HTTPS site's `/ws` proxy route.
This website profile uses the isolated public RPC listener for HTTP wallet
actions.

For accurate visitor-based limits, configure the HTTPS ingress to replace any
incoming client-supplied `X-Forwarded-For` with the real visitor IP. The wallet
Nginx trusts this header only from loopback ingress addresses, resolves it to
`$remote_addr`, then overwrites the header when proxying `/rpc` to the node.
Enable `trust_forwarded_for = true` under `[public_wallet_api]` in the node's
`config-rpc.toml` so the node's per-client limits use that address. If the
ingress does not sanitize the header, or the Nginx real-IP trust list does not
match the ingress source address, visitors will share an IP bucket. Do not put
the wallet Nginx listener on a public interface.

Build and start the default Testnet4 website container from this directory:

```sh
docker build -t fastcoin-wallet-public-testnet .
docker run -d --name fastcoin-wallet-public-testnet --network host \
  fastcoin-wallet-public-testnet
```

Configure the Testnet4 C++ node's `config-rpc.toml` with
`[public_wallet_api] enable = true`, `address = "::1"`, `port = 28176`, and
`trust_forwarded_for = true`. In `config-node.toml`, enable its WebSocket at
`[node.websocket]` with `enable = true`, `address = "::1"`, and `port = 28078`;
leave `allow_all_local_accounts = false` so public subscribers cannot request
extra confirmations for accounts in the node's local wallets. The web wallet
subscribes to its own explicit account list. Set a representative in the web
wallet's settings because the public API intentionally omits the node's local
wallet representative. The isolated public wallet API is currently provided
by the C++ node; Rust nodes do not yet have an equivalent restricted listener.

Once the local HTTPS ingress is configured, open the wallet through that HTTPS
site. The container itself listens only on `127.0.0.1:8080`.
During local development, `npm run wallet:website` serves the same profile on
`127.0.0.1:4200` and uses `proxy.conf.json` for `/rpc` and `/ws`.

The wallet still supports direct RPC for local deployments and user-selected
servers. The Dockerfile defaults to the public website profile. For a local
mainnet wallet that talks directly to the node's regular RPC and WebSocket
ports, build with
`docker build --build-arg WALLET_BUILD_SCRIPT=wallet:build-local .`.

This is an independent fork. The upstream Nault project and its documentation
below describe the wallet baseline, not Fastcoin network operations.

![GitHub release (latest by date)](https://img.shields.io/github/v/release/nault/nault)
[![GitHub All Releases](https://img.shields.io/github/downloads/nault/nault/total)](https://github.com/Nault/Nault/releases/latest)
[![Discord](https://img.shields.io/badge/discord-join%20chat-orange.svg?logo=discord&color=7289DA)](https://discord.nanocenter.org)

Nault is a community-driven fork of the popular nano wallet [NanoVault](https://github.com/cronoh/nanovault) 💙

It's a fully client-side signing wallet for sending and receiving [nano](https://github.com/nanocurrency/nano-node/) either directly in your browser at [nault.cc](https://nault.cc) or with the [desktop app](https://github.com/Nault/Nault/releases/latest).

Seamless integration with any nano compatible RPC backend/websocket and the aim to be more frequently maintained are some of the main features. Those together will greatly increase the stability, performance and uptime.

![Nault Screenshot](/src/assets/img/preview.png)
___

## How To Use
Nault comes in different flavors to suit your needs.
#### Desktop App
Available for Windows/Mac/Linux – just head over to the [latest release](https://github.com/Nault/Nault/releases/latest) and download the version for your OS. Arch Linux users may [install it from the (unofficial) AUR](https://aur.archlinux.org/packages/nault-bin/).

If you want to verify the binary checksum there are plenty of apps to do this. One way is using a powershell or bash terminal:

* **Powershell:** `Get-FileHash -Path '.\Nault-Setup-x.x.x-Windows.exe' -Algorithm SHA256`
* **Bash:** `openssl sha256 Nault-x.x.x-Linux.AppImage`

Then compare the output hash with the one listed in the corresponding checksums file that you download.

#### Web App
You can also use Nault from any device on the web at [nault.cc](https://nault.cc).

Both the desktop (recommended) and web version supports the Ledger Nano hardware wallet. For help using it, please refer to [this guide](https://docs.nault.cc/2020/08/04/ledger-guide.html).

The web version can additionally be pulled from the [dockerhub repo](https://hub.docker.com/r/nault/nault) using: docker pull nault/nault:latest

A full security guide and other useful articles can be found in the [Nault Docs](https://docs.nault.cc).

#### Mobile App
There is no native mobile app but the web wallet contains a Progressive Web App (PWA). That allows you to run it in offline mode for remote-signing.

If you visit [nault.cc](https://nault.cc) in your phone you will be given the option to install it.

* Android: Click on "Install Nault for Android" in the menu
* iOS (Safari only): 1 - Tap the share button. 2 - Select "+ Add to home screen". 3 - Open Nault from the home screen

## How To Help

Thanks for your interest in contributing! There are many ways to contribute to this project. [Get started here at CONTRIBUTING.md](CONTRIBUTING.md).

If you want to know how to setup the development environment head over to [DEVELOPMENT.md](DEVELOPMENT.md).

## Support

If you are looking for more interactive and quick support compared to creating a new Github issue, you will then find most of the developers in the Nault channel over at the [TNC discord server](https://discord.nanocenter.org/).

## Acknowledgements

Special thanks to the following!

- [NanoVault](https://github.com/cronoh/nanovault) - The original one
- [numtel/nano-webgl-pow](https://github.com/numtel/nano-webgl-pow) - WebGL PoW Implementation
- [jaimehgb/RaiBlocksWebAssemblyPoW](https://github.com/jaimehgb/RaiBlocksWebAssemblyPoW) - CPU PoW Implementation
- [dcposch/blakejs](https://github.com/dcposch/blakejs) - Blake2b Implementation
- [dchest/tweetnacl-js](https://github.com/dchest/tweetnacl-js) - Cryptography Implementation

## Donations

If you have found Nault useful and are feeling generous, you can donate at
`nano_3niceeeyiaa86k58zhaeygxfkuzgffjtwju9ep33z9c8qekmr3iuc95jbqc8`

Thanks a lot!
