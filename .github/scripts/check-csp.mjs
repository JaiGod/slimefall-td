/**
 * check-csp.mjs — CI guard for the Content Security Policy in www/index.html and site/index.html (docs/SECURITY.md).
 *
 *   node .github/scripts/check-csp.mjs
 *
 * Fails when:
 *   • a page has no CSP meta tag, or its policy allows 'unsafe-inline' / 'unsafe-eval' scripts, a wildcard source,
 *     or any http(s) origin in script-src;
 *   • an inline <script> is not allowed by a 'sha256-…' hash in the policy (an edited import map would otherwise
 *     silently stop the game from booting — the browser refuses the import map and `import 'three'` fails);
 *   • an inline event-handler attribute (onclick="…") or a javascript: URL appears in the page.
 * Prints the correct hash for every inline script, so fixing a stale one is a copy-paste.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const pages = ['www/index.html', 'site/index.html'];
let bad = 0;
const fail = (f, msg) => { bad++; console.error(`❌ ${f}: ${msg}`); };
for (const f of pages) {
  const html = readFileSync(f, 'utf8');
  const meta = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!meta) { fail(f, 'no Content-Security-Policy meta tag'); continue; }
  const policy = Object.fromEntries(meta[1].split(';').map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(/\s+/); return [k.toLowerCase(), v]; }));
  const scripts = policy['script-src'] || policy['default-src'] || [];
  for (const s of scripts) {
    if (s === "'unsafe-inline'" || s === "'unsafe-eval'" || s === '*' || /^https?:/i.test(s) || s === 'data:' || s === 'blob:') fail(f, `script-src allows ${s}`);
  }
  if (!policy['object-src']?.includes("'none'")) fail(f, "object-src must be 'none'");
  if (!policy['base-uri']) fail(f, 'base-uri is not restricted');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc=/.test(m[1])) continue;
    const hash = `'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`;
    if (!scripts.includes(hash)) fail(f, `inline script is not allowed by the CSP — add ${hash} to script-src (or move it to a file):\n   ${m[2].trim().slice(0, 120)}`);
    else console.log(`✅ ${f}: inline script allowed by ${hash}`);
  }
  // strip comments before looking for handlers / javascript: URLs
  const body = html.replace(/<!--[\s\S]*?-->/g, '');
  const handler = body.match(/<[a-z][^>]*\son[a-z]+\s*=/i); if (handler) fail(f, `inline event handler: ${handler[0].slice(0, 80)}`);
  if (/(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(body)) fail(f, 'javascript: URL');
  if (!bad) console.log(`✅ ${f}: CSP present and strict`);
}
process.exit(bad ? 1 : 0);
