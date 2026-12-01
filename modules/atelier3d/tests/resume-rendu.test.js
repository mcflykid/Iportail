// Résumé de l’Atelier 3D en tableau de bord (issue #438) : sur iPad et sur bureau, en clair et en sombre,
// avec ou sans alerte, tout tient sur un écran ; le téléphone peut défiler, sans débordement horizontal.
// Le portail complet est ouvert en session réelle. Le serveur d’essai répond aux lectures de l’Atelier
// avec des données fictives et refuse toute écriture : aucun ordre n’est émis.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { ouvrirChromium, trouverChromium } from '../../../outils/banc/chromium.mjs';
import { etatResume } from './donnees-resume.mjs';

const chromium = await trouverChromium();
const BASE = '/admin/api/prive/atelier3d/';
const FORMATS = [['ipad-paysage', 1194, 834], ['ipad-portrait', 834, 1194], ['bureau', 1440, 900], ['telephone', 390, 844]];

test('le résumé de l’Atelier 3D tient sur un écran en tablette et sur bureau', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier3d-resume-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let alerte = false, navigateur;
  const ecritures = [];
  const [servir] = app.admin.listeners('request');
  app.admin.off('request', servir);
  app.admin.on('request', (req, res) => {
    if (!req.url.startsWith(BASE)) return servir(req, res);
    const json = (statut, corps) => { res.writeHead(statut, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corps)); };
    if (!app.auth.session(req)) return json(401, { ok: false });
    if (req.method !== 'GET') { ecritures.push(req.url); return json(403, { ok: false }); }
    const chemin = req.url.slice(BASE.length).split('?')[0];
    if (chemin === 'etat') return json(200, etatResume({ alerte }));
    if (chemin === 'certificats') return json(200, { installee_le: '2026-11-30T12:00:00Z', en_cours: false });
    if (chemin === 'commandes/journal') return json(200, { journal: [] });
    if (chemin === 'file-attente') return json(200, { imprimante: 'a'.repeat(32), entrees: [] });
    return json(404, {});
  });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  const attendre = async (expression, quoi) => {
    for (let i = 0; i < 200; i++) { if (await evaluer(expression)) return; await pause(40); }
    assert.fail('absent : ' + quoi);
  };
  const captures = process.env.ATELIER3D_CAPTURES;
  if (captures) await mkdir(captures, { recursive: true });

  for (const [format, width, height] of FORMATS) for (const sombre of [false, true]) for (const avecAlerte of [false, true]) {
    const cas = `${format} ${sombre ? 'sombre' : 'clair'}${avecAlerte ? ' avec alerte' : ''}`;
    alerte = avecAlerte;
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await appeler('Page.navigate', { url: origine + '/' });
    await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
    await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))`);
    await attendre("document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false' && !!document.querySelector('.atelier3d-bandeau progress')", `résumé chargé (${cas})`);
    if (avecAlerte) await attendre("!document.querySelector('.atelier3d-alerte-machine:not(.atelier3d-alertes-thermiques)').hidden", `alerte affichée (${cas})`);
    await evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
    await pause(250);
    const m = await evaluer(`(() => {
      const contenu = document.querySelector('.atelier3d-contenu');
      const suivi = document.querySelector('#atelier3d-suivi');
      const bandeau = suivi.querySelector('.atelier3d-bandeau');
      const colonnes = [...suivi.querySelectorAll('.atelier3d-colonne')].map((c) => c.getBoundingClientRect());
      const provenances = [...suivi.querySelectorAll('.atelier3d-grille .atelier3d-mesure small')];
      const visible = (n) => { const r = n.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
      return {
        defilementV: contenu.scrollHeight - contenu.clientHeight, defilementH: contenu.scrollWidth - contenu.clientWidth,
        pageH: document.documentElement.scrollWidth - innerWidth,
        bandeauAvantGrille: !!(bandeau.compareDocumentPosition(suivi.querySelector('.atelier3d-grille')) & Node.DOCUMENT_POSITION_FOLLOWING),
        progression: bandeau.querySelector('progress[aria-label="Progression de l’impression"]')?.value,
        pause: [...bandeau.querySelectorAll('button')].some((b) => b.textContent === 'Mettre en pause' && visible(b)),
        camera: [...suivi.querySelectorAll('.atelier3d-tuile-camera button')].some((b) => b.textContent === 'Afficher la caméra' && visible(b)),
        colonnes: colonnes.length, abscisses: new Set(colonnes.map((r) => Math.round(r.x))).size,
        provenancesVisibles: provenances.filter(visible).length, provenances: provenances.length,
        textesProvenance: provenances.every((n) => n.textContent.length > 0),
      };
    })()`);
    if (captures) {
      const { data } = await appeler('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(join(captures, `${format}-${sombre ? 'sombre' : 'clair'}${avecAlerte ? '-alerte' : ''}.png`), Buffer.from(data, 'base64'));
    }
    assert.ok(m.bandeauAvantGrille, `bandeau d’impression au-dessus de la grille (${cas})`);
    assert.equal(m.progression, 47, `progression dans le bandeau (${cas})`);
    assert.ok(m.pause, `commande de pause dans le bandeau (${cas})`);
    assert.ok(m.camera, `tuile caméra avec son bouton (${cas})`);
    assert.equal(m.colonnes, 3, `trois zones de contenu (${cas})`);
    assert.ok(m.provenances > 10 && m.textesProvenance, `provenances conservées dans le document (${cas})`);
    assert.equal(m.provenancesVisibles, 0, `provenances en infobulle, masquées au repos (${cas})`);
    assert.ok(m.defilementH <= 1 && m.pageH <= 1, `aucun débordement horizontal (${cas})`);
    if (format === 'telephone') assert.equal(m.abscisses, 1, `une colonne sur téléphone (${cas})`);
    else {
      assert.ok(m.defilementV <= 1, `aucun défilement vertical, ${m.defilementV} px de trop (${cas})`);
      assert.equal(m.abscisses, format === 'ipad-portrait' ? 2 : 3, `colonnes côte à côte (${cas})`);
    }
  }
  assert.deepEqual(ecritures, [], 'aucune écriture envoyée');
  assert.deepEqual([...navigateur.erreurs], [], 'aucune erreur dans la page');
});
