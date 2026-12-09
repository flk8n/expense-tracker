// End-to-end test: drives the real page in headless Edge over CDP.
import { spawn, execSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ROOT = process.cwd();
const PORT = 8765;
const CDP_PORT = 9333;
const PROFILE = path.join(ROOT, '.edge-test-profile');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failures = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log((ok ? '  ok  ' : ' FAIL ') + label + ' -> ' + JSON.stringify(got) +
    (ok ? '' : ' (want ' + JSON.stringify(want) + ')'));
}

/* ---------- tiny static server ---------- */
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = path.join(ROOT, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(file);
    const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise(r => server.listen(PORT, 'localhost', r));

/* ---------- launch browser ---------- */
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=' + PROFILE,
  'about:blank'
], { stdio: 'ignore' });

let targets = null;
for (let i = 0; i < 50 && !targets; i++) {
  try { targets = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json(); }
  catch (e) { await sleep(250); }
}
if (!targets) { console.error('FAIL: devtools never came up'); process.exit(1); }
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
const pageErrors = [];
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    pageErrors.push((d.exception && d.exception.description) || d.text);
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    pageErrors.push(msg.params.args.map(a => a.value || a.description).join(' '));
  }
};
function send(method, params = {}) {
  return new Promise((res, rej) => {
    const i = ++msgId;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error('eval error: ' + ((d.exception && d.exception.description) || d.text) + '\n  in: ' + expr);
  }
  return r.result.value;
}
const txCount = () => ev(`JSON.parse(localStorage.getItem('daftar-hazine-v1')||'{"txs":[]}').txs.length`);

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://localhost:' + PORT + '/index.html' });

  /* wait for the app to boot (poll instead of a fixed sleep) */
  let booted = false;
  for (let i = 0; i < 80 && !booted; i++) {
    try { booted = (await ev(`document.querySelectorAll('#catChips .chip').length`)) > 0; }
    catch (e) {}
    if (!booted) await sleep(250);
  }

  /* start from a clean slate even if a stale profile was reused */
  await ev(`localStorage.clear()`);
  await send('Page.reload');
  booted = false;
  for (let i = 0; i < 80 && !booted; i++) {
    try { booted = (await ev(`document.querySelectorAll('#catChips .chip').length`)) > 0; }
    catch (e) {}
    if (!booted) await sleep(250);
  }
  check('page booted', booted, true);

  /* 1. initial render */
  check('month label is Persian', (await ev(`document.getElementById('monthLabel').textContent`)).includes('۱۴۰۵'), true);
  check('empty state visible', await ev(`document.getElementById('list').textContent.includes('هنوز چیزی ثبت نکردی')`), true);
  check('category chips rendered', await ev(`document.querySelectorAll('#catChips .chip').length`), 17);
  check('three group titles', await ev(`document.querySelectorAll('#catChips .cat-group-title').length`), 3);
  check('group titles text', await ev(`[...document.querySelectorAll('#catChips .cat-group-title')].map(e => e.textContent).join('|')`), 'هزینه‌ها|درآمد|پس‌انداز');
  await ev(`document.querySelector('#catChips .chip[data-cat="vpn"]').click()`);
  await sleep(100);
  check('income chip switches mode', await ev(`document.getElementById('submitBtn').textContent`), 'افزودن درآمد');
  await ev(`document.querySelector('#catChips .chip[data-cat="food"]').click()`);
  await sleep(100);
  check('expense chip switches mode', await ev(`document.getElementById('submitBtn').textContent`), 'افزودن هزینه');
  await ev(`document.querySelector('#catChips .chip[data-cat="food"]').click()`);
  await sleep(100);
  check('clicking again deselects', await ev(`!document.querySelector('#catChips .chip[data-cat="food"]').classList.contains('on')`), true);

  /* 2. seed sample data */
  await ev(`document.getElementById('seedBtn').click()`);
  await sleep(250);
  check('seed added 7 txs', await txCount(), 7);
  check('summary income = 34.5M', await ev(`document.getElementById('sumIn').textContent`), '۳۴٫۵ میلیون');
  check('summary expense = 9.2M', await ev(`document.getElementById('sumOut').textContent`), '۹٫۲ میلیون');
  check('chart bars rendered', (await ev(`document.querySelectorAll('#chart .bar-row').length`)) >= 5, true);
  check('list rows rendered', await ev(`document.querySelectorAll('#list .row').length`), 7);
  check('day groups exist', (await ev(`document.querySelectorAll('#list .day-group').length`)) > 3, true);

  /* 3. add a transaction */
  await ev(`(() => {
    document.getElementById('amount').value = '125000';
    document.querySelector('#catChips .chip[data-cat="food"]').click();
    document.getElementById('note').value = 'تستی';
    document.getElementById('txForm').requestSubmit();
    return true;
  })()`);
  await sleep(250);
  check('add works', await txCount(), 8);
  check('new tx visible in list', await ev(`document.getElementById('list').textContent.includes('تستی')`), true);

  /* 4. validation: empty amount is rejected */
  await ev(`document.getElementById('txForm').requestSubmit()`);
  await sleep(150);
  check('empty amount rejected', await txCount(), 8);

  /* 5. validation: no category is rejected */
  await ev(`(() => { document.getElementById('amount').value = '500'; return true; })()`);
  await ev(`document.getElementById('txForm').requestSubmit()`);
  await sleep(150);
  check('missing category rejected', await txCount(), 8);

  /* 6. edit flow */
  await ev(`(() => {
    const row = [...document.querySelectorAll('#list .row')].find(r => r.textContent.includes('تستی'));
    row.querySelector('[data-act="edit"]').click();
    return true;
  })()`);
  await sleep(200);
  check('edit prefills amount', await ev(`document.getElementById('amount').value`), '۱۲۵٬۰۰۰');
  check('edit shows cancel button', await ev(`!document.getElementById('cancelEdit').hidden`), true);
  await ev(`(() => {
    document.getElementById('amount').value = '999000';
    document.getElementById('txForm').requestSubmit();
    return true;
  })()`);
  await sleep(250);
  check('edit keeps count', await txCount(), 8);
  check('edit applied', await ev(`JSON.parse(localStorage.getItem('daftar-hazine-v1')).txs.some(t => t.note === 'تستی' && t.amount === 999000)`), true);

  /* 7. delete + undo */
  await ev(`(() => {
    const row = [...document.querySelectorAll('#list .row')].find(r => r.textContent.includes('تستی'));
    row.querySelector('[data-act="del"]').click();
    return true;
  })()`);
  await sleep(250);
  check('delete works', await txCount(), 7);
  check('undo toast shown', await ev(`document.getElementById('toast').classList.contains('show')`), true);
  await ev(`document.querySelector('#toast button').click()`);
  await sleep(250);
  check('undo restores tx', await txCount(), 8);

  /* 8. month navigation */
  const labelNow = await ev(`document.getElementById('monthLabel').textContent`);
  await ev(`document.getElementById('prevM').click()`);
  await sleep(200);
  const labelPrev = await ev(`document.getElementById('monthLabel').textContent`);
  check('prev month changes label', labelPrev !== labelNow, true);
  check('today button appears', await ev(`!document.getElementById('todayBtn').hidden`), true);
  check('prev month has no txs', await ev(`document.querySelectorAll('#list .row').length`), 0);
  await ev(`document.getElementById('nextM').click()`);
  await sleep(200);
  check('next returns to month', await ev(`document.getElementById('monthLabel').textContent`), labelNow);
  await ev(`document.getElementById('todayBtn').click()`);
  await sleep(200);
  check('today button hides', await ev(`document.getElementById('todayBtn').hidden`), true);

  /* 9. search */
  await ev(`(() => {
    const s = document.getElementById('search');
    s.value = 'بنزین';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(450);
  check('search filters list', await ev(`document.querySelectorAll('#list .row').length`), 1);
  await ev(`(() => {
    const s = document.getElementById('search');
    s.value = '';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(450);
  check('clearing search restores list', await ev(`document.querySelectorAll('#list .row').length`), 8);

  /* 10. type filter */
  await ev(`document.querySelector('.fchip[data-f="income"]').click()`);
  await sleep(200);
  check('income filter works', await ev(`document.querySelectorAll('#list .row').length`), 2);
  await ev(`document.querySelector('.fchip[data-f="all"]').click()`);
  await sleep(200);

  /* 10b. پس‌انداز بخش جداگانه */
  const inBefore = await ev(`document.getElementById('sumIn').textContent`);
  const outBefore = await ev(`document.getElementById('sumOut').textContent`);
  await ev(`document.querySelector('#catChips .chip[data-cat="savings"]').click()`);
  await sleep(120);
  check('savings chip switches mode', await ev(`document.getElementById('submitBtn').textContent`), 'افزودن پس‌انداز');
  await ev(`(() => {
    document.getElementById('amount').value = '500000';
    document.getElementById('note').value = 'پس‌انداز ماه';
    document.getElementById('txForm').requestSubmit();
    return true;
  })()`);
  await sleep(300);
  check('savings tx added', await txCount(), 9);
  check('savings card shows amount', await ev(`document.getElementById('sumSav').title`),
        await ev(`fmt(500000) + ' ' + JSON.parse(localStorage.getItem('daftar-hazine-v1')).currency`));
  check('savings not counted as income', await ev(`document.getElementById('sumIn').textContent`), inBefore);
  check('savings not counted as expense', await ev(`document.getElementById('sumOut').textContent`), outBefore);
  check('savings row has no sign', await ev(`[...document.querySelectorAll('#list .row')].some(r => r.textContent.includes('پس‌انداز ماه') && !r.querySelector('.r-amt').textContent.startsWith('−'))`), true);
  await ev(`document.querySelector('.fchip[data-f="saving"]').click()`);
  await sleep(200);
  check('savings filter works', await ev(`document.querySelectorAll('#list .row').length`), 1);
  await ev(`document.querySelector('.fchip[data-f="all"]').click()`);
  await sleep(150);

  /* 11. currency setting */
  await ev(`(() => {
    const s = document.getElementById('currencySel');
    s.value = 'ریال';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(150);
  check('currency applies', await ev(`document.getElementById('sumIn').title.includes('ریال')`), true);
  await ev(`(() => {
    const s = document.getElementById('currencySel');
    s.value = 'تومان';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);

  /* 12. persistence across reload */
  await send('Page.reload');
  let reloaded = false;
  for (let i = 0; i < 80 && !reloaded; i++) {
    try { reloaded = (await ev(`document.querySelectorAll('#list .row').length`)) > 0; }
    catch (e) {}
    if (!reloaded) await sleep(250);
  }
  check('page reloaded', reloaded, true);
  check('data survives reload', await txCount(), 9);
  check('list renders after reload', await ev(`document.querySelectorAll('#list .row').length`), 9);
  check('summary after reload', await ev(`document.getElementById('sumIn').textContent`), '۳۴٫۵ میلیون');

  /* 12b. deep link ?add=1 (used by the iOS shortcut) */
  await send('Page.navigate', { url: 'http://localhost:' + PORT + '/index.html?add=1' });
  let booted2 = false;
  for (let i = 0; i < 80 && !booted2; i++) {
    try { booted2 = (await ev(`document.querySelectorAll('#catChips .chip').length`)) > 0; }
    catch (e) {}
    if (!booted2) await sleep(250);
  }
  await sleep(900);
  check('deep link boots', booted2, true);
  check('deep link flashes amount box', await ev(`document.querySelector('.amount-box').classList.contains('flash')`), true);
  check('deep link keeps data', await txCount(), 9);

  /* 13. PIN lock */
  const enterPin = async pin => {
    for (const d of pin) {
      await ev(`document.querySelector('#keypad button[data-k="${d}"]').click()`);
      await sleep(70);
    }
    await sleep(400);
  };
  await ev(`document.getElementById('settingsBtn').click()`);
  await sleep(150);
  await ev(`document.getElementById('lockBtn').click()`);
  await sleep(250);
  check('setup mode shown', await ev(`document.getElementById('lockScreen').hidden ? '' : document.getElementById('lockScreen').dataset.mode`), 'setup1');
  await enterPin('1234');
  check('confirm step', await ev(`document.getElementById('lockScreen').dataset.mode`), 'setup2');
  await enterPin('1234');
  check('recovery code shown', await ev(`!document.getElementById('recoveryBox').hidden`), true);
  const recCode = await ev(`document.getElementById('recCode').textContent`);
  check('recovery code format', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(recCode), true);
  check('pin hash saved (not plain)', await ev(`(JSON.parse(localStorage.getItem('daftar-hazine-v1')).pinHash || '') !== '1234'`), true);
  await ev(`document.getElementById('recDoneBtn').click()`);
  await sleep(200);
  check('setup finished', await ev(`document.getElementById('lockScreen').hidden`), true);

  await send('Page.reload');
  let booted3 = false;
  for (let i = 0; i < 80 && !booted3; i++) {
    try { booted3 = (await ev(`document.querySelectorAll('#catChips .chip').length`)) > 0; }
    catch (e) {}
    if (!booted3) await sleep(250);
  }
  check('locked after reload', await ev(`!document.getElementById('lockScreen').hidden`), true);
  await enterPin('0000');
  check('wrong pin stays locked', await ev(`!document.getElementById('lockScreen').hidden`), true);
  check('wrong pin message', await ev(`document.getElementById('lockMsg').textContent.indexOf('نادرست') > -1`), true);
  await enterPin('1234');
  check('correct pin unlocks', await ev(`document.getElementById('lockScreen').hidden`), true);

  await ev(`document.getElementById('settingsBtn').click()`);
  await sleep(450); /* let the settings sheet finish its slide-up animation */
  await ev(`document.getElementById('lockBtn').click()`);
  await sleep(250);
  await enterPin('1234');
  let disabled = false;
  for (let i = 0; i < 40 && !disabled; i++) {
    try { disabled = await ev(`!JSON.parse(localStorage.getItem('daftar-hazine-v1')).pinHash`); } catch (e) {}
    if (!disabled) await sleep(150);
  }
  check('lock disabled again', disabled, true);

  /* 14. Face ID (WebAuthn with a virtual authenticator) */
  const realClick = async sel => {
    const p = JSON.parse(await ev(`(() => { const el = document.querySelector('${sel}'); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return JSON.stringify({x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2)}); })()`));
    const hit = await ev(`(() => { const el = document.querySelector('${sel}'); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2); return (t === el || el.contains(t)) ? 'HIT' : ('BLOCKED:' + (t ? (t.id || t.tagName + '.' + String(t.className).slice(0,40)) : 'none')); })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    if (hit !== 'HIT') console.log('  realClick ' + sel + ' -> ' + hit);
  };
  await send('WebAuthn.enable');
  await send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal',
    hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true
  } });

  await ev(`document.getElementById('settingsBtn').click()`);
  await sleep(450); /* wait for the sheet animation before hitting the button */
  await realClick('#bioBtn');
  let faceSetup = false;
  for (let i = 0; i < 40 && !faceSetup; i++) {
    try { faceSetup = await ev(`!!JSON.parse(localStorage.getItem('daftar-hazine-v1')).bioId`); } catch (e) {}
    if (!faceSetup) await sleep(150);
  }
  check('face id credential saved', faceSetup, true);
  check('face id recovery shown', await ev(`!document.getElementById('lockScreen').hidden && !document.getElementById('recoveryBox').hidden`), true);
  await ev(`document.getElementById('recDoneBtn').click()`);
  await sleep(250);
  check('face id setup finished', await ev(`document.getElementById('lockScreen').hidden`), true);

  /* locked screen offers Face ID */
  await send('Page.navigate', { url: 'http://localhost:' + PORT + '/index.html' });
  let booted4 = false;
  for (let i = 0; i < 80 && !booted4; i++) {
    try { booted4 = (await ev(`document.querySelectorAll('#catChips .chip').length`)) > 0; }
    catch (e) {}
    if (!booted4) await sleep(250);
  }
  check('locked when only face id set', await ev(`!document.getElementById('lockScreen').hidden`), true);
  let faceBtn = false;
  for (let i = 0; i < 40 && !faceBtn; i++) {
    try { faceBtn = await ev(`!document.getElementById('bioUnlockBtn').hidden`); } catch (e) {}
    if (!faceBtn) await sleep(150);
  }
  check('face id button visible', faceBtn, true);
  await realClick('#bioUnlockBtn');
  let faceUnlocked = false;
  for (let i = 0; i < 50 && !faceUnlocked; i++) {
    try { faceUnlocked = await ev(`document.getElementById('lockScreen').hidden`); } catch (e) {}
    if (!faceUnlocked) await sleep(150);
  }
  check('face id unlocks', faceUnlocked, true);

  /* deep link + face id: unlock, then straight into the form */
  await send('Page.navigate', { url: 'http://localhost:' + PORT + '/index.html?add=1' });
  let booted5 = false;
  for (let i = 0; i < 80 && !booted5; i++) {
    try { booted5 = (await ev(`document.querySelectorAll('#catChips .chip').length`)) > 0; }
    catch (e) {}
    if (!booted5) await sleep(250);
  }
  check('deep link locked first', await ev(`!document.getElementById('lockScreen').hidden`), true);
  await realClick('#bioUnlockBtn');
  let faceUnlocked2 = false;
  for (let i = 0; i < 50 && !faceUnlocked2; i++) {
    try { faceUnlocked2 = await ev(`document.getElementById('lockScreen').hidden`); } catch (e) {}
    if (!faceUnlocked2) await sleep(150);
  }
  check('deep link face unlock', faceUnlocked2, true);
  await sleep(900);
  check('deep link flashes after face unlock', await ev(`document.querySelector('.amount-box').classList.contains('flash')`), true);

  await ev(`document.getElementById('settingsBtn').click()`);
  await sleep(450);
  await realClick('#bioBtn');
  let faceOff = false;
  for (let i = 0; i < 30 && !faceOff; i++) {
    try { faceOff = await ev(`!JSON.parse(localStorage.getItem('daftar-hazine-v1')).bioId`); } catch (e) {}
    if (!faceOff) await sleep(150);
  }
  check('face id disabled again', faceOff, true);

  /* 15. no JS errors during the whole run */
  check('no page errors', pageErrors, []);

  console.log(failures ? '\n' + failures + ' E2E TEST(S) FAILED' : '\nall e2e tests passed');
} catch (e) {
  console.error('FAIL (exception): ' + e.message);
  failures++;
} finally {
  try { ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { execSync('taskkill /PID ' + edge.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) {}
  try { server.close(); } catch (e) {}
  await sleep(300);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
}
process.exit(failures ? 1 : 0);
