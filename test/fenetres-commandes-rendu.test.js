// Commandes et cadre des fenêtres d’app : cibles tactiles de 44 px, matière du thème,
// cadre de fenêtre iPad (rayon 28 px, ombre flottante) et commandes trouvables au toucher.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const temoin = '<!doctype html><html lang="fr"><meta charset="utf-8">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
  + '<link rel="stylesheet" href="/app/apps-apparence.css"><body><main id="pages"></main>'
  + '<dialog class="cal-fenetre" id="essai"><header class="cal-barre"><h2>Calendrier</h2></header><p>Contenu</p></dialog></body></html>';

test('les commandes de fenêtre offrent 44 px, suivent le thème et restent trouvables au toucher', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'fenetres-commandes-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: { DEV: '1' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => (req.url === '/temoin-fenetre'
    ? res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(temoin)
    : gerer(req, res)));
  let navigateur;
  try {
    await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/temoin-fenetre' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete" && document.styleSheets.length === 3')); i++) await pause(30);
    const mesurer = (sombre) => evaluer(`(async () => {
      document.body.classList.toggle('sombre', ${sombre});
      localStorage.setItem('nexus-ouverture-apps', 'fenetres');
      const { equiperFenetre } = await import('/app/fenetres.js');
      const fenetre = document.getElementById('essai');
      if (!fenetre.open) window.essai = equiperFenetre(fenetre, fenetre.querySelector('header'), { id: 'essai', titre: 'Calendrier' });
      await new Promise((ok) => setTimeout(ok, 350));
      const taille = (n) => { const r = n.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
      const capsule = fenetre.querySelector('.capsule-fenetre');
      if (fenetre.querySelector('.commandes-fenetre').hidden) capsule.click();
      const commandes = [...fenetre.querySelectorAll('.commande-fenetre')].map(taille);
      const pastille = getComputedStyle(capsule.querySelector('span')).backgroundColor;
      const sonde = document.createElement('i'); document.body.append(sonde);
      sonde.style.color = 'var(--commande-verre)'; const verre = getComputedStyle(sonde).color; sonde.remove();
      const s = getComputedStyle(fenetre);
      return JSON.stringify({ capsule: taille(capsule), commandes, pastille, verre, rayon: s.borderTopLeftRadius, ombre: s.boxShadow });
    })()`).then(JSON.parse);

    for (const sombre of [false, true]) {
      const m = await mesurer(sombre);
      const theme = sombre ? 'sombre' : 'clair';
      assert.ok(m.capsule[0] >= 44 && m.capsule[1] >= 44, `${theme} : capsule ${m.capsule}`);
      assert.equal(m.commandes.length, 3);
      for (const [l, h] of m.commandes) assert.ok(l >= 44 && h >= 44, `${theme} : commande ${l}×${h}`);
      assert.equal(m.pastille, m.verre, `${theme} : la capsule prend la matière des commandes du thème`);
      assert.equal(m.rayon, '28px', `${theme} : rayon de fenêtre`);
      assert.notEqual(m.ombre, 'none', `${theme} : ombre flottante`);
    }

    // Fenêtre agrandie sur un écran tactile : la capsule reste visible, sans survol possible.
    // Écran tactile : Chromium n’émule pas « hover » par setEmulatedMedia ; l’émulation tactile mobile le fait.
    await appeler('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: true });
    assert.equal(await evaluer("matchMedia('(hover: none)').matches"), true, 'émulation tactile active');
    const agrandie = JSON.parse(await evaluer(`(async () => {
      const fenetre = document.getElementById('essai');
      fenetre.querySelector('[data-commande="agrandir"]').click();
      await new Promise((ok) => setTimeout(ok, 100));
      document.activeElement?.blur();
      const capsule = fenetre.querySelector('.capsule-fenetre'), r = capsule.getBoundingClientRect();
      return JSON.stringify({ plein: fenetre.classList.contains('fenetre-plein-ecran'), opacite: getComputedStyle(capsule).opacity,
        clic: getComputedStyle(capsule).pointerEvents, largeur: Math.round(r.width) });
    })()`));
    assert.equal(agrandie.plein, true);
    assert.equal(agrandie.opacite, '1', 'capsule visible au toucher');
    assert.notEqual(agrandie.clic, 'none', 'capsule touchable');
    assert.ok(agrandie.largeur >= 44);
  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise(ok => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
