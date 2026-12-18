// Calculs purs (aucun DOM) : utilisables dans le navigateur (window.Calc) et dans Node (tests).
(function () {
  'use strict';

  const DEFAULTS = {
    from: '', // date d'effet ('' = depuis toujours)
    rate: 0, tax: 0, mode: 'mensualise', // 'mensualise' | 'reel'
    quarter: true, // heures arrondies au quart d'heure supérieur
    homeInOT: false, payHomeCompany: true,
    otThreshold: 35, otBand: 8, ot1: 25, ot2: 50,
    night: 50, sunday: 50, mayDay: 100, nightExtra: 10, majoMode: 'salaire', // 'salaire' | 'repos'
    cotis: 22, otReduction: 11.31, otTaxCap: 7500, fixedDeductions: 0,
    congeHours: 7, // heures payées par jour de congé (mode heures réelles ; en mensualisé, déjà dans la base)
    allowLunch: 0, allowDinner: 0, allowNight: 0, allowNightParis: 0, // indemnités en € (non soumises), cochées jour par jour
  };
  const MONTH_HOURS = 151.67;
  const NIGHT_START = 21 * 60, NIGHT_END = 5 * 60; // nuit 21 h – 5 h (règle de l'entreprise)

  const pad = n => String(n).padStart(2, '0');
  const toMin = s => /^\d{1,2}:\d{2}$/.test(s || '') ? +s.split(':')[0] * 60 + +s.split(':')[1] : null;
  const ceilQuarter = hm => { const m = Math.ceil(toMin(hm) / 15) * 15 % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
  const parseNum = s => Number(String(s ?? '').replace(/\s/g, '').replace(',', '.'));
  const fmtDur = min => {
    const m = Math.round(Math.abs(min || 0));
    return `${min < 0 ? '-' : ''}${Math.floor(m / 60)} h ${pad(m % 60)}`;
  };

  // Dates en jours UTC : pas de piège heure d'été.
  const dayNum = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
  const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const addDays = (iso, n) => isoOf(dayNum(iso) + n);
  const weekday = iso => (new Date(dayNum(iso) * 864e5).getUTCDay() + 6) % 7; // 0 = lundi
  const mondayOf = iso => addDays(iso, -weekday(iso));

  function easter(y) { // algorithme de Meeus/Butcher
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mo = Math.floor((h + l - 7 * m + 114) / 31), da = (h + l - 7 * m + 114) % 31 + 1;
    return `${y}-${pad(mo)}-${pad(da)}`;
  }
  const holidayCache = {};
  function holidays(y) { // jours fériés de métropole
    if (!holidayCache[y]) {
      const e = easter(y);
      holidayCache[y] = new Set(['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map(md => `${y}-${md}`)
        .concat([addDays(e, 1), addDays(e, 39), addDays(e, 50)])); // lundi de Pâques, Ascension, lundi de Pentecôte
    }
    return holidayCache[y];
  }
  // '' jour ordinaire, 'F' dimanche ou férié, 'M' 1er mai
  const kindOf = iso => iso.slice(5) === '05-01' ? 'M' : (weekday(iso) === 6 || holidays(+iso.slice(0, 4)).has(iso)) ? 'F' : '';

  function settingsAt(hist, iso) {
    let s = {};
    for (const h of hist || []) if (h.from <= iso) s = h; // hist trié par date d'effet
    return { ...DEFAULTS, ...s };
  }

  function analyzeDay(day, s) {
    const stops = day.stops || [];
    const r = { date: day.date, s, status: 'ok', problems: [], ind: day.ind };
    // Absence (congé, maladie, autre) : aucune heure ; le salaire n'est pas ajusté (estimation).
    if (day.absence) return Object.assign(r, { status: 'absent', absence: day.absence.type });
    // En déplacement (hébergement), pas de trajet domicile : ni heure demandée, ni route payée.
    const fromHome = day.start !== 'deplacement', toHome = day.end !== 'deplacement';
    const seq = fromHome ? [['départ maison', day.leave]] : [];
    stops.forEach((st, i) => {
      const n = `${st.type === 'entreprise' || st.type === 'maison' ? st.type : 'chantier'} ${i + 1}`;
      seq.push([`arrivée ${n}`, st.arr], [`départ ${n}`, st.dep]);
    });
    if (toHome) seq.push(['arrivée maison', day.back]);
    const missing = seq.filter(x => toMin(x[1]) === null).map(x => x[0]);
    if (!stops.length) missing.push('au moins un arrêt');
    if (missing.length) { r.status = 'incomplete'; r.problems.push('Il manque : ' + missing.join(', ')); return r; }

    // Passage de minuit : une heure plus petite que la précédente est le lendemain.
    const t = [];
    let off = 0;
    for (const [, v] of seq) {
      let m = (s.quarter ? Math.ceil(toMin(v) / 15) * 15 : toMin(v)) + off;
      if (t.length && m < t[t.length - 1]) { off += 1440; m += 1440; }
      t.push(m);
    }
    if (!fromHome) t.unshift(t[0]); // trajet de durée nulle : les index restent les mêmes
    if (!toHome) t.push(t[t.length - 1]);
    if (t[t.length - 1] - t[0] >= 20 * 60) r.problems.push('plus de 20 h entre le départ et le retour, vérifiez les heures');
    // pause arrondie au quart inférieur : le temps de travail est arrondi au quart supérieur
    const pauseOf = st => s.quarter ? Math.floor((+st.pause || 0) / 15) * 15 : +st.pause || 0;
    stops.forEach((st, i) => {
      if (st.type !== 'maison' && pauseOf(st) > t[2 + 2 * i] - t[1 + 2 * i]) r.problems.push(`pause plus longue que la présence à l'arrêt ${i + 1}`);
    });
    if (r.problems.length) { r.status = 'incoherent'; return r; }

    const base = dayNum(day.date), kinds = {};
    const cat = m => {
      const dn = base + Math.floor(m / 1440), h = m % 1440;
      if (!(dn in kinds)) kinds[dn] = kindOf(isoOf(dn));
      return kinds[dn] + (h >= NIGHT_START || h < NIGHT_END ? 'N' : 'D');
    };
    const B = { D: 0, N: 0, FD: 0, FN: 0, MD: 0, MN: 0 };
    const add = (a, b, pause) => { // minute par minute, la vraie date de chaque minute
      const mins = [];
      for (let m = a; m < b; m++) mins.push(cat(m));
      for (const night of [false, true]) // pause déduite d'abord des heures de jour
        for (let i = 0; i < mins.length && pause > 0; i++)
          if (mins[i] && mins[i].endsWith('N') === night) { mins[i] = null; pause--; }
      mins.forEach(k => k && B[k]++);
    };
    // Arrêt « maison » en milieu de journée : temps non compté, trajets pour y aller et en repartir = route domicile.
    let work = 0, inter = 0, homeMid = 0;
    stops.forEach((st, i) => {
      const a = t[1 + 2 * i], b = t[2 + 2 * i], p = pauseOf(st);
      if (st.type !== 'maison') { work += b - a - p; add(a, b, p); }
      if (i) { // route entre arrêts : route simple, sans majoration
        if (st.type === 'maison' || stops[i - 1].type === 'maison') homeMid += a - t[2 * i];
        else inter += a - t[2 * i];
      }
    });
    const leg1 = t[1] - t[0], leg2 = t[t.length - 1] - t[t.length - 2];
    const unpaid = st => st.type === 'entreprise' && !s.payHomeCompany;
    Object.assign(r, {
      work, inter, counted: work, home: leg1 + leg2 + homeMid,
      homePaid: (unpaid(stops[0]) ? 0 : leg1) + (unpaid(stops[stops.length - 1]) ? 0 : leg2) + homeMid,
      night: B.N, special: B.FD + B.FN + B.MD + B.MN, specialNight: B.FN + B.MN,
      // minutes × pourcentage de majoration (sur le taux de base)
      majoPct: B.N * s.night + B.FD * s.sunday + B.FN * (s.sunday + s.nightExtra) + B.MD * s.mayDay + B.MN * (s.mayDay + s.nightExtra),
    });
    r.total = work + inter + r.home;
    // Toute la route (domicile et entre arrêts) est de la route simple : taux de base, hors heures sup sauf réglage.
    r.routePaid = r.homePaid + inter;
    r.pool = work + (s.homeInOT ? r.routePaid : 0); // heures qui comptent pour les heures sup
    return r;
  }

  // Analyse toutes les journées, puis heures sup (cumul chronologique par semaine) et argent par jour.
  function computeAll(days, hist) {
    const res = days.map(d => analyzeDay(d, settingsAt(hist, d.date))).sort((a, b) => a.date < b.date ? -1 : 1);
    let week = '', cum = 0, year = '', otYear = 0;
    for (const r of res) {
      if (r.status === 'absent') { // congé payé ; maladie et autre : non calculés (estimation)
        const s = r.s;
        r.congePay = r.absence === 'conge' && s.mode === 'reel' ? s.congeHours * s.rate : 0;
        r.congeNet = r.congePay * (1 - s.cotis / 100);
        r.congeTax = s.tax / 100 * r.congeNet;
      }
      if (r.status !== 'ok') continue;
      const s = r.s, thr = s.otThreshold * 60, band = s.otBand * 60;
      const wk = mondayOf(r.date);
      if (wk !== week) { week = wk; cum = 0; }
      const over = x => Math.max(0, x - thr), first = x => Math.min(over(x), band);
      const before = cum;
      cum += r.pool;
      r.ot1 = first(cum) - first(before);
      r.ot2 = (over(cum) - first(cum)) - (over(before) - first(before));

      const rate = s.rate / 60, c = s.cotis / 100, repos = s.majoMode === 'repos';
      r.basePay = s.mode === 'reel' ? (r.pool - r.ot1 - r.ot2) * rate : 0; // mensualisé : dans la base du mois
      r.homePay = s.homeInOT ? 0 : r.routePaid * rate; // paie de toute la route
      r.otBrut1 = r.ot1 * rate * (1 + s.ot1 / 100);
      r.otBrut2 = r.ot2 * rate * (1 + s.ot2 / 100);
      r.otBrut = r.otBrut1 + r.otBrut2;
      r.majo = repos ? 0 : r.majoPct / 100 * rate;
      r.repos = repos ? r.majoPct / 100 : 0; // minutes de repos gagnées
      r.rest = r.basePay + r.homePay + r.majo;
      r.restNet = r.rest * (1 - c);
      r.otNet = r.otBrut * (1 - c + s.otReduction / 100);
      if (r.date.slice(0, 4) !== year) { year = r.date.slice(0, 4); otYear = 0; }
      const exempt = Math.max(0, Math.min(r.otNet, s.otTaxCap - otYear));
      otYear += r.otNet;
      r.tax = s.tax / 100 * (r.restNet + r.otNet - exempt);
      const ind = r.ind || {};
      r.lunches = ind.lunch || ind.meal ? 1 : 0; r.dinners = ind.dinner ? 1 : 0; r.nights = ind.night ? 1 : 0; r.nightsParis = ind.nightParis ? 1 : 0; // meal : ancien nom du repas midi
      r.allow = r.lunches * s.allowLunch + r.dinners * s.allowDinner + r.nights * s.allowNight + r.nightsParis * s.allowNightParis;
    }
    return res;
  }

  const SUM_KEYS = ['work', 'inter', 'home', 'counted', 'total', 'ot1', 'ot2', 'night', 'special', 'specialNight',
    'basePay', 'homePay', 'otBrut1', 'otBrut2', 'otBrut', 'majo', 'repos', 'rest', 'restNet', 'otNet', 'tax', 'allow', 'lunches', 'dinners', 'nights', 'nightsParis'];

  // Totaux d'une période [from, to]. isMonth : ajoute la base mensualisée et les retenues fixes.
  function totals(res, from, to, hist, isMonth) {
    const T = Object.fromEntries(SUM_KEYS.map(k => [k, 0]));
    Object.assign(T, { days: 0, skipped: 0, base: 0, deductions: 0, absences: {}, congePay: 0 });
    for (const r of res) {
      if (r.date < from || r.date > to) continue;
      if (r.status === 'absent') {
        T.absences[r.absence] = (T.absences[r.absence] || 0) + 1;
        T.congePay += r.congePay; T.rest += r.congePay; T.restNet += r.congeNet; T.tax += r.congeTax;
        continue;
      }
      if (r.status !== 'ok') { T.skipped++; continue; }
      T.days++;
      SUM_KEYS.forEach(k => { T[k] += r[k]; });
    }
    if (isMonth) {
      const s = settingsAt(hist, from), c = s.cotis / 100;
      if (s.mode === 'mensualise') T.base = MONTH_HOURS * s.rate;
      T.deductions = s.fixedDeductions;
      const extraNet = T.base * (1 - c) - T.deductions;
      T.rest += T.base;
      T.restNet += extraNet;
      T.tax += s.tax / 100 * extraNet;
    }
    T.tax = Math.max(0, T.tax);
    T.brut = T.rest + T.otBrut;
    T.net = T.restNet + T.otNet + T.allow; // indemnités : ni cotisations ni impôt
    T.netAfter = T.net - T.tax;
    return T;
  }

  const api = { DEFAULTS, MONTH_HOURS, toMin, ceilQuarter, parseNum, fmtDur, addDays, weekday, mondayOf, easter, holidays, kindOf, settingsAt, analyzeDay, computeAll, totals };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.Calc = api;
})();
