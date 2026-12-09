// Measures horizontal overflow in the page (RTL start-side overflow detection).
import { spawn, execSync } from 'child_process';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9444;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=' + process.env.TEMP + '\\edge-measure',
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
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};

try {
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: 'file:///C:/Users/lemon/expense-tracker/index.html' });
  await sleep(2500);
  const report = await evaluate(`(() => {
    const vw = window.innerWidth;
    const out = { vw, docScrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth, offenders: [] };
    document.querySelectorAll('*').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > vw + 1 || r.left < -1)) {
        out.offenders.push({
          tag: el.tagName, cls: String(el.className).slice(0, 45),
          left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width)
        });
      }
    });
    out.offenders = out.offenders.slice(0, 25);
    return JSON.stringify(out, null, 1);
  })()`);
  console.log(report);
} finally {
  try { ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { execSync('taskkill /PID ' + edge.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) {}
}
