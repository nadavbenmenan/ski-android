/* ליבה של "טיול סקי": כל החישובים, בלי תלות בדפדפן.
   הדף טוען כ-window.ליבה (בדף: ל.xxx), והבדיקות ב-Node עם require.
   חלקים: עזר · זמן ואזורי זמן · לו"ז · חימום · מפה וגרף (ניתוב, תכנון, ניווט) · הקלטת גלישה וסטטיסטיקות · קבוצה ומיקום. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.ליבה = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- עזר ---------- */
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
const pad = n => String(n).padStart(2, '0');
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
let _seq = 0;
function uid(prefix) {
  return (prefix || '') + Date.now().toString(36) + (++_seq).toString(36) + Math.random().toString(36).slice(2, 6);
}
const nowIso = ms => new Date(ms ?? Date.now()).toISOString();
const byNum = f => (a, b) => f(a) - f(b);

/** לפי id: ה-updatedAt המאוחר מנצח. מחיקה (deleted) נשמרת 30 יום ואז נעלמת. (כמו בניהול שיגרה) */
function mergeById(a, b, now) {
  const m = new Map();
  for (const r of [...(a || []), ...(b || [])]) {
    if (!r || !r.id) continue;
    const c = m.get(r.id);
    if (!c || (r.updatedAt || '') > (c.updatedAt || '')
       || ((r.updatedAt || '') === (c.updatedAt || '') && JSON.stringify(r) > JSON.stringify(c))) m.set(r.id, r);
  }
  const limit = new Date((now ?? Date.now()) - 30 * DAY).toISOString();
  return [...m.values()].filter(r => !(r.deleted && (r.updatedAt || '') < limit));
}
const live = list => (list || []).filter(r => r && !r.deleted);

/** מרחק בקו אווירי במטרים */
function hav(aLat, aLon, bLat, bLon) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (bLat - aLat) * r, dLo = (bLon - aLon) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const dist = (a, b) => hav(a[0], a[1], b[0], b[1]);
function lineLen(g) { let s = 0; for (let i = 1; i < g.length; i++) s += dist(g[i - 1], g[i]); return s; }
/** הנקודה הקרובה על קו: {d מטרים, i מקטע, f חלק במקטע, along מטרים מתחילת הקו} */
function nearOnLine(g, lat, lon) {
  const ky = 111320, kx = 111320 * Math.cos(lat * Math.PI / 180);
  let best = {d: Infinity, i: 0, f: 0, along: 0}, acc = 0;
  for (let i = 0; i < g.length - 1; i++) {
    const ax = (g[i][1] - lon) * kx, ay = (g[i][0] - lat) * ky, bx = (g[i + 1][1] - lon) * kx, by = (g[i + 1][0] - lat) * ky;
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
    const f = L2 ? clamp(-(ax * vx + ay * vy) / L2, 0, 1) : 0;
    const px = ax + f * vx, py = ay + f * vy, d = Math.hypot(px, py), L = Math.sqrt(L2);
    if (d < best.d) best = {d, i, f, along: acc + f * L};
    acc += L;
  }
  return best;
}
/** כיוון במעלות (0 = צפון) */
function bearing(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180, y = Math.sin((bLon - aLon) * r) * Math.cos(bLat * r);
  const x = Math.cos(aLat * r) * Math.sin(bLat * r) - Math.sin(aLat * r) * Math.cos(bLat * r) * Math.cos((bLon - aLon) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const kmh = ms => ms * 3.6;

/** משך בטקסט: "45 שנ׳", "12 דק׳", "1:05 שע׳", "3 ימים ו-4 שע׳" */
function durText(ms) {
  const s = Math.max(0, Math.round(ms / SEC));
  if (s < 60) return s + ' שנ׳';
  const m = Math.round(s / 60);
  if (m < 60) return m + ' דק׳';
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 48) return h + ':' + pad(mm) + ' שע׳';
  const d = Math.floor(h / 24), hh = h % 24;
  return d + ' ימים' + (hh ? ' ו-' + hh + ' שע׳' : '');
}
/** שעון ספירה: "1:02:05" או "4:09" */
function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / SEC)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
  return h ? h + ':' + pad(m) + ':' + pad(ss) : m + ':' + pad(ss);
}
const kmText = m => m < 1000 ? Math.round(m) + ' מ׳' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' ק״מ';

/* ---------- זמן ואזורי זמן ----------
   שעות הלו"ז מקומיות: בישראל עד ההמראה, ובאיטליה מהנחיתה. כל פעילות שומרת tz. */
const TZ_IL = 'Asia/Jerusalem', TZ_IT = 'Europe/Rome';
const TZ_NAME = {[TZ_IL]: 'שעון ישראל', [TZ_IT]: 'שעון איטליה'};
const _fmt = {};
function fmtFor(tz) {
  if (!(tz in _fmt)) {
    try {
      _fmt[tz] = new Intl.DateTimeFormat('en-US', {timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'});
    } catch (e) { _fmt[tz] = null; }
  }
  return _fmt[tz];
}
function lastSunday(y, mon) { const d = new Date(Date.UTC(y, mon + 1, 0)); return d.getUTCDate() - d.getUTCDay(); }
/** גיבוי בלי Intl: חוקי שעון קיץ של איטליה (EU) וישראל */
function offsetByRule(ms, tz) {
  const y = new Date(ms).getUTCFullYear();
  if (tz === TZ_IT) {
    const a = Date.UTC(y, 2, lastSunday(y, 2), 1), b = Date.UTC(y, 9, lastSunday(y, 9), 1);
    return (ms >= a && ms < b ? 2 : 1) * HOUR;
  }
  // ישראל: מיום שישי שלפני יום ראשון האחרון במרץ ב-02:00, עד יום ראשון האחרון באוקטובר ב-02:00
  const a = Date.UTC(y, 2, lastSunday(y, 2) - 2, 0), b = Date.UTC(y, 9, lastSunday(y, 9), 0) - HOUR;
  return (ms >= a && ms < b ? 3 : 2) * HOUR;
}
function tzOffset(ms, tz) {
  const f = fmtFor(tz);
  if (!f) return offsetByRule(ms, tz);
  const p = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(ms / SEC) * SEC;
}
/** רגע מוחלט (ms) של תאריך ושעה מקומיים באזור זמן */
function zonedMs(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number), [h, mi] = (time || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ms = guess - tzOffset(guess, tz);
  ms = guess - tzOffset(ms, tz);
  return ms;
}
/** פירוק רגע לתאריך ושעה מקומיים */
function localParts(ms, tz) {
  const d = new Date(ms + tzOffset(ms, tz));
  const date = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  return {date, time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()), h: d.getUTCHours(), m: d.getUTCMinutes(), wd: d.getUTCDay()};
}
function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.getUTCFullYear() + '-' + pad(x.getUTCMonth() + 1) + '-' + pad(x.getUTCDate());
}
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
function dayTitle(date) {
  const [y, m, d] = date.split('-').map(Number);
  return DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + ', ' + d + '.' + m;
}
const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const fromMin = n => { n = ((n % 1440) + 1440) % 1440; return pad(Math.floor(n / 60)) + ':' + pad(n % 60); };
function validTime(t) { return /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(t || '')); }

/* ---------- הטיול ---------- */
// האתר הפעיל (resorts/resorts.js, 12.12.2026). בלי דפדפן (בדיקות): סלה רונדה
const RESORT = (typeof self !== 'undefined' && self.SKI_RESORT) || {id: 'sella', diff: 'it', pfx: 'סקי.', trip: 'Dolomites 2027'};
/** אתר בלי טיול קבוע: התאריכים מההגדרות (נשמרים ב-<pfx>טיול). עד שבוחרים: השבוע הקרוב. עד 21 יום */
function tripDates(R, saved) {
  const t0 = new Date(), iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const ok = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const start = ok(saved && saved.start) ? saved.start : iso(t0);
  let end = ok(saved && saved.end) && saved.end >= start ? saved.end : iso(new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + 6));
  const days = []; for (let d = start; d <= end && days.length < 21; ) { days.push(d); const [y, m, dd] = d.split('-').map(Number); d = iso(new Date(y, m - 1, dd + 1)); }
  return {name: R.local || R.he || 'הטיול', start, end: days[days.length - 1], tz: TZ_IT, days};
}
const TRIP = RESORT.trip ? {name: 'Dolomites 2027', start: '2027-02-02', end: '2027-02-07', tz: TZ_IT,
  days: ['2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07']}
  : tripDates(RESORT, (() => { try { return JSON.parse(localStorage.getItem(RESORT.pfx + 'טיול')); } catch (e) { return null; } })());
const DAY_TITLES = !RESORT.trip ? {} : {
  '2027-02-02': 'טיסה ונסיעה למלון', '2027-02-03': 'יום גלישה ראשון', '2027-02-04': 'יום גלישה מלא',
  '2027-02-05': 'יום גלישה מלא', '2027-02-06': 'גלישה וטיסה חזרה', '2027-02-07': 'חזרה לישראל'};

/* ---------- לו"ז ----------
   פעילות: {id, day, start 'HH:MM', end 'HH:MM' או '', tz, title, desc, note, kind, status ''|'done'|'cancelled',
            remind (דקות לפני) או null, plan (תוכנית גלישה), warm (תוכנית חימום), group (פעילות קבוצתית),
            meet {lat, lon, n} (נקודת מפגש), ord, updatedAt, deleted}
   kind: flight (המראה/נחיתה), airport, drive, hotel, wake, meal, gear, lift, ski (תחילת/המשך גלישה),
         skiEnd (סיום גלישה), break, spa, pack, check, other */
const KIND_DUR = {flight: 0, meal: 45, spa: 90, pack: 45, wake: 15, other: 30};
const KIND_ICON = {flight: '✈️', airport: '🛫', drive: '🚗', hotel: '🏨', wake: '⏰', meal: '🍽️', gear: '🎿', lift: '🚡',
  ski: '⛷️', skiEnd: '🏁', break: '🥪', spa: '♨️', pack: '🧳', check: '🌦️', warm: '🤸', meet: '📍', other: '•'};
const SKI_DAY_BASE = [
  ['06:45', '', 'קימה', 'wake'], ['07:00', '', 'ארוחת בוקר', 'meal'],
  ['07:45', '', 'הגעה לרכבל', 'drive'], ['08:00', '', 'עלייה ברכבל 83', 'lift'], ['08:30', '', 'תחילת גלישה', 'ski'],
  ['12:30', '', 'הפסקת צהריים', 'break'], ['13:00', '', 'המשך גלישה', 'ski'], ['16:30', '', 'סיום גלישה', 'skiEnd'],
  ['17:00', '', 'בריכה וספא', 'spa'], ['19:30', '', 'ארוחת ערב', 'meal']];
const SEED_SCHEDULE = !RESORT.trip ? {} : {
  '2027-02-02': [['15:55', '', 'הגעה לנתב״ג', 'airport', TZ_IL], ['18:55', '', 'המראה', 'flight', TZ_IL],
    ['22:20', '', 'נחיתה במילאנו מלפנסה', 'flight'], ['23:30', '00:00', 'איסוף הרכב ויציאה למלון', 'drive']],
  '2027-02-03': [['03:00', '04:00', 'הגעה למלון Waldrast', 'hotel'], ['06:45', '', 'קימה', 'wake'], ['07:00', '', 'ארוחת בוקר', 'meal'],
    ['07:30', '', 'השכרת ציוד והתארגנות', 'gear'], ...SKI_DAY_BASE.slice(3)],
  '2027-02-04': SKI_DAY_BASE,
  '2027-02-05': [...SKI_DAY_BASE, ['21:00', '', 'אריזת מזוודות', 'pack']],
  '2027-02-06': [['06:45', '', 'קימה וארוחת בוקר', 'meal'], ['07:30', '', 'צ׳ק-אאוט והעמסת הרכב', 'hotel'],
    ['07:45', '', 'בדיקת תנועה, מזג אוויר ורכישת סקי פס', 'check'], ['08:00', '', 'עלייה ברכבל', 'lift'],
    ['08:30', '', 'תחילת גלישה', 'ski'], ['11:30', '', 'בדיקת מצב הכבישים', 'check'], ['13:00', '', 'סיום גלישה', 'skiEnd'],
    ['13:20', '', 'החזרת ציוד והחלפת בגדים', 'gear'], ['14:00', '', 'יציאה לכיוון מילאנו', 'drive'],
    ['18:00', '19:00', 'הגעה לאזור שדה התעופה', 'drive'], ['19:00', '20:00', 'תדלוק, החזרת רכב והגעה לטרמינל', 'airport'],
    ['22:10', '', 'המראה לישראל', 'flight']],
  '2027-02-07': [['03:00', '', 'נחיתה בנתב״ג', 'flight', TZ_IL]],
};
/** הלו"ז הראשוני. מזהים קבועים (s-<יום>-<מספר>), חותמת ריקה: כל עריכה גוברת */
function seedSchedule() {
  const out = [];
  for (const [day, rows] of Object.entries(SEED_SCHEDULE)) {
    rows.forEach(([start, end, title, kind, tz], i) => out.push({
      id: 's-' + day.slice(5).replace('-', '') + '-' + pad(i + 1), day, start, end, tz: tz || TZ_IT, title, desc: '', note: '',
      kind, status: '', remind: null, plan: '', warm: '', group: true, meet: null, ord: (i + 1) * 10, updatedAt: ''}));
  }
  return out;
}

/** רשימת היום לפי הסדר (ord, ואז שעה) */
function dayActs(list, day) {
  return live(list).filter(a => a.day === day).sort((a, b) => (a.ord - b.ord) || (toMin(a.start) - toMin(b.start)));
}
/** לכל פעילות: s (התחלה) ו-e (סוף) ברגע מוחלט.
    סוף: השעה שנכתבה (אם היא לפני ההתחלה: למחרת), אחרת תחילת הפעילות הבאה באותו יום, אחרת משך לפי סוג. */
function timed(list) {
  const out = [];
  const days = [...new Set(live(list).map(a => a.day))].sort();
  for (const day of days) {
    const acts = dayActs(list, day);
    const starts = acts.map(a => zonedMs(a.day, a.start, a.tz || TZ_IT));
    acts.forEach((a, i) => {
      const s = starts[i];
      let e;
      if (a.end && validTime(a.end)) {
        e = zonedMs(a.day, a.end, a.tz || TZ_IT);
        while (e <= s) e += DAY;
      } else {
        const nx = acts.slice(i + 1).map((b, j) => starts[i + 1 + j]).find(t => t > s && acts[starts.indexOf(t)]?.status !== 'cancelled');
        e = nx ?? s + (KIND_DUR[a.kind] ?? KIND_DUR.other) * MIN;
      }
      out.push({a, s, e: Math.max(e, s), day});
    });
  }
  return out.sort((x, y) => (x.s - y.s) || (x.a.ord - y.a.ord));
}
/** בעיות בלו"ז היום: שעה שקודמת לפעילות הקודמת, שעה לא תקינה */
function dayWarnings(list, day) {
  const acts = dayActs(list, day), w = [];
  let prev = -Infinity;
  for (const a of acts) {
    if (!validTime(a.start) || (a.end && !validTime(a.end))) { w.push({id: a.id, text: 'שעה לא תקינה'}); continue; }
    const s = zonedMs(a.day, a.start, a.tz || TZ_IT);
    if (s < prev && a.status !== 'cancelled') w.push({id: a.id, text: 'מתחילה לפני הפעילות הקודמת'});
    prev = Math.max(prev, s);
  }
  return w;
}
/** היום בחופשה שמתאים לרגע: היום של הפעילות האחרונה שהתחילה (לפני הטיול: היום הראשון) */
function tripDay(list, now) {
  const T = timed(list).filter(x => x.a.status !== 'cancelled');
  if (!T.length) return TRIP.start;
  let day = T[0].day;
  for (const x of T) if (x.s <= now) day = x.day;
  // אחרי הפעילות האחרונה של יום, ועם בוקר של יום חדש (לפי שעון איטליה), מראים כבר את היום החדש
  const local = localParts(now, TZ_IT).date;
  if (local > day && TRIP.days.includes(local) && T.some(x => x.day === local)) day = local;
  return day;
}
/** המצב עכשיו: לפני / בזמן / אחרי, פעילות נוכחית והבאה, זמנים ופסי התקדמות */
function nowState(list, now) {
  const T = timed(list).filter(x => x.a.status !== 'cancelled');
  if (!T.length) return {phase: 'empty'};
  const first = T[0], last = T.reduce((m, x) => x.e > m.e ? x : m, T[0]);
  const flight = T.find(x => x.a.kind === 'flight');
  const day = tripDay(list, now);
  const D = T.filter(x => x.day === day);
  const dS = D.length ? D[0].s : 0, dE = D.length ? Math.max(...D.map(x => x.e)) : 0;
  const cur = [...T].reverse().find(x => x.s <= now && now < x.e && x.e > x.s) || null;
  const next = T.find(x => x.s > now) || null;
  const prog = (a, b) => b > a ? clamp((now - a) / (b - a), 0, 1) : (now >= b ? 1 : 0);
  return {
    phase: now < first.s ? 'before' : now >= last.e ? 'after' : 'during',
    day, cur, next,
    curLeft: cur ? cur.e - now : null,
    toNext: next ? next.s - now : null,
    toFlight: flight && now < flight.s ? flight.s - now : null,
    toTrip: now < first.s ? first.s - now : null,
    dayProgress: D.length ? prog(dS, dE) : 0,
    tripProgress: prog(first.s, last.e),
    past: D.filter(x => x.e <= now).map(x => x.a.id),
    future: D.filter(x => x.s > now).map(x => x.a.id),
  };
}
/** כמה זמן גלישה נשאר היום לפי הלו"ז (עד "סיום גלישה"), או null */
function skiTimeLeft(list, now) {
  const day = tripDay(list, now);
  const end = timed(list).find(x => x.day === day && x.a.kind === 'skiEnd' && x.a.status !== 'cancelled');
  if (!end) return null;
  return {until: end.s, left: end.s - now, act: end.a};
}

/* --- עריכה. כל פונקציה מחזירה את הרשומות שהשתנו (לשמירה ב-saveX), עם updatedAt חדש --- */
const stamp = (r, at) => Object.assign({}, r, {updatedAt: nowIso(at)});
function actUpdate(list, id, patch, at) {
  const a = live(list).find(x => x.id === id);
  return a ? [stamp(Object.assign({}, a, patch), at)] : [];
}
/** הזזת פעילות לשעה חדשה. cascade: גם כל מה שאחריה באותו יום זז באותו הפרש */
function actMove(list, id, newStart, cascade, at) {
  const acts = (() => { const a = live(list).find(x => x.id === id); return a ? dayActs(list, a.day) : []; })();
  const i = acts.findIndex(x => x.id === id);
  if (i < 0 || !validTime(newStart)) return [];
  const delta = toMin(newStart) - toMin(acts[i].start);
  const shift = a => {
    const patch = {start: fromMin(toMin(a.start) + delta)};
    if (a.end) patch.end = fromMin(toMin(a.end) + delta);
    return stamp(Object.assign({}, a, patch), at);
  };
  if (!delta) return [];
  return (cascade ? acts.slice(i) : [acts[i]]).map(shift);
}
/** סדר חדש (גרירה). keepSlots: השעות נשארות במקומן והפעילויות מתחלפות ביניהן */
function actReorder(list, day, ids, keepSlots, at) {
  const acts = dayActs(list, day);
  const slots = acts.map(a => ({start: a.start, end: a.end, tz: a.tz}));
  const by = new Map(acts.map(a => [a.id, a]));
  const order = [...ids.filter(id => by.has(id)), ...acts.map(a => a.id).filter(id => !ids.includes(id))];
  const out = [];
  order.forEach((id, i) => {
    const a = by.get(id), patch = {ord: (i + 1) * 10};
    if (keepSlots) Object.assign(patch, slots[i]);
    if (a.ord !== patch.ord || (keepSlots && (a.start !== patch.start || a.end !== patch.end || a.tz !== patch.tz)))
      out.push(stamp(Object.assign({}, a, patch), at));
  });
  return out;
}
/** פעילות חדשה. after: מזהה פעילות שאחריה תיכנס (ברירת מחדל: לפי השעה) */
function actAdd(list, day, fields, after, at) {
  const acts = dayActs(list, day);
  const f = Object.assign({title: 'פעילות', start: '12:00', end: '', kind: 'other', desc: '', note: '', status: '', remind: null,
    plan: '', warm: '', group: false, meet: null, tz: day === TRIP.days[TRIP.days.length - 1] ? TZ_IL : TZ_IT}, fields || {});
  let ord;
  const ai = after ? acts.findIndex(a => a.id === after) : -1;
  if (ai >= 0) ord = ai + 1 < acts.length ? (acts[ai].ord + acts[ai + 1].ord) / 2 : acts[ai].ord + 10;
  else {
    const j = acts.findIndex(a => toMin(a.start) > toMin(f.start));
    ord = j < 0 ? (acts.length ? acts[acts.length - 1].ord + 10 : 10) : (j ? (acts[j - 1].ord + acts[j].ord) / 2 : acts[0].ord - 10);
  }
  return [stamp(Object.assign({id: uid('a-'), day}, f, {ord}), at)];
}
function actDuplicate(list, id, at) {
  const a = live(list).find(x => x.id === id);
  if (!a) return [];
  const {id: _i, ord: _o, updatedAt: _u, ...rest} = a;
  return actAdd(list, a.day, Object.assign(rest, {status: ''}), a.id, at);
}
/** העתקת פעילויות ליום אחר (באותן שעות) */
function actCopyToDay(list, ids, day, at) {
  const src = live(list).filter(a => ids.includes(a.id)).sort((a, b) => toMin(a.start) - toMin(b.start));
  let cur = list, out = [];
  for (const a of src) {
    const {id: _i, ord: _o, updatedAt: _u, day: _d, ...rest} = a;
    const r = actAdd(cur, day, Object.assign(rest, {status: ''}), null, at)[0];
    out.push(r); cur = [...cur, r];
  }
  return out;
}
const actRemove = (list, id, at) => actUpdate(list, id, {deleted: true}, at);
const actStatus = (list, id, status, at) => actUpdate(list, id, {status: status || ''}, at);
/** תזכורות לפעילויות: [{id, at, title, body}] רק לעתיד, בלי מבוטלות או שבוצעו */
function actReminders(list, now) {
  return timed(list).filter(x => x.a.remind != null && x.a.status === '' && x.s - x.a.remind * MIN > now)
    .map(x => ({id: 'r-' + x.a.id, at: x.s - x.a.remind * MIN, actId: x.a.id,
      title: (KIND_ICON[x.a.kind] || '') + ' ' + x.a.title,
      body: x.a.remind ? 'בעוד ' + durText(x.a.remind * MIN) + ' (' + x.a.start + ')' : 'עכשיו (' + x.a.start + ')'}));
}
/** תוכנית חימום מתאימה לפעילות: לפני גלישה ראשונה מלא, אחרי צהריים קצר, אחרי סיום מתיחות */
function warmFor(list, act) {
  if (!act) return '';
  if (act.warm) return act.warm;
  if (act.kind === 'skiEnd') return 'stretch';
  if (act.kind !== 'ski') return '';
  const acts = dayActs(list, act.day), i = acts.findIndex(a => a.id === act.id);
  return acts.slice(0, i).some(a => a.kind === 'break') ? 'lunch' : 'full';
}
/** שורת סיכום היום ללו"ז, מנתוני הגלישה */
function daySummaryLine(stats) {
  if (!stats || !stats.total) return '';
  return '⛷️ ' + stats.runs + ' ירידות · ' + kmText(stats.dist.ski) + ' · ↓' + Math.round(stats.vert.down) + ' מ׳ · שיא ' + Math.round(stats.speed.max.kmh) + ' קמ״ש';
}

/* ---------- חימום ----------
   תוכנית: {id, name, ex: [{id, name, sec, desc, fig}], updatedAt}. fig = מפתח לציור התרגיל.
   ריצה: {plan, i, endsAt, left, paused, done, said} (זמנים ב-ms). */
const WARM_PLANS = [
  {id: 'short', name: 'חימום קצר לפני גלישה', ex: [
    ['הליכה במקום', 60, 'הליכה במקום עם הרמת ברכיים קלה ותנועת ידיים. מחמם את כל הגוף.', 'march'],
    ['סיבובי כתפיים וידיים', 30, 'סיבובים גדולים של הידיים קדימה ואחורה, והכתפיים רפויות.', 'arms'],
    ['הנעת מפרקי הקרסוליים', 40, 'על רגל אחת, מסובבים את הקרסול של הרגל השנייה לשני הכיוונים. מחליפים באמצע.', 'ankle'],
    ['סיבובי אגן', 30, 'ידיים על המותניים, סיבובים רחבים של האגן לשני הכיוונים.', 'hips'],
    ['סקוואטים קלים', 45, 'ירידה לחצי כריעה, הגב ישר והברכיים מעל הבהונות, ועלייה רגועה.', 'squat'],
    ['מכרעים לסירוגין', 45, 'צעד גדול קדימה וירידה עד שהברך האחורית קרובה לרצפה. מחליפים רגל.', 'lunge'],
    ['העברת משקל מצד לצד', 40, 'רגליים פשוקות, מעבירים את המשקל מרגל לרגל בכריעה קלה, כמו בפנייה.', 'shift'],
    ['הרמות ברכיים', 40, 'הרמת ברך לגובה המותן לסירוגין, בקצב מהיר.', 'knees'],
    ['ניעות בתנוחת סקי', 40, 'תנוחת גלישה: ברכיים כפופות, ידיים קדימה. קפיצות קטנות והטיות ברכיים לצדדים.', 'skipose']]},
  {id: 'full', name: 'חימום מלא לפני גלישה', ex: [
    ['הליכה במקום', 90, 'הליכה במקום עם הרמת ברכיים ותנועת ידיים.', 'march'],
    ['סיבובי כתפיים וידיים', 45, 'סיבובים גדולים של הידיים קדימה ואחורה.', 'arms'],
    ['סיבובי צוואר עדינים', 30, 'הטיית הראש לאט מצד לצד ומעלה ומטה. בלי סיבוב מלא אחורה.', 'neck'],
    ['פיתולי גו', 40, 'רגליים פשוקות, מסובבים את פלג הגוף העליון לצדדים והידיים משוחררות.', 'twist'],
    ['הנעת מפרקי הקרסוליים', 40, 'מסובבים כל קרסול לשני הכיוונים.', 'ankle'],
    ['סיבובי ברכיים', 30, 'ברכיים צמודות וכפופות, ידיים על הברכיים, סיבובים קטנים לשני הכיוונים.', 'kneecirc'],
    ['סיבובי אגן', 30, 'ידיים על המותניים, סיבובים רחבים של האגן.', 'hips'],
    ['נדנוד רגליים', 40, 'נאחזים במשהו יציב ומנדנדים רגל קדימה ואחורה, ואז לצד. מחליפים.', 'swing'],
    ['סקוואטים קלים', 60, 'ירידה לחצי כריעה עם גב ישר ועלייה רגועה.', 'squat'],
    ['מכרעים לסירוגין', 60, 'צעד גדול קדימה וירידה, מחליפים רגל.', 'lunge'],
    ['העברת משקל מצד לצד', 45, 'כריעה קלה ומעבר משקל מרגל לרגל.', 'shift'],
    ['הרמות ברכיים', 45, 'הרמת ברך לגובה המותן לסירוגין, מהר.', 'knees'],
    ['ניעות בתנוחת סקי', 45, 'תנוחת גלישה, קפיצות קטנות והטיות ברכיים לצדדים.', 'skipose']]},
  {id: 'lunch', name: 'חימום לאחר הפסקת צהריים', ex: [
    ['הליכה במקום', 45, 'מחממים את הגוף אחרי הישיבה.', 'march'],
    ['סיבובי כתפיים וידיים', 30, 'סיבובים גדולים של הידיים.', 'arms'],
    ['סקוואטים קלים', 40, 'חצי כריעה ועלייה.', 'squat'],
    ['העברת משקל מצד לצד', 30, 'כריעה קלה ומעבר משקל.', 'shift'],
    ['ניעות בתנוחת סקי', 30, 'תנוחת גלישה, קפיצות קטנות.', 'skipose']]},
  {id: 'stretch', name: 'שחרור ומתיחות לאחר יום גלישה', ex: [
    ['מתיחת ארבע ראשי', 40, 'עומדים, מחזיקים כף רגל מאחור ומקרבים לישבן. 20 שניות לכל רגל.', 'quad'],
    ['מתיחת שריר אחורי בירך', 40, 'רגל ישרה קדימה על העקב, מתכופפים מהמותן עם גב ישר. 20 שניות לכל רגל.', 'ham'],
    ['מתיחת שוקיים', 40, 'ידיים על קיר, רגל אחת אחורה והעקב בקרקע. 20 שניות לכל רגל.', 'calf'],
    ['מתיחת מכופפי ירך', 40, 'מכרע נמוך עם ברך אחורית על הרצפה, דוחפים את האגן קדימה. 20 שניות לכל צד.', 'hipflex'],
    ['מתיחת ישבן', 40, 'בשכיבה, קרסול על הברך השנייה ומושכים את הירך לחזה. 20 שניות לכל צד.', 'glute'],
    ['מתיחת גב תחתון', 40, 'בשכיבה, מחבקים את שתי הברכיים לחזה.', 'back'],
    ['מתיחת כתפיים', 30, 'יד ישרה לרוחב החזה, היד השנייה מקרבת. מחליפים.', 'shoulder'],
    ['נשימות עמוקות', 30, 'שאיפה ארוכה באף ונשיפה איטית בפה.', 'breath']]},
].map(p => ({id: p.id, name: p.name, builtin: true, updatedAt: '',
  ex: p.ex.map(([name, sec, desc, fig], i) => ({id: p.id + '-' + (i + 1), name, sec, desc, fig}))}));
const warmTotal = plan => (plan?.ex || []).reduce((s, e) => s + (+e.sec || 0), 0);
function warmStart(plan, now) {
  const ex = plan.ex || [];
  return {plan: plan.id, i: 0, endsAt: now + (ex[0]?.sec || 0) * SEC, left: null, paused: false, done: !ex.length, said: -1};
}
/** מקדם את הריצה לרגע now. אירועים: beep (מעבר), say (שם התרגיל החדש), soon (5 שניות לסוף: "התרגיל הבא"), done */
function warmTick(plan, st, now) {
  const ex = plan.ex || [], events = [];
  st = Object.assign({}, st);
  if (st.done || st.paused) return {st, events};
  while (!st.done && now >= st.endsAt) {
    st.i++;
    if (st.i >= ex.length) { st.done = true; st.i = ex.length - 1; events.push({type: 'beep'}, {type: 'done'}); break; }
    st.endsAt += ex[st.i].sec * SEC;
    events.push({type: 'beep'}, {type: 'say', text: ex[st.i].name});
  }
  if (!st.done && st.endsAt - now <= 5 * SEC && st.said !== st.i && ex[st.i + 1]) {
    st.said = st.i;
    events.push({type: 'soon', text: 'התרגיל הבא: ' + ex[st.i + 1].name});
  }
  return {st, events};
}
const warmPause = (st, now) => st.paused || st.done ? st : Object.assign({}, st, {paused: true, left: Math.max(0, st.endsAt - now)});
const warmResume = (st, now) => !st.paused ? st : Object.assign({}, st, {paused: false, endsAt: now + st.left, left: null});
/** דילוג: dir = 1 לבא, -1 לקודם (תרגיל קודם מתחיל מההתחלה) */
function warmSkip(plan, st, dir, now) {
  const ex = plan.ex || [];
  const i = st.done ? ex.length - 1 : st.i + dir;
  if (i >= ex.length) return Object.assign({}, st, {done: true, i: ex.length - 1, paused: false});
  const j = clamp(i, 0, ex.length - 1), ms = ex[j].sec * SEC;
  return Object.assign({}, st, {i: j, done: false, said: -1, endsAt: st.paused ? null : now + ms, left: st.paused ? ms : null});
}
/** מה רואים: התרגיל, הבא, שניות שנשארו בתרגיל ובסך הכול, התקדמות */
function warmView(plan, st, now) {
  const ex = plan.ex || [], cur = ex[st.i] || null;
  const left = st.done ? 0 : st.paused ? st.left : Math.max(0, st.endsAt - now);
  const rest = ex.slice(st.i + 1).reduce((s, e) => s + e.sec * SEC, 0);
  const total = warmTotal(plan) * SEC;
  return {cur, next: ex[st.i + 1] || null, idx: st.i, count: ex.length, left, totalLeft: st.done ? 0 : left + rest,
    progress: total ? clamp(1 - (left + rest) / total, 0, 1) : 1, paused: !!st.paused, done: !!st.done};
}
/** עריכת תוכנית: העתק לתוכנית אישית (מזהה חדש) או עדכון */
function warmCopy(plan, name, at) {
  const id = uid('w-');
  return stamp({id, name: name || plan.name + ' (שלי)', builtin: false,
    ex: (plan.ex || []).map((e, i) => Object.assign({}, e, {id: id + '-' + (i + 1)}))}, at);
}
function warmMoveEx(plan, from, to, at) {
  const ex = [...plan.ex], [x] = ex.splice(from, 1);
  ex.splice(clamp(to, 0, ex.length), 0, x);
  return stamp(Object.assign({}, plan, {ex}), at);
}
const warmPlans = custom => mergeById(WARM_PLANS, custom).filter(p => !p.deleted);

/* ---------- מפה וגרף ----------
   map: SKI_MAP מ"מפה.js": pistes [{id, n, r, d, g, poly, oneway, sr, e, len, a}], lifts [{id, n, r, t, g, dur, both, e, len, a}].
   הגרף: צמתים (קצוות וחיבורים) וקשתות מכוונות: מסלול מלמעלה למטה, רכבל מלמטה למעלה. */
const DIFF = {novice: 0, easy: 1, intermediate: 2, advanced: 3, expert: 3, freeride: 4, unknown: 2, connection: 1};
const DIFF_NAME = {novice: 'ירוק', easy: 'כחול', intermediate: 'אדום', advanced: 'שחור', expert: 'שחור', freeride: 'אוף-פיסט', unknown: 'לא ידוע', connection: 'חיבור'};
const DIFF_COLOR = {novice: '#2e7d32', easy: '#1565c0', intermediate: '#d32f2f', advanced: '#212121', expert: '#212121', freeride: '#ef6c00', unknown: '#757575', connection: '#9e9e9e'};
// צבעי קושי לפי מדינה (אפיון 12.12.2026): בצרפת ירוק, כחול, אדום, שחור. באיטליה אין ירוק: novice כחול
if (RESORT.diff === 'it') { DIFF_COLOR.novice = DIFF_COLOR.easy; DIFF_NAME.novice = 'כחול'; }
const LIFT_NAME = {gondola: 'גונדולה', cable_car: 'רכבל', chair_lift: 'רכסל', mixed_lift: 'רכבל משולב', platter: 'מעלית צלחת',
  't-bar': 'מעלית T', drag_lift: 'מעלית גרירה', rope_tow: 'חבל גרירה', magic_carpet: 'מסוע', funicular: 'רכבת הרים'};
const LIFT_MS = {gondola: 5, cable_car: 8, chair_lift: 3.5, mixed_lift: 5, platter: 3, 't-bar': 3, drag_lift: 3, rope_tow: 2, magic_carpet: 0.8, funicular: 6};
const SKI_KMH = {novice: 14, easy: 20, intermediate: 24, advanced: 22, expert: 22, freeride: 15, unknown: 20, connection: 12};
const GRAPH_DEF = {snap: 30, join: 70, walk: 120, wait: 180, climb: 60, townWalk: 600};   // wait: המתנה לרכבל בשניות

/** זמן נסיעה ברכבל (שניות) */
function liftSec(l) {
  const len = l.len || lineLen(l.g), def = len / (LIFT_MS[l.t] || 3);
  // משך מ-OSM שלא הגיוני (מעל 12 מ׳ לשנייה, למשל "0.1 דקות" ל-1.7 ק"מ ב-Mont Sëuc): מתעלמים ומחשבים לפי סוג הרכבל
  return l.dur && len / (l.dur * 60) <= 12 ? l.dur * 60 : def;
}
function buildGraph(map, opts) {
  const o = Object.assign({}, GRAPH_DEF, opts || {});
  const els = [...map.pistes.filter(p => !p.poly), ...map.lifts];
  const elById = new Map([...map.pistes, ...map.lifts].map(x => [x.id, x]));
  // 1. נקודות חיבור: קצה של קו (סוף/התחלת מסלול, תחנת רכבל) שקרוב לאמצע מסלול אחר.
  //    הנקודה נכנסת לקו עצמו (הטלה), ורק אם הגובה מתאים: מגיעים בגלישה או בהליכה קצרה (עד 15 מ׳ עלייה).
  const hAt = (x, along) => { const L = x.len || lineLen(x.g) || 1, e = x.e || [0, 0]; return e[0] + (e[1] - e[0]) * clamp(along / L, 0, 1); };
  const ins = new Map(els.map(x => [x.id, []]));
  const pistesOnly = els.filter(x => !x.t);
  const cell = 0.002, key = (la, lo) => Math.floor(la / cell) + ',' + Math.floor(lo / cell);
  const segGrid = new Map();
  for (const y of pistesOnly) for (let i = 0; i < y.g.length - 1; i++) {
    const ks = new Set([key(y.g[i][0], y.g[i][1]), key(y.g[i + 1][0], y.g[i + 1][1])]);
    for (const k of ks) (segGrid.get(k) || segGrid.set(k, []).get(k)).push([y, i]);
  }
  for (const x of els) for (const end of [0, x.g.length - 1]) {
    const p = x.g[end], hp = (x.e || [0, 0])[end ? 1 : 0];
    const a0 = Math.floor(p[0] / cell), b0 = Math.floor(p[1] / cell), seen = new Map();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [y, si] of segGrid.get((a0 + i) + ',' + (b0 + j)) || []) {
      if (y === x) continue;
      const r = nearOnLine([y.g[si], y.g[si + 1]], p[0], p[1]);
      if (r.d > o.join) continue;
      const prev = seen.get(y.id);
      if (!prev || r.d < prev.d) seen.set(y.id, {y, i: si, f: r.f, d: r.d});
    }
    for (const {y, i, f} of seen.values()) {
      const along = lineLen(y.g.slice(0, i + 1)) + f * dist(y.g[i], y.g[i + 1]), hy = hAt(y, along);
      // מסלול שמסתיים ליד קו: הקו נמוך יותר או כמעט באותו גובה. תחילת מסלול/תחנה: אפשר להגיע אליו מהקו.
      const goingTo = !x.t && end === x.g.length - 1;
      if (goingTo ? hy > hp + o.climb : hp > hy + o.climb) continue;
      if ((i === 0 && f < 0.02) || (i === y.g.length - 2 && f > 0.98)) continue;   // קצה (מטופל באיחוד צמתים)
      ins.get(y.id).push({i, f, p: [y.g[i][0] + (y.g[i + 1][0] - y.g[i][0]) * f, y.g[i][1] + (y.g[i + 1][1] - y.g[i][1]) * f]});
    }
  }
  const geo = new Map(), cuts = new Map();
  for (const x of els) {
    const add = ins.get(x.id).sort((a, b) => a.i - b.i || a.f - b.f), g = [], cs = new Set([0]);
    let k = 0;
    for (let i = 0; i < x.g.length; i++) {
      g.push(x.g[i]);
      while (k < add.length && add[k].i === i) {
        const q = add[k++];
        if (q.f < 0.02) { cs.add(g.length - 1); continue; }
        if (q.f > 0.98) { cs.add(g.length); continue; }
        g.push(q.p); cs.add(g.length - 1);
      }
    }
    cs.add(g.length - 1);
    geo.set(x.id, g); cuts.set(x.id, cs);
  }
  // 2. צמתים: איחוד נקודות קרובות (snap)
  const nodes = [], nodeGrid = new Map();
  const nodeAt = p => {
    const a = Math.floor(p[0] / cell), b = Math.floor(p[1] / cell);
    let best = null, bd = o.snap;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const n of nodeGrid.get((a + i) + ',' + (b + j)) || []) { const d = dist(p, [n.lat, n.lon]); if (d <= bd) { bd = d; best = n; } }
    if (best) return best.id;
    const n = {id: nodes.length, lat: p[0], lon: p[1], out: [], in: []};
    nodes.push(n);
    const k = a + ',' + b;
    (nodeGrid.get(k) || nodeGrid.set(k, []).get(k)).push(n);
    return n.id;
  };
  // 3. קשתות
  const edges = [];
  const addEdge = e => { e.id = edges.length; edges.push(e); nodes[e.from].out.push(e.id); nodes[e.to].in.push(e.id); return e; };
  for (const x of els) {
    const cs = [...cuts.get(x.id)].sort((a, b) => a - b), xg = geo.get(x.id);
    const isLift = !!x.t;
    for (let k = 0; k < cs.length - 1; k++) {
      const g = xg.slice(cs[k], cs[k + 1] + 1), len = lineLen(g);
      if (len < 1 && cs.length > 2) continue;
      const from = nodeAt(g[0]), to = nodeAt(g[g.length - 1]);
      if (from === to) continue;
      const part = {el: x.id, part: k, parts: cs.length - 1, g, len};
      if (isLift) {
        const sec = liftSec(x) * (len / (x.len || len || 1));
        addEdge(Object.assign({kind: 'lift', from, to, sec, up: true}, part));
        if (x.both) addEdge(Object.assign({kind: 'lift', from: to, to: from, sec, up: false, rev: true}, part, {g: [...g].reverse()}));
      } else {
        addEdge(Object.assign({kind: 'piste', from, to, sec: len / ((SKI_KMH[x.d] || 20) / 3.6), d: x.d}, part));
        // כיוון הפוך: מסלול דו-כיווני ושטוח, או דרך חיבור בשיפוע עדין (עד 12%) שאפשר לעלות בה בהחלקה/הליכה (4 קמ"ש)
        const drop = Math.abs((x.e?.[0] ?? 0) - (x.e?.[1] ?? 0)), slope = drop / (x.len || len || 1);
        if (x.d === 'connection' ? slope <= 0.12 : (!x.oneway && drop < 25))
          addEdge(Object.assign({kind: 'piste', from: to, to: from, sec: len / ((x.d === 'connection' && drop >= 10 ? 4 : SKI_KMH[x.d] || 20) / 3.6), d: x.d, rev: true}, part, {g: [...g].reverse()}));
      }
    }
  }
  // 4. הליכה קצרה בין צמתים קרובים שלא מחוברים (תחנה עליונה ↔ תחילת מסלול).
  //    עד 80 מ׳ תמיד. 80 עד o.walk מ׳ (דקה וחצי) רק בשטח כמעט שטוח (הפרש גובה עד 12 מ׳), כדי לא "ללכת" במורד מדרון
  const nodeH = new Map();
  for (const e of edges) {
    const x = e.el && elById.get(e.el); if (!x || !x.e) continue;
    const L = x.len || lineLen(x.g) || 1, at = q => x.e[0] + (x.e[1] - x.e[0]) * Math.min(1, nearOnLine(x.g, q[0], q[1]).along / L);
    if (!nodeH.has(e.from)) nodeH.set(e.from, at(e.g[0]));
    if (!nodeH.has(e.to)) nodeH.set(e.to, at(e.g[e.g.length - 1]));
  }
  for (const n of nodes) {
    const a = Math.floor(n.lat / cell), b = Math.floor(n.lon / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const m of nodeGrid.get((a + i) + ',' + (b + j)) || []) {
      if (m.id <= n.id) continue;
      const d = dist([n.lat, n.lon], [m.lat, m.lon]);
      // כל כיוון בנפרד: קשת קיימת מ-n ל-m לא אומרת שאפשר לחזור מ-m ל-n. וגם צמתים קרובים מ-snap שלא אוחדו מקבלים הליכה (סריקה 6.12.2026)
      const has = (u, w) => u.out.some(i => edges[i].to === w.id);
      const flat = d <= 80 || (nodeH.has(n.id) && nodeH.has(m.id) && Math.abs(nodeH.get(n.id) - nodeH.get(m.id)) <= 12);
      if (d > 0 && d <= o.walk && flat) {
        if (!has(n, m)) addEdge({kind: 'walk', from: n.id, to: m.id, sec: d / 0.8, len: d, g: [[n.lat, n.lon], [m.lat, m.lon]], el: ''});
        if (!has(m, n)) addEdge({kind: 'walk', from: m.id, to: n.id, sec: d / 0.8, len: d, g: [[m.lat, m.lon], [n.lat, n.lon]], el: ''});
      }
    }
  }
  // 5. מסלול שנגמר בתוך כפר בלי המשך במפה (למשל Plan de Tieja, La Poza, Dantercëpies התחתון): הליכה בכפר
  //    עד o.townWalk מ׳ לצומת הקרוב שממנו אפשר לחזור לרשת. בלי זה אין דרך חזרה משם (בדיקת המסלולים, 6.12.2026)
  const homeEl = map.home && elById.get(map.home);
  if (homeEl && o.townWalk) {
    const h0 = nodes.reduce((b, n) => { const d = dist([n.lat, n.lon], homeEl.g[0]); return d < b.d ? {n, d} : b; }, {n: null, d: Infinity}).n;
    const R = new Set([h0.id]), st = [h0.id];
    while (st.length) { const v = st.pop(); for (const i of nodes[v].in) { const u = edges[i].from; if (!R.has(u)) { R.add(u); st.push(u); } } }
    for (const n of nodes) {
      // צומת שמגיע אליו מסלול, באזור סגור שאין ממנו דרך חזרה לרשת (סוף מסלול בכפר, או לולאה של מסלול ורכבל לילדים)
      if (R.has(n.id) || !n.in.some(i => edges[i].kind === 'piste' && !edges[i].rev)) continue;
      let best = null;
      for (const m of nodes) { if (!R.has(m.id)) continue; const d = dist([n.lat, n.lon], [m.lat, m.lon]); if (d <= o.townWalk && (!best || d < best.d)) best = {m, d}; }
      if (best) addEdge({kind: 'walk', town: true, from: n.id, to: best.m.id, sec: best.d / 0.8, len: best.d, g: [[n.lat, n.lon], [best.m.lat, best.m.lon]], el: ''});
    }
    // ולהפך: תחילת מסלול או רכבל שאי אפשר להגיע אליה (מגרש בית הספר ליד Eurotel; התחנה התחתונה של רכבת Raschötz באורטיסיי): הליכה אליה
    const F = new Set([h0.id]); st.push(h0.id);
    while (st.length) { const v = st.pop(); for (const i of nodes[v].out) { const w = edges[i].to; if (!F.has(w)) { F.add(w); st.push(w); } } }
    for (const n of nodes) {
      if (F.has(n.id) || !n.out.some(i => (edges[i].kind === 'piste' || edges[i].kind === 'lift') && !edges[i].rev)) continue;
      let best = null;
      for (const m of nodes) { if (!F.has(m.id)) continue; const d = dist([n.lat, n.lon], [m.lat, m.lon]); if (d <= o.townWalk && (!best || d < best.d)) best = {m, d}; }
      if (best) addEdge({kind: 'walk', town: true, from: best.m.id, to: n.id, sec: best.d / 0.8, len: best.d, g: [[best.m.lat, best.m.lon], [n.lat, n.lon]], el: ''});
    }
  }
  // פריט בתוכנית יכול להיות קטע ("el~lat,lon~lat,lon"): byEl ו-el מתעלמים מהסיומת (מהאופניים, 8.12.2026)
  const byEl = new (class extends Map { get(k) { return super.get(typeof k === 'string' ? k.split('~')[0] : k); } })();
  for (const e of edges) if (e.el) (byEl.get(e.el) || byEl.set(e.el, []).get(e.el)).push(e.id);
  // אינדקס מרחבי לקשתות (תא של כ-220 מ׳): חיפוש "הקו הקרוב" מהיר גם ל-15 אלף נקודות GPS
  const eGrid = new Map();
  for (const e of edges) {
    if (e.rev) continue;
    const ks = new Set();
    for (let i = 0; i < e.g.length; i++) {
      ks.add(key(e.g[i][0], e.g[i][1]));
      if (i) { const m = [(e.g[i][0] + e.g[i - 1][0]) / 2, (e.g[i][1] + e.g[i - 1][1]) / 2]; ks.add(key(m[0], m[1])); }
    }
    for (const k of ks) (eGrid.get(k) || eGrid.set(k, []).get(k)).push(e.id);
  }
  return {nodes, edges, byEl, el: id => elById.get(typeof id === 'string' ? id.split('~')[0] : id), opts: o, map, eGrid, cell};
}
/** אילו קשתות מותרות לפי הגדרות: קושי מקסימלי, אזורים (סקי פס), רכבלים סגורים, הימנעות */
function edgeOk(G, e, o) {
  o = o || {};
  if (e.kind === 'piste' && DIFF[e.d] > (o.maxDiff ?? 3)) return false;
  if (o.avoid && o.avoid.has && o.avoid.has(e.el)) return false;
  if (e.kind === 'lift' && o.status && o.status[e.el] === 'closed') return false;
  if (e.kind === 'lift' && !e.up && o.noDown) return false;
  if (o.pass === 'local' && e.el) { const x = G.el(e.el); if (x && G.map.areas[x.a]?.pass !== 'local') return false; }
  return true;
}
const edgeCost = (G, e, o) => e.sec + (e.kind === 'lift' ? (o?.wait ?? G.opts.wait) : 0) + (e.kind === 'walk' ? 30 : 0);
/** Dijkstra מצומת (או כמה) לכל הצמתים. back: מחשב "זמן עד היעד" על הגרף ההפוך */
function dijkstra(G, src, o, back) {
  const n = G.nodes.length, D = new Float64Array(n).fill(Infinity), P = new Int32Array(n).fill(-1);
  const heap = [];
  const push = (d, v) => { heap.push([d, v]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const s of [].concat(src)) { D[s] = 0; push(0, s); }
  while (heap.length) {
    const [d, v] = pop();
    if (d > D[v]) continue;
    for (const eid of back ? G.nodes[v].in : G.nodes[v].out) {
      const e = G.edges[eid];
      if (!edgeOk(G, e, o)) continue;
      const w = back ? e.from : e.to, nd = d + edgeCost(G, e, o);
      if (nd < D[w]) { D[w] = nd; P[w] = eid; push(nd, w); }
    }
  }
  return {D, P};
}
/** סיכום של רשימת קשתות: זמן, מרחקים, רכבלים, רכבלים בלי מידע על פתיחה */
function pathInfo(G, eids, o) {
  const es = eids.map(i => G.edges[i]);
  const lifts = [...new Set(es.filter(e => e.kind === 'lift').map(e => e.el))];
  return {edges: eids, sec: es.reduce((s, e) => s + edgeCost(G, e, o), 0),
    dist: es.reduce((s, e) => s + e.len, 0), skiDist: es.filter(e => e.kind === 'piste').reduce((s, e) => s + e.len, 0),
    liftDist: es.filter(e => e.kind === 'lift').reduce((s, e) => s + e.len, 0), lifts,
    unknownLifts: lifts.filter(l => !(o?.status && o.status[l] === 'open')),
    steps: steps(G, eids)};
}
/** הוראות: רצף של מסלולים/רכבלים (קשתות של אותו אלמנט מאוחדות) */
function steps(G, eids) {
  const out = [];
  for (const i of eids) {
    const e = G.edges[i], last = out[out.length - 1];
    if (last && last.el === e.el && last.kind === e.kind) { last.len += e.len; last.sec += e.sec; last.edges.push(i); continue; }
    const x = e.el ? G.el(e.el) : null;
    out.push({el: e.el, kind: e.kind, name: elName(x, e.kind), len: e.len, sec: e.sec, edges: [i], down: e.kind === 'lift' && !e.up});
  }
  return out;
}
function elName(x, kind) {
  if (!x) return kind === 'walk' ? '🚶 הליכה' : '';
  if (x.t) return '🚡 ' + [x.r, x.n].filter(Boolean).join(' ') || LIFT_NAME[x.t] || 'רכבל';
  return [x.r, x.n].filter(Boolean).join(' ') || 'מסלול ' + DIFF_NAME[x.d];
}
/** מסלול מהיר מצומת לצומת, או null */
function route(G, from, to, o) {
  if (from == null || to == null) return null;
  if (from === to) return pathInfo(G, [], o);
  const {D, P} = dijkstra(G, from, o);
  if (!isFinite(D[to])) return null;
  const eids = [];
  for (let v = to; v !== from; v = G.edges[P[v]].from) eids.unshift(P[v]);
  return pathInfo(G, eids, o);
}
/** הצומת הקרוב לנקודה (ולפי הצורך רק צמתים עם יציאה) */
function nearestNode(G, lat, lon, needOut) {
  let best = -1, bd = Infinity;
  for (const n of G.nodes) {
    if (needOut && !n.out.length) continue;
    const d = hav(lat, lon, n.lat, n.lon);
    if (d < bd) { bd = d; best = n.id; }
  }
  return best < 0 ? null : {id: best, d: bd};
}
/** הקשת הקרובה לנקודה: {edge, d, along} (רק kinds מבוקשים) */
function nearestEdge(G, lat, lon, kinds, eids, maxD) {
  let best = null, list;
  if (eids) list = eids.map(i => G.edges[i]);
  else if (maxD != null && maxD <= 200 && G.eGrid) {
    // מהאינדקס: התאים מסביב (כל תא ~220 מ׳, תא אחד לכל כיוון מכסה 200 מ׳)
    const a = Math.floor(lat / G.cell), b = Math.floor(lon / G.cell), ids = new Set();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const id of G.eGrid.get((a + i) + ',' + (b + j)) || []) ids.add(id);
    list = [...ids].map(i => G.edges[i]);
  } else list = G.edges.filter(e => !e.dead);
  for (const e of list) {
    if (kinds && !kinds.includes(e.kind)) continue;
    if (e.rev && !eids) continue;
    const r = nearOnLine(e.g, lat, lon);
    if (!best || r.d < best.d) best = {edge: e.id, d: r.d, along: r.along};
  }
  return best && (maxD == null || best.d <= maxD) ? best : null;
}
/** לאיזה מסלול/רכבל אני הכי קרוב (לתצוגה "איפה אני") */
function whereAmI(G, lat, lon, maxD) {
  const r = nearestEdge(G, lat, lon, ['piste', 'lift'], null, maxD ?? 60);
  if (!r) return null;
  const e = G.edges[r.edge];
  return {el: e.el, kind: e.kind, name: elName(G.el(e.el), e.kind), d: r.d};
}

/* --- תוכנית גלישה: רצף של מסלולים ורכבלים שנבחרו במפה ---
   plan: {id, name, day, els: ['p123', 'l456', ...], start: {lat, lon} (לא חובה), updatedAt, by} */
/** הצמתים לאורך אלמנט (לפי כיוון הנסיעה), עם הקשתות ביניהם */
function elChain(G, elId) {
  const eids = (G.byEl.get(elId) || []).filter(i => !G.edges[i].rev);
  const es = eids.map(i => G.edges[i]).sort((a, b) => a.part - b.part);
  return es.length ? {nodes: [es[0].from, ...es.map(e => e.to)], edges: es.map(e => e.id)} : null;
}
/** מאיפה אפשר להיכנס לאלמנט: רכבל רק בתחנה (לכל כיוון נסיעה), מסלול בכל צומת שלו */
function entryNodes(G, el) {
  const es = (G.byEl.get(el) || []).map(i => G.edges[i]);
  if (!es.length) return [];
  if (es[0].kind === 'lift') return [...new Set(es.filter(e => e.part === (e.rev ? e.parts - 1 : 0)).map(e => e.from))];
  return [...new Set(es.map(e => e.from))];
}
/** הליכה קצרה בין אלמנטים: רצף של עד 3 קשתות הליכה (כל אחת עד 80 מ׳) מצומת לאחד היעדים. מחזיר רשימת קשתות או null */
function walkTo(G, from, targets, hops) {
  const T = new Set(targets), seen = new Set([from]);
  let front = [[from, []]];
  for (let h = 0; h < (hops ?? 3) && front.length; h++) {
    const next = [];
    for (const [v, path] of front) for (const i of G.nodes[v].out) {
      const e = G.edges[i];
      if (e.kind !== 'walk' || seen.has(e.to)) continue;
      const p = [...path, i];
      if (T.has(e.to)) return p;
      seen.add(e.to); next.push([e.to, p]);
    }
    front = next;
  }
  return null;
}
/** קשת "קישור": הליכה, או מסלול חיבור בלי מספר (דרך קישור קצרה שאין לה שם במפה). בתוכנית עוברים בה לבד, בלי לבחור אותה */
function isLinkEdge(G, e) {
  if (e.kind === 'walk') return true;
  if (e.kind !== 'piste') return false;
  const x = G.el(e.el);
  return !!x && !x.r && (x.d === 'connection' || !x.n);
}
/** מאילו צמתים אפשר להגיע ליעדים בקישורים בלבד (עד maxLen מ׳). Dijkstra הפוך לפי אורך: v → {len, e} (הקשת הבאה בדרך) */
const LINK_NUMBERED = 200;
function linkReach(G, targets, o, maxLen) {
  const R = new Map(), Q = [];
  for (const t of targets) { R.set(t, {len: 0, e: -1, num: 0}); Q.push(t); }
  while (Q.length) {
    Q.sort((a, b) => R.get(a).len - R.get(b).len);
    const v = Q.shift(), dv = R.get(v).len;
    for (const i of G.nodes[v].in) {
      const e = G.edges[i];
      if (!edgeOk(G, e, o)) continue;
      // קישור: הליכה ומסלול חיבור בלי מספר, וגם קטע קצר של מסלול ממוספר (עד LINK_NUMBERED מ׳ בסך הכול): בלי זה "אין חיבור" בין מסלולים במרחק עשרות מטרים (סריקה 6.12.2026)
      const num = isLinkEdge(G, e) ? 0 : e.kind === 'piste' ? e.len : Infinity, nn = R.get(v).num + num;
      if (nn > LINK_NUMBERED) continue;
      const nd = dv + e.len;
      if (nd > (maxLen ?? 1500)) continue;
      if (!R.has(e.from) || nd < R.get(e.from).len) { R.set(e.from, {len: nd, e: i, num: nn}); Q.push(e.from); }
    }
  }
  return R;
}
const linkPathFrom = (R, v, G) => { const out = []; for (let s = 0; s < 50 && R.get(v).e >= 0; s++) { const i = R.get(v).e; out.push(i); v = G.edges[i].to; } return out; };
/** הצעה לחור בתוכנית: הדרך הכי מהירה מסוף האלמנט הקודם אל האלמנט הבא, כרשימת אלמנטים להוספה */
function planSuggest(G, els, i, o) {
  const c = planCompile(G, els.slice(0, i + 1), o), gap = c.problems.find(p => p.i === i && p.gap);
  if (!gap) return null;
  const {D, P} = dijkstra(G, gap.gap[0], o);
  const ent = entryNodes(G, els[i]).filter(n => D[n] < Infinity).sort((a, b) => D[a] - D[b]);
  if (!ent.length) return null;
  const eids = [];
  for (let v = ent[0]; v !== gap.gap[0]; v = G.edges[P[v]].from) eids.unshift(P[v]);
  const add = [];
  for (const e of eids.map(k => G.edges[k])) if (e.el && !isLinkEdge(G, e) && add[add.length - 1] !== e.el) add.push(e.el);
  return {els: add, sec: D[ent[0]], names: add.map(el => elName(G.el(el)))};
}
/** בניית התוכנית והבדיקה שלה. בכל אלמנט נוסעים רק בקשתות שלו (בכיוון המותר), ויוצאים ממנו בצומת
    שממנו נכנסים לאלמנט הבא: ישירות או בהליכה קצרה. רכבל: עולים בתחנה התחתונה ויורדים רק בעליונה. */
function planCompile(G, els, o) {
  const legs = [], problems = [], eids = [];
  let cur = null;
  for (let k = 0; k < els.length; k++) {
    const el = planEl(els[k]), x = G.el(el), es = (G.byEl.get(el) || []).map(i => G.edges[i]);
    if (!x || !es.length) { problems.push({i: k, text: 'לא נמצא במפה'}); cur = null; continue; }
    if (x.t && o?.status?.[x.id] === 'closed') problems.push({i: k, text: 'הרכבל סגור'});
    if (!x.t && DIFF[x.d] > (o?.maxDiff ?? 3)) problems.push({i: k, text: 'קשה מהרמה שנבחרה'});
    // קטע (חיתוך בעורך, 8.12.2026): נוסעים מהצומת הקרוב לנקודה הראשונה לצומת הקרוב לשנייה
    const rg = planRange(els[k]), chR = rg && elChain(G, el);
    const nearN = p => pointNode(G, el, p);   // הנקודה המדויקת (8.12.2026)
    const rA = rg ? nearN(rg.a) : null, rB = rg ? nearN(rg.b) : null;
    const entries = rg ? [rA] : entryNodes(G, el);
    let link = null;
    if (cur == null && rg) cur = rA;
    if (cur == null) cur = es.filter(e => !e.rev).sort((a, b) => a.part - b.part)[0].from;
    else if (!entries.includes(cur)) {
      const R = linkReach(G, entries, o); let w = R.has(cur) ? linkPathFrom(R, cur, G) : null;
      if (w && w.length) { link = w; cur = G.edges[w[w.length - 1]].to; }
      else if ((w = routeTo(G, cur, entries, o))) { link = w; cur = G.edges[w[w.length - 1]].to; }   // חיבור אוטומטי בדרך המהירה (מסלולים ורכבלים)
      else {
        problems.push({i: k, text: 'אין חיבור מ"' + elName(G.el(els[k - 1])) + '" אל "' + elName(x) + '"', gap: [cur, entries[0]]});
        cur = x.t ? entries[0] : es.filter(e => !e.rev).sort((a, b) => a.part - b.part)[0].from;
      }
    }
    if (link) eids.push(...link);
    // חיפוש בתוך האלמנט: Dijkstra רק על הקשתות שלו
    const D = new Map([[cur, 0]]), P = new Map(), Q = [cur];
    while (Q.length) {
      Q.sort((a, b) => D.get(a) - D.get(b));
      const v = Q.shift();
      for (const i of G.nodes[v].out) {
        const e = G.edges[i];
        if (e.el !== el) continue;
        const nd = D.get(v) + e.sec;
        if (!D.has(e.to) || nd < D.get(e.to)) { D.set(e.to, nd); P.set(e.to, i); Q.push(e.to); }
      }
    }
    // היעד: צומת שממנו נכנסים לבא (הכי מוקדם), או סוף האלמנט
    let goal = rg ? (D.has(rB) && rB !== cur ? rB : null) : null;
    if (rg && goal == null) { problems.push({i: k, text: 'לא נוסעים ב"' + elName(x) + '" בכיוון הזה'}); legs.push({el, edges: [], link: link || null}); continue; }
    const nxR = els[k + 1] ? planRange(els[k + 1]) : null;
    const nxEntries = rg ? null : els[k + 1] ? (nxR ? [pointNode(G, nxR.el, nxR.a)] : entryNodes(G, els[k + 1])) : null;
    const reach = [...D.keys()].sort((a, b) => D.get(a) - D.get(b));
    const canExit = v => v !== cur;     // נוסעים לפחות קטע אחד באלמנט (מרכבל יורדים רק בתחנה השנייה)
    // יציאה: הצומת שממנו הכי מהר נכנסים לבא, ישירות או בקישור (הליכה / מסלול חיבור בלי מספר)
    // מיזוג ופיצול (בקשת נדב 6.12.2026): קודם צומת משותף או הליכה קצרה מאוד (עד 30 מ׳), ואחר כך הליכה ארוכה יותר.
    // בין צמתים באותה רמה: האחרון לאורך האלמנט הנוכחי, כל עוד אפשר עוד לנסוע בבא ממנו (אחרת יורדים מוקדם מדי לאמצע הבא, כמו 70 ← 69)
    if (nxEntries) {
      const R = linkReach(G, nxEntries, o), nx = planEl(els[k + 1]);
      const entryOf = v => { const w = linkPathFrom(R, v, G); return w && w.length ? G.edges[w[w.length - 1]].to : v; };
      const rides = v => G.nodes[entryOf(v)].out.some(i => G.edges[i].el === nx);
      const cands = reach.filter(v => canExit(v) && R.has(v));
      const tier = v => R.get(v).len <= 30 ? 0 : 1;
      goal = cands.filter(rides).sort((a, b) => tier(a) - tier(b) || D.get(b) - D.get(a))[0]
        ?? cands.sort((a, b) => (D.get(a) + R.get(a).len / 4) - (D.get(b) + R.get(b).len / 4))[0] ?? null;
    }
    if (goal == null) {
      const ends = new Set(es.filter(e => !e.rev).map(e => e.to)), starts = new Set(es.filter(e => !e.rev).map(e => e.from));
      goal = reach.filter(v => v !== cur).sort((a, b) => (ends.has(b) && !starts.has(b)) - (ends.has(a) && !starts.has(a)) || D.get(b) - D.get(a))[0] ?? cur;
    }
    const part = [];
    for (let v = goal; v !== cur; v = G.edges[P.get(v)].from) part.unshift(P.get(v));
    if (!part.length && es.length) problems.push({i: k, text: 'לא נוסעים ב"' + elName(x) + '" בכיוון הזה'});
    legs.push({el, edges: part, link: link || null});
    eids.push(...part);
    cur = goal;
  }
  const info = pathInfo(G, eids, o);
  return Object.assign(info, {legs, problems, valid: !problems.length && legs.length > 0});
}
/** הדרך הקצרה מצומת לאחד היעדים (עד 6 ק״מ), כרשימת קשתות, או null */
function routeTo(G, from, targets, o) {
  if (from == null || !targets.length) return null;
  const {D, P} = dijkstra(G, from, o);
  const t = targets.filter(v => D[v] < Infinity).sort((a, b) => D[a] - D[b])[0];
  if (t == null || t === from) return null;
  const out = []; for (let v = t; v !== from; v = G.edges[P[v]].from) out.unshift(P[v]);
  return out.reduce((s, i) => s + G.edges[i].len, 0) <= 6000 ? out : null;   // סקי: עד 6 ק״מ (רכבל ארוך)
}
/* --- קטע בתוכנית (מהאופניים, בקשת נדב 7.12.2026; בסקי מ-8.12.2026): "el~lat,lon~lat,lon" = רוכבים ב-el מהצומת הקרוב לנקודה הראשונה לצומת הקרוב לשנייה.
   פריט בלי ~ = כל הקו (כמו קודם) */
const planEl = it => String(it).split('~')[0];
function planRange(it) {
  const p = String(it).split('~'); if (p.length !== 3) return null;
  const f = q => q.split(',').map(Number);
  return {el: p[0], a: f(p[1]), b: f(p[2])};
}
function planRangeStr(G, el, na, nb) {
  const A = G.nodes[na], B = G.nodes[nb];
  return `${planEl(el)}~${A.lat.toFixed(6)},${A.lon.toFixed(6)}~${B.lat.toFixed(6)},${B.lon.toFixed(6)}`;
}
/* --- עריכה של רכיבה / יום (בקשת נדב 8.12.2026: "שיהיה אפשר לערוך/למחוק רכיבות") --- */
/** "HH:MM" באותו יום של ref (לפי אזור הזמן) → ms. לא תקין: null */
function clockToMs(ref, hhmm, tz) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim()); if (!m || +m[1] > 23 || +m[2] > 59) return null;
  const d = new Date(ref + tzOffset(ref, tz)), cur = ((d.getUTCHours() * 60 + d.getUTCMinutes()) * 60 + d.getUTCSeconds()) * 1000 + d.getUTCMilliseconds();
  return ref - cur + (+m[1] * 60 + +m[2]) * 60000;
}
/** הנקודות בין t0 ל-t1, בלי מה שבתוך השהייה */
function trimPoints(pts, t0, t1, pauses) { return (pts || []).filter(p => p.t >= t0 && p.t <= t1 && !(pauses || []).some(([a, b]) => p.t > a && p.t < b)); }
/** יום אחרי עריכה: cut = {t0, t1, del}. נמחק: [] */
function dayTrim(pts, cut) { if (!cut) return pts; if (cut.del) return []; return trimPoints(pts, cut.t0 ?? -Infinity, cut.t1 ?? Infinity); }
/** צומת בנקודה מדויקת על קו (בקשת נדב 8.12.2026: חותכים במקום שלוחצים, ולא בצומת הקרוב, שברחוב יכול להיות רחוק).
 *  צומת קיים עד 6 מ׳: הוא. אחרת מפצלים את הקשת (ואת ההפוכה שלה) לשתיים, באותו אורך ובאותה גאומטריה. רכבל: רק בתחנות. משנה את G */
function pointNode(G, el, p) {
  const ch = elChain(G, el); if (!ch) return null;
  let bn = null;
  for (const v of ch.nodes) { const d = dist([G.nodes[v].lat, G.nodes[v].lon], p); if (!bn || d < bn.d) bn = {v, d}; }
  if (G.el(el)?.t || bn.d <= 6) return bn.v;
  let be = null;
  for (const i of ch.edges) { const r = nearOnLine(G.edges[i].g, p[0], p[1]); if (!be || r.d < be.r.d) be = {i, r}; }
  const e = G.edges[be.i], g = e.g, L = lineLen(g), {i: si, f} = be.r;
  if (be.r.d > 80) return bn.v;
  const q = [g[si][0] + (g[si + 1][0] - g[si][0]) * f, g[si][1] + (g[si + 1][1] - g[si][1]) * f];
  const l1 = lineLen([...g.slice(0, si + 1), q]);
  if (l1 < 6) return e.from;
  if (L - l1 < 6) return e.to;
  const id = G.nodes.length; G.nodes.push({id, lat: q[0], lon: q[1], out: [], in: []});
  const g1 = [...g.slice(0, si + 1), q], g2 = [q, ...g.slice(si + 1)], pe = e.pe ?? e.part + 1, pm = e.part + (pe - e.part) * (l1 / (L || 1));
  const list = G.byEl.get(el), drop = (a, k) => { const j = a.indexOf(k); if (j >= 0) a.splice(j, 1); };
  const gkey = (la, lo) => { const a = Math.floor(la / G.cell), b = Math.floor(lo / G.cell); return typeof G.eGrid.keys().next().value === 'number' ? a * 1e6 + b : a + ',' + b; };
  const kill = k => { const o = G.edges[k]; o.dead = true; drop(G.nodes[o.from].out, k); drop(G.nodes[o.to].in, k); drop(list, k);
    if (!o.rev && G.eGrid) for (const c of new Set(o.g.map(([la, lo]) => gkey(la, lo)))) drop(G.eGrid.get(c) || [], k); };
  const mk = (src, from, to, gg, len, part, pe2) => {
    const n = Object.assign({}, src, {from, to, g: gg, len, sec: src.sec * len / (src.len || L || 1), part, pe: pe2}); delete n.dead;
    n.id = G.edges.length; G.edges.push(n); G.nodes[from].out.push(n.id); G.nodes[to].in.push(n.id); list.push(n.id);
    if (!n.rev && G.eGrid) for (const k of new Set(gg.flatMap(([la, lo], j) => j ? [gkey(la, lo), gkey((la + gg[j - 1][0]) / 2, (lo + gg[j - 1][1]) / 2)] : [gkey(la, lo)]))) (G.eGrid.get(k) || G.eGrid.set(k, []).get(k)).push(n.id);
  };
  const twin = list.map(k => G.edges[k]).find(o => o.rev && o.from === e.to && o.to === e.from && o.part === e.part);
  kill(e.id); mk(e, e.from, id, g1, l1, e.part, pm); mk(e, id, e.to, g2, L - l1, pm, pe);
  if (twin) { kill(twin.id); mk(twin, e.to, id, [...g2].reverse(), L - l1, pm, pe); mk(twin, id, e.from, [...g1].reverse(), l1, e.part, pm); }
  return id;
}
/** גרירת קצה של פריט בתוכנית לאורך הקו שלו (בקשת נדב 8.12.2026: "לגרור את השביל החדש לאיפה שרוצים על השביל").
 *  a, b = הצמתים שבהם הנסיעה בפריט מתחילה ונגמרת, which = 'a' | 'b', p = [lat, lon] של האצבע. מחזיר "el~A~B" (הנקודה על הקו), או null (רכבל, או קצר מ-8 מ׳) */
function planDragEnd(G, it, a, b, which, p) {
  const el = planEl(it), x = G.el(el); if (!x || x.t || !x.g || x.g.length < 2) return null;
  const r = nearOnLine(x.g, p[0], p[1]), g = x.g, j = Math.min(r.i, g.length - 2);
  const q = [g[j][0] + (g[j + 1][0] - g[j][0]) * r.f, g[j][1] + (g[j + 1][1] - g[j][1]) * r.f];
  const A = which === 'a' ? q : [G.nodes[a].lat, G.nodes[a].lon], B = which === 'b' ? q : [G.nodes[b].lat, G.nodes[b].lon];
  if (dist(A, B) < 8) return null;
  const f = v => v[0].toFixed(6) + ',' + v[1].toFixed(6);
  return `${el}~${f(A)}~${f(B)}`;
}
/** לחיצה על קו בעורך התוכנית: מה נכנס לתוכנית. at = [lat, lon] של הלחיצה, el = הקו.
 *  - לחיצה על הקו האחרון, בתוך החלק שנבחר: חיתוך בצומת הקרוב ללחיצה (אחרי הצומת: לא נוסעים).
 *  - לחיצה על הקו האחרון מחוץ לחלק שנבחר: "החצי השני" = מאותה התחלה עד סוף הקו לכיוון הלחיצה.
 *  - קו חדש שנכנסים אליו באמצע: מתפצל לשניים בנקודת הכניסה, ונבחר הצד שלחצו עליו.
 *  מחזיר {els, t: add|cut|side, el} או null */
function planTap(G, els, el, at, o, force) {   // force: אחרי ➕ תמיד מוסיפים פריט חדש, גם על אותו קו (בקשת נדב 8.12.2026: "זה דורס את מה שאני נמצא עליו")
  const ch = elChain(G, el); if (!ch) return null;
  const x = G.el(el), idxOf = v => ch.nodes.indexOf(v);
  // המקום של הלחיצה לאורך הקו: הקשת הקרובה (אינדקס בשרשרת)
  let ti = 0, bd = Infinity;
  ch.edges.forEach((i, j) => { const d = nearOnLine(G.edges[i].g, at[0], at[1]).d; if (d < bd) { bd = d; ti = j; } });
  const nearNode = () => { let b = null; ch.nodes.forEach((v, j) => { const d = dist([G.nodes[v].lat, G.nodes[v].lon], at); if (!b || d < b.d) b = {v, j, d}; }); return b; };
  // חד-כיווני = אין בגרף קשתות הפוכות (מסלול סקי תלול, רכבל). אז "הצד השני" הוא רק קדימה
  const oneway = !(G.byEl.get(el) || []).some(i => G.edges[i].rev);
  const sideRange = (m, mi, tapIdx) => {     // מ-m עד סוף הקו בצד של הלחיצה (חד-כיווני: רק קדימה)
    const fwd = oneway || tapIdx >= mi;
    const end = fwd ? ch.nodes[ch.nodes.length - 1] : ch.nodes[0];
    return end === m ? null : planRangeStr(G, el, m, end);
  };
  const c = planCompile(G, els, o), lastI = els.length - 1;
  if (!force && els.length && planEl(els[lastI]) === el && c.legs[lastI] && c.legs[lastI].edges.length) {
    const leg = c.legs[lastI].edges, s0 = G.edges[leg[0]].from, s1 = G.edges[leg[leg.length - 1]].to;
    const inLeg = leg.some(i => i === ch.edges[ti] || G.edges[i].g === G.edges[ch.edges[ti]].g || (G.edges[i].el === G.edges[ch.edges[ti]].el && G.edges[i].part === G.edges[ch.edges[ti]].part));
    const si = idxOf(s0), ei = idxOf(s1), lo = Math.min(si, ei), hi = Math.max(si, ei);
    if (inLeg) {
      const n = pointNode(G, el, at); if (n == null || n === s0 || n === s1) return null;   // חיתוך בנקודה שלחצו (8.12.2026)
      return {els: [...els.slice(0, lastI), planRangeStr(G, el, s0, n)], t: 'cut', el};
    }
    // לחיצה מחוץ לחלק שנבחר = "החצי השני": מהחיתוך עד סוף הקו בצד שלחצו (ולא כל הקו. תיקון 8.12.2026, נדב: "זה איפס הכל")
    const last = ch.nodes.length - 1;
    let a, b;
    if (ti >= hi) { a = ch.nodes[hi]; b = ch.nodes[last]; }
    else if (ti < lo) { a = oneway ? ch.nodes[0] : ch.nodes[lo]; b = oneway ? ch.nodes[lo] : ch.nodes[0]; }
    else return null;
    if (a === b) return null;
    return {els: [...els.slice(0, lastI), planRangeStr(G, el, a, b)], t: 'side', el};
  }
  // קו חדש: איפה נכנסים אליו (לפי התוכנית עם הקו כולו)
  const c2 = planCompile(G, [...els, el], o), lg = c2.legs[els.length];
  const m = lg && lg.edges.length ? G.edges[lg.edges[0]].from : null, mi = m != null ? idxOf(m) : -1;
  if (m != null && mi > 0 && mi < ch.nodes.length - 1 && ch.nodes[0] !== ch.nodes[ch.nodes.length - 1]) {
    const r = sideRange(m, mi, ti >= mi ? ti + 1 : ti);
    if (r) return {els: [...els, r], t: 'add', el};
  }
  return {els: [...els, el], t: 'add', el};
}
/** ניווט על כל הנקודות שנאספו (גם כשהמסך היה כבוי): מריץ את navUpdate נקודה אחרי נקודה.
 *  מחזיר {st, view, events} כמו navUpdate, ו-pct = כמה מהתוכנית נרכב (0..1) */
function planProgress(G, compiled, points, st, o) {
  st = st || navStart(compiled); let view = null; const events = [];
  for (const p of points) {
    if (p.acc != null && p.acc > 40) continue;
    const r = navUpdate(G, compiled, st, {lat: p.lat, lon: p.lon, acc: p.acc}, p.t, o);
    st = r.st; if (r.view) view = r.view; events.push(...r.events.map(e => Object.assign({t: p.t}, e)));
  }
  return {st, view, events, pct: view ? view.progress : 0};
}
/** נקודות המסלול לשירות ברקע: [[lat, lon], ...], נקודה בערך כל stepM מטר */
function routePoints(G, eids, stepM) {
  stepM = stepM || 15; const out = []; let acc = Infinity;
  for (const i of eids) for (const q of G.edges[i].g) {
    const last = out[out.length - 1];
    if (last) {
      const d = dist(last, q);
      if (d > stepM * 2) { const n = Math.floor(d / stepM); for (let k = 1; k < n; k++) out.push([+(last[0] + (q[0] - last[0]) * k / n).toFixed(6), +(last[1] + (q[1] - last[1]) * k / n).toFixed(6)]); acc = 0; }
      else { acc += d; if (acc < stepM) continue; }
    }
    out.push([+q[0].toFixed(6), +q[1].toFixed(6)]); acc = 0;
  }
  const lastE = eids.length && G.edges[eids[eids.length - 1]].g, end = lastE && lastE[lastE.length - 1];
  if (end && out.length && (out[out.length - 1][0] !== +end[0].toFixed(6) || out[out.length - 1][1] !== +end[1].toFixed(6))) out.push([+end[0].toFixed(6), +end[1].toFixed(6)]);
  return out;
}
/** משלים חיבורים חסרים במסלול מהיר (מחזיר רשימת אלמנטים חדשה) */
function planFill(G, els, o) {
  const out = [els[0]];
  for (let k = 1; k < els.length; k++) {
    const test = planCompile(G, [...out, els[k]], o);
    const gap = test.problems.find(p => p.gap && p.i === out.length);
    if (gap) {
      const r = route(G, gap.gap[0], gap.gap[1], o);
      if (r) for (const s of r.steps) if (s.el && s.el !== out[out.length - 1] && s.el !== els[k]) out.push(s.el);
    }
    out.push(els[k]);
  }
  return out;
}
/** תכנון מנקודה לנקודה: מחזיר את רשימת האלמנטים ומידע */
function planAtoB(G, a, b, o) {
  const from = nearestNode(G, a.lat, a.lon, true), to = nearestNode(G, b.lat, b.lon);
  const r = from && to && route(G, from.id, to.id, o);
  return r && Object.assign(r, {els: r.steps.filter(s => s.el).map(s => s.el)});
}
/** סיבוב מעגלי: יוצאים מצומת וחוזרים אליו בתוך מגבלת זמן, ברמת קושי עד maxDiff.
    מחפש כמה אפשרויות (חמדני עם אקראיות קבועה) ובוחר את זו עם הכי הרבה גלישה חדשה. */
function planLoop(G, start, minutes, o) {
  o = Object.assign({}, o || {});
  const budget = minutes * 60, back = dijkstra(G, start, o, true).D;
  if (!G.nodes[start]) return null;
  let seed = o.seed ?? 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let best = null;
  for (let tr = 0; tr < (o.tries ?? 60); tr++) {
    let v = start, t = 0, ski = 0;
    const used = new Map(), path = [];
    for (let guard = 0; guard < 200; guard++) {
      const prev = path.length ? G.edges[path[path.length - 1]].from : -1;
      const cand = G.nodes[v].out.map(i => G.edges[i]).filter(e => edgeOk(G, e, o) && isFinite(back[e.to]) && e.to !== prev
        && t + edgeCost(G, e, o) + back[e.to] <= budget && (used.get(e.id) || 0) < 2);
      if (!cand.length) break;
      const score = e => (e.kind === 'piste' ? e.len * (used.has(e.id) ? 0.2 : 1) * (o.seen && o.seen[e.el] ? 0.5 : 1) : 0) + 1 + rnd() * 400;
      cand.sort((a, b) => score(b) - score(a));
      const e = cand[Math.min(cand.length - 1, Math.floor(rnd() ** 3 * cand.length))];
      used.set(e.id, (used.get(e.id) || 0) + 1);
      path.push(e.id); t += edgeCost(G, e, o); if (e.kind === 'piste') ski += e.len * (used.get(e.id) > 1 ? 0.3 : 1);
      v = e.to;
      if (v === start && t > budget * 0.6) break;
    }
    if (v !== start) { const r = route(G, v, start, o); if (!r) continue; path.push(...r.edges); }
    const info = pathInfo(G, path, o);
    if (info.sec <= budget && (!best || ski > best.score)) best = Object.assign(info, {score: ski});
  }
  return best && Object.assign(best, {els: best.steps.filter(s => s.el).map(s => s.el)});
}
/** הכוונה לנקודת הבית (רכבל 83 למטה): מסלול לפסגת הרכבל ואז ירידה בו */
function routeHome(G, lat, lon, o) {
  const home = G.map.home && elChain(G, G.map.home);
  const from = nearestNode(G, lat, lon, true);
  if (!home || !from) return null;
  const top = home.nodes[home.nodes.length - 1], bottom = home.nodes[0];
  const r = from.id === top ? pathInfo(G, [], o) : route(G, from.id, top, o);
  if (!r) return null;
  const down = G.nodes[top].out.map(i => G.edges[i]).find(e => e.el === G.map.home && !e.up);
  const sec = r.sec + (down ? down.sec + (o?.wait ?? G.opts.wait) : 0);
  return Object.assign(r, {top, bottom, sec, rideDown: !!down, walkToNode: from.d});
}

/** חיתוך קו בנקודה לאורכו (מטרים מההתחלה): [לפני, אחרי]. שני החלקים כוללים את נקודת החיתוך */
/** שיפוע לאורך מסלול (בקשת נדב 7.12.2026), מהפרופיל x.p: 12 גבהים (Copernicus DEM 90 מ׳) בנקודות sample(g, 12),
    אותה נוסחה כמו בבניית המפה. קטעים קצרים מ-120 מ׳ מתאחדים (גם האחרון, עם הקודם), כדי שרעש של הגבהים לא ייראה כקיר.
    מחזיר {avg, max, segs: [{g, len, pct}]} באחוזים (ירידה/מרחק אופקי), או null בלי פרופיל */
function slopeProfile(x) {
  if (!x || !x.g || x.g.length < 2) return null;
  const MIN = 120, n = x.g.length, idx = n <= 12 ? x.g.map((_, i) => i) : Array.from({length: 12}, (_, i) => Math.round(i * (n - 1) / 11));
  const el = x.p && x.p.length === idx.length ? x.p : x.e ? [x.e[0], x.e[1]] : null;
  if (!el) return null;
  const at = el === x.p ? idx : [0, n - 1], cut = [0];
  for (let k = 1; k < at.length; k++) if (lineLen(x.g.slice(at[cut[cut.length - 1]], at[k] + 1)) >= MIN || k === at.length - 1) cut.push(k);
  // קטע אחרון קצר מתאחד עם הקודם
  if (cut.length > 2 && lineLen(x.g.slice(at[cut[cut.length - 2]], at[cut[cut.length - 1]] + 1)) < MIN) cut.splice(cut.length - 2, 1);
  const segs = cut.slice(1).map((k, i) => { const j = cut[i], g = x.g.slice(at[j], at[k] + 1), len = lineLen(g); return {g, len, pct: len ? Math.round((el[j] - el[k]) / len * 100) : 0}; });
  const tot = segs.reduce((t, s) => t + s.len, 0);
  if (tot < 100) return null;   // קצר מדי: ברזולוציה של 90 מ׳ זה רעש
  return {avg: tot ? Math.round((el[0] - el[el.length - 1]) / tot * 100) : 0, max: Math.max(0, ...segs.map(s => s.pct)), segs};
}
/* --- שיפוע בצבעים (בקשת נדב 8.12.2026): בתוכנית שפותחים ובקו שבוחרים. לא בזמן ניווט ולא במפה הכללית.
   חמש דרגות לפי השיפוע (בלי סימן). סקי: דרגות של מסלולי סקי --- */
const SLOPE_STEPS = [10, 20, 30, 40], SLOPE_COLORS = ['#FFE0B2', '#FFB74D', '#FB8C00', '#E64A19', '#7F1D1D'];   // סולם אחד, מבהיר לכהה: כתום, שאין במפה (צהוב = רכבל, סגול = תוכנית)
const SLOPE_NAMES = ['מישורי', 'קל', 'בינוני', 'תלול', 'תלול מאוד'];
function slopeBand(pct) { const a = Math.abs(pct); let i = 0; while (i < SLOPE_STEPS.length && a >= SLOPE_STEPS[i]) i++; return i; }
/** גובה בנקודה על קו, מפרופיל הגובה שלו (אותן נקודות דגימה כמו slopeProfile). אין גובה: null */
function elevOn(x, p) {
  if (!x || !x.g || x.g.length < 2) return null;
  if (!x._z) {
    const n = x.g.length, idx = n <= 12 ? x.g.map((_, i) => i) : Array.from({length: 12}, (_, i) => Math.round(i * (n - 1) / 11));
    const z = x.p && x.p.length === idx.length ? x.p : x.e ? [x.e[0], x.e[1]] : null, at = z === x.p ? idx : [0, n - 1];
    let acc = 0, k = 0; const al = [];
    for (let i = 0; i < n && z; i++) { if (i) acc += dist(x.g[i - 1], x.g[i]); if (i === at[k]) { al.push(acc); k++; } }
    x._z = z ? {al, z} : {none: true};
  }
  if (x._z.none) return null;
  const a = nearOnLine(x.g, p[0], p[1]).along, {al, z} = x._z;
  let k = 0; while (k < al.length - 2 && al[k + 1] < a) k++;
  const f = al[k + 1] > al[k] ? clamp((a - al[k]) / (al[k + 1] - al[k]), 0, 1) : 0;
  return z[k] + (z[k + 1] - z[k]) * f;
}
/** שיפוע לאורך מסלול (רשימת קשתות), בכיוון הנסיעה: קטעים של בערך step מ׳ {g, len, pct}. חיובי = עלייה. רכבל/הליכה: pct null */
function routeSlopes(G, eids, step) {
  step = step || 120;
  const out = []; let cur = null;
  const close = () => { if (cur && cur.g.length > 1) { cur.pct = !cur.flat && cur.z0 != null && cur.z1 != null && cur.len >= 30 ? Math.round((cur.z1 - cur.z0) / cur.len * 1000) / 10 : null; out.push(cur); } cur = null; };
  for (const i of eids || []) {
    const e = G.edges[i], x = e.el && G.el(e.el), flat = !x || !!x.t || e.kind !== 'piste';
    if (cur && cur.flat !== flat) close();
    e.g.forEach((p, k) => {
      if (!cur) { cur = {g: [p], len: 0, flat, z0: flat ? null : elevOn(x, p), z1: null}; return; }
      if (k === 0) return;
      cur.len += dist(cur.g[cur.g.length - 1], p); cur.g.push(p);
      if (!flat) cur.z1 = elevOn(x, p);
      if (cur.len >= step) { const last = p, z = cur.z1; close(); cur = {g: [last], len: 0, flat, z0: z, z1: null}; }
    });
  }
  if (cur && cur.len >= 30) close();
  return out;
}
/** תקציר: העלייה והירידה התלולות ביותר (אחוזים, מקטעים של step) */
function slopeSum(segs) {
  const v = segs.filter(s => s.pct != null && s.len >= 60).map(s => s.pct);
  return {up: Math.max(0, ...v), down: Math.max(0, ...v.map(x => -x)), n: v.length};
}
/** כמה בולט קטע לפי השיפוע שלו: 0 (מישורי) עד 1 (40% ומעלה). המסלול נשאר בצבע הרמה שלו, ורק העוצמה והעובי משתנים */
const slopeLevel = pct => clamp((pct - 5) / 35, 0, 1);
/** שם לשיפוע: עדין, בינוני, תלול, תלול מאוד */
const slopeName = pct => pct < 12 ? 'עדין' : pct < 25 ? 'בינוני' : pct < 40 ? 'תלול' : 'תלול מאוד';
function splitLine(g, along) {
  const ky = 111320;
  let acc = 0;
  for (let i = 0; i < g.length - 1; i++) {
    const kx = 111320 * Math.cos(g[i][0] * Math.PI / 180), L = Math.hypot((g[i + 1][1] - g[i][1]) * kx, (g[i + 1][0] - g[i][0]) * ky);
    if (acc + L >= along) {
      const f = L ? clamp((along - acc) / L, 0, 1) : 0, p = [g[i][0] + (g[i + 1][0] - g[i][0]) * f, g[i][1] + (g[i + 1][1] - g[i][1]) * f];
      return [[...g.slice(0, i + 1), p], [p, ...g.slice(i + 1)]];
    }
    acc += L;
  }
  return [g.slice(), [g[g.length - 1]]];
}
/** שכבות הבולטות בניווט (בקשת נדב 6.12.2026): done = מה שכבר עשיתי (גם החלק שעברתי בקטע הנוכחי), cur = השלב שאני בו עכשיו,
    next = השלב הבא, later = כל השאר. k = הקשת שאני עליה, along = כמה מטרים עברתי בה. split: {e, before, after} קווי lat/lon של הקשת הנוכחית */
function navTiers(G, eids, k, along) {
  const out = {done: [], cur: [], next: [], later: [], split: null};
  if (!eids.length) return out;
  k = clamp(k || 0, 0, eids.length - 1);
  const stp = steps(G, eids), stepOf = [];
  stp.forEach((s, j) => s.edges.forEach(() => stepOf.push(j)));
  const si = stepOf[k];
  eids.forEach((e, idx) => {
    if (idx < k) out.done.push(e);
    else if (idx === k) { const [before, after] = splitLine(G.edges[e].g, along || 0); out.split = {e, before, after}; }
    else (stepOf[idx] === si ? out.cur : stepOf[idx] === si + 1 ? out.next : out.later).push(e);
  });
  return out;
}

/* --- ניווט כמו וויז (בקשת נדב 8.12.2026): הפנייה הקרובה, החץ, המרחק והפנייה שאחריה.
   סקי: כל צומת עם מסלול או רכבל אחר הוא "פנייה", גם כשנשארים באותו מסלול (חץ ישר ואותו מספר).
   אופניים: רק פנייה פיזית בצומת (זווית של 35° ומעלה), לא כל מעבר בין קטעים --- */
/** כיוון בין שתי נקודות, במעלות מהצפון עם כיוון השעון */
function bearing(a, b) { const k = Math.cos(a[0] * Math.PI / 180); return (Math.atan2((b[1] - a[1]) * k, b[0] - a[0]) * 180 / Math.PI + 360) % 360; }
/** הפרש כיוונים ב-(-180, 180]: חיובי = ימינה */
const turnDelta = (h0, h1) => { let d = ((h1 - h0) % 360 + 360) % 360; return d > 180 ? d - 360 : d; };
/** הקו של קשת בכיוון הנסיעה (מהצומת from), גם כשהקו נשמר הפוך */
function edgeLine(G, e) { const n = G.nodes[e.from], g = e.g; return dist([n.lat, n.lon], g[0]) <= dist([n.lat, n.lon], g[g.length - 1]) ? g : g.slice().reverse(); }
/** נקודה במרחק m מתחילת קו */
function pointAlong(g, m) { let acc = 0; for (let i = 1; i < g.length; i++) { const L = dist(g[i - 1], g[i]); if (acc + L >= m) { const f = L ? (m - acc) / L : 0; return [g[i - 1][0] + (g[i][0] - g[i - 1][0]) * f, g[i - 1][1] + (g[i][1] - g[i - 1][1]) * f]; } acc += L; } return g[g.length - 1]; }
/** כיוון היציאה מתחילת קו / הכניסה לסופו, לפי m מטרים (לא לפי הנקודה הראשונה, שהיא לפעמים רעש) */
const lineOut = (g, m) => bearing(g[0], pointAlong(g, Math.min(m || 25, lineLen(g) || 1)));
const lineIn = (g, m) => { const r = g.slice().reverse(); return (lineOut(r, m) + 180) % 360; };
/** סוג החץ לפי הזווית */
function turnDir(d) { const a = Math.abs(d); return a < 25 ? 'straight' : a > 150 ? 'uturn' : (a < 60 ? 'slight-' : '') + (d > 0 ? 'right' : 'left'); }
/** הפניות לאורך מסלול: [{k, at, kind: 'turn'|'lift'|'walk'|'arrive', dir, el, same, delta}]. at = מרחק מתחילת המסלול */
function navManeuvers(G, eids, o) {
  o = Object.assign({junctions: true, minTurn: 35, merge: 20}, o || {});
  const out = [], real = e => e && !e.dead && e.kind !== 'walk';
  let at = 0, lastEl = null;
  for (let k = 0; k < eids.length; k++) {
    const e = G.edges[eids[k]];
    if (k === 0) { lastEl = e.kind === 'walk' ? null : e.el; at += e.len; continue; }
    const p = G.edges[eids[k - 1]], n = G.nodes[e.from];
    const delta = turnDelta(lineIn(edgeLine(G, p)), lineOut(edgeLine(G, e))), change = e.el !== p.el;
    const others = [...n.in, ...n.out].map(i => G.edges[i]).filter(x => real(x) && x.el !== e.el && x.el !== p.el);
    let m = null;
    if (o.junctions) {
      if (e.kind === 'walk') { if (change && e.len >= 60) m = {kind: 'walk'}; }
      else if (change || others.length) m = {kind: e.kind === 'lift' ? 'lift' : 'turn'};
    } else if (others.length && Math.abs(delta) >= o.minTurn && e.kind !== 'walk') m = {kind: 'turn'};
    if (m) {
      Object.assign(m, {k, at, delta: Math.round(delta), dir: turnDir(delta), el: e.el, same: e.el === lastEl});
      const last = out[out.length - 1];
      if (last && at - last.at < o.merge) { if ((!last.same ? 0 : 1) > (m.same ? 1 : 0) || Math.abs(m.delta) > Math.abs(last.delta) || (m.kind === 'lift' && last.kind !== 'lift')) out[out.length - 1] = Object.assign(m, {at: last.at}); }
      else out.push(m);
    }
    if (e.kind !== 'walk') lastEl = e.el;
    at += e.len;
  }
  out.push({k: eids.length, at, kind: 'arrive', dir: 'arrive', el: null});
  return out;
}
/** ההנחיה הקולית לפנייה, בשתי מילים (בקשת נדב 12.12.2026): "שמאלה ל-16", "ימינה אל עליית הנוער", "ישר לרכבל X". בלי פנייה ובלי שם: null */
const SAY_DIR = {straight: 'ישר', 'slight-right': 'ימינה', right: 'ימינה', 'slight-left': 'שמאלה', left: 'שמאלה', uturn: 'פרסה'};
function navSay(G, m) {
  if (!m || m.kind === 'arrive' || m.kind === 'walk') return null;
  const x = m.el && G.el(m.el), d = SAY_DIR[m.dir] || 'ישר';
  if (m.same && m.dir === 'straight') return null;   // ממשיכים באותו מסלול ישר: אין מה להגיד
  if (m.kind === 'lift' || (x && x.t)) return d + ' לרכבל' + (x && (x.n || x.r) ? ' ' + (x.n || x.r) : '');
  if (x && x.r) return d + ' ל-' + x.r;
  const nm = x && x.n; if (nm) return d + ' אל ' + nm;
  return d === 'ישר' ? null : d;
}
/** הפנייה הקרובה מהמקום שלי (k = קשת, along = מטרים בתוכה): {m, dist, after, gap} */
function navNext(G, eids, mans, k, along) {
  let pos = along || 0; for (let i = 0; i < k && i < eids.length; i++) pos += G.edges[eids[i]].len;
  const j = mans.findIndex(m => m.at > pos + 3);
  if (j < 0) return null;
  const m = mans[j], after = mans[j + 1] || null;
  return {m, dist: Math.max(0, m.at - pos), after, gap: after ? after.at - m.at : null, pos};
}
/** כיוון המסלול במקום שלי (מבט 20 מ׳ קדימה), כדי שהמפה תסתובב לפי הדרך ולא לפי רעש ה-GPS */
function routeHeading(G, eids, k, along) {
  if (!eids.length) return null;
  k = clamp(k || 0, 0, eids.length - 1);
  const g0 = edgeLine(G, G.edges[eids[k]]), a = pointAlong(g0, along || 0);
  let need = (along || 0) + 20, g = g0, i = k;
  while (lineLen(g) < need && i < eids.length - 1) { need -= lineLen(g); g = edgeLine(G, G.edges[eids[++i]]); }
  const b = pointAlong(g, Math.min(need, lineLen(g)));
  return dist(a, b) < 3 ? null : bearing(a, b);
}
/** כיוון התנועה לפי הנקודות האחרונות (20 שניות, לפחות 10 מ׳), או null כשעומדים */
function headingOf(pts, now) {
  const p = pts && pts[pts.length - 1];
  if (!p || now - p.t > 20 * SEC) return null;
  for (let i = pts.length - 2; i >= 0; i--) { const q = pts[i]; if (p.t - q.t > 20 * SEC) break; if (dist([q.lat, q.lon], [p.lat, p.lon]) >= 10) return bearing([q.lat, q.lon], [p.lat, p.lon]); }
  return null;
}

/* --- ניווט בזמן אמת ---
   compiled: תוצאת planCompile/route (edges). st: {k (אינדקס קשת), off (מתי התחלתי לסטות), done: [..]} */
/** כיוון הקשת (בכיוון הנסיעה) בנקודה along מטרים לאורך הקו השמור שלה */
function edgeDirAt(G, e, along) {
  const g = e.g, L = lineLen(g), a = pointAlong(g, Math.max(0, (along || 0) - 10)), b = pointAlong(g, Math.min(L, (along || 0) + 10));
  return (bearing(a, b) + (edgeLine(G, e) === g ? 0 : 180)) % 360;
}
function navStart(compiled) { return {k: 0, off: null, done: [], arrived: false}; }
function navUpdate(G, compiled, st, pos, now, o) {
  // סטייה (18.12.2026, מהרכיבה של נדב באופניים: "אמר אחרי מלא זמן, וכמה פעמים שלא לצורך"): 60 מ׳ במשך 10 שניות (היה 20).
  // חזרה רק כשממש קרוב (70% מהסף), ואחרי חזרה סטייה חדשה רק אחרי זמן כפול. נקודה לא מדויקת מרחיבה את הסף. בסקי הסף נשאר 60 מ׳ (מסלולים רחבים)
  o = Object.assign({offM: 60, offSec: 10, look: 6, joinM: 25, joinStillM: 12, joinDeg: 70}, o || {});
  o.offM = Math.max(o.offM, Math.min(80, (pos.acc || 0) * 1.2));
  st = Object.assign({}, st, {done: [...st.done]});
  const eids = compiled.edges, events = [];
  if (!eids.length) return {st, events, view: null};
  // הכיוון שלי (בקשת נדב 12.12.2026): לפי 20 השניות האחרונות, כדי לא "להצטרף" למסלול כשרק עוברים לידו או נוסעים נגדו
  // קפיצה (מהר מ-40 מ׳/ש׳, למשל מיקום ישן): מתחילים את השביל מחדש
  { const t = (st.trail || []).filter(q => now - q[2] <= 20 * SEC && q[2] <= now), l = t[t.length - 1];
    st.trail = [...(l && dist(l, [pos.lat, pos.lon]) > 40 * Math.max(1, (now - l[2]) / SEC) ? [] : t), [pos.lat, pos.lon, now]]; }
  const myHd = (() => { const p = st.trail[st.trail.length - 1]; for (let i = 0; i < st.trail.length - 1; i++) { const q = st.trail[i]; if (dist(q, p) >= 8) return bearing(q, p); } return null; })();
  // מחפשים מהקשת הנוכחית קדימה (לא חוזרים אחורה), עם טולרנס
  let best = null;
  // לפני ההצטרפות: קטע שהולך נגד הכיוון שלי (תוכנית הלוך-חזור באותו רחוב) נחשב רחוק יותר
  const wrongWay = (k, r) => !st.joined && myHd != null && Math.abs(turnDelta(myHd, edgeDirAt(G, G.edges[eids[k]], r.along))) > o.joinDeg ? 40 : 0;
  for (let k = st.k; k < Math.min(eids.length, st.k + o.look); k++) {
    const r = nearOnLine(G.edges[eids[k]].g, pos.lat, pos.lon); r.dd = r.d + wrongWay(k, r);
    if (!best || r.dd < best.dd - 5) best = Object.assign(r, {k});
  }
  if (best.d > o.offM) {
    // לא קרוב להמשך: אולי אני במקום אחר בתוכנית (התחלתי באמצע, או חזרתי אליה בנקודה אחרת). מחפשים בכל התוכנית, קדימה קודם
    let any = null;
    for (let k = 0; k < eids.length; k++) {
      const r = nearOnLine(G.edges[eids[k]].g, pos.lat, pos.lon);
      if (r.d <= o.offM && (!any || (k >= st.k) > (any.k >= st.k) || ((k >= st.k) === (any.k >= st.k) && r.d < any.d - 5))) any = Object.assign(r, {k});
    }
    if (any) { if (any.k < st.k) st.maxDone = 0; best = any; }
  }
  // הצטרפות ראשונה: קרוב באמת, ובכיוון המסלול. עומד (בלי כיוון) ממש על המסלול: מצטרף "על תנאי",
  // וכשמתחיל לזוז נגד הכיוון חוזרים ל"אל המסלול". עד אז: "אל תחילת המסלול"
  const dirAt = x => turnDelta(myHd, edgeDirAt(G, G.edges[eids[x.k]], x.along));
  if (st.joinStill && myHd != null) { if (Math.abs(dirAt(best)) > 110) st.joined = false; st.joinStill = false; }
  const joinOk = st.joined || (best.d <= o.joinM && (myHd == null ? best.d <= o.joinStillM : Math.abs(dirAt(best)) <= o.joinDeg));
  if (!st.joined && joinOk && myHd == null) st.joinStill = true;
  const off = best.d > (st.offAlerted ? o.offM * 0.7 : o.offM) || !joinOk;
  if (off) best = Object.assign(nearOnLine(G.edges[eids[st.k]].g, pos.lat, pos.lon), {k: st.k});   // בסטייה לא מתקדמים
  else if (best.k > st.k) for (let k = st.k; k < best.k; k++) { if (!st.done.includes(eids[k])) st.done.push(eids[k]); (st.doneK = st.doneK ? [...st.doneK] : []).includes(k) || st.doneK.push(k); }
  st.k = best.k;
  // בדרך להתחלה (תיקון 9.12.2026): עד שמגיעים למסלול בפעם הראשונה זו לא סטייה, אלא "לתחילת המסלול"
  if (!off && !st.joined) { st.joined = true; events.push({type: 'joined'}); }
  if (off && !st.joined) { st.off = null; }
  else if (off) { if (st.off == null) st.off = now; else if (now - st.off >= o.offSec * SEC * (now - (st.backAt || -1e12) < 30 * SEC ? 2 : 1) && !st.offAlerted) { st.offAlerted = true; events.push({type: 'off', d: best.d}); } }
  else { if (st.offAlerted) { events.push({type: 'back'}); st.backAt = now; } st.off = null; st.offAlerted = false; }
  const e = G.edges[eids[st.k]], total = eids.reduce((s, i) => s + G.edges[i].len, 0);
  // ההתקדמות לא יורדת בגלל רעש GPS (רק בסטייה אמיתית היא נעצרת)
  const doneLen = Math.max(st.maxDone || 0, eids.slice(0, st.k).reduce((s, i) => s + G.edges[i].len, 0) + Math.min(best.along, e.len));
  st.maxDone = doneLen;
  const restSec = eids.slice(st.k + 1).reduce((s, i) => s + edgeCost(G, G.edges[i], o), 0) + e.sec * (1 - Math.min(1, best.along / (e.len || 1)));
  if (st.k === eids.length - 1 && e.len - best.along < 30 && !off && !st.arrived) { st.arrived = true; events.push({type: 'arrived'}); }
  const stp = steps(G, eids);
  const si = stp.findIndex(s => s.edges.includes(eids[st.k]));
  return {st, events, view: {cur: stp[si], next: stp[si + 1] || null, stepIdx: si, steps: stp.length, k: st.k, along: off ? 0 : best.along,
    progress: total ? clamp(doneLen / total, 0, 1) : 0, doneLen, total, etaSec: restSec, off, offBy: best.d, approach: off && !st.joined}};
}
/** מתי צריך להתחיל לחזור: לפי "סיום גלישה" בלו"ז ושעת סגירת הרכבלים (ברירת מחדל 16:30).
    מחזיר {deadline, leaveBy, level: 'ok'|'soon'|'now'|'late', last (יום אחרון)} */
function returnAlert(list, now, etaSec, o) {
  o = Object.assign({margin: 15, soon: 20, liftClose: '16:30'}, o || {});
  const day = tripDay(list, now), sl = skiTimeLeft(list, now);
  const close = zonedMs(day, o.liftClose, TZ_IT);
  const deadline = Math.min(sl ? sl.until : close, close);
  const leaveBy = deadline - etaSec * SEC - o.margin * MIN;
  const last = day === TRIP.days[TRIP.days.length - 2];
  const level = now > deadline - etaSec * SEC ? 'late' : now >= leaveBy ? 'now' : now >= leaveBy - o.soon * MIN ? 'soon' : 'ok';
  return {deadline, leaveBy, level, last, text: level === 'ok' ? '' : level === 'soon' ? 'עוד ' + durText(leaveBy - now) + ' צריך להתחיל לחזור'
    : (last ? '⚠️ היום טסים! ' : '') + 'צריך להתחיל לחזור עכשיו'};
}

/* --- מצב פתיחה: לא מניחים שרכבל פתוח בלי מידע ---
   אין מקור פתוח למצב החי של הרכבלים, לכן חברי הקבוצה מסמנים: רשומה {id: '<רכבל>@<יום>', el, day, status, by, t, updatedAt}.
   סימון תקף רק לאותו יום (לפי שעון איטליה), והאחרון מנצח. */
function liftStatus(statusMap, id) { const s = statusMap && statusMap[id]; return s === 'open' || s === 'closed' ? s : 'unknown'; }
function statusMark(el, status, by, now) {
  const day = localParts(now, TZ_IT).date;
  return {id: el + '@' + day, el, day, status, by, t: now, updatedAt: nowIso(now)};
}
/** {רכבל: 'open'|'closed'} מהסימונים של היום בלבד */
function statusMap(records, now) {
  const day = localParts(now, TZ_IT).date, out = {};
  for (const r of live(records)) if (r.day === day && (r.status === 'open' || r.status === 'closed')) out[r.el] = r.status;
  return out;
}
/** אזורים: רק Seiser Alm + Val Gardena בסקי פס המקומי (Val Gardena–Alpe di Siusi), השאר ב-Dolomiti Superski */
function needsSuperski(map, x) { return map.areas[x.a]?.pass !== 'local'; }
/** חיפוש מסלול או רכבל לפי שם או מספר */
function searchMap(map, q, limit) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return [];
  const all = [...map.lifts.map(x => ({x, lift: 1})), ...map.pistes.filter(p => !p.poly).map(x => ({x}))];
  const sc = ({x}) => {
    const r = String(x.r || '').toLowerCase(), n = String(x.n || '').toLowerCase();
    return r === q ? 0 : n === q ? 1 : r.startsWith(q) ? 2 : n.startsWith(q) ? 3 : n.includes(q) ? 4 : 9;
  };
  const seen = new Set();
  return all.map(o => Object.assign(o, {s: sc(o)})).filter(o => o.s < 9).sort((a, b) => a.s - b.s)
    .filter(o => { const k = (o.lift ? 'l' : 'p') + o.x.r + '|' + o.x.n; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, limit || 20).map(o => o.x);
}
/** הקרנה לפיקסלים (Web Mercator) למפה */
function project(lat, lon, z) {
  const s = 256 * 2 ** z, r = Math.PI / 180;
  return [(lon + 180) / 360 * s, (1 - Math.log(Math.tan(lat * r) + 1 / Math.cos(lat * r)) / Math.PI) / 2 * s];
}
function unproject(x, y, z) {
  const s = 256 * 2 ** z, lon = x / s * 360 - 180, n = Math.PI - 2 * Math.PI * y / s;
  return [180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lon];
}
/** איפה לצייר את רקע השטח (שטח.js): המלבן שלו בפיקסלים של ההטלה בזום z */
function terrainRect(T, z) {
  const [s, w, n, e] = T.bbox, a = project(n, w, z), b = project(s, e, z);
  return {x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1]};
}
/** מפה טופוגרפית כשיש רשת (OpenTopoMap). נשמרים במטמון רק אריחים שנצפו; אסור להוריד מראש אזור שלם */
const TOPO = {url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', subs: 'abc', maxZoom: 17,
  credit: 'מפה: © OpenStreetMap, SRTM | סגנון: © OpenTopoMap (CC-BY-SA) | שטח: Terrarium (AWS Open Data)'};
function topoUrl(x, y, z) { return tileUrl('topo', x, y, z); }
/** סגנונות רקע למפה (בקשת נדב 7.12.2026). כולם אריחים חינמיים שנצפים בלבד, בלי הורדה מראש. plain: רק רקע השטח שבאפליקציה, בלי רשת */
const BASEMAPS = {
  topo: {label: 'טופוגרפית', url: TOPO.url, subs: TOPO.subs, maxZoom: 17, alpha: .82, credit: '© OpenStreetMap · OpenTopoMap (CC-BY-SA)'},
  sat: {label: 'לוויין', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 18, alpha: 1, credit: '© OpenStreetMap · Esri, Maxar, Earthstar Geographics'},
  street: {label: 'רחובות', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 18, alpha: .9, credit: '© OpenStreetMap'},
  plain: {label: 'שטח בלבד', url: null, credit: '© OpenStreetMap · Terrarium'},
};
/** הסגנון שנבחר. ברירת המחדל "רחובות" לכולם (בקשת נדב 7.12.2026). מי שכיבה בעבר את "מפה טופוגרפית" (topo: false) מקבל "שטח בלבד" */
function mapStyle(config) { const v = config && config.mapStyle; return BASEMAPS[v] ? v : config && config.topo === false ? 'plain' : 'street'; }
function tileUrl(style, x, y, z) {
  const B = BASEMAPS[style]; if (!B || !B.url) return null;
  return B.url.replace('{s}', B.subs ? B.subs[(x + y) % B.subs.length] : '').replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

/* ---------- הקלטת גלישה ----------
   נקודה: {t ms, lat, lon, alt, acc (דיוק במטרים), spd (מ/ש מה-GPS, לא חובה)}.
   ניקוי ← החלקת גובה ← מהירויות ← סיווג לכל נקודה ← מקטעים ← התאמה למסלול/רכבל ← סטטיסטיקות. */
const KINDS = ['ski', 'lift', 'queue', 'walk', 'rest'];
const KIND_HE = {ski: 'גלישה', lift: 'רכבל', queue: 'המתנה בתור', walk: 'הליכה', rest: 'מנוחה'};
const STATUS_HE = {ski: 'גולש', lift: 'ברכבל', queue: 'בהמתנה', walk: 'הולך', rest: 'במנוחה'};
const TRACK = {maxAcc: 35, maxSpeed: 42, maxVz: 12, maxKmh: 130, stopMs: 0.6, skiMs: 2.2, liftVz: 0.35, skiVz: -0.25,
  minRunDrop: 25, minRunSec: 30, absorbSec: 25, queueM: 120, liftNearM: 30, vertStep: 5, runGap: 120};

/** רק נקודות בתוך האתר שנבחר (bbox + שוליים). ימים של אתר אחר נשמרים בטלפון, אבל לא מוצגים (בקשת נדב 13.12.2026) */
function ptsInBox(points, bbox, pad = 0.03) {
  if (!bbox) return points || [];
  return (points || []).filter(p => p && p.lat >= bbox[0] - pad && p.lat <= bbox[2] + pad && p.lon >= bbox[1] - pad && p.lon <= bbox[3] + pad);
}

function cleanTrack(points) {
  const P = [...(points || [])].filter(p => p && isFinite(p.lat) && isFinite(p.lon) && isFinite(p.t)).sort((a, b) => a.t - b.t);
  const out = [];
  for (let p of P) {
    if (p.acc != null && p.acc > TRACK.maxAcc) continue;
    const q = out[out.length - 1];
    if (q) {
      const dt = (p.t - q.t) / SEC;
      if (dt <= 0) continue;
      if (hav(q.lat, q.lon, p.lat, p.lon) / dt > TRACK.maxSpeed) continue;          // קפיצה לא אפשרית
    }
    out.push(Object.assign({}, p));
  }
  // קפיצת גובה בודדת (שחוזרת מיד) מתוקנת. גובה שנשאר ברמה החדשה הוא אמיתי (למשל אחרי איבוד קליטה)
  for (let i = 1; i < out.length - 1; i++) {
    const a = out[i - 1], p = out[i], b = out[i + 1];
    if (a.alt == null || p.alt == null || b.alt == null) continue;
    const jump = Math.abs(p.alt - a.alt) / ((p.t - a.t) / SEC), back = Math.abs(b.alt - a.alt) / ((b.t - a.t) / SEC);
    if (jump > TRACK.maxVz && back <= TRACK.maxVz) p.alt = (a.alt + b.alt) / 2;
  }
  // גובה מוחלק (חציון 5 ואז ממוצע 5) כדי שקפיצות GPS לא ייספרו כהפרשי גובה
  const alts = out.map(p => p.alt ?? null);
  const med = alts.map((_, i) => { const w = alts.slice(Math.max(0, i - 2), i + 3).filter(a => a != null).sort((a, b) => a - b); return w.length ? w[w.length >> 1] : null; });
  out.forEach((p, i) => { const w = med.slice(Math.max(0, i - 2), i + 3).filter(a => a != null); p.h = w.length ? w.reduce((s, a) => s + a, 0) / w.length : null; });
  return out;
}
/** מהירות אופקית (מ/ש) ומהירות אנכית (מ/ש) לכל נקודה, בחלון זמן */
function kinematics(P) {
  const n = P.length, v = new Array(n).fill(0), vz = new Array(n).fill(0), vn = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let a = i, b = i;
    while (a > 0 && P[i].t - P[a - 1].t <= 6 * SEC) a--;
    while (b < n - 1 && P[b + 1].t - P[i].t <= 6 * SEC) b++;
    if (b === a) { a = Math.max(0, i - 1); b = Math.min(n - 1, i + 1); }
    let d = 0; for (let k = a + 1; k <= b; k++) d += hav(P[k - 1].lat, P[k - 1].lon, P[k].lat, P[k].lon);
    const dt = (P[b].t - P[a].t) / SEC;
    v[i] = dt > 0 ? d / dt : 0;
    let c = i, e = i;
    while (c > 0 && P[i].t - P[c - 1].t <= 15 * SEC) c--;
    while (e < n - 1 && P[e + 1].t - P[i].t <= 15 * SEC) e++;
    const dz = (P[e].h ?? 0) - (P[c].h ?? 0), dtz = (P[e].t - P[c].t) / SEC;
    vz[i] = dtz > 0 ? dz / dtz : 0;
    // תזוזה נטו ב-±10 שניות: בעמידה רעש ה-GPS "מזיז" את הנקודות אבל לא מתרחק
    let f = i, g = i;
    while (f > 0 && P[i].t - P[f - 1].t <= 10 * SEC) f--;
    while (g < n - 1 && P[g + 1].t - P[i].t <= 10 * SEC) g++;
    const dtn = (P[g].t - P[f].t) / SEC;
    vn[i] = dtn > 0 ? hav(P[f].lat, P[f].lon, P[g].lat, P[g].lon) / dtn : 0;
  }
  return {v, vz, vn};
}
/** סיווג כל נקודה. G (לא חובה): קרבה לקו רכבל עוזרת לזהות רכבל, גם בירידה בגונדולה */
function classifyPoints(P, G) {
  const {v, vz, vn} = kinematics(P), T = TRACK;
  const liftNear = P.map(p => {
    if (!G) return null;
    const r = nearestEdge(G, p.lat, p.lon, ['lift'], null, T.liftNearM);
    return r ? G.edges[r.edge].el : null;
  });
  return P.map((p, i) => {
    let k;
    if (vz[i] > T.liftVz && v[i] < 9) k = 'lift';
    else if (liftNear[i] && vz[i] > 0.15 && vn[i] > 0.8 && v[i] < 9) k = 'lift';                    // מעלית איטית (צלחת, T)
    else if (vn[i] < 0.35 && Math.abs(vz[i]) < 0.2) k = 'rest';
    else if (liftNear[i] && v[i] > 2.5 && v[i] < 9 && vz[i] < -0.4 && G.el(liftNear[i])?.both) k = 'lift';   // ירידה ברכבל (כמו 83 למטה)
    else if (v[i] >= T.skiMs && vz[i] < -0.05) k = 'ski';
    else if (v[i] >= T.skiMs * 2) k = 'ski';
    else if (v[i] < T.stopMs) k = 'rest';
    else k = 'walk';
    return {k, v: v[i], vz: vz[i], vn: vn[i], lift: liftNear[i]};
  });
}
/** מקטעים: רצפים של אותו סוג. קטעים קצרים נבלעים בשכנים, ותור מזוהה לפני רכבל */
function segmentTrack(P, C) {   // C: הסיווג לכל נקודה
  let S = [];
  C.forEach((c, i) => {
    const s = S[S.length - 1];
    if (s && s.k === c.k) s.b = i; else S.push({k: c.k, a: i, b: i});
  });
  const dur = s => (P[s.b].t - P[s.a].t) / SEC;
  // בליעה: קטע קצר בין שני קטעים זהים, או קטע קצרצר
  for (let pass = 0; pass < 3; pass++) {
    const out = [];
    for (let j = 0; j < S.length; j++) {
      const s = S[j], prev = out[out.length - 1], next = S[j + 1];
      const short = dur(s) < TRACK.absorbSec && s.k !== 'lift';
      if (short && prev && next && prev.k === next.k) { prev.b = next.b; j++; continue; }
      if (short && prev && s.k !== 'ski') { prev.b = s.b; continue; }
      if (prev && prev.k === s.k) { prev.b = s.b; continue; }
      out.push(Object.assign({}, s));
    }
    S = out;
  }
  // חיבור הקצוות: כל מקטע מתחיל בנקודה האחרונה של הקודם
  S.forEach((s, j) => { if (j) s.a0 = S[j - 1].b; });
  // ירידה קטנה מדי היא לא ירידה (נשארת "גלישה" אבל לא נספרת כירידה); רכבל קצר בלי טיפוס = הליכה
  for (const s of S) {
    const drop = (P[s.a].h ?? 0) - (P[s.b].h ?? 0);
    s.run = s.k === 'ski' && drop >= TRACK.minRunDrop && dur(s) >= TRACK.minRunSec;
    if (s.k === 'lift' && Math.abs(drop) < 30 && dur(s) < 60) s.k = 'walk';
  }
  // ירידה ברכבל אמיתית: רוב הנקודות לאורך אותו רכבל דו-כיווני, לפחות דקה. אחרת זו גלישה ליד קו רכבל
  if (C) for (const s of S) {
    if (s.k !== 'lift' || (P[s.b].h ?? 0) >= (P[s.a].h ?? 0)) continue;
    const ids = C.slice(s.a, s.b + 1).map(c => c.lift), top = ids.filter(Boolean).sort((a, b) => ids.filter(x => x === b).length - ids.filter(x => x === a).length)[0];
    if (!top || ids.filter(x => x === top).length < 0.8 * ids.length || dur(s) < 60) { s.k = 'ski'; s.run = (P[s.a].h - P[s.b].h) >= TRACK.minRunDrop && dur(s) >= TRACK.minRunSec; }
  }
  for (let j = S.length - 1; j > 0; j--) if (S[j].k === S[j - 1].k && S[j].k !== 'lift') { S[j - 1].b = S[j].b; S[j - 1].run = S[j - 1].run || S[j].run; S.splice(j, 1); }
  // תור: עצירה/הליכה איטית שמיד אחריה רכבל, ליד תחילת הרכבל
  for (let j = 0; j < S.length - 1; j++) {
    const s = S[j], n = S[j + 1];
    if ((s.k === 'rest' || s.k === 'walk') && n.k === 'lift') {
      const p = P[s.b], q = P[n.a];
      if (hav(p.lat, p.lon, q.lat, q.lon) <= TRACK.queueM && dur(s) <= 30 * 60) s.k = 'queue';
    }
  }
  return S;
}
/** התאמת מקטע למסלול/רכבל: האלמנט שהכי הרבה נקודות שלו קרובות (עד 40 מ׳), וגם כל האלמנטים לפי הסדר (ירידה שעוברת כמה מסלולים) */
function matchSegment(G, P, s) {
  if (!G || (s.k !== 'ski' && s.k !== 'lift')) return {el: null, els: []};
  const kinds = s.k === 'ski' ? ['piste'] : ['lift'];
  const votes = new Map(), seq = [], a = s.a0 ?? s.a, step = Math.max(1, Math.floor((s.b - a) / 40));
  for (let i = a; i <= s.b; i += step) {
    const r = nearestEdge(G, P[i].lat, P[i].lon, kinds, null, 40);
    if (r) {
      const el = G.edges[r.edge].el;
      votes.set(el, (votes.get(el) || 0) + 1);
      if (seq[seq.length - 1] !== el) seq.push(el);
    }
  }
  let best = null, bv = 0;
  for (const [el, c] of votes) if (c > bv) { bv = c; best = el; }
  // רצף נקי: רק מה שקיבל לפחות 2 קולות, בלי כפילויות צמודות
  const els = seq.filter(el => votes.get(el) >= 2).filter((el, i, A) => A[i - 1] !== el);
  return {el: best, els: [...new Set(els)]};
}
/** מהירות (קמ"ש) בנקודה i: מה-GPS (מינימום של 3 נקודות ברצף, נגד קפיצות), או מהמרחק בחלון של 4 שניות */
function pointKmh(P, i, lo) {
  if (P[i].spd != null && P[i - 1]?.spd != null && P[i + 1]?.spd != null) return kmh(Math.min(P[i - 1].spd, P[i].spd, P[i + 1].spd));
  let a = i - 1; while (a > (lo ?? 0) && P[i].t - P[a].t < 4 * SEC) a--;
  const dt = (P[i].t - P[a].t) / SEC;
  if (dt < 3) return null;
  let d = 0; for (let k = a + 1; k <= i; k++) d += hav(P[k - 1].lat, P[k - 1].lon, P[k].lat, P[k].lon);
  return kmh(d / dt);
}
/** ניתוח יום: מקטעים מותאמים + סטטיסטיקות. overrides: תיקונים ידניים {[t של תחילת מקטע]: {k, el}} */
function analyzeDay(points, G, overrides) {
  const P = cleanTrack(points);
  if (P.length < 2) return {points: P, segs: [], stats: emptyStats()};
  const C = classifyPoints(P, G);
  const S = segmentTrack(P, C);
  for (const s of S) {
    s.t0 = P[s.a0 ?? s.a].t; s.t1 = P[s.b].t;
    const m = matchSegment(G, P, s);
    s.el = m.el; s.els = m.els;
    const ov = overrides && overrides[s.t0];
    if (ov) {
      if (ov.k) { s.k = ov.k; s.run = ov.k === 'ski'; }
      if (ov.el !== undefined) { s.el = ov.el; s.els = ov.el ? [ov.el] : []; }
      s.fixed = true;
    }
  }
  return {points: P, segs: S, stats: dayStats(P, S, C, G)};
}
function emptyStats() {
  return {total: 0, time: {ski: 0, lift: 0, queue: 0, walk: 0, rest: 0}, skiPct: 0,
    speed: {cur: 0, avg: 0, max: {kmh: 0, t: null, lat: null, lon: null, el: null}},
    dist: {ski: 0, lift: 0, total: 0}, alt: {cur: null, max: null, min: null}, vert: {down: 0, up: 0},
    runs: 0, liftRides: 0, pistes: 0, lifts: 0, longest: null, topPiste: null, byDiff: {}, runList: []};
}
/** חישוב כל הנתונים של יום (או של כמה ימים יחד) */
function dayStats(P, S, C, G) {
  const st = emptyStats();
  if (!P.length) return st;
  st.total = P[P.length - 1].t - P[0].t;
  const segLen = s => { let d = 0; for (let i = (s.a0 ?? s.a) + 1; i <= s.b; i++) d += hav(P[i - 1].lat, P[i - 1].lon, P[i].lat, P[i].lon); return d; };
  for (const s of S) {
    const ms = P[s.b].t - P[s.a0 ?? s.a].t;
    st.time[s.k] = (st.time[s.k] || 0) + ms;
    const L = segLen(s);
    if (s.k === 'ski') st.dist.ski += L;
    if (s.k === 'lift') st.dist.lift += L;
    st.dist.total += L;
  }
  st.skiPct = st.total ? st.time.ski / st.total : 0;
  st.speed.avg = st.time.ski ? kmh(st.dist.ski / (st.time.ski / SEC)) : 0;
  // מהירות שיא: רק בגלישה ובנקודות מדויקות. עדיף המהירות של ה-GPS עצמו (דופלר, spd), כשהיא נשמרת 3 נקודות ברצף;
  // אחרת לפי המרחק בחלון של 4 שניות לפחות (רעש במיקום מנפח מהירות בחלון קצר)
  for (const s of S) {
    if (s.k !== 'ski') continue;
    for (let i = (s.a0 ?? s.a) + 1; i <= s.b; i++) {
      if ((P[i].acc ?? 0) > 20) continue;
      const v = pointKmh(P, i, s.a0 ?? s.a);
      if (v != null && v <= TRACK.maxKmh && v > st.speed.max.kmh) st.speed.max = {kmh: v, t: P[i].t, lat: P[i].lat, lon: P[i].lon, el: s.el || null};
    }
  }
  st.speed.cur = C && C.length ? kmh(C[C.length - 1].v) : 0;
  // גובה והפרשי גובה (עם סף, כדי שרעש לא יצטבר)
  const hs = P.map(p => p.h).filter(h => h != null);
  if (hs.length) {
    st.alt = {cur: Math.round(hs[hs.length - 1]), max: Math.round(Math.max(...hs)), min: Math.round(Math.min(...hs))};
    let ref = hs[0];
    for (const h of hs) { const dh = h - ref; if (dh >= TRACK.vertStep) { st.vert.up += dh; ref = h; } else if (dh <= -TRACK.vertStep) { st.vert.down -= dh; ref = h; } }
  }
  // ירידות: כל הגלישה בין שני רכבלים (הליכה/עצירה קצרה באמצע לא מפצלת)
  const runs = runGroups(P, S).map(g => runInfo(P, g, G));
  st.runList = runs;
  st.runs = runs.length;
  st.liftRides = S.filter(s => s.k === 'lift').length;
  st.pistes = new Set(runs.flatMap(r => r.els)).size;
  st.lifts = new Set(S.filter(s => s.k === 'lift').map(s => s.el).filter(Boolean)).size;
  st.longest = runs.reduce((m, r) => !m || r.dist > m.dist ? r : m, null);
  const cnt = new Map(); for (const r of runs) if (r.el) cnt.set(r.el, (cnt.get(r.el) || 0) + 1);
  let top = null; for (const [el, c] of cnt) if (!top || c > top.count) top = {el, count: c};
  st.topPiste = top;
  for (const r of runs) { const d = r.d || 'unknown'; st.byDiff[d] = (st.byDiff[d] || 0) + r.dist; }
  return st;
}
/** קבוצות ירידה: מקטעי גלישה ברצף, עם הליכה/עצירה של עד runGap שניות ביניהם. רכבל, תור או עצירה ארוכה מפרידים.
    מסמן s.run בכל מקטע גלישה (מספר הקבוצה, או false אם הקבוצה קטנה מדי) ומחזיר [{a0, b, segs, el, els}] */
function runGroups(P, S) {
  const groups = [];
  let cur = null, gap = [];
  const close = () => {
    if (cur) {
      const ski = cur.segs.filter(s => s.k === 'ski');
      const drop = (P[cur.a0].h ?? 0) - Math.min(...ski.map(s => P[s.b].h ?? 0));
      const sec = ski.reduce((t, s) => t + (P[s.b].t - P[s.a0 ?? s.a].t) / SEC, 0);
      const okRun = drop >= TRACK.minRunDrop && sec >= TRACK.minRunSec;
      for (const s of ski) s.run = okRun ? groups.length + 1 : false;
      if (okRun) {
        const w = new Map();
        for (const s of ski) if (s.el) w.set(s.el, (w.get(s.el) || 0) + (P[s.b].t - P[s.a0 ?? s.a].t));
        let el = null, bw = 0; for (const [k, v] of w) if (v > bw) { bw = v; el = k; }
        groups.push({k: 'ski', a0: cur.a0, a: cur.a0, b: cur.b, segs: ski, el, els: [...new Set(ski.flatMap(s => s.els && s.els.length ? s.els : s.el ? [s.el] : []))]});
      }
    }
    cur = null; gap = [];
  };
  for (const s of S) {
    const d = (P[s.b].t - P[s.a0 ?? s.a].t) / SEC;
    if (s.k === 'ski') {
      if (cur) { cur.segs.push(...gap, s); cur.b = s.b; gap = []; }
      else cur = {a0: s.a0 ?? s.a, b: s.b, segs: [s]};
    } else if (cur && (s.k === 'walk' || s.k === 'rest') && d <= TRACK.runGap) gap.push(s);
    else close();
  }
  close();
  return groups;
}
/** ירידה אחת (קבוצה או מקטע): שם, זמנים, מרחק, מהירויות, הפרש גובה, ונקודות לגרף ולמפה */
function runInfo(P, s, G) {
  const a = s.a0 ?? s.a, pts = P.slice(a, s.b + 1);
  let d = 0, vmax = 0;
  const series = [];
  for (let i = 0; i < pts.length; i++) {
    if (i) d += hav(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon);
    const pv = i ? pointKmh(pts, i, 0) : null, v = pv ?? (series.length ? series[series.length - 1].kmh : 0);
    if (pv != null && v <= TRACK.maxKmh && (pts[i].acc ?? 0) <= 20) vmax = Math.max(vmax, v);
    series.push({t: pts[i].t, d, kmh: Math.min(v, TRACK.maxKmh), h: pts[i].h, lat: pts[i].lat, lon: pts[i].lon});
  }
  const x = s.el && G ? G.el(s.el) : null;
  const sec = (pts[pts.length - 1].t - pts[0].t) / SEC;
  return {el: s.el || null, els: s.els || (s.el ? [s.el] : []), name: x ? elName(x) : 'ירידה', d: x?.d || null, t0: pts[0].t, t1: pts[pts.length - 1].t, sec,
    dist: d, avg: sec ? kmh(d / sec) : 0, max: vmax, drop: (pts[0].h ?? 0) - (pts[pts.length - 1].h ?? 0), series};
}
/** הנקודה בירידה/ביום שהכי קרובה לרגע t (לחיצה על גרף ← מיקום במפה) */
function pointAt(series, t) {
  let lo = 0, hi = series.length - 1;
  if (hi < 0) return null;
  while (lo < hi) { const m = (lo + hi) >> 1; if (series[m].t < t) lo = m + 1; else hi = m; }
  return lo > 0 && Math.abs(series[lo - 1].t - t) < Math.abs(series[lo].t - t) ? series[lo - 1] : series[lo];
}
/** מיקום משוער ברגע t (שחזור יום בהנפשה) */
function replayAt(P, t) {
  if (!P.length) return null;
  if (t <= P[0].t) return P[0];
  if (t >= P[P.length - 1].t) return P[P.length - 1];
  let lo = 0, hi = P.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; }
  const a = P[lo], b = P[hi], f = (t - a.t) / (b.t - a.t);
  return {t, lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, h: a.h != null && b.h != null ? a.h + (b.h - a.h) * f : null};
}
/** סדרות לגרפים (עד n נקודות): זמן, מהירות, גובה, סוג */
function daySeries(P, S, C, n) {
  const kindAt = new Array(P.length);
  S.forEach(s => { for (let i = s.a0 ?? s.a; i <= s.b; i++) kindAt[i] = s.k; });
  const step = Math.max(1, Math.ceil(P.length / (n || 600)));
  const out = [];
  for (let i = 0; i < P.length; i += step) out.push({t: P[i].t, kmh: C ? Math.min(kmh(C[i].v), TRACK.maxKmh) : 0, h: P[i].h, k: kindAt[i], lat: P[i].lat, lon: P[i].lon});
  return out;
}
/** חלוקת הזמן לגרף עוגה: [{k, ms, pct}] */
function timeSplit(stats) {
  const tot = KINDS.reduce((s, k) => s + (stats.time[k] || 0), 0);
  return KINDS.map(k => ({k, name: KIND_HE[k], ms: stats.time[k] || 0, pct: tot ? (stats.time[k] || 0) / tot : 0}));
}
/** מפת מהירויות: חלוקת המסלול לקטעים צבועים לפי מהירות. רכבלים בנפרד */
const SPEED_BANDS = [[0, 15, '#4caf50'], [15, 30, '#cddc39'], [30, 45, '#ffc107'], [45, 60, '#ff7043'], [60, 999, '#d50000']];
const speedColor = v => (SPEED_BANDS.find(([a, b]) => v >= a && v < b) || SPEED_BANDS[0])[2];
function speedLines(P, S, C) {
  const out = [];
  for (const s of S) {
    let cur = null;
    for (let i = (s.a0 ?? s.a); i <= s.b; i++) {
      const color = s.k === 'lift' ? 'lift' : s.k === 'ski' ? speedColor(kmh(C[i].v)) : 'other';
      if (!cur || cur.color !== color || cur.k !== s.k) { if (cur) cur.g.push([P[i].lat, P[i].lon]); cur = {k: s.k, color, g: []}; out.push(cur); }
      cur.g.push([P[i].lat, P[i].lon]);
    }
  }
  return out.filter(l => l.g.length > 1);
}
/** סיכום של כמה ימים (החופשה כולה), לפי סטטיסטיקות של ימים */
function sumStats(list) {
  const st = emptyStats();
  for (const d of list.filter(Boolean)) {
    st.total += d.total;
    for (const k of KINDS) st.time[k] += d.time[k] || 0;
    st.dist.ski += d.dist.ski; st.dist.lift += d.dist.lift; st.dist.total += d.dist.total;
    st.vert.down += d.vert.down; st.vert.up += d.vert.up;
    st.runs += d.runs; st.liftRides += d.liftRides;
    if (d.speed.max.kmh > st.speed.max.kmh) st.speed.max = d.speed.max;
    if (d.alt.max != null) st.alt.max = Math.max(st.alt.max ?? -Infinity, d.alt.max);
    if (d.alt.min != null) st.alt.min = Math.min(st.alt.min ?? Infinity, d.alt.min);
    if (d.longest && (!st.longest || d.longest.dist > st.longest.dist)) st.longest = d.longest;
    for (const [k, v] of Object.entries(d.byDiff || {})) st.byDiff[k] = (st.byDiff[k] || 0) + v;
    st.runList.push(...(d.runList || []));
  }
  st.skiPct = st.total ? st.time.ski / st.total : 0;
  st.speed.avg = st.time.ski ? kmh(st.dist.ski / (st.time.ski / SEC)) : 0;
  st.pistes = new Set(st.runList.flatMap(r => r.els || [])).size;
  const cnt = new Map(); for (const r of st.runList) if (r.el) cnt.set(r.el, (cnt.get(r.el) || 0) + 1);
  let top = null; for (const [el, c] of cnt) if (!top || c > top.count) top = {el, count: c};
  st.topPiste = top;
  return st;
}
/** השוואת ימים: שורה לכל יום עם הנתונים העיקריים */
function compareDays(days) {
  return Object.entries(days).sort().map(([day, s]) => ({day, total: s.total, ski: s.time.ski, dist: s.dist.ski, runs: s.runs,
    down: s.vert.down, max: s.speed.max.kmh, avg: s.speed.avg, pistes: s.pistes}));
}
/** סטטיסטיקה קומפקטית לשיתוף בקבוצה (בלי נקודות) */
function shareStats(st, cov) {
  return {total: st.total, ski: st.time.ski, lift: st.time.lift, dist: Math.round(st.dist.ski), runs: st.runs, rides: st.liftRides,
    down: Math.round(st.vert.down), up: Math.round(st.vert.up), pistes: st.pistes, lifts: st.lifts, max: Math.round(st.speed.max.kmh * 10) / 10,
    avg: Math.round(st.speed.avg * 10) / 10, cov: cov ? Math.round(cov.pct.all * 1000) / 10 : null, covLocal: cov ? Math.round(cov.pct.local * 1000) / 10 : null,
    seen: cov ? Object.keys(cov.count) : [],
    // להשוואה בקבוצה (9.12.2026): זמנים נוספים, רכבלים, הגלישה הארוכה, גובה, וגלישות לפי צבע
    queue: st.time.queue || 0, walk: st.time.walk || 0, rest: st.time.rest || 0, liftDist: Math.round(st.dist.lift || 0),
    longest: Math.round(st.longest?.dist || 0), altMax: st.alt?.max ?? null,
    rg: (st.runList || []).filter(r => r.d === 'novice').length, rb: (st.runList || []).filter(r => r.d === 'easy').length,
    rr: (st.runList || []).filter(r => r.d === 'intermediate').length, rk: (st.runList || []).filter(r => r.d === 'advanced' || r.d === 'expert').length};
}
/** כיסוי האתר: באילו מסלולים ורכבלים הייתי, כמה פעמים, ואחוזים (מקומי / כל האזורים) */
function coverage(map, segsByDay) {
  const count = {}, lifts = {};
  for (const segs of Object.values(segsByDay || {})) for (const s of segs || []) {
    if (!s.el && !(s.els || []).length) continue;
    if (s.k === 'ski' && s.run) for (const el of (s.els && s.els.length ? s.els : [s.el])) count[el] = (count[el] || 0) + 1;
    if (s.k === 'lift') lifts[s.el] = (lifts[s.el] || 0) + 1;
  }
  const pistes = map.pistes.filter(p => !p.poly && p.d !== 'freeride' && p.d !== 'connection' && p.a !== 'other');
  const local = pistes.filter(p => map.areas[p.a]?.pass === 'local');
  const pctOf = L => { const tot = L.reduce((s, p) => s + p.len, 0); return tot ? L.filter(p => count[p.id]).reduce((s, p) => s + p.len, 0) / tot : 0; };
  return {count, lifts, pct: {local: pctOf(local), all: pctOf(pistes)},
    byArea: Object.fromEntries(Object.keys(map.areas).map(a => [a, pctOf(pistes.filter(p => p.a === a))])),
    unskied: pistes.filter(p => !count[p.id]).map(p => p.id)};
}
/** ייצוא GPX */
function gpx(points, name) {
  const esc = s => String(s).replace(/[<>&"]/g, c => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;'}[c]));
  const pts = (points || []).map(p => `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${p.alt != null ? `<ele>${(+p.alt).toFixed(1)}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time></trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="טיול סקי" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${esc(name || 'יום גלישה')}</name><trkseg>\n${pts}\n</trkseg></trk>\n</gpx>\n`;
}
/** שמירה קומפקטית של נקודות (הפרשים במספרים שלמים): ~6 פעמים קטן מ-JSON רגיל */
function packTrack(points) {
  const o = {v: 1, t: [], la: [], lo: [], al: [], ac: []};
  let pt = 0, pla = 0, plo = 0, pal = 0;
  for (const p of points) {
    const t = Math.round(p.t / 100), la = Math.round(p.lat * 1e5), lo = Math.round(p.lon * 1e5), al = p.alt == null ? null : Math.round(p.alt);
    o.t.push(t - pt); o.la.push(la - pla); o.lo.push(lo - plo); o.al.push(al == null ? null : al - pal); o.ac.push(p.acc == null ? null : Math.round(p.acc));
    pt = t; pla = la; plo = lo; if (al != null) pal = al;
  }
  return o;
}
function unpackTrack(o) {
  const out = [];
  let t = 0, la = 0, lo = 0, al = 0;
  for (let i = 0; i < (o?.t || []).length; i++) {
    t += o.t[i]; la += o.la[i]; lo += o.lo[i];
    const p = {t: t * 100, lat: la / 1e5, lon: lo / 1e5};
    if (o.al[i] != null) { al += o.al[i]; p.alt = al; }
    if (o.ac[i] != null) p.acc = o.ac[i];
    out.push(p);
  }
  return out;
}
/** סטטוס חי מהנקודות האחרונות (לשיתוף מיקום) */
function liveStatus(points, G) {
  const P = cleanTrack((points || []).slice(-40));
  if (P.length < 3) return 'rest';
  const C = classifyPoints(P, G), last = C.slice(-5).map(c => c.k);
  const k = KINDS.find(x => last.filter(y => y === x).length >= 3) || last[last.length - 1];
  if ((k === 'rest' || k === 'walk') && G) {
    const p = P[P.length - 1], r = nearestEdge(G, p.lat, p.lon, ['lift'], null, TRACK.queueM);
    if (r && G.edges[r.edge].from != null) {
      const e = G.edges[r.edge], bottom = G.nodes[e.from];
      if (hav(p.lat, p.lon, bottom.lat, bottom.lon) < TRACK.queueM && !e.rev) return 'queue';
    }
  }
  return k;
}

/* ---------- קבוצה ומיקום ----------
   מבנה הענן (כמו הרשימות המשותפות בניהול שיגרה): groups/{gid}/<col>/{id} = {j, u, by}.
   collections: sched (לו"ז משותף), plans (תוכניות גלישה), loc (מיקום חי, מסמך לכל משתמש), stats (נתוני גלישה ליום),
   meet (נקודות מפגש), msgs (הודעות מהירות), profile (שם ותמונה), lifts (סימוני פתוח/סגור של היום). */
const CL_COLS = ['sched', 'plans', 'loc', 'stats', 'meet', 'msgs', 'profile', 'lifts'];
const QUICK_MSGS = ['חכו לי', 'אני בדרך', 'בואו ניפגש כאן', 'אני ברכבל', 'הפסקה', 'הכול בסדר'];
/** מתי לשלוח מיקום (מ-6.12.2026, לפי תוספת האפיון): כל 10 שניות בתנועה, דקה בעמידה, מיד אחרי מעבר של 150 מ׳ או שינוי סטטוס.
    התדירות נקבעת לפי גודל הקבוצה (locRuleFor) כדי להישאר במכסה החינמית של Firebase:
    20 אלף כתיבות ו-50 אלף קריאות ביום. כל כתיבה נקראת אצל כל שאר החברים. חלק מהמכסה נשאר לשאר הנתונים.
    דגימת ה-GPS להקלטה (כל 1–2 שניות) נפרדת לגמרי מהשליחה לחברים. */
const LOC_RULE = {moving: 10, still: 60, jump: 150, moveM: 25, minSec: 5, hours: 8, writes: 12000, reads: 30000};
function locRuleFor(people) {
  const n = Math.max(1, people || 1), r = Object.assign({}, LOC_RULE), day = r.hours * 3600;
  const need = Math.max(n * day / r.writes, n * (n - 1) * day / r.reads);
  r.moving = Math.max(LOC_RULE.moving, Math.ceil(need / 5) * 5);
  r.still = Math.max(LOC_RULE.still, r.moving * 4);
  return r;
}
function locShouldSend(last, cur, now, rule) {
  const R = rule || LOC_RULE;
  if (!last) return true;
  const dt = (now - last.t) / SEC, d = hav(last.lat, last.lon, cur.lat, cur.lon);
  if (dt < R.minSec) return false;
  if (cur.st && cur.st !== last.st) return true;
  if (d >= R.jump) return true;
  return dt >= (d >= R.moveM ? R.moving : R.still);
}
/** כמה כתיבות וקריאות ביום לפי הכלל, בהערכה גסה (לבדיקת מכסה) */
function locWritesPerDay(people, hours) { return Math.round(people * hours * 3600 / locRuleFor(people).moving); }
function locReadsPerDay(people, hours) { return locWritesPerDay(people, hours) * Math.max(0, people - 1); }
/** המיקום שנשלח: {uid, lat, lon, alt, st, el, bat, t} (סוללה רק באישור) */
function locPayload(me, pos, st, G, allowBattery, battery) {
  const w = G ? whereAmI(G, pos.lat, pos.lon) : null;
  return {uid: me, lat: Math.round(pos.lat * 1e5) / 1e5, lon: Math.round(pos.lon * 1e5) / 1e5, alt: pos.alt != null ? Math.round(pos.alt) : null,
    st: st || 'rest', el: w ? w.el : '', bat: allowBattery && battery != null ? Math.round(battery * 100) : null, t: pos.t};
}
/** כרטיס חבר: מרחק, זמן הגעה משוער, גובה, סטטוס, מתי עודכן, סוללה, איפה */
function friendView(G, me, f, now) {
  const d = me ? hav(me.lat, me.lon, f.lat, f.lon) : null;
  let eta = null;
  if (G && me) {
    const a = nearestNode(G, me.lat, me.lon, true), b = nearestNode(G, f.lat, f.lon);
    const r = a && b && route(G, a.id, b.id);
    eta = r ? r.sec + (a.d + b.d) / 0.8 : null;
  }
  const age = now - f.t, x = G && f.el ? G.el(f.el) : null;
  return {d, eta, alt: f.alt, st: f.st, stName: STATUS_HE[f.st] || '', age, stale: age > 5 * MIN, ageText: durText(age),
    where: x ? elName(x) : '', bat: f.bat};
}
/** נקודת מפגש: הצומת שבו הכי מאוחר שמגיע מגיע הכי מוקדם (minimax), עם זמני הגעה לכל אחד */
function meetPoint(G, people, o) {
  const starts = people.map(p => nearestNode(G, p.lat, p.lon, true)).filter(Boolean);
  if (!starts.length) return null;
  const runs = starts.map(s => dijkstra(G, s.id, o).D);
  let best = null;
  for (let v = 0; v < G.nodes.length; v++) {
    let worst = 0;
    for (const D of runs) { if (!isFinite(D[v])) { worst = Infinity; break; } worst = Math.max(worst, D[v]); }
    if (worst < (best ? best.sec : Infinity)) best = {node: v, sec: worst};
  }
  if (!best) return null;
  const n = G.nodes[best.node], w = whereAmI(G, n.lat, n.lon);
  return {lat: n.lat, lon: n.lon, node: best.node, sec: best.sec, each: runs.map(D => D[best.node]), name: w ? w.name : ''};
}
/** "חבור לחבר": מסלול אליו, או לנקודת מפגש אם יותר מהר לשניים */
function joinFriend(G, me, f, o) {
  const a = nearestNode(G, me.lat, me.lon, true), b = nearestNode(G, f.lat, f.lon);
  const direct = a && b && route(G, a.id, b.id, o);
  const mp = meetPoint(G, [me, f], o);
  if (mp && (!direct || mp.sec < direct.sec * 0.7)) {
    const r = route(G, a.id, mp.node, o);
    return Object.assign(r || {}, {mode: 'meet', meet: mp});
  }
  return direct && Object.assign(direct, {mode: 'direct'});
}
/** הגיע לנקודת המפגש? */
const arrived = (pos, meet, r) => !!(pos && meet && hav(pos.lat, pos.lon, meet.lat, meet.lon) <= (r || 50));
/** לוח קבוצתי: דירוג לפי מדד. מהירות שיא לא מדורגת (נתון אישי) */
const BOARD_METRICS = {dist: 'מרחק גלישה', ski: 'זמן גלישה נטו', total: 'זמן באתר', runs: 'ירידות', rides: 'רכבלים',
  down: 'הפרש גובה', pistes: 'מסלולים שונים', cov: 'כיסוי האתר'};
function groupBoard(members, metric) {
  return members.filter(m => m.stats).map(m => ({uid: m.uid, name: m.name, pic: m.pic, v: m.stats[metric] ?? 0}))
    .sort((a, b) => b.v - a.v).map((r, i) => Object.assign(r, {rank: i + 1}));
}
/** השוואה בקבוצה (בקשת נדב 9.12.2026): כל חבר לתקופה (יום אחד, או כל החופשה כש-day ריק). מהירות ממוצעת = מרחק / זמן גלישה נטו */
// u: יחידה (t זמן, km, m, kmh, pct, n מספר, n1 עשרוני). low: פחות = טוב יותר (🏆 לנמוך). none: בלי 🏆
const CMP_METRICS = [
  {k: 'avg', n: 'מהירות ממוצעת', g: '⚡ מהירות', u: 'kmh'}, {k: 'max', n: 'מהירות שיא', g: '⚡ מהירות', u: 'kmh'},
  {k: 'dist', n: 'מרחק גלישה', g: '⛷️ גלישה', u: 'km'}, {k: 'runs', n: 'גלישות (ירידות)', g: '⛷️ גלישה', u: 'n'},
  {k: 'down', n: 'ירידה מצטברת בגובה', g: '⛷️ גלישה', u: 'm'}, {k: 'ski', n: 'זמן גלישה נטו', g: '⛷️ גלישה', u: 't'},
  {k: 'longest', n: 'הגלישה הארוכה', g: '⛷️ גלישה', u: 'km'}, {k: 'runLen', n: 'אורך גלישה ממוצע', g: '⛷️ גלישה', u: 'km'},
  {k: 'vpr', n: 'ירידה בגובה לגלישה', g: '⛷️ גלישה', u: 'm'}, {k: 'rph', n: 'גלישות לשעה', g: '⛷️ גלישה', u: 'n1'},
  {k: 'skiPct', n: 'אחוז גלישה מהזמן באתר', g: '⛷️ גלישה', u: 'pct'}, {k: 'pistes', n: 'מסלולים שונים', g: '⛷️ גלישה', u: 'n'},
  {k: 'cov', n: 'כיסוי האתר', g: '⛷️ גלישה', u: 'pct'}, {k: 'altMax', n: 'הנקודה הכי גבוהה', g: '⛷️ גלישה', u: 'm'},
  {k: 'lift', n: 'זמן ברכבלים', g: '🚡 רכבלים ותורים', u: 't', none: true}, {k: 'rides', n: 'נסיעות ברכבל', g: '🚡 רכבלים ותורים', u: 'n'},
  {k: 'lifts', n: 'רכבלים שונים', g: '🚡 רכבלים ותורים', u: 'n'}, {k: 'liftDist', n: 'מרחק ברכבלים', g: '🚡 רכבלים ותורים', u: 'km'},
  {k: 'up', n: 'עלייה בגובה', g: '🚡 רכבלים ותורים', u: 'm'}, {k: 'queue', n: 'זמן בתורים', g: '🚡 רכבלים ותורים', u: 't', low: true},
  {k: 'total', n: 'זמן באתר', g: '⏱️ זמנים', u: 't'}, {k: 'rest', n: 'זמן מנוחה', g: '⏱️ זמנים', u: 't', none: true}, {k: 'walk', n: 'זמן הליכה', g: '⏱️ זמנים', u: 't', none: true},
  {k: 'rg', n: 'גלישות בירוק', g: '🎨 לפי צבע', u: 'n', c: 'novice'}, {k: 'rb', n: 'גלישות בכחול', g: '🎨 לפי צבע', u: 'n', c: 'easy'},
  {k: 'rr', n: 'גלישות באדום', g: '🎨 לפי צבע', u: 'n', c: 'intermediate'}, {k: 'rk', n: 'גלישות בשחור', g: '🎨 לפי צבע', u: 'n', c: 'advanced'},
  {k: 'pg', n: 'מסלולים ירוקים שונים', g: '🎨 לפי צבע', u: 'n', c: 'novice'}, {k: 'pb', n: 'מסלולים כחולים שונים', g: '🎨 לפי צבע', u: 'n', c: 'easy'},
  {k: 'pr', n: 'מסלולים אדומים שונים', g: '🎨 לפי צבע', u: 'n', c: 'intermediate'}, {k: 'pk', n: 'מסלולים שחורים שונים', g: '🎨 לפי צבע', u: 'n', c: 'advanced'}];
const CMP_SUM = ['queue', 'walk', 'rest', 'liftDist', 'rg', 'rb', 'rr', 'rk', 'lifts'], CMP_MAX = ['longest', 'altMax', 'cov'];
/** diffOf(id): צבע המסלול (מהמפה), כדי לספור מסלולים שונים לפי צבע. נתון שאף רשומה לא שלחה (גרסה ישנה) = null */
function groupCompare(members, recs, day, diffOf) {
  return members.map(m => {
    const r = (recs || []).filter(x => x && !x.deleted && x.uid === m.uid && (!day || x.day === day));
    if (!r.length) return Object.assign({}, m, {stats: null, days: 0});
    const s = sumShared(r), has = k => r.some(x => x[k] != null);
    for (const k of CMP_SUM) s[k] = has(k) ? r.reduce((t, x) => t + (x[k] || 0), 0) : null;
    for (const k of CMP_MAX) s[k] = has(k) ? Math.max(...r.map(x => x[k] ?? -Infinity)) : null;
    if (!has('lifts')) s.lifts = null; else s.lifts = Math.max(...r.map(x => x.lifts || 0));
    s.avg = s.ski > 0 ? Math.round(s.dist / 1000 / (s.ski / 3600e3) * 10) / 10 : 0;
    s.runLen = s.runs ? s.dist / s.runs : 0;
    s.vpr = s.runs ? s.down / s.runs : 0;
    s.rph = s.total > 0 ? Math.round(s.runs / (s.total / 3600e3) * 10) / 10 : 0;
    s.skiPct = s.total > 0 ? Math.round(s.ski / s.total * 100) : 0;
    const by = {novice: 'pg', easy: 'pb', intermediate: 'pr', advanced: 'pk', expert: 'pk'};
    for (const k of ['pg', 'pb', 'pr', 'pk']) s[k] = diffOf ? 0 : null;
    if (diffOf) for (const id of s.seen) { const k = by[diffOf(id)]; if (k) s[k]++; }
    return Object.assign({}, m, {stats: s, days: new Set(r.map(x => x.day)).size});
  });
}
const groupDays = recs => [...new Set((recs || []).filter(x => x && !x.deleted && x.day).map(x => x.day))].sort();
/** לפי ימים: לכל חבר ערך לכל יום (null = לא גלש או לא שיתף באותו יום) */
function groupSeries(members, recs, metric) {
  const days = groupDays(recs);
  return {days, rows: members.map(m => ({uid: m.uid, name: m.name, v: days.map(d => { const c = groupCompare([m], recs, d)[0]; return c.stats ? (c.stats[metric] ?? 0) : null; })}))};
}
/** סכימה של נתוני חבר לכמה ימים (מצטבר בחופשה) */
function sumShared(list) {
  const o = {total: 0, ski: 0, lift: 0, dist: 0, runs: 0, rides: 0, down: 0, up: 0, max: 0, seen: []};
  for (const s of list.filter(Boolean)) {
    for (const k of ['total', 'ski', 'lift', 'dist', 'runs', 'rides', 'down', 'up']) o[k] += s[k] || 0;
    o.max = Math.max(o.max, s.max || 0); o.seen.push(...(s.seen || []));
  }
  o.seen = [...new Set(o.seen)]; o.pistes = o.seen.length;
  return o;
}

/* ---------- תוספת לאפיון (6.12.2026): ניהול תוכניות, מזג אוויר, שמות בעברית, הגדרות סקי, סיכום הטיול ---------- */

/* --- תוכניות גלישה: יצירה, שם, שכפול, סדר תצוגה, מחיקה. הסדר (ord) קובע גם את פס הלשוניות במסך המסלולים --- */
function plansSorted(list) { return live(list).sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0) || String(a.name).localeCompare(b.name, 'he')); }
function planNew(list, name, by, now) {
  const ord = Math.max(0, ...live(list).map(p => p.ord ?? 0)) + 1;
  return {id: uid(), name: (name || '').trim() || 'תוכנית ' + ord, day: '', els: [], ord, by: by || '', updatedAt: nowIso(now)};
}
function planRename(p, name, now) { return Object.assign({}, p, {name: (name || '').trim() || p.name, updatedAt: nowIso(now)}); }
/** עותק מיד אחרי המקור. מחזיר את כל הרשומות שהשתנו (העותק ראשון) */
function planDuplicate(list, id, now) {
  const L = plansSorted(list), i = L.findIndex(p => p.id === id);
  if (i < 0) return [];
  const src = L[i], at = nowIso(now);
  const copy = Object.assign({}, src, {id: uid(), name: src.name + ' (עותק)', ord: (src.ord ?? 0) + 1, day: '', els: [...(src.els || [])], updatedAt: at});
  const moved = L.slice(i + 1).map(p => Object.assign({}, p, {ord: (p.ord ?? 0) + 1, updatedAt: at}));
  return [copy, ...moved];
}
/** הזזה בסדר התצוגה: dir = -1 למעלה, 1 למטה, או toPos = מקום חדש (מ-1). מחזיר רשומות שהשתנו */
function planMove(list, id, dir, now, toPos) {
  const L = plansSorted(list), i = L.findIndex(p => p.id === id);
  if (i < 0) return [];
  const j = toPos != null ? clamp(toPos - 1, 0, L.length - 1) : clamp(i + dir, 0, L.length - 1);
  if (i === j) return [];
  const [x] = L.splice(i, 1); L.splice(j, 0, x);
  const at = nowIso(now);
  return L.map((p, k) => p.ord === k + 1 ? null : Object.assign({}, p, {ord: k + 1, updatedAt: at})).filter(Boolean);
}
function planRemove(p, now) { return Object.assign({}, p, {deleted: true, updatedAt: nowIso(now)}); }
/** פס הלשוניות במסך המסלולים: "מפה" ואחריה התוכניות בסדר שנקבע */
function mapTabs(plans) { return [{id: 'map', name: 'מפה'}, ...plansSorted(plans).map(p => ({id: p.id, name: p.name, day: p.day}))]; }
/** סיכום לכרטיס התוכנית: אזור, מרחק, ירידה מצטברת, זמן, רכבלים, האם מעגלית */
function planSummary(G, plan, o) {
  const c = planCompile(G, plan.els || [], o);
  let down = 0;
  const areas = new Map();
  for (const i of c.edges) {
    const e = G.edges[i], x = e.el && G.el(e.el);
    if (!x) continue;
    areas.set(x.a, (areas.get(x.a) || 0) + e.len);
    if (e.kind === 'piste' && !e.rev && x.e && x.len) down += Math.max(0, (x.e[0] - x.e[1]) * e.len / x.len);
  }
  const top = [...areas].filter(([a]) => G.map.areas[a]).sort((a, b) => b[1] - a[1]).map(([a]) => G.map.areas[a].name);
  const n = c.edges.length, first = n ? G.edges[c.edges[0]].from : null, last = n ? G.edges[c.edges[n - 1]].to : null;
  // מעגלית: הקטע האחרון עובר ליד נקודת ההתחלה (עד 150 מ׳ או הליכה קצרה). המסלול האחרון נגלש עד סופו, ולכן בודקים את כל הצמתים שלו
  const lastLeg = c.legs.length ? c.legs[c.legs.length - 1].edges : [];
  const near = v => v === first || hav(G.nodes[first].lat, G.nodes[first].lon, G.nodes[v].lat, G.nodes[v].lon) < 150 || !!walkTo(G, v, [first]);
  const loop = n > 1 && [last, ...lastLeg.map(i => G.edges[i].from)].some(near);
  return {valid: c.valid, problems: c.problems, dist: c.dist, ski: c.skiDist, down: Math.round(down), sec: c.sec, lifts: c.lifts.length,
    pistes: new Set(c.legs.filter(l => !G.el(l.el)?.t).map(l => l.el)).size, areas: top, area: top[0] || '', loop,
    superski: (plan.els || []).some(el => G.el(el) && needsSuperski(G.map, G.el(el)))};
}
/** כמה מהתוכנית בוצע ביום מוקלט: חלק מהאורך של האלמנטים שעברתי בהם (מ-segs של analyzeDay) */
function planCompletion(G, plan, analysis) {
  const done = new Set((analysis?.segs || []).flatMap(s => s.els || (s.el ? [s.el] : [])));
  let all = 0, got = 0;
  for (const el of new Set(plan.els || [])) { const x = G.el(el); if (!x) continue; const L = x.len || 1; all += L; if (done.has(el)) got += L; }
  const pct = all ? got / all : 0;
  return {pct, done: pct >= 0.8};
}

/* --- מזג אוויר: Open-Meteo (בלי מפתח, בלי פרטים אישיים). תחזית יש עד 16 יום קדימה, ולכן מבקשים רק ימי טיול שבטווח --- */
const WEATHER_AT = {lat: 46.54, lon: 11.63, elevation: 2000};   // Seiser Alm, בגובה הגלישה
const WMO = {0: ['☀️', 'בהיר'], 1: ['🌤️', 'בהיר ברובו'], 2: ['⛅', 'מעונן חלקית'], 3: ['☁️', 'מעונן'], 45: ['🌫️', 'ערפל'], 48: ['🌫️', 'ערפל קפוא'],
  51: ['🌦️', 'טפטוף'], 53: ['🌦️', 'טפטוף'], 55: ['🌧️', 'טפטוף'], 56: ['🌧️', 'טפטוף קפוא'], 57: ['🌧️', 'טפטוף קפוא'],
  61: ['🌧️', 'גשם קל'], 63: ['🌧️', 'גשם'], 65: ['🌧️', 'גשם חזק'], 66: ['🌧️', 'גשם קפוא'], 67: ['🌧️', 'גשם קפוא'],
  71: ['🌨️', 'שלג קל'], 73: ['🌨️', 'שלג'], 75: ['❄️', 'שלג כבד'], 77: ['🌨️', 'פתיתי שלג'], 80: ['🌦️', 'ממטרים'], 81: ['🌧️', 'ממטרים'],
  82: ['🌧️', 'ממטרים חזקים'], 85: ['🌨️', 'ממטרי שלג'], 86: ['❄️', 'ממטרי שלג כבדים'], 95: ['⛈️', 'סופת רעמים'], 96: ['⛈️', 'סופת רעמים'], 99: ['⛈️', 'סופת רעמים']};
const COMPASS = ['צפוני', 'צפון-מזרחי', 'מזרחי', 'דרום-מזרחי', 'דרומי', 'דרום-מערבי', 'מערבי', 'צפון-מערבי'];
function compassHe(deg) { return deg == null ? '' : COMPASS[Math.round(((deg % 360) + 360) % 360 / 45) % 8]; }
/** כתובת הבקשה, או null אם אף יום טיול לא בטווח התחזית */
function weatherUrl(now) {
  const today = localParts(now, TZ_IT).date, last = addDays(today, 15);
  const from = TRIP.start > today ? TRIP.start : today, to = TRIP.end < last ? TRIP.end : last;
  if (from > to) return null;
  return 'https://api.open-meteo.com/v1/forecast?latitude=' + WEATHER_AT.lat + '&longitude=' + WEATHER_AT.lon + '&elevation=' + WEATHER_AT.elevation +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,wind_direction_10m_dominant,snowfall_sum' +
    '&current=temperature_2m,weather_code,wind_speed_10m&timezone=Europe%2FRome&start_date=' + from + '&end_date=' + to;
}
/** תנאי הגלישה ביום, לפי שלג, רוח, טמפרטורה ומזג האוויר */
function skiCondition(d) {
  if (d.wind >= 60 || [95, 96, 99].includes(d.code)) return {level: 'bad', text: 'תנאים קשים', sub: 'רכבלים עלולים להיסגר'};
  if (d.snow >= 20) return {level: 'warn', text: 'שלג כבד', sub: 'ראות נמוכה, אולי סגירות'};
  if (d.wind >= 40) return {level: 'warn', text: 'רוח חזקה', sub: 'רכבלים עלולים להיסגר'};
  if (d.snow >= 3) return {level: 'great', text: 'שלג טרי!', sub: 'אבקה על המסלולים'};
  if ([45, 48].includes(d.code)) return {level: 'ok', text: 'ראות מוגבלת', sub: 'ערפל בגובה'};
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(d.code)) return {level: 'warn', text: 'גשם', sub: 'שלג כבד ורטוב'};
  if (d.code <= 1 && d.wind < 25) return {level: 'great', text: 'תנאי סקי מצוינים', sub: d.tmax > 4 ? 'שלג רך אחר הצהריים' : 'מומלץ ליום מלא'};
  if (d.code <= 2) return {level: 'good', text: 'תנאים טובים', sub: 'מתאים לכל המסלולים'};
  return {level: 'ok', text: 'תנאים סבירים', sub: 'ראות בינונית'};
}
/** פירוק התשובה של Open-Meteo: יום לכל תאריך, ומזג האוויר עכשיו */
function weatherParse(j) {
  const d = j && j.daily;
  const days = !d || !d.time ? [] : d.time.map((date, i) => {
    const code = d.weather_code[i], w = WMO[code] || ['🌡️', ''];
    const x = {date, code, icon: w[0], text: w[1], tmin: Math.round(d.temperature_2m_min[i]), tmax: Math.round(d.temperature_2m_max[i]),
      wind: Math.round(d.wind_speed_10m_max[i]), windDir: compassHe(d.wind_direction_10m_dominant[i]), snow: Math.round(d.snowfall_sum[i] || 0)};
    x.ski = skiCondition(x);
    return x;
  });
  const c = j && j.current, cw = c ? WMO[c.weather_code] || ['🌡️', ''] : null;
  const now = c ? {t: Math.round(c.temperature_2m), code: c.weather_code, icon: cw[0], text: cw[1], wind: Math.round(c.wind_speed_10m)} : null;
  return {days, now};
}
/** האם לבקש שוב: אחרי 3 שעות, או כשאין נתונים */
function weatherStale(saved, now) { return !saved || !saved.at || now - saved.at > 3 * HOUR; }

/* --- שמות בשפת המקור + תעתיק עברי קטן מתחת, כשיש --- */
const NAME_HE = {
  'ortisei': 'אורטיסיי', 'st. ulrich': 'אורטיסיי', 'santa cristina': 'סנטה כריסטינה', 's. cristina': 'סנטה כריסטינה', 'selva': 'סלווה',
  'wolkenstein': 'סלווה', 'plan de gralba': 'פלאן דה גרלבה', 'passo gardena': 'מעבר גרדנה', 'passo sella': 'מעבר סלה', 'passo pordoi': 'מעבר פורדוי',
  'passo campolongo': 'מעבר קמפולונגו', 'corvara': 'קורווארה', 'colfosco': 'קולפוסקו', 'la villa': 'לה וילה', 'san cassiano': 'סן קסיאנו',
  'pedraces': 'פדראצ׳ס', 'badia': 'באדיה', 'arabba': 'ערבה', 'canazei': 'קנאזיי', 'campitello': 'קמפיטלו', 'pecol': 'פקול',
  'seceda': 'סצ׳דה', 'ciampinoi': 'צ׳אמפינוי', 'dantercepies': 'דנטרצ׳פיס', 'col raiser': 'קול רייזר', 'colraiser': 'קול רייזר', 'saslong': 'סאסלונג',
  'sassolungo': 'סאסולונגו', 'sella': 'סלה', 'sellaronda': 'סלה רונדה', 'sella ronda': 'סלה רונדה', 'boè': 'בואה', 'porta vescovo': 'פורטה וסקובו',
  'belvedere': 'בלוודרה', 'col rodella': 'קול רודלה', 'piz sorega': 'פיז סורגה', 'piz la ila': 'פיז לה אילה', 'gran risa': 'גראן ריסה',
  'seiser alm': 'אלפה די סיוזי', 'alpe di siusi': 'אלפה די סיוזי', 'seiseralmbahn': 'רכבל סייסר אלם', 'compatsch': 'קומפאץ׳', 'seis': 'סייס',
  'monte pana': 'מונטה פאנה', 'mont seuc': 'מונט סוק', 'mont sëuc': 'מונט סוק', 'saltria': 'סלטריה', 'panorama': 'פנורמה', 'monte piz': 'מונטה פיז',
  'puflatsch': 'פופלאץ׳', 'furnes': 'פורנס', 'fermeda': 'פרמדה', 'cir': 'צ׳יר', 'val gardena': 'ואל גרדנה', 'alta badia': 'אלטה באדיה',
  'val di fassa': 'ואל די פאסה', 'marmolada': 'מרמולדה', 'sochers': 'סוכרס', 'piz seteur': 'פיז סטור', 'col pradat': 'קול פרדט',
  'gardena ronda': 'גרדנה רונדה', 'florian': 'פלוריאן', 'spitzbühl': 'שפיצביל', 'laurin': 'לאורין', 'bamby': 'במבי', 'mezdì': 'מזדי', 'mezdí': 'מזדי',
  'piz pordoi': 'פיז פורדוי', 'sass pordoi': 'סאס פורדוי', 'col de flam': 'קול דה פלאם', 'costabella': 'קוסטבלה', 'ruacia': 'רואצ׳יה',
};
const normName = t => String(t || '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
/** תעתיק עברי לשם (או '' כשאין). שם עם כמה חלקים ("Seceda - Fermeda") מתורגם חלק-חלק, רק אם כל החלקים מוכרים */
function nameHe(name) {
  if (!name) return '';
  const whole = NAME_HE[normName(name)];
  if (whole) return whole;
  const parts = String(name).split(/\s+[-–]\s+|\s*\/\s*/);
  if (parts.length < 2) return '';
  const he = parts.map(p => NAME_HE[normName(p)]);
  return he.every(Boolean) ? he.join(' – ') : '';
}

/* --- הגדרות הסקי (בתוך מסך ההגדרות של התבנית). הערך: D.config[k] ?? def --- */
const SKI_PREFS = [
  {k: 'offline', label: 'ללא אינטרנט', type: 'toggle', def: false, note: 'ה-GPS, המפה, הניווט וההקלטה עובדים כרגיל. לא נשלח ולא מתקבל כלום: בלי שיתוף מיקום, קבוצה, מזג אוויר ומפה טופוגרפית'},
  {k: 'power', label: 'עדכונים בזמן אמת', type: 'choice', def: 'normal', options: [['precise', 'מדויק'], ['normal', 'רגיל'], ['saver', 'חיסכון בסוללה']]},
  {k: 'pass', label: 'סקי פס', type: 'choice', def: 'local', options: [['local', 'Val Gardena – Alpe di Siusi'], ['superski', 'Dolomiti Superski']]},
  {k: 'maxDiff', label: 'רמה מקסימלית בתכנון', type: 'choice', def: 3, options: [[1, 'כחול'], [2, 'אדום'], [3, 'שחור']]},
  {k: 'liftClose', label: 'סגירת רכבלים', type: 'time', def: '16:30'},
  {k: 'returnMargin', label: 'מרווח ביטחון בחזרה (דקות)', type: 'number', def: 15, min: 0, max: 60},
  {k: 'returnSoon', label: 'התראה "להתחיל לחזור" (דקות לפני)', type: 'number', def: 20, min: 5, max: 90},
  {k: 'returnAlerts', label: 'התראות חזרה', type: 'toggle', def: true},
  // סטייה: רטט והקראה בלבד, בלי התראה (בקשת נדב 13.12.2026)
  {k: 'offRoute', label: 'רטט והקראה "סטייה" כשיוצאים מהתוכנית', type: 'toggle', def: true},
  // כמה זמן המסך נשאר דולק כשהאפליקציה פתוחה, מהנגיעה האחרונה (בקשת נדב 13.12.2026). 0 = לפי הטלפון
  {k: 'screenOn', label: '💡 המסך נשאר דולק כשהאפליקציה פתוחה', type: 'choice', def: '0', options: [['0', 'לפי הטלפון'], ['1', 'דקה'], ['5', '5 דק׳'], ['10', '10 דק׳'], ['30', 'חצי שעה'], ['60', 'שעה']]},
  {k: 'track', label: 'הקלטת גלישה אוטומטית', type: 'toggle', def: true},
  {k: 'shareLoc', label: 'שיתוף מיקום עם הקבוצה', type: 'toggle', def: false},
  {k: 'shareBattery', label: 'שיתוף סוללה עם הקבוצה', type: 'toggle', def: false},
  {k: 'shareStats', label: 'שיתוף נתוני גלישה עם הקבוצה', type: 'toggle', def: true},
  // קול (בקשת נדב 8.12.2026): אפשר לכבות הכול, ומה שנאמר הוא מילה אחת
  {k: 'voice', label: '🔊 כל ההקראות (ניווט, סטייה, חזרה, הגעת, שיא, הנחיות). כבוי = שקט לגמרי. המוזיקה רק מונמכת לרגע', type: 'toggle', def: true},
  // הנחיות קוליות בניווט (בקשת נדב 12.12.2026): שתי מילים לפני כל פנייה, אפשר לכבות בנפרד. העוצמה, המהירות וסוג הקול משותפים
  {k: 'navVoice', label: '🧭 הנחיות קוליות בניווט (למשל: "שמאלה ל-16", "ישר לרכבל Ciampinoi")', type: 'toggle', def: true},
  // עוצמה, סוג קול וגובה (בקשת נדב 9.12.2026). עוצמה: 10 שלבים, מלחישה עד חזק. השתקה: 🔇 ליד המחוון
  // מה מתנגן (בקשת נדב 12.12.2026): השיר מספוטיפיי וכו' בפס קטן למעלה, עם הקודם / עצירה / הבא. רק כשמשהו מתנגן
  {k: 'music', label: '🎵 מה מתנגן (ספוטיפיי וכו\') בפס למעלה, עם ⏮ ⏯ ⏭', type: 'toggle', def: true},
  {k: 'voiceVol', label: '🔉 עוצמת הקול', type: 'range', def: 7, min: 1, max: 10},
  {k: 'voiceRate', label: 'מהירות הדיבור', type: 'choice', def: '1.4', options: [['0.9', 'איטי'], ['1.15', 'רגיל'], ['1.4', 'מהיר'], ['1.7', 'מהיר מאוד'], ['2', 'הכי מהיר']]},
  {k: 'voicePitch', label: 'גובה הקול', type: 'choice', def: '1', options: [['0.8', 'נמוך'], ['1', 'רגיל'], ['1.2', 'גבוה']]},
  {k: 'voicePick', label: 'סוג הקול', type: 'voice', def: ''},
  {k: 'warmVoice', label: 'הקראת התרגיל הבא בחימום', type: 'toggle', def: true},
  {k: 'warmBeep', label: 'צפצוף במעבר תרגיל', type: 'toggle', def: true},
  // נקודות במפה מ-OSM (בקשת נדב 8.12.2026): אוכל, שירותים ומים. מזום 14
  {k: 'poiFood', label: '🍽️ מסעדות ובקתות', type: 'toggle', def: true},
  {k: 'poiWc', label: '🚻 שירותים', type: 'toggle', def: true},
  {k: 'poiWater', label: '💧 ברזיות', type: 'toggle', def: true},
  {k: 'mapStyle', label: 'סגנון המפה', type: 'choice', def: 'street', options: [['street', 'רחובות'], ['topo', 'טופוגרפית'], ['sat', 'לוויין'], ['plain', 'שטח בלבד']]},
];
/** איזה סוגי נקודות להציג לפי ההגדרות */
function poiKinds(config) {
  return new Set([['food', 'poiFood'], ['wc', 'poiWc'], ['water', 'poiWater']].filter(([, k]) => skiPref(config, k)).map(([x]) => x));
}
/** עוצמה לפי שלב 1–10: עקומה, כך ש-1 הוא ממש לחישה (3%) ו-10 מלא. אותה נוסחה כמו Speech.volume בטלפון */
const voiceVolume = step => Math.pow(clamp(Math.round(+step || 7), 1, 10) / 10, 1.6);
function skiPref(config, k) { if (k === 'mapStyle') return mapStyle(config); const p = SKI_PREFS.find(x => x.k === k); return config && config[k] != null ? config[k] : p ? p.def : undefined; }
/** רמות עדכון (סוללה). GPS: כל כמה זמן דוגמים ומאיזה מרחק. share: מינימום שניות בין שליחות לחברים (בתנועה/בעמידה).
    בעמידה ממושכת (מעל 3 דקות, למשל בצהריים) ה-GPS מאט לבד. בחיסכון: מהירות שיא פחות מדויקת, וזיהוי רכבלים איטי יותר */
const POWER = {
  precise: {gpsMs: 1000, gpsMinM: 0, stillGpsMs: 5000, share: [10, 60], mapMs: 1000, label: 'מדויק', note: 'GPS כל שנייה, מיקום לחברים כל 10 שניות. הכי מדויק, הכי הרבה סוללה'},
  normal: {gpsMs: 2000, gpsMinM: 0, stillGpsMs: 10000, share: [20, 120], mapMs: 2000, label: 'רגיל', note: 'GPS כל 2 שניות, מיקום לחברים כל 20 שניות'},
  saver: {gpsMs: 5000, gpsMinM: 10, stillGpsMs: 30000, share: [60, 300], mapMs: 5000, label: 'חיסכון בסוללה', note: 'GPS כל 5 שניות, מיקום לחברים כל דקה. מהירות השיא וזיהוי הרכבלים פחות מדויקים'},
};
/** מה מותר ברשת לפי ההגדרות: share, group, weather, topo */
function netAllowed(config, what) {
  if (skiPref(config, 'offline')) return false;
  if (what === 'share') return !!skiPref(config, 'shareLoc');
  if (what === 'topo') return mapStyle(config) !== 'plain';
  return true;
}
/** תוכנית העדכון בפועל: לפי רמת העדכון, גודל הקבוצה (מכסה), עמידה ממושכת ומצב ללא אינטרנט.
    stillSec: כמה שניות עומדים במקום. מחזיר {gpsMs, gpsMinM, mapMs, share: כלל ל-locShouldSend או null} */
function powerPlan(config, groupSize, stillSec) {
  const P = POWER[skiPref(config, 'power')] || POWER.normal, still = (stillSec || 0) > 180;
  let share = null;
  if (netAllowed(config, 'share') && groupSize > 1) {
    const g = locRuleFor(groupSize);
    share = Object.assign({}, g, {moving: Math.max(g.moving, P.share[0]), still: Math.max(g.still, P.share[1])});
  }
  return {gpsMs: still ? P.stillGpsMs : P.gpsMs, gpsMinM: P.gpsMinM, mapMs: still ? Math.max(P.mapMs, 5000) : P.mapMs, share, profile: skiPref(config, 'power')};
}
/** אפשרויות הניתוב מתוך ההגדרות ומצב הרכבלים */
function routeOpts(config, status) {
  return {maxDiff: skiPref(config, 'maxDiff'), pass: skiPref(config, 'pass') === 'local' ? 'local' : undefined, status: status || {}};
}

/* --- נקודת מפגש: אחת פעילה לקבוצה. מופיעה אצל כולם, וסגירת החלון לא מבטלת אותה --- */
function meetMark(pt, name, by, now) {
  return {id: 'meet-' + now, lat: pt.lat, lon: pt.lon, node: pt.node ?? null, name: name || pt.name || 'נקודת מפגש', by, t: now, updatedAt: nowIso(now)};
}
/** המפגש הפעיל: האחרון שלא בוטל, מ-6 השעות האחרונות */
function meetActive(records, now) {
  return live(records).filter(r => r.t && now - r.t < 6 * HOUR).sort((a, b) => b.t - a.t)[0] || null;
}
function meetCancel(r, now) { return Object.assign({}, r, {deleted: true, updatedAt: nowIso(now)}); }

/* --- סיכום הטיול (מסך היסטוריה): ימי גלישה, זמנים, מרחק, תוכניות שבוצעו --- */
function tripSummary(dayStatsMap, completions) {
  const days = Object.entries(dayStatsMap || {}).filter(([, s]) => s && s.time && s.time.ski > 0);
  const sum = sumStats(days.map(([, s]) => s));
  const c = Object.values(completions || {});
  let tripDays = 1; for (let d = TRIP.start; d < TRIP.end; d = addDays(d, 1)) tripDays++;
  return {skiDays: days.length, tripDays, ski: sum.time.ski, total: sum.total, lift: sum.time.lift, dist: sum.dist.ski, down: sum.vert.down,
    runs: sum.runs, plansDone: c.filter(x => x.done).length, plans: c.length, stats: sum};
}

/* ---------- קבצים אישיים (כרטיסי טיסה, אישורי מלון, ביטוח...) ----------
   נשמרים רק בטלפון (NPhone.writeFile ב-docs/קבצים/), ולא עולים לענן ולא לקבוצה (docs לא ב-CL_COLS).
   רשומה: {id, name (השם שנדב נותן), file (שם הקובץ המקורי), path, mime, size, cat, act (פעילות בלו"ז, אופציונלי), note, addedAt, updatedAt} */
const DOC_CATS = [['flight', '✈️', 'טיסות'], ['hotel', '🏨', 'מלונות'], ['car', '🚗', 'רכב'], ['pass', '🎫', 'סקי פס'],
  ['ins', '🛡️', 'ביטוח'], ['id', '🪪', 'דרכונים ותעודות'], ['other', '📄', 'אחר']];
const DOC_MAX = 15 * 1024 * 1024;
const DOC_MIME = {pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain', pkpass: 'application/vnd.apple.pkpass'};
const docExt = name => { const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : 'bin'; };
const docMime = (name, given) => given || DOC_MIME[docExt(name)] || 'application/octet-stream';
const docIsImage = d => /^image\//.test(docMime(d.file || d.name, d.mime));
/** ניחוש קטגוריה משם הקובץ (אפשר לשנות אחר כך) */
function docGuessCat(name) {
  const n = String(name || '').toLowerCase();
  const R = [['flight', /boarding|flight|ticket|itinerary|e-?ticket|elal|el al|wizz|ryanair|easyjet|טיס|כרטיס עליה|כרטיס עלייה|עלייה למטוס/],
    ['hotel', /hotel|booking|reservation|hotels|airbnb|מלון|הזמנה|לינה|דירה/], ['car', /car|rental|hertz|avis|sixt|europcar|rent|רכב|השכרה/],
    ['pass', /ski.?pass|superski|skipass|פס|מנוי/], ['ins', /insur|polic|ביטוח|פוליסה/], ['id', /passport|דרכון|ת\.?ז|תעודת זהות|רישיון|license|visa|ויזה/]];
  return (R.find(([, re]) => re.test(n)) || ['other'])[0];
}
/** שם תצוגה ראשוני מהקובץ: בלי סיומת, קווים תחתונים לרווח */
const docTitle = file => String(file || 'קובץ').replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'קובץ';
/** רשומה חדשה לקובץ שנבחר. path בטלפון לפי מזהה (שמות בעברית או רווחים לא מפריעים) */
function docNew(file, size, mime, now, fields) {
  const id = uid('d-');
  return Object.assign({id, name: docTitle(file), file: String(file || 'קובץ'), path: 'קבצים/' + id + '.' + docExt(file), mime: docMime(file, mime), size: +size || 0,
    cat: docGuessCat(file), act: '', note: '', addedAt: nowIso(now)}, fields || {}, {updatedAt: nowIso(now)});
}
/** שם הקובץ בשיתוף/פתיחה: השם שנדב נתן + הסיומת המקורית */
function docFileName(d) {
  const base = String(d.name || 'קובץ').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'קובץ';
  const ext = docExt(d.file || d.path);
  return base.toLowerCase().endsWith('.' + ext) ? base : base + '.' + ext;
}
/** מה רואים: קבוצות לפי קטגוריה (בסדר DOC_CATS), חיפוש בשם/הערה/קובץ. cat: רק קטגוריה אחת */
function docsView(list, o) {
  o = o || {};
  const q = String(o.q || '').trim().toLowerCase();
  const all = live(list);
  const L = all.filter(d => (!o.cat || d.cat === o.cat) && (!q || [d.name, d.note, d.file].some(x => String(x || '').toLowerCase().includes(q))))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
  const order = DOC_CATS.map(c => c[0]);
  const groups = DOC_CATS.map(([k, icon, name]) => ({k, icon, name, items: L.filter(d => (order.includes(d.cat) ? d.cat : 'other') === k)})).filter(g => g.items.length);
  const counts = Object.fromEntries(DOC_CATS.map(([k]) => [k, all.filter(d => (order.includes(d.cat) ? d.cat : 'other') === k).length]));
  return {groups, count: L.length, total: all.length, counts, size: all.reduce((t, d) => t + (+d.size || 0), 0)};
}
/** קבצים שמקושרים לפעילות בלו"ז (למשל כרטיס הטיסה ליד "המראה") */
const actDocs = (list, actId) => live(list).filter(d => d.act && d.act === actId);
/** גודל קובץ לתצוגה */
function sizeText(b) {
  b = +b || 0;
  return b < 1024 ? b + ' B' : b < 1024 * 1024 ? Math.round(b / 1024) + ' KB' : (b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
}

/* ---------- שיפור זמנים: אותה ירידה כמה פעמים (בקשת נדב, 6.12.2026) ---------- */
/** runs: ירידות מכל הימים ({el, els, name, d, t0, sec, dist, avg, max}).
    ירידה נחשבת "אותה" כשעוברת באותם מסלולים ובאורך דומה (לפחות 85% מהארוכה), כדי שירידה חלקית לא תיראה כשיא.
    מחזיר רק מה שגלשתי לפחות פעמיים: הכי טוב, האחרון, ההפרש מהקודם (שלילי = מהר יותר), והאם האחרון הוא שיא. */
function routeRecords(runs) {
  const by = new Map();
  for (const r of runs || []) {
    if (!r || !(r.sec > 0)) continue;
    const key = (r.els && r.els.length ? r.els : [r.el]).join('>');
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  const out = [];
  for (const [key, list] of by) {
    const maxD = Math.max(...list.map(r => r.dist || 0));
    const L = list.filter(r => !maxD || (r.dist || 0) >= maxD * .85).sort((a, b) => a.t0 - b.t0);
    if (L.length < 2) continue;
    const best = L.reduce((b, r) => r.sec < b.sec ? r : b), last = L[L.length - 1], prev = L[L.length - 2];
    out.push({key, el: last.el, name: last.name, d: last.d, n: L.length, best: {sec: best.sec, t0: best.t0, max: best.max},
      last: {sec: last.sec, t0: last.t0}, diff: last.sec - prev.sec, isBest: best === last, gain: L[0].sec - best.sec});
  }
  return out.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
/** ירידה חדשה: שיא אישי? (לפחות ירידה אחת קודמת באותה ירידה). להודעה אחרי הירידה */
function newRecord(runs, run) {
  const rec = routeRecords([...(runs || []), run]).find(x => x.last.t0 === run.t0);
  if (!rec || !rec.isBest) return null;
  const key = rec.key, maxD = Math.max(run.dist || 0, ...(runs || []).filter(r => (r.els && r.els.length ? r.els : [r.el]).join('>') === key).map(r => r.dist || 0));
  const before = (runs || []).filter(r => r.sec > 0 && (r.els && r.els.length ? r.els : [r.el]).join('>') === key && (r.dist || 0) >= maxD * .85);
  return {name: rec.name, sec: run.sec, by: Math.min(...before.map(r => r.sec)) - run.sec, n: rec.n};
}
/** חיתוך ריבועי מהמרכז (לתמונת פנים): מקור w×h → ריבוע */
/** גזירת תמונת פנים: ריבוע מהתמונה לפי הגדלה z (1 = הצלע הקצרה כולה) ומרכז fx,fy (0..1 מרוחב/גובה). נשאר בתוך התמונה */
function cropRect(w, h, z, fx, fy) {
  const s = Math.min(w, h) / Math.max(1, z || 1);
  return {sx: Math.round(clamp((fx ?? .5) * w - s / 2, 0, w - s)), sy: Math.round(clamp((fy ?? .5) * h - s / 2, 0, h - s)), s: Math.round(s)};
}
/** גזירה חופשית (בקשת נדב 8.12.2026: "לא נותן לצאת מגבולות התמונה"): הגדלה מ-0.5 (התמונה קטנה מהעיגול) עד 5,
    והמרכז זז עד קצה התמונה, כך שאפשר לשים את הפנים בפינה. מה שמחוץ לתמונה נצבע לבן. {sx, sy, s, fx, fy, z} */
function cropFree(w, h, z, fx, fy) {
  z = clamp(z || 1, .5, 5); fx = clamp(fx ?? .5, 0, 1); fy = clamp(fy ?? .5, 0, 1);
  const s = Math.min(w, h) / z;
  return {sx: fx * w - s / 2, sy: fy * h - s / 2, s, fx, fy, z};
}
function squareCrop(w, h) {
  const s = Math.min(w, h);
  return {sx: Math.round((w - s) / 2), sy: Math.round((h - s) / 2), s};
}

return {
  SEC, MIN, HOUR, DAY, pad, clamp, uid, nowIso, mergeById, live, hav, dist, lineLen, nearOnLine, bearing, kmh, durText, clock, kmText,
  TZ_IL, TZ_IT, TZ_NAME, tzOffset, offsetByRule, zonedMs, localParts, addDays, dayTitle, toMin, fromMin, validTime, DAY_NAMES,
  TRIP, RESORT, tripDates, DAY_TITLES, KIND_ICON, KIND_DUR, seedSchedule, dayActs, timed, dayWarnings, tripDay, nowState, skiTimeLeft,
  actUpdate, actMove, actReorder, actAdd, actDuplicate, actCopyToDay, actRemove, actStatus, actReminders, warmFor, daySummaryLine,
  WARM_PLANS, warmPlans, warmTotal, warmStart, warmTick, warmPause, warmResume, warmSkip, warmView, warmCopy, warmMoveEx,
  DIFF, DIFF_NAME, DIFF_COLOR, LIFT_NAME, buildGraph, edgeOk, dijkstra, route, pathInfo, steps, elName, nearestNode, nearestEdge, whereAmI,
  ptsInBox, elChain, entryNodes, walkTo, planCompile, planFill, planAtoB, planLoop, routeHome, navStart, navUpdate, returnAlert, liftStatus, statusMark, statusMap, needsSuperski, searchMap, project, unproject, terrainRect, TOPO, topoUrl, BASEMAPS, mapStyle, tileUrl,
  KINDS, KIND_HE, STATUS_HE, TRACK, cleanTrack, kinematics, classifyPoints, segmentTrack, matchSegment, analyzeDay, dayStats, emptyStats, runGroups, runInfo,
  pointKmh, pointAt, replayAt, daySeries, timeSplit, SPEED_BANDS, speedColor, speedLines, sumStats, compareDays, shareStats, coverage, gpx, packTrack, unpackTrack, liveStatus,
  CL_COLS, QUICK_MSGS, LOC_RULE, locRuleFor, locShouldSend, locWritesPerDay, locReadsPerDay, locPayload, friendView, meetPoint, joinFriend, arrived, BOARD_METRICS, groupBoard, sumShared, CMP_METRICS, groupCompare, groupDays, groupSeries,
  plansSorted, planNew, planRename, planDuplicate, planMove, planRemove, mapTabs, planSummary, planCompletion,
  WEATHER_AT, WMO, compassHe, weatherUrl, skiCondition, weatherParse, weatherStale, NAME_HE, nameHe, SKI_PREFS, skiPref, voiceVolume, routeOpts, POWER, netAllowed, powerPlan,
  meetMark, meetActive, meetCancel, tripSummary,
  DOC_CATS, DOC_MAX, DOC_MIME, docExt, docMime, docIsImage, docGuessCat, docTitle, docNew, docFileName, docsView, actDocs, sizeText,
  planEl, planRange, planRangeStr, pointNode, planDragEnd, clockToMs, trimPoints, dayTrim, planTap, routeTo, planProgress, routePoints, poiKinds,
  cropRect, cropFree, splitLine, navTiers, slopeProfile, slopeLevel, slopeName, bearing, turnDelta, edgeLine, pointAlong, turnDir, navManeuvers, navNext, navSay, routeHeading, edgeDirAt, headingOf, SLOPE_STEPS, SLOPE_COLORS, SLOPE_NAMES, slopeBand, elevOn, routeSlopes, slopeSum, isLinkEdge, linkReach, planSuggest, routeRecords, newRecord, squareCrop,
};
});
