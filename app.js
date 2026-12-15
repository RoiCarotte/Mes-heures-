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
const newDay = date => ({ date, leave: '', stops: [newStop()], back: '', note: '' });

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

const state = { days: new Map(), hist: [], cur: null, week: '', month: '' };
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
  return !state.days.has(t) && y && y.leave && !y.back ? y.date : t;
}
function openDay(date) { state.cur = state.days.get(date) || newDay(date); show('today'); }

const timeField = (label, f, v, i) => `<div class="field time"><label>${label}<input type="time" data-f="${f}"${i === undefined ? '' : ` data-i="${i}"`} value="${esc(v)}"></label><button type="button" class="now">Maintenant</button></div>`;
const stopCard = (st, i, n) => `<fieldset class="stop"><legend>Arrêt ${i + 1}</legend>
  <div class="two">
    <label class="field">Type<select data-f="type" data-i="${i}">
      <option value="chantier"${st.type === 'chantier' ? ' selected' : ''}>Chantier</option>
      <option value="entreprise"${st.type === 'entreprise' ? ' selected' : ''}>Entreprise</option></select></label>
    <label class="field">Nom<input data-f="name" data-i="${i}" value="${esc(st.name)}" placeholder="facultatif"></label>
  </div>
  ${timeField('Arrivée', 'arr', st.arr, i)}
  ${timeField('Départ', 'dep', st.dep, i)}
  <label class="field">Pause (minutes)<input type="number" inputmode="numeric" min="0" step="5" data-f="pause" data-i="${i}" value="${+st.pause || 0}"></label>
  ${n > 1 ? `<button type="button" class="danger wide del-stop" data-i="${i}">Supprimer cet arrêt</button>` : ''}
</fieldset>`;

function renderEditor() {
  const d = state.cur;
  $('#date').value = d.date;
  $('#dateLabel').textContent = fdate(d.date, { weekday: 'long', day: 'numeric', month: 'long' });
  $('#editor').innerHTML = timeField('Départ maison', 'leave', d.leave)
    + d.stops.map((st, i) => stopCard(st, i, d.stops.length)).join('')
    + '<button type="button" id="addStop" class="secondary">+ Ajouter un chantier</button>'
    + timeField('Arrivée maison', 'back', d.back)
    + `<label class="field">Note<textarea data-f="note" rows="2" placeholder="facultatif">${esc(d.note)}</textarea></label>`;
  renderSummary();
}

function saveCur() {
  const d = state.cur;
  state.days.set(d.date, d);
  run(['days'], t => t.objectStore('days').put(d)).catch(fail);
  renderSummary();
}

$('#editor').addEventListener('input', e => {
  const el = e.target, f = el.dataset.f;
  if (!f) return;
  const obj = el.dataset.i === undefined ? state.cur : state.cur.stops[el.dataset.i];
  obj[f] = f === 'pause' ? Math.max(0, parseInt(el.value, 10) || 0) : el.value;
  saveCur();
});
$('#editor').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('now')) {
    const inp = b.closest('.field').querySelector('input');
    inp.value = nowHm();
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (b.id === 'addStop') {
    state.cur.stops.push(newStop());
    saveCur();
    renderEditor();
    document.querySelectorAll('fieldset.stop')[state.cur.stops.length - 1].scrollIntoView({ behavior: 'smooth' });
  } else if (b.classList.contains('del-stop') && confirm(`Supprimer l'arrêt ${+b.dataset.i + 1} ?`)) {
    state.cur.stops.splice(+b.dataset.i, 1);
    saveCur();
    renderEditor();
  }
});
$('#date').addEventListener('change', e => e.target.value && openDay(e.target.value));
document.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => openDay(C.addDays(state.cur.date, +b.dataset.day))));

function renderSummary() {
  const res = results(), d = state.cur;
  const r = res.find(x => x.date === d.date) || C.analyzeDay(d, C.settingsAt(state.hist, d.date));
  let h = '<h2>Journée</h2>';
  if (r.status !== 'ok') h += `<p class="warn">${r.status === 'incomplete' ? 'Journée incomplète' : 'Heures incohérentes'} : ${esc(r.problems.join(' ; '))}</p>`;
  else h += rows([
    ['Travail', dur(r.work)],
    ['Route entre arrêts', dur(r.inter)],
    ['Heures comptées', dur(r.counted), 'strong'],
    ['Route domicile', dur(r.home)],
    ['Total journée', dur(r.total), 'big'],
    r.ot1 + r.ot2 > 0 && ['dont heures sup', dur(r.ot1 + r.ot2)],
    r.night > 0 && ['Nuit', dur(r.night)],
    r.special > 0 && ['Dimanche / férié', dur(r.special)],
  ]);
  const mon = C.mondayOf(d.date), W = C.totals(res, mon, C.addDays(mon, 6), state.hist);
  h += `<h2>Semaine du ${fdate(mon, { day: 'numeric', month: 'long' })}</h2>` + rows([
    ['Heures comptées', dur(W.counted), 'strong'],
    ['Total avec route domicile', dur(W.total)],
    ['Heures sup à ' + C.settingsAt(state.hist, mon).ot1 + ' %', dur(W.ot1)],
    ['Heures sup à ' + C.settingsAt(state.hist, mon).ot2 + ' %', dur(W.ot2)],
  ]) + skippedNote(W);
  $('#summary').innerHTML = h;
}

// ---------- Historique ----------
function renderHistory() {
  const res = results().reverse();
  $('#historyList').innerHTML = res.length ? res.map(r => `<li>
    <strong>${fdate(r.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong><br>
    ${r.status === 'ok' ? `<span class="small">${dur(r.counted)} comptées · total ${dur(r.total)}</span>`
      : `<span class="warn">${r.status === 'incomplete' ? 'Incomplète' : 'Incohérente'}</span>`}
    ${state.days.get(r.date).note ? `<br><span class="small">${esc(state.days.get(r.date).note)}</span>` : ''}
    <div class="acts"><button type="button" data-edit="${r.date}">Modifier</button><button type="button" class="danger" data-del="${r.date}">Supprimer</button></div>
  </li>`).join('') : '<p>Aucune journée enregistrée.</p>';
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
  const hours = rows([
    ['Travail', dur(T.work)],
    ['Route entre arrêts', dur(T.inter)],
    ['Heures comptées', dur(T.counted), 'strong'],
    ['Route domicile', dur(T.home)],
    ['Total', dur(T.total), 'strong'],
    ['Jours travaillés', T.days],
    [`Heures sup à ${s.ot1} %`, dur(T.ot1)],
    [`Heures sup à ${s.ot2} %`, dur(T.ot2)],
    ['Nuit', dur(T.night)],
    ['Dimanche et férié', dur(T.special) + (T.specialNight ? ` (dont nuit ${dur(T.specialNight)})` : '')],
    T.repos > 0 && ['Repos gagné (majorations)', dur(T.repos), 'strong'],
  ]);
  const money = rows([
    T.base > 0 && ['Base mensualisée (151,67 h)', eur(T.base)],
    T.basePay > 0 && ['Heures comptées', eur(T.basePay)],
    T.homePay > 0 && ['Route domicile', eur(T.homePay)],
    T.otBrut1 > 0 && [`Heures sup ${s.ot1} %`, eur(T.otBrut1)],
    T.otBrut2 > 0 && [`Heures sup ${s.ot2} %`, eur(T.otBrut2)],
    T.majo > 0 && ['Majorations nuit, dimanche, férié', eur(T.majo)],
    ['Brut total', eur(T.brut), 'big'],
    T.deductions > 0 && ['dont retenues fixes déduites du net', '− ' + eur(T.deductions)],
    ['Net avant impôt', eur(T.net), 'big'],
    ['Impôt estimé', '− ' + eur(T.tax)],
    ['Net après impôt', eur(T.netAfter), 'big'],
  ]);
  const head = !isMonth && s.mode === 'mensualise' ? '<p class="small">Mensualisé : seulement les ajouts à la base du mois.</p>' : '';
  return head + money + '<h3>Heures</h3>' + hours + skippedNote(T) + '<p class="small">Estimation, absences non déduites.</p>';
}
function renderTotals() {
  const res = results(), mon = state.week, sun = C.addDays(mon, 6), ym = state.month;
  $('#weekLabel').textContent = `Semaine du ${fdate(mon, { day: 'numeric', month: 'short' })} au ${fdate(sun, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('#weekBody').innerHTML = periodHtml(C.totals(res, mon, sun, state.hist), false, C.settingsAt(state.hist, mon));
  $('#monthLabel').textContent = fdate(ym + '-15', { month: 'long', year: 'numeric' });
  $('#monthBody').innerHTML = periodHtml(C.totals(res, ym + '-01', ym + '-31', state.hist, true), true, C.settingsAt(state.hist, ym + '-01'));
}
document.querySelectorAll('[data-week]').forEach(b => b.addEventListener('click', () => { state.week = C.addDays(state.week, 7 * b.dataset.week); renderTotals(); }));
document.querySelectorAll('[data-month]').forEach(b => b.addEventListener('click', () => { state.month = shiftMonth(state.month, +b.dataset.month); renderTotals(); }));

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
  const head = ['Date', 'Statut', 'Départ maison', 'Arrêts', 'Arrivée maison', 'Travail', 'Route entre arrêts', 'Route domicile', 'Heures comptées', 'Total', 'HS 1re majoration', 'HS 2e majoration', 'Nuit', 'Dimanche/férié', 'Brut jour (€)', 'Note'];
  const lines = results().filter(r => r.date.startsWith(ym)).map(r => {
    const d = state.days.get(r.date), ok = r.status === 'ok';
    const stops = d.stops.map(s => `${s.type === 'entreprise' ? 'Entreprise' : 'Chantier'}${s.name ? ' ' + s.name : ''} ${s.arr}-${s.dep}${+s.pause ? ` (pause ${s.pause} min)` : ''}`).join(' | ');
    const t = k => ok ? hm(r[k]) : '';
    return [r.date, ok ? 'OK' : r.status === 'incomplete' ? 'Incomplète' : 'Incohérente', d.leave, stops, d.back,
      t('work'), t('inter'), t('home'), t('counted'), t('total'), t('ot1'), t('ot2'), t('night'), t('special'),
      ok ? (r.rest + r.otBrut).toFixed(2).replace('.', ',') : '', d.note || ''];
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
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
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
