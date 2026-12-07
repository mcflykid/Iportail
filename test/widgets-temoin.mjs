// Page témoin pour monter des widgets avec des réponses fictives, sans réseau ni données du portail.
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';

export async function avecTemoin(chromium, repondre, essai) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-temoin-widgets-'));
  const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin') {
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="fr">'
        + '<meta name="viewport" content="width=device-width"><link rel="icon" href="data:,">'
        + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body><main></main></body></html>');
    }
    const fictive = repondre(req.url);
    if (!fictive) return gerer(req, res);
    res.writeHead(200, { 'Content-Type': 'application/json', ...fictive.entetes }).end(JSON.stringify(fictive.corps));
  });
  let navigateur;
  try {
    app.publique.listen(0, '127.0.0.1');
    await once(app.publique, 'listening');
    const origine = 'http://127.0.0.1:' + app.publique.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    const attendre = async (expression) => {
      for (let i = 0; i < 150; i++) { if (await evaluer(expression)) return; await pause(40); }
      throw new Error('Élément attendu : ' + expression);
    };
    const ouvrir = async ([width, height], theme) => {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await appeler('Page.navigate', { url: origine + '/temoin' });
      await attendre('document.readyState === "complete" && !!document.querySelector("main")');
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'dark'})`);
    };
    await essai({ evaluer, attendre, ouvrir });
  } finally {
    await navigateur?.fermer();
    if (app.publique.listening) await new Promise((ok) => { app.publique.close(ok); app.publique.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
