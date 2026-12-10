import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
import { id, fichierDepose, contenuCloud, base } from './exemples-reglages.mjs';
import { installerSimulation } from './simuler-api-reglages.mjs';
import { verifierReglages } from './parcours-reglages.mjs';
import { verifierPilotage } from './parcours-pilotage.mjs';
import { verifierFichiers } from './parcours-fichiers.mjs';
import { verifierHistorique } from './parcours-historique.mjs';

// Recette locale. PLAYWRIGHT_MODULE pointe vers une installation Playwright.
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Réglages de l’Atelier', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-reglages-'));
if (process.env.ATELIER3D_DISPOSITION_TEST) {
  await copyFile(process.env.ATELIER3D_DISPOSITION_TEST, join(dossierDonnees, 'disposition.json'));
}
const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
const cookie = app.auth.nomCookie + '=' + session.jeton;
const csrf = app.auth.session({ headers: { cookie } }).csrf;

const transfert = { depotCloud: false, attenteDepot: undefined };
// Le téléchargement natif peut ouvrir un onglet avant que l’interception Playwright soit active.
const [servirPortail] = app.admin.listeners('request');
app.admin.off('request', servirPortail);
app.admin.on('request', async (req, res) => {
  if (req.method === 'POST' && req.url === base + 'fichiers-cloud/envoi') {
    try {
      assert.ok(app.auth.session(req));
      assert.equal(req.headers['x-csrf'], csrf);
      assert.equal(req.headers['content-type'], 'application/octet-stream');
      assert.equal(req.headers['x-atelier-fichier'], 'Bobine%20fictive.gcode');
      const blocs = [];
      for await (const bloc of req) blocs.push(bloc);
      assert.deepEqual(Buffer.concat(blocs), contenuCloud);
      if (transfert.attenteDepot) await transfert.attenteDepot;
      transfert.depotCloud = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ etat: 'indexe', reservation_liberee: true, reference: fichierDepose }));
    } catch (erreur) {
      console.error(erreur);
      res.writeHead(400);
      return res.end();
    }
  }
  if (req.method !== 'GET' || req.url !== base + 'fichiers-cloud/telechargement?ref=' + id) {
    return servirPortail(req, res);
  }
  if (!app.auth.session(req)) {
    res.writeHead(401);
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="Plateau.gcode"',
    'Content-Length': contenuCloud.length,
  });
  res.end(contenuCloud);
});
const captures = process.env.CEZ_ARTIFACTS_DIR && join(process.env.CEZ_ARTIFACTS_DIR, 'shots');
try {
  if (captures) await mkdir(captures, { recursive: true });
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const html = await fetch(origine).then(r => r.text());
  const versionWeb = html.match(/\/app\/main\.js(\?v=[^"]+)/)[1];
  for (const [width, height] of [[402, 874], [820, 1180], [1920, 1080]]) {
    for (const theme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({
        viewport: { width, height }, hasTouch: width < 1000, colorScheme: theme, timezoneId: 'Europe/Paris',
      });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
        const page = await contexte.newPage();
        const simulation = await installerSimulation({ page, origine, versionWeb, theme, csrf, transfert });
        const { activer, suivi, declencher, mesures, boitier } = await verifierReglages({ page, origine,
          versionWeb, theme, csrf, width, captures, simulation });
        const { boutonCloud, vueCloud, actualiserAtelier } = await verifierPilotage({ page, theme, width,
          captures, simulation, activer, suivi });
        await verifierFichiers({ page, theme, width, captures, transfert, simulation, activer, suivi,
          declencher, boutonCloud, vueCloud, actualiserAtelier });
        await verifierHistorique({ page, theme, width, height, captures, simulation, activer, suivi, mesures,
          boitier, actualiserAtelier });
      } finally {
        await contexte.close();
      }
    }
  }
} finally {
  await navigateur.close();
  await app.arreterModules();
  await new Promise(ok => app.admin.close(ok));
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
