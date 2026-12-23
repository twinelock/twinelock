#!/usr/bin/env node
// npx twinelock <address>: which contracts can still take tokens from a wallet. Read-only, no key, nothing to sign.
import { formatUnits, isAddress } from 'viem';
import { checkWallet } from '../lib/index.mjs';
const args = process.argv.slice(2), json = args.includes('--json'), address = args.find((a) => !a.startsWith('-')), odd = args.find((a) => a.startsWith('-') && !['--json', '--help', '-h'].includes(a));
const HELP = `twinelock <address> [--json]

Shows which contracts can still take tokens from a wallet on Robinhood Chain.
Read-only: no key, no signature. The address goes to a public Robinhood Chain
node, not to Twinelock. The lists of tokens and contracts come from twinelock.cloud.

Exit code: 0 nothing can be taken right now, 1 something can, 2 it could not be checked in full.`;
if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
if (odd || !address || !isAddress(address)) { console.error(odd ? `Unknown option ${odd}\n` : address ? `Not a wallet address: ${address}\n` : 'Which wallet?\n'); console.error(HELP); process.exit(2); }
// names and symbols are typed by strangers: no control characters reach the terminal
const safe = (s) => String(s ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ''), money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (raw, dec) => dec == null ? 'an unknown amount' : Number(formatUnits(raw, dec)).toLocaleString('en-US', { maximumFractionDigits: 4 }), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
try {
  const r = await checkWallet(address), v = r.verdict;
  process.exitCode = ['now', 'sign', 'copy', 'delegate'].includes(v.level) ? 1 : r.missing || r.failed ? 2 : 0;
  if (json) console.log(JSON.stringify(r, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2));
  else {
    const says = {
      now: `${many(v.contracts, 'contract')} can take ${v.usd > 0 ? `up to ${money(v.usd)}${v.unpriced ? ', plus tokens with no known price,' : ''}` : 'tokens with no known price'} right now, without asking you again.`,
      sign: 'Permit2 can move tokens from this wallet, but only with your signature or through an app you allowed inside it.',
      copy: 'The only tokens that can be taken look like copies of other tokens.',
      later: 'Nothing can be taken now, but permissions are open on tokens you do not hold. They work again if you get those tokens.',
      delegate: 'Another contract acts for this wallet (EIP-7702) and can move everything in it, with no permission needed. If you did not turn that on yourself, move your tokens to a new wallet.',
      partial: `Could not read ${safe(r.mute.join(', '))}: the token gave no usable answer. Do not take this as safe.`,
      none: r.failed ? 'No open permissions among what could be read, but some contracts gave no usable answer.' : 'No open permissions found.', unknown: 'The network did not answer everything, so there is no conclusion. Try again.' };
    console.log(`\n${r.address}\n${says[v.level]}${r.delegate ? `\nActing contract: ${r.delegate.address}${r.delegate.name ? ` (${r.delegate.name})` : ''}` : ''}\n`);
    for (const o of v.open) console.log(`  ${safe(o.symbol).padEnd(10)} ${o.spender}  ${safe(o.spenderName ?? (o.spenderClaims ? `calls itself "${o.spenderClaims}"` : 'no name'))}${o.via ? ', through Permit2' : ''}\n  ${''.padEnd(10)} ${o.canTake > 0n ? `can take ${amount(o.canTake, o.decimals)}${o.usd == null ? ', price unknown' : ` (${money(o.usd)})`}` : 'nothing to take now, the balance is zero'}${o.unlimited ? ', no amount limit' : ''}${o.until ? `, ends ${new Date(o.until * 1000).toISOString().slice(0, 10)}` : ''}${o.builtin ? ', written into the token, cannot be closed' : ''}${o.counted ? '' : ', looks like a copy'}`);
    console.log(`\nChecked ${many(r.tokensChecked, 'token')} against ${many(r.spendersChecked, 'contract')}${r.deepTokens ? `, and ${many(r.deepTokens, 'held token')} against ${r.wideChecked}` : ''}. NFTs and others are not covered.${r.missing ? ` ${many(r.missing, 'answer')} never arrived.` : ''}${r.failed ? ` ${many(r.failed, 'question')} got no usable answer from the token.` : ''}\nClose permissions at https://twinelock.cloud\n`);
  }
} catch (e) { console.error('Could not check:', safe(e.shortMessage ?? e.message)); process.exitCode = 2; }
