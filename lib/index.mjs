// The npm entry: the same modules the site uses, plus checkWallet, which fetches the lists and reads the chain.
import { createPublicClient, getAddress, isAddress } from 'viem';
import { exposure } from './exposure.mjs';
import { verdict } from './verdict.mjs';
import { reader } from './nodes.mjs';
export { exposure, PERMIT2 } from './exposure.mjs';
export { verdict, rank, isPermit2 } from './verdict.mjs';
export { reader } from './nodes.mjs';
export { newKey, expandedKey, keyHash, pqSign, pqVerify, encryptKey, decryptKey } from './client.mjs';
export { Kind, vaultActionHash, checkedActionHash, withdrawFee, readAccount } from './vault.mjs';
export const RPC = 'https://rpc.mainnet.chain.robinhood.com', LISTS = 'https://twinelock.cloud/api';
export const CHAIN = { id: 4663, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };

/** The lists of tokens and contracts to ask about. The wallet address is not part of this request. */
export async function lists(from = LISTS, { timeout = 15_000 } = {}) {
  const get = async (path) => {
    const r = await fetch(from + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
    if (!r.ok) throw new Error(`${from}${path} answered ${r.status}`);
    const got = await r.json();
    if (!Array.isArray(got.items) || !got.items.length) throw new Error(`${from}${path} is empty, try again in a minute`);
    return got;
  };
  const [tokens, spenders] = await Promise.all([get('/v1/sources'), get('/v1/spenders')]);
  return { tokens: [...tokens.items, ...(Array.isArray(tokens.extra) ? tokens.extra : [])], spenders: spenders.items, wide: (Array.isArray(spenders.wide) ? spenders.wide : []).map((address) => ({ address, claims: spenders.claims?.[address] ?? null })) };
}
/** Which contracts can still take tokens from this wallet. Read-only. */
export async function checkWallet(address, { tokens, spenders, wide, listsFrom, client = createPublicClient({ chain: CHAIN, transport: reader(RPC, { timeout: 12_000 }) }) } = {}) {
  if (!isAddress(address)) throw new Error('That is not a wallet address.');
  if (!tokens || !spenders) { const got = await lists(listsFrom); tokens ??= got.tokens; spenders ??= got.spenders; wide ??= got.wide; }
  const owner = getAddress(address), result = await exposure(client, owner, tokens, spenders, { wide });
  return { address: owner, ...result, verdict: verdict(result) };
}
