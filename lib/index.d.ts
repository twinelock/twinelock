import type { PublicClient, Transport, Abi } from 'viem';
type Address = `0x${string}`; type Hex = `0x${string}`;
export interface TokenRef { token: string; symbol: string; priceUsd?: number | null; lookalike?: unknown }
export interface SpenderRef { address: string; name?: string | null; claims?: string | null; often?: boolean }
export interface Permission { token: Address; symbol: string; lookalike: unknown; counted: boolean; decimals: number | null; via: boolean; builtin: boolean; spender: Address; spenderName: string | null; spenderClaims: string | null; often: boolean; until: number | null; unlimited: boolean; amount: bigint; canTake: bigint; usd: number | null }
export interface Balance { token: Address; symbol: string; raw: bigint; decimals: number | null; usd: number | null }
export interface Exposure { nonce: number; contract: boolean; delegate: { address: Address; name: string | null } | null; mute: string[]; wideChecked: number; deepTokens: number; balances: Balance[]; open: Permission[]; total: number; failed: number; missing: number; hidden: number; tokensChecked: number; spendersChecked: number }
export interface Verdict { level: 'now' | 'sign' | 'copy' | 'later' | 'none' | 'unknown' | 'partial' | 'delegate'; handed: boolean; open: Permission[]; contracts: number; often: boolean; usd: number; unpriced: boolean; others: boolean; copyNow: boolean; fixed: boolean; copies: boolean; permit2: boolean }
export interface PqKey { publicKey: Uint8Array; secretKey: Uint8Array }
export interface KeyFile { v: number; alg: string; kdf: string; cipher: string; owner: string; salt: Hex; iv: Hex; ct: Hex; pub: Hex }
export interface VaultAction { owner: Address; nonce: bigint | number; kind: number; token?: Address; to?: Address; amount?: bigint; extra?: Hex }
export const PERMIT2: Address; export const RPC: string; export const LISTS: string; export const CHAIN: any;
export function lists(from?: string, opt?: { timeout?: number }): Promise<{ tokens: TokenRef[]; spenders: SpenderRef[]; wide: SpenderRef[] }>;
export function checkWallet(address: string, opt?: { tokens?: TokenRef[]; spenders?: SpenderRef[]; wide?: (string | SpenderRef)[]; listsFrom?: string; client?: PublicClient }): Promise<Exposure & { address: Address; verdict: Verdict }>;
export function exposure(client: PublicClient, owner: Address, tokens: TokenRef[], spenders: SpenderRef[], opt?: { wait?: number; wide?: (string | SpenderRef)[]; now?: number; stranger?: Address }): Promise<Exposure>;
export function verdict(result: Pick<Exposure, 'open' | 'missing'> & Partial<Pick<Exposure, 'delegate' | 'mute'>>): Verdict;
export function rank(p: Permission): 0 | 1 | 2 | 3;
export function isPermit2(p: Pick<Permission, 'spender'>): boolean;
export function reader(rpc: string, opt?: object): Transport;
export function newKey(seed?: Uint8Array): PqKey;
export function expandedKey(publicKey: Uint8Array): Hex;
export function keyHash(expanded: Hex): Hex;
export function pqSign(secretKey: Uint8Array, hash: Hex): Hex;
export function pqVerify(publicKey: Uint8Array, hash: Hex, signature: Hex): boolean;
export function encryptKey(key: PqKey, password: string, owner: string): Promise<KeyFile>;
export function decryptKey(file: KeyFile, password: string): Promise<PqKey>;
export const Kind: { Open: 0; Transfer: 1; Withdraw: 2; Rotate: 3; SetRecovery: 4; AcceptRecovery: 5; CancelRecovery: 6; AcceptKey: 7 };
export function vaultActionHash(chainId: number | bigint, vault: Address, action: VaultAction): Hex;
export function checkedActionHash(client: PublicClient, vault: Address, abi: Abi, action: VaultAction): Promise<Hex>;
export function withdrawFee(amount: bigint): bigint;
export function readAccount(client: PublicClient, vault: Address, abi: Abi, owner: Address): Promise<{ open: boolean; pkHash: Hex; nonce: bigint; recoveryDelay: number; recoveryAt: number; recoveryCount: number | bigint; recoveryHash: Hex; nextHash: Hex }>;
