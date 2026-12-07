// #574 : pendant une panne du lecteur, l’aperçu de la file du Résumé n’affiche jamais l’ancienne liste.
// La course est provoquée de façon déterministe : le serveur d’essai retient une lecture de la file,
// la panne survient, puis la réponse retenue arrive en retard et une relecture est demandée.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { ouvrirChromium } from '../../../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../../../outils/navigateur.mjs';
import { etatResume } from './donnees-resume.mjs';

const chromium = await chromiumPourTests();
const BASE = '/admin/api/prive/atelier3d/';
const FILE = ['Boîte à vis.gcode', 'Clip de câble ×8.gcode'].map((nom, i) => ({ reference: String(i + 1).repeat(32), nom }));

test('une panne du lecteur vide l’aperçu de la file, même face à une réponse tardive ou une relecture', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier3d-file-panne-'));
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let panne = false, retenir = false, lecturesFile = 0, navigateur;
  const retenues = [];
  const [servir] = app.admin.listeners('request');
  app.admin.off('request', servir);
  app.admin.on('request', (req, res) => {
    if (!req.url.startsWith(BASE)) return servir(req, res);
    const json = (statut, corps) => { res.writeHead(statut, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corps)); };
    if (!app.auth.session(req)) return json(401, { ok: false });
    if (req.method !== 'GET') return json(403, { ok: false });
    const chemin = req.url.slice(BASE.length).split('?')[0];
    if (chemin === 'etat') return panne ? json(503, {}) : json(200, etatResume({}));
    if (chemin === 'file-attente') {
      lecturesFile++;
      // La file reste lisible côté serveur d’essai : seule la logique du portail peut écarter la liste.
      const repondre = () => json(200, { imprimante: 'a'.repeat(32), entrees: FILE });
      return retenir ? retenues.push(repondre) : repondre();
    }
    if (chemin === 'commandes/journal') return json(200, { journal: [] });
    if (chemin === 'certificats') return json(200, { installee_le: '2026-11-30T12:00:00Z', en_cours: false });
    if (chemin === 'historique') return json(200, { etat: 'disponible', suite: false, impressions: [] });
    if (chemin === 'camera/visionneuse') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html>'); }
    return json(404, {});
  });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    for (const repondre of retenues.splice(0)) repondre();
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
    for (let i = 0; i < 200; i++) { if (await evaluer(expression)) return; await pause(40); }
    assert.fail('absent : ' + quoi);
  };
  const lignes = () => evaluer("document.querySelectorAll('.atelier3d-apercu-file li').length");
  const message = () => evaluer("document.querySelector('.atelier3d-carte-file [role=status]').textContent");
  const segment = (vue) => `document.querySelector('.atelier3d-segments button[aria-controls="atelier3d-${vue}"]').click()`;
  const actualiser = `document.querySelector('.atelier3d-entete button[aria-label="Actualiser"]').click()`;

  await appeler('Emulation.setDeviceMetricsOverride', { width: 1194, height: 834, deviceScaleFactor: 1, mobile: false });
  await appeler('Page.navigate', { url: origine + '/' });
  await attendre("document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
  await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))`);
  await attendre("document.querySelectorAll('.atelier3d-apercu-file li').length === 2", 'aperçu de la file rempli');
  // Une nouvelle demande d’ouverture réutilise la fenêtre : une seule instance, donc un seul aperçu.
  await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))`);
  await pause(300);
  assert.equal(await evaluer("document.querySelectorAll('.atelier3d-fenetre').length"), 1, 'une seule fenêtre de l’Atelier');

  // 1. Une lecture de la file est en vol (retenue par le serveur) quand la panne survient.
  retenir = true;
  const avant = lecturesFile;
  await evaluer(segment('historique'));
  await evaluer(segment('suivi'));
  for (let i = 0; i < 200 && lecturesFile === avant; i++) await pause(20);
  assert.ok(lecturesFile > avant, 'une lecture de la file est en vol');
  panne = true;
  await evaluer(actualiser);
  await attendre("document.querySelector('.atelier3d-carte-file [role=status]')?.textContent === 'File d’attente indisponible.'", 'aperçu marqué indisponible');
  assert.equal(await lignes(), 0, 'liste vidée dès la panne');

  // 2. La réponse retenue arrive en retard : elle ne remet pas l’ancienne liste.
  for (const repondre of retenues.splice(0)) repondre();
  await pause(300);
  assert.equal(await lignes(), 0, 'réponse tardive écartée');
  assert.equal(await message(), 'File d’attente indisponible.');

  // 3. Une relecture pendant la panne (changement de vue) n’interroge pas la file et ne réaffiche rien.
  retenir = false;
  const pendantPanne = lecturesFile;
  await evaluer(segment('historique'));
  await evaluer(segment('suivi'));
  await pause(300);
  assert.equal(lecturesFile, pendantPanne, 'aucune lecture de la file pendant la panne');
  assert.equal(await lignes(), 0, 'aucune ancienne liste après la relecture');
  assert.equal(await message(), 'File d’attente indisponible.');
  assert.equal(await evaluer("document.querySelector('.atelier3d-nombre-file').textContent"), '', 'nombre de fichiers retiré');

  // 4. Le lecteur répond de nouveau : la file est relue et le message disparaît.
  panne = false;
  await evaluer(actualiser);
  await attendre("document.querySelectorAll('.atelier3d-apercu-file li').length === 2", 'file relue après le rétablissement');
  assert.equal(await message(), '');
});
