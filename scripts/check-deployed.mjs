// Is the code on the chain the code in this repository? Compares what is deployed, byte for byte, with what `forge build` makes of the source.
// cd contracts && forge build && cd .. && node scripts/check-deployed.mjs
import { readFileSync } from 'node:fs'; import { createPublicClient, http, getAddress, keccak256 } from 'viem';
const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8')), art = (n) => read(`contracts/out/${n}.sol/${n}.json`);
// immutables in the order the source declares them
const ORDER = { TwinelockVault: ['verifier', 'guardian', 'foundation'], ZKNOX_dilithium87: ['selectedHash87', 'f1600Helper', 'matrix87', 'forward87'] };
// the checker works through three helper contracts; its source pins the hash of their code, so the code at those addresses must have it
const src = (n) => readFileSync(new URL(`../contracts/src/vendor/zknox/${n}.sol`, import.meta.url), 'utf8'), pin = (n, k) => src(n).match(new RegExp(`constant ${k} = (0x[0-9a-f]{64});`))[1];
const HELPERS = [...src('ZKNOX_dilithium87').matchAll(/constant (?:F1600_CODEHASH|\w+_CODEHASH87) = (0x[0-9a-f]{64});/g)].map((m) => m[1]);
let bad = 0; const say = (ok, text) => { console.log(ok ? 'ok  ' : 'FAIL', text); if (!ok) bad++; };
for (const net of ['mainnet', 'testnet']) {
  const d = read(`deployments/${net}.json`), pub = createPublicClient({ transport: http(d.rpc, { retryCount: 6, retryDelay: 1500, timeout: 20_000 }) });
  say(await pub.getChainId() === d.chainId, `${net}: chain ${d.chainId}`);
  for (const [file, address] of [['TwinelockVault', d.vault], ['ZKNOX_dilithium87', d.verifier]]) {
    const a = art(file), code = Buffer.from((await pub.getCode({ address }) ?? '0x').slice(2), 'hex'), built = Buffer.from(a.deployedBytecode.object.slice(2), 'hex'), ids = Object.keys(a.deployedBytecode.immutableReferences ?? {}).sort((x, y) => x - y), label = Object.fromEntries(ids.map((id, i) => [id, ORDER[file][i]])), set = {};
    if (ids.length !== ORDER[file].length) say(false, `${file}: unexpected number of fixed values`);
    // values fixed at deployment are blank in the build: read them from the chain, compare them on their own, then blank them there too
    for (const [id, refs] of Object.entries(a.deployedBytecode.immutableReferences ?? {})) for (const { start, length } of refs) { (set[label[id] ?? id] ??= new Set()).add('0x' + code.subarray(start, start + length).toString('hex')); code.fill(0, start, start + length); }
    say(code.length > 0 && code.equals(built), `${net}: ${file} at ${address} is this source (${built.length} bytes)`);
    const one = (k) => { const v = [...(set[k] ?? [])]; if (v.length !== 1) throw new Error(`${net}: ${file} has ${v.length} values for ${k}`); return v[0]; }, addr = (k) => getAddress('0x' + one(k).slice(-40)), hashAt = async (k) => keccak256(await pub.getCode({ address: addr(k) }) ?? '0x');
    if (file === 'TwinelockVault') for (const k of ORDER[file]) say(!!d[k] && addr(k) === getAddress(d[k]), `${net}: ${k} is ${d[k]}`);
    else {
      const h = one('selectedHash87'); say(HELPERS.includes(h) && await hashAt('f1600Helper') === h, `${net}: hashing helper at ${addr('f1600Helper')} has a code hash the source allows`);
      say(await hashAt('matrix87') === pin('ZKNOX_matrix87', 'MATRIX87_HASH'), `${net}: matrix helper at ${addr('matrix87')} has the code hash the source pins`);
      say(await hashAt('forward87') === pin('ZKNOX_fused87', 'FUSED87_HASH'), `${net}: transform helper at ${addr('forward87')} has the code hash the source pins`);
    }
  }
}
process.exitCode = bad ? 1 : 0;
