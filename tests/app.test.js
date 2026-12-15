// Test navigateur : node --test tests/   (Playwright doit être installé)
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

test('appli dans le navigateur', async () => {
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  }).listen(0);
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  try {
    // Premier lancement : le salaire est obligatoire
    await page.goto(url);
    await page.getByRole('heading', { name: 'Bienvenue' }).waitFor();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByText('Indiquez votre salaire horaire brut').waitFor();
    await page.fill('input[name=rate]', '15,00');
    await page.check('input[value=reel]');
    await page.getByRole('button', { name: 'Enregistrer' }).click();

    // Saisie de la journée A, avec la date du jour
    await page.locator('#editor').waitFor();
    await page.fill('#date', '2026-03-09');
    await page.locator('#date').dispatchEvent('change');
    await page.fill('[data-f=leave]', '06:30');
    await page.fill('[data-f=arr]', '07:15');
    await page.fill('[data-f=dep]', '16:30');
    await page.fill('[data-f=pause]', '60');
    assert.match(await page.textContent('#summary'), /Journée incomplète.*arrivée maison/);
    await page.fill('[data-f=back]', '17:20');
    assert.equal(await page.inputValue('[data-f=back]'), '17:30'); // arrondi au quart d'heure supérieur
    const sum = await page.textContent('#summary');
    assert.match(sum, /Travail8 h 15/);
    assert.match(sum, /Total journée10 h 00/);

    // Ajouter puis supprimer un chantier (confirmation acceptée)
    await page.getByRole('button', { name: '+ Ajouter un chantier' }).click();
    assert.equal(await page.locator('fieldset.stop').count(), 2);
    await page.getByRole('button', { name: 'Supprimer cet arrêt' }).last().click();
    assert.equal(await page.locator('fieldset.stop').count(), 1);

    // Bouton Maintenant remplit une heure
    await page.getByRole('button', { name: 'Jour suivant' }).click();
    await page.locator('.now').first().click();
    assert.match(await page.inputValue('[data-f=leave]'), /^\d\d:\d\d$/);

    // Pointage aujourd'hui avec le gros bouton : une étape à la fois, puis annulation
    const t = new Date(), iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    await page.fill('#date', iso);
    await page.locator('#date').dispatchEvent('change');
    await page.getByRole('button', { name: 'Je pars de la maison' }).click();
    await page.getByRole('button', { name: "Arrivé à l'entreprise" }).click();
    assert.match(await page.textContent('#hero'), /À l'entreprise/);
    await page.getByRole('button', { name: '30 min' }).first().click();
    assert.equal(await page.inputValue('[data-f=pause]'), '30');
    await page.getByRole('button', { name: "Je pars de l'entreprise" }).click();
    await page.getByRole('button', { name: 'Arrivé sur un autre chantier' }).click();
    assert.equal(await page.locator('fieldset.stop').count(), 2);
    await page.getByRole('button', { name: 'Annuler le dernier pointage' }).click();
    assert.equal(await page.locator('fieldset.stop').count(), 1);
    await page.getByRole('button', { name: 'Arrivé à la maison' }).click();
    assert.match(await page.textContent('#hero'), /Journée terminée/);
    assert.match(await page.inputValue('[data-f=back]'), /^\d\d:\d\d$/);
    await page.getByRole('button', { name: 'Historique' }).click();
    await page.locator(`[data-del="${iso}"]`).click(); // confirmation acceptée

    // Absence : motif, pas d'heures, visible dans l'historique
    await page.getByRole('button', { name: "Aujourd'hui" }).click();
    assert.doesNotMatch(await page.textContent('#summary'), /incomplète/); // journée pas encore commencée
    await page.getByRole('button', { name: "Absent aujourd'hui" }).click();
    await page.getByRole('button', { name: '🤒 Maladie' }).click();
    await page.fill('[data-f=motif]', 'grippe');
    assert.match(await page.textContent('#hero'), /Absent : 🤒 Maladie/);
    await page.getByRole('button', { name: 'Historique' }).click();
    assert.match(await page.textContent('#historyList'), /Absent · 🤒 Maladie : grippe/);
    await page.locator(`[data-edit="${iso}"]`).click();
    await page.getByRole('button', { name: 'Je ne suis pas absent ce jour' }).click();
    await page.getByRole('button', { name: 'Historique' }).click();
    await page.locator(`[data-del="${iso}"]`).click();

    // Indemnités : boutons du jour, découcher coché automatiquement en fin de journée sur place
    // Journée en déplacement : pas de départ ni d'arrivée maison, pas de route
    await page.getByRole('button', { name: "Aujourd'hui" }).click();
    await page.getByRole('button', { name: 'Je pars sans route payée' }).click();
    assert.equal(await page.locator('[data-f=leave]').count(), 0);
    await page.getByRole('button', { name: 'Arrivé au chantier' }).click();
    await page.locator('#editor [data-act=finish]').click(); // bouton « Fin de journée » en bas
    assert.match(await page.inputValue('[data-f=dep]'), /^\d\d:\d\d$/);
    assert.equal(await page.locator('#editor [data-act=finish]').count(), 0);
    assert.equal(await page.getAttribute('[data-ind=night]', 'aria-pressed'), 'true');
    assert.equal(await page.getAttribute('[data-ind=dinner]', 'aria-pressed'), 'true');
    await page.click('[data-ind=lunch]');
    assert.equal(await page.getAttribute('[data-ind=lunch]', 'aria-pressed'), 'true');
    assert.match(await page.textContent('#hero'), /Journée terminée/);
    assert.match(await page.textContent('#summary'), /Route domicile0 h 00/);
    await page.getByRole('button', { name: 'Historique' }).click();
    await page.locator(`[data-del="${iso}"]`).click();

    // Les données survivent au rechargement (IndexedDB)
    await page.waitForTimeout(300); // laisse l'écriture IndexedDB se terminer
    await page.reload();
    await page.getByRole('button', { name: 'Historique' }).click();
    await page.getByText('lundi 9 mars 2026').waitFor();
    assert.match(await page.textContent('#historyList'), /8 h 15 comptées · total 10 h 00/);
    assert.match(await page.textContent('#historyList'), /Incomplète/);

    // Totaux
    await page.getByRole('button', { name: 'Totaux' }).click();
    assert.match(await page.textContent('#totals'), /Estimation, absences non déduites/);
    await page.getByRole('button', { name: 'Mois', exact: true }).click();
    assert.match(await page.textContent('#periodLabel'), /\d{4}/);
    await page.getByRole('button', { name: 'Semaine', exact: true }).click();

    // Restauration d'une sauvegarde : remplace tout
    const A = date => ({ date, leave: '06:30', stops: [{ type: 'chantier', name: 'Dupont', arr: '07:15', dep: '16:30', pause: 60 }], back: '17:20', note: '' });
    const backup = { app: 'mes-heures', version: 1, settings: [{ from: '', rate: 15, tax: 0, mode: 'reel', quarter: false }], days: ['2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13'].map(A) };
    await page.getByRole('button', { name: 'Réglages' }).click();
    await page.setInputFiles('#restoreFile', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.getByText('vendredi 13 mars 2026').waitFor();
    assert.equal(await page.locator('#historyList li').count(), 5);
    await page.getByRole('button', { name: 'Totaux' }).click();
    for (let i = 0; i < 60 && !(await page.textContent('#periodLabel')).includes('du 9 mars'); i++) await page.getByRole('button', { name: 'Période précédente' }).click();
    const week = (await page.textContent('#periodBody')).replace(/\s/g, ' ');
    assert.match(week, /Heures comptées41 h 15/);
    assert.match(week, /Brut total760,94 €/);
    assert.match(week, /Net avant impôt606,79 €/);
    await page.screenshot({ path: path.join(__dirname, 'totaux.png'), fullPage: true });

    // Hors ligne : l'appli se recharge sans réseau
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // la page est maintenant contrôlée par le service worker
    await page.getByRole('button', { name: 'Réglages' }).click();
    assert.match(await page.textContent('#version'), /^Version \d+$/);
    await ctx.setOffline(true);
    await page.reload();
    await page.getByRole('button', { name: 'Historique' }).click();
    assert.equal(await page.locator('#historyList li').count(), 5);
    await ctx.setOffline(false);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
