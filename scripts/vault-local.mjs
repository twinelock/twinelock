// npm run vault: a fork of Robinhood Chain testnet on this machine, with the real contracts, the server and the web app. Nothing public.
//   node scripts/vault-local.mjs            fork :8545 → deploy → server :5610 → web :5600
//   node scripts/vault-local.mjs --engine   fork and deploy only
// The key below is anvil's PUBLIC dev key. Local only.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
const bin = (n) => join(homedir(), '.foundry', 'bin', process.platform === 'win32' ? n + '.exe' : n), RPC = 'http://127.0.0.1:8545';
const DEV_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const kids = [];
const run = (name, cmd, args, { env = {}, cwd, quiet } = {}) => { const c = spawn(cmd, args, { cwd, env: { ...process.env, ...env } }); const out = (d) => !quiet && String(d).split('\n').filter((l) => l.trim()).forEach((l) => console.log(name.padEnd(7), l)); c.stdout.on('data', out); c.stderr.on('data', out); c.on('exit', (code, sig) => (code || sig) && console.log(name.padEnd(7), 'stopped', code, sig, new Date().toLocaleTimeString())); kids.push(c); return c; };
const done = (c) => new Promise((ok, no) => c.on('exit', (code) => (code ? no(new Error('step failed')) : ok())));
const stop = (code) => { kids.forEach((c) => c.kill()); process.exit(code); };
process.on('SIGINT', () => stop(0)); process.on('SIGTERM', () => stop(0));
try {
  run('fork', bin('anvil'), ['--fork-url', process.env.FORK_RPC ?? 'https://rpc.testnet.chain.robinhood.com', '--chain-id', '46630', '--port', '8545', '--block-time', '1', '--gas-limit', '300000000', '--retries', '10', '--silent']);
  for (let i = 0; ; i++) { try { await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}' }); break; } catch { if (i > 80) throw new Error('no fork'); await new Promise((r) => setTimeout(r, 400)); } }
  await done(run('deploy', bin('forge'), ['script', 'script/DeployVault.s.sol', '--rpc-url', RPC, '--private-key', DEV_KEY, '--broadcast', '--slow'], { cwd: 'contracts' }));
  await done(run('record', process.execPath, ['scripts/record-vault.mjs'], { env: { NETWORK: 'vault-local', RPC } }));
  if (!process.argv.includes('--engine')) {
    rmSync('data/vault-local', { recursive: true, force: true }); // this script's own local data
    run('server', process.execPath, ['server/preview.mjs'], { env: { PORT: '5610', STATIC_DIR: 'web/public', DATA_DIR: 'data/vault-local', DEPLOYMENT: 'deployments/vault-local.json', DEV: '1' } });
    run('web', process.execPath, ['node_modules/vite/bin/vite.js', 'web', '--port', '5600', '--strictPort']);
  }
  console.log('READY');
} catch (e) { console.error('vault-local:', e.message); stop(1); }
