// A tiny fake of the Upstash Redis REST API: GET, SET (NX), SETEX, DEL, INCR, PING and the one EVAL
// scripts used by server/shared-handler.js, plus /pipeline. A single command (and a script) is atomic;
// the items of a /pipeline are not, and other work can run between them.
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { createRequire } from 'node:module';
const { CAS_SCRIPT, LOAD_SCRIPT } = createRequire(import.meta.url)('../server/shared-handler.js');

export async function startFakeUpstash({ token = 'test-token', latencyMs = 0, jitterMs = 0 } = {}) {
  const data = new Map();
  const expiry = new Map();
  const fake = { pipelineGapMs: 2, betweenPipelineItems: null, failCommands: null, casGate: null, token, latencyMs, jitterMs, data, commands: [], requests: 0, casConflicts: 0 };

  const live = (k) => {
    if (expiry.has(k) && expiry.get(k) <= Date.now()) { data.delete(k); expiry.delete(k); }
    return data.has(k);
  };
  const run = (cmd) => {
    fake.commands.push(cmd);
    const name = String(cmd[0]).toUpperCase();
    if (fake.failCommands && fake.failCommands.has(name)) throw new Error('injected failure');
    switch (name) {
      case 'PING': return 'PONG';
      case 'GET': return live(cmd[1]) ? data.get(cmd[1]) : null;
      case 'SET': {
        if (cmd.slice(3).some((x) => String(x).toUpperCase() === 'NX') && live(cmd[1])) return null;
        data.set(cmd[1], String(cmd[2])); expiry.delete(cmd[1]);
        return 'OK';
      }
      case 'SETEX': data.set(cmd[1], String(cmd[3])); expiry.set(cmd[1], Date.now() + Number(cmd[2]) * 1000); return 'OK';
      case 'DEL': { let n = 0; for (const k of cmd.slice(1)) { if (live(k)) { data.delete(k); expiry.delete(k); n++; } } return n; }
      case 'INCR': { const v = (live(cmd[1]) ? Number(data.get(cmd[1])) : 0) + 1; data.set(cmd[1], String(v)); return v; }
      case 'EVAL': {
        if (cmd[1] === LOAD_SCRIPT) {
          // Like real Redis: GET inside Lua gives false for a missing key, a Lua table is returned as an
          // array with false as null, and an array is cut at its first real nil (truncateLoad mimics that).
          if (fake.truncateLoad) return [];
          return cmd.slice(3, 3 + Number(cmd[2])).map((k) => (live(k) ? data.get(k) : false)).map((v) => (v === false ? null : v));
        }
        if (cmd[1] !== CAS_SCRIPT) throw new Error('unsupported script');
        const [, , , k1, k2, a1, a2] = cmd;
        const cur = live(k2) ? data.get(k2) : '0';
        if (cur !== a2) { fake.casConflicts++; return 0; }
        data.set(k1, a1);
        data.set(k2, String(Number(cur) + 1));
        return 1;
      }
      default: throw new Error('unsupported command ' + name);
    }
  };
  fake.run = run;
  fake.armCasGate = (size = 2, timeoutMs = 1500) => {
    const g = { size, timeoutMs, arrived: 0 };
    g.opened = new Promise((r) => { g.release = r; });
    fake.casGate = g;
  };
  const exec = (cmd) => {
    try { return { result: run(cmd) }; } catch (e) { return { error: e.message }; }
  };

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      fake.requests++;
      const wait = fake.latencyMs + Math.random() * fake.jitterMs;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      res.setHeader('Content-Type', 'application/json');
      if (req.headers.authorization !== `Bearer ${fake.token}`) {
        res.statusCode = 401;
        return res.end(JSON.stringify({ error: 'Unauthorized' }));
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: 'bad json' }));
      }
      if (req.url === '/pipeline') {
        // Like real Upstash, a pipeline is NOT atomic: other requests (and fake.betweenPipelineItems)
        // can run between its commands. Each item yields to the event loop first.
        const out = [];
        for (let i = 0; i < body.length; i++) {
          if (i > 0) {
            await new Promise((r) => setTimeout(r, Math.random() * fake.pipelineGapMs));
            if (fake.betweenPipelineItems) await fake.betweenPipelineItems(body[i - 1], i, run);
          }
          out.push(exec(body[i]));
        }
        return res.end(JSON.stringify(out));
      }
      if (fake.casGate && Array.isArray(body) && String(body[0]).toUpperCase() === 'EVAL' && body[1] === CAS_SCRIPT) {
        // Test hook: hold the first `size` CAS calls until all have arrived (or timeoutMs passes), so they
        // were all computed from the same loaded version and exactly one can win, the rest conflict.
        const g = fake.casGate;
        if (g.arrived < g.size) {
          g.arrived++;
          if (g.arrived >= g.size) g.release(); else await Promise.race([g.opened, new Promise((r) => setTimeout(r, g.timeoutMs))]);
        }
      }
      const out = exec(body);
      res.statusCode = out.error ? 400 : 200;
      res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return fake;
}

const bulk = (v) => { const b = Buffer.from(String(v), 'utf8'); return Buffer.concat([Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n')]); };
function encodeReply(v, status) {
  if (v === null || v === undefined) return Buffer.from('$-1\r\n');
  if (typeof v === 'number') return Buffer.from(`:${v}\r\n`);
  if (Array.isArray(v)) return Buffer.concat([Buffer.from(`*${v.length}\r\n`), ...v.map((x) => encodeReply(x, false))]);
  return status ? Buffer.from(`+${v}\r\n`) : bulk(v);
}

/** A fake Redis speaking RESP over plain TCP, backed by the same command engine as startFakeUpstash.
 *  Pass the object returned by startFakeUpstash as `backing`. Requires AUTH with `password` when set. */
export async function startFakeResp(backing, { username = 'default', password = null } = {}) {
  const resp = { connections: 0, authFailures: 0, username, password };
  const server = createTcpServer((sock) => {
    resp.connections++;
    let buf = Buffer.alloc(0);
    let authed = password === null;
    const readCommand = () => {
      // one array of bulk strings, or null if incomplete
      let pos = 0;
      const line = () => { const i = buf.indexOf('\r\n', pos); if (i < 0) return null; const t = buf.toString('utf8', pos, i); pos = i + 2; return t; };
      const head = line();
      if (head === null || head[0] !== '*') return null;
      const n = Number(head.slice(1));
      const args = [];
      for (let i = 0; i < n; i++) {
        const h = line();
        if (h === null || h[0] !== '$') return null;
        const len = Number(h.slice(1));
        if (buf.length < pos + len + 2) return null;
        args.push(buf.toString('utf8', pos, pos + len));
        pos += len + 2;
      }
      buf = buf.subarray(pos);
      return args;
    };
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (let cmd = readCommand(); cmd; cmd = readCommand()) {
        const name = cmd[0].toUpperCase();
        if (name === 'AUTH') {
          const [u, p] = cmd.length === 3 ? [cmd[1], cmd[2]] : ['default', cmd[1]];
          if (password !== null && u === username && p === password) { authed = true; sock.write('+OK\r\n'); } else { resp.authFailures++; sock.write('-WRONGPASS invalid\r\n'); }
          continue;
        }
        if (!authed) { sock.write('-NOAUTH Authentication required.\r\n'); continue; }
        if (name === 'SELECT') { sock.write('+OK\r\n'); continue; }
        try {
          const out = backing.run(cmd);
          sock.write(encodeReply(out, ['SET', 'SETEX', 'PING'].includes(name)));
        } catch (e) { sock.write(`-ERR ${e.message}\r\n`); }
      }
    });
    sock.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  resp.port = server.address().port;
  resp.close = () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
  return resp;
}
