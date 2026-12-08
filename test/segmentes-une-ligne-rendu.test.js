// Contrôles segmentés sur UNE ligne (demande du propriétaire, 0.2.33 : rubriques de l’App Store empilées en colonne).
// Sur iPad (portrait et paysage) et bureau, et aussi sur téléphone : jamais de colonne ni de seconde ligne ; si la place manque,
// la rangée défile horizontalement. Portail complet en session réelle, données fictives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
// App, sélecteur des segments, et action préalable éventuelle (ouvrir la vue qui porte le segmenté).
const GROUPES = [
  ['appstore', '.appstore-rubriques button'],
  ['calendrier', '.cal-segments button'],
  ['fichiers', '.fi-commandes .fi-pilule button:not([aria-label])'],
  ['maison', '.maison-onglets [role="tab"]'],
  // Les onglets d’Électricité sont sous « Avancé » : le bouton apparaît une fois les relevés lus.
  ['maison', '.energie-onglets [role="tab"]', "new Promise((ok) => { const aller = () => { const b = document.querySelector('.energie-avance'); if (b) { b.click(); ok(true); } else { [...document.querySelectorAll('.maison-onglets [role=tab]')].find((t) => t.textContent.trim() === 'Électricité')?.click(); setTimeout(aller, 200); } }; aller(); })"],
  ['atelier3d', '.atelier3d-segments > button'],
];

test('les contrôles segmentés restent sur une ligne', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'segmentes-une-ligne-'));
  // Un dossier partagé fictif : Fichiers affiche sa barre d’outils et ses segments (Récents, Partagé, Explorer).
  const racine = join(dossier, 'partage');
  await mkdir(join(racine, 'Albums'), { recursive: true });
  await writeFile(join(racine, 'Notes.txt'), 'exemple');
  const app = creerApplication({ modulesActifs: GROUPES.map(([id]) => id), dossierDonnees: join(dossier, 'donnees'), role: 'prive', env: { SUPERVISION_ACTIVE: '0', FICHIERS_RACINE: racine }, journal() {} });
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
  let verifies = 0;
  for (const [width, height] of [[1180, 820], [820, 1180], [1440, 900], [390, 844], [320, 700]]) {
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    for (const [id, selecteur, avant] of GROUPES) {
      if (process.env.SEGMENTES_APPS && !process.env.SEGMENTES_APPS.split(',').includes(id)) continue;
      await appeler('Page.navigate', { url: origine + '/' });
      await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
      await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: ${JSON.stringify(id)} } }))`);
      await attendre("!!document.querySelector('dialog[open]')", `fenêtre ${id}`);
      await pause(500);
      if (avant) { await evaluer(avant); await pause(500); }
      const ou = `${id} ${selecteur} ${width}×${height}`;
      await attendre(`[...document.querySelectorAll('dialog[open] ${selecteur.replaceAll("'", "\\'")}')].some((n) => n.getBoundingClientRect().width > 0)`, ou);
      const m = await evaluer(`(() => {
        const boutons = [...document.querySelectorAll('dialog[open] ${selecteur.replaceAll("'", "\\'")}')]
          .filter((n) => getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0);
        const rangees = new Set(boutons.map((n) => Math.round(n.getBoundingClientRect().top / 4))).size;
        // Hauteur de mise en page (la fenêtre peut être réduite à l’échelle sur tablette).
        // Chaque segment reste atteignable : le premier commence dans la rangée (un contenu centré qui déborde perdrait sa gauche).
        let rangee = boutons[0]?.parentElement;
        while (rangee && !boutons.every((n) => rangee.contains(n))) rangee = rangee.parentElement;
        const premier = boutons[0]?.getBoundingClientRect().left - rangee?.getBoundingClientRect().left;
        return { boutons: boutons.length, rangees, premier: Math.round(premier), hauteur: Math.min(...boutons.map((n) => n.offsetHeight)),
          textes: boutons.map((n) => n.textContent.trim()) };
      })()`);
      assert.ok(m.boutons >= 2, `${ou} : segments affichés ${JSON.stringify(m)}`);
      assert.equal(m.rangees, 1, `${ou} : une seule ligne ${JSON.stringify(m)}`);
      assert.ok(m.premier >= -1, `${ou} : premier segment atteignable (${m.premier} px hors de la rangée)`);
      assert.ok(m.hauteur >= 36, `${ou} : segments assez hauts pour le doigt (${m.hauteur} px)`);
      verifies++;
    }
  }
  if (!process.env.SEGMENTES_APPS) assert.equal(verifies, GROUPES.length * 5);
});
