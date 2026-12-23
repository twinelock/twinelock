// After DeployVault: reads the addresses from Foundry's broadcast file, checks them on the chain, writes deployments/<NETWORK>.json and the web ABI.
// node scripts/record-vault.mjs            (Robinhood Chain testnet)
// NETWORK=vault-local RPC=http://127.0.0.1:8545 node scripts/record-vault.mjs   (local fork)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createPublicClient, http, getAddress, parseAbi } from 'viem';
const NETWORK = process.env.NETWORK ?? 'testnet', RPC = process.env.RPC ?? 'https://rpc.testnet.chain.robinhood.com';
const root = new URL('../', import.meta.url), J = (p) => JSON.parse(readFileSync(new URL(p, root)));
const run = J('contracts/broadcast/DeployVault.s.sol/46630/run-latest.json');
const at = (n) => { const t = run.transactions.find((x) => x.contractName === n && x.transactionType === 'CREATE'); if (!t) throw new Error('no ' + n + ' in the last broadcast'); return getAddress(t.contractAddress); };
const vault = at('TwinelockVault'), testUsd = at('TestUSD'), verifier = at('ZKNOX_dilithium87');
const rec = run.receipts.find((r) => r.contractAddress && getAddress(r.contractAddress) === vault);
const pub = createPublicClient({ transport: http(RPC) }), V = J('contracts/out/TwinelockVault.sol/TwinelockVault.json'), T = J('contracts/out/TestUSD.sol/TestUSD.json');
const read = (functionName, args = []) => pub.readContract({ address: vault, abi: V.abi, functionName, args });
const [id, ver, guardian, foundation, fee, code] = await Promise.all([pub.getChainId(), read('verifier'), read('guardian'), read('foundation'), read('FEE_BPS'), pub.getCode({ address: testUsd })]);
if (id !== 46630) throw new Error('that RPC is chain ' + id);
if (ver !== verifier || fee !== 25n || !code) throw new Error('what is on the chain is not what was built here');
const out = { network: NETWORK, chainId: id, rpc: RPC, explorer: 'https://explorer.testnet.chain.robinhood.com', vault, vaultBlock: Number(BigInt(rec.blockNumber)), verifier, testUsd, guardian, foundation, deployedAt: new Date().toISOString() };
mkdirSync(new URL('deployments/', root), { recursive: true });
writeFileSync(new URL(`deployments/${NETWORK}.json`, root), JSON.stringify(out, null, 2) + '\n');
const erc20 = parseAbi(['function approve(address,uint256) returns (bool)', 'function allowance(address,address) view returns (uint256)', 'function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function name() view returns (string)']);
writeFileSync(new URL('web/src/vault-abi.json', root), JSON.stringify({ vault: V.abi.filter((x) => x.type !== 'constructor'), usd: T.abi.filter((x) => x.name === 'drip'), erc20 }) + '\n');
console.log('recorded', NETWORK, 'vault', vault, 'block', out.vaultBlock);
