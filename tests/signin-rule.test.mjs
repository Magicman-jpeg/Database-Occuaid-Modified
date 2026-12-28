// Sign-in rule message builders from docs/app.js (UI layer only). The block between the signin-rule markers is pure, so it runs without a browser.
import { readFileSync } from 'node:fs';
import { check, finish } from './helpers.mjs';

const src = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
const block = src.split('// signin-rule:start')[1].split('\n').slice(1).join('\n').split('// signin-rule:end')[0];
const api = new Function(`${block}\nreturn { SIGNIN_MAX_FAILURES, SIGNIN_LOCK_SECONDS, SIGNIN_RULE_HINT, signInRuleMessage, signInLockMessage };`)();

// The constants must match the real rule in the store and the PHP backend.
const store = readFileSync(new URL('../docs/store.js', import.meta.url), 'utf8');
const php = readFileSync(new URL('../php/auth.php', import.meta.url), 'utf8');
const num = (text, name) => Number((text.match(new RegExp(`${name}\\s*=\\s*(\\d+)`)) || [])[1]);
check('max failures matches store.js', api.SIGNIN_MAX_FAILURES === num(store, 'LOGIN_MAX_FAILURES'));
check('max failures matches php/auth.php', api.SIGNIN_MAX_FAILURES === num(php, 'LOGIN_MAX_FAILURES'));
check('lock seconds matches store.js', api.SIGNIN_LOCK_SECONDS === num(store, 'LOGIN_LOCK_SECONDS'));
check('lock seconds matches php/auth.php', api.SIGNIN_LOCK_SECONDS === num(php, 'LOGIN_LOCK_SECONDS'));

check('first miss: 4 tries left', /At most 4 tries left before a 30 second pause/.test(api.signInRuleMessage(1)));
check('fourth miss: 1 try left (singular)', /At most 1 try left before a 30 second pause/.test(api.signInRuleMessage(4)));
check('unknown count states the rule', /5 wrong tries within 15 minutes start a 30 second pause/.test(api.signInRuleMessage(0)));
check('count past the limit falls back to the rule', /5 wrong tries within 15 minutes/.test(api.signInRuleMessage(9)));
check('message does not blame', !/\b(you|your)\b.*(wrong|fail|mistake)|invalid/i.test(api.signInRuleMessage(2)));
check('lock message keeps the server wording the E2E reads', /Try again in 7 seconds\./.test(api.signInLockMessage(7)) && /in 1 second\./.test(api.signInLockMessage(1)));
check('lock message names the 30 second pause', /30 seconds/.test(api.signInLockMessage(12)));
check('hint lists the password rule', /10 to 100 characters/.test(api.SIGNIN_RULE_HINT) && /upper case.*lower case.*digit.*symbol/.test(api.SIGNIN_RULE_HINT));
check('no em dashes', !/\u2014/.test(api.SIGNIN_RULE_HINT + api.signInRuleMessage(1) + api.signInLockMessage(3)));
check('no users wording', !/\busers?\b/i.test(api.SIGNIN_RULE_HINT + api.signInRuleMessage(1) + api.signInLockMessage(3)));
finish();
