// Corrections du 26 novembre 2026 (revue du commit da4f74e) : une disposition déjà enregistrée doit toujours se charger,
// sans rien perdre d'autre que ce qui doit changer, alors que l'écriture (validation stricte) reste stricte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { valider, creerStockage } from '../server/disposition.js';
import { grilleMoyenne } from '../server/grille-moyenne.js';

const app = (id, col, lig) => ({ type: 'app', id, col, lig, w: 1, h: 1 });
const widget = (id, col, lig, w, h) => ({ type: 'widget', id, col, lig, w, h });
const chevauche = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.lig < b.lig + b.h && b.lig < a.lig + a.h;
const sain = (els) => els.every((a, i) => els.slice(i + 1).every((b) => !chevauche(a, b)));
const profil = (id, pages) => ({ id, nom: 'Profil ' + id, icone: 'maison', public: true, pages });

// Petite disposition déjà convertie à la grille moyenne : une page publique et une page privée, avec des voisins à surveiller.
function base() {
  return {
    version: 3, rev: 4, reglages: { grilleMoyenne: true },
    apps: {
      plex: { label: 'Plex', href: 'https://plex.exemple.test/', icone: '/assets/icons/plex.png' },
      kavita: { label: 'Kavita', href: 'https://kavita.exemple.test/', icone: '/assets/icons/plex.png' },
    },
    widgets: {
      voisin: { type: 'prive-conteneur', label: 'Voisin', config: { conteneur: 'plex', service: 'plex' } },
      cadran: { type: 'horloge', label: 'Cadran', config: { variante: 'analogique', fuseau: 'Europe/Paris' } },
    },
    pages: [
      { id: 'publique', elements: [app('plex', 0, 0), widget('cadran', 2, 0, 2, 2)] },
      { id: 'privee', prive: true, elements: [widget('voisin', 4, 0, 4, 2)] },
    ],
    dock: ['kavita'],
  };
}
const cles = (d) => d.pages.flatMap((p) => p.elements.map((e) => `${p.id}/${e.type}:${e.id}@${e.col},${e.lig},${e.w}x${e.h}`));
// Tous les éléments d'origine restent (sauf `sauf`), à la même place et à la même taille.
function intacts(avant, apres, sauf = []) {
  const garde = cles(avant).filter((k) => !sauf.some((id) => k.includes(':' + id + '@')));
  const lus = new Set(cles(apres));
  for (const k of garde) assert.ok(lus.has(k), 'élément conservé : ' + k);
}
const trouver = (d, id) => {
  for (const p of d.pages) for (const e of p.elements) if (e.id === id) return { page: p, element: e };
  return null;
};
function lire(brut) {
  const v = valider(structuredClone(brut), { lectureHistorique: true });
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  assert.equal(valider(v.disposition).ok, true, 'la disposition corrigée se réenregistre en mode strict : ' + JSON.stringify(valider(v.disposition).erreurs));
  for (const p of v.disposition.pages) assert.ok(sain(p.elements), 'aucun chevauchement sur ' + p.id);
  return v;
}

test('tailles retirées le 25/11 : Disques 4 × 4, horloge 4 × 2, PlayStation grand sont ramenés dans leur emprise', () => {
  const brut = base();
  brut.widgets.dq = { type: 'disques', label: 'Disques du serveur', config: { variante: 'nexus' } };
  brut.widgets.ville = { type: 'horloge', label: 'Tokyo', config: { variante: 'ville', fuseau: 'Asia/Tokyo' } };
  brut.widgets.ps = { type: 'prive-appareil', label: 'PS5', config: { appareil: 'playstation' } };
  brut.widgets.ps6 = { type: 'prive-appareil', label: 'PS5 large', config: { appareil: 'playstation' } };
  brut.pages[0].elements.push(widget('dq', 4, 0, 4, 4), widget('ville', 8, 0, 4, 2));
  brut.pages[1].elements.push(widget('ps', 0, 2, 4, 4), widget('ps6', 4, 2, 6, 4));
  // L'écriture reste stricte.
  assert.equal(valider(structuredClone(brut)).ok, false);
  const v = lire(brut);
  intacts(brut, v.disposition, ['dq', 'ville', 'ps', 'ps6']);
  assert.deepEqual(trouver(v.disposition, 'dq').element, widget('dq', 4, 0, 4, 2));
  assert.deepEqual(trouver(v.disposition, 'ville').element, widget('ville', 8, 0, 2, 2));
  assert.deepEqual(trouver(v.disposition, 'ps').element, widget('ps', 0, 2, 4, 2));
  assert.deepEqual(trouver(v.disposition, 'ps6').element, widget('ps6', 4, 2, 4, 2));
  assert.equal(v.avertissements.length, 4);
});

test('PlayStation 2 × 2 : agrandie en 4 × 2 sur place, ailleurs dans la page, ou sur une page suite reliée aux profils', () => {
  // 1. Place libre à droite : agrandie sur place.
  const surPlace = base();
  surPlace.widgets.ps = { type: 'prive-appareil', label: 'PS5', config: { appareil: 'playstation' } };
  surPlace.pages[1].elements.push(widget('ps', 0, 2, 2, 2));
  const a = lire(surPlace);
  intacts(surPlace, a.disposition, ['ps']);
  assert.deepEqual(trouver(a.disposition, 'ps').element, widget('ps', 0, 2, 4, 2));

  // 2. Un voisin colle à droite : la PlayStation va à la première place libre, le voisin ne bouge pas.
  const coince = base();
  coince.widgets.ps = { type: 'prive-appareil', label: 'PS5', config: { appareil: 'playstation' } };
  coince.pages[1].elements.push(widget('ps', 2, 0, 2, 2));
  const b = lire(coince);
  intacts(coince, b.disposition, ['ps']);
  const ps = trouver(b.disposition, 'ps');
  assert.equal(ps.page.id, 'privee');
  assert.deepEqual([ps.element.w, ps.element.h], [4, 2]);

  // 3. Page pleine : page « suite » privée juste après, ajoutée au profil qui contenait la page.
  const plein = base();
  plein.widgets.ps = { type: 'prive-appareil', label: 'PS5', config: { appareil: 'playstation' } };
  plein.widgets.mur = { type: 'prive-conteneur', label: 'Mur', config: { conteneur: 'mur' } };
  plein.pages[1].elements = [widget('mur', 0, 0, 12, 5), widget('voisin', 0, 5, 12, 2), widget('ps', 12, 5, 2, 2)];
  plein.profils = [profil('soir', ['privee', 'publique'])];
  const c = lire(plein);
  intacts(plein, c.disposition, ['ps']);
  assert.deepEqual(c.disposition.pages.map((p) => p.id), ['publique', 'privee', 'privee-suite']);
  assert.equal(c.disposition.pages[2].prive, true);
  assert.deepEqual(c.disposition.pages[2].elements, [widget('ps', 10, 4, 4, 2)].map((e) => ({ ...e, col: 0, lig: 0 })));
  assert.deepEqual(c.disposition.profils.find((p) => p.id === 'soir').pages, ['privee', 'privee-suite', 'publique']);
});

test('une taille jamais permise reste refusée, même à la lecture', () => {
  const brut = base();
  brut.widgets.ps = { type: 'prive-appareil', label: 'PS5', config: { appareil: 'playstation' } };
  brut.pages[1].elements.push(widget('ps', 0, 2, 2, 3));
  assert.equal(valider(brut, { lectureHistorique: true }).ok, false);
});

test('les icônes d’app restent uniques et les widgets clonés survivent à la migration', () => {
  const brut = base();
  brut.dock = ['kavita', 'plex'];
  brut.pages[0].elements.push(app('plex', 4, 0), widget('cadran-2', 6, 0, 2, 2), widget('cadran-3', 8, 0, 2, 2),
    { type: 'systeme', id: 'actualites', col: 10, lig: 0, w: 1, h: 1 });
  brut.pages[1].elements.push(app('kavita', 0, 2));
  brut.pages.push({ id: 'suite-apps', elements: [app('plex', 0, 0),
    { type: 'systeme', id: 'actualites', col: 2, lig: 0, w: 1, h: 1 }, widget('cadran-4', 4, 0, 2, 2)] });
  brut.widgets['cadran-2'] = { type: 'horloge', label: 'Horloge 2', config: { fuseau: 'Europe/Paris', style: 'analogique' } };
  brut.widgets['cadran-3'] = { type: 'horloge', label: 'Horloge 3', config: { fuseau: 'Europe/Paris', style: 'analogique' } };
  brut.widgets['cadran-4'] = { type: 'horloge', label: 'Horloge 4', config: { fuseau: 'Europe/Paris', style: 'analogique' } };
  brut.dossiers = { raccourcis: { label: 'Raccourcis', enfants: ['plex', 'kavita'] } };

  const v = lire(brut).disposition;
  assert.deepEqual(v.dock.slice(0, 2), ['kavita', 'plex']);
  assert.equal(v.pages.flatMap((p) => p.elements).filter((e) => e.type === 'app' && e.id === 'plex').length, 0);
  assert.equal(v.pages.flatMap((p) => p.elements).filter((e) => e.type === 'app' && e.id === 'kavita').length, 0);
  assert.equal(v.dossiers.raccourcis.enfants.length, 0);
  assert.equal(v.pages.flatMap((p) => p.elements).filter((e) => e.type === 'systeme' && e.id === 'actualites').length, 1);
  for (const id of ['cadran', 'cadran-2', 'cadran-3', 'cadran-4', 'voisin']) assert.ok(trouver(v, id), `widget conservé : ${id}`);
  assert.ok(v.pages.some((p) => p.id === 'suite-apps' && p.elements.some((e) => e.type === 'widget')),
    'la page de widgets n’est pas supprimée avec les icônes doublonnées');
});

test('les widgets peuvent occuper plus de 50 pages et les profils les référencent tous', () => {
  const brut = base();
  const nouvelles = Array.from({ length: 51 }, (_, i) => {
    const id = 'clone-' + i;
    brut.widgets[id] = { type: 'horloge', label: 'Horloge ' + i, config: { fuseau: 'Europe/Paris', style: 'analogique' } };
    return { id: 'page-clone-' + i, elements: [widget(id, 0, 0, 2, 2)] };
  });
  brut.pages.push(...nouvelles);
  brut.profils = [profil('nombreux', brut.pages.map((p) => p.id))];
  const v = lire(brut).disposition;
  assert.ok(v.pages.length > 50);
  assert.equal(v.profils.find((p) => p.id === 'nombreux').pages.length, v.pages.length);
  assert.equal(v.pages.flatMap((p) => p.elements).filter((e) => e.type === 'widget').length, 53);
});

test('les nouvelles apps système respectent leur portée privée ou publique', () => {
  const brut = base();
  brut.pages[0].elements.push(
    { type: 'systeme', id: 'horloge', col: 5, lig: 0, w: 1, h: 1 },
    { type: 'systeme', id: 'meteo', col: 6, lig: 0, w: 1, h: 1 },
  );
  for (const [i, id] of ['serveur', 'playstation', 'xbox', 'appletv'].entries()) {
    brut.pages[1].elements.push({ type: 'systeme', id, col: i, lig: 2, w: 1, h: 1 });
  }
  const v = lire(brut).disposition;
  assert.ok(v.pages[0].elements.some((e) => e.type === 'systeme' && e.id === 'horloge'));
  assert.ok(v.pages[0].elements.some((e) => e.type === 'systeme' && e.id === 'meteo'));
  for (const id of ['serveur', 'playstation', 'xbox', 'appletv']) {
    assert.ok(v.pages[1].elements.some((e) => e.type === 'systeme' && e.id === id), id);
  }
});

test('l’ancien raccourci Réseau (app fusionnée dans Freebox) est conservé à la lecture et à l’enregistrement suivant', () => {
  const brut = base();
  brut.pages[1].elements.push({ type: 'systeme', id: 'reseau', col: 0, lig: 2, w: 1, h: 1 });
  brut.apps.reseau = { label: 'Réseau', href: 'https://reseau.example.org/', icone: '/assets/icons/plex.png' };
  brut.dock = ['kavita', 'reseau'];
  const lu = valider(structuredClone(brut), { lectureHistorique: true });
  assert.equal(lu.ok, true, JSON.stringify(lu.erreurs));
  assert.ok(lu.disposition.pages[1].elements.some((e) => e.type === 'systeme' && e.id === 'reseau'), 'placement conservé');
  // Enregistrer un autre réglage ne supprime pas le raccourci : il figure déjà dans la disposition courante.
  const ecrit = valider(lu.disposition, { placementsModulesAbsents: new Set(['true:reseau']) });
  assert.equal(ecrit.ok, true, JSON.stringify(ecrit.erreurs));
  assert.ok(ecrit.disposition.pages[1].elements.some((e) => e.id === 'reseau'));
});

test('grille moyenne : la page « suite » suit sa page d’origine dans chaque profil', () => {
  const brut = base();
  brut.reglages = {};   // ancien fichier : pas encore converti
  brut.widgets.mur = { type: 'prive-conteneur', label: 'Mur', config: { conteneur: 'mur' } };
  brut.pages.push({ id: 'p1', prive: true, elements: [widget('mur', 0, 0, 12, 6), widget('voisin', 0, 8, 4, 2)] });
  brut.pages[1].elements = [];
  brut.profils = [profil('maison', ['p1']), profil('travail', ['publique'])];
  const v = valider(brut, { lectureHistorique: true });
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  assert.deepEqual(v.disposition.profils.find((p) => p.id === 'maison').pages, ['p1', 'p1-suite']);
  assert.deepEqual(v.disposition.profils.find((p) => p.id === 'travail').pages, ['publique']);
  assert.equal(trouver(v.disposition, 'voisin').page.id, 'p1-suite');
  assert.match(valider(brut).erreurs.join(' '), /voisin hors grille/);
});

test('Boutique retirée : une page qui ne contenait qu’elle disparaît des profils sans rendre la disposition invalide', () => {
  const brut = base();
  brut.pages.push({ id: 'page-boutique', prive: true, elements: [{ type: 'systeme', id: 'boutique', col: 0, lig: 0, w: 1, h: 1 }] });
  brut.profils = [profil('courses', ['page-boutique', 'publique'])];
  const v = lire(brut);
  intacts(brut, v.disposition, ['boutique']);
  assert.ok(!v.disposition.pages.some((p) => p.id === 'page-boutique'));
  assert.deepEqual(v.disposition.profils.find((p) => p.id === 'courses').pages, ['publique']);
});

test('grille moyenne : un élément plus haut que 6 lignes est gardé, ramené à 6 lignes', () => {
  const [page] = grilleMoyenne([{ id: 'p2', prive: true, elements: [widget('haut', 0, 0, 4, 8)] }]);
  assert.deepEqual(page.elements, [widget('haut', 0, 0, 4, 6)]);
  // Plus bas dans la page : il remonte à la première place libre, ou passe sur une page suite.
  const pages = grilleMoyenne([{ id: 'p', elements: [widget('a', 0, 0, 12, 2), widget('haut', 0, 2, 4, 8)] }]);
  assert.deepEqual(pages.map((p) => p.id), ['p', 'p-suite']);
  assert.deepEqual(pages[1].elements, [widget('haut', 0, 0, 4, 6)]);

  const brut = base();
  brut.reglages = {};
  brut.widgets.haut = { type: 'prive-conteneur', label: 'Haut', config: { conteneur: 'haut' } };
  brut.pages.push({ id: 'p2', prive: true, elements: [widget('haut', 0, 0, 4, 8)] });
  const v = lire(brut);
  intacts(brut, v.disposition, ['haut']);
  assert.deepEqual(trouver(v.disposition, 'haut').element, widget('haut', 0, 0, 4, 6));
});

test('élément réservé au privé sur une page publique : refusé à l’écriture, déplacé sur une page privée à la lecture', () => {
  const brut = base();
  brut.widgets.voisin = { type: 'prive-camera', label: 'Caméra', config: {} };
  brut.apps.imprimante = { label: 'HP DeskJet 2700', href: 'http://192.168.1.30/', icone: '/assets/icons/plex.png' };
  brut.apps.routeur = { label: 'Routeur', href: 'http://192.168.1.1/', icone: '/assets/icons/plex.png' };
  brut.pages[0].elements.push(app('imprimante', 5, 0), { type: 'systeme', id: 'maison', col: 6, lig: 0, w: 1, h: 1 }, widget('voisin', 0, 2, 4, 2));
  brut.pages[1].elements = [];   // la page « voisin » d'origine ne contient plus rien : le widget est seulement sur la page publique
  brut.dock = ['routeur', 'kavita'];
  brut.profils = [profil('bureau', ['publique'])];
  const strict = valider(structuredClone(brut));
  assert.equal(strict.ok, false);
  assert.ok(strict.erreurs.some((m) => m.includes('HP DeskJet 2700') && m.includes('exige une page privée')));
  const v = lire(brut);
  intacts(brut, v.disposition, ['imprimante', 'maison', 'voisin', 'routeur']);
  const deplaces = v.disposition.pages.find((p) => p.id === 'publique-prive');
  assert.equal(deplaces.prive, true);
  assert.deepEqual(deplaces.elements.map((e) => e.id).sort(), ['imprimante', 'maison', 'voisin']);
  assert.ok(sain(deplaces.elements));
  assert.equal(trouver(v.disposition, 'voisin').element.w, 4);
  assert.deepEqual(v.disposition.dock, ['kavita', 'appstore', 'reglages']);
  assert.equal(trouver(v.disposition, 'routeur').page.prive, true);
  assert.deepEqual(v.disposition.profils.find((p) => p.id === 'bureau').pages, ['publique', 'publique-prive']);
  assert.ok(v.avertissements.length >= 4);
});

test('au démarrage, une ancienne disposition se charge et ses corrections sont journalisées', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-corrections-'));
  try {
    const brut = base();
    brut.widgets.dq = { type: 'disques', label: 'Disques du serveur', config: { variante: 'nexus' } };
    brut.pages[0].elements.push(widget('dq', 4, 0, 4, 4));
    brut.apps.imprimante = { label: 'HP DeskJet 2700', href: 'http://192.168.1.30/', icone: '/assets/icons/plex.png' };
    brut.pages[0].elements.push(app('imprimante', 9, 0));
    writeFileSync(join(dossier, 'disposition.json'), JSON.stringify(brut));
    const lignes = [];
    const stockage = creerStockage({ dossierDonnees: dossier, journal: (m) => lignes.push(m),
      fichierDefaut: fileURLToPath(new URL('./exemples/catalogue.json', import.meta.url)) });
    const d = stockage.lire();
    assert.deepEqual(trouver(d, 'dq').element, widget('dq', 4, 0, 4, 2));
    assert.equal(trouver(d, 'imprimante').page.prive, true);
    assert.equal(lignes.length, 2);
    assert.ok(lignes.every((m) => m.startsWith('[disposition] Ancienne donnée corrigée au chargement')));
    // La version corrigée s'enregistre normalement.
    assert.equal(stockage.ecrire(d).ok, true);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});

test('le retrait de l’ancien lien Atelier préserve le raccourci natif en page privée', () => {
  const d = base();
  d.apps.imprimante = { label: 'Imprimante 3D', href: '/imprimante', icone: '/assets/icons/imprimante.png' };
  d.dossiers = { ancien: { label: 'Matériel', enfants: ['imprimante'] } };
  d.dock = ['imprimante', 'reglages'];
  d.widgets.voisin.config.app = 'imprimante';
  d.pages[1].elements.push({ type: 'systeme', id: 'atelier3d', col: 8, lig: 0, w: 1, h: 1 });
  const v = valider(d, { lectureHistorique: true });
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  assert.equal(v.disposition.apps.imprimante, undefined);
  assert.deepEqual(v.disposition.dossiers.ancien.enfants, []);
  assert.deepEqual(v.disposition.dock, ['appstore', 'reglages']);
  assert.equal(v.disposition.widgets.voisin.config.app, undefined);
  assert.equal(trouver(v.disposition, 'atelier3d').page.prive, true);
  assert.equal(valider(v.disposition).ok, true);
});

test('la migration retire Kobra et ACE des pages et piles, garde les voisins, HP, pages et dock', () => {
  const d = base();
  d.widgets.kobra = { type: 'prive-imprimante3d', label: 'Anycubic Kobra S1', config: {} };
  d.widgets.ace = { type: 'prive-ace', label: 'ACE 2 Pro', config: {} };
  d.widgets.horloge2 = { type: 'horloge', label: 'Horloge perso', config: {} };
  d.piles = {
    mixte: { label: 'Pile mixte', widgets: ['ace', 'horloge2'], auto: true, secondes: 10 },
    'uniquement-anycubic': { label: 'Pile ACE', widgets: ['kobra', 'ace'], auto: false, secondes: 10 },
  };
  d.pages.push(
    { id: 'page-anycubic', prive: true, elements: [widget('kobra', 0, 0, 4, 2)] },
    { id: 'page-pile', prive: true, elements: [{ type: 'pile', id: 'mixte', col: 0, lig: 0, w: 2, h: 2 }, { type: 'pile', id: 'uniquement-anycubic', col: 2, lig: 0, w: 2, h: 2 }] },
  );
  d.apps.hp = { label: 'HP DeskJet', href: 'https://hp.example/', icone: '/assets/icons/plex.png' };
  d.dock = ['hp', 'kavita'];
  d.reglages.aujourdhui = ['kobra', 'ace', 'horloge2'];
  d.profils = [profil('maison', ['publique', 'privee', 'page-anycubic', 'page-pile'])];

  const v = lire(d);
  assert.deepEqual(Object.keys(v.disposition.widgets).sort(), ['cadran', 'horloge2', 'voisin']);
  assert.deepEqual(Object.keys(v.disposition.piles), []);
  assert.ok(!v.disposition.pages.some((p) => p.id === 'page-anycubic'));
  assert.equal(trouver(v.disposition, 'horloge2').page.id, 'page-pile');
  assert.deepEqual(trouver(v.disposition, 'horloge2').element, widget('horloge2', 0, 0, 2, 2));
  assert.deepEqual(v.disposition.dock, ['hp', 'kavita', 'appstore', 'reglages']);
  assert.equal(v.disposition.apps.hp.label, 'HP DeskJet');
  assert.deepEqual(v.disposition.reglages.aujourdhui, ['horloge2']);
  assert.deepEqual(v.disposition.profils.find((p) => p.id === 'maison').pages, ['publique', 'privee', 'page-pile']);
  assert.equal(valider(structuredClone(v.disposition), { lectureHistorique: true }).ok, true, 'migration idempotente');
});

for (const [type, config, avant, apres] of [
  ['media-classement', {}, [4, 6], [4, 4]],
  ['sorties', {}, [2, 2], [4, 2]],
  ['actualites', {}, [2, 2], [4, 2]],
  ['prive-actualites', {}, [2, 2], [4, 2]],
  ['actualites', {}, [4, 6], [4, 4]],
  ['prive-actualites', {}, [4, 6], [4, 4]],
  ['prive-conteneur', { conteneur: 'exemple' }, [4, 2], [2, 2]],
  ['prive-consommation', {}, [4, 2], [2, 2]],
  ['prive-consommation', {}, [4, 4], [2, 2]],
  ['prive-consommation', {}, [4, 6], [2, 2]],
]) {
  test(`#942 : ${type} en ${avant.join(' × ')} passe en ${apres.join(' × ')} sans perte`, () => {
    const brut = base();
    const page = type.startsWith('prive-') ? brut.pages[1] : brut.pages[0];
    brut.widgets.essai = { type, label: 'Essai', config };
    page.elements.push(widget('essai', 14 - avant[0], 0, ...avant));
    assert.equal(valider(brut).ok, false);
    const resultat = valider(brut, { lectureHistorique: true });
    assert.ok(resultat.ok, JSON.stringify(resultat.erreurs));
    const { element } = trouver(resultat.disposition, 'essai');
    assert.deepEqual([element.w, element.h], apres);
    assert.equal(resultat.disposition.widgets.essai.label, 'Essai');
    intacts(brut, resultat.disposition, ['essai']);
    assert.ok(resultat.disposition.pages.every(p => sain(p.elements)));
    assert.ok(valider(resultat.disposition).ok);
  });
}

test('#948 : les styles d’horloge se migrent sans changer le placement ni le fuseau', () => {
  const d = base();
  const variantes = [
    ['analogique', 'analogique', 'Europe/Paris'],
    ['analogique-sombre', 'analogique', 'Asia/Tokyo'],
    ['numerique', 'numerique', 'UTC'],
    ['ville', 'ville', 'America/New_York'],
  ];
  variantes.forEach(([variante, , fuseau], i) => {
    const id = 'heure-' + i;
    d.widgets[id] = { type: 'horloge', label: id, config: { variante, fuseau } };
    d.pages[0].elements.push(widget(id, 4 + 2 * i, 0, 2, 2));
  });
  const lu = lire(d).disposition;
  intacts(d, lu);
  variantes.forEach(([, style, fuseau], i) => {
    assert.deepEqual(lu.widgets['heure-' + i].config, { style, fuseau });
  });
  assert.deepEqual(valider(lu).disposition.widgets, lu.widgets);
});
