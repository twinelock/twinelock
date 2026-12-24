# What was checked, and what was not

This is a self-review by the authors. **It is not an audit.**

## The rule
A vault balance moves only with two signatures over the same action: the owner's wallet sends the transaction, and it carries an ML-DSA-87 signature (FIPS 204) made by a key kept in the owner's browser. The action hash covers the chain, the vault, the owner, a nonce, the kind of action, the token, the recipient and the amount. Deposits need the wallet only.

## What the guardian can and cannot do
- Can: set how much of a token the vault may hold in total. `0` closes deposits.
- Cannot: move balances, stop withdrawals, change the fee, replace the verifier or upgrade the contract. There is no upgrade path.

The guardian and the fee address were fixed when each vault was deployed. Both are single wallets, not multisigs.

## Risks that remain
- An issuer that can freeze or burn its token can do so inside the vault too.
- Tokens sent straight to the contract address, without a deposit, cannot be taken out.
- Tokens whose balances can shrink are not safe here: whoever leaves last is short. Their limit should stay at zero.
- Lose the second key without a copy, with no recovery period set, and the balance is locked for good. Recovery is off unless the owner turns it on, and takes at least 30 days.
- Someone who has the second key but not the wallet can keep cancelling a recovery.
- Withdrawals and sends must come from the vault's own wallet. If that wallet is stolen, the thief still cannot take the balance, but by sweeping its gas money they can slow you down while you move out. Cancelling a recovery works from any wallet.
- If recovery is on, a wallet thief can start one again and again. No balance is lost, but deposits and incoming sends to that vault stop until it is cancelled.
- A signed action has no expiry date. If its transaction failed, it stays usable by the same wallet, for the same recipient and amount, until any other two-key action goes through.
- One account can fill a token's deposit limit.
- The contract cannot tell a sound second key from a badly made one; the app makes the key on your device and checks it. Registering a key made by something else is at your own risk, and affects only your own vault.
- The ML-DSA-87 verifier was written by others. We tested it from the outside and did not review all of its code.
- The second key is protected by a password in the browser. A compromised device or a tampered page can still trick its owner.

## The wallet check
- It covers the tokens and contracts on our lists, not every one that exists. "Nothing open among the apps we checked" means exactly that.
- For the tokens a wallet holds it asks about the 800 contracts that wallets allow most often; for the rest, about the top 40.
- It does not cover NFTs, or permissions you signed off-chain that nobody has used yet.
- It shows when a wallet handed itself to a contract (EIP-7702), and never says "nothing open" if it does not know that contract.
- When a node does not answer everything, or a token you may hold refuses to answer, it says so and gives no conclusion.
- Some tokens give Permit2 permission to every address in their own code. Those cannot be closed, and are shown only to people who hold the token.

## Not tested yet
With real money and a real wallet we have deposited ETH and withdrawn part of it on mainnet, and nothing else: no deposit of a token other than ETH, no send inside the vault, no key replacement. Those pass on a copy of mainnet, against the deployed contract. A notification from the site has reached one real Android phone. A real wallet event on a phone, iPhones and Safari are untested.

## Are the tests any good?
`scripts/mutate-vault.mjs` breaks the contract in 51 ways, one at a time: it drops a check, bends a comparison, forgets a fee. A test has to fail each time. The first run, on 24 December 2026, found 11 changes our tests did not notice, among them the check that nobody spends more than their own balance. The contract was right in all 11; the tests were not looking. Now all 51 are caught.

`scripts/check-deployed.mjs` compares the code on both chains with this source, byte for byte. It runs on every push.

## Run the checks yourself
```bash
npm test                 # wallet check, token list, alerts
npm run test:contracts   # needs Foundry
npm run vault            # local fork, contracts, server and site
npm run test:vault       # while npm run vault is running
```
