// node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calc.js');

// Les cas du cahier des charges sont en minutes exactes : arrondi au quart désactivé.
const S = (o = {}) => [{ from: '', rate: 15, tax: 0, mode: 'reel', quarter: false, ...o }];
const stop = (arr, dep, pause = 0, type = 'chantier') => ({ type, name: '', arr, dep, pause });
const A = date => ({ date, leave: '06:30', stops: [stop('07:15', '16:30', 60)], back: '17:20' });
const Bday = date => ({ date, leave: '06:30', stops: [stop('07:15', '11:30', 60), stop('12:00', '16:30')], back: '17:20' });
const MON = '2026-03-09'; // semaine du 9 au 15 mars 2026, sans jour férié
const week = (make, n = 5, start = MON) => Array.from({ length: n }, (_, i) => make(C.addDays(start, i)));
const eur = n => Math.round(n * 100) / 100;
const period = (days, hist, from = MON, to = C.addDays(MON, 6), month = false) => C.totals(C.computeAll(days, hist), from, to, hist, month);
const day = (d, hist = S()) => C.computeAll([d], hist)[0];

test('1. journée A', () => {
  const r = day(A(MON));
  assert.equal(C.fmtDur(r.work), '8 h 15');
  assert.equal(C.fmtDur(r.home), '1 h 35');
  assert.equal(C.fmtDur(r.total), '9 h 50');
});

test('2. journée B', () => {
  const r = day(Bday(MON));
  assert.equal(C.fmtDur(r.work), '7 h 45');
  assert.equal(C.fmtDur(r.inter), '0 h 30');
  assert.equal(C.fmtDur(r.counted), '7 h 45'); // la route entre arrêts n'est plus du travail
  assert.equal(C.fmtDur(r.total), '9 h 50');
});

test('3. cinq journées A', () => {
  const T = period(week(A), S());
  assert.equal(C.fmtDur(T.counted), '41 h 15');
  assert.equal(C.fmtDur(T.ot1), '6 h 15');
  assert.equal(T.ot2, 0);
  assert.equal(C.fmtDur(T.home), '7 h 55');
  assert.equal(eur(T.brut), 760.94);
  assert.equal(eur(T.net), 606.79);
});

test('4. cinq journées B : route entre arrêts payée simple, hors heures sup', () => {
  const T = period(week(Bday), S());
  assert.equal(C.fmtDur(T.counted), '38 h 45');
  assert.equal(C.fmtDur(T.ot1), '3 h 45');
  // 35 h × 15 + 3 h 45 × 15 × 1,25 + route (2 h 30 + 7 h 55) × 15
  assert.equal(eur(T.brut), 751.56);
});

test('5. six journées A', () => {
  const T = period(week(A, 6), S());
  assert.equal(C.fmtDur(T.counted), '49 h 30');
  assert.equal(C.fmtDur(T.ot1), '8 h 00');
  assert.equal(C.fmtDur(T.ot2), '6 h 30');
  assert.equal(eur(T.brut), 963.75);
});

test('6. route domicile comptée dans les heures sup', () => {
  const T = period(week(A), S({ homeInOT: true }));
  assert.equal(C.fmtDur(T.counted + T.home), '49 h 10');
  assert.equal(eur(T.brut), 813.75);
});

test('7. mensualisé, seule semaine du mois', () => {
  const T = period(week(A), S({ mode: 'mensualise' }), '2026-03-01', '2026-03-31', true);
  assert.equal(eur(T.brut), 2510.99);
  assert.equal(eur(T.net), 1971.82);
  const T5 = period(week(A), S({ mode: 'mensualise', tax: 5 }), '2026-03-01', '2026-03-31', true);
  assert.equal(eur(T5.netAfter), 1878.47);
  // la semaine n'affiche que les ajouts
  const W = period(week(A), S({ mode: 'mensualise' }));
  assert.equal(W.base, 0);
  assert.equal(eur(W.brut), eur(118.75 + 117.1875));
});

test('8. entreprise puis chantier', () => {
  const d = { date: MON, leave: '06:30', stops: [stop('07:00', '07:15', 0, 'entreprise'), stop('08:00', '12:00')], back: '13:00' };
  const T = period([d], S());
  assert.equal(C.fmtDur(T.counted), '4 h 15');
  assert.equal(C.fmtDur(T.inter), '0 h 45');
  assert.equal(C.fmtDur(T.home), '1 h 30');
  assert.equal(eur(T.brut), 97.5);
  // sans payer le trajet domicile-entreprise : seuls 30 min (aller) ne sont pas payées
  assert.equal(eur(period([d], S({ payHomeCompany: false })).brut), 90);
});

test('9. dimanche', () => {
  const d = { date: '2026-03-15', leave: '07:30', stops: [stop('08:00', '12:00')], back: '12:30' };
  assert.equal(eur(period([d], S()).brut), 105);
  const T = period([d], S({ majoMode: 'repos' }));
  assert.equal(eur(T.brut), 75);
  assert.equal(C.fmtDur(T.repos), '2 h 00');
});

test('10. mardi soir (nuit)', () => {
  const d = { date: '2026-03-10', leave: '19:30', stops: [stop('20:00', '23:00')], back: '23:30' };
  const T = period([d], S());
  assert.equal(eur(T.brut), 75);
  assert.equal(C.fmtDur(T.night), '2 h 00');
});

test('11. semaine à cheval : heures sup en octobre', () => {
  const res = C.computeAll(week(A, 5, '2026-09-28'), S());
  const sep = C.totals(res, '2026-09-01', '2026-09-31', S(), true);
  const oct = C.totals(res, '2026-10-01', '2026-10-31', S(), true);
  assert.equal(sep.ot1 + sep.ot2, 0);
  assert.equal(C.fmtDur(oct.ot1), '6 h 15');
  assert.equal(C.fmtDur(oct.counted), '16 h 30'); // jeudi 1er + vendredi 2
});

test('passage de minuit samedi → dimanche, pause déduite', () => {
  const d = { date: '2026-03-14', leave: '20:00', stops: [stop('21:00', '03:00', 30)], back: '04:00' };
  const r = day(d);
  assert.equal(r.status, 'ok');
  assert.equal(C.fmtDur(r.counted), '5 h 30');
  assert.equal(C.fmtDur(r.home), '2 h 00');
  assert.equal(r.night, 150); // samedi 21 h-24 h moins 30 min de pause
  assert.equal(r.specialNight, 180); // dimanche 0 h-3 h : 50 % + 10 %
  assert.equal(eur(r.rest), 158.25);
});

test('jours fériés : Pâques et 1er mai', () => {
  assert.equal(C.easter(2026), '2026-04-05');
  assert.equal(C.easter(2027), '2027-03-28');
  assert.equal(C.kindOf('2026-04-06'), 'F'); // lundi de Pâques
  assert.equal(C.kindOf('2026-05-14'), 'F'); // Ascension
  assert.equal(C.kindOf('2026-05-01'), 'M');
  assert.equal(C.kindOf('2026-03-10'), '');
  const d = { date: '2026-05-01', leave: '07:30', stops: [stop('08:00', '12:00')], back: '12:30' };
  assert.equal(eur(period([d], S(), '2026-05-01', '2026-05-01').brut), 135); // 75 + 4 h × 15 × 100 %
});

test('journée incomplète ou incohérente : non comptée mais signalée', () => {
  const inc = { ...A(MON), back: '' };
  const bad = { date: C.addDays(MON, 1), leave: '06:30', stops: [stop('07:15', '07:30', 60)], back: '08:00' };
  const T = period([inc, bad, A(C.addDays(MON, 2))], S());
  assert.equal(T.days, 1);
  assert.equal(T.skipped, 2);
  assert.match(day(inc).problems[0], /arrivée maison/);
  assert.equal(day(bad).status, 'incoherent');
});

test('changement de taux avec date d\'effet', () => {
  const hist = [{ from: '', rate: 15, tax: 0, mode: 'reel', quarter: false }, { from: '2026-03-12', rate: 20, tax: 0, mode: 'reel', quarter: false }];
  const T = period(week(A), hist);
  // lun-mer à 15 €, jeu-ven à 20 €, heures sup (vendredi) à 20 €
  assert.equal(eur(T.brut), eur(3 * 590 / 60 * 15 + 2 * 590 / 60 * 20 + 6.25 * 20 * 0.25));
  assert.equal(C.settingsAt(hist, '2026-03-11').rate, 15);
});

test('plafond annuel heures sup exonérées', () => {
  const hist = S({ tax: 10, otTaxCap: 50 });
  const T = period(week(A), hist);
  const otNet = 117.1875 * 0.8931;
  assert.equal(eur(T.tax), eur(0.1 * (643.75 * 0.78 + otNet - 50)));
});

test('format des durées', () => {
  assert.equal(C.fmtDur(510), '8 h 30');
  assert.equal(C.fmtDur(5), '0 h 05');
  assert.equal(C.parseNum('15,5'), 15.5);
});

test('déplacement : pas de route domicile au départ ni au retour', () => {
  const site = (date, o) => ({ date, start: 'deplacement', end: 'deplacement', leave: '', back: '', stops: [stop('07:30', '16:30', 60)], ...o });
  const r = day(site(MON));
  assert.equal(r.status, 'ok');
  assert.equal(C.fmtDur(r.counted), '8 h 00');
  assert.equal(r.home, 0);
  assert.equal(eur(period([site(MON)], S()).brut), 120);
  // lundi : part de la maison, dort sur place ; vendredi : part de l'hébergement, rentre à la maison
  const lun = day(site(MON, { start: 'maison', leave: '05:30' }));
  assert.equal(C.fmtDur(lun.home), '2 h 00');
  const ven = day(site(MON, { end: 'maison', back: '18:30' }));
  assert.equal(C.fmtDur(ven.home), '2 h 00');
  // l'heure de départ maison n'est pas demandée en déplacement
  assert.equal(day(site(MON, { stops: [stop('07:30', '')] })).problems[0], 'Il manque : départ chantier 1');
});

test('arrondi au quart d\'heure supérieur (réglage par défaut)', () => {
  assert.equal(C.ceilQuarter('07:00'), '07:00');
  assert.equal(C.ceilQuarter('07:01'), '07:15');
  assert.equal(C.ceilQuarter('16:46'), '17:00');
  assert.equal(C.ceilQuarter('23:53'), '00:00');
  const d = { date: MON, leave: '06:32', stops: [stop('07:10', '16:20', 50)], back: '17:05' };
  const r = day(d, S({ quarter: true })); // 6:45, 7:15-16:30 pause 45, 17:15
  assert.equal(C.fmtDur(r.work), '8 h 30');
  assert.equal(C.fmtDur(r.home), '1 h 15');
  assert.equal(r.total % 15, 0);
  // passage de minuit : 23:50 devient minuit, le retour à 00:20 devient 00:30 le lendemain
  const n = day({ date: MON, leave: '20:00', stops: [stop('21:00', '23:50')], back: '00:20' }, S({ quarter: true }));
  assert.equal(C.fmtDur(n.counted), '3 h 00');
  assert.equal(C.fmtDur(n.home), '1 h 30');
  // sans réglage enregistré, l'arrondi est actif
  assert.equal(C.settingsAt([{ from: '', rate: 15 }], MON).quarter, true);
});

test('absence : pas d\'heures, pas signalée incomplète, comptée par motif', () => {
  const abs = (date, type) => ({ ...A(date), back: '', absence: { type, motif: '' } });
  const T = period([A(MON), abs(C.addDays(MON, 1), 'conge'), abs(C.addDays(MON, 2), 'conge'), abs(C.addDays(MON, 3), 'maladie')], S());
  assert.equal(T.days, 1);
  assert.equal(T.skipped, 0);
  assert.deepEqual(T.absences, { conge: 2, maladie: 1 });
  assert.equal(C.fmtDur(T.counted), '8 h 15');
  assert.equal(eur(T.brut), eur(495 / 60 * 15 + 95 / 60 * 15 + 2 * 7 * 15)); // + 2 jours de congé payés
});

test('indemnités repas et déplacement : ajoutées au net, sans cotisations ni impôt', () => {
  const hist = S({ allowLunch: 10.5, allowDinner: 15, allowNight: 50, tax: 10 });
  const days = week(A).map((d, i) => ({ ...d, ind: { lunch: true, dinner: i < 4, night: i < 4 } }));
  const T = period(days, hist), T0 = period(week(A), hist);
  assert.equal(T.lunches, 5);
  assert.equal(T.dinners, 4);
  assert.equal(T.nights, 4);
  assert.equal(eur(T.allow), 312.5);
  assert.equal(eur(T.brut), eur(T0.brut));
  assert.equal(eur(T.net), eur(T0.net + 312.5));
  assert.equal(eur(T.tax), eur(T0.tax));
  // une absence ne donne pas d'indemnité
  assert.equal(period([{ ...days[0], absence: { type: 'conge' } }], hist).allow, 0);
});

test('numéro de version identique dans app.js et sw.js', () => {
  const fs = require('node:fs'), path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8').match(/const VERSION = (\d+)/)[1];
  const sw = fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8').match(/mes-heures-v(\d+)/)[1];
  assert.equal(app, sw);
});

test('découcher Paris : montant à part', () => {
  const hist = S({ allowNight: 50, allowNightParis: 80 });
  const days = week(A).map((d, i) => ({ ...d, ind: i < 2 ? { nightParis: true } : { night: true } }));
  const T = period(days, hist);
  assert.equal(T.nights, 3);
  assert.equal(T.nightsParis, 2);
  assert.equal(eur(T.allow), 3 * 50 + 2 * 80);
});

test('nuit de 21 h à 5 h', () => {
  const d = { date: '2026-03-10', leave: '03:30', stops: [stop('04:00', '07:00')], back: '07:30' };
  assert.equal(C.fmtDur(day(d).night), '1 h 00'); // 4 h – 5 h seulement
});

test('route entre arrêts de nuit et le dimanche : pas de majoration', () => {
  const d = { date: '2026-03-15', leave: '20:00', stops: [stop('20:30', '21:00'), stop('22:00', '22:30')], back: '23:00' };
  const r = day(d); // dimanche : 1 h de travail majorée, 2 h de route simple (1 h entre arrêts, 1 h domicile)
  assert.equal(r.special, 60);
  assert.equal(eur(r.rest), eur(3 * 15 + 30 / 60 * 15 * 0.5 + 30 / 60 * 15 * 0.6)); // 53,25 €
});

test('retour à la maison en milieu de journée, puis départ le soir', () => {
  // 4:45 maison → 6:45-8:15 chantier → 8:30-11:15 chantier → 12:45 maison, repos → 18:15 départ → 23:00 arrivée
  const d = { date: '2026-03-10', leave: '04:45', back: '23:00', stops: [stop('06:45', '08:15'), stop('08:30', '11:15'),
    { type: 'maison', name: '', arr: '12:45', dep: '18:15', pause: 0 }] };
  const r = day(d);
  assert.equal(r.status, 'ok');
  assert.equal(C.fmtDur(r.work), '4 h 15');
  assert.equal(C.fmtDur(r.inter), '0 h 15');
  assert.equal(C.fmtDur(r.home), '8 h 15'); // 2 h + 1 h 30 + 4 h 45
  assert.equal(C.fmtDur(r.total), '12 h 45');
  assert.equal(r.night, 0); // la route de 21 h à 23 h n'est pas majorée
  assert.equal(eur(r.rest), eur(12.75 * 15));
});

test('congé payé en heures réelles, déjà dans la base en mensualisé ; maladie non payée', () => {
  const abs = (date, type) => ({ date, stops: [], absence: { type, motif: '' } });
  const days = [A(MON), abs(C.addDays(MON, 1), 'conge'), abs(C.addDays(MON, 2), 'maladie')];
  const T = period(days, S());
  assert.equal(eur(T.congePay), 105); // 7 h × 15 €
  assert.equal(eur(T.brut), eur(590 / 60 * 15 + 105));
  assert.equal(eur(T.net), eur((590 / 60 * 15 + 105) * 0.78));
  assert.equal(T.ot1, 0); // le congé ne compte pas pour les heures sup
  assert.equal(period(days, S({ mode: 'mensualise' })).congePay, 0);
});
