// A shared proof link: one wallet signature and one ML-DSA-87 signature over the same action hash.
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
export const PROOF_CONTEXT = 'Twinelock/v1';
const CONTEXTS = [PROOF_CONTEXT, 'PQLedger/v1']; // links made before the rename still hold
/** The context the ML-DSA-87 signature was made with, or null if it does not verify. */
export function proofContext(sig, msg, publicKey) {
  return CONTEXTS.find((c) => ml_dsa87.verify(sig, msg, publicKey, { context: new TextEncoder().encode(c) })) ?? null;
}
