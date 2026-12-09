import fs from 'fs';

const html = fs.readFileSync('index.html', 'utf8');

/* ---- 1. extract inline script ---- */
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('FAIL: no script found'); process.exit(1); }
fs.writeFileSync('tmp-script.js', m[1]);
console.log('script extracted: ' + m[1].length + ' chars');

/* ---- 2. pull out the date-helper block and exercise it ---- */
const start = m[1].indexOf('var keyFmt');
const end = m[1].indexOf('/* ================= formatting');
if (start < 0 || end < 0) { console.error('FAIL: date block not found'); process.exit(1); }
const dateBlock = m[1].slice(start, end);

const fn = new Function('start', dateBlock + `
  var view = start;
  return {
    pParts, firstOfMonth, shiftMonth, isCurrentMonth, parseISO, toISO, todayISO,
    setView: function(d){ view = d; },
    getView: function(){ return view; }
  };`);
const D = fn(new Date('2026-12-10T00:00:00'));

let fails = 0;
function eq(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? '  ok  ' : ' FAIL ') + label + ' -> ' + JSON.stringify(got) + (ok ? '' : ' (want ' + JSON.stringify(want) + ')'));
}
function prev() { const v = D.shiftMonth(-1); D.setView(v); return v; }
function next() { const v = D.shiftMonth(1); D.setView(v); return v; }
function parts(v) { const p = D.pParts(v); return [p.y, p.m, p.d]; }

// Dec 10 2026 = 19 Azar 1405 ; Nowruz 1405 = Mar 21 2026
eq('pParts(2026-12-10)', D.pParts(new Date('2026-12-10T00:00:00')), { y: 1405, m: 9, d: 19 });
eq('pParts(2026-03-21)', D.pParts(new Date('2026-03-21T00:00:00')), { y: 1405, m: 1, d: 1 });

// RTL nav: "ماه قبل" (prevM) = shiftMonth(-1) = earlier month
D.setView(new Date('2026-12-10T00:00:00'));
eq('prev month from Azar 1405', parts(prev()), [1405, 8, 1]);
eq('next after prev returns to Azar', (next(), parts(D.getView())), [1405, 9, 1]);

// cross year boundary backwards: Farvardin 1405 -> Esfand of 1404
D.setView(D.firstOfMonth(new Date('2026-03-21T00:00:00')));
eq('prev across year', parts(prev()), [1404, 12, 1]);

// a full year of steps lands on the same month number, always day 1
D.setView(new Date('2026-12-10T00:00:00'));
for (let i = 0; i < 12; i++) next();
eq('12x next = same month next year', parts(D.getView()), [1406, 9, 1]);
D.setView(new Date('2026-12-10T00:00:00'));
for (let i = 0; i < 12; i++) prev();
eq('12x prev = same month prev year', parts(D.getView()), [1404, 9, 1]);

// 24 alternating shifts stay on day 1
D.setView(new Date('2026-12-10T00:00:00'));
let okAll = true;
for (let i = 0; i < 24; i++) {
  const v = (i % 2 === 0) ? D.shiftMonth(-1) : D.shiftMonth(1);
  D.setView(v);
  if (D.pParts(v).d !== 1) okAll = false;
}
eq('24 alternating shifts stay on day 1', okAll, true);

// leap-year edge: Feb 20 2021 is Esfand 1399
D.setView(D.parseISO('2021-02-20'));
eq('prev from Esfand 1399', parts(prev()), [1399, 11, 1]);
eq('next back to Esfand', parts(next()), [1399, 12, 1]);

console.log(fails ? '\n' + fails + ' DATE TEST(S) FAILED' : '\nall date tests passed');
process.exit(fails ? 1 : 0);
