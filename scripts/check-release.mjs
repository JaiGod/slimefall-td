import { spawnSync } from 'child_process';
/**
 * check-release.mjs — static release checks (part of `npm test`, no browser needed).
 *
 *   node scripts/check-release.mjs          verify; exit 1 on any problem
 *   node scripts/check-release.mjs --fix    rewrite the generated offline list in www/sw.js, then verify
 *
 * What it guards against — the mistakes that ship a broken build without failing a single game test:
 *   • www/sw.js precaching a file that no longer exists (the service worker then fails to install and the
 *     game never works offline), or missing a new module/stylesheet (first offline launch is broken);
 *   • version numbers that disagree (package.json, package-lock.json, config.js VERSION, the sw.js cache name);
 *   • a model on disk that is not in assets/models/manifest.json, or the reverse (the loader only fetches listed files);
 *   • a music track listed in audio.js without its file, a tower or hero without a model (a fusion without one is a warning:
 *     the renderer has a stand-in);
 *   • index.html pointing at a script or stylesheet that is not there;
 *   • links to the repository's old home.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), www = join(root, 'www');
const read = (p) => readFileSync(join(root, p), 'utf8');
const walk = (dir, out = []) => { for (const f of readdirSync(dir).sort()) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p, out); else out.push(relative(www, p).replace(/\\/g, '/')); } return out; };
const problems = [], warnings = [], bad = (msg) => problems.push(msg), warn = (msg) => warnings.push(msg);

// ───────────── offline app shell ─────────────
/** Everything the game needs to boot: fixed entry files, then every module, stylesheet and vendored library. */
function shellList() {
  const fixed = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
    ...(existsSync(join(www, 'assets/title')) ? walk(join(www, 'assets/title')).map((f) => './' + f) : [])];   // the title screen's still backdrop
  const code = [...walk(join(www, 'src')), ...walk(join(www, 'css')), ...walk(join(www, 'vendor')).filter((f) => f.endsWith('.js'))].map((f) => './' + f);
  return [...fixed, ...code, './assets/models/manifest.json'];
}
function formatShell(list) {
  const lines = []; let line = ' ';
  for (const f of list) { const item = ` '${f}',`; if (line.length + item.length > 150) { lines.push(line); line = ' '; } line += item; }
  lines.push(line);
  return `const SHELL = [\n${lines.join('\n')}\n];`;
}
let sw = read('www/sw.js');
const want = shellList(), block = /const SHELL = \[[\s\S]*?\n\];/;
if (process.argv.includes('--fix')) {
  const next = sw.replace(block, formatShell(want));
  if (next !== sw) { writeFileSync(join(root, 'www/sw.js'), next); sw = next; console.log('www/sw.js: offline list rewritten'); }
}
const have = [...(sw.match(block)?.[0] || '').matchAll(/'(\.\/[^']*)'/g)].map((m) => m[1]);
for (const f of have) if (f !== './' && !existsSync(join(www, f))) bad(`www/sw.js precaches a file that does not exist: ${f}`);
for (const f of want) if (!have.includes(f)) bad(`www/sw.js does not precache ${f}  (run: node scripts/check-release.mjs --fix)`);

// ───────────── versions ─────────────
const pkg = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json'));
const version = read('www/src/config.js').match(/VERSION = '([^']+)'/)?.[1], cache = sw.match(/const CACHE = 'slimefall-v([^']+)'/)?.[1];
if (pkg.version !== version) bad(`package.json is ${pkg.version} but config.js VERSION is ${version}`);
if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) bad(`package-lock.json version differs from package.json (${pkg.version})`);
if (cache !== version) bad(`www/sw.js cache name is slimefall-v${cache}, expected slimefall-v${version} (clients only update when it changes)`);
if (!new RegExp(`^## v?${version.replace(/\./g, '\\.')}\\b`, 'm').test(read('CHANGELOG.md'))) bad(`CHANGELOG.md has no entry for ${version}`);

// ───────────── assets ─────────────
const glbs = walk(join(www, 'assets/models')).filter((f) => f.endsWith('.glb')).map((f) => f.replace('assets/models/', ''));
const listed = JSON.parse(read('www/assets/models/manifest.json')).files;
for (const f of glbs) if (!listed.includes(f)) bad(`model not in manifest.json: ${f}  (run: node tools/gen-manifest.mjs)`);
for (const f of listed) if (!glbs.includes(f)) bad(`manifest.json lists a missing model: ${f}`);
const { TOWERS } = await import('../www/src/data/towers.js'), { HEROES } = await import('../www/src/data/heroes.js'), { FUSIONS } = await import('../www/src/data/meta.js');
for (const t of TOWERS) if (!listed.includes(`towers/${t.id}.glb`)) bad(`tower without a model: ${t.id}`);
for (const h of HEROES) if (!listed.includes(`heroes/${h.id}.glb`)) bad(`hero without a model: ${h.id}`);
for (const f of FUSIONS) if (!listed.includes(`fusions/${f.id}.glb`)) warn(`fusion without a model: ${f.id} (drawn as the stand-in plinth)`);
const { TRACKS } = await import('../www/src/audio.js');
for (const [role, t] of Object.entries(TRACKS)) if (!existsSync(join(www, 'assets/music', t.file))) bad(`music track "${role}" has no file: assets/music/${t.file}`);
for (const f of readdirSync(join(www, 'assets/music'))) if (!Object.values(TRACKS).some((t) => t.file === f)) bad(`assets/music/${f} is not listed in audio.js TRACKS (and so not credited)`);
const credits = read('CREDITS.md');
for (const t of Object.values(TRACKS)) if (!credits.includes(t.file)) bad(`CREDITS.md does not mention ${t.file}`);

// ───────────── entry page ─────────────
const html = read('www/index.html');
for (const m of html.matchAll(/(?:src|href)="([^"#?]+)"/g)) if (!/^(https?:|data:)/.test(m[1]) && !existsSync(join(www, m[1]))) bad(`www/index.html references a missing file: ${m[1]}`);
for (const m of html.matchAll(/"three":\s*"([^"]+)"/g)) if (!existsSync(join(www, m[1]))) bad(`import map points at a missing file: ${m[1]}`);

// ───────────── old repository home ─────────────
const OLD = /jaineil32624/i, skip = /(^|\/)(node_modules|_site|dist|android|ios|\.git|__pycache__)(\/|$)/;
const scan = (dir) => { for (const f of readdirSync(dir)) { const p = join(dir, f), rel = relative(root, p).replace(/\\/g, '/'); if (skip.test(rel)) continue;
  if (statSync(p).isDirectory()) scan(p); else if (/\.(js|mjs|cjs|json|md|html|css|yml|yaml|webmanifest|py|sh|txt)$/.test(f) && rel !== 'scripts/check-release.mjs' && OLD.test(readFileSync(p, 'utf8'))) bad(`${rel} still mentions the repository's old account`); } };
scan(root);

// ───────────── CSP (security S9): the inline import map's hash in www/index.html must match ─────────────
{ const csp = join(root, '.github/scripts/check-csp.mjs');
  if (existsSync(csp)) { const r = spawnSync(process.execPath, [csp], { encoding: 'utf8' }); if (r.status) bad('CSP check failed: ' + (r.stderr || r.stdout).trim().split('\n').slice(0, 4).join(' | ')); } }

for (const w of warnings) console.warn('  ⚠ ' + w);
if (problems.length) { console.error(`RELEASE CHECK FAILED (${problems.length})\n` + problems.map((p) => '  ✗ ' + p).join('\n')); process.exit(1); }
console.log(`Release check passed: v${version}, ${have.length} files in the offline shell, ${listed.length} models, ${Object.keys(TRACKS).length} music tracks.`);
