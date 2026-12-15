'use strict';
const C = window.Calc;
const $ = s => document.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const nowHm = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const eur = n => (Math.round(n * 100) / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const dur = C.fmtDur;
const fdate = (iso, o = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => new Date(iso + 'T12:00').toLocaleDateString('fr-FR', o);
const shiftMonth = (ym, n) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
const newStop = () => ({ type: 'chantier', name: '', arr: '', dep: '', pause: 0 });
// Une nouvelle journée reprend le lieu où l'on a fini la veille (hébergement en déplacement).
const newDay = date => {
  const y = state.days.get(C.addDays(date, -1)), start = y && y.end === 'deplacement' ? 'deplacement' : 'maison';
  // indemnités : reprend celles du dernier jour travaillé (souvent les mêmes toute la semaine)
  const last = [...state.days.values()].filter(x => x.date < date && !x.absence).sort((a, b) => a.date < b.date ? 1 : -1)[0];
  return { date, start, end: start, leave: '', stops: [newStop()], back: '', note: '', ind: { ...(last && last.ind), dinner: start === 'deplacement', night: start === 'deplacement' } };
};
const unfinished = d => !!d && (!!d.leave || d.stops.some(s => s.arr)) && C.analyzeDay(d, C.DEFAULTS).status === 'incomplete';

// ---------- Stockage (IndexedDB, uniquement sur le téléphone) ----------
const dbp = new Promise((ok, ko) => {
  const r = indexedDB.open('mes-heures', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('days', { keyPath: 'date' }); r.result.createObjectStore('meta'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ko(r.error);
});
const run = (stores, fn) => dbp.then(db => new Promise((ok, ko) => {
  const t = db.transaction(stores, 'readwrite');
  const req = fn(t);
  t.oncomplete = () => ok(req && req.result);
  t.onerror = t.onabort = () => ko(t.error);
}));
const fail = e => alert('Enregistrement impossible : ' + (e && e.message || e));
const saveHist = () => run(['meta'], t => t.objectStore('meta').put(state.hist, 'settings')).catch(fail);

const state = { days: new Map(), hist: [], cur: null, week: '', month: '', period: 'week', undo: null };
const results = () => C.computeAll([...state.days.values()], state.hist);
const rows = list => '<dl>' + list.filter(Boolean).map(([k, v, c]) => `<div${c ? ` class="${c}"` : ''}><dt>${k}</dt><dd>${v}</dd></div>`).join('') + '</dl>';
const skippedNote = T => T.skipped ? `<p class="warn">${T.skipped} journée${T.skipped > 1 ? 's' : ''} incomplète${T.skipped > 1 ? 's' : ''} ou incohérente${T.skipped > 1 ? 's' : ''}, non comptée${T.skipped > 1 ? 's' : ''}.</p>` : '';

// ---------- Navigation ----------
const RENDER = { today: renderEditor, history: renderHistory, totals: renderTotals, settings: renderSettings };
function show(tab) {
  document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== tab; });
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  RENDER[tab]();
  window.scrollTo(0, 0);
}
document.querySelector('nav').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tab === 'today' && !state.days.has(state.cur.date)) state.cur = newDay(defaultDate());
  show(b.dataset.tab);
});

// ---------- Saisie d'une journée ----------
function defaultDate() { // après minuit, reprendre la journée de la veille si elle n'est pas finie
  const t = todayIso(), y = state.days.get(C.addDays(t, -1));
  return !state.days.has(t) && unfinished(y) ? y.date : t;
}
function openDay(date) { state.cur = state.days.get(date) || newDay(date); show('today'); }
// Le gros bouton de pointage n'apparaît que pour la journée en cours.
const isLive = d => d.date === todayIso() || (d.date === C.addDays(todayIso(), -1) && unfinished(d));
const PAUSES = [0, 15, 30, 45, 60, 90];
const pauseChips = (v, i) => `<div class="chips" role="group" aria-label="Pause">${PAUSES.map(p =>
  `<button type="button" class="chip" data-pause="${p}" data-i="${i}" aria-pressed="${+v === p}">${p ? p + ' min' : 'Aucune'}</button>`).join('')}</div>`;

const IND = { lunch: '🍽️ Repas midi', dinner: '🌙 Repas soir', night: '🛏️ Découcher' };
const ABS = { conge: '🌴 Congé', maladie: '🤒 Maladie', autre: '📝 Autre' };
const absText = a => ABS[a.type] + (a.motif ? ' : ' + a.motif : '');
function nextStep(d) {
  if (d.absence) return { title: 'Absent : ' + ABS[d.absence.type], sub: d.absence.motif || "Pas d'heures comptées aujourd'hui.", btns: [] };
  const away = d.start === 'deplacement';
  if (!away && !d.leave) return { title: 'Bonne journée !', sub: 'Appuie quand tu pars de chez toi.', btns: [['leave', '🏠 Je pars de la maison'], ['start', "🚫 Je pars sans route payée (déplacement)", 'alt'], ['absent', '🌴 Absent aujourd\'hui (congé, maladie…)', 'alt']] };
  if (away && !d.stops[0].arr) return { title: 'Route non payée', sub: 'Appuie en arrivant sur le chantier.', btns: [['arr:0:chantier', '🏗️ Arrivé au chantier'], ['arr:0:entreprise', "🏢 Arrivé à l'entreprise", 'alt'], ['leave', '🏠 Finalement je pars de la maison', 'alt']] };
  let prev = d.leave;
  for (let i = 0; i < d.stops.length; i++) {
    const s = d.stops[i], ent = s.type === 'entreprise';
    if (!s.arr) return { title: 'En route', sub: `Parti à ${prev}`, btns: [[`arr:${i}:chantier`, '🏗️ Arrivé au chantier'], [`arr:${i}:entreprise`, "🏢 Arrivé à l'entreprise", 'alt']] };
    if (!s.dep) {
      const go = [`dep:${i}`, ent ? "🚗 Je pars de l'entreprise" : '🚗 Je pars du chantier'], fin = ['finish', '✅ Fin de journée (je reste sur place)'];
      // en déplacement, la fin de journée sur place est le cas habituel : bouton principal
      const btns = away || d.end === 'deplacement' ? [fin, [...go, 'alt']] : [go, [...fin, 'alt']];
      return { title: `${ent ? "À l'entreprise" : 'Sur le chantier'}${s.name ? ' ' + s.name : ''}`, sub: `Arrivé à ${s.arr}`, pause: i, btns };
    }
    prev = s.dep;
  }
  if (d.end !== 'deplacement' && !d.back) return { title: 'En route', sub: `Parti à ${prev}`, btns: [['back', '🏠 Arrivé à la maison'], ['new:chantier', '🏗️ Arrivé sur un autre chantier', 'alt'], ['new:entreprise', "🏢 Arrivé à l'entreprise", 'alt'], ['end', '🚫 Fin de journée, route non payée', 'alt']] };
  return { title: 'Journée terminée ✓', sub: d.end === 'deplacement' ? `Parti à ${prev}, route du retour non payée` : `Rentré à ${d.back}`, btns: [] };
}
function act(d, a, t) {
  const [k, i, type] = a.split(':');
  if (k === 'leave') Object.assign(d, { start: 'maison', leave: t });
  else if (k === 'back') Object.assign(d, { end: 'maison', back: t, ind: { ...d.ind, dinner: false, night: false } });
  else if (k === 'start') d.start = 'deplacement';
  else if (k === 'absent') d.absence = { type: 'conge', motif: '' };
  else if (k === 'end' || k === 'finish') {
    const open = d.stops.find(s => s.arr && !s.dep);
    if (k === 'finish' && open) open.dep = t; // fin de journée sur place : départ du chantier maintenant
    Object.assign(d, { end: 'deplacement', back: '', ind: { ...d.ind, dinner: true, night: true } });
  }
  else if (k === 'arr') Object.assign(d.stops[i], { type, arr: t });
  else if (k === 'dep') d.stops[i].dep = t;
  else if (k === 'new') d.stops.push({ ...newStop(), type: i, arr: t });
}
function renderHero() {
  const d = state.cur;
  if (!isLive(d)) { $('#hero').innerHTML = ''; return; }
  const n = nextStep(d);
  $('#hero').innerHTML = `<div class="hero">
    <p class="hero-title">${esc(n.title)}</p><p class="hero-sub">${esc(n.sub)}</p>
    ${n.pause !== undefined ? '<p class="hero-sub">Pause :</p>' + pauseChips(d.stops[n.pause].pause, n.pause) : ''}
    ${n.btns.map(([a, t, c]) => `<button type="button" class="${c ? 'hero-alt' : 'hero-btn'}" data-act="${a}">${t}</button>`).join('')}
    ${state.undo && state.undo.date === d.date ? '<button type="button" class="hero-link" data-act="undo">↶ Annuler le dernier pointage</button>' : ''}
  </div>`;
}

const timeRow = (label, f, v, i) => `<div class="trow"><label>${label}<input type="time" step="900" data-f="${f}"${i === undefined ? '' : ` data-i="${i}"`} value="${esc(v)}"></label><button type="button" class="now">Maintenant</button></div>`;
const placeCard = (k, title, d) => {
  const away = d[k] === 'deplacement';
  return `<div class="card"><p class="place-title">${title}</p><div class="seg">
    <button type="button" data-place="${k}" data-v="maison" aria-pressed="${!away}">🏠 Route payée</button>
    <button type="button" data-place="${k}" data-v="deplacement" aria-pressed="${away}">🚫 Non payée</button></div>
    ${away ? `<p class="small">${k === 'start' ? "Route de l'aller" : 'Route du retour'} non payée (déplacement) : pas d'heure à saisir, elle n'est pas comptée.</p>`
      : k === 'start' ? timeRow('Départ maison', 'leave', d.leave) : timeRow('Arrivée maison', 'back', d.back)}</div>`;
};
const leg = k => `<div class="leg" data-leg="${k}">🚗 <span></span> <strong></strong></div>`;
const stopCard = (st, i, n) => `<fieldset class="card stop"><legend class="sr-only">Arrêt ${i + 1}</legend>
  <div class="stop-head"><span class="badge">${i + 1}</span>
    <div class="seg">
      <button type="button" data-type="chantier" data-i="${i}" aria-pressed="${st.type !== 'entreprise'}">🏗️ Chantier</button>
      <button type="button" data-type="entreprise" data-i="${i}" aria-pressed="${st.type === 'entreprise'}">🏢 Entreprise</button>
    </div>
    ${n > 1 ? `<button type="button" class="icon-btn danger del-stop" data-i="${i}" aria-label="Supprimer cet arrêt">✕</button>` : ''}
  </div>
  <input data-f="name" data-i="${i}" value="${esc(st.name)}" placeholder="Nom (facultatif)" aria-label="Nom de l'arrêt ${i + 1}">
  ${timeRow('Arrivée', 'arr', st.arr, i)}
  ${timeRow('Départ', 'dep', st.dep, i)}
  <div class="pause-row"><span>Pause</span>${pauseChips(st.pause, i)}
    <label class="pause-num">Autre<input type="number" inputmode="numeric" min="0" step="15" data-f="pause" data-i="${i}" value="${+st.pause || 0}"> min</label></div>
</fieldset>`;

function renderEditor() {
  const d = state.cur, n = d.stops.length;
  $('#date').value = d.date;
  const t = todayIso();
  $('#dateLabel').textContent = d.date === t ? "Aujourd'hui" : d.date === C.addDays(t, -1) ? 'Hier' : fdate(d.date, { weekday: 'long', day: 'numeric', month: 'long' });
  const note = `<label class="field">Note<textarea data-f="note" rows="2" placeholder="facultatif">${esc(d.note)}</textarea></label>`;
  if (d.absence) {
    $('#editor').innerHTML = `<div class="card"><p class="place-title">Absent ce jour</p><div class="seg">
      ${Object.entries(ABS).map(([k, l]) => `<button type="button" data-abs="${k}" aria-pressed="${d.absence.type === k}">${l}</button>`).join('')}</div>
      <label class="field">Motif (facultatif)<input data-f="motif" value="${esc(d.absence.motif)}" placeholder="ex. congés payés, enfant malade…"></label>
      <p class="small">Aucune heure n'est comptée ce jour-là.</p>
      <button type="button" class="secondary" data-abs="none">Je ne suis pas absent ce jour</button></div>` + note;
    return renderLive();
  }
  $('#editor').innerHTML = '<button type="button" class="secondary" data-abs="conge">🌴 Absent ce jour (congé, maladie, autre)</button>'
    + placeCard('start', 'Départ de', d) + (d.start === 'deplacement' ? '' : leg(0))
    + d.stops.map((st, i) => stopCard(st, i, n) + (i < n - 1 ? leg(i + 1) : '')).join('')
    + '<button type="button" id="addStop" class="secondary">+ Ajouter un chantier</button>'
    + (d.end === 'deplacement' ? '' : leg(n))
    + placeCard('end', 'Fin de journée', d)
    + `<div class="card"><p class="place-title">Indemnités du jour</p><div class="chips">
      ${Object.entries(IND).map(([k, l]) => `<button type="button" class="chip" data-ind="${k}" aria-pressed="${!!(d.ind || {})[k]}">${l}</button>`).join('')}</div>
      ${['allowLunch', 'allowDinner', 'allowNight'].every(k => !C.settingsAt(state.hist, d.date)[k]) ? '<p class="small">Montants à indiquer dans Réglages → Indemnités.</p>' : ''}</div>`
    + (unfinished(d) ? `<button type="button" class="wide finish" data-act="finish">✅ Fin de journée</button>
      <p class="small center">Je reste sur place : l'heure de départ du chantier est notée maintenant, pas de route du retour.</p>` : '')
    + note;
  renderLive();
}
function renderLive() { // ce qui change à chaque frappe, sans toucher aux champs
  const d = state.cur, seq = [d.leave];
  d.stops.forEach(s => seq.push(s.arr, s.dep));
  seq.push(d.back);
  document.querySelectorAll('[data-leg]').forEach(el => {
    const k = +el.dataset.leg, a = C.toMin(seq[2 * k]), b = C.toMin(seq[2 * k + 1]);
    el.querySelector('span').textContent = k === 0 || k === d.stops.length ? 'Route domicile' : 'Route entre arrêts';
    el.querySelector('strong').textContent = a === null || b === null ? '—' : dur((b - a + 1440) % 1440);
  });
  document.querySelectorAll('#editor [data-pause]').forEach(c => c.setAttribute('aria-pressed', String(+d.stops[c.dataset.i].pause === +c.dataset.pause)));
  renderHero();
  renderSummary();
}
function saveCur() {
  const d = state.cur;
  state.days.set(d.date, d);
  run(['days'], t => t.objectStore('days').put(d)).catch(fail);
}

$('#editor').addEventListener('input', e => {
  const el = e.target, f = el.dataset.f;
  if (!f) return;
  const obj = f === 'motif' ? state.cur.absence : el.dataset.i === undefined ? state.cur : state.cur.stops[el.dataset.i];
  obj[f] = f === 'pause' ? Math.max(0, parseInt(el.value, 10) || 0) : el.value;
  saveCur();
  renderLive();
});
$('#today').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.dataset.day) return;
  const d = state.cur, i = b.dataset.i;
  if (b.dataset.act === 'undo') { state.cur = JSON.parse(state.undo.json); state.undo = null; }
  else if (b.dataset.act) { state.undo = { date: d.date, json: JSON.stringify(d) }; act(d, b.dataset.act, stamp()); }
  else if (b.dataset.pause !== undefined) d.stops[i].pause = +b.dataset.pause;
  else if (b.dataset.type) d.stops[i].type = b.dataset.type;
  else if (b.dataset.place) {
    d[b.dataset.place] = b.dataset.v;
    if (b.dataset.place === 'end') { const away = b.dataset.v === 'deplacement'; d.ind = { ...d.ind, dinner: away, night: away }; } // nuit sur place = repas soir + découcher
  } else if (b.dataset.ind) d.ind = { ...d.ind, [b.dataset.ind]: !(d.ind || {})[b.dataset.ind] };
  else if (b.dataset.abs === 'none') delete d.absence;
  else if (b.dataset.abs) d.absence = { type: b.dataset.abs, motif: d.absence ? d.absence.motif : '' };
  else if (b.classList.contains('now')) {
    const inp = b.closest('.trow').querySelector('input');
    inp.value = stamp();
    return inp.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (b.id === 'addStop') d.stops.push(newStop());
  else if (b.classList.contains('del-stop')) { if (!confirm(`Supprimer l'arrêt ${+i + 1} ?`)) return; d.stops.splice(+i, 1); }
  else return;
  saveCur();
  renderEditor();
  if (b.id === 'addStop') document.querySelectorAll('fieldset.stop')[d.stops.length - 1].scrollIntoView({ behavior: 'smooth' });
});
// Heure du moment, au quart d'heure supérieur si ce réglage est actif.
const quarterOn = () => C.settingsAt(state.hist, state.cur.date).quarter;
const stamp = () => quarterOn() ? C.ceilQuarter(nowHm()) : nowHm();
$('#editor').addEventListener('change', e => { // une heure saisie à la main est aussi arrondie
  const el = e.target;
  if (el.type !== 'time' || !el.value || !quarterOn()) return;
  const v = C.ceilQuarter(el.value);
  if (v !== el.value) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
});
$('#date').addEventListener('change', e => e.target.value && openDay(e.target.value));
$('#date').addEventListener('click', e => { try { e.target.showPicker(); } catch { /* ancien navigateur */ } });
document.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => openDay(C.addDays(state.cur.date, +b.dataset.day))));

const tile = (k, v, c = '') => `<div class="tile ${c}"><span>${k}</span><strong>${v}</strong></div>`;
function renderSummary() {
  const res = results(), d = state.cur;
  const r = res.find(x => x.date === d.date) || C.analyzeDay(d, C.settingsAt(state.hist, d.date));
  let h;
  if (r.status === 'ok') {
    h = `<div class="tiles">${tile('Travail', dur(r.work))}${tile('Heures comptées', dur(r.counted))}${tile('Route domicile', dur(r.home))}${tile('Total journée', dur(r.total), 'accent')}</div>`;
    const extra = [r.inter > 0 && `Route entre arrêts ${dur(r.inter)}`, r.ot1 + r.ot2 > 0 && `Heures sup ${dur(r.ot1 + r.ot2)}`,
      r.night > 0 && `Nuit ${dur(r.night)}`, r.special > 0 && `Dimanche/férié ${dur(r.special)}`, r.allow > 0 && `Indemnités ${eur(r.allow)}`].filter(Boolean);
    if (extra.length) h += `<p class="small">${extra.join(' · ')}</p>`;
  } else if (r.status === 'absent') h = `<p class="small">Absent : ${esc(absText(d.absence))}. Aucune heure comptée.</p>`;
  else if (isLive(d) && r.status === 'incomplete') h = '<p class="small">Journée en cours : les totaux du jour s\'affichent en fin de journée.</p>';
  else h = `<p class="warn">${r.status === 'incomplete' ? 'Journée incomplète' : 'Heures incohérentes'} : ${esc(r.problems.join(' ; '))}</p>`;
  const mon = C.mondayOf(d.date), s = C.settingsAt(state.hist, mon), W = C.totals(res, mon, C.addDays(mon, 6), state.hist);
  if (isLive(d) && r.status === 'incomplete' && state.days.has(d.date)) W.skipped--; // la journée en cours n'est pas une anomalie
  h += `<h3>Semaine du ${fdate(mon, { day: 'numeric', month: 'long' })}</h3><div class="tiles three">${tile('Comptées', dur(W.counted), 'accent')}${tile(`HS ${s.ot1} %`, dur(W.ot1))}${tile(`HS ${s.ot2} %`, dur(W.ot2))}</div>` + skippedNote(W);
  $('#summary').innerHTML = h;
}

// ---------- Historique ----------
function renderHistory() {
  const res = results().reverse(), all = results();
  if (!res.length) { $('#historyList').innerHTML = '<p class="card">Aucune journée enregistrée.</p>'; return; }
  let h = '', week = '';
  for (const r of res) {
    const mon = C.mondayOf(r.date);
    if (mon !== week) {
      if (week) h += '</ul>';
      week = mon;
      const W = C.totals(all, mon, C.addDays(mon, 6), state.hist);
      h += `<h2 class="week-head"><span>Semaine du ${fdate(mon, { day: 'numeric', month: 'short', year: 'numeric' })}</span><span>${dur(W.counted)}</span></h2><ul class="days">`;
    }
    const d = state.days.get(r.date);
    h += `<li>
      <div class="day-main"><strong>${fdate(r.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong>
      ${r.status === 'absent' ? `<span class="tag absent">Absent · ${esc(absText(d.absence))}</span>`
        : r.status === 'ok' ? `<span class="small">${dur(r.counted)} comptées · total ${dur(r.total)}</span>`
        : `<span class="tag">${r.status === 'incomplete' ? 'Incomplète' : 'Incohérente'}</span>`}
      ${d.note ? `<span class="small">${esc(d.note)}</span>` : ''}</div>
      <div class="acts"><button type="button" data-edit="${r.date}">Modifier</button><button type="button" class="danger" data-del="${r.date}">Supprimer</button></div>
    </li>`;
  }
  $('#historyList').innerHTML = h + '</ul>';
}
$('#historyList').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.edit) return openDay(b.dataset.edit);
  const date = b.dataset.del;
  if (!confirm(`Supprimer la journée du ${fdate(date)} ?`)) return;
  state.days.delete(date);
  if (state.cur.date === date) state.cur = newDay(date);
  run(['days'], t => t.objectStore('days').delete(date)).catch(fail);
  renderHistory();
});

// ---------- Totaux ----------
function periodHtml(T, isMonth, s) {
  const big = `<div class="money-hero">
    <div class="main"><span>Brut</span><strong>${eur(T.brut)}</strong></div>
    <div><span>Net avant impôt</span><strong>${eur(T.net)}</strong></div>
    <div><span>Net après impôt</span><strong>${eur(T.netAfter)}</strong></div></div>`;
  const money = rows([
    T.base > 0 && ['Base mensualisée (151,67 h)', eur(T.base)],
    T.basePay > 0 && ['Heures comptées', eur(T.basePay)],
    T.homePay > 0 && ['Route domicile', eur(T.homePay)],
    T.otBrut1 > 0 && [`Heures sup ${s.ot1} %`, eur(T.otBrut1)],
    T.otBrut2 > 0 && [`Heures sup ${s.ot2} %`, eur(T.otBrut2)],
    T.majo > 0 && ['Majorations nuit, dimanche, férié', eur(T.majo)],
    ['Brut total', eur(T.brut), 'strong'],
    T.deductions > 0 && ['Retenues fixes', '− ' + eur(T.deductions)],
    T.allow > 0 && ['Indemnités repas et découcher (non soumises)', '+ ' + eur(T.allow)],
    ['Net avant impôt', eur(T.net), 'strong'],
    ['Impôt estimé', '− ' + eur(T.tax)],
    ['Net après impôt', eur(T.netAfter), 'strong'],
  ]);
  const hours = rows([
    ['Travail', dur(T.work)],
    ['Route entre arrêts', dur(T.inter)],
    ['Heures comptées', dur(T.counted), 'strong'],
    ['Route domicile', dur(T.home)],
    ['Total', dur(T.total), 'strong'],
    ['Jours travaillés', T.days],
    T.lunches + T.dinners + T.nights > 0 && ['Indemnités', `Midi ${T.lunches} · Soir ${T.dinners} · Découchers ${T.nights}`],
    Object.keys(T.absences).length > 0 && ["Jours d'absence", Object.entries(T.absences).map(([k, n]) => `${ABS[k]} ${n}`).join(' · ')],
    [`Heures sup à ${s.ot1} %`, dur(T.ot1)],
    [`Heures sup à ${s.ot2} %`, dur(T.ot2)],
    ['Nuit', dur(T.night)],
    ['Dimanche et férié', dur(T.special) + (T.specialNight ? ` (dont nuit ${dur(T.specialNight)})` : '')],
    T.repos > 0 && ['Repos gagné (majorations)', dur(T.repos), 'strong'],
  ]);
  const head = !isMonth && s.mode === 'mensualise' ? '<p class="small">Mensualisé : la semaine montre seulement les ajouts à la base du mois.</p>' : '';
  return big + head + skippedNote(T) + `<div class="card"><h3>Détail de l'argent</h3>${money}</div><div class="card"><h3>Heures</h3>${hours}</div>`
    + '<p class="small center">Estimation, absences non déduites.</p>';
}
function renderTotals() {
  const res = results(), week = state.period === 'week';
  const from = week ? state.week : state.month + '-01', to = week ? C.addDays(from, 6) : state.month + '-31';
  $('#periodLabel').textContent = week
    ? `Semaine du ${fdate(from, { day: 'numeric', month: 'short' })} au ${fdate(to, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : fdate(state.month + '-15', { month: 'long', year: 'numeric' });
  $('#periodBody').innerHTML = periodHtml(C.totals(res, from, to, state.hist, !week), !week, C.settingsAt(state.hist, from));
  document.querySelectorAll('[data-period]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.period === state.period)));
}
document.querySelectorAll('[data-period]').forEach(b => b.addEventListener('click', () => { state.period = b.dataset.period; renderTotals(); }));
document.querySelectorAll('[data-shift]').forEach(b => b.addEventListener('click', () => {
  if (state.period === 'week') state.week = C.addDays(state.week, 7 * b.dataset.shift);
  else state.month = shiftMonth(state.month, +b.dataset.shift);
  renderTotals();
}));

// ---------- Réglages ----------
const form = $('#settingsForm');
const KEYS = Object.keys(C.DEFAULTS).filter(k => k !== 'from');
function renderSettings() {
  const s = { ...C.DEFAULTS, ...state.hist[state.hist.length - 1] };
  for (const k of KEYS) {
    const el = form.elements[k];
    if (typeof s[k] === 'boolean') el.checked = s[k];
    else if (typeof s[k] === 'string') el.value = s[k];
    else el.value = k === 'rate' && !s.rate ? '' : String(s[k]).replace('.', ',');
    if (el.removeAttribute) el.removeAttribute('aria-invalid');
  }
  form.elements.from.value = todayIso();
  $('#settingsMsg').textContent = '';
  $('#csvMonth').value = todayIso().slice(0, 7);
  $('#histList').innerHTML = state.hist.map((h, i) => `<li><span>${h.from ? 'À partir du ' + fdate(h.from, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Depuis le début'} : ${eur(h.rate)}/h, ${h.mode === 'reel' ? 'heures réelles' : 'mensualisé'}, impôt ${String(h.tax).replace('.', ',')} %</span>${i ? `<button type="button" class="danger" data-delhist="${i}">Supprimer</button>` : ''}</li>`).join('');
}
form.addEventListener('submit', e => {
  e.preventDefault();
  const v = {};
  let bad = false;
  for (const k of KEYS) {
    const el = form.elements[k], def = C.DEFAULTS[k];
    if (typeof def === 'boolean') v[k] = el.checked;
    else if (typeof def === 'string') v[k] = el.value;
    else {
      v[k] = C.parseNum(el.value);
      const ok = v[k] >= 0 && (k !== 'rate' || v[k] > 0);
      el.setAttribute('aria-invalid', String(!ok));
      bad = bad || !ok;
    }
  }
  if (bad) { $('#settingsMsg').textContent = form.elements.rate.getAttribute('aria-invalid') === 'true' ? 'Indiquez votre salaire horaire brut (ex. 15,20).' : 'Vérifiez les valeurs en rouge.'; return; }
  const setup = !state.hist.length;
  v.from = setup ? '' : form.elements.from.value;
  if (!setup && !v.from) { $('#settingsMsg').textContent = 'Indiquez une date d\'effet.'; return; }
  state.hist = state.hist.filter(h => h.from !== v.from).concat(v).sort((a, b) => a.from < b.from ? -1 : 1);
  saveHist();
  if (setup) { document.body.classList.remove('setup'); return show('today'); }
  renderSettings();
  $('#settingsMsg').textContent = 'Réglages enregistrés.';
});
$('#histList').addEventListener('click', e => {
  const i = e.target.dataset.delhist;
  if (i && confirm('Supprimer ces réglages ? Les journées concernées reprendront les réglages précédents.')) {
    state.hist.splice(+i, 1);
    saveHist();
    renderSettings();
  }
});
$('#calibToggle').addEventListener('click', () => { $('#calib').hidden = !$('#calib').hidden; });
$('#calibBtn').addEventListener('click', () => {
  const b = C.parseNum($('#calBrut').value), n = C.parseNum($('#calNet').value);
  if (!(b > 0 && n > 0 && n < b)) { $('#calibMsg').textContent = 'Le net doit être inférieur au brut.'; return; }
  const c = Math.round((1 - n / b) * 10000) / 100;
  form.elements.cotis.value = String(c).replace('.', ',');
  form.elements.fixedDeductions.value = '0';
  $('#calibMsg').textContent = `Taux de cotisations : ${String(c).replace('.', ',')} %. Retenues fixes remises à 0 (déjà comprises dans ce taux). Appuyez sur Enregistrer.`;
});

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const hm = m => `${Math.floor(m / 60)}:${pad(Math.round(m % 60))}`;
const csvCell = v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
$('#csvBtn').addEventListener('click', () => {
  const ym = $('#csvMonth').value;
  if (!ym) return;
  const head = ['Date', 'Statut', 'Départ maison', 'Arrêts', 'Arrivée maison', 'Travail', 'Route entre arrêts', 'Route domicile', 'Heures comptées', 'Total', 'HS 1re majoration', 'HS 2e majoration', 'Nuit', 'Dimanche/férié', 'Brut jour (€)', 'Indemnités (€)', 'Note'];
  const lines = results().filter(r => r.date.startsWith(ym)).map(r => {
    const d = state.days.get(r.date), ok = r.status === 'ok';
    const stops = d.stops.map(s => `${s.type === 'entreprise' ? 'Entreprise' : 'Chantier'}${s.name ? ' ' + s.name : ''} ${s.arr}-${s.dep}${+s.pause ? ` (pause ${s.pause} min)` : ''}`).join(' | ');
    const t = k => ok ? hm(r[k]) : '';
    return [r.date, ok ? 'OK' : r.status === 'absent' ? 'Absent ' + absText(d.absence).replace(/^\S+ /, '') : r.status === 'incomplete' ? 'Incomplète' : 'Incohérente', d.start === 'deplacement' ? 'Route non payée' : d.leave, stops, d.end === 'deplacement' ? 'Route non payée' : d.back,
      t('work'), t('inter'), t('home'), t('counted'), t('total'), t('ot1'), t('ot2'), t('night'), t('special'),
      ok ? (r.rest + r.otBrut).toFixed(2).replace('.', ',') : '', ok ? r.allow.toFixed(2).replace('.', ',') : '', d.note || ''];
  });
  download(`heures-${ym}.csv`, '﻿' + [head, ...lines].map(l => l.map(csvCell).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
});
$('#backupBtn').addEventListener('click', () => {
  const data = { app: 'mes-heures', version: 1, exported: new Date().toISOString(), settings: state.hist, days: [...state.days.values()] };
  download(`mes-heures-sauvegarde-${todayIso()}.json`, JSON.stringify(data, null, 1), 'application/json');
});
$('#restoreFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
    const okDay = d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && Array.isArray(d.stops);
    if (!Array.isArray(data.settings) || !data.settings.length || !(data.settings[0].rate > 0) || !Array.isArray(data.days) || !data.days.every(okDay)) throw new Error();
  } catch { return alert('Ce fichier n\'est pas une sauvegarde valide de Mes heures.'); }
  if (!confirm(`Remplacer toutes les données de ce téléphone par cette sauvegarde (${data.days.length} journées) ?`)) return;
  try {
    await run(['days', 'meta'], t => {
      const ds = t.objectStore('days');
      ds.clear();
      data.days.forEach(d => ds.put(d));
      t.objectStore('meta').put(data.settings, 'settings');
    });
  } catch (err) { return fail(err); }
  state.days = new Map(data.days.map(d => [d.date, d]));
  state.hist = data.settings;
  state.cur = newDay(defaultDate());
  document.body.classList.remove('setup');
  alert('Sauvegarde restaurée.');
  show('history');
});

// ---------- Démarrage ----------
(async function init() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) {
    // une nouvelle version vient de s'installer : recharger pour l'afficher (pas au tout premier lancement)
    if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  }
  if (window.caches) caches.keys().then(k => { const v = k.find(x => x.startsWith('mes-heures-v')); if (v) $('#version').textContent = 'Version ' + v.slice(12); });
  const [days, hist] = await Promise.all([
    run(['days'], t => t.objectStore('days').getAll()),
    run(['meta'], t => t.objectStore('meta').get('settings')),
  ]);
  days.forEach(d => state.days.set(d.date, d));
  state.hist = hist || [];
  state.week = C.mondayOf(todayIso());
  state.month = todayIso().slice(0, 7);
  state.cur = newDay(defaultDate());
  state.cur = state.days.get(state.cur.date) || state.cur;
  if (state.hist.length) { document.body.classList.remove('setup'); show('today'); } else show('settings');
})().catch(e => alert('Impossible d\'ouvrir les données : ' + e.message));
