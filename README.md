<p align="center"><a href="https://twinelock.cloud"><img src="logos/og.png" alt="Twinelock" width="720"></a></p>

# Twinelock

Some contracts can still take tokens from your wallet, because you approved them once and forgot. Twinelock shows which ones, and has a vault that needs two keys to move anything out. Built on Robinhood Chain.

**[twinelock.cloud](https://twinelock.cloud)** · unaudited · not affiliated with Robinhood

## Check a wallet
On the site: paste an address. Nothing to connect, nothing to sign.

In a terminal (Node 22.5 or newer):
```bash
npx twinelock 0xYourAddress
```
Add `--json` for scripts. The exit code is `0` when nothing can be taken right now, `1` when something can, and `2` when it could not be checked in full.

In code:
```js
import { checkWallet } from 'twinelock';

const r = await checkWallet('0xYourAddress');
r.verdict.level; // 'now' | 'sign' | 'copy' | 'later' | 'none' | 'partial' | 'unknown' | 'delegate'
r.verdict.open;  // the open permissions, most urgent first
```
| Level | Meaning |
|---|---|
| `now` | a contract can take tokens without asking again |
| `sign` | only Permit2 can, with your signature or through an app you allowed inside it |
| `copy` | only tokens that look like copies of other tokens can be taken |
| `later` | permissions are open, but there is nothing to take |
| `none` | no open permissions among the contracts we cover |
| `delegate` | the wallet handed itself to a contract we do not know (EIP-7702), which can move everything without any permission |
| `partial` | a token this wallet may hold gave no usable answer, so there is no conclusion about it |
| `unknown` | the network did not answer everything, so there is no conclusion |

The address goes to a public Robinhood Chain node, not to us. The lists of tokens and contracts come from twinelock.cloud and do not cover everything that exists.

## The vault
Moving tokens out takes two signatures over the same action: your wallet, and an ML-DSA-87 key (post-quantum, FIPS 204) kept in your browser. Deposits are free, withdrawals cost 0.25%.

| Network | Vault | Deposits |
|---|---|---|
| Testnet (46630) | [`0x623B2a3A37111A62E4850EabbcDE31C968Ff5830`](https://explorer.testnet.chain.robinhood.com/address/0x623B2a3A37111A62E4850EabbcDE31C968Ff5830) | open, test tokens only |
| Mainnet (4663) | [`0xAdBdd810bE813A160234F457cc0a97E8816E9705`](https://robinhoodchain.blockscout.com/address/0xAdBdd810bE813A160234F457cc0a97E8816E9705) | **small shared limit**, unaudited |

The source of both vaults is verified on the explorers, so you can check that the deployed code is the code in this repository. Verified is not audited: nobody outside has reviewed it. Known risks are in [docs/security.md](docs/security.md); to report one, see [SECURITY.md](SECURITY.md).

## What is real today
| | |
|---|---|
| Works now | the wallet check on mainnet, alerts, the signing demo, the vault on testnet |
| Open, very small | the mainnet vault: deposits stop at a limit everyone shares, 0.01 ETH when it opened on 2026-12-24. The site shows the current limit, and zero means closed. Unaudited, so put in only what you can lose. Our own first [deposit](https://robinhoodchain.blockscout.com/tx/0xddd4ca4443bba3ca3535f423050da49ad71d00abc1ad3c01b7517bc6c7d3dc58) and [withdrawal](https://robinhoodchain.blockscout.com/tx/0x3264bd3dc07a921e5da6f557420e55bcd72880aa47f22a15bbc2bdcc172a2f9f) are on the chain |
| Not there | an outside audit, a token, a track record. The testnet vault has barely been used |

This was built in private and published on 24 December 2026, so the history here starts on that day.

Updates: [@twinelock on X](https://x.com/twinelock).

## Run it locally
Needs Node 22.5+ and [Foundry](https://getfoundry.sh).
```bash
git clone --recurse-submodules https://github.com/twinelock/twinelock.git
cd twinelock && npm ci
npm run test:contracts
npm run vault      # testnet fork, contracts, server, and the site on http://localhost:5600
```
The fork goes stale after about 30 minutes, because the public node drops old state. Start it again when calls begin to fail.

| Folder | What is inside |
|---|---|
| `contracts` | the vault, its tests and deploy scripts |
| `lib`, `bin` | wallet check, keys and signing; this is the npm package |
| `web` | the site |
| `server` | token and contract lists, alerts |
| `test`, `e2e` | Node tests, and browser checks with Playwright |

## Licence
[MIT](LICENSE) for the code. The Twinelock name and logo are not included. Third-party code is listed in [THIRD-PARTY.md](THIRD-PARTY.md).
