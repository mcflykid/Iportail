import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cadenceService, minimumSource } from '../web/public/cadences-sources.js';
import { construireAvecSourcesReelles, creerOrdonnanceur, lireSource, normaliserRythme } from '../web/public/rafraichissement.js';
import { cacheSource } from '../server/sources/commun.js';
import { avecReleves, entetesReleve } from '../server/releve.js';
import { jsonGet, lireEnteteReleve, RELEVE } from '../web/public/dom.js';

test('le rythme accepte uniquement les quatre choix prévus', () => {
  assert.deepEqual([undefined, null, '', '10', '30', 60, 2, NaN].map(normaliserRythme), [5, 5, 5, 10, 30, 60, 5, 5]);
});

test('Tautulli et qBittorrent ont la même cadence rapide côté serveur et dans les widgets', () => {
  for (const nom of ['tautulli', 'qbittorrent']) {
    assert.equal(cadenceService(nom), 5_000);
    assert.equal(minimumSource('/admin/api/prive/service/' + nom), 5_000);
    assert.equal(minimumSource('/admin/api/prive/service-riche/' + nom), 5_000);
  }
  assert.equal(cadenceService('playstation'), 120_000);
  assert.equal(minimumSource('/api/meteo'), 600_000);
});

test('les widgets visibles partagent une lecture et reprennent au retour', async () => {
  let temps = 0, passages = 0, terminer;
  const recu = [];
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 5_000 });
  const lire = () => { passages++; return new Promise((ok) => { terminer = ok; }); };
  const a = o.abonner('docker', lire, async (p) => recu.push(['a', await p]));
  const b = o.abonner('docker', lire, async (p) => recu.push(['b', await p]));
  await o.verifier();
  assert.equal(passages, 0);
  a.visible(true); b.visible(true);
  const premier = o.verifier();
  temps = 6_000;
  await o.verifier();
  assert.equal(passages, 1);
  terminer(42); await premier;
  assert.deepEqual(recu, [['a', 42], ['b', 42]]);
  a.visible(false); b.visible(false);
  temps = 15_000; await o.verifier();
  assert.equal(passages, 1);
  b.visible(true); o.ongletVisible(false); await o.verifier();
  assert.equal(passages, 1);
  o.ongletVisible(true);
  const retour = o.verifier();
  await Promise.resolve();
  assert.equal(passages, 2);
  terminer(43); await retour;
  assert.deepEqual(recu.at(-1), ['b', 43]);
  a.arreter(); b.arreter();
});

test('le minimum, la préférence et les échecs retardent chaque nouvelle lecture', async () => {
  let temps = 0, appels = 0;
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 30_000 });
  o.abonner('source', () => { appels++; if (appels <= 2) throw Error(); return 1; }, (p) => p.catch(() => {})).visible(true);
  for (const [t, attendu] of [[0, 1], [59_999, 1], [60_000, 2], [179_999, 2], [180_000, 3], [209_999, 3]]) {
    temps = t; await o.verifier(); assert.equal(appels, attendu);
  }
  o.regler(60);
  temps = 210_000; await o.verifier(); assert.equal(appels, 3);
  temps = 240_000; await o.verifier(); assert.equal(appels, 4);
});

test('le cache serveur partage aussi les échecs et respecte son minimum', async () => {
  let temps = 0, appels = 0, journaux = 0;
  const lire = cacheSource(() => { appels++; throw Error('secret'); }, () => { journaux++; }, {
    duree: 60_000, horloge: () => temps,
  });
  const clients = () => Promise.allSettled(Array.from({ length: 30 }, () => lire()));
  assert.ok((await clients()).every((r) => r.reason.statut === 503 && !r.reason.message.includes('secret')));
  temps = 59_999; await clients();
  assert.equal(appels, 1);
  temps = 60_000; await clients();
  assert.equal(appels, 2);
  assert.equal(journaux, 1);
});

test('un délai demandé par la source survit à la reprise de l’onglet', async () => {
  let temps = 0, appels = 0;
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 5_000 });
  o.abonner('source', () => {
    appels++;
    if (appels === 1) throw Object.assign(new Error(), { reessaiMs: 120_000 });
    return { ok: true };
  }, (p) => p.catch(() => {})).visible(true);
  await o.verifier();
  o.ongletVisible(false);
  temps = 119_999;
  o.ongletVisible(true);
  await o.verifier();
  assert.equal(appels, 1);
  temps++;
  await o.verifier();
  assert.equal(appels, 2);
});

test('la préparation garde son Retry-After à la reprise sans retarder les autres sources', async () => {
  let temps = 0, appels = 0, appelsAutres = 0, terminer;
  const o = creerOrdonnanceur({
    maintenant: () => temps, reveiller() {}, minimum: (cle) => cle === 'en-preparation' ? 5_000 : 10_000,
  });
  o.regler(30);
  const lire = () => {
    if (++appels === 1) throw Object.assign(new Error('préparation fictive'), { preparation: true, reessaiMs: 15_000 });
    if (temps < 15_000) return 'relance prématurée';
    return new Promise((ok) => { terminer = ok; });
  };
  const a = o.abonner('en-preparation', lire, (p) => p.catch(() => {}));
  const b = o.abonner('en-preparation', lire, (p) => p.catch(() => {}));
  o.abonner('autre', () => ++appelsAutres, (p) => p).visible(true);
  a.visible(true);
  await o.verifier();
  a.visible(false);
  temps = 5_000;
  b.visible(true);
  await o.verifier();
  assert.equal(appels, 1, 'le passage à une autre page ne relance pas avant échéance');

  o.ongletVisible(false);
  temps = 10_000;
  o.ongletVisible(true);
  await o.verifier();
  assert.equal(appels, 1, 'la reprise de l’onglet ne relance pas avant échéance');
  assert.equal(appelsAutres, 2, 'les autres sources peuvent reprendre');
  await assert.rejects(o.lire('en-preparation', lire), { preparation: true });

  temps = 14_999;
  await o.verifier();
  assert.equal(appels, 1);
  temps++;
  a.visible(true);
  const reprise = o.verifier();
  const ponctuelle = o.lire('en-preparation', lire);
  await Promise.resolve();
  assert.equal(appels, 2, 'les deux widgets et la lecture ponctuelle partagent la reprise');
  terminer('relevé fictif');
  await reprise;
  assert.equal(await ponctuelle, 'relevé fictif');
});

test('la réduction des données et la fréquence d’une pastille ralentissent le minuteur', async () => {
  let temps = 0, appels = 0;
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 15_000 });
  const lire = () => ++appels;
  o.regler(5, true);
  o.abonner('source', lire, () => {}, 60_000).visible(true);
  await o.verifier();
  temps = 30_000; await o.verifier();
  assert.equal(appels, 1);
  o.abonner('source', lire, () => {}).visible(true);
  await o.verifier();
  assert.equal(appels, 2);
  temps = 59_999; await o.verifier();
  assert.equal(appels, 2);
  temps = 60_000; await o.verifier();
  assert.equal(appels, 3);
});


test('un widget périmé affiche le nouveau relevé cinq secondes après avoir déclenché la collecte', async () => {
  let temps = 0, appels = 0, terminer;
  const donnees = cacheSource(() => {
    if (++appels === 1) return { valeur: 'ancien' };
    return new Promise((ok) => { terminer = ok; });
  }, null, { duree: 30_000, horloge: () => temps });
  await donnees();
  temps = 120_000;

  const lire = () => avecReleves(async () => {
    const resultat = { ...await donnees() };
    const entetes = new Headers(entetesReleve());
    Object.defineProperty(resultat, RELEVE, { value: lireEnteteReleve(entetes, temps), configurable: true });
    return resultat;
  });
  const recu = [];
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller() {}, minimum: () => 30_000 });
  o.abonner('tautulli', lire, async (p) => { const r = await p; recu.push([r.valeur, r[RELEVE].etat]); }).visible(true);
  await o.verifier();
  assert.deepEqual(recu, [['ancien', 'inconnu']]);
  assert.equal(appels, 2);

  terminer({ valeur: 'nouveau' });
  await donnees.attendre();
  temps += 4_999;
  await o.verifier();
  assert.equal(recu.length, 1);
  temps++;
  await o.verifier();
  assert.deepEqual(recu.at(-1), ['nouveau', 'frais']);
  assert.equal(appels, 2, 'le navigateur relit le cache sans déclencher de collecte');
  temps += 5_000;
  await o.verifier();
  assert.equal(recu.length, 2, 'une donnée fraîche reprend sa cadence normale');
});

test('l’aperçu de la galerie nomme la cause d’une source absente (#685)', async () => {
  // Ordonnanceur partagé du navigateur : un document visible suffit hors navigateur.
  globalThis.document ??= { hidden: false };
  const echec = (statut, extra = {}) => () => Promise.reject(Object.assign(new Error('HTTP ' + statut), { statut, ...extra }));
  const cas = [
    ['/fictif/non-configuree', () => Promise.resolve({ demo: true, elements: [] }), 'non_configuree'],
    // Les articles d'exemple d'Actualités illustrent le widget : l'aperçu de la galerie les montre (#876).
    ['/api/actualites', () => Promise.resolve({ demo: true, elements: [{ titre: 'Exemple' }] }), 'disponible'],
    ['/fictif/session-absente', echec(401), 'privee'],
    ['/fictif/session-refusee', echec(403), 'privee'],
    ['/fictif/panne', echec(503), 'panne'],
    ['/fictif/reseau', () => Promise.reject(new TypeError('Réseau fictif coupé')), 'panne'],
    ['/fictif/sans-reponse', () => Promise.resolve(null), 'panne'],
    // Une source vide reste disponible : c’est le widget qui affiche « aucun élément ».
    ['/fictif/vide', () => Promise.resolve({ demo: false, elements: [] }), 'disponible'],
    // Une source en préparation n’est ni absente ni disponible.
    ['/fictif/preparation', echec(503, { preparation: true }), null],
  ];
  for (const [chemin, charger, attendu] of cas) {
    const etats = [];
    await construireAvecSourcesReelles(() => lireSource(chemin, charger), (c, e) => etats.push([c, e])).catch(() => {});
    assert.deepEqual(etats, attendu ? [[chemin, attendu]] : [], chemin);
  }
});

test('une réponse HTTP en échec garde son statut pour nommer la cause', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 403 }));
  await assert.rejects(jsonGet('/api/fictif'), (erreur) => erreur.statut === 403 && erreur.message === 'HTTP 403');
});

test('un nouvel abonné reçoit le dernier relevé pendant la collecte suivante, puis le nouveau (#685)', async () => {
  let temps = 0, terminer;
  const recu = [];
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 5_000 });
  let valeur = 'relevé 1';
  const lire = () => new Promise((ok) => { terminer = () => ok(valeur); });
  const a = o.abonner('sante', lire, async (p) => recu.push(['a', await p]));
  a.visible(true);
  const premier = o.verifier();
  await new Promise((ok) => setImmediate(ok));
  terminer(); await premier;
  a.arreter();
  // Plus tard, l’aperçu revient : la source est due, sa lecture est lente.
  temps = 10_000;
  valeur = 'relevé 2';
  const b = o.abonner('sante', lire, async (p) => recu.push(['b', await p]));
  b.visible(true);
  const second = o.verifier();
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(recu, [['a', 'relevé 1'], ['b', 'relevé 1']], 'le dernier relevé arrive sans attendre la source');
  terminer(); await second;
  assert.deepEqual(recu, [['a', 'relevé 1'], ['b', 'relevé 1'], ['b', 'relevé 2']]);
  b.arreter();
});

test('sans relevé réussi, un nouvel abonné attend la lecture au lieu de recevoir l’échec précédent', async () => {
  let temps = 0, reponse = () => Promise.reject(new Error('HTTP 503'));
  const recu = [];
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 5_000 });
  const a = o.abonner('panne', () => reponse(), async (p) => recu.push(['a', await p.catch((e) => e.message)]));
  a.visible(true);
  await o.verifier();
  a.arreter();
  temps = 60_000;
  reponse = () => Promise.resolve('reprise');
  const b = o.abonner('panne', () => reponse(), async (p) => recu.push(['b', await p.catch((e) => e.message)]));
  b.visible(true);
  await o.verifier();
  assert.deepEqual(recu, [['a', 'HTTP 503'], ['b', 'reprise']]);
  b.arreter();
});

test('à la perte de session, les relevés privés sont oubliés et une lecture en route n’est plus livrée', async () => {
  let temps = 0, terminer;
  const recu = [];
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 5_000 });
  const prive = '/admin/api/prive/widget/disques/nexus', publique = '/api/widget/disques/nexus';
  assert.equal((await o.lire(prive, () => ({ modele: 'MODELE-FICTIF' }))).modele, 'MODELE-FICTIF');
  assert.equal((await o.lire(publique, () => ({ etat: 'ok' }))).etat, 'ok');
  const abonne = o.abonner('/admin/api/prive/serveur/nexus', () => new Promise((ok) => { terminer = ok; }),
    async (p) => recu.push(await p));
  abonne.visible(true);
  const enRoute = o.verifier();
  await new Promise(setImmediate);
  o.viderPrive();
  terminer({ modele: 'MODELE-FICTIF' });
  await enRoute;
  assert.deepEqual(recu, [], 'la réponse arrivée après la purge n’est livrée à personne');
  // Une nouvelle lecture privée repart du serveur, jamais du dernier relevé de la session précédente.
  assert.equal((await o.lire(prive, () => ({ refus: 401 }))).refus, 401);
  assert.equal((await o.lire(publique, () => ({ etat: 'autre' }))).etat, 'ok', 'le relevé public reste en cache');
});
