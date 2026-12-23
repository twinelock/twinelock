// What we say about a token: a clean name, whether its picture may be shown, and whether its name copies another token's.
export const NATIVE = '0x0000000000000000000000000000000000000000';
// tokens whose identity was checked by address; they are never flagged as copies
const KNOWN = new Set([NATIVE, '0x5fc5360d0400a0fd4f2af552add042d716f1d168', '0x0bd7d308f8e1639fab988df18a8011f41eacad73', '0xcec185eb182c47d1ba1efc84e6959e18cd620be4']);
// The issuer's stock tokens, by address: on 2026-12-22 all of these ran the same proxy code behind the same beacon
// (0xe10b6f6b275de231345c20d14ab812db62151b00). A name proves nothing, anyone can write "• Robinhood Token" into theirs.
const STOCKS = new Set(['0xaf3d76f1834a1d425780943c99ea8a608f8a93f9', '0x86923f96303d656e4aa86d9d42d1e57ad2023fdc', '0xbbb6c29bcc3a1028a2b54310df73f4f7a3bcb373', '0x6330d8c3178a418788df01a47479c0ce7ccf450b', '0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5', '0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3', '0xc72b96e0e48ecd4dc75e1e45396e26300bc39681', '0xc0d6457c16cc70d6790dd43521c899c87ce02f35', '0xe93237c50d904957cf27e7b1133b510c669c2e74', '0xec262a75e413fafd0df80480274532c79d42da09', '0xff080c8ce2e5feadaca0da81314ae59d232d4afd', '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec', '0xd5f3879160bc7c32ebb4dc785f8a4f505888de68', '0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea', '0x117cc2133c37b721f49de2a7a74833232b3b4c0c', '0x322f0929c4625ed5bad873c95208d54e1c003b2d', '0xa30fa36db767ad9ed3f7a60fc79526fb4d56d344', '0x05a3d1cd21d0c88145e82600e62e7e496e0f222b', '0xc9a981fee1f9dec688bb123ccdecc63d0debfc4e']);
const ISSUER = /\s*[•·∙・|-]?\s*Robinhood\s+Token\s*$/i;
// names in other scripts that mean a listed company: they are ordinary tokens, not the company's stock token
const MEANS = new Map([['苹果', 'Apple'], ['特斯拉', 'Tesla'], ['英伟达', 'NVIDIA'], ['微软', 'Microsoft'], ['谷歌', 'Alphabet'], ['亚马逊', 'Amazon']]);
// Cyrillic and Greek letters drawn like Latin ones, after lower-casing
const TWINS = new Map(Object.entries({ а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ғ: 'f', һ: 'h', н: 'h', і: 'i', ї: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', о: 'o', р: 'p', ԛ: 'q', г: 'r', ѕ: 's', т: 't', υ: 'u', ѵ: 'v', ԝ: 'w', х: 'x', у: 'y', ү: 'y', з: '3', α: 'a', β: 'b', ε: 'e', η: 'h', ι: 'i', κ: 'k', μ: 'm', ν: 'n', ο: 'o', ρ: 'p', τ: 't', χ: 'x', ζ: 'z', ı: 'i', ɑ: 'a', ɡ: 'g' }));
TWINS.set('ν', 'v'); // small nu is drawn as v; capital Nu and Upsilon are drawn as N and Y, see norm

const unescape = (s) => String(s ?? '').replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[k]);
// control, zero-width and direction-changing characters can make one name look like another
const clean = (s, max) => [...unescape(s).normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim()].slice(0, max).join('');

export function describe(t) {
  const address = t.address.toLowerCase(), raw = clean(t.name, 90);
  if (address === NATIVE) return { symbol: 'ETH', name: 'Ether (native)', kind: 'native', image: null };
  const stock = STOCKS.has(address), says = ISSUER.test(raw), symbol = clean(t.symbol, 20) || '?', means = MEANS.get(symbol);
  const name = (stock ? raw.replace(ISSUER, '') : raw).replace(/(,? (PBC|Inc\.|Corp\.))? Class A Common Stock$/, '');
  // stock tokens all carry their issuer's own logo, which is not ours to show: the page draws initials instead
  const image = !stock && !says && /^https:\/\//.test(t.image_url ?? '') && !/missing/.test(t.image_url) ? t.image_url : null;
  return { symbol, name: means ? `means “${means}”, not its stock token` : name, kind: stock ? 'stock' : 'token', image, ...(means ? { means } : {}), ...(says && !stock ? { claims: true } : {}) };
}

const norm = (s) => [...String(s).replace(/Ν/g, 'n').replace(/Υ/g, 'y').toLowerCase()].map((c) => TWINS.get(c) ?? c).join('').normalize('NFKD').replace(/0/g, 'o').replace(/[1|]/g, 'l').replace(/[^\p{L}\p{N}]/gu, '');
export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); row = next; }
  return row[b.length];
}
// first words that many honest names share: "United Stables" is not posing as United States Oil Fund
const COMMON = new Set(['united', 'global', 'wrapped', 'ishares', 'invesco', 'spdr', 'state', 'vanguard', 'direxion', 'proshares', 'american', 'general', 'international', 'advanced', 'first', 'the', 'us'].map((w) => norm(w)));
const firstWord = (name) => { const w = norm(name.split(/[\s,]/)[0]); return COMMON.has(w) ? norm(name) : w; }; // then the whole name has to match
const keys = (t) => [norm(t.symbol), t.means ? norm(t.means) : firstWord(t.name ?? '')].filter(Boolean);
// Latin letters mixed with Cyrillic or Greek ones: no honest ticker needs that
const mixed = (s) => /\p{Script=Latin}/u.test(s) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(s);
const close = (a, b) => (a === b && a.length >= 2) || (Math.min(a.length, b.length) >= 6 && (a.includes(b) || b.includes(a) || distance(a, b) <= 2));
/** The established token this one could be mistaken for, 'shared' when unknown tokens share one symbol, or null. */
export function lookalike(t, all) {
  const at = t.token.toLowerCase(), sure = (x) => x.kind === 'stock' || KNOWN.has(x.token.toLowerCase());
  if (sure(t)) return null;
  const others = all.filter((x) => x.token.toLowerCase() !== at), mine = keys(t);
  const of = others.filter(sure).find((x) => keys(x).some((k) => mine.some((m) => close(m, k))));
  if (of) return { of: of.symbol, name: of.name, token: of.token };
  if (t.claims) return { claims: true };
  if (mixed(t.symbol) || mixed(t.name ?? '')) return { mixed: true };
  return others.some((x) => norm(x.symbol) === mine[0]) ? { shared: true } : null;
}
export const lookalikeText = (l) => (!l ? '' : l.claims ? 'Its name says stock token, but its address is not one we have checked.' : l.mixed ? 'Its name mixes alphabets to look like another. Check the address.' : l.shared ? 'Several tokens use this symbol. Check the address.' : `Not ${l.of}${l.name && l.name !== l.of ? ` (${l.name})` : ''}: the name is close, the token is different.`);
export const initials = (s) => [...s.replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 2).join('').toUpperCase();
