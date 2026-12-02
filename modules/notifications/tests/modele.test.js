// Modèle de l’app Notifications : filtres, regroupement par jour et en piles, compteurs (sans navigateur).
import assert from 'node:assert/strict';
import test from 'node:test';
import { compter, enLots, estNonLue, filtrer, grouper, libelleJour, suiteReponse } from '../portail/notifications-modele.js';

const maintenant = Date.parse('2026-12-01T14:30:00+01:00');
const heure = (h, jour = '2026-12-01') => Date.parse(`${jour}T${h}:00+01:00`);
let id = 0;
const n = (extra) => ({ id: ++id, type: 'raid', source: 'serveur', nomSource: 'Serveur', titre: 'RAID dégradé', texte: 'Une grappe est dégradée.',
  gravite: 'critique', date: heure('10:00'), lu: false, masquee: false, securite: false, discord: 'nexus', ...extra });

const entrees = [
  n({ date: heure('14:22'), type: 'refus', source: 'securite', nomSource: 'Sécurité', titre: 'Connexion refusée', gravite: 'avertissement', securite: true }),
  n({ date: heure('13:47'), type: 'conteneurs', source: 'conteneurs', nomSource: 'Conteneurs', titre: 'Conteneur rétabli', gravite: 'info', lu: true }),
  n({ date: heure('13:41'), type: 'conteneurs', source: 'conteneurs', nomSource: 'Conteneurs', titre: 'Conteneur arrêté' }),
  n({ date: heure('11:05'), type: 'misesajour', source: 'conteneurs', nomSource: 'Conteneurs', titre: 'Mises à jour', gravite: 'info' }),
  n({ date: heure('09:00'), type: 'vpn', source: 'reseau', nomSource: 'Réseau', titre: 'VPN coupé', masquee: true }),
  n({ date: heure('21:00', '2026-11-30'), type: 'bilan21', source: 'bilans', nomSource: 'Bilans', titre: 'Bilan du soir', gravite: 'info', lu: true }),
  n({ date: heure('03:12', '2026-11-29'), titre: 'Processeur à 81 °C', type: 'temperature' }),
];

test('les jours se nomment comme sur iPad, à l’heure de Paris', () => {
  assert.equal(libelleJour(heure('00:05'), maintenant), 'Aujourd’hui');
  assert.equal(libelleJour(heure('23:59', '2026-11-30'), maintenant), 'Hier');
  assert.equal(libelleJour(heure('03:12', '2026-11-29'), maintenant), 'Dimanche 29 novembre');
});

test('une entrée masquée n’est jamais comptée comme non lue', () => {
  assert.equal(estNonLue(entrees[4]), false);
  assert.equal(estNonLue(entrees[2]), true);
  assert.equal(estNonLue(entrees[1]), false);
});

test('les filtres d’affichage, de gravité, de source et la recherche se combinent', () => {
  const ids = (liste) => liste.map((e) => e.id);
  assert.equal(filtrer(entrees, {}).length, entrees.length);
  assert.deepEqual(ids(filtrer(entrees, { affichage: 'non-lues' })), ids([entrees[0], entrees[2], entrees[3], entrees[6]]));
  assert.deepEqual(ids(filtrer(entrees, { affichage: 'securite' })), [entrees[0].id]);
  assert.deepEqual(ids(filtrer(entrees, { affichage: 'pause', pauses: [{ source: 'conteneurs', jusqua: maintenant + 1 }] }, maintenant)),
    ids(entrees.slice(1, 4)));
  assert.deepEqual(ids(filtrer(entrees, { affichage: 'pause', pauses: [{ source: 'conteneurs', jusqua: maintenant }] }, maintenant)), []);
  assert.deepEqual(ids(filtrer(entrees, { gravite: 'critiques' })), ids([entrees[2], entrees[4], entrees[6]]));
  assert.deepEqual(ids(filtrer(entrees, { gravite: 'importantes', source: 'conteneurs' })), [entrees[2].id]);
  // Recherche sans tenir compte des accents ni de la casse, sur le titre, le texte et la source.
  assert.deepEqual(ids(filtrer(entrees, { recherche: 'PROCESSEUR' })), [entrees[6].id]);
  assert.deepEqual(ids(filtrer(entrees, { recherche: 'securite' })), [entrees[0].id]);
});

test('les notifications répétées d’une même source et d’un même type forment une pile par jour', () => {
  const jours = grouper(entrees, maintenant);
  assert.deepEqual(jours.map((j) => [j.titre, j.nombre]), [['Aujourd’hui', 5], ['Hier', 1], ['Dimanche 29 novembre', 1]]);
  const [aujourdhui] = jours;
  assert.deepEqual(aujourdhui.piles.map((p) => [p.source, p.type, p.entrees.length, p.nonLues]),
    [['securite', 'refus', 1, 1], ['conteneurs', 'conteneurs', 2, 1], ['conteneurs', 'misesajour', 1, 1], ['reseau', 'vpn', 1, 0]]);
  // La pile garde ses entrées de la plus récente à la plus ancienne ; sa clé est stable.
  const pile = aujourdhui.piles[1];
  assert.equal(pile.entrees[0].titre, 'Conteneur rétabli');
  assert.equal(pile.cle, grouper(entrees, maintenant)[0].piles[1].cle);
});

test('les compteurs de la barre latérale suivent les règles de lecture', () => {
  const c = compter(entrees, [{ source: 'conteneurs', jusqua: maintenant + 60_000 }], maintenant);
  assert.deepEqual([c.toutes, c.nonLues, c.securite, c.pause], [7, 4, 1, 3]);
  assert.deepEqual(c.sources.map((s) => [s.id, s.nom, s.total, s.nonLues]),
    [['securite', 'Sécurité', 1, 1], ['bilans', 'Bilans', 1, 0], ['conteneurs', 'Conteneurs', 3, 2], ['reseau', 'Réseau', 1, 0], ['serveur', 'Serveur', 1, 1]]);
});

test('les identifiants partent par lots de 500 au plus, sans en perdre', () => {
  const ids = Array.from({ length: 1201 }, (_, i) => i + 1);
  const lots = enLots(ids);
  assert.deepEqual(lots.map((l) => l.length), [500, 500, 201]);
  assert.deepEqual(lots.flat(), ids);
  assert.deepEqual(enLots([]), []);
});

test('une session expirée ou verrouillée ferme l’app sans afficher d’erreur', () => {
  // 401 : session expirée ou révoquée (le portail le signale) ; 423 : portail verrouillé (fermeture silencieuse).
  assert.equal(suiteReponse(401), 'session-expiree');
  assert.equal(suiteReponse(423), 'verrouille');
  for (const statut of [200, 400, 403, 404, 503, 0]) assert.equal(suiteReponse(statut), null, String(statut));
});
