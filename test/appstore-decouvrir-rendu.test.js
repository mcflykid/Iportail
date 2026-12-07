// App Store (décision du propriétaire, 1er décembre 2026) : la première vue de Découvrir est dense et tient sur un écran
// sur iPad et bureau ; la fiche d’une app aussi. Les listes du catalogue (Installées, Catégories…) peuvent défiler.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('Découvrir et la fiche d’une app tiennent sur un écran en tablette et bureau', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'appstore-decouvrir-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let navigateur;
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  const attendre = async (expression, quoi) => {
    for (let i = 0; i < 150; i++) { if (await evaluer(expression)) return; await pause(40); }
    assert.fail('absent : ' + quoi);
  };
  const mesurer = () => evaluer(`(() => {
    const d = document.querySelector('.appstore-fenetre[open]'), c = d.querySelector('.appstore-contenu');
    const apps = [...c.querySelectorAll('.appstore-app')];
    // Contraste AA du texte d’accent sur le fond teinté des pastilles et de la mise en avant.
    const rgb = (couleur) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = couleur; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (couleur) => rgb(couleur).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [.2126, .7152, .0722][i], 0);
    const ratio = (a, f) => { const [x, y] = [lum(a), lum(f)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
    const p = c.querySelector('.appstore-rayon .appstore-pastille:not(.etat)'), sur = c.querySelector('.appstore-vedette-surtitre');
    const contrastes = { pastille: p && ratio(getComputedStyle(p).color, getComputedStyle(p, '::before').backgroundColor),
      surtitre: sur && ratio(getComputedStyle(sur).color, getComputedStyle(sur.closest('.appstore-vedette')).backgroundColor) };
    return { contrastes, surplus: c.scrollHeight - c.clientHeight, apps: apps.length,
      // Nom entier et sur une seule ligne.
      coupes: apps.map((a) => a.querySelector('h3')).filter((h) => h.scrollWidth > h.clientWidth + 1
        || h.offsetHeight > 1.5 * parseFloat(getComputedStyle(h).lineHeight)).map((h) => h.textContent),
      ciblesPastilles: [...c.querySelectorAll('button.appstore-pastille')].map((b) => [b.offsetWidth, b.offsetHeight]),
      sansDescription: apps.filter((a) => !a.querySelector('.appstore-app-texte p')?.textContent.trim()).length,
      hauteurApp: apps[0] && Math.round(apps[0].getBoundingClientRect().height / (d.getBoundingClientRect().width / d.offsetWidth)) };
  })()`);
  for (const [width, height] of [[1180, 820], [820, 1180], [1440, 900]]) {
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/' });
    await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
    await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'appstore' } }))");
    await attendre("document.querySelectorAll('.appstore-fenetre[open] .appstore-app').length > 0", 'Découvrir');
    await pause(400);
    const ou = `${width}×${height}`;
    const m = await mesurer();
    assert.ok(m.apps >= 10, `${ou} : catalogue complet (${m.apps} apps)`);
    assert.ok(m.surplus <= 1, `${ou} : Découvrir tient sur un écran (${m.surplus} px de trop) ${JSON.stringify(m)}`);
    assert.deepEqual(m.coupes, [], `${ou} : noms d’apps entiers`);
    assert.equal(m.sansDescription, 0, `${ou} : chaque app garde sa description`);
    for (const [nom, valeur] of Object.entries(m.contrastes)) if (valeur !== null) assert.ok(valeur >= 4.5, `${ou} : contraste AA ${nom} (${valeur?.toFixed(2)})`);
    // Listes du catalogue (elles peuvent défiler) : noms entiers sur une ligne, comme dans Découvrir.
    await evaluer("document.querySelector('.appstore-fenetre[open] [data-rubrique=\"installees\"]').click()");
    await attendre("document.querySelector('.appstore-fenetre[open] #appstore-vue-titre')?.textContent === 'Installées'", 'Installées');
    await pause(300);
    const installees = await mesurer();
    assert.ok(installees.apps > 0, `${ou} : apps installées affichées`);
    assert.deepEqual(installees.coupes, [], `${ou} : noms entiers dans Installées`);
    assert.ok(installees.ciblesPastilles.length > 0 && installees.ciblesPastilles.every(([l, h]) => l >= 44 && h >= 44),
      `${ou} : actions des apps installées de 44 × 44 px`);
    await evaluer("document.querySelector('.appstore-fenetre[open] [data-rubrique=\"decouvrir\"]').click()");
    await attendre("document.querySelectorAll('.appstore-fenetre[open] .appstore-rayons .appstore-app').length > 0", 'retour à Découvrir');
    // La fiche d’une app reste sur un écran.
    await evaluer("document.querySelector('.appstore-fenetre[open] .appstore-app .appstore-app-lien').click()");
    await attendre("!!document.querySelector('.appstore-fenetre.appstore-avec-fiche')", 'fiche');
    await pause(300);
    const fiche = await evaluer("(() => { const c = document.querySelector('.appstore-fenetre[open] .appstore-contenu'); return c.scrollHeight - c.clientHeight; })()");
    assert.ok(fiche <= 1, `${ou} : la fiche tient sur un écran (${fiche} px de trop)`);
  }
});
