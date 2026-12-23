// Every package in the lockfile must carry its registry address and checksum.
import { readFileSync } from 'node:fs';
const { packages } = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url))), bad = Object.entries(packages).filter(([k, p]) => k && (!p.integrity?.startsWith('sha512-') || !p.resolved?.startsWith('https://registry.npmjs.org/')));
if (bad.length) { console.error('no checksum for:', bad.map(([k]) => k).join(', ')); process.exit(1); }
console.log(Object.keys(packages).length - 1, 'packages, all with checksums');
