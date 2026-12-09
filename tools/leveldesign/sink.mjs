// Dev-only: lets the in-page bake/QA scripts write results back to disk.
//   node tools/leveldesign/sink.mjs  -> POST http://127.0.0.1:8871/save?path=data/levels_new/12.json
import { createServer } from 'node:http';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = normalize(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const allowed = ['data/levels_new/', 'tools/leveldesign/out/'].map(p => normalize(join(root, p)));
createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') return res.end();
  const u = new URL(req.url, 'http://x');
  const f = normalize(join(root, u.searchParams.get('path') || ''));
  if (req.method !== 'POST' || !allowed.some(a => f.startsWith(a))) { res.writeHead(403); return res.end('no'); }
  let b = ''; req.on('data', c => b += c);
  req.on('end', async () => { await mkdir(dirname(f), { recursive: true }); await writeFile(f, b); res.end('ok'); });
}).listen(8871, '127.0.0.1', () => console.log('sink on 8871'));
