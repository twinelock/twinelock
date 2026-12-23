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
- One account can fill a token's deposit limit.
- The ML-DSA-87 verifier was written by others. We tested it from the outside and did not review all of its code.
- The second key is protected by a password in the browser. A compromised device or a tampered page can still trick its owner.

## The wallet check
- It covers the tokens and contracts on our lists, not every one that exists. "No open permissions found" means among those.
- When a node does not answer everything, it says so and gives no conclusion.
- Some tokens give Permit2 permission to every address in their own code. Those cannot be closed, and are shown only to people who hold the token.

## Not tested yet
A deposit of real tokens; sending inside the vault and replacing a key with a real wallet; notifications on real phones; Safari.

## Run the checks yourself
```bash
npm test                 # wallet check, token list, alerts
npm run test:contracts   # needs Foundry
npm run vault            # local fork, contracts, server and site
npm run test:vault       # while npm run vault is running
```
