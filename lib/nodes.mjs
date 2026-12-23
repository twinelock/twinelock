// The public node of each network, and the one asked when it does not answer. Browser reads only: the server's watchers stay on one node, because a second one that is a few blocks behind would make them skip events.
import { fallback, http } from 'viem';
export const BACKUP = { 'https://rpc.mainnet.chain.robinhood.com': 'https://robinhood-rpc.publicnode.com', 'https://rpc.testnet.chain.robinhood.com': 'https://robinhood-sepolia-rpc.publicnode.com' };
export const reader = (rpc, opt = {}) => (BACKUP[rpc] ? fallback([rpc, BACKUP[rpc]].map((u) => http(u, opt)), { retryCount: 3, retryDelay: 700 }) : http(rpc, opt));
