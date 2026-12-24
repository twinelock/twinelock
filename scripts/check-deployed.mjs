// Is the code on the chain the code in this repository? Compares what is deployed, byte for byte, with what `forge build` makes of the source.
// cd contracts && forge build && cd .. && node scripts/check-deployed.mjs
import { readFileSync } from 'node:fs'; import { createPublicClient, http, getAddress } from 'viem';
const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8')), art = (n) => read(`contracts/out/${n}.sol/${n}.json`);
// immutables in the order the source declares them
const ORDER = { TwinelockVault: ['verifier', 'guardian', 'foundation'], ZKNOX_dilithium87: ['selectedHash87', 'f1600Helper', 'matrix87', 'forward87'] };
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
    for (const [k, v] of Object.entries(set)) { const got = [...v]; if (d[k] && file === 'TwinelockVault') say(got.length === 1 && getAddress('0x' + got[0].slice(-40)) === getAddress(d[k]), `${net}: ${k} is ${d[k]}`); else say(got.length === 1, `${net}: ${file} ${k} = ${got.join(' / ')}`); }
  }
}
process.exitCode = bad ? 1 : 0;
