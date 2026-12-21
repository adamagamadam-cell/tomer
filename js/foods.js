/* מחשבון אוכל: מקבל טקסט חופשי בעברית ("3 תותים ובננה", "כוס אורז וחצי",
   "100 גרם עוף") ומחזיר הערכה של קלוריות וחלבון לפי data/foods.json.
   כל הערכים ממוצעים. */
(function (root) {
  'use strict';

  const NUM_WORDS = {
    'אחד': 1, 'אחת': 1, 'שניים': 2, 'שתיים': 2, 'שני': 2, 'שתי': 2, 'זוג': 2,
    'שלוש': 3, 'שלושה': 3, 'ארבע': 4, 'ארבעה': 4, 'חמש': 5, 'חמישה': 5,
    'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7, 'שמונה': 8, 'תשע': 9, 'תשעה': 9,
    'עשר': 10, 'עשרה': 10, 'חצי': 0.5, 'רבע': 0.25, 'שליש': 1 / 3
  };

  // מידות: צורה בטקסט → מידה, ומשקל ברירת מחדל בגרם (null = לפי משקל היחידה של המזון)
  const UNIT_FORMS = {
    'כוס': 'כוס', 'כוסות': 'כוס', 'ספל': 'כוס', 'כוסות של': 'כוס',
    'כף': 'כף', 'כפות': 'כף',
    'כפית': 'כפית', 'כפיות': 'כפית',
    'פרוסה': 'פרוסה', 'פרוסות': 'פרוסה', 'פרוסת': 'פרוסה',
    'חופן': 'חופן', 'חופנים': 'חופן', 'חופני': 'חופן',
    'קערה': 'קערה', 'קערות': 'קערה', 'קערית': 'קערה', 'קערת': 'קערה',
    'צלחת': 'צלחת', 'צלחות': 'צלחת',
    'גביע': 'גביע', 'גביעים': 'גביע', 'גביעי': 'גביע',
    'קופסה': 'קופסה', 'קופסא': 'קופסה', 'קופסאות': 'קופסה', 'קופסת': 'קופסה',
    'פחית': 'פחית', 'פחיות': 'פחית',
    'בקבוק': 'בקבוק', 'בקבוקים': 'בקבוק', 'בקבוקי': 'בקבוק',
    'שקית': 'שקית', 'שקיות': 'שקית',
    'סקופ': 'סקופ', 'סקופים': 'סקופ', 'סקופי': 'סקופ', 'מצקת': 'סקופ',
    'מנה': 'מנה', 'מנות': 'מנה', 'מנת': 'מנה',
    'משולש': 'משולש', 'משולשים': 'משולש', 'משולשי': 'משולש',
    'קוביה': 'קוביה', 'קובייה': 'קוביה', 'קוביות': 'קוביה',
    'כדור': 'כדור', 'כדורים': 'כדור', 'כדורי': 'כדור',
    'יחידה': 'יחידה', 'יחידות': 'יחידה',
    'חתיכה': 'חתיכה', 'חתיכות': 'חתיכה', 'חתיכת': 'חתיכה',
    'שורה': 'שורה', 'שורות': 'שורה',
    'טבלה': 'טבלה', 'טבלת': 'טבלה',
    'קלח': 'קלח', 'קלחים': 'קלח',
    'אשכול': 'אשכול', 'עלה': 'עלה', 'עלים': 'עלה', 'פרח': 'פרח', 'פרחים': 'פרח',
    'מחבת': 'מחבת', 'מגש': 'מגש', 'שוק': 'שוק',
    'רול': 'רול', 'רולים': 'רול', 'רולי': 'רול',
    'שיפוד': 'שיפוד', 'שיפודי': 'שיפוד',
    'כוסית': 'כוסית', 'כוסיות': 'כוסית', 'שוט': 'שוט', 'שוטים': 'שוט', "צ'ייסר": 'שוט',
    'מקל': 'מקל', 'מקלות': 'מקל', 'חבילה': 'חבילה', 'חבילות': 'חבילה', 'חבילת': 'חבילה',
    'גרם': 'גרם', 'גר': 'גרם', 'ג': 'גרם', "ג'": 'גרם', 'גרמים': 'גרם',
    'קילו': 'קילו', 'ק"ג': 'קילו', 'קג': 'קילו',
    'מ"ל': 'מל', 'מל': 'מל', 'ליטר': 'ליטר'
  };
  const UNIT_GRAMS = {
    'כוס': 200, 'כף': 15, 'כפית': 5, 'פרוסה': 30, 'חופן': 30, 'קערה': 250, 'צלחת': 300,
    'גביע': 200, 'קופסה': 160, 'פחית': 330, 'בקבוק': 500, 'שקית': 50, 'סקופ': 30,
    'משולש': 110, 'קוביה': 5, 'שורה': 20, 'טבלה': 100, 'מגש': 800,
    'גרם': 1, 'קילו': 1000, 'מל': 1, 'ליטר': 1000,
    'מנה': null, 'כדור': null, 'יחידה': null, 'חתיכה': null, 'קלח': null,
    'אשכול': null, 'עלה': null, 'פרח': null, 'מחבת': null, 'שוק': null,
    'רול': null, 'שיפוד': null, 'מקל': null, 'כוסית': 40, 'שוט': 40, 'חבילה': 200
  };
  const SIZE = {
    'גדול': 1.3, 'גדולה': 1.3, 'גדולים': 1.3, 'גדולות': 1.3, 'ענק': 1.6, 'ענקית': 1.6,
    'קטן': 0.7, 'קטנה': 0.7, 'קטנים': 0.7, 'קטנות': 0.7,
    'בינוני': 1, 'בינונית': 1, 'בינוניים': 1, 'בינוניות': 1
  };
  const STOP = new Set([
    'ו', 'עם', 'של', 'גם', 'וגם', 'ועוד', 'עוד', 'קצת', 'בערך', 'על', 'בתוך', 'פלוס',
    'אכלתי', 'שתיתי', 'לארוחת', 'ארוחת', 'בוקר', 'צהריים', 'צהרים', 'ערב', 'ביניים',
    'כמה', 'מלא', 'מלאה', 'שלם', 'שלמה', 'טרי', 'טריים', 'טרייה', 'מבושל', 'מבושלת',
    'אפוי', 'אפויה', 'צלוי', 'צלויה', 'על האש', 'מטוגן', 'מטוגנת', 'ביתי', 'ביתית',
    'x', '×', '-', 'בלי', 'וחצי', 'ברוטב'
  ]);

  const norm = (s) => String(s || '')
    .replace(/[\u0591-\u05C7]/g, '')          // ניקוד
    .replace(/[״“”]/g, '"').replace(/[׳‘’`]/g, "'")
    .replace(/(\d)([\u05D0-\u05EA])/g, '$1 $2') // "3תותים" → "3 תותים"
    .replace(/([\u05D0-\u05EA])(\d)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const BOUND = '[\\s,.+;:!?()\\-/]';

  let index = null;

  function setFoods(list) {
    const aliases = [];
    list.forEach((f) => f.n.forEach((a) => {
      const na = norm(a);
      aliases.push({
        food: f, alias: na,
        re: new RegExp(`(^|${BOUND})([והבלמשכ]{0,2})(${escRe(na)})(?=$|${BOUND})`, 'gi')
      });
    }));
    aliases.sort((x, y) => y.alias.length - x.alias.length);
    index = aliases;
  }

  // מוצא מספר (ספרות או מילה) ומידה בתוך קטע טקסט
  function readQty(text) {
    const tokens = norm(text).split(' ').filter(Boolean);
    let qty = null, unit = null, unitWord = '', size = 1, half = false, used = [];
    tokens.forEach((raw) => {
      let t = raw.replace(/^[,.()]+|[,.()]+$/g, '');
      if (!t) return;
      if (t === 'וחצי') { half = true; used.push(raw); return; }
      const base = t.length > 1 && t[0] === 'ו' ? t.slice(1) : t;
      for (const w of [t, base]) {
        if (/^\d+([.,]\d+)?$/.test(w)) { qty = parseFloat(w.replace(',', '.')); used.push(raw); return; }
        if (/^\d+\/\d+$/.test(w)) { const [a, b] = w.split('/').map(Number); if (b) qty = a / b; used.push(raw); return; }
        if (NUM_WORDS[w] != null) { qty = NUM_WORDS[w]; used.push(raw); return; }
        if (UNIT_FORMS[w]) { unit = UNIT_FORMS[w]; unitWord = w; used.push(raw); return; }
        if (SIZE[w]) { size = SIZE[w]; used.push(raw); return; }
        if (STOP.has(w)) { used.push(raw); return; }
      }
    });
    if (half) qty = (qty || 1) + 0.5;
    const unknown = tokens.filter((t) => !used.includes(t) && /[\u05D0-\u05EAa-z]{2,}/i.test(t));
    return { qty, unit, unitWord, size, unknown, found: qty != null || unit != null };
  }

  function fmtQty(q) {
    if (q === 0.5) return 'חצי';
    if (q === 0.25) return 'רבע';
    return String(Math.round(q * 100) / 100);
  }

  function estimate(text) {
    if (!index) return { items: [], unknown: [], kcal: 0, protein: 0 };
    const s = norm(text);
    if (!s) return { items: [], unknown: [], kcal: 0, protein: 0 };

    // 1) מוצאים את כל המזונות (קודם שמות ארוכים, בלי חפיפות)
    const covered = new Array(s.length).fill(false);
    const matches = [];
    index.forEach(({ food, alias, re }) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s))) {
        const start = m.index + m[1].length;            // כולל אות "ו/ה" שבהתחלה
        const end = start + m[2].length + m[3].length;
        let free = true;
        for (let i = start; i < end; i++) if (covered[i]) { free = false; break; }
        if (free) {
          for (let i = start; i < end; i++) covered[i] = true;
          matches.push({ food, alias: m[3], start, end });
        }
        if (re.lastIndex === m.index) re.lastIndex++;
      }
    });
    matches.sort((a, b) => a.start - b.start);

    // 2) לכל מזון: הכמות שכתובה לפניו (או אחריו, באחרון)
    const items = [];
    let unknown = [];
    let prevEnd = 0;
    matches.forEach((m, i) => {
      let q = readQty(s.slice(prevEnd, m.start));
      unknown = unknown.concat(q.unknown);
      if (i === matches.length - 1) {
        const after = readQty(s.slice(m.end));
        if (!q.found && after.found) q = { ...after, size: after.size !== 1 ? after.size : q.size };
        unknown = unknown.concat(after.unknown);
      }
      prevEnd = m.end;
      const next = matches[i + 1];
      const afterSize = readQty(s.slice(m.end, next ? next.start : s.length)).size;
      const size = afterSize !== 1 ? afterSize : (q.unit ? q.size : 1);

      const f = m.food;
      let qty = q.qty != null ? q.qty : 1;
      let unitG;
      if (q.unit && f.u && f.u[q.unit] != null) unitG = f.u[q.unit];
      else if (q.unit && UNIT_GRAMS[q.unit] != null) unitG = UNIT_GRAMS[q.unit];
      else unitG = f.g;
      if ((q.unit === 'גרם' || q.unit === 'מל') && q.qty == null) qty = 100;
      let portion = false;
      // בלי כמות ובלי מידה, ולמזון יש "מנה רגילה" (סושי = רול, אגוזים מעורבים = חופן)
      if (q.qty == null && !q.unit && f.d) { unitG = f.d; portion = true; }
      // רבים בלי מספר ("תותים", "ביצים"): מנה סבירה במקום יחידה אחת
      if (!portion && q.qty == null && !q.unit && m.alias !== norm(f.n[0]) && /(ים|ות|י)$/.test(m.alias.split(' ')[0])) {
        const u = f.u || {};
        if (f.g < 40) unitG = (f.k > 300 ? (u['חופן'] || u['כוס']) : (u['כוס'] || u['חופן'])) || f.g * 3;
        else qty = 2;
        portion = true;
      }
      const grams = qty * unitG * size;
      const kcal = grams * f.k / 100;
      const protein = grams * f.p / 100;
      const label = [
        q.qty != null || q.unit ? fmtQty(qty) : '',
        q.unitWord,
        m.alias
      ].filter(Boolean).join(' ').replace(/^1 (?=\S+ \S)/, '');
      items.push({ label: portion ? `${label} (מנה ממוצעת)` : label, grams: Math.round(grams), kcal, protein });
    });
    if (!matches.length) unknown = readQty(s).unknown;

    const kcal = items.reduce((a, x) => a + x.kcal, 0);
    const protein = items.reduce((a, x) => a + x.protein, 0);
    return {
      items: items.map((x) => ({ ...x, kcal: Math.round(x.kcal), protein: Math.round(x.protein * 10) / 10 })),
      unknown: Array.from(new Set(unknown.map((u) => (u.length > 2 && u[0] === 'ו' ? u.slice(1) : u)))),
      kcal: Math.round(kcal),
      protein: Math.round(protein * 10) / 10
    };
  }

  const api = { setFoods, estimate, norm };
  root.FoodCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
