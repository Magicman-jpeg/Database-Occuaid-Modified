// Staff registration, approval and audit-trail rules against the PHP API (SQLite). The same rules run against
// the in-browser store and the shared handler: see tests/staff-rules.mjs.
import { check, finish, login, client, show, BASE } from './helpers.mjs';
import { staffRules } from './staff-rules.mjs';

await staffRules({ check, show, anon: client, login, demo: true, label: 'PHP' });

// Quick Tap is for the demo environment only: a server without OCCUAID_ENV=demo refuses it.
if (process.env.BASE_NOENV) {
  const saved = BASE;
  const c = client();
  const res = await fetch(process.env.BASE_NOENV + '/api/auth/badge', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json' }, body: JSON.stringify({ uid: '04A3F21B01' }) });
  check('PHP: Quick Tap is refused outside a demo environment (403)', res.status === 403 && saved === BASE && !!c, String(res.status));
}
finish();
