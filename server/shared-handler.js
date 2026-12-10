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
// Only Node built-ins and global fetch are used.

const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');
const store = require('../docs/store.js');

const STATE_KEY = 'occuaid:state';
const VERSION_KEY = 'occuaid:version';
const SESS_PREFIX = 'occuaid:sess:';
const SESSION_SECONDS = 28800;
const COOKIE = 'occuaid_sid';
const MAX_ATTEMPTS = 6;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_STATE_BYTES = 900 * 1024;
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

function redisClient(url, token, fetchImpl) {
  const base = url.replace(/\/+$/, '');
  async function post(path, payload) {
    let res;
    try {
      res = await fetchImpl(base + path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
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

function redisConfig(env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

// ---------------------------------------------------------------- http helpers

function send(res, status, data, extraHeaders) {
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

function createHandler({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const cfg = redisConfig(env);
  const redis = cfg ? redisClient(cfg.url, cfg.token, fetchImpl) : null;
  const config = { env: String(env.OCCUAID_ENV || 'demo') };

  async function load(token) {
    const cmds = [['GET', STATE_KEY], ['GET', VERSION_KEY]];
    if (token) cmds.push(['GET', SESS_PREFIX + token]);
    const [state, version, sess] = await redis.pipeline(cmds);
    return { state: state === null ? null : String(state), version: version === null ? '0' : String(version), sess: sess === undefined ? null : sess };
  }

  async function compareAndSet(stateJson, version) {
    const out = await redis.command(['EVAL', CAS_SCRIPT, '2', STATE_KEY, VERSION_KEY, stateJson, String(version)]);
    return Number(out) === 1;
  }

  /** Seed an empty Redis once. Returns after the seed is stored by us or by another instance. */
  async function seedIfEmpty() {
    await withSeedLock(async () => {
      const cur = await load(null);
      if (cur.state !== null) return;
      const map = new Map();
      const ctx = { local: shim(map), session: shim(new Map()), config };
      const out = await als.run(ctx, () => store.request('GET', '/api/health'));
      const seeded = map.get(store.STATE_KEY);
      if (out.status !== 200 || !seeded) throw new Error('seed_failed');
      if (Buffer.byteLength(seeded) > MAX_STATE_BYTES) throw new Error('seed_too_large');
      await compareAndSet(seeded, cur.version); // loses harmlessly if another instance seeded first
    });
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

    const after = stateMap.get(store.STATE_KEY);
    if (after !== loaded.state) {
      if (Buffer.byteLength(after) > MAX_STATE_BYTES) {
        return { status: 507, data: { error: 'Changes could not be saved: shared storage is full.' } };
      }
      if (!(await compareAndSet(after, loaded.version))) return 'conflict';
    }

    const headers = {};
    const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '';
    const cookieBase = `HttpOnly${secure}; SameSite=Lax; Path=/`;
    const cmds = [];
    if (ops.newSession) {
      cmds.push(['SETEX', SESS_PREFIX + ops.newSession.token, String(SESSION_SECONDS), ops.newSession.value]);
      if (token) cmds.push(['DEL', SESS_PREFIX + token]);
      headers['Set-Cookie'] = `${COOKIE}=${ops.newSession.token}; ${cookieBase}; Max-Age=${SESSION_SECONDS}`;
    } else if (ops.logout) {
      if (token) cmds.push(['DEL', SESS_PREFIX + token]);
      headers['Set-Cookie'] = `${COOKIE}=; ${cookieBase}; Max-Age=0`;
    }
    if (cmds.length) await redis.pipeline(cmds);
    return { status: out.status, data: out.data, headers };
  }

  async function handler(req, res) {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const url = new URL(req.url || '/', 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
        return send(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, POST, PATCH, DELETE' });
      }
      if (method === 'GET' && path === '/api/health') {
        return send(res, 200, { ok: true, shared: !!redis, storage: redis ? 'redis' : 'none' });
      }
      if (!redis) return send(res, 503, { error: 'shared_storage_not_configured' });
      if (!path.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });

      if (method === 'GET' && path === '/api/version') {
        const v = await redis.command(['GET', VERSION_KEY]);
        return send(res, 200, { version: v === null ? 0 : Number(v) });
      }
      if (method !== 'GET' && String(req.headers['x-requested-with'] || '') !== 'occuaid') {
        return send(res, 403, { error: 'Missing X-Requested-With header.' });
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
      return send(res, 503, { error: 'The system is busy. Please try again in a moment.' }, { 'Retry-After': '1' });
    } catch (e) {
      if (e instanceof BodyError) return send(res, e.status, { error: e.message });
      if (e instanceof RedisError) {
        console.error('shared storage error:', e.message);
        return send(res, 503, { error: 'shared_storage_unavailable' });
      }
      console.error('shared handler error:', e && e.message);
      return send(res, 500, { error: 'Server error.' });
    }
  }
  return handler;
}

module.exports = { createHandler, CAS_SCRIPT, STATE_KEY, VERSION_KEY, SESS_PREFIX, COOKIE };
