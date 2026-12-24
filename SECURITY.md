# Security

**Twinelock is unaudited.** Do not put real tokens at risk because of it. The mainnet vault stops at a small limit that everyone shares, 0.01 ETH when it opened on 24 December 2026. The testnet vault holds test tokens that are worth nothing.

## Reporting a problem
Use **Security → Report a vulnerability** on this repository. That report is private. Please do not open a public issue for something that could cost people money.

Helpful to include: what an attacker needs, what they get, and steps or a test that shows it. A local copy is enough: `npm run vault`. Please do not run load or attack tests against twinelock.cloud, it shares a server with other sites.

There is no bug bounty.

## In scope
- `contracts/src/TwinelockVault.sol`, above all any way to move a balance without both keys
- `lib/` and `web/`: key handling, the action a person sees versus the one they sign, a wallet check that says safe when it is not
- `server/`: alerts sent to the wrong person, or missed

What we already know is in [docs/security.md](docs/security.md).
