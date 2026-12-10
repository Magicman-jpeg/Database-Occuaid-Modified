// Local stand-in for the Vercel deployment: serves docs/ statically and routes /api/* to the shared handler.
// PORT        listen port (default 8300)
// NO_SHARED=1 start without the Redis env, so /api/health reports shared:false and the app falls back to store mode
// Uses the fake Upstash REST server from tests/fake-upstash.mjs. Node built-ins only.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startFakeUpstash } from './fake-upstash.mjs';

const { createHandler } = createRequire(import.meta.url)('../server/shared-handler.js');
const DOCS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const env = { OCCUAID_ENV: 'demo' };
let fake = null;
if (process.env.NO_SHARED !== '1') {
  fake = await startFakeUpstash();
  env.KV_REST_API_URL = fake.url;
  env.KV_REST_API_TOKEN = fake.token;
}
const handler = createHandler({ env });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    // Mimic the vercel.json rewrite: /api/:path* -> /api/handler?__path=:path*
    const rest = url.pathname.slice('/api/'.length);
    const q = new URLSearchParams([['__path', rest], ...url.searchParams]);
    req.url = `/api/handler?${q}`;
    return handler(req, res);
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(DOCS, rel));
  if (!file.startsWith(DOCS + path.sep)) { res.statusCode = 403; return res.end('Forbidden'); }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  } catch (e) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>404</title><h1>Not Found</h1>');
  }
});
const port = Number(process.env.PORT || 8300);
server.listen(port, '127.0.0.1', () => console.log(`shared-server on http://127.0.0.1:${port}/ shared=${!!fake}`));
