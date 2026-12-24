/* ADAM AGAM · אפליקציית מתאמן
   הגדרות כלליות: data/client.json. התוכנית האישית מגיעה מהגיליון הפרטי של המאמן אחרי כניסה.
   הנתונים נשמרים בטלפון (localStorage) ונשלחים לגיליון של המאמן. */
(() => {
  'use strict';

  let cfg = null;          // התוכן מ-client.json
  let logView = 'home';    // home | done
  let lastDoneId = null;   // האימון שהסתיים זה עתה
  let progressEx = null;   // התרגיל שנבחר בגרף ההתקדמות
  let planWorkoutId = null;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ---------------- אחסון ---------------- */
  // המפתחות מקבלים קידומת לפי מזהה המתאמן, כי כל הריפואים של אותו משתמש
  // ב-GitHub Pages חולקים את אותו localStorage.
  const key = (k) => `aa:${cfg.id}:${k}`;
  const load = (k, def) => {
    try { const v = localStorage.getItem(key(k)); return v == null ? def : JSON.parse(v); }
    catch { return def; }
  };
  const save = (k, v) => localStorage.setItem(key(k), JSON.stringify(v));

  const getSessions = () => load('sessions', []);
  const getSettings = () => load('settings', {});
  const getDraft = () => load('draft', null);
  const getMeals = () => load('meals', {});
  const getSavedMeals = () => load('savedMeals', []);
  const getCheckins = () => load('checkins', []);
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

  let token = '';          // אסימון כניסה. בלעדיו השרת החדש לא מקבל ולא מחזיר נתונים
  let needLogin = false;
  async function api(body) {
    const res = await fetch(syncUrl(), { method: 'POST', body: JSON.stringify({ ...body, token }) });
    const ans = await res.json();
    if (ans && ans.error === 'auth') askLogin();
    if (!ans || ans.ok !== true) throw new Error((ans && ans.error) || 'server');
    return ans;
  }
  function askLogin() {
    if (needLogin) return;
    needLogin = true;
    renderPlan();
  }

  /* ---------------- סנכרון לגוגל שיטס של המאמן ----------------
     כל ארוחה ואימון נכנסים לתור, ונשלחים כשיש אינטרנט. אם אין קליטה,
     התור נשמר בטלפון ונשלח בהמשך. השרת מעדכן לפי מזהה, כך ששליחה כפולה לא יוצרת כפילות. */
  const syncUrl = () => (cfg && cfg.sync && cfg.sync.url) || '';
  function queue(ev) {
    if (!syncUrl()) return;
    const out = load('outbox', []).filter((x) => !(x.kind === ev.kind && x.id === ev.id));
    out.push(ev);
    save('outbox', out);
    flushSync();
  }
  const mealEvent = (m, date) => ({ kind: 'meal', op: 'put', id: m.id, date, time: m.time, name: m.name, kcal: m.kcal, protein: m.protein });
  const workoutEvent = (s) => ({
    kind: 'workout', op: 'put', id: s.id, date: s.date, workoutId: s.workoutId, workoutName: s.workoutName, week: s.week,
    knee: s.knee, pain: s.pain || '', painLabel: s.painLabel || '', notes: s.notes,
    exercises: s.exercises.map((e) => ({ exId: e.exId, name: e.name, unit: e.unit, weighted: e.weighted, target: e.target, sets: e.sets }))
  });
  const checkinEvent = (c) => ({ kind: 'checkin', op: 'put', ...c });
  // מה שלא שייך לאימון או לארוחה מסוימים, כדי שיחזור גם בטלפון חדש
  const queueState = () => queue({ kind: 'state', op: 'put', id: 'state', startDate: getSettings().startDate || '', savedMeals: getSavedMeals() });
  let flushing = false;
  async function flushSync() {
    const url = syncUrl();
    if (!url || flushing || navigator.onLine === false || !getSettings().consentAt) return;
    const out = load('outbox', []);
    if (!out.length) return;
    flushing = true;
    const batch = out.slice(0, 40);
    try {
      // בקשה "פשוטה" (text/plain, בלי כותרות נוספות): Apps Script מחזיר תשובה שאפשר לקרוא.
      // מוחקים מהתור רק אחרי שהגיליון אישר שקיבל.
      const res = await fetch(url, {
        method: 'POST',
        body: JSON.stringify({ v: 2, token, client: { id: cfg.id, name: cfg.client.name, email: cfg.client.email || '' }, events: batch })
      });
      const ans = await res.json();
      if (ans && ans.error === 'auth') askLogin();
      if (!ans || ans.ok !== true) throw new Error((ans && ans.error) || 'not ok');
      const rest = load('outbox', []).filter((x) => !batch.some((b) => b.kind === x.kind && b.id === x.id && JSON.stringify(b) === JSON.stringify(x)));
      save('outbox', rest);
      const st = getSettings(); st.lastSync = new Date().toISOString(); delete st.syncError; save('settings', st);
      flushing = false;
      if (rest.length) return flushSync();
    } catch (err) {
      // אין רשת, או שהגיליון לא אישר. נשאר בתור וננסה שוב
      const st = getSettings(); st.syncError = String(err && err.message || err).slice(0, 120); save('settings', st);
    }
    flushing = false;
    updateSyncStatus();
  }
  // פעם ראשונה (או אחרי שחזור): שולחים את כל מה שכבר קיים
  function backfillSync() {
    const url = syncUrl();
    const st = getSettings();
    const mark = url + (token ? '|v2' : '');
    if (!url || st.syncedAll === mark) return;
    getSessions().forEach((s) => queue(workoutEvent(s)));
    const meals = getMeals();
    Object.keys(meals).forEach((k) => meals[k].forEach((m) => queue(mealEvent(m, k))));
    getCheckins().forEach((c) => queue(checkinEvent(c)));
    if (token) { queue({ kind: 'consent', op: 'put', id: 'consent' }); queueState(); }
    const st2 = getSettings(); st2.syncedAll = mark; save('settings', st2);
  }
  function updateSyncStatus() {
    const el = document.getElementById('sync-status');
    if (!el) return;
    const n = load('outbox', []).length;
    const last = getSettings().lastSync;
    const errMsg = getSettings().syncError;
    if (needLogin) { el.textContent = '☁️ צריך להתחבר פעם אחת כדי לשלוח למאמן'; return; }
    el.textContent = n
      ? `☁️ ממתין לשליחה למאמן: ${n} (יישלח כשיהיה אינטרנט)${errMsg && navigator.onLine !== false ? ` · שגיאה: ${errMsg}` : ''}`
      : `☁️ הכל נשלח למאמן${last ? ` · ${new Date(last).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}`;
  }

  /* ---------------- עזרים ---------------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const fmtDate = (d) => new Date(d).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' });
  const fmtShort = (d) => new Date(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
  const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; };
  const fmtNum = (n) => Number(n).toLocaleString('he-IL');

  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), ms);
  }

  function painColor(p) {
    if (p == null) return 'var(--muted)';
    if (p <= 3) return 'var(--green)';
    if (p <= 5) return 'var(--amber)';
    return 'var(--red)';
  }

  /* ---------------- שבוע בתוכנית וסטים ---------------- */
  function getWeek() {
    const s = getSettings();
    if (!s.startDate) return 1;
    const days = Math.floor((parseDay(dayKey()) - parseDay(s.startDate)) / 86400000);
    return Math.max(1, Math.floor(days / 7) + 1);
  }
  function setWeek(week) {
    const s = getSettings();
    const d = parseDay(dayKey());
    d.setDate(d.getDate() - (Math.max(1, week) - 1) * 7);
    s.startDate = dayKey(d);
    save('settings', s);
    queueState();
  }
  function setsForWeek(week) {
    let sets = 2;
    (cfg.setsByWeek || []).forEach((r) => { if (week >= r.fromWeek) sets = r.sets; });
    return sets;
  }
  const exSets = (ex, week) => ex.fixedSets || setsForWeek(week);
  // כשיש לתרגילים מספר סטים קבוע, אין מספר אחד שנכון לכולם
  const sameSets = () => cfg.workouts.every((w) => allExercises(w).every((ex) => !ex.fixedSets));
  const unitLabel = (ex) => (ex.unit === 'seconds' ? 'שניות' : 'חזרות');

  function allExercises(w) {
    return [...w.exercises, ...((w.optional && w.optional.exercises) || []).map((e) => ({ ...e, optional: true }))];
  }
  function findExercise(id) {
    for (const w of cfg.workouts) for (const e of allExercises(w)) if (e.id === id) return e;
    return null;
  }
  const workoutById = (id) => cfg.workouts.find((w) => w.id === id) || cfg.workouts[0];

  /* ================================================================
     מסך 1: תוכנית האימון
     ================================================================ */
  function renderPlan() {
    if (cfg.noPlan) {
      $('#screen-plan').innerHTML = `
        ${loginCard()}
        <div class="card accent">
          <div class="client-name">היי ${esc(cfg.client.name)}</div>
          <p>התוכנית האישית שלך בהכנה</p>
          <p class="muted small-text" style="margin-bottom:0">היא תופיע כאן לבד כשתהיה מוכנה. רוצה לדעת מתי? כתוב לי.</p>
          <div class="btn-row" style="margin-top:12px">
            ${coachVideo()}
            <button type="button" class="btn ${coachVideo() ? 'ghost' : ''}" data-coach-wa>💬 הודעה למאמן</button>
          </div>
        </div>
        <div class="section-title"><h2>מה עושים בינתיים</h2></div>
        <div class="card"><ul class="list-plain">
          <li><b>1. מדידה ראשונה</b><span class="muted small-text">משקל והיקף מותניים, כדי שיהיה למה להשוות. 2 דקות.</span>
            <button type="button" class="btn small ${getCheckins().length ? 'ghost' : ''}" data-go="progress" style="margin-top:8px">${getCheckins().length ? 'נמדדת ✓' : 'למדידה'}</button></li>
          <li><b>2. לרשום מה אכלת</b><span class="muted small-text">שלושה ימים רגילים, בלי לשנות כלום. כותבים "3 תותים ובננה" והחישוב נעשה לבד.</span>
            <button type="button" class="btn small ghost" data-go="food" style="margin-top:8px">ליומן התזונה</button></li>
        </ul></div>
        ${howTo()}`;
      return;
    }
    const week = getWeek();
    const sets = setsForWeek(week);
    if (!planWorkoutId) planWorkoutId = cfg.workouts[0].id;
    const w = workoutById(planWorkoutId);

    const seg = cfg.workouts.length > 1
      ? `<div class="seg">${cfg.workouts.map((x) =>
          `<button type="button" data-plan-w="${esc(x.id)}" class="${x.id === w.id ? 'active' : ''}">${esc(x.name)}</button>`).join('')}</div>`
      : '';

    const listBlock = (b) => `
      <div class="section-title"><h2>${esc(b.title)}</h2><span class="muted">${esc(b.duration || '')}</span></div>
      <div class="card"><ul class="list-plain">
        ${b.items.map((i) => `<li><b>${esc(i.name)}</b><span class="muted small-text">${esc(i.detail)}</span></li>`).join('')}
      </ul></div>`;

    const exCard = (ex, i) => `
      <article class="card ex-card">
        <div class="ex-top">
          <div class="ex-num">${i}</div>
          <div>
            <div class="ex-title">${esc(ex.name)}</div>
            ${ex.nameEn ? `<div class="ex-en">${esc(ex.nameEn)}</div>` : ''}
          </div>
        </div>
        <div class="chips">
          <span class="chip blue">${exSets(ex, week)} × ${esc(ex.reps)}</span>
          <span class="chip">מנוחה ${esc(ex.rest)}</span>
        </div>
        ${ex.winningLine ? `<div class="winning"><small>משפט מנצח</small>${esc(ex.winningLine)}</div>` : ''}
        ${ex.execution || ex.cues ? `
        <details>
          <summary>הוראות ביצוע ודגשים</summary>
          ${ex.execution ? `<span class="label-mini">ביצוע</span><p>${esc(ex.execution)}</p>` : ''}
          ${ex.cues ? `<span class="label-mini">דגשים</span><p>${esc(ex.cues)}</p>` : ''}
        </details>` : ''}
        <div class="btn-row" style="margin-top:10px">
          ${ex.video ? `<a class="btn outline small" href="${esc(ex.video)}" target="_blank" rel="noopener">▶ סרטון הדגמה</a>` : ''}
          ${ex.restSeconds > 0 ? `<button type="button" class="btn small" data-rest="${ex.restSeconds}" data-label="${esc(ex.name)}">מנוחה ${ex.restSeconds} שנ׳</button>` : ''}
        </div>
      </article>`;

    const opt = w.optional;
    $('#screen-plan').innerHTML = `
      ${loginCard()}
      ${checkinDue() ? `<div class="card accent"><b>${getCheckins().length ? 'הגיע הזמן לצ׳ק-אין השבועי' : 'עוד אין לך מדידה ראשונה'}</b>
        <p class="muted small-text" style="margin:4px 0 10px">משקל, מותניים וכמה שאלות קצרות. 2 דקות.</p>
        <button type="button" class="btn block" data-go="progress">${getCheckins().length ? 'לצ׳ק-אין' : 'למדידה'}</button></div>` : ''}
      <div class="card accent stamped">
        ${STAMP}
        <div class="client-head">
          <div>
            <div class="client-name">היי ${esc(cfg.client.name)}</div>
            ${cfg.client.goal ? `<div class="muted">${esc(cfg.client.goal)}</div>` : ''}
          </div>
          <div class="week-badge">שבוע ${week}${sameSets() ? ` · ${sets} סטים` : ''}</div>
        </div>
        <ul class="schedule">${(cfg.schedule || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
        <button type="button" class="btn block" data-go="log" style="margin-top:12px">▶ הגעתי לחדר הכושר</button>
      </div>
      ${howTo()}

      ${seg}
      ${cfg.warmup ? listBlock(cfg.warmup) : ''}

      <div class="section-title"><h2>${esc(w.name)}</h2><span class="muted">${w.exercises.length} תרגילים</span></div>
      ${w.exercises.map((ex, i) => exCard(ex, i + 1)).join('')}

      ${opt ? `
        <div class="section-title"><h2>${esc(opt.title)}</h2></div>
        ${opt.note ? `<p class="muted" style="margin:0 4px 10px">${esc(opt.note)}</p>` : ''}
        ${opt.exercises.map((ex, i) => exCard(ex, i + 1)).join('')}` : ''}

      ${cfg.cooldown ? listBlock(cfg.cooldown) : ''}

      <div class="section-title"><h2>כללים</h2></div>
      <div class="card"><ul class="list-plain rules">${(cfg.rules || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>
    `;
  }

  /* ----- חלקים משותפים למסך הראשון ----- */
  const STAMP = `<div class="stamp" aria-hidden="true"><svg viewBox="0 0 120 120"><defs><path id="stamp-c" d="M60 60m-43 0a43 43 0 1 1 86 0a43 43 0 1 1-86 0"/></defs><g fill="none" stroke="currentColor"><circle cx="60" cy="60" r="57" stroke-width="3"/><circle cx="60" cy="60" r="33" stroke-width="2"/></g><text font-family="Karantina" font-weight="700" font-size="20" letter-spacing="3.3" fill="currentColor" direction="ltr"><textPath href="#stamp-c">ADAM AGAM ★ ANYBODY CAN ★</textPath></text><g fill="currentColor"><rect x="37" y="58" width="46" height="4"/><rect x="40" y="47" width="6" height="26" rx="1.5"/><rect x="48" y="51" width="4" height="18" rx="1"/><rect x="74" y="47" width="6" height="26" rx="1.5"/><rect x="68" y="51" width="4" height="18" rx="1"/></g></svg></div>`;
  const coachVideo = () => (cfg.coach && cfg.coach.welcomeVideo
    ? `<a class="btn" href="${esc(cfg.coach.welcomeVideo)}" target="_blank" rel="noopener">▶ סרטון היכרות</a>` : '');
  const loginCard = () => (needLogin ? `<div class="card accent"><b>צריך להתחבר פעם אחת</b>
    <p class="muted small-text" style="margin:4px 0 10px">כדי שרק אתה והמאמן תראו את הנתונים שלך. מה שרשמת נשאר שמור בטלפון.</p>
    <button type="button" class="btn block" data-login>התחברות עם מייל</button></div>` : '');
  const howTo = () => `<details class="card">
    <summary>איך קוראים את התוכנית? סט, חזרה ומשקל ראשון</summary>
    <p><b>חזרה</b> היא פעם אחת של התרגיל. <b>סט</b> הוא כמה חזרות ברצף, ואז מנוחה.</p>
    <p><b dir="ltr">3 × 8–10</b> זה 3 סטים, ובכל סט 8 עד 10 חזרות.</p>
    <p><b>באיזה משקל מתחילים?</b> קל ממה שנראה לך. עושים סט, ושואלים: כמה חזרות עוד יכולתי? 2 עד 3 זה המשקל הנכון. יותר, מוסיפים קצת בסט הבא. פחות, מורידים.</p>
    <p><b>מתי מעלים?</b> כשכל הסטים הגיעו למספר הגבוה בטווח. האפליקציה תגיד לך.</p>
    <p style="margin-bottom:0"><b>"תוכנית"</b> היא להסבר ולסרטונים. בחדר הכושר נכנסים ל<b>"יומן"</b> ורושמים.</p>
  </details>`;
  function messageCoach(text) {
    const phone = String(cfg.coach && cfg.coach.whatsappPhone || '').replace(/\D/g, '');
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank') || (location.href = url);
  }
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) return showTab(go.dataset.go);
    if (e.target.closest('[data-coach-wa]')) return messageCoach(`היי, זה ${cfg.client.name}. מתי התוכנית שלי תהיה מוכנה?`);
    if (e.target.closest('[data-login]')) showLogin((p) => { setProfile(p); location.reload(); }, true);
  });

  $('#screen-plan').addEventListener('click', (e) => {
    const r = e.target.closest('[data-rest]');
    if (r) return Timer.start(+r.dataset.rest, r.dataset.label);
    const pw = e.target.closest('[data-plan-w]');
    if (pw) {
      const x = pw.parentElement.scrollLeft;
      planWorkoutId = pw.dataset.planW; renderPlan();
      const seg = $('.seg'); seg.scrollLeft = x; $('.seg .active').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  /* ================================================================
     מסך 2: יומן אימונים
     ================================================================ */
  function lastEntryFor(exId) {
    const sessions = getSessions();
    for (let i = sessions.length - 1; i >= 0; i--) {
      const e = sessions[i].exercises.find((x) => x.exId === exId);
      if (e && e.sets.length) return { session: sessions[i], entry: e };
    }
    return null;
  }

  // "אפשר להעלות משקל": בפעם הקודמת כל הסטים בוצעו וכל אחד הגיע לראש הטווח
  function canProgress(ex, last) {
    if (!last) return false;
    const { entry } = last;
    const target = entry.target || 0;
    if (entry.sets.length < target) return false;
    return entry.sets.every((s) => (s.r ?? 0) >= ex.repsMax);
  }

  function setText(ex, s) {
    const r = `${s.r ?? '–'}${ex.unit === 'seconds' ? ' שנ׳' : ''}`;
    if (ex.weighted === false) return r;
    return s.w ? `${s.w} ק״ג × ${r}` : `משקל גוף × ${r}`;
  }

  function nextWorkoutId() {
    const ws = cfg.workouts;
    // firstWeekRepeat: תוכנית שבה חוזרים על האימון הראשון לאורך כל שבוע 1
    if (ws.length < 2 || (cfg.firstWeekRepeat && getWeek() < 2)) return ws[0].id;
    const s = getSessions();
    if (!s.length) return ws[0].id;
    const idx = ws.findIndex((w) => w.id === s[s.length - 1].workoutId);
    return ws[(idx + 1) % ws.length].id;
  }

  function startWorkout(wid) {
    const w = workoutById(wid);
    const week = getWeek();
    const st = getSettings();
    if (!st.startDate) { st.startDate = dayKey(); save('settings', st); queueState(); }
    const draft = {
      workoutId: w.id,
      startedAt: new Date().toISOString(),
      week,
      exercises: allExercises(w).map((ex) => ({
        exId: ex.id,
        sets: Array.from({ length: exSets(ex, week) }, () => ({ w: '', r: '', done: false }))
      })),
      knee: null,
      pain: null,
      notes: ''
    };
    save('draft', draft);
    renderLog();
    window.scrollTo(0, 0);
  }

  function renderLog() {
    const el = $('#screen-log');
    const draft = getDraft();
    markTraining();
    if (draft) return renderActive(el, draft);
    if (logView === 'done' && lastDoneId) return renderDone(el);
    renderLogHome(el);
  }

  /* ----- אימון פעיל ----- */
  function renderActive(el, d) {
    const w = workoutById(d.workoutId);
    const exs = allExercises(w);
    let optHeaderShown = false;

    const exBlock = (ex, di) => {
      const de = d.exercises[di];
      const last = lastEntryFor(ex.id);
      const weighted = ex.weighted !== false;
      let header = '';
      if (ex.optional && !optHeaderShown) {
        optHeaderShown = true;
        header = `<div class="section-title"><h2>${esc(w.optional.title)}</h2></div>`;
      }
      const rows = de.sets.map((s, si) => {
        const p = last && last.entry.sets[si];
        return `
        <div class="set-row ${weighted ? '' : 'no-weight'} ${s.done ? 'done' : ''}" data-ex="${di}" data-set="${si}">
          <div class="set-idx">סט ${si + 1}</div>
          ${weighted ? `<label class="field"><span>משקל (ק״ג)</span>
            <input type="number" inputmode="decimal" step="0.5" min="0" data-f="w" value="${esc(s.w)}" placeholder="${p && p.w ? esc(p.w) : ''}"></label>` : ''}
          <label class="field"><span>${unitLabel(ex)}</span>
            <input type="number" inputmode="numeric" min="0" data-f="r" value="${esc(s.r)}" placeholder="${p && p.r != null ? esc(p.r) : ''}"></label>
          <button type="button" class="set-done" data-done aria-label="סיימתי סט">✓</button>
          <div class="prev">${p ? `פעם קודמת: ${esc(setText(ex, p))}` : 'אין עדיין נתון קודם'}</div>
        </div>`;
      }).join('');
      return `${header}
        <div class="card log-ex">
          <div class="log-ex-head">
            <div><div class="ex-title">${esc(ex.name)}</div>
              ${ex.winningLine ? `<div class="muted small-text">${esc(ex.winningLine)}</div>` : ''}</div>
            <div class="target">${de.sets.length} × ${esc(ex.reps)}</div>
          </div>
          ${canProgress(ex, last) ? `<div class="suggest">💪 ${ex.weighted === false ? 'בפעם הקודמת השלמת הכל. אפשר להאריך את הזמן' : 'אפשר להעלות משקל'}</div>` : ''}
          ${rows}
          <div class="btn-row" style="margin-top:8px">
            <button type="button" class="btn ghost small" data-addset="${di}">+ סט</button>
            ${de.sets.length > 1 ? `<button type="button" class="btn ghost small" data-delset="${di}">− סט</button>` : ''}
          </div>
        </div>`;
    };

    el.innerHTML = `
      <div class="card accent">
        <div class="client-head">
          <div><div class="client-name">${esc(w.name)}</div>
          <div class="muted small-text">התחלת ב-${new Date(d.startedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</div></div>
          <div class="week-badge">שבוע ${d.week}</div>
        </div>
        <p class="muted small-text" style="margin:10px 0 0">אחרי כל סט לוחצים ✓ והטיימר מתחיל. שדה ריק? ה-✓ ממלא לפי הפעם הקודמת.</p>
      </div>

      ${exs.map(exBlock).join('')}

${painBlock(d)}

      <div class="section-title"><h2>הערות</h2></div>
      <div class="card">
        <textarea id="notes" placeholder="איך הרגשת? משהו שהמאמן צריך לדעת?">${esc(d.notes)}</textarea>
      </div>

      <button type="button" class="btn block big green" id="finish">סיום אימון ✓</button>
      <div style="height:12px"></div>
      <button type="button" class="btn block danger small" id="cancel">ביטול האימון (בלי לשמור)</button>
    `;
  }

  // painLabel בתוכנית (למשל "כאב בברך") מפעיל דירוג חובה בסוף אימון. אצל כל השאר שאלה קצרה ולא חובה.
  function painBlock(d) {
    if (cfg.painLabel) return `
      <div class="section-title"><h2>${esc(cfg.painLabel)}</h2><span class="muted">0 עד 10</span></div>
      <div class="card">
        <div class="knee-value" id="knee-value" style="color:${painColor(d.knee)}">${d.knee ?? '–'}</div>
        <div class="knee-scale">${Array.from({ length: 11 }, (_, i) =>
          `<button type="button" data-knee="${i}" class="${d.knee === i ? 'active' : ''}" style="${d.knee === i ? `background:${painColor(i)}` : ''}">${i}</button>`).join('')}</div>
        <div id="knee-msg">${kneeMessage(d.knee)}</div>
      </div>`;
    const on = d.pain != null;
    return `
      <div class="section-title"><h2>כאב לך משהו?</h2></div>
      <div class="card">
        <div class="btn-row">
          <button type="button" class="btn small ${on ? 'ghost' : ''}" data-pain="no">לא</button>
          <button type="button" class="btn small ${on ? '' : 'ghost'}" data-pain="yes">כן</button>
        </div>
        ${on ? `<input class="input" id="pain-where" style="margin-top:10px" placeholder="איפה ובאיזה תרגיל?" value="${esc(d.pain)}">
        <div class="alert amber" style="margin-top:10px">עצור את התרגיל שכואב וכתוב למאמן. כאב חד, נפיחות, מפרק שננעל, או כאב שיורד לרגל או ליד: פנה לרופא. כאב בחזה, עילפון או קוצר נשימה חריג: 101.</div>` : ''}
      </div>`;
  }

  function kneeMessage(p) {
    if (p == null) return '<div class="knee-hint muted">בחר מספר</div>';
    if (p >= 6) return '<div class="alert">⛔ לעצור את התרגיל ולעדכן את המאמן</div>';
    if (p >= 4) return '<div class="alert amber">לקצר טווח או להוריד משקל</div>';
    return '<div class="knee-hint ok">ממשיכים כרגיל 👍</div>';
  }

  function finishWorkout() {
    const d = getDraft();
    if (!d) return;
    if (cfg.painLabel && d.knee == null) {
      toast(`נא לסמן ${cfg.painLabel} (0 עד 10)`);
      $('#knee-value').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const w = workoutById(d.workoutId);
    const exs = allExercises(w);
    const exercises = d.exercises.map((de, i) => {
      const ex = exs[i];
      const sets = de.sets
        .filter((s) => num(s.r) != null || num(s.w) != null)
        .map((s) => ({ w: num(s.w), r: num(s.r) }));
      return { exId: ex.id, name: ex.name, unit: ex.unit, weighted: ex.weighted !== false, target: de.sets.length, sets };
    }).filter((e) => e.sets.length);

    if (!exercises.length && !confirm('לא נרשם אף סט. לשמור בכל זאת?')) return;

    const session = {
      id: uid(),
      date: new Date().toISOString(),
      workoutId: d.workoutId,
      workoutName: w.name,
      week: d.week,
      exercises,
      knee: d.knee ?? null,
      painLabel: cfg.painLabel || '',
      pain: d.pain != null ? (d.pain.trim() || 'לא צוין איפה') : '',
      notes: (d.notes || '').trim()
    };
    const all = getSessions();
    all.push(session);
    save('sessions', all);
    queue(workoutEvent(session));
    localStorage.removeItem(key('draft'));
    Timer.stop();
    lastDoneId = session.id;
    logView = 'done';
    renderLog();
    window.scrollTo(0, 0);
  }

  const elActive = $('#screen-log');
  elActive.addEventListener('input', (e) => {
    const d = getDraft();
    if (!d) return;
    if (e.target.id === 'notes') { d.notes = e.target.value; save('draft', d); return; }
    if (e.target.id === 'pain-where') { d.pain = e.target.value; save('draft', d); return; }
    const row = e.target.closest('.set-row');
    if (row && e.target.dataset.f) {
      d.exercises[+row.dataset.ex].sets[+row.dataset.set][e.target.dataset.f] = e.target.value;
      save('draft', d);
    }
  });

  elActive.addEventListener('click', (e) => {
    const t = e.target;
    const d = getDraft();

    // מסך הבית של היומן
    const sw = t.closest('[data-start]');
    if (sw) return startWorkout(sw.dataset.start);
    if (t.closest('#week-minus')) { setWeek(getWeek() - 1); renderLog(); renderPlan(); return; }
    if (t.closest('#week-plus')) { setWeek(getWeek() + 1); renderLog(); renderPlan(); return; }
    const wa = t.closest('[data-wa]');
    if (wa) return sendWhatsApp(wa.dataset.wa);
    const del = t.closest('[data-del-session]');
    if (del) {
      if (confirm('למחוק את האימון הזה מההיסטוריה?')) {
        save('sessions', getSessions().filter((s) => s.id !== del.dataset.delSession));
        queue({ kind: 'workout', op: 'delete', id: del.dataset.delSession });
        renderLog();
      }
      return;
    }
    if (t.closest('#logout')) return logout();
    if (t.closest('#export')) return exportData();
    if (t.closest('#import')) return $('#import-file').click();
    if (t.closest('#back-home')) { logView = 'home'; renderLog(); window.scrollTo(0, 0); return; }

    if (!d) return;
    // אימון פעיל
    const done = t.closest('[data-done]');
    if (done) {
      const row = done.closest('.set-row');
      const di = +row.dataset.ex, si = +row.dataset.set;
      const s = d.exercises[di].sets[si];
      if (!s.done) {
        // שדה ריק → ממלאים לפי הפעם הקודמת
        $$('input', row).forEach((inp) => {
          if (inp.value === '' && inp.placeholder !== '') { inp.value = inp.placeholder; s[inp.dataset.f] = inp.placeholder; }
        });
        if (s.r === '') { toast('נא למלא חזרות'); $('[data-f="r"]', row).focus(); return; }
      }
      s.done = !s.done;
      save('draft', d);
      row.classList.toggle('done', s.done);
      if (s.done) {
        const ex = allExercises(workoutById(d.workoutId))[di];
        if (ex.restSeconds > 0) Timer.start(ex.restSeconds, ex.name);
      }
      return;
    }
    const add = t.closest('[data-addset]');
    if (add) { d.exercises[+add.dataset.addset].sets.push({ w: '', r: '', done: false }); save('draft', d); renderLog(); return; }
    const rm = t.closest('[data-delset]');
    if (rm) { d.exercises[+rm.dataset.delset].sets.pop(); save('draft', d); renderLog(); return; }
    const pn = t.closest('[data-pain]');
    if (pn) {
      d.pain = pn.dataset.pain === 'yes' ? (d.pain ?? '') : null;
      save('draft', d);
      const y = window.scrollY; renderLog(); window.scrollTo(0, y);
      if (d.pain != null) $('#pain-where').focus({ preventScroll: true });
      return;
    }
    const k = t.closest('[data-knee]');
    if (k) {
      d.knee = +k.dataset.knee;
      save('draft', d);
      $$('[data-knee]').forEach((b) => {
        const on = +b.dataset.knee === d.knee;
        b.classList.toggle('active', on);
        b.style.background = on ? painColor(d.knee) : '';
      });
      const kv = $('#knee-value');
      kv.textContent = d.knee;
      kv.style.color = painColor(d.knee);
      $('#knee-msg').innerHTML = kneeMessage(d.knee);
      if (d.knee >= 6 && navigator.vibrate) navigator.vibrate(200);
      return;
    }
    if (t.closest('#finish')) return finishWorkout();
    if (t.closest('#cancel')) {
      if (confirm('לבטל את האימון? מה שרשמת לא יישמר.')) {
        localStorage.removeItem(key('draft'));
        Timer.stop();
        renderLog();
      }
    }
  });

  elActive.addEventListener('change', (e) => {
    if (e.target.id === 'progress-ex') { progressEx = e.target.value; renderLog(); }
    if (e.target.id === 'import-file') importData(e.target.files[0]);
  });

  /* ----- סיום אימון ----- */
  function renderDone(el) {
    const s = getSessions().find((x) => x.id === lastDoneId);
    if (!s) { logView = 'home'; return renderLog(); }
    el.innerHTML = `
      <div class="card accent center">
        <div style="font-size:48px">🏆</div>
        <h2 style="margin:6px 0">כל הכבוד, ${esc(cfg.client.name)}!</h2>
        <p class="muted" style="margin:0">${esc(s.workoutName)} נשמר ביומן.</p>
      </div>
      ${s.knee >= 6 ? '<div class="alert">⛔ ' + esc(painName(s)) + ' ' + s.knee + '/10: לעצור את התרגיל ולעדכן את המאמן</div><div style="height:12px"></div>' : ''}
      <button type="button" class="btn block big" data-wa="${s.id}">💬 שלח סיכום למאמן</button>
      <div style="height:12px"></div>
      <div class="card"><div class="hist-body" style="margin:0">${sessionDetails(s)}</div></div>
      <button type="button" class="btn block ghost" id="back-home">חזרה ליומן</button>
    `;
  }

  /* ----- מסך הבית של היומן ----- */
  function backupCard() {
    return `
      <div class="section-title"><h2>גיבוי</h2></div>
      <div class="card">
        <div class="account-row"><span class="small-text">👤 ${esc(cfg.client.name)}${cfg.client.email ? ` · <span class="muted">${esc(cfg.client.email)}</span>` : ''}</span>
          ${cfg.client.email ? '<button type="button" class="btn ghost small" id="logout">התנתקות</button>' : ''}</div>
        ${syncUrl() ? `<p class="small-text" style="margin-top:0" id="sync-status"></p>
        <p class="muted small-text">הארוחות והאימונים נשלחים אוטומטית גם למאמן. הגיבוי שומר עותק אצלך.</p>` : `
        <p class="muted small-text" style="margin-top:0">הנתונים שמורים רק בטלפון. אייפון יכול למחוק אותם אם האפליקציה לא נפתחה הרבה זמן, אז כדאי לגבות פעם בשבועיים (לשמור בקבצים או לשלוח לעצמך).</p>`}
        <div class="btn-row">
          <button type="button" class="btn ghost" id="export">⬇️ גיבוי לקובץ</button>
          <button type="button" class="btn ghost" id="import">⬆️ שחזור מקובץ</button>
        </div>
        <input type="file" id="import-file" accept="application/json,.json" class="hidden">
      </div>
`;
  }

  function renderLogHome(el) {
    if (cfg.noPlan) {
      el.innerHTML = `
        <div class="card accent center">
          <div class="client-name">יומן אימונים</div>
          <p class="muted">היומן ייפתח כשהתוכנית האישית שלך תהיה מוכנה.</p>
        </div>
        ${backupCard()}`;
      updateSyncStatus();
      return;
    }
    const sessions = getSessions();
    const week = getWeek();
    const next = nextWorkoutId();

    const startBtns = cfg.workouts.map((w) => `
      <button type="button" class="btn block big ${w.id === next ? '' : 'outline'}" data-start="${esc(w.id)}" style="margin-bottom:10px">
        <span>${cfg.workouts.length > 1 && w.id === next ? '<small>הבא בתור</small>' : ''}${esc(w.name)}</span>
      </button>`).join('');

    // רשימת תרגילים להתקדמות
    const exOptions = [];
    cfg.workouts.forEach((w) => allExercises(w).forEach((ex) => {
      if (!exOptions.find((o) => o.id === ex.id)) exOptions.push(ex);
    }));
    if (!progressEx) progressEx = exOptions[0] && exOptions[0].id;

    el.innerHTML = `
      <div class="card accent">
        <div class="client-head">
          <div><div class="client-name">יומן אימונים</div>
          <div class="muted small-text">${sessions.length ? `${sessions.length} אימונים עד היום` : 'עוד לא נרשם אימון'}</div></div>
          <div class="stepper" aria-label="שבוע בתוכנית">
            <button type="button" id="week-minus" aria-label="שבוע קודם">−</button>
            <div class="center"><div class="muted" style="font-size:12px">שבוע</div><b>${week}</b></div>
            <button type="button" id="week-plus" aria-label="שבוע הבא">+</button>
          </div>
        </div>
        <p class="muted small-text" style="margin:8px 0 14px">${sameSets() ? `השבוע: ${setsForWeek(week)} סטים בכל תרגיל` : 'מספר הסטים כתוב בכל תרגיל'}</p>
        ${startBtns}
      </div>

      <div class="section-title"><h2>התקדמות לפי תרגיל</h2></div>
      <div class="card">
        <select class="input" id="progress-ex">
          ${exOptions.map((ex) => `<option value="${esc(ex.id)}" ${ex.id === progressEx ? 'selected' : ''}>${esc(ex.name)}</option>`).join('')}
        </select>
        ${progressView(progressEx)}
      </div>

      <div class="section-title"><h2>היסטוריה</h2></div>
      ${sessions.length ? sessions.slice().reverse().map(historyItem).join('') : '<div class="card muted center">כאן יופיעו האימונים שלך</div>'}

      ${backupCard()}
    `;
    updateSyncStatus();
  }

  const painName = (s) => s.painLabel || cfg.painLabel || 'כאב';
  function sessionDetails(s) {
    const lines = s.exercises.map((e) => {
      const ex = findExercise(e.exId) || e;
      return `<div class="line"><b>${esc(e.name)}</b><br><span class="muted">${e.sets.map((x) => esc(setText({ ...ex, weighted: e.weighted, unit: e.unit }, x))).join(' · ')}</span></div>`;
    }).join('');
    return `${lines}
      ${s.knee != null ? `<div class="line">${esc(painName(s))}: <span class="pain-dot" style="background:${painColor(s.knee)}">${s.knee}</span></div>` : ''}
      ${s.pain ? `<div class="line">כאב: ${esc(s.pain)}</div>` : ''}
      ${s.notes ? `<div class="line">הערות: ${esc(s.notes)}</div>` : ''}`;
  }

  function historyItem(s) {
    return `
      <details class="card hist-item">
        <summary>
          <div class="hist-row">
            <div><div class="hist-date">${esc(fmtDate(s.date))}</div>
            <div class="muted small-text">${esc(s.workoutName)} · שבוע ${s.week}</div></div>
            ${s.knee != null ? `<span class="pain-dot" style="background:${painColor(s.knee)}" title="${esc(painName(s))}">${s.knee}</span>` : ''}
          </div>
        </summary>
        <div class="hist-body">${sessionDetails(s)}</div>
        <div class="btn-row" style="margin-top:10px">
          <button type="button" class="btn small" data-wa="${s.id}">💬 שלח למאמן</button>
          <button type="button" class="btn small danger" data-del-session="${s.id}">מחיקה</button>
        </div>
      </details>`;
  }

  /* ----- גרף התקדמות ----- */
  function lineChart(points, metric) {
    const W = 320, H = 170, padL = 34, padR = 12, padT = 16, padB = 28;
    const vals = points.map((p) => p.val);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (min === max) { min = Math.max(0, min - 5); max = max + 5; }
    const x = (i) => points.length === 1 ? (padL + W - padR) / 2 : padL + (i * (W - padL - padR)) / (points.length - 1);
    const y = (v) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.val).toFixed(1)}`).join(' ');
    const grid = [min, (min + max) / 2, max].map((v) =>
      `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/>
       <text x="${padL - 6}" y="${y(v) + 4}" fill="var(--muted)" font-size="11" text-anchor="end">${Math.round(v * 10) / 10}</text>`).join('');
    const labelsIdx = points.length <= 6 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1];
    const xLabels = labelsIdx.map((i) =>
      `<text x="${x(i)}" y="${H - 8}" fill="var(--muted)" font-size="11" text-anchor="middle">${fmtShort(points[i].date)}</text>`).join('');
    const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.val)}" r="4" fill="var(--blue-bright)"/>`).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" direction="ltr" role="img" aria-label="${esc(metric)}">
        ${grid}
        <path d="${path}" fill="none" stroke="var(--blue-bright)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
        ${dots}${xLabels}
      </svg>`;
  }
  function progressView(exId) {
    const ex = findExercise(exId);
    if (!ex) return '';
    const weighted = ex.weighted !== false;
    const points = [];
    getSessions().forEach((s) => {
      const e = s.exercises.find((x) => x.exId === exId);
      if (!e || !e.sets.length) return;
      const val = weighted
        ? Math.max(...e.sets.map((x) => x.w || 0))
        : Math.max(...e.sets.map((x) => x.r || 0));
      points.push({ date: s.date, val, sets: e.sets });
    });
    if (!points.length) return '<p class="muted center">עוד אין נתונים לתרגיל הזה</p>';

    const metric = weighted ? 'משקל מקסימלי (ק״ג)' : 'זמן מקסימלי (שניות)';
    const last = points[points.length - 1], first = points[0];
    const diff = Math.round((last.val - first.val) * 10) / 10;

    return `
      <div class="muted small-text" style="margin-top:10px">${metric}${points.length > 1 ? ` · ${diff >= 0 ? '+' : ''}${diff} מההתחלה` : ''}</div>
      ${lineChart(points, metric)}
      <ul class="list-plain small-text">
        ${points.slice().reverse().slice(0, 8).map((p) =>
          `<li><b>${esc(fmtDate(p.date))}</b><span class="muted">${p.sets.map((s) => esc(setText(ex, s))).join(' · ')}</span></li>`).join('')}
      </ul>`;
  }

  /* ----- וואטסאפ ----- */
  function summaryText(s) {
    const lines = [];
    lines.push(`סיכום אימון: ${cfg.client.name}`);
    lines.push(`📅 ${fmtDate(s.date)}`);
    lines.push(`🏋️ ${s.workoutName} · שבוע ${s.week}`);
    lines.push('');
    s.exercises.forEach((e) => {
      const ex = { ...(findExercise(e.exId) || {}), weighted: e.weighted, unit: e.unit };
      lines.push(`• ${e.name}: ${e.sets.map((x) => setText(ex, x)).join(', ')}`);
    });
    if (!s.exercises.length) lines.push('(לא נרשמו סטים)');
    lines.push('');
    if (s.knee != null) lines.push(`${painName(s)}: ${s.knee}/10${s.knee >= 6 ? ' ⛔' : ''}`);
    if (s.pain) lines.push(`⚠️ כאב: ${s.pain}`);
    if (s.notes) lines.push(`📝 הערות: ${s.notes}`);
    return lines.join('\n');
  }

  function sendWhatsApp(sessionId) {
    const s = getSessions().find((x) => x.id === sessionId);
    if (!s) return;
    messageCoach(summaryText(s));
  }

  /* ----- גיבוי ושחזור ----- */
  async function exportData() {
    const payload = {
      app: 'adam-agam',
      clientId: cfg.id,
      exportedAt: new Date().toISOString(),
      data: {
        sessions: getSessions(),
        meals: getMeals(),
        savedMeals: getSavedMeals(),
        checkins: getCheckins(),
        barcodes: load('barcodes', {}),
        settings: getSettings(),
        draft: getDraft()
      }
    };
    const json = JSON.stringify(payload, null, 2);
    const name = `adam-agam-${cfg.id}-${dayKey()}.json`;
    const file = new File([json], name, { type: 'application/json' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'גיבוי ADAM AGAM' });
        toast('הגיבוי מוכן ✓');
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('קובץ הגיבוי נשמר ✓');
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const p = JSON.parse(reader.result);
        const d = p && p.data;
        if (!d || !Array.isArray(d.sessions)) throw new Error('bad');
        if (!confirm(`לשחזר גיבוי מ-${fmtDate(p.exportedAt)}? הנתונים שבטלפון יוחלפו בנתונים מהקובץ.`)) return;
        save('sessions', d.sessions);
        save('meals', d.meals || {});
        save('savedMeals', d.savedMeals || []);
        save('barcodes', d.barcodes || {});
        save('checkins', d.checkins || []);
        save('settings', { ...(d.settings || {}), consentAt: getSettings().consentAt });
        if (d.draft) save('draft', d.draft); else localStorage.removeItem(key('draft'));
        toast('הנתונים שוחזרו ✓');
        { const st = getSettings(); delete st.syncedAll; save('settings', st); backfillSync(); }
        renderAll();
      } catch {
        toast('הקובץ לא תקין');
      } finally {
        $('#import-file') && ($('#import-file').value = '');
      }
    };
    reader.readAsText(file);
  }

  /* ================================================================
     מסך 3: קלוריות וחלבון
     ================================================================ */
  function renderFood() {
    const goal = cfg.nutrition;
    const meals = getMeals();
    const today = meals[dayKey()] || [];
    const kcal = today.reduce((a, m) => a + (m.kcal || 0), 0);
    const prot = today.reduce((a, m) => a + (m.protein || 0), 0);
    const saved = getSavedMeals();

    const meter = (label, val, target, unit, cls) => {
      const pct = Math.min(100, (val / target) * 100);
      const left = Math.round(target - val);
      return `<div class="meter">
        <div class="meter-top"><span>${label}</span><span><b>${fmtNum(Math.round(val))}</b> <span class="muted">/ ${fmtNum(target)} ${unit}</span></span></div>
        <div class="meter-bar"><div class="meter-fill ${cls} ${val > target ? 'over' : ''}" style="width:${pct}%"></div></div>
        <div class="muted small-text" style="margin-top:4px">${left > 0 ? `נשארו ${fmtNum(left)} ${unit}` : `עברת את היעד ב-${fmtNum(-left)} ${unit}`}</div>
      </div>`;
    };

    // היסטוריה: 14 הימים האחרונים שיש בהם נתונים (בלי היום)
    const days = Object.keys(meals).filter((k) => k !== dayKey() && (meals[k] || []).length)
      .sort().reverse().slice(0, 14);

    $('#screen-food').innerHTML = `
      <div class="card accent">
        <div class="client-head">
          <div class="client-name">היום</div>
          <div class="muted small-text">${esc(fmtDate(new Date()))}</div>
        </div>
        ${goal ? `${meter('קלוריות', kcal, goal.calories, 'קק״ל', '')}
        ${meter('חלבון', prot, goal.protein, 'גרם', 'protein')}` : `
        <div class="day-row"><b>קלוריות</b><span>${fmtNum(Math.round(kcal))} <span class="muted small-text">קק״ל</span></span><span></span></div>
        <div class="day-row"><b>חלבון</b><span>${fmtNum(Math.round(prot))} <span class="muted small-text">ג׳</span></span><span></span></div>`}
      </div>

      ${saved.length ? `
        <div class="section-title"><h2>ארוחות קבועות</h2><span class="muted">לחיצה מוסיפה להיום</span></div>
        <div class="card"><div class="quick">
          ${saved.map((m) => `<div class="quick-item">
            <button type="button" class="btn ghost" data-quick="${m.id}">${esc(m.name)}<small>${m.kcal} קק״ל · ${m.protein} ג׳ חלבון</small></button>
            <button type="button" class="quick-del" data-unsave="${m.id}" aria-label="הסר ארוחה קבועה">×</button>
          </div>`).join('')}
        </div></div>` : ''}

      <div class="section-title"><h2>הוספת ארוחה</h2></div>
      <div class="scan-actions">
        <button type="button" class="btn big" id="open-scanner">סריקת ברקוד</button>
        ${syncUrl() && !(cfg.photo && cfg.photo.enabled === false) ? `<button type="button" class="btn big ghost" id="open-photo">צילום ארוחה</button>
        <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>` : ''}
      </div>
      <form class="card" id="meal-form" autocomplete="off">
        <div class="form-grid">
          <input class="input full" name="name" placeholder="מה אכלת? למשל: 3 תותים ובננה" enterkeyhint="done">
          <div class="est full hidden" id="est"></div>
          <label class="field"><span>קלוריות</span><input class="input" name="kcal" type="number" inputmode="numeric" min="0" placeholder="0"></label>
          <label class="field"><span>חלבון (גרם)</span><input class="input" name="protein" type="number" inputmode="decimal" min="0" step="0.1" placeholder="0"></label>
          <p class="muted small-text full" style="margin:0">רושמים מה אכלת והחישוב נעשה לבד לפי ערכים ממוצעים. יודע את המספרים? אפשר לרשום אותם, והם אלה שיישמרו.</p>
          <label class="check full"><input type="checkbox" name="fav"> לשמור כארוחה קבועה</label>
          <button type="submit" class="btn block full">+ הוסף</button>
        </div>
      </form>

      <div class="section-title"><h2>מה אכלתי היום</h2><span class="muted">${today.length} ארוחות</span></div>
      <div class="card">
        ${today.length ? today.map((m) => `
          <div class="meal-row">
            <div><b>${esc(m.name)}</b><div class="muted small-text">${m.kcal} קק״ל · ${m.protein} ג׳ חלבון · ${esc(m.time || '')}</div></div>
            <button type="button" class="x" data-del-meal="${m.id}" aria-label="מחק">×</button>
          </div>`).join('') : '<div class="muted center">עוד לא נרשמה ארוחה היום</div>'}
      </div>

      <div class="section-title"><h2>ימים אחרונים</h2></div>
      <div class="card">
        ${days.length ? days.map((k) => {
          const list = meals[k];
          const c = list.reduce((a, m) => a + (m.kcal || 0), 0);
          const p = list.reduce((a, m) => a + (m.protein || 0), 0);
          return `<div class="day-row">
            <b>${esc(fmtDate(parseDay(k)))}</b>
            <span>${fmtNum(Math.round(c))} <span class="muted small-text">קק״ל</span></span>
            <span class="${goal && p >= goal.protein ? 'ok' : ''}">${fmtNum(Math.round(p))} <span class="muted small-text">ג׳</span></span>
          </div>`;
        }).join('') : '<div class="muted center">כאן יופיעו הימים הקודמים</div>'}
      </div>

      <p class="disclaimer">הערכה כללית, לא ייעוץ תזונתי או רפואי.</p>
    `;
  }

  function addMeal(m) {
    const meals = getMeals();
    const k = dayKey();
    const meal = {
      id: uid(), name: m.name || 'ארוחה', kcal: Math.round(m.kcal || 0), protein: Math.round((m.protein || 0) * 10) / 10,
      time: new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
    };
    (meals[k] = meals[k] || []).push(meal);
    save('meals', meals);
    queue(mealEvent(meal, k));
  }

  const elFood = $('#screen-food');
  // הערכה אוטומטית מהטקסט. אם המתאמן הקליד קלוריות או חלבון בעצמו, לא דורסים.
  function updateEstimate() {
    const f = $('#meal-form');
    if (!f || !window.FoodCalc) return;
    const box = $('#est');
    const text = f.name.value.trim();
    const r = text ? FoodCalc.estimate(text) : null;
    [['kcal', r ? r.kcal : ''], ['protein', r ? r.protein : '']].forEach(([n, v]) => {
      const inp = f[n];
      if (inp.dataset.manual) return;
      inp.value = r && r.items.length ? v : '';
      inp.classList.toggle('auto', !!(r && r.items.length));
    });
    if (!r || (!r.items.length && !r.unknown.length)) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const manual = f.kcal.dataset.manual || f.protein.dataset.manual;
    box.innerHTML = `
      ${r.items.map((x) => `<div class="est-row"><span>${esc(x.label)} <span class="muted">· ${x.grams} ג׳</span></span><span>${x.kcal} קק״ל · ${x.protein} ג׳</span></div>`).join('')}
      ${r.items.length > 1 ? `<div class="est-row est-total"><span>סה״כ</span><span>${r.kcal} קק״ל · ${r.protein} ג׳</span></div>` : ''}
      ${r.unknown.length ? `<div class="est-miss">${r.items.length ? 'לא נספר' : 'לא מצאתי במאגר'}: ${esc(r.unknown.join(', '))}. ${r.items.length ? 'אפשר להוסיף את זה למספרים ידנית.' : 'רשמו קלוריות וחלבון ידנית.'}</div>` : ''}
      ${r.items.length ? `<div class="muted small-text">${manual ? 'נשמרים המספרים שרשמת.' : 'הערכה ממוצעת. אפשר לתקן את המספרים.'}</div>` : ''}`;
    box.classList.remove('hidden');
  }

  elFood.addEventListener('input', (e) => {
    const f = e.target.form;
    if (!f || f.id !== 'meal-form') return;
    if (e.target.name === 'name') return updateEstimate();
    if (e.target.name === 'kcal' || e.target.name === 'protein') {
      if (e.target.value === '') delete e.target.dataset.manual; else e.target.dataset.manual = '1';
      e.target.classList.remove('auto');
      updateEstimate();
    }
  });

  /* צילום ארוחה: התמונה מוקטנת בטלפון ונשלחת לסקריפט של הגיליון, שם Claude
     מעריך מה יש בצלחת. המספרים נכנסים לטופס, והמתאמן מאשר או מתקן. */
  function shrinkImage(file, max = 1024) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k);
        c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.8).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('image')); };
      img.src = url;
    });
  }

  const PHOTO_ERRORS = {
    no_key: 'צילום ארוחה עוד לא הופעל אצל המאמן.',
    bad_key: 'יש בעיה בהגדרות הצילום אצל המאמן.',
    no_credit: 'הקרדיט לצילום נגמר. אפשר לרשום ידנית בינתיים.',
    limit: 'הגעתם למכסת הצילומים להיום. אפשר לרשום ידנית.',
    refusal: 'לא הצלחתי לנתח את התמונה. נסו שוב או רשמו ידנית.',
    auth: 'צריך להתחבר פעם אחת. לחצו על "תוכנית" ואז על "התחברות".',
    bad_image: 'התמונה לא תקינה. נסו לצלם שוב.'
  };

  async function analyzePhoto(file) {
    const f = $('#meal-form');
    const box = $('#est');
    if (!navigator.onLine) { toast('צילום ארוחה צריך אינטרנט'); return; }
    box.classList.remove('hidden');
    box.innerHTML = '<div class="est-row"><span>מנתח את התמונה…</span></div><div class="spinner"></div>';
    try {
      const image = await shrinkImage(file);
      const res = await fetch(syncUrl(), {
        method: 'POST',
        body: JSON.stringify({ action: 'photo', token, client: { id: cfg.id, name: cfg.client.name }, mime: 'image/jpeg', image, hint: f.name.value.trim() })
      });
      const ans = await res.json();
      if (!ans || !ans.ok) throw new Error((ans && ans.error) || 'api');
      const r = ans.result;
      if (!r.is_food || !r.items.length) {
        box.innerHTML = '<div class="est-miss">לא זיהיתי אוכל בתמונה. נסו לצלם את הצלחת מלמעלה, עם אור טוב.</div>';
        return;
      }
      f.name.value = r.items.map((x) => x.name).join(', ');
      f.kcal.value = Math.round(r.kcal);
      f.protein.value = Math.round(r.protein * 10) / 10;
      [f.kcal, f.protein].forEach((inp) => { inp.dataset.manual = '1'; inp.classList.add('auto'); });
      box.innerHTML = `
        ${r.items.map((x) => `<div class="est-row"><span>${esc(x.name)} <span class="muted">· ${Math.round(x.grams)} ג׳</span></span><span>${Math.round(x.kcal)} קק״ל · ${Math.round(x.protein * 10) / 10} ג׳</span></div>`).join('')}
        ${r.items.length > 1 ? `<div class="est-row est-total"><span>סה״כ</span><span>${Math.round(r.kcal)} קק״ל · ${Math.round(r.protein * 10) / 10} ג׳</span></div>` : ''}
        ${r.note ? `<div class="est-miss">${esc(r.note)}</div>` : ''}
        <div class="muted small-text">📷 הערכה לפי התמונה. בדקו ותקנו לפני שמוסיפים.</div>`;
    } catch (err) {
      const msg = PHOTO_ERRORS[err.message] || 'לא הצלחתי לנתח את התמונה. בדקו את החיבור ונסו שוב.';
      box.innerHTML = `<div class="est-miss">${esc(msg)}</div>`;
    }
  }

  elFood.addEventListener('change', (e) => {
    if (e.target.id === 'photo-input' && e.target.files && e.target.files[0]) analyzePhoto(e.target.files[0]);
  });

  elFood.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const m = { name: f.name.value.trim(), kcal: num(f.kcal.value) || 0, protein: num(f.protein.value) || 0 };
    if (!m.kcal && !m.protein) { toast('נא למלא קלוריות או חלבון'); return; }
    addMeal(m);
    if (f.fav.checked) {
      const saved = getSavedMeals();
      saved.push({ id: uid(), name: m.name || 'ארוחה', kcal: Math.round(m.kcal), protein: m.protein });
      save('savedMeals', saved); queueState();
    }
    toast('נוסף ✓');
    renderFood();
  });
  elFood.addEventListener('click', (e) => {
    if (e.target.closest('#open-scanner')) return Scanner.open();
    if (e.target.closest('#open-photo')) { const i = $('#photo-input'); i.value = ''; return i.click(); }
    const q = e.target.closest('[data-quick]');
    if (q) {
      const m = getSavedMeals().find((x) => x.id === q.dataset.quick);
      if (m) { addMeal(m); toast(`${m.name} נוסף ✓`); renderFood(); }
      return;
    }
    const u = e.target.closest('[data-unsave]');
    if (u) {
      if (confirm('להסיר מהארוחות הקבועות?')) { save('savedMeals', getSavedMeals().filter((x) => x.id !== u.dataset.unsave)); queueState(); renderFood(); }
      return;
    }
    const d = e.target.closest('[data-del-meal]');
    if (d) {
      const meals = getMeals();
      const k = dayKey();
      meals[k] = (meals[k] || []).filter((x) => x.id !== d.dataset.delMeal);
      save('meals', meals);
      queue({ kind: 'meal', op: 'delete', id: d.dataset.delMeal });
      renderFood();
    }
  });


  /* ================================================================
     סריקת ברקוד
     זיהוי: BarcodeDetector כשיש (אנדרואיד), אחרת ZXing (אייפון).
     מידע תזונתי: Open Food Facts (מאגר פתוח וחינמי). מוצר שלא נמצא,
     ממלאים פעם אחת והאפליקציה זוכרת אותו בטלפון.
     ================================================================ */
  const getBarcodes = () => load('barcodes', {});

  function loadZXing() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    if (loadZXing._p) return loadZXing._p;
    loadZXing._p = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/zxing.min.js';
      s.onload = () => res(window.ZXing);
      s.onerror = () => { loadZXing._p = null; rej(new Error('zxing')); };
      document.head.appendChild(s);
    });
    return loadZXing._p;
  }

  // מפענח ברקוד מתוך canvas. מחזיר מחרוזת או null.
  let zxReader = null;
  function zxDecode(ZX, canvas) {
    if (!zxReader) {
      zxReader = new ZX.MultiFormatReader();
      const hints = new Map();
      hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [
        ZX.BarcodeFormat.EAN_13, ZX.BarcodeFormat.EAN_8, ZX.BarcodeFormat.UPC_A,
        ZX.BarcodeFormat.UPC_E, ZX.BarcodeFormat.CODE_128
      ]);
      hints.set(ZX.DecodeHintType.TRY_HARDER, true);
      zxReader.setHints(hints);
    }
    try {
      const src = new ZX.HTMLCanvasElementLuminanceSource(canvas);
      return zxReader.decodeWithState(new ZX.BinaryBitmap(new ZX.HybridBinarizer(src))).getText();
    } catch { return null; }
  }

  const Scanner = (() => {
    const box = $('#scanner'), video = $('#scan-video'), status = $('#scan-status');
    const canvas = document.createElement('canvas');
    const cctx = canvas.getContext('2d', { willReadFrequently: true });
    let stream = null, timer = null, detector = null, ZX = null, done = false;

    async function open() {
      done = false;
      box.classList.remove('hidden', 'found');
      status.textContent = 'מפעיל מצלמה…';
      try {
        if ('BarcodeDetector' in window) {
          const fm = await window.BarcodeDetector.getSupportedFormats();
          if (fm.includes('ean_13')) detector = new window.BarcodeDetector({ formats: fm.filter((f) => ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'].includes(f)) });
        }
      } catch { detector = null; }
      if (!detector) loadZXing().then((z) => { ZX = z; }).catch(() => {});
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        video.srcObject = stream;
        await video.play();
        status.textContent = 'מחפש ברקוד…';
        timer = setInterval(scanFrame, 220);
      } catch {
        status.textContent = 'אין גישה למצלמה. אפשר לצלם תמונה של הברקוד או להקליד את המספר.';
      }
    }

    function stopCamera() {
      clearInterval(timer); timer = null;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;
    }
    function close() { stopCamera(); box.classList.add('hidden'); }

    async function scanFrame() {
      if (done || !video.videoWidth) return;
      try {
        if (detector) {
          const r = await detector.detect(video);
          if (r && r.length) return found(r[0].rawValue);
          return;
        }
        if (!ZX) return;
        // חותכים את אזור המסגרת במרכז, כך שהפענוח מהיר יותר
        const vw = video.videoWidth, vh = video.videoHeight;
        const cw = Math.round(vw * 0.8), ch = Math.round(vh * 0.45);
        canvas.width = cw; canvas.height = ch;
        cctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, cw, ch);
        const code = zxDecode(ZX, canvas);
        if (code) found(code);
      } catch { /* ממשיכים לנסות */ }
    }

    function found(code) {
      if (done) return;
      done = true;
      box.classList.add('found');
      status.textContent = `נמצא: ${code}`;
      if (navigator.vibrate) navigator.vibrate(120);
      setTimeout(() => { close(); Product.show(code); }, 250);
    }

    // צילום תמונה של הברקוד (גיבוי כשהמצלמה החיה לא עובדת)
    async function fromPhoto(file) {
      if (!file) return;
      status.textContent = 'קורא את התמונה…';
      try {
        const img = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i); i.onerror = rej;
          i.src = URL.createObjectURL(file);
        });
        let code = null;
        if (detector) {
          const r = await detector.detect(img).catch(() => []);
          code = r && r[0] && r[0].rawValue;
        }
        if (!code) {
          ZX = ZX || await loadZXing();
          for (const max of [1600, 1000, 2400]) {
            const s = Math.min(1, max / Math.max(img.width, img.height));
            canvas.width = Math.round(img.width * s); canvas.height = Math.round(img.height * s);
            cctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            code = zxDecode(ZX, canvas);
            if (code) break;
          }
        }
        URL.revokeObjectURL(img.src);
        if (code) found(code);
        else status.textContent = 'לא זיהיתי ברקוד בתמונה. נסו שוב מקרוב, עם תאורה טובה.';
      } catch {
        status.textContent = 'לא הצלחתי לקרוא את התמונה.';
      }
    }

    $('#scan-close').addEventListener('click', close);
    $('#scan-photo').addEventListener('change', (e) => { fromPhoto(e.target.files[0]); e.target.value = ''; });
    $('#scan-manual').addEventListener('click', () => {
      const code = (prompt('מספר הברקוד (הספרות שמתחת לפסים):') || '').replace(/\D/g, '');
      if (code.length >= 6) { done = false; found(code); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden && stream) close(); });
    return { open, close };
  })();

  /* ---------- מידע על מוצר ---------- */
  async function lookupProduct(code) {
    const local = getBarcodes()[code];
    if (local) return local;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    try {
      const fields = 'product_name,product_name_he,generic_name,brands,nutriments,serving_quantity,product_quantity';
      const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`, { signal: ctrl.signal });
      if (res.status === 404) return { code, notFound: true };
      if (!res.ok) throw new Error('http');
      const j = await res.json();
      if (j.status !== 1 || !j.product) return { code, notFound: true };
      const p = j.product, n = p.nutriments || {};
      const f = (v) => { const x = parseFloat(v); return isNaN(x) ? null : x; };
      let kcal100 = f(n['energy-kcal_100g']);
      if (kcal100 == null && f(n.energy_100g) != null) kcal100 = f(n.energy_100g) / 4.184;
      let prot100 = f(n.proteins_100g);
      const servingG = f(p.serving_quantity);
      // אין ערכים ל-100 גרם, אבל יש למנה → מחשבים
      if (kcal100 == null && servingG && f(n['energy-kcal_serving']) != null) kcal100 = f(n['energy-kcal_serving']) / servingG * 100;
      if (prot100 == null && servingG && f(n.proteins_serving) != null) prot100 = f(n.proteins_serving) / servingG * 100;
      const name = [p.product_name_he || p.product_name || p.generic_name, p.brands && p.brands.split(',')[0]]
        .filter(Boolean).join(' · ') || 'מוצר';
      if (kcal100 == null && prot100 == null) return { code, notFound: true, name, noNutrition: true };
      return {
        code, name, source: 'off',
        per100: { kcal: kcal100 || 0, protein: prot100 || 0 },
        servingG: servingG || null,
        packageG: f(p.product_quantity) || null
      };
    } catch (err) {
      return { code, error: navigator.onLine === false || (err && err.name === 'AbortError') ? 'offline' : 'error' };
    } finally {
      clearTimeout(t);
    }
  }

  const Product = (() => {
    const wrap = $('#sheet-wrap'), sheet = $('#sheet');
    let cur = null;

    function close() { wrap.classList.add('hidden'); sheet.innerHTML = ''; cur = null; }
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });

    async function show(code) {
      wrap.classList.remove('hidden');
      sheet.innerHTML = `<h3>מחפש את המוצר…</h3><div class="muted">ברקוד ${esc(code)}</div><div class="spinner"></div>`;
      const p = await lookupProduct(code);
      cur = p;
      if (p.error) return renderError(p);
      if (p.notFound) return renderManual(p);
      // שומרים בטלפון, כדי שבפעם הבאה זה יעבוד גם בלי אינטרנט
      if (p.source === 'off') { const b = getBarcodes(); b[code] = { ...p, source: 'saved' }; save('barcodes', b); }
      renderFound(p);
    }

    function renderError(p) {
      sheet.innerHTML = `
        <h3>${p.error === 'offline' ? 'אין חיבור לאינטרנט' : 'לא הצלחתי לבדוק את המוצר'}</h3>
        <p class="muted">כדי לזהות מוצר חדש צריך אינטרנט. אפשר לנסות שוב, או למלא ידנית והאפליקציה תזכור את הברקוד.</p>
        <div class="btn-row">
          <button type="button" class="btn" data-sh="retry">נסה שוב</button>
          <button type="button" class="btn ghost" data-sh="manual">מילוי ידני</button>
        </div>
        <div style="height:10px"></div>
        <button type="button" class="btn block ghost small" data-sh="close">ביטול</button>`;
    }

    // מוצר שלא במאגר: ממלאים ערכים ליחידה אחת, והאפליקציה זוכרת
    function renderManual(p) {
      sheet.innerHTML = `
        <h3>${p.noNutrition ? 'אין ערכים תזונתיים במאגר' : 'המוצר לא נמצא במאגר'}</h3>
        <p class="muted" style="margin-top:0">ממלאים פעם אחת לפי התווית, ומהסריקה הבאה זה יירשם אוטומטית.</p>
        <div class="form-grid">
          <input class="input full" id="m-name" placeholder="שם המוצר" value="${esc(p.name || '')}">
          <input class="input" id="m-kcal" type="number" inputmode="numeric" min="0" placeholder="קלוריות ליחידה">
          <input class="input" id="m-prot" type="number" inputmode="decimal" min="0" step="0.5" placeholder="חלבון ליחידה (ג׳)">
        </div>
        <p class="muted small-text">"יחידה" = מה שאוכלים בפעם אחת, למשל גביע שלם.</p>
        <button type="button" class="btn block big" data-sh="save-manual">שמור והוסף להיום</button>
        <div style="height:10px"></div>
        <button type="button" class="btn block ghost small" data-sh="close">ביטול</button>
        <div class="source-note">ברקוד ${esc(p.code)}</div>`;
      $('#m-name', sheet).focus();
    }

    function renderFound(p) {
      const byWeight = !!p.per100;
      const presets = [];
      if (byWeight) {
        if (p.packageG && p.packageG <= 1500) presets.push({ label: `אריזה שלמה (${p.packageG} ג׳)`, v: p.packageG });
        if (p.servingG && p.servingG !== p.packageG) presets.push({ label: `מנה (${p.servingG} ג׳)`, v: p.servingG });
        presets.push({ label: '100 ג׳', v: 100 });
      }
      const def = byWeight ? (p.packageG && p.packageG <= 1500 ? p.packageG : (p.servingG || 100)) : 1;
      sheet.innerHTML = `
        <h3>${esc(p.name)}</h3>
        <div class="per100">${byWeight
          ? `ל-100 ג׳: ${Math.round(p.per100.kcal)} קק״ל · ${Math.round(p.per100.protein * 10) / 10} ג׳ חלבון`
          : `ליחידה: ${p.perUnit.kcal} קק״ל · ${p.perUnit.protein} ג׳ חלבון`}</div>
        <span class="label-mini">כמה אכלת?</span>
        <div class="amount-row">
          <input class="input" id="p-amount" type="number" inputmode="decimal" min="0" step="${byWeight ? 1 : 0.5}" value="${def}">
          <span class="unit">${byWeight ? 'גרם' : 'יחידות'}</span>
        </div>
        ${presets.length ? `<div class="presets">${presets.map((x) => `<button type="button" class="btn ghost small" data-preset="${x.v}">${x.label}</button>`).join('')}</div>` : ''}
        <div class="result">
          <label><span>קלוריות</span><input id="p-kcal" type="number" inputmode="numeric"></label>
          <label><span>חלבון (ג׳)</span><input id="p-prot" type="number" inputmode="decimal" step="0.1"></label>
        </div>
        <label class="check"><input type="checkbox" id="p-fav"> לשמור כארוחה קבועה</label>
        <button type="button" class="btn block big" data-sh="add">+ הוסף להיום</button>
        <div style="height:10px"></div>
        <button type="button" class="btn block ghost small" data-sh="close">ביטול</button>
        <div class="source-note">${p.source === 'local'
          ? 'נשמר אצלך בטלפון'
          : 'מקור: Open Food Facts. כדאי לוודא מול התווית.'} · ברקוד ${esc(p.code)}</div>`;
      calc();
    }

    function calc() {
      const a = num($('#p-amount', sheet).value) || 0;
      const base = cur.per100 ? { k: cur.per100.kcal / 100, p: cur.per100.protein / 100 } : { k: cur.perUnit.kcal, p: cur.perUnit.protein };
      $('#p-kcal', sheet).value = Math.round(base.k * a);
      $('#p-prot', sheet).value = Math.round(base.p * a * 10) / 10;
    }

    function finishAdd(m, fav) {
      addMeal(m);
      if (fav) {
        const s = getSavedMeals();
        s.push({ id: uid(), name: m.name, kcal: Math.round(m.kcal), protein: m.protein });
        save('savedMeals', s); queueState();
      }
      close();
      toast(`${m.name} נוסף ✓`);
      renderFood();
    }

    sheet.addEventListener('input', (e) => { if (e.target.id === 'p-amount') calc(); });
    sheet.addEventListener('click', (e) => {
      const pr = e.target.closest('[data-preset]');
      if (pr) { $('#p-amount', sheet).value = pr.dataset.preset; calc(); return; }
      const b = e.target.closest('[data-sh]');
      if (!b) return;
      const a = b.dataset.sh;
      if (a === 'close') return close();
      if (a === 'retry') return show(cur.code);
      if (a === 'manual') return renderManual(cur);
      if (a === 'save-manual') {
        const name = $('#m-name', sheet).value.trim() || 'מוצר';
        const kcal = num($('#m-kcal', sheet).value), protein = num($('#m-prot', sheet).value);
        if (kcal == null && protein == null) { toast('נא למלא קלוריות או חלבון'); return; }
        const rec = { code: cur.code, name, source: 'local', perUnit: { kcal: kcal || 0, protein: protein || 0 } };
        const bc = getBarcodes(); bc[cur.code] = rec; save('barcodes', bc);
        return finishAdd({ name, kcal: kcal || 0, protein: protein || 0 }, false);
      }
      if (a === 'add') {
        const kcal = num($('#p-kcal', sheet).value) || 0, protein = num($('#p-prot', sheet).value) || 0;
        if (!kcal && !protein) { toast('הכמות יוצאת 0'); return; }
        finishAdd({ name: cur.name, kcal, protein }, $('#p-fav', sheet).checked);
      }
    });
    return { show, close };
  })();

  /* ================================================================
     טיימר מנוחה
     ================================================================ */
  const Timer = (() => {
    let end = 0, iv = null, hideT = null, ctx = null;
    const box = $('#timer'), digits = $('#timer-digits'), label = $('#timer-label');

    // באייפון אפשר להפעיל צליל רק אחרי לחיצה, אז "פותחים" את הצליל בלחיצה על התחלה
    function unlockAudio() {
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
        const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource();
        s.buffer = b; s.connect(ctx.destination); s.start(0);
      } catch { /* בלי צליל */ }
    }
    function beep() {
      if (!ctx) return;
      const t0 = ctx.currentTime;
      [0, 0.3, 0.6].forEach((dt, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = i === 2 ? 1320 : 880;
        g.gain.setValueAtTime(0.0001, t0 + dt);
        g.gain.exponentialRampToValueAtTime(0.5, t0 + dt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.22);
        o.connect(g); g.connect(ctx.destination);
        o.start(t0 + dt); o.stop(t0 + dt + 0.25);
      });
    }
    const fmt = (s) => `${Math.floor(s / 60)}:${pad(s % 60)}`;
    function tick() {
      const left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) return finish();
      digits.textContent = fmt(left);
    }
    function start(seconds, name) {
      unlockAudio();
      clearInterval(iv); clearTimeout(hideT);
      end = Date.now() + seconds * 1000;
      label.textContent = `מנוחה · ${name || ''}`;
      box.classList.remove('hidden', 'finished');
      document.body.classList.add('timer-on');
      tick();
      iv = setInterval(tick, 250);
    }
    function finish() {
      clearInterval(iv); iv = null;
      digits.textContent = '0:00';
      label.textContent = 'המנוחה נגמרה. לסט הבא! 💪';
      box.classList.add('finished');
      beep();
      if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]);
      hideT = setTimeout(stop, 6000);
    }
    function stop() {
      clearInterval(iv); clearTimeout(hideT); iv = null;
      box.classList.add('hidden');
      box.classList.remove('finished');
      document.body.classList.remove('timer-on');
    }
    function adjust(sec) {
      if (!iv) return;
      end = Math.max(Date.now() + 1000, end + sec * 1000);
      tick();
    }
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-timer]');
      if (!b) return;
      const a = b.dataset.timer;
      if (a === 'stop') stop(); else adjust(parseInt(a, 10));
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && iv) tick(); });
    return { start, stop };
  })();

  /* ================================================================
     ניווט והפעלה
     ================================================================ */
  function showTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
    document.body.dataset.tab = name;
    markTraining();
    if (name === 'progress') renderProgress();
    if (name === 'plan') renderPlan();
    if (name === 'food') renderFood(); // היום יכול להתחלף כשהאפליקציה פתוחה
    if (name === 'log' && !getDraft()) { if (logView !== 'done') renderLog(); }
    window.scrollTo(0, 0);
    try { sessionStorage.setItem('aa-tab', name); } catch { /* */ }
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

  // באימון פעיל מסתירים את הכותרת, כדי שיהיה יותר מקום לסטים
  function markTraining() { document.body.classList.toggle('training', document.body.dataset.tab === 'log' && !!getDraft()); }
  function renderAll() { renderPlan(); renderLog(); renderFood(); renderProgress(); }

  /* ---------------- משתמש ----------------
     בפתיחה הראשונה כל מתאמן חדש כותב שם ומייל ומקבל קוד במייל. אחרי האישור
     הטלפון זוכר אותו לתמיד, וכל הנתונים שלו נשמרים תחת המזהה שלו. */
  const PROFILE_KEY = 'aa:profile';
  const getProfile = () => { try { return JSON.parse(localStorage.getItem(PROFILE_KEY)); } catch { return null; } };
  const setProfile = (p) => localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  const emailId = (e) => {
    let h = 5381;
    for (const ch of e) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
    return 'u' + h.toString(36);
  };
  // מתאמן שכבר השתמש באפליקציה לפני שהיו משתמשים (תומר) ממשיך בלי להתחבר
  function legacyProfile() {
    const prefix = `aa:${cfg.id}:`;
    for (let i = 0; i < localStorage.length; i++) {
      if ((localStorage.key(i) || '').startsWith(prefix)) return { id: cfg.id, name: cfg.client.name, email: '', legacy: true };
    }
    return null;
  }

  const LOGIN_ERRORS = {
    bad_email: 'כתובת המייל לא תקינה.',
    wait: 'רגע, קוד נשלח ממש עכשיו. בדקו את המייל (גם בספאם).',
    limit: 'נשלחו יותר מדי קודים היום. נסו מחר או פנו למאמן.',
    mail_failed: 'לא הצלחתי לשלוח מייל. נסו שוב או פנו למאמן.',
    expired: 'הקוד פג. בקשו קוד חדש.',
    too_many: 'יותר מדי ניסיונות. בקשו קוד חדש.',
    bad_code: 'הקוד לא נכון. נסו שוב.'
  };

  function showLogin(done, again) {
    document.body.classList.add('login-on');
    const el = document.createElement('div');
    el.id = 'login';
    document.body.appendChild(el);
    let step = 'details', name = (again && cfg.client.name) || '', email = (again && cfg.client.email) || '', busy = false;
    const keepId = again ? cfg.id : '';
    const ios = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
    const call = async (body) => {
      if (navigator.onLine === false) throw new Error('offline');
      const res = await fetch(syncUrl(), { method: 'POST', body: JSON.stringify(body) });
      const ans = await res.json();
      if (!ans || !ans.ok) throw new Error((ans && ans.error) || 'server');
      return ans;
    };
    const errText = (e) => LOGIN_ERRORS[e.message] || (e.message === 'offline' ? 'צריך אינטרנט בפעם הראשונה.' : 'משהו השתבש. בדקו את החיבור ונסו שוב.');
    const finish = (p) => { setProfile(p); el.remove(); document.body.classList.remove('login-on'); done(p); };

    function render(msg = '') {
      el.innerHTML = step === 'details' ? `
        <form class="card login-card" id="login-form" autocomplete="on">
          <h2>ברוכים הבאים</h2>
          ${again ? '' : `<p>כאן תמצא את תוכנית האימון שלך, יומן אימונים ומעקב תזונה. ${esc((cfg.coach && cfg.coach.name) || 'המאמן')} מלווה אותך ורואה את ההתקדמות.</p>
          ${ios ? '<div class="est-miss">באייפון: לפני שמתחברים, לחץ ב-Safari על כפתור השיתוף (ריבוע עם חץ למעלה), בחר "הוסף למסך הבית", ופתח את האפליקציה מהאייקון החדש.</div>' : ''}`}
          <p class="muted">פעם אחת בלבד: איך קוראים לך${syncUrl() ? ', ולאיזה מייל לשלוח קוד כניסה' : ''}?</p>
          <input class="input" name="name" placeholder="שם" autocomplete="name" value="${esc(name)}" required>
          ${syncUrl() ? `<input class="input" name="email" type="email" inputmode="email" autocomplete="email" dir="ltr" placeholder="name@gmail.com" value="${esc(email)}" required>` : ''}
          ${msg ? `<div class="est-miss">${esc(msg)}</div>` : ''}
          <button type="submit" class="btn block" ${busy ? 'disabled' : ''}>${busy ? 'שולח…' : syncUrl() ? 'שלחו לי קוד' : 'המשך'}</button>
        </form>` : `
        <form class="card login-card" id="code-form" autocomplete="on">
          <h2>בדקו את המייל 📩</h2>
          <p class="muted">שלחנו קוד בן 6 ספרות אל <b dir="ltr">${esc(email)}</b>. לא הגיע? בדקו גם בספאם.</p>
          <input class="input code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" dir="ltr" required>
          ${msg ? `<div class="est-miss">${esc(msg)}</div>` : ''}
          <button type="submit" class="btn block" ${busy ? 'disabled' : ''}>${busy ? 'בודק…' : 'כניסה'}</button>
          <div class="btn-row"><button type="button" class="btn ghost small" id="resend">שליחה מחדש</button>
          <button type="button" class="btn ghost small" id="change-email">שינוי מייל</button></div>
        </form>`;
      const first = el.querySelector('input'); if (first && !first.value) first.focus();
    }

    el.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const f = e.target;
      if (f.id === 'login-form') {
        name = f.name.value.trim();
        if (!name) return;
        if (!syncUrl()) return finish({ id: emailId(name), name, email: '' });
        email = f.email.value.trim().toLowerCase();
        busy = true; render();
        try { await call({ action: 'login', name, email }); busy = false; step = 'code'; render(); }
        catch (err) { busy = false; if (err.message === 'wait') { step = 'code'; render(errText(err)); } else render(errText(err)); }
      } else {
        const code = f.code.value.replace(/\D/g, '');
        busy = true; render();
        try {
          const ans = await call({ action: 'verify', email, code, name });
          finish({ id: keepId || emailId(email), name: ans.name || name, email, token: ans.token || '', fresh: true });
        } catch (err) { busy = false; render(errText(err)); }
      }
    });
    el.addEventListener('click', async (e) => {
      if (e.target.id === 'change-email') { step = 'details'; render(); }
      if (e.target.id === 'resend') {
        try { await call({ action: 'login', name, email }); render('נשלח קוד חדש.'); }
        catch (err) { render(errText(err)); }
      }
    });
    render();
  }

  function logout() {
    if (!confirm('להתנתק? הנתונים שלך נשארים שמורים בטלפון ויחזרו כשתתחבר שוב עם אותו מייל.')) return;
    if (token) api({ action: 'logout' }).catch(() => {});
    localStorage.removeItem(PROFILE_KEY);
    try { sessionStorage.removeItem('aa-tab'); } catch { /* */ }
    setTimeout(() => location.reload(), 400);
  }

  let baseId = '', basePlan = null; // התוכנית שעוד יושבת ב-client.json, עד שהיא עוברת לגיליון
  const pickPlan = (c) => { const p = { goal: c.goal || (c.client && c.client.goal) || '' }; PLAN_FIELDS.forEach((f) => { p[f] = c[f]; }); return p; };

  async function init() {
    try {
      const res = await fetch('data/client.json', { cache: 'no-cache' });
      cfg = await res.json();
      baseId = cfg.id;
      basePlan = cfg.workouts && cfg.workouts.length ? pickPlan(cfg) : null;
      fetch('data/foods.json').then((r) => r.json()).then((d) => window.FoodCalc && FoodCalc.setFoods(d.foods)).catch(() => {});
    } catch {
      $('#screen-plan').innerHTML = '<div class="card center">לא הצלחתי לטעון את התוכנית. נסה לפתוח שוב עם אינטרנט.</div>';
      return;
    }
    const profile = getProfile() || legacyProfile();
    if (!profile) { showLogin(start); return; }
    if (!getProfile()) setProfile(profile);
    start(profile);
  }

  // החלקים בקובץ שהם התוכנית האישית (לא הגדרות כלליות)
  const PLAN_FIELDS = ['schedule', 'setsByWeek', 'firstWeekRepeat', 'painLabel', 'nutrition', 'rules', 'warmup', 'cooldown', 'workouts'];

  /* התוכנית מגיעה מהגיליון הפרטי, רק עם אסימון. התוכנית האחרונה נשמרת בטלפון לשימוש בלי אינטרנט.
     הקבצים הציבוריים הם גיבוי זמני, עד שהתוכניות עוברות לגיליון. */
  async function publicPlan() {
    if (cfg.id === baseId && basePlan) return basePlan;
    try {
      const r = await fetch(`data/plans/${cfg.id}.json`, { cache: 'no-cache' });
      if (r.ok) return await r.json();
    } catch { /* אין רשת */ }
    return null;
  }
  async function fetchPlan() {
    if (token) {
      try {
        const ans = await api({ action: 'plan' });
        if (ans.plan) return ans.plan;
      } catch { /* אין רשת או שצריך להתחבר */ }
    }
    return publicPlan();
  }
  function applyPlan(plan) {
    PLAN_FIELDS.forEach((f) => { cfg[f] = plan ? plan[f] : undefined; });
    cfg.client.goal = (plan && plan.goal) || '';
    cfg.noPlan = !(plan && plan.workouts && plan.workouts.length);
    planWorkoutId = null;
  }
  async function refreshPlan() {
    const plan = await fetchPlan();
    if (!plan || getDraft() || JSON.stringify(plan) === JSON.stringify(load('plan', null))) return;
    save('plan', plan);
    applyPlan(plan);
    renderAll();
  }

  /* ----- שחזור מהגיליון: אחרי כניסה מחזירים מה שחסר בטלפון ----- */
  async function restoreFromCloud() {
    const { events } = await api({ action: 'restore' });
    const sessions = getSessions(), meals = getMeals(), checkins = getCheckins();
    const has = (list, id) => list.some((x) => x.id === id);
    let n = 0;
    events.forEach((ev) => {
      const { kind, op, ...x } = ev;
      if (kind === 'workout' && !has(sessions, x.id)) { sessions.push(x); n++; }
      if (kind === 'checkin' && !has(checkins, x.id)) { checkins.push(x); n++; }
      if (kind === 'meal') {
        const day = (meals[x.date] = meals[x.date] || []);
        if (!has(day, x.id)) { day.push({ id: x.id, time: x.time, name: x.name, kcal: x.kcal, protein: x.protein }); n++; }
      }
      if (kind === 'state') {
        const st = getSettings();
        if (!st.startDate && x.startDate) { st.startDate = x.startDate; save('settings', st); }
        if (!getSavedMeals().length && x.savedMeals) save('savedMeals', x.savedMeals);
      }
    });
    Object.values(meals).forEach((l) => l.sort((a, b) => ((a.time || '') < (b.time || '') ? -1 : 1)));
    save('sessions', sessions.sort(byDate)); save('checkins', checkins.sort(byDate)); save('meals', meals);
    if (n) toast(`שוחזרו ${n} רישומים ✓`);
  }

  /* ----- הסכמה: פעם אחת, לפני שנשלח משהו ----- */
  function showConsent() {
    return new Promise((done) => {
      document.body.classList.add('login-on');
      const el = document.createElement('div');
      el.id = 'login';
      const coach = esc((cfg.coach && cfg.coach.name) || 'המאמן');
      el.innerHTML = `<form class="card login-card" id="consent-form">
        <h2>לפני שמתחילים</h2>
        ${cfg.coach && cfg.coach.note ? `<p>${esc(cfg.coach.note)}</p>` : ''}
        <ul class="list-plain">
          <li><b>מה נשמר</b><span class="muted small-text">שם, מייל, אימונים, ארוחות, משקל, היקף מותניים, ומה שתכתוב על כאב.</span></li>
          <li><b>מי רואה</b><span class="muted small-text">${coach} בלבד, כדי ללוות אותך. הנתונים נשמרים בטלפון שלך ובגיליון גוגל פרטי.</span></li>
          <li><b>צילום ארוחה</b><span class="muted small-text">התמונה נשלחת לשירות AI של Anthropic כדי להעריך קלוריות. לא חובה להשתמש בזה.</span></li>
          <li><b>פרסום</b><span class="muted small-text">שום תוצאה או תמונה שלך לא תפורסם בלי לבקש ממך בנפרד.</span></li>
          <li><b>הבחירה שלך</b><span class="muted small-text">לא חובה למסור נתונים, אבל בלעדיהם אי אפשר ללוות דרך האפליקציה. אפשר לבקש עותק או מחיקה בכל זמן.</span></li>
        </ul>
        <label class="check"><input type="checkbox" required> קראתי ואני מסכים</label>
        <button type="submit" class="btn block">המשך</button>
      </form>`;
      document.body.appendChild(el);
      el.addEventListener('submit', (e) => {
        e.preventDefault();
        const st = getSettings(); st.consentAt = new Date().toISOString(); save('settings', st);
        el.remove(); document.body.classList.remove('login-on');
        done();
      });
    });
  }

  /* ================================================================
     מסך 4: התקדמות וצ'ק-אין שבועי
     ================================================================ */
  const daysSince = (k) => Math.floor((parseDay(dayKey()) - parseDay(k)) / 86400000);
  function checkinDue() {
    const c = getCheckins();
    return !c.length || daysSince(c[c.length - 1].date) >= 7;
  }
  function measureView(field, label, unit) {
    const pts = getCheckins().filter((c) => c[field] != null).map((c) => ({ date: parseDay(c.date), val: c[field] }));
    if (!pts.length) return '';
    const diff = Math.round((pts[pts.length - 1].val - pts[0].val) * 10) / 10;
    return `<div class="card"><div class="client-head"><b>${label}</b><span><b dir="ltr">${pts[pts.length - 1].val}</b> ${unit}</span></div>
      ${pts.length > 1 ? `<div class="muted small-text"><bdi dir="ltr">${diff > 0 ? '+' : ''}${diff}</bdi> ${unit} מהמדידה הראשונה</div>${lineChart(pts, label)}`
        : '<p class="muted small-text" style="margin:6px 0 0">זו נקודת ההתחלה. הגרף יופיע אחרי המדידה הבאה.</p>'}</div>`;
  }
  let editCheckin = false;
  function renderProgress() {
    const list = getCheckins();
    const open = checkinDue() || editCheckin;
    const last7 = getSessions().filter((s) => Date.now() - new Date(s.date) < 7 * 86400000).length;
    const scale = (name, label, lo, hi) => `<fieldset class="scale"><legend>${label}</legend><div>
      ${[1, 2, 3, 4, 5].map((v) => `<label><input type="radio" name="${name}" value="${v}"><span>${v}</span></label>`).join('')}</div>
      <p class="muted small-text"><span>${lo}</span><span>${hi}</span></p></fieldset>`;
    $('#screen-progress').innerHTML = `
      <div class="card accent">
        <div class="client-name">${list.length ? 'צ׳ק-אין שבועי' : 'מדידה ראשונה'}</div>
        ${open ? `<p class="muted small-text" style="margin:6px 0 0">פעם בשבוע, באותו יום ובאותה שעה, בבוקר לפני האוכל. המשקל קופץ מיום ליום, אז מסתכלים על הכיוון לאורך שבועות.</p>`
          : `<p class="muted small-text" style="margin:6px 0 10px">נעשה השבוע ✓ הבא בעוד ${7 - daysSince(list[list.length - 1].date)} ימים.</p>
            <div class="btn-row"><button type="button" class="btn small" data-ci-wa>💬 שליחה למאמן</button><button type="button" class="btn small ghost" data-ci-edit>תיקון</button></div>`}
      </div>
      ${open ? `<form class="card" id="checkin-form" autocomplete="off">
        <div class="form-grid">
          <label class="field"><span>משקל (ק״ג)</span><input class="input" name="weight" type="number" inputmode="decimal" min="30" max="300" step="0.1"></label>
          <label class="field"><span>היקף מותניים (ס״מ)</span><input class="input" name="waist" type="number" inputmode="decimal" min="40" max="220" step="0.5"></label>
          <p class="muted small-text full" style="margin:0">מותניים: סרט מדידה בגובה הטבור, אחרי נשיפה רגילה, בלי להכניס את הבטן.</p>
        </div>
        ${list.length || !cfg.noPlan ? `
        <label class="field" style="margin-top:14px"><span>כמה אימונים עשית השבוע?</span><input class="input" name="workouts" type="number" inputmode="numeric" min="0" max="14" value="${last7}"></label>
        ${scale('food', 'איך היה האוכל השבוע?', 'קשה מאוד', 'לפי התוכנית')}
        ${scale('sleep', 'איך ישנת?', 'גרוע', 'מצוין')}
        <label class="field"><span>מה היה הכי קשה, ומה אתה צריך ממני?</span><textarea name="note" rows="3"></textarea></label>` : ''}
        <button type="submit" class="btn block" style="margin-top:14px">שמירה</button>
      </form>` : ''}
      ${list.length ? `<div class="section-title"><h2>השינוי שלך</h2></div>
        ${measureView('waist', 'היקף מותניים', 'ס״מ')}${measureView('weight', 'משקל', 'ק״ג')}
        <p class="muted small-text" style="margin:0 4px 14px">מותניים יורדים והמשקל כמעט לא זז? זה יכול לקרות כשבונים שריר ויורדים בשומן יחד.</p>` : ''}
    `;
    if (editCheckin && list.length) {
      const c = list[list.length - 1], f = $('#checkin-form');
      ['weight', 'waist', 'workouts', 'food', 'sleep', 'note'].forEach((k) => { if (f[k] && c[k] != null) f[k].value = c[k]; });
    }
  }
  const checkinText = (c) => [`צ׳ק-אין שבועי: ${cfg.client.name}`, `📅 ${fmtDate(parseDay(c.date))}`,
    c.weight != null && `משקל: ${c.weight} ק״ג`, c.waist != null && `מותניים: ${c.waist} ס״מ`,
    c.workouts != null && `אימונים השבוע: ${c.workouts}`, c.food != null && `אוכל: ${c.food}/5`, c.sleep != null && `שינה: ${c.sleep}/5`,
    c.note && `📝 ${c.note}`].filter(Boolean).join('\n');
  $('#screen-progress').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const val = (k) => (f[k] && f[k].value !== '' ? num(f[k].value) : null);
    const list = getCheckins();
    const old = editCheckin ? list.pop() : null;
    const c = { id: old ? old.id : uid(), date: old ? old.date : dayKey(), weight: val('weight'), waist: val('waist'),
      workouts: val('workouts'), food: val('food'), sleep: val('sleep'), note: f.note ? f.note.value.trim() : '' };
    if (c.weight == null && c.waist == null && c.food == null && c.sleep == null && !c.note) { toast('עוד לא מילאת כלום'); return; }
    list.push(c);
    save('checkins', list);
    queue(checkinEvent(c));
    editCheckin = false;
    renderProgress();
    window.scrollTo(0, 0);
    toast('נשמר ✓');
  });
  $('#screen-progress').addEventListener('click', (e) => {
    if (e.target.closest('[data-ci-edit]')) { editCheckin = true; renderProgress(); }
    if (e.target.closest('[data-ci-wa]')) { const l = getCheckins(); messageCoach(checkinText(l[l.length - 1])); }
  });

  async function start(profile) {
    cfg.id = profile.id;
    cfg.client.name = profile.name;
    cfg.client.email = profile.email || '';
    token = profile.token || '';
    if (!getSettings().consentAt) await showConsent();
    if (profile.fresh) {
      if (token && navigator.onLine !== false) await restoreFromCloud().catch(() => toast('השחזור לא הצליח. התנתק והתחבר שוב כדי לנסות.', 5000));
      const { fresh, ...p } = profile; setProfile(p);
    }
    let plan = load('plan', null);
    if (!plan) { plan = await fetchPlan(); if (plan) save('plan', plan); } else refreshPlan();
    applyPlan(plan);
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
    renderAll();
    backfillSync();
    flushSync();
    // השרת כבר דורש הזדהות, והטלפון הזה עוד לא מחובר
    if (!token && syncUrl() && navigator.onLine !== false) {
      fetch(syncUrl(), { method: 'POST', body: '{"action":"ping"}' }).then((r) => r.json()).then((a) => { if (a.v >= 2) askLogin(); }).catch(() => {});
    }
    window.addEventListener('online', flushSync);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flushSync(); });
    setInterval(() => { if (load('outbox', []).length) flushSync(); }, 60000);
    let tab = 'plan';
    try { tab = sessionStorage.getItem('aa-tab') || 'plan'; } catch { /* */ }
    if (getDraft()) tab = 'log'; // אימון באמצע? חוזרים אליו
    showTab(tab);
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  init();
})();
