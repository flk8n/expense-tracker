// Takes an accurate phone-sized screenshot via CDP.
import { spawn, execSync } from 'child_process';
import fs from 'fs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9445;
const PROFILE = process.env.TEMP + '\\edge-shot2';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=' + process.env.TEMP + '\\edge-shot2',
  'about:blank'
], { stdio: 'ignore' });

let targets = null;
for (let i = 0; i < 50 && !targets; i++) {
  try { targets = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json(); }
  catch (e) { await sleep(250); }
}
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pending.set(i, { res, rej });
  ws.send(JSON.stringify({ id: i, method, params }));
});

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'file:///C:/Users/lemon/expense-tracker/index.html' });
  await sleep(2500);

  // seed demo data so the report/chart/list are visible
  await send('Runtime.evaluate', { expression: `document.getElementById('seedBtn').click()` });
  await sleep(800);

  const h = await send('Runtime.evaluate', {
    expression: `Math.min(document.documentElement.scrollHeight, 2400)`,
    returnByValue: true
  });
  const height = Math.round(h.result.value);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height, deviceScaleFactor: 2, mobile: true });
  await sleep(600);

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync('preview.png', Buffer.from(shot.data, 'base64'));
  console.log('preview.png written (' + height + 'px tall)');

  /* --- enable the PIN lock and capture the lock screen --- */
  const tap = async expr => { await send('Runtime.evaluate', { expression: expr }); await sleep(90); };
  await tap(`document.getElementById('settingsBtn').click()`);
  await sleep(250);
  await tap(`document.getElementById('lockBtn').click()`);
  await sleep(350);
  for (const d of '1234') await tap(`document.querySelector('#keypad button[data-k="${d}"]').click()`);
  await sleep(500);
  for (const d of '1234') await tap(`document.querySelector('#keypad button[data-k="${d}"]').click()`);
  await sleep(500);
  await tap(`document.getElementById('recDoneBtn').click()`);
  await sleep(300);
  await send('Page.reload');
  await sleep(1600);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('lock.png', Buffer.from(shot2.data, 'base64'));
  console.log('lock.png written');
} finally {
  try { ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { execSync('taskkill /PID ' + edge.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) {}
  await sleep(400);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
}
