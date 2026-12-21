/**
 * ADAM AGAM · קליטת נתונים מאפליקציית המתאמן לגוגל שיטס.
 * מדביקים את הקובץ הזה ב: הרחבות ← Apps Script, בתוך הגיליון.
 * כל מתאמן שולח את הארוחות והאימונים שלו לכאן, ושורה קיימת מתעדכנת לפי המזהה שלה
 * (בלי כפילויות, גם אם אותו דבר נשלח פעמיים).
 */

const TZ = 'Asia/Jerusalem';
const TABS = {
  meals:    { name: 'ארוחות',  headers: ['מזהה', 'מתאמן', 'תאריך', 'שעה', 'מה אכל', 'קלוריות', 'חלבון (ג)', 'עודכן'] },
  workouts: { name: 'אימונים', headers: ['מזהה', 'מתאמן', 'תאריך', 'שעה', 'אימון', 'שבוע', 'כאב בברך', 'הערות', 'תרגילים', 'עודכן'] },
  sets:     { name: 'סטים',    headers: ['מזהה אימון', 'מתאמן', 'תאריך', 'תרגיל', 'סט', 'משקל (ק"ג)', 'חזרות / שניות'] }
};

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const body = JSON.parse(e.postData.contents);
    const client = (body.client && body.client.name) || '';
    (body.events || []).forEach(function (ev) { handle(ev, client); });
    return json({ ok: true, n: (body.events || []).length });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// פתיחה בדפדפן: רק בדיקה שהכתובת עובדת
function doGet() {
  return json({ ok: true, app: 'adam-agam' });
}

// מריצים פעם אחת מהעורך כדי לאשר הרשאות ולבדוק שהכל מוכן
function setup() {
  Object.keys(TABS).forEach(function (k) { tab(k); });
  SpreadsheetApp.getActive().toast('הגיליון מוכן לקבל נתונים ✓');
}

function handle(ev, client) {
  if (!ev || !ev.id) return;
  if (ev.kind === 'meal') {
    if (ev.op === 'delete') return deleteRows('meals', ev.id);
    upsert('meals', ev.id, [ev.id, client, ev.date, ev.time || '', ev.name || '', num(ev.kcal), num(ev.protein), new Date()]);
  }
  if (ev.kind === 'workout') {
    deleteRows('sets', ev.id);
    if (ev.op === 'delete') return deleteRows('workouts', ev.id);
    const d = new Date(ev.date);
    const day = Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
    const time = Utilities.formatDate(d, TZ, 'HH:mm');
    const exercises = ev.exercises || [];
    const summary = exercises.map(function (x) {
      return x.name + ': ' + x.sets.map(function (s) { return setText(x, s); }).join(', ');
    }).join('\n');
    upsert('workouts', ev.id, [ev.id, client, day, time, ev.workoutName || '', ev.week || '', ev.knee, ev.notes || '', summary, new Date()]);
    const rows = [];
    exercises.forEach(function (x) {
      x.sets.forEach(function (s, i) {
        rows.push([ev.id, client, day, x.name, i + 1, x.weighted === false ? '' : num(s.w), num(s.r)]);
      });
    });
    if (rows.length) {
      const sh = tab('sets');
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
  }
}

function setText(x, s) {
  const r = (s.r == null ? '–' : s.r) + (x.unit === 'seconds' ? ' שנ׳' : '');
  if (x.weighted === false) return r;
  return (s.w ? s.w + ' ק״ג' : 'משקל גוף') + ' × ' + r;
}

function tab(key) {
  const ss = SpreadsheetApp.getActive();
  const t = TABS[key];
  let sh = ss.getSheetByName(t.name);
  if (!sh) {
    sh = ss.insertSheet(t.name);
    sh.setRightToLeft(true);
    sh.getRange(1, 1, 1, t.headers.length).setValues([t.headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideColumns(1);
  }
  return sh;
}

function findRows(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  const out = [];
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) out.push(i + 2);
  return out;
}

function upsert(key, id, row) {
  const sh = tab(key);
  const found = findRows(sh, id);
  const target = found.length ? found[0] : sh.getLastRow() + 1;
  sh.getRange(target, 1, 1, row.length).setValues([row]);
}

function deleteRows(key, id) {
  const sh = tab(key);
  findRows(sh, id).reverse().forEach(function (r) { sh.deleteRow(r); });
}

function num(v) {
  const n = parseFloat(v);
  return isNaN(n) ? '' : n;
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
