import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';
import { creerApplication } from './serveur-fixture.mjs';

const chromium = await trouverChromium();
const pythonAtelier = process.env.ATELIER3D_TEST_PYTHON || process.env.ATELIER3D_PYTHON || 'python3';
const moteurDisponible = spawnSync(pythonAtelier, ['-c', 'import aiohttp'], { stdio: 'ignore' }).status === 0;

test('Réglages ouvre Discord · Imprimante 3D et reste utilisable au clavier et sur mobile', { skip: !chromium || !moteurDisponible }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-notifications-atelier3d-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let codeInstallation;
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0', ATELIER3D_MODE: 'demo', ATELIER3D_PYTHON: pythonAtelier },
    journal(message) { codeInstallation ??= /Code d'installation .* : ([A-Z2-9-]+)$/.exec(message)?.[1]; } });
  const motDePasse = randomBytes(24).toString('hex');
  assert.equal((await app.auth.installer(codeInstallation, motDePasse, 'revue-ui')).ok, true);
  const session = app.auth.creerSession();
  app.admin.listen(0, '127.0.0.1');
  await new Promise((resolve) => app.admin.once('listening', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  t.after(async () => {
    await app.arreterModules();
    if (app.admin.listening) await new Promise((resolve) => app.admin.close(resolve));
  });

  async function attendre(expression) {
    for (let i = 0; i < 100; i++) {
      if (await navigateur.evaluer(expression)) return;
      await pause(50);
    }
    assert.fail('Délai dépassé : ' + expression + ' · ' + await navigateur.evaluer('document.body.innerText.slice(0, 1400)'));
  }
  try {
    await navigateur.appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: session.jeton });
    await navigateur.appeler('Page.navigate', { url: origine + '/' });
    await attendre('document.body.classList.contains("session-ouverte")');
    await attendre('document.querySelector("#dock [data-systeme=reglages]")');
    await navigateur.evaluer('document.querySelector("#dock [data-systeme=reglages]").click()');
    await attendre('document.querySelector("#reglages[open] [data-destination=notifications]")');
    await navigateur.evaluer('document.querySelector("#reglages [data-destination=notifications]").click()');
    await attendre('document.querySelector(".ios-detail-contenu [data-destination=notif-atelier3d]")');
    await navigateur.evaluer('document.querySelector(".ios-detail-contenu [data-destination=notif-atelier3d]").click()');
    await attendre('document.querySelector(".ios-atelier-notifications fieldset input[type=checkbox]")');
    await attendre('document.querySelector("#reglages")?.textContent.includes("Discord · Imprimante 3D")');

    const nombrePanneaux = await navigateur.evaluer('document.querySelectorAll(".ios-atelier-notifications section").length');
    assert.equal(nombrePanneaux, 2, 'alertes et bilans doivent avoir leurs propres panneaux');
    const libelles = await navigateur.evaluer('[...document.querySelectorAll(".ios-atelier-notifications label")].map(e=>e.textContent.trim())');
    assert.ok(libelles.includes('Envoyer les alertes d’impression'));
    assert.ok(libelles.includes('Envoyer les bilans à 8 h et 21 h'));
    assert.ok(libelles.includes('Salon Discord'));
    assert.equal(await navigateur.evaluer('document.querySelectorAll(".ios-atelier-notifications input[type=password]").length'), 2);

    // Espace active une vraie case native sans enregistrer le formulaire ni contacter Discord.
    const avant = await navigateur.evaluer('document.querySelector(".ios-atelier-notifications input[type=checkbox]").checked');
    await navigateur.evaluer('document.querySelector(".ios-atelier-notifications input[type=checkbox]").focus()');
    await navigateur.appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await navigateur.appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    assert.equal(await navigateur.evaluer('document.querySelector(".ios-atelier-notifications input[type=checkbox]").checked'), !avant);
    await navigateur.evaluer('document.querySelector(".ios-atelier-notifications input[type=checkbox]").click()');

    await navigateur.appeler('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    for (const [largeur, hauteur] of [[1920, 1080], [1080, 1920], [430, 932]]) {
      await navigateur.appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < 600 });
      for (const sombre of [false, true]) {
        await navigateur.evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
        const mesures = await navigateur.evaluer(`(() => {
          const zone=document.querySelector('.ios-detail-contenu');
          const panneau=document.querySelector('.ios-atelier-notifications');
          const r=panneau.getBoundingClientRect(), z=zone.getBoundingClientRect();
          return {debordement:zone.scrollWidth-zone.clientWidth,
            horsZone:r.left<z.left-1||r.right>z.right+1, panneaux:panneau.querySelectorAll('section').length};
        })()`);
        assert.ok(mesures.debordement <= 1, `${largeur}x${hauteur} ${sombre ? 'sombre' : 'clair'}: ${mesures.debordement}px`);
        assert.equal(mesures.horsZone, false, `${largeur}x${hauteur} le formulaire sort de la fenêtre`);
        assert.equal(mesures.panneaux, 2);
      }
    }
    for (let i = 0; i < 100 && navigateur.requetes.size; i++) await pause(20);
    assert.equal(navigateur.requetes.size, 0, 'les requêtes déclenchées par les changements de taille sont terminées');
    assert.deepEqual([...navigateur.erreurs], []);
    assert.deepEqual([...navigateur.echecs], []);
  } finally {
    await navigateur.fermer();
    app.admin.closeAllConnections();
  }
});
