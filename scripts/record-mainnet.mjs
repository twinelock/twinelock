// After DeployVaultMainnet: checks the vault on the real chain (read-only), then writes deployments/mainnet.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createPublicClient, http, getAddress, keccak256 } from 'viem';
const root = new URL('../', import.meta.url), J = (p) => JSON.parse(readFileSync(new URL(p, root))), RPC = process.env.RPC ?? 'https://rpc.mainnet.chain.robinhood.com';
const file = new URL('deployments/mainnet.json', root); if (existsSync(file)) throw new Error('deployments/mainnet.json already exists. Move it away first.');
const run = J(process.env.RUN ?? 'contracts/broadcast/DeployVaultMainnet.s.sol/4663/run-latest.json'), V = J('contracts/out/TwinelockVault.sol/TwinelockVault.json'), Z = J('contracts/out/ZKNOX_dilithium87.sol/ZKNOX_dilithium87.json');
const at = (n) => { const t = run.transactions.find((x) => x.contractName === n && x.transactionType === 'CREATE'); if (!t) throw new Error('no ' + n + ' in the last broadcast'); return getAddress(t.contractAddress); };
const vault = at('TwinelockVault'), verifier = at('ZKNOX_dilithium87'), pub = createPublicClient({ transport: http(RPC) });
const read = (functionName, args = []) => pub.readContract({ address: vault, abi: V.abi, functionName, args });
// same code as built here, apart from the places the constructor fills in
const same = (code, art) => { const strip = (h) => { let s = h.slice(2); for (const refs of Object.values(art.deployedBytecode.immutableReferences ?? {})) for (const { start, length } of refs) s = s.slice(0, start * 2) + '0'.repeat(length * 2) + s.slice((start + length) * 2); return keccak256('0x' + s); }; return !!code && code.length === art.deployedBytecode.object.length && strip(code) === strip(art.deployedBytecode.object); };
const [id, ver, guardian, foundation, fee, cap, vc, zc] = await Promise.all([pub.getChainId(), read('verifier'), read('guardian'), read('foundation'), read('FEE_BPS'), read('cap', ['0x0000000000000000000000000000000000000000']), pub.getCode({ address: vault }), pub.getCode({ address: verifier })]);
if (id !== 4663) throw new Error('that RPC is chain ' + id);
if (ver !== verifier || fee !== 25n || !same(vc, V) || !same(zc, Z)) throw new Error('what is on the chain is not what was built here');
const rec = run.receipts.find((r) => r.contractAddress && getAddress(r.contractAddress) === vault), out = { network: 'mainnet', chainId: id, rpc: RPC, explorer: 'https://robinhoodchain.blockscout.com', vault, vaultBlock: Number(BigInt(rec.blockNumber)), verifier, guardian, foundation, deployedAt: new Date().toISOString() };
if (process.env.DRY) console.log('checked, not written', out); else { writeFileSync(file, JSON.stringify(out, null, 2) + '\n'); console.log('recorded mainnet vault', vault); }
console.log(cap === 0n ? 'ETH deposits: locked' : 'ETH deposits: OPEN up to ' + cap + ' wei');
