// Fichiers sans dossier partagé : le message « Aucun dossier à afficher » est visible tout de suite, sur téléphone,
// iPad (portrait et paysage) et bureau. Ni barre latérale vide, ni voile du tiroir par-dessus (revue visuelle d’ensemble).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('Fichiers sans dossier partagé montre son message sans tiroir ni colonne vide', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'fichiers-vide-rendu-'));
  // Aucun FICHIERS_RACINE : l’état de Fichiers est inactif.
  const app = creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: dossier, role: 'prive', env: {}, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-fichiers') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><link rel="stylesheet" href="/app/modules/fichiers/fichiers.css"><body class="session-ouverte"><main id="pages"></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer } = navigateur;
    const session = app.auth.creerSession();
    await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
    await appeler('Page.navigate', { url: origine + '/temoin-fichiers' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    for (const [width, height] of [[390, 844], [820, 1180], [1180, 820], [1440, 900]]) for (const theme of ['clair', 'sombre']) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600,
        screenOrientation: { type: width < height ? 'portraitPrimary' : 'landscapePrimary', angle: width < height ? 0 : 90 } });
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => { const { ouvrirFichiers } = await import('/app/modules/fichiers/fichiers.js'); await ouvrirFichiers({ autorise: () => true }); })()`);
      for (let i = 0; i < 100 && !(await evaluer('!!document.querySelector(".fichiers-fenetre .fi-etat-vide h2")')); i++) await pause(30);
      await pause(150);
      const m = await evaluer(`(() => {
        const f = document.querySelector('.fichiers-fenetre'), titre = f.querySelector('.fi-etat-vide h2');
        const r = titre.getBoundingClientRect(), dessus = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const visible = (n) => n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0;
        const zone = f.querySelector('.fi-zone').getBoundingClientRect(), fen = f.getBoundingClientRect();
        return { titre: titre.textContent, atteint: titre.contains(dessus), dessus: dessus?.className,
          lateral: visible(f.querySelector('.fi-lateral')), voile: visible(f.querySelector('.fi-voile')),
          inerte: f.querySelector('.fi-zone').inert, largeur: Math.round(zone.width), fenetre: Math.round(fen.width) };
      })()`);
      const ou = `${width}×${height} ${theme}`;
      assert.equal(m.titre, 'Aucun dossier à afficher', ou);
      assert.equal(m.lateral, false, `${ou} : pas de barre latérale vide ${JSON.stringify(m)}`);
      assert.equal(m.voile, false, `${ou} : pas de voile de tiroir ${JSON.stringify(m)}`);
      assert.equal(m.inerte, false, `${ou} : le contenu reste utilisable`);
      assert.ok(m.atteint, `${ou} : le message n’est pas recouvert ${JSON.stringify(m)}`);
      assert.ok(m.fenetre - m.largeur <= 2, `${ou} : le message occupe toute la largeur ${JSON.stringify(m)}`);
      await evaluer('document.querySelector(".fichiers-fenetre").remove()');
      await pause(100);
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.admin.close(resolve));
  }
});
