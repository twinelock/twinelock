// The one-contract Twinelock (contracts/src/TwinelockVault.sol): what the ML-DSA-87 key signs, computed here from what the person sees.
import { keccak256, encodeAbiParameters, stringToHex } from 'viem';
import { ZERO, ZERO32 } from './client.mjs';

export const Kind = { Open: 0, Transfer: 1, Withdraw: 2, Rotate: 3, SetRecovery: 4, AcceptRecovery: 5, CancelRecovery: 6, AcceptKey: 7 };
export const DAY = 86400;
const TYPES = ['bytes32', 'uint256', 'address', 'address', 'uint64', 'uint8', 'address', 'address', 'uint256', 'bytes32'].map((type) => ({ type }));
const TAG = keccak256(stringToHex('Twinelock.Vault.Action.v1'));

export const vaultActionHash = (chainId, vault, { owner, nonce, kind, token = ZERO, to = ZERO, amount = 0n, extra = ZERO32 }) =>
  keccak256(encodeAbiParameters(TYPES, [TAG, BigInt(chainId), vault, owner, BigInt(nonce), kind, token, to, BigInt(amount), extra]));

/** Computed locally, then compared with the contract: a bad RPC cannot swap in another action, and the two cannot drift. */
export async function checkedActionHash(pub, vault, abi, a) {
  const mine = vaultActionHash(pub.chain.id, vault, a);
  const theirs = await pub.readContract({ address: vault, abi, functionName: 'actionHash', args: [a.owner, BigInt(a.nonce), a.kind, a.token ?? ZERO, a.to ?? ZERO, BigInt(a.amount ?? 0n), a.extra ?? ZERO32] });
  if (mine !== theirs) throw new Error('The network returned a different action than the one on screen. Nothing was signed.');
  return mine;
}
/** 0.25% on withdrawal, rounded up, as the contract does. */
export const withdrawFee = (amount) => (amount * 25n + 9999n) / 10000n;

export async function readAccount(pub, vault, abi, owner) {
  const [pkHash, nonce, recoveryDelay, recoveryAt, recoveryCount, recoveryHash, nextHash] = await pub.readContract({ address: vault, abi, functionName: 'accounts', args: [owner] });
  return { open: pkHash !== ZERO32, pkHash, nonce, recoveryDelay: Number(recoveryDelay), recoveryAt: Number(recoveryAt), recoveryCount, recoveryHash, nextHash };
}
