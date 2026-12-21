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
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'bad_json' });
  }
  // צילום ארוחה: לא כותב לגיליון, רק מחזיר הערכה
  if (body.action === 'photo') return json(analyzePhoto(body));

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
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

/* ================================================================
   צילום ארוחה → הערכת קלוריות וחלבון בעזרת Claude.
   המפתח נשמר רק כאן, ב: הגדרות הפרויקט ← Script Properties ← ANTHROPIC_API_KEY.
   הגבלה יומית (ברירת מחדל 40 תמונות ביום לכל המתאמנים יחד), כדי שאף אחד
   לא יוכל לבזבז את הקרדיט. אפשר לשנות עם המאפיין PHOTO_DAILY_LIMIT.
   ================================================================ */
const PHOTO_MODEL = 'claude-opus-5-5';

const PHOTO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['is_food', 'items', 'kcal', 'protein', 'note'],
  properties: {
    is_food: { type: 'boolean' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'grams', 'kcal', 'protein'],
        properties: {
          name: { type: 'string' },
          grams: { type: 'number' },
          kcal: { type: 'number' },
          protein: { type: 'number' }
        }
      }
    },
    kcal: { type: 'number' },
    protein: { type: 'number' },
    note: { type: 'string' }
  }
};

const PHOTO_PROMPT =
  'זו תמונה של ארוחה שמתאמן צילם ביומן התזונה שלו. זהה כל מאכל בצלחת, ' +
  'הערך את הכמות בגרם לפי גודל הצלחת והכלים, והערך קלוריות וחלבון לכל מאכל ' +
  'לפי ערכים ממוצעים. קח בחשבון שמן, רטבים וגבינות שרואים או שסביר שיש בהם. ' +
  'כתוב את שמות המאכלים בעברית, קצר וברור (למשל "חזה עוף בגריל", "אורז לבן"). ' +
  'kcal ו-protein הם הסכום של כל המאכלים. ' +
  'note: משפט אחד קצר בעברית על מה שלא בטוח (למשל "לא ברור אם יש שמן בסלט"), או ריק. ' +
  'אם בתמונה אין אוכל, החזר is_food=false ורשימה ריקה.';

function analyzePhoto(body) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('ANTHROPIC_API_KEY');
  if (!key) return { ok: false, error: 'no_key' };
  if (!body.image || String(body.image).length > 4 * 1024 * 1024) return { ok: false, error: 'bad_image' };

  // הגבלה יומית
  const limit = parseInt(props.getProperty('PHOTO_DAILY_LIMIT') || '40', 10);
  const day = 'photos:' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  const used = parseInt(props.getProperty(day) || '0', 10);
  if (used >= limit) { lock.releaseLock(); return { ok: false, error: 'limit' }; }
  props.setProperty(day, String(used + 1));
  lock.releaseLock();

  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify({
      model: PHOTO_MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: PHOTO_SCHEMA } },
      fallbacks: 'default',
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: body.mime || 'image/jpeg', data: body.image } },
          { type: 'text', text: PHOTO_PROMPT + (body.hint ? '\nהמתאמן כתב: ' + String(body.hint).slice(0, 200) : '') }
        ]
      }]
    })
  });

  const code = res.getResponseCode();
  let data;
  try { data = JSON.parse(res.getContentText()); } catch (err) { data = null; }
  if (code !== 200 || !data) {
    const msg = data && data.error && data.error.message ? data.error.message : 'HTTP ' + code;
    console.error('Claude error ' + code + ': ' + msg);
    return { ok: false, error: code === 401 ? 'bad_key' : (code === 402 || /credit|billing/i.test(msg) ? 'no_credit' : 'api'), detail: msg };
  }
  if (data.stop_reason === 'refusal') return { ok: false, error: 'refusal' };
  if (data.stop_reason === 'max_tokens') return { ok: false, error: 'api', detail: 'max_tokens' };
  const text = (data.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
  let out;
  try { out = JSON.parse(text); } catch (err) { return { ok: false, error: 'api', detail: 'bad output' }; }
  return { ok: true, result: out };
}

// מריצים מהעורך כדי לבדוק שהמפתח עובד (בלי תמונה)
function testKey() {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) throw new Error('אין מפתח. הוסף ANTHROPIC_API_KEY ב-Project Settings ← Script Properties');
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21' },
    payload: JSON.stringify({ model: PHOTO_MODEL, max_tokens: 2000, output_config: { effort: 'low' },
      messages: [{ role: 'user', content: 'ענה במילה אחת: עובד' }] })
  });
  console.log(res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
  SpreadsheetApp.getActive().toast(res.getResponseCode() === 200 ? 'המפתח עובד ✓' : 'שגיאה ' + res.getResponseCode() + ', ראה יומן ביצוע');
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
