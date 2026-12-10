// A tiny fake of the Upstash Redis REST API: GET, SET (NX), SETEX, DEL, INCR, PING and the one EVAL
// scripts used by server/shared-handler.js, plus /pipeline. A single command (and a script) is atomic;
// the items of a /pipeline are not, and other work can run between them.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { CAS_SCRIPT, LOAD_SCRIPT } = createRequire(import.meta.url)('../server/shared-handler.js');

export async function startFakeUpstash({ token = 'test-token', latencyMs = 0, jitterMs = 0 } = {}) {
  const data = new Map();
  const expiry = new Map();
  const fake = { pipelineGapMs: 2, betweenPipelineItems: null, failCommands: null, token, latencyMs, jitterMs, data, commands: [], requests: 0, casConflicts: 0 };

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
          return cmd.slice(3, 3 + Number(cmd[2])).map((k) => (live(k) ? data.get(k) : null));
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
