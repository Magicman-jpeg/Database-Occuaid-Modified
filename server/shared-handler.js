'use strict';
// Shared-storage API for Vercel. Runs the same rule engine as the browser build (docs/store.js)
// on the server, with the state kept in Upstash Redis (REST) so every device sees one copy.
//
// docs/store.js reads and writes its state through the global localStorage and sessionStorage.
// Here those globals are getters backed by AsyncLocalStorage, so each request sees its own
// in-memory shim holding the state loaded from Redis. After the request, a changed state is
// written back with a compare-and-set on occuaid:version. If another request wrote first, the
// whole request is replayed on fresh state (up to MAX_ATTEMPTS), so two devices cannot both
// take the same bed.
//
// Redis keys: occuaid:state (JSON), occuaid:version (integer), occuaid:sess:<token> (8 h).
// Storage is Upstash REST (KV_REST_API_* / UPSTASH_REDIS_REST_*, any prefix), or a plain Redis URL
// (REDIS_URL / KV_URL): Upstash hosts are turned into REST, other hosts use a small RESP client.
// Only Node built-ins and global fetch are used.

const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');
const net = require('node:net');
const tls = require('node:tls');

// docs/store.js hashes passwords with globalThis.crypto (Web Crypto). Node 18 does not define that
// global (Node 19 and later do), so provide it before the store module is used.
if (!globalThis.crypto || !globalThis.crypto.subtle) {
  try {
    Object.defineProperty(globalThis, 'crypto', { value: crypto.webcrypto, configurable: true, writable: true });
  } catch (e) { /* reported as crypto_unavailable on first use */ }
}
const store = require('../docs/store.js');

const STATE_KEY = 'occuaid:state';
const VERSION_KEY = 'occuaid:version';
const SESS_PREFIX = 'occuaid:sess:';
const SESSION_SECONDS = 28800;
const COOKIE = 'occuaid_sid';
const MAX_ATTEMPTS = 6;
const MAX_BODY_BYTES = 256 * 1024;
// Upstash REST caps a request body at 1 MB on the free plan. The state travels as a JSON string
// inside the request body (quotes are escaped), so keep the raw state well below that.
const MAX_STATE_BYTES = 700 * 1024;
const REDIS_TIMEOUT_MS = 3000;
const TOKEN_RE = /^[0-9a-f]{64}$/;

const CAS_SCRIPT = [
  "local v = redis.call('GET',KEYS[2])",
  "if not v then v = '0' end",
  "if v == ARGV[2] then",
  "redis.call('SET',KEYS[1],ARGV[1])",
  "redis.call('INCR',KEYS[2])",
  'return 1',
  'else',
  'return 0',
  'end',
].join('\n');

// Reads state, version and (optional) session in one atomic call, so state and version are a
// consistent pair. A pipeline is not atomic on Upstash, so two GETs could straddle another write.
const LOAD_SCRIPT = [
  "local s = false",
  "if KEYS[3] then s = redis.call('GET',KEYS[3]) end",
  "return {redis.call('GET',KEYS[1]), redis.call('GET',KEYS[2]), s}",
].join('\n');

// ---------------------------------------------------------------- per-request storage shims

const als = new AsyncLocalStorage();

function shim(map, hooks) {
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
      if (hooks && hooks.set) hooks.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
      if (hooks && hooks.remove) hooks.remove(k);
    },
    clear: () => map.clear(),
  };
}

function defineGlobal(name, pick) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    enumerable: false,
    get() {
      const ctx = als.getStore();
      return ctx ? pick(ctx) : undefined;
    },
    set() {},
  });
}
defineGlobal('localStorage', (ctx) => ctx.local);
defineGlobal('sessionStorage', (ctx) => ctx.session);
defineGlobal('OCCUAID_CONFIG', (ctx) => ctx.config);

// ---------------------------------------------------------------- redis client

class RedisError extends Error {}

// An error with a short, safe message and a code that is returned to the client. Never put
// secrets or state in the message.
class AppError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const cryptoReady = () => !!(globalThis.crypto && globalThis.crypto.subtle && globalThis.crypto.getRandomValues);

function redisClient(url, token, fetchImpl) {
  const base = url.replace(/\/+$/, '');
  async function post(path, payload) {
    let res;
    try {
      res = await fetchImpl(base + path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
      });
    } catch (e) {
      throw new RedisError('redis_unreachable');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* handled below */ }
    if (!res.ok || data === null) throw new RedisError(`redis_http_${res.status}`);
    return data;
  }
  return {
    async command(cmd) {
      const data = await post('', cmd);
      if (data.error) throw new RedisError('redis_command_error');
      return data.result;
    },
    async pipeline(cmds) {
      const data = await post('/pipeline', cmds);
      if (!Array.isArray(data) || data.length !== cmds.length) throw new RedisError('redis_bad_pipeline');
      return data.map((d) => {
        if (d && d.error) throw new RedisError('redis_command_error');
        return d ? d.result : null;
      });
    },
  };
}

// ---- minimal RESP client (node:net / node:tls), one connection per command

function encodeCommand(args) {
  const parts = [Buffer.from(`*${args.length}\r\n`)];
  for (const a of args) {
    const b = Buffer.from(String(a), 'utf8');
    parts.push(Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n'));
  }
  return Buffer.concat(parts);
}

// Returns [value, nextOffset], or null when the buffer does not hold a full reply yet.
// Server errors are returned as RedisError instances (not thrown) so arrays can contain them.
function parseResp(buf, off) {
  const nl = buf.indexOf('\r\n', off);
  if (nl < 0 || off >= buf.length) return null;
  const type = String.fromCharCode(buf[off]);
  const line = buf.toString('utf8', off + 1, nl);
  const next = nl + 2;
  switch (type) {
    case '+': return [line, next];
    case '-': return [new RedisError('redis_command_error'), next];
    case ':': return [Number(line), next];
    case '$': {
      const len = Number(line);
      if (len < 0) return [null, next];
      if (buf.length < next + len + 2) return null;
      return [buf.toString('utf8', next, next + len), next + len + 2];
    }
    case '*': {
      const n = Number(line);
      if (n < 0) return [null, next];
      const items = [];
      let pos = next;
      for (let i = 0; i < n; i++) {
        const r = parseResp(buf, pos);
        if (!r) return null;
        items.push(r[0]);
        pos = r[1];
      }
      return [items, pos];
    }
    default: throw new RedisError('redis_bad_reply');
  }
}

function redisTcpClient(urlString) {
  const u = new URL(urlString);
  const secure = u.protocol === 'rediss:';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port) || 6379;
  const username = decodeURIComponent(u.username || '');
  const password = decodeURIComponent(u.password || '');
  const db = Number((u.pathname || '').replace(/^\//, '')) || 0;
  const prelude = [];
  if (password) prelude.push(username ? ['AUTH', username, password] : ['AUTH', password]);
  else if (username) prelude.push(['AUTH', 'default', username]);
  if (db > 0) prelude.push(['SELECT', String(db)]);

  function run(cmd) {
    return new Promise((resolve, reject) => {
      const all = [...prelude, cmd];
      const payload = Buffer.concat(all.map(encodeCommand));
      let buf = Buffer.alloc(0);
      const replies = [];
      let done = false;
      let sock;
      const finish = (err, val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { sock.destroy(); } catch (e) { /* already closed */ }
        if (err) reject(err); else resolve(val);
      };
      const timer = setTimeout(() => finish(new RedisError('redis_unreachable')), REDIS_TIMEOUT_MS);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        try {
          let pos = 0;
          for (;;) {
            const r = parseResp(buf, pos);
            if (!r) break;
            replies.push(r[0]);
            pos = r[1];
          }
          buf = buf.subarray(pos);
        } catch (e) { return finish(e); }
        for (let i = 0; i < prelude.length && i < replies.length; i++) {
          if (replies[i] instanceof Error) return finish(new RedisError('redis_auth_failed'));
        }
        if (replies.length === all.length) {
          const last = replies[replies.length - 1];
          if (last instanceof Error) return finish(last);
          finish(null, last);
        }
      };
      try {
        sock = secure
          ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host }, () => sock.write(payload))
          : net.connect({ host, port }, () => sock.write(payload));
      } catch (e) {
        clearTimeout(timer);
        return reject(new RedisError('redis_unreachable'));
      }
      sock.on('data', onData);
      sock.on('error', () => finish(new RedisError('redis_unreachable')));
      sock.on('close', () => finish(new RedisError('redis_unreachable')));
    });
  }
  return {
    command: (cmd) => run(cmd),
    async pipeline(cmds) {
      const out = [];
      for (const c of cmds) out.push(await run(c));
      return out;
    },
  };
}

// ---- configuration from environment variables

const REST_PAIRS = [['KV_REST_API_URL', 'KV_REST_API_TOKEN'], ['REDIS_REST_URL', 'REDIS_REST_TOKEN']];
const URL_SUFFIXES = ['REDIS_URL', 'KV_URL'];
const hasSuffix = (key, suffix) => key === suffix || key.endsWith('_' + suffix);
const byShortestThenName = (a, b) => (a.length - b.length) || (a < b ? -1 : a > b ? 1 : 0);

/**
 * Picks the storage settings from env. Returns { kind: 'rest', url, token, source } or
 * { kind: 'tcp', url, source }, or null. `source` is the NAME of the variable used, never a value.
 * Order: REST pair (shortest/alphabetical prefix first), then a redis:// or rediss:// URL.
 */
function redisConfig(env) {
  const keys = Object.keys(env).sort(byShortestThenName);
  for (const [urlSuffix, tokenSuffix] of REST_PAIRS) {
    for (const key of keys) {
      if (!hasSuffix(key, urlSuffix)) continue;
      const tokenKey = key.slice(0, key.length - urlSuffix.length) + tokenSuffix;
      const url = String(env[key] || '').trim();
      const token = String(env[tokenKey] || '').trim();
      if (/^https?:\/\//i.test(url) && token) return { kind: 'rest', url, token, source: key };
    }
  }
  for (const suffix of URL_SUFFIXES) {
    for (const key of keys) {
      if (!hasSuffix(key, suffix)) continue;
      const value = String(env[key] || '').trim();
      if (!/^rediss?:\/\//i.test(value)) continue;
      let u;
      try { u = new URL(value); } catch (e) { continue; }
      if (!u.hostname) continue;
      if (u.hostname.toLowerCase().endsWith('.upstash.io') && u.password) {
        return { kind: 'rest', url: `https://${u.hostname}`, token: decodeURIComponent(u.password), source: key };
      }
      return { kind: 'tcp', url: value, source: key };
    }
  }
  return null;
}

function makeRedis(cfg, fetchImpl) {
  if (!cfg) return null;
  return cfg.kind === 'rest' ? redisClient(cfg.url, cfg.token, fetchImpl) : redisTcpClient(cfg.url);
}

/** Names only, never values: which storage-looking variables exist in env. */
function storageHint(env) {
  const names = Object.keys(env).filter((k) => /KV_|REDIS|UPSTASH/i.test(k)).sort();
  const todo = 'In Vercel open the Storage tab, create or connect "Upstash for Redis" (or "Redis") to this project, then redeploy.';
  if (!names.length) return `No storage variables were found (no names containing KV_, REDIS or UPSTASH). ${todo}`;
  return `Storage-looking variables found: ${names.join(', ')}. None of them is a usable pair or Redis URL. ${todo}`;
}

// ---------------------------------------------------------------- http helpers

const STATUS_CODES = { 400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 422: 'invalid' };
function send(res, status, data, extraHeaders) {
  if (status >= 400 && data && typeof data === 'object' && !Array.isArray(data) && !data.code) {
    data = { ...data, code: STATUS_CODES[status] || (status >= 500 ? 'internal_error' : 'bad_request') };
  }
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders || {})) res.setHeader(k, v);
  res.end(body);
}

class BodyError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readBody(req) {
  let raw;
  const pre = req.body;
  if (pre !== undefined && pre !== null) {
    if (Buffer.isBuffer(pre)) raw = pre.toString('utf8');
    else if (typeof pre === 'string') raw = pre;
    else {
      raw = JSON.stringify(pre);
    }
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new BodyError(413, 'Request body is too large.');
  } else {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new BodyError(413, 'Request body is too large.');
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (raw.trim() === '') return undefined;
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new BodyError(400, 'Request body is not valid JSON.');
  }
}

function readCookie(req, name) {
  const header = req.headers && req.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Seeding runs one at a time per process: docs/store.js keeps a module-level seeding promise.
let seedLock = Promise.resolve();
function withSeedLock(fn) {
  const run = seedLock.then(fn, fn);
  seedLock = run.catch(() => {});
  return run;
}

// ---------------------------------------------------------------- handler

/**
 * Works out the API route from the request URL. Accepts the original form (/api/auth/me?x=1) and the
 * form produced by the vercel.json rewrite (/api/handler?__path=auth/me&x=1). `__path` is removed from
 * the query that is passed on. A bare /api/handler (no __path) resolves to /api/ and gets a 404.
 */
function resolveRoute(rawUrl) {
  const u = new URL(rawUrl || '/', 'http://localhost');
  let path = u.pathname.replace(/\/+$/, '') || '/';
  if (path === '/api/handler') {
    const p = u.searchParams.get('__path');
    path = '/api/' + String(p || '').replace(/^\/+|\/+$/g, '');
    if (path === '/api/') path = '/api/_';
  }
  u.searchParams.delete('__path');
  return { path, searchParams: u.searchParams, search: u.search };
}

function createHandler({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const cfg = redisConfig(env);
  const redis = makeRedis(cfg, fetchImpl);
  const config = { env: String(env.OCCUAID_ENV || 'demo') };

  async function load(token) {
    const keys = token ? [STATE_KEY, VERSION_KEY, SESS_PREFIX + token] : [STATE_KEY, VERSION_KEY];
    const out = await redis.command(['EVAL', LOAD_SCRIPT, String(keys.length), ...keys]);
    if (!Array.isArray(out)) throw new RedisError('redis_bad_load');
    // Lua nil/false becomes null, and a table is cut at its first real nil, so a short array means
    // the missing trailing values are absent.
    const [state, version, sess] = out;
    return {
      state: state === null || state === undefined ? null : String(state),
      version: version === null || version === undefined ? '0' : String(version),
      sess: sess === null || sess === undefined || sess === false ? null : sess,
    };
  }

  async function compareAndSet(stateJson, version) {
    const out = await redis.command(['EVAL', CAS_SCRIPT, '2', STATE_KEY, VERSION_KEY, stateJson, String(version)]);
    return Number(out) === 1;
  }

  /** Seed an empty Redis once. Returns after the seed is stored by us or by another instance. */
  async function seedIfEmpty() {
    let seededNow = false;
    await withSeedLock(async () => {
      if (!cryptoReady()) throw new AppError(500, 'crypto_unavailable', 'This server has no Web Crypto support. Set the Node.js version to 22.x in Vercel and redeploy.');
      const cur = await load(null);
      if (cur.state !== null) return;
      const map = new Map();
      const ctx = { local: shim(map), session: shim(new Map()), config };
      const out = await als.run(ctx, () => store.request('GET', '/api/health'));
      const seeded = map.get(store.STATE_KEY);
      if (out.status !== 200 || !seeded) throw new AppError(500, 'seed_failed', 'The first-time data could not be created.');
      if (Buffer.byteLength(seeded) > MAX_STATE_BYTES) throw new AppError(500, 'seed_failed', 'The first-time data is too large to store.');
      await compareAndSet(seeded, cur.version); // loses harmlessly if another instance seeded first
      seededNow = true;
    });
    return seededNow;
  }

  /** Same load-or-seed path as the first /api/auth/me call. Returns { loaded, seeded, stage, code }. */
  async function deepCheck() {
    const d = { loaded: false, seeded: false, stage: 'redis', code: null };
    try {
      await redis.command(['PING']);
      d.stage = 'crypto';
      if (!cryptoReady()) { d.code = 'crypto_unavailable'; return d; }
      d.stage = 'load';
      let cur = await load(null);
      if (cur.state === null) {
        d.stage = 'seed';
        d.seeded = await seedIfEmpty();
        d.stage = 'load';
        cur = await load(null);
        if (cur.state === null) { d.code = 'seed_failed'; return d; }
      }
      d.stage = 'parse';
      const parsed = JSON.parse(cur.state);
      if (!parsed || typeof parsed !== 'object') { d.code = 'state_load_failed'; return d; }
      d.stage = 'request';
      const ctx = { local: shim(new Map([[store.STATE_KEY, cur.state]])), session: shim(new Map()), config };
      const out = await als.run(ctx, () => store.request('GET', '/api/auth/me'));
      if (out.status !== 401 && out.status !== 200) { d.code = 'internal_error'; return d; }
      d.stage = 'done';
      d.loaded = true;
    } catch (e) {
      console.error('deep health check failed at', d.stage, e && e.stack || e);
      d.code = e instanceof AppError ? e.code : e instanceof RedisError ? 'redis_error' : (d.stage === 'parse' ? 'state_load_failed' : 'internal_error');
    }
    return d;
  }

  async function attempt(req, res, method, target, body, token) {
    const loaded = await load(token);
    if (loaded.state === null) return 'seed';

    const stateMap = new Map([[store.STATE_KEY, loaded.state]]);
    const sessMap = new Map();
    if (loaded.sess !== null) sessMap.set(store.SESSION_KEY, String(loaded.sess));
    const ops = { newSession: null, logout: false };
    const ctx = {
      config,
      local: shim(stateMap),
      session: shim(sessMap, {
        set(k, v) {
          if (k !== store.SESSION_KEY) return;
          ops.newSession = { token: crypto.randomBytes(32).toString('hex'), value: v };
          ops.logout = false;
        },
        remove(k) {
          if (k === store.SESSION_KEY) { ops.logout = true; ops.newSession = null; }
        },
      }),
    };

    const out = await als.run(ctx, () => store.request(method, target, body));
    if (out.status === 500 && out.data && !out.data.code) out.data = { ...out.data, code: 'internal_error' };

    const after = stateMap.get(store.STATE_KEY);
    const changed = after !== loaded.state;
    if (changed && Buffer.byteLength(after) > MAX_STATE_BYTES) {
      return { status: 507, data: { error: 'Changes could not be saved: shared storage is full.', code: 'state_too_large' } };
    }

    const headers = {};
    const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '';
    const cookieBase = `HttpOnly${secure}; SameSite=Lax; Path=/`;
    // The new session is stored BEFORE the state commit, so a Redis failure here cannot report an
    // error for a change that already happened. A record left behind by a conflict is never handed
    // out (its token is random and unused) and expires after 8 h.
    if (ops.newSession) {
      await redis.command(['SETEX', SESS_PREFIX + ops.newSession.token, String(SESSION_SECONDS), ops.newSession.value]);
      headers['Set-Cookie'] = `${COOKIE}=${ops.newSession.token}; ${cookieBase}; Max-Age=${SESSION_SECONDS}`;
    } else if (ops.logout) {
      headers['Set-Cookie'] = `${COOKIE}=; ${cookieBase}; Max-Age=0`;
    }

    if (changed && !(await compareAndSet(after, loaded.version))) return 'conflict';

    // Old record cleanup is best effort after the commit: the cookie is already replaced or cleared,
    // and the record expires on its own if this fails.
    if (token && (ops.newSession || ops.logout)) {
      try { await redis.command(['DEL', SESS_PREFIX + token]); } catch (e) { console.error('session cleanup failed:', e.message); }
    }
    return { status: out.status, data: out.data, headers };
  }

  async function handler(req, res) {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const route = resolveRoute(req.url);
      const path = route.path;
      const url = { searchParams: route.searchParams, search: route.search };

      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
        return send(res, 405, { error: 'Method not allowed.', code: 'bad_request' }, { Allow: 'GET, POST, PATCH, DELETE' });
      }
      if (method === 'GET' && path === '/api/health') {
        if (!redis) return send(res, 200, { ok: true, shared: false, storage: 'none', hint: storageHint(env) });
        const out = { ok: true, shared: true, storage: cfg.kind === 'rest' ? 'redis-rest' : 'redis-tcp', source: cfg.source };
        try {
          await redis.command(['PING']);
          out.reachable = true;
        } catch (e) {
          out.reachable = false;
          out.error = e instanceof RedisError ? e.message : 'redis_error';
          out.code = 'redis_error';
        }
        if (out.reachable && url.searchParams.get('deep') === '1') out.deep = await deepCheck();
        return send(res, 200, out);
      }
      if (!redis) return send(res, 503, { error: 'shared_storage_not_configured', code: 'not_configured' });
      if (!path.startsWith('/api/')) return send(res, 404, { error: 'Not found.', code: 'not_found' });

      if (method === 'GET' && path === '/api/version') {
        const v = await redis.command(['GET', VERSION_KEY]);
        return send(res, 200, { version: v === null ? 0 : Number(v) });
      }
      if (method !== 'GET' && String(req.headers['x-requested-with'] || '') !== 'occuaid') {
        return send(res, 403, { error: 'Missing X-Requested-With header.', code: 'bad_request' });
      }

      let body;
      if (method !== 'GET') body = await readBody(req);

      const rawToken = readCookie(req, COOKIE);
      const token = rawToken && TOKEN_RE.test(rawToken) ? rawToken : null;
      const target = path + url.search;

      for (let n = 1; n <= MAX_ATTEMPTS; n++) {
        const r = await attempt(req, res, method, target, body, token);
        if (r === 'seed') {
          await seedIfEmpty();
          continue;
        }
        if (r === 'conflict') {
          await sleep(Math.floor(Math.random() * 15 * n) + 2);
          continue;
        }
        return send(res, r.status, r.data, r.headers);
      }
      return send(res, 503, { error: 'The system is busy. Please try again in a moment.', code: 'busy' }, { 'Retry-After': '1' });
    } catch (e) {
      if (e instanceof BodyError) return send(res, e.status, { error: e.message, code: 'bad_request' });
      if (e instanceof AppError) {
        console.error('shared handler error:', e.code, e.stack);
        return send(res, e.status, { error: e.message, code: e.code });
      }
      if (e instanceof RedisError) {
        console.error('shared storage error:', e.stack);
        return send(res, 503, { error: 'shared_storage_unavailable', code: 'redis_error' });
      }
      console.error('shared handler error:', e && e.stack || e);
      return send(res, 500, { error: 'Server error.', code: 'internal_error' });
    }
  }
  return handler;
}

module.exports = { createHandler, resolveRoute, redisConfig, CAS_SCRIPT, LOAD_SCRIPT, STATE_KEY, VERSION_KEY, SESS_PREFIX, COOKIE };
