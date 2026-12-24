/**
 * ADAM AGAM · קליטת נתונים מאפליקציית המתאמן לגוגל שיטס.
 * מדביקים את הקובץ הזה ב: הרחבות ← Apps Script, בתוך הגיליון.
 * כל מתאמן שולח את הארוחות והאימונים שלו לכאן, ושורה קיימת מתעדכנת לפי המזהה שלה
 * (בלי כפילויות, גם אם אותו דבר נשלח פעמיים).
 */

const TZ = 'Asia/Jerusalem';
const TABS = {
  meals:    { name: 'ארוחות',  headers: ['מזהה', 'מתאמן', 'תאריך', 'שעה', 'מה אכל', 'קלוריות', 'חלבון (ג)', 'עודכן'] },
  workouts: { name: 'אימונים', headers: ['מזהה', 'מתאמן', 'תאריך', 'שעה', 'אימון', 'שבוע', 'כאב', 'הערות', 'תרגילים', 'עודכן'] },
  sets:     { name: 'סטים',    headers: ['מזהה אימון', 'מתאמן', 'תאריך', 'תרגיל', 'סט', 'משקל (ק"ג)', 'חזרות / שניות'] },
  checkins: { name: 'צ׳ק-אין', headers: ['מזהה', 'מתאמן', 'תאריך', 'משקל (ק"ג)', 'מותניים (ס"מ)', 'אימונים בשבוע', 'אוכל (1-5)', 'שינה (1-5)', 'מה היה קשה', 'עודכן'] },
  users:    { name: 'מתאמנים', headers: ['מייל', 'שם', 'נרשם', 'פעילות אחרונה', 'אישר תנאים'], showId: true },
  plans:    { name: 'תוכניות', headers: ['מייל', 'עודכן', 'תוכנית (לא לערוך ידנית)'], showId: true },
  backup:   { name: 'גיבוי', headers: ['מזהה', 'מייל', 'סוג', 'נתונים', 'עודכן'], hidden: true }
};
const SERVER_VERSION = 2;
const APP_URL = 'https://adamagamadam-cell.github.io/tomer/';

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'bad_json' });
  }
  if (body.action === 'ping') return json({ ok: true, v: SERVER_VERSION });
  // כניסה עם קוד במייל
  if (body.action === 'login') return json(startLogin(body));
  if (body.action === 'verify') return json(verifyLogin(body));

  // מכאן והלאה רק מי שנכנס עם קוד. השרת קובע מי המתאמן לפי האסימון, ולא לפי מה שהטלפון כותב.
  const email = emailByToken(body.token);
  if (!email) return json({ ok: false, error: 'auth' });
  if (body.action === 'photo') return json(analyzePhoto(body));
  if (body.action === 'plan') return json({ ok: true, plan: readPlan(email) });
  if (body.action === 'restore') return json(restoreData(email));
  if (body.action === 'logout') { PropertiesService.getScriptProperties().deleteProperty(tokenKey(body.token)); return json({ ok: true }); }

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const client = userName(email);
    (body.events || []).slice(0, 100).forEach(function (ev) { handle(ev, client, email); });
    touchUser(email);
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

function handle(ev, client, email) {
  if (!ev || !ev.id) return;
  if (ev.kind === 'consent') return setConsent(email);
  if (ev.kind === 'state') return upsert('backup', 'state:' + email, ['state:' + email, email, 'state', JSON.stringify(ev), new Date()]);
  if (['meal', 'workout', 'checkin'].indexOf(ev.kind) < 0) return;

  // רשומה של מתאמן אחר: לא נוגעים
  const bk = tab('backup');
  const own = findRows(bk, ev.id);
  if (own.length && String(bk.getRange(own[0], 2).getValue()) !== email) return;
  if (ev.op === 'delete') deleteRows('backup', ev.id);
  else upsert('backup', ev.id, [ev.id, email, ev.kind, JSON.stringify(ev).slice(0, 49000), new Date()]);

  if (ev.kind === 'checkin') {
    if (ev.op === 'delete') return deleteRows('checkins', ev.id);
    return upsert('checkins', ev.id, [ev.id, client, ev.date, num(ev.weight), num(ev.waist), num(ev.workouts), num(ev.food), num(ev.sleep), ev.note || '', new Date()]);
  }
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
    upsert('workouts', ev.id, [ev.id, client, day, time, ev.workoutName || '', ev.week || '', ev.knee == null ? (ev.pain ? 'כן: ' + ev.pain : '') : ev.knee, ev.notes || '', summary, new Date()]);
    const rows = [];
    exercises.forEach(function (x) {
      x.sets.forEach(function (s, i) {
        rows.push([ev.id, client, day, x.name, i + 1, x.weighted === false ? '' : num(s.w), num(s.r)]);
      });
    });
    if (rows.length) {
      const sh = tab('sets');
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows.map(safeRow));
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

/* ================================================================
   כניסה: המתאמן כותב שם ומייל, מקבל קוד בן 6 ספרות במייל (נשלח מהג'ימייל
   של המאמן), ואחרי האישור הטלפון זוכר אותו. כל מתאמן מופיע בלשונית "מתאמנים".
   אפשר לשנות שם בלשונית, והשם החדש יופיע בכניסה הבאה.
   ================================================================ */
function normEmail(e) { return String(e || '').trim().toLowerCase(); }

function startLogin(body) {
  const email = normEmail(body.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'bad_email' };
  const cache = CacheService.getScriptCache();
  if (cache.get('wait:' + email)) return { ok: false, error: 'wait' };
  const props = PropertiesService.getScriptProperties();
  const day = 'mails:' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const sent = parseInt(props.getProperty(day) || '0', 10);
  if (sent >= 60) return { ok: false, error: 'limit' };
  props.setProperty(day, String(sent + 1));

  const code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('code:' + email, JSON.stringify({ code: code, tries: 0 }), 600);
  cache.put('wait:' + email, '1', 40);
  try {
    MailApp.sendEmail({
      to: email,
      name: 'ADAM AGAM',
      subject: 'קוד הכניסה שלך: ' + code,
      body: 'הקוד שלך לאפליקציה: ' + code + '\nהקוד בתוקף ל-10 דקות.\n\nADAM AGAM · כל אדם יכול',
      htmlBody: '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px">' +
        '<p>הקוד שלך לאפליקציה:</p>' +
        '<p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#2f7bff">' + code + '</p>' +
        '<p style="color:#666">הקוד בתוקף ל-10 דקות. לא ביקשת? אפשר להתעלם מהמייל.</p>' +
        '<p><b>ADAM AGAM</b> · כל אדם יכול</p></div>'
    });
  } catch (err) {
    console.error('mail failed: ' + err);
    return { ok: false, error: 'mail_failed' };
  }
  return { ok: true };
}

function verifyLogin(body) {
  const email = normEmail(body.email);
  const cache = CacheService.getScriptCache();
  const raw = cache.get('code:' + email);
  if (!raw) return { ok: false, error: 'expired' };
  const entry = JSON.parse(raw);
  if (entry.tries >= 5) return { ok: false, error: 'too_many' };
  if (String(body.code || '').replace(/\D/g, '') !== entry.code) {
    entry.tries++;
    cache.put('code:' + email, JSON.stringify(entry), 600);
    return { ok: false, error: 'bad_code' };
  }
  cache.remove('code:' + email);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = tab('users');
    const found = findRows(sh, email);
    let name = String(body.name || '').trim().slice(0, 40);
    if (found.length) {
      const row = sh.getRange(found[0], 1, 1, 4).getValues()[0];
      if (row[1]) name = String(row[1]);       // השם שבגיליון קובע
      sh.getRange(found[0], 2, 1, 3).setValues([safeRow([name, row[2] || new Date(), new Date()])]);
    } else {
      sh.appendRow(safeRow([email, name, new Date(), new Date()]));
    }
    const token = Utilities.getUuid() + Utilities.getUuid();
    PropertiesService.getScriptProperties().setProperty(tokenKey(token), email);
    return { ok: true, name: name, token: token };
  } finally {
    lock.releaseLock();
  }
}

// עדכון "פעילות אחרונה" כשמגיעים נתונים מהמתאמן
function touchUser(email) {
  const sh = tab('users');
  const found = findRows(sh, normEmail(email));
  if (found.length) sh.getRange(found[0], 4).setValue(new Date());
}

// מריצים פעם אחת מהעורך כדי לאשר שליחת מיילים
function authorizeEmail() {
  const left = MailApp.getRemainingDailyQuota();
  console.log('מיילים שנשארו היום: ' + left);
  tab('users');
  SpreadsheetApp.getActive().toast('שליחת מיילים מאושרת ✓ (נשארו ' + left + ' היום)');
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
    if (t.hidden) sh.hideSheet();
    else if (!t.showId) sh.hideColumns(1);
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
  sh.getRange(target, 1, 1, row.length).setValues([safeRow(row)]);
}

function deleteRows(key, id) {
  const sh = tab(key);
  findRows(sh, id).reverse().forEach(function (r) { sh.deleteRow(r); });
}

// טקסט שמתחיל ב-= או + יכול לרוץ בגיליון כנוסחה. גרש בהתחלה משאיר אותו טקסט.
function safeRow(row) {
  return row.map(function (v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; });
}

function num(v) {
  const n = parseFloat(v);
  return isNaN(n) ? '' : n;
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ================================================================
   הזדהות, תוכניות פרטיות ושחזור
   ================================================================ */
// נשמר רק גיבוב של האסימון, לא האסימון עצמו
function tokenKey(token) {
  const h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token));
  return 'tok:' + Utilities.base64EncodeWebSafe(h);
}
function emailByToken(token) {
  if (!token || String(token).length < 40) return '';
  return PropertiesService.getScriptProperties().getProperty(tokenKey(token)) || '';
}
function userName(email) {
  const sh = tab('users');
  const found = findRows(sh, email);
  return found.length ? String(sh.getRange(found[0], 2).getValue()) : email;
}
function setConsent(email) {
  const sh = tab('users');
  const found = findRows(sh, email);
  sh.getRange(1, 5).setValue('אישר תנאים');
  if (found.length) sh.getRange(found[0], 5).setValue(new Date());
}

// תוכנית ארוכה מתחלקת לכמה תאים, כי בתא אחד נכנסים עד 50,000 תווים
function readPlan(email) {
  const sh = tab('plans');
  const found = findRows(sh, email);
  if (!found.length) return null;
  const cells = sh.getRange(found[0], 3, 1, Math.max(1, sh.getLastColumn() - 2)).getValues()[0];
  try { return JSON.parse(cells.join('')); } catch (err) { console.error('plan of ' + email + ': ' + err); return null; }
}
function savePlan(email, text) {
  email = normEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('כתובת המייל לא תקינה');
  let plan;
  try { plan = JSON.parse(text); } catch (err) { throw new Error('הטקסט של התוכנית לא תקין'); }
  if (!plan.workouts || !plan.workouts.length) throw new Error('אין בתוכנית אימונים');
  const str = JSON.stringify(plan);
  const parts = [];
  for (let i = 0; i < str.length; i += 45000) parts.push(str.slice(i, i + 45000));
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = tab('plans');
    deleteRows('plans', email);
    // כטקסט פשוט, כדי שהגיליון לא ישנה שום תו
    sh.getRange(sh.getLastRow() + 1, 1, 1, parts.length + 2).setNumberFormat('@').setValues([[email, Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm')].concat(parts)]);
  } finally { lock.releaseLock(); }
  return 'נשמר: ' + plan.workouts.length + ' אימונים עבור ' + email;
}

function restoreData(email) {
  const sh = tab('backup');
  const last = sh.getLastRow();
  const events = [];
  if (last > 1) sh.getRange(2, 1, last - 1, 4).getValues().forEach(function (r) {
    if (String(r[1]) !== email) return;
    try { events.push(JSON.parse(r[3])); } catch (err) { /* שורה פגומה */ }
  });
  return { ok: true, events: events };
}

/* ----- תפריט בגיליון למאמן ----- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('ADAM AGAM')
    .addItem('תוכנית למתאמן', 'planDialog')
    .addItem('העברת התוכניות הקיימות (פעם אחת)', 'importPlans')
    .addSeparator()
    .addItem('מחיקת כל הנתונים של מתאמן', 'deleteClientDialog')
    .addToUi();
}
function planDialog() {
  const html = '<div dir="rtl" style="font-family:Arial;font-size:15px">' +
    '<p>המייל של המתאמן</p><input id="e" type="email" dir="ltr" style="width:100%;padding:8px;box-sizing:border-box">' +
    '<p>התוכנית (הטקסט שקיבלת מ-Claude)</p><textarea id="p" dir="ltr" style="width:100%;height:220px;box-sizing:border-box"></textarea>' +
    '<p><button id="b" style="padding:10px 20px">שמירה</button></p><p id="m"></p></div>' +
    '<script>const g=i=>document.getElementById(i);g("b").onclick=()=>{g("m").textContent="שומר...";google.script.run' +
    '.withSuccessHandler(t=>g("m").textContent=t).withFailureHandler(e=>g("m").textContent=e.message).savePlan(g("e").value,g("p").value)}</script>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(520).setHeight(480), 'תוכנית למתאמן');
}

// מעביר את התוכניות מהקבצים הציבוריים לגיליון. מריצים פעם אחת, לפני שהקבצים נמחקים מהאתר.
function importPlans() {
  const ui = SpreadsheetApp.getUi();
  const ask = function (q) { const a = ui.prompt(q, ui.ButtonSet.OK_CANCEL); return a.getSelectedButton() === ui.Button.OK ? normEmail(a.getResponseText()) : ''; };
  const get = function (path) { const r = UrlFetchApp.fetch(APP_URL + path, { muteHttpExceptions: true }); return r.getResponseCode() === 200 ? r.getContentText() : ''; };
  const out = [];
  const mine = ask('המייל שלך (המאמן), לתוכנית האישית שלך');
  if (mine) { const t = get('data/plans/' + emailId(mine) + '.json'); out.push(t ? savePlan(mine, t) : 'לא נמצאה תוכנית עבור ' + mine); }
  const first = ask('המייל של המתאמן הראשון. הוא ייכנס איתו לאפליקציה');
  if (first) {
    const c = JSON.parse(get('data/client.json') || '{}');
    if (c.workouts) { c.goal = (c.client && c.client.goal) || ''; ['id', 'client', 'coach', 'sync', 'photo'].forEach(function (k) { delete c[k]; }); out.push(savePlan(first, JSON.stringify(c))); }
    else out.push('לא נמצאה תוכנית עבור ' + first);
  }
  ui.alert(out.join('\n') || 'לא הועבר כלום');
}
// אותו חישוב כמו באפליקציה
function emailId(e) {
  let h = 5381;
  for (let i = 0; i < e.length; i++) h = ((h * 33) ^ e.charCodeAt(i)) >>> 0;
  return 'u' + h.toString(36);
}

function deleteClientDialog() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('מחיקת מתאמן', 'המייל של המתאמן. כל הנתונים שלו יימחקו, ואי אפשר לשחזר.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const email = normEmail(a.getResponseText());
  if (!findRows(tab('users'), email).length) return ui.alert('לא נמצא מתאמן עם המייל הזה');
  deleteClient(email);
  ui.alert('נמחק. נתונים שנשלחו לפני עדכון הסקריפט ולא קיבלו מייל צריך למחוק ידנית לפי השם.');
}
function deleteClient(email) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const sh = tab('backup');
    const last = sh.getLastRow();
    const rows = last > 1 ? sh.getRange(2, 1, last - 1, 2).getValues() : [];
    rows.filter(function (r) { return String(r[1]) === email; }).forEach(function (r) {
      ['meals', 'workouts', 'sets', 'checkins', 'backup'].forEach(function (k) { deleteRows(k, r[0]); });
    });
    deleteRows('plans', email);
    deleteRows('users', email);
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    Object.keys(all).forEach(function (k) { if (k.indexOf('tok:') === 0 && all[k] === email) props.deleteProperty(k); });
  } finally { lock.releaseLock(); }
}
