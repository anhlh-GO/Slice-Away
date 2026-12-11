// Renders a screenshot of every level (original / new / IDE sets) with the real game, plus sheet.csv for Google Sheets.
//
//   node tools/shots/render.mjs --site <built site dir> --out <dir> [--prev <dir with last shots>] [--only 1-30] [--full]
//
// Only levels whose JSON changed since the shots in --prev (manifest.json: hash per image) are rendered again;
// the others are copied. Locally run it through falcon-browser (FALCON_CDP_URL); in CI it launches Chromium itself.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, copyFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, extname, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const RENDER_VERSION = 1;           // bump to force every image to be redrawn (e.g. when the look of the game changes)
const BASE_URL = 'https://anhlh-go.github.io/Slice-Away/';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] ?? true); };
const SITE = resolve(arg('site', '.')), OUT = resolve(arg('out', 'shots')), PREV = arg('prev') && resolve(arg('prev'));
const FULL = process.argv.includes('--full');
const [ONLY_A, ONLY_B] = String(arg('only', '1-350')).split('-').map(Number);

const exists = p => access(p).then(() => true, () => false);
const readJSON = async p => JSON.parse(await readFile(p, 'utf8'));

// ---------- what to render
const order = (await readJSON(join(SITE, 'data/levels/order.json'))).StageLevels;
const levelFile = n => n <= 100 ? n : order[(n - 101) % order.length];
const compare = (await readJSON(join(SITE, 'data/levels_compare.json'))).rows;
const ide = await readJSON(join(SITE, 'data/levels_ide/index.json')).catch(() => ({}));
const SETS = [['old', 'levels'], ['new', 'levels_new'], ['ide', 'levels_ide']];
const jobs = [];
for (const r of compare) {
  const n = r.n;
  for (const [set, dir] of SETS) {
    if (set === 'ide' && !ide[n]) continue;
    let p = join(SITE, 'data', dir, levelFile(n) + '.json');
    if (!await exists(p)) p = join(SITE, 'data/levels', levelFile(n) + '.json');
    const hash = createHash('sha1').update(RENDER_VERSION + '|' + await readFile(p)).digest('hex').slice(0, 10);
    jobs.push({ n, set, hash, file: `${set}/${n}.jpg` });
  }
}
const prev = PREV ? await readJSON(join(PREV, 'manifest.json')).catch(() => ({})) : {};
const manifest = {};
const todo = [];
for (const j of jobs) {
  await mkdir(join(OUT, j.set), { recursive: true });
  const inRange = j.n >= ONLY_A && j.n <= ONLY_B;
  if (!FULL && prev[j.file] === j.hash && await exists(join(PREV, j.file))) {
    if (resolve(PREV) !== OUT) await copyFile(join(PREV, j.file), join(OUT, j.file));
    manifest[j.file] = j.hash;
  } else if (inRange) todo.push(j);
  else if (prev[j.file] && await exists(join(PREV, j.file))) {   // outside --only: keep the old image, mark it stale
    if (resolve(PREV) !== OUT) await copyFile(join(PREV, j.file), join(OUT, j.file));
    manifest[j.file] = prev[j.file];
  }
}
console.log(`${jobs.length} images, ${todo.length} to render`);

// ---------- render
if (todo.length) {
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.bin': 'application/octet-stream', '.webmanifest': 'application/manifest+json' };
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = join(SITE, path === '/' ? 'index.html' : path);
    if (!f.startsWith(SITE)) { res.writeHead(403); return res.end(); }
    try { const b = await readFile(f); res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(b); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/index.html?shot=1`;
  const browser = process.env.FALCON_CDP_URL
    ? await chromium.connectOverCDP(process.env.FALCON_CDP_URL)
    : await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 370, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  page error:', e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__shot, null, { timeout: 120000 });
  let i = 0; const t0 = Date.now();
  for (const j of todo) {
    await page.evaluate(([n, set]) => window.__shot(n, set), [j.n, j.set]);
    await page.waitForTimeout(50);
    await page.screenshot({ path: join(OUT, j.file), type: 'jpeg', quality: 80 });
    manifest[j.file] = j.hash;
    if (++i % 25 === 0 || i === todo.length) console.log(`  ${i}/${todo.length}  ${((Date.now() - t0) / i / 1000).toFixed(2)} s/shot`);
  }
  await ctx.close();
  await browser.close();
  server.close();
}
await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest));

// ---------- sheet.csv (read by the Google Sheet with IMPORTDATA)
const TAGS = ['Normal', 'Hard', 'Super hard'];
const bot = b => !b ? '' : b.won ? `Thắng ${b.used} nhát` : `Thua ${Math.round((b.final || 0) * 100)}%`;
const img = f => manifest[f] ? `${BASE_URL}shots/${f}?v=${manifest[f]}` : '';
const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const lines = [['Level', 'File', 'Độ khó', 'Move', 'Cơ chế', 'Bố cục mới', 'Bot gốc', 'Bot mới', 'Bot IDE', 'Link ảnh gốc', 'Link ảnh mới', 'Link ảnh IDE', 'Link so sánh']];
for (const r of compare) {
  lines.push([r.n, r.file, TAGS[r.tag], r.moves, r.mech.join(', '), r.new ? r.new.layout : '', bot(r.botOld), bot(r.botNew), ide[r.n] ? bot(ide[r.n].bot) : '',
    img(`old/${r.n}.jpg`), img(`new/${r.n}.jpg`), img(`ide/${r.n}.jpg`), `${BASE_URL}compare.html?level=${r.n}`]);
}
await writeFile(join(OUT, 'sheet.csv'), lines.map(l => l.map(q).join(',')).join('\n') + '\n');
console.log('done ->', OUT);
