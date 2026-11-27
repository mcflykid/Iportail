import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';

const chromium = await trouverChromium();

test('Électricité reste dans la largeur à 430 px', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'electricite-debordement-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { AUTH_DESACTIVEE: '1' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-electricite') {
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
        '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><body class="session-ouverte"></body></html>');
    }
    return gerer(req, res);
  });

  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-electricite' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(`(async () => {
      const donnees = {
        jours: Array.from({length: 90}, (_, i) => ({date: new Date(Date.UTC(2026, 7, i + 1)).toISOString().slice(0,10), wh: 4200 + i * 17})),
        courbe: {date: '2026-11-27', intervalleMinutes: 30, points: Array.from({length: 48}, (_, i) => ({heure: String(i), w: 300 + i * 11}))},
        repartition: {'2026-11-27': {hcWh: 15000, hpWh: 21000}},
        puissanceMax: {va: 5100}, contrat: {offre: 'Base', creuses: '22 h – 6 h'},
        cout: {historique: Array.from({length: 36}, (_, i) => ({mois: new Date(Date.UTC(2023, i, 15)).toISOString().slice(0,7), wh: 52000, hcWh: 24000, hpWh: 28000, energieTtc: 17, abonnementTtc: 16, totalTtc: 33}))}
      };
      const fetchOrigine = window.fetch.bind(window);
      window.fetch = (url, options) => String(url).includes('/admin/api/prive/enedis')
        ? Promise.resolve(new Response(JSON.stringify(donnees), {headers: {'content-type': 'application/json'}}))
        : fetchOrigine(url, options);
      const {ouvrirElectricite} = await import('/app/modules/electricite/electricite-app.js');
      await ouvrirElectricite({autorise: () => true});
    })()`);
    for (let i = 0; i < 100 && !(await evaluer('!!document.querySelector(".electricite-fenetre[open] .electricite-table-defilement")')); i++) await pause(30);
    await appeler('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
    await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    const mesures = await evaluer(`(() => {
      const dialog=document.querySelector('.electricite-fenetre[open]');
      const vue=dialog?.querySelector('.electricite-app-vue');
      const table=dialog?.querySelector('.electricite-table-defilement');
      return {largeurFenetre:innerWidth, largeurDocument:document.documentElement.scrollWidth,
        largeurDialogue:dialog?.clientWidth, largeurVue:vue?.scrollWidth, clientVue:vue?.clientWidth,
        debordementTable:table ? table.scrollWidth > table.clientWidth : null,
        cadence:dialog?.textContent.includes('pas de demi-heure')};
    })()`);
    assert.ok(mesures.largeurDocument <= 430, `document horizontalement débordé : ${JSON.stringify(mesures)}`);
    assert.ok(mesures.largeurDialogue <= 430, `fenêtre électrique débordée : ${JSON.stringify(mesures)}`);
    assert.ok(mesures.largeurVue <= mesures.clientVue + 1, `contenu hors fenêtre : ${JSON.stringify(mesures)}`);
    assert.equal(mesures.debordementTable, true, 'le tableau conserve son défilement interne');
    assert.equal(mesures.cadence, true, 'la cadence réelle est indiquée');
    assert.deepEqual([...erreurs], []);
    assert.deepEqual([...echecs], []);
  } finally {
    await navigateur?.fermer();
    await new Promise((resolve) => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true });
  }
});
