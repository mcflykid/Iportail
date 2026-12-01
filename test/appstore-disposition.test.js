// App Store : une installation existante le reçoit une seule fois sur sa première page privée qui a une case libre.
// Le marqueur `reglages.appStorePropose` rend la migration idempotente et respecte un retrait ultérieur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerStockage, proposerAppStore, valider, projectionPublique } from '../server/disposition.js';
import { lireManifestesModules } from '../server/prive/modules.js';

const brut = () => JSON.parse(readFileSync(new URL('../data/disposition.defaut.json', import.meta.url), 'utf8'));
// Même chemin que le chargement du stockage : validation en lecture, puis proposition unique de l’App Store.
const lecture = (d, options = {}) => {
  const v = valider(structuredClone(d), { lectureHistorique: true, ...options });
  assert.equal(v.ok, true, v.erreurs?.join(' | '));
  return proposerAppStore(v.disposition, options.manifestes);
};
const positions = (d, id) => d.pages.flatMap((p) => p.elements.filter((e) => e.type === 'systeme' && e.id === id)
  .map((e) => ({ page: p.id, prive: p.prive === true, col: e.col, lig: e.lig, w: e.w, h: e.h })));
const sansAppStore = (d) => ({ ...d, pages: d.pages.map((p) => ({ ...p, elements: p.elements.filter((e) => e.id !== 'appstore') })) });

test('une disposition existante reçoit l’App Store une fois, sur la première case libre de la première page privée', () => {
  const avant = brut();
  assert.equal(avant.reglages?.appStorePropose, undefined);
  const d = lecture(avant);
  const places = positions(d, 'appstore');
  assert.equal(places.length, 1);
  assert.equal(places[0].prive, true, 'app privée : jamais sur une page publique');
  assert.deepEqual([places[0].w, places[0].h], [1, 1]);
  assert.equal(d.reglages.appStorePropose, true);
  // Les autres éléments gardent leur place et le Dock ne change pas.
  const temoin = lecture({ ...avant, reglages: { ...avant.reglages, appStorePropose: true } });
  assert.deepEqual(sansAppStore(d).pages, temoin.pages);
  assert.deepEqual(d.dock, temoin.dock);
  assert.equal(d.pages.flatMap((p) => p.elements).some((e) => e.id === 'appstore' && e.col === places[0].col && e.lig === places[0].lig), true);
  // La case choisie était libre.
  const page = d.pages.find((p) => p.id === places[0].page);
  assert.equal(page.elements.filter((e) => places[0].col >= e.col && places[0].col < e.col + e.w
    && places[0].lig >= e.lig && places[0].lig < e.lig + e.h).length, 1);
});

test('la migration est idempotente', () => {
  const une = lecture(brut());
  const deux = lecture(une);
  assert.deepEqual(deux, une);
  assert.equal(positions(deux, 'appstore').length, 1);
});

test('un App Store retiré par l’utilisateur n’est pas rajouté', () => {
  const retire = sansAppStore(lecture(brut()));
  const relu = lecture(retire);
  assert.equal(positions(relu, 'appstore').length, 0);
  assert.equal(relu.reglages.appStorePropose, true);
});

test('un App Store déjà placé garde sa place', () => {
  const d = brut();
  const publique = d.pages.find((p) => p.prive);
  publique.elements.push({ type: 'systeme', id: 'appstore', col: 9, lig: 3, w: 1, h: 1 });
  const relu = lecture(d);
  assert.deepEqual(positions(relu, 'appstore').map(({ col, lig }) => [col, lig]), [[9, 3]]);
  assert.equal(relu.reglages.appStorePropose, true);
});

test('sans case libre sur une page privée, l’App Store reste dans la bibliothèque', () => {
  const d = brut();
  const privee = d.pages.find((p) => p.prive);
  // Page privée pleine : 12 × 6 cases occupées par des raccourcis système existants ou des widgets.
  const temoin = lecture({ ...d, reglages: { ...d.reglages, appStorePropose: true } });
  // Page privée pleine : 72 liens fictifs d’une case (adresses réservées au test).
  privee.elements = [];
  for (let lig = 0; lig < 6; lig++) for (let col = 0; col < 12; col++) {
    const id = `lien-${lig}-${col}`;
    d.apps[id] = { label: 'Lien ' + id, href: 'https://exemple.invalid/' + id, icone: '/assets/icons/portail.png' };
    privee.elements.push({ type: 'app', id, col, lig, w: 1, h: 1 });
  }
  const relu = lecture(d);
  assert.equal(positions(relu, 'appstore').length, 0);
  assert.equal(relu.reglages.appStorePropose, true, 'proposé une fois : pas de nouvel essai à chaque démarrage');
  assert.equal(relu.pages.length, temoin.pages.length, 'aucune page ajoutée');
});

test('module omis de la construction : rien n’est placé ni marqué', () => {
  const manifestes = lireManifestesModules(new URL('../modules/', import.meta.url).pathname);
  manifestes.delete('appstore');
  const d = lecture(brut(), { manifestes });
  assert.equal(positions(d, 'appstore').length, 0);
  assert.equal(d.reglages.appStorePropose, undefined);
});

test('l’enregistrement conserve le marqueur et ne place jamais l’App Store de lui-même', () => {
  const sans = sansAppStore(lecture(brut()));
  const ecrit = valider(structuredClone(sans));
  assert.equal(ecrit.ok, true, ecrit.erreurs?.join(' | '));
  assert.equal(ecrit.disposition.reglages.appStorePropose, true);
  assert.equal(positions(ecrit.disposition, 'appstore').length, 0);
  const brutSansMarqueur = structuredClone(sans);
  delete brutSansMarqueur.reglages.appStorePropose;
  const ecrit2 = valider(brutSansMarqueur);
  assert.equal(ecrit2.ok, true);
  assert.equal(ecrit2.disposition.reglages.appStorePropose, undefined);
  assert.equal(positions(ecrit2.disposition, 'appstore').length, 0);
  // Une app privée reste refusée sur une page publique à l’écriture.
  const publique = structuredClone(sans);
  publique.pages.find((p) => !p.prive).elements.push({ type: 'systeme', id: 'appstore', col: 11, lig: 5, w: 1, h: 1 });
  assert.equal(valider(publique).ok, false);
});

test('la vue publique ne montre ni l’App Store ni son marqueur de migration', () => {
  const publique = projectionPublique(lecture(brut()));
  assert.equal(JSON.stringify(publique.pages).includes('appstore'), false);
  assert.equal(publique.dock.includes('appstore'), false);
  assert.equal(publique.reglages?.appStorePropose, undefined);
});

test('le stockage applique la proposition au chargement, et la validation seule n’ajoute rien', () => {
  const v = valider(brut(), { lectureHistorique: true });
  assert.equal(positions(v.disposition, 'appstore').length, 0, 'valider reste une validation');
  const dossier = mkdtempSync(join(tmpdir(), 'appstore-stockage-'));
  try {
    const stockage = creerStockage({ dossierDonnees: dossier, journal() {},
      fichierDefaut: new URL('../data/disposition.defaut.json', import.meta.url).pathname });
    const chargee = stockage.lire();
    assert.equal(positions(chargee, 'appstore').length, 1);
    // Retirer puis enregistrer : la relecture respecte le retrait.
    const r = stockage.ecrire(sansAppStore(chargee));
    assert.equal(r.ok, true, r.erreurs?.join(' | '));
    const relu = creerStockage({ dossierDonnees: dossier, journal() {},
      fichierDefaut: new URL('../data/disposition.defaut.json', import.meta.url).pathname }).lire();
    assert.equal(positions(relu, 'appstore').length, 0);
    assert.equal(relu.reglages.appStorePropose, true);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});
