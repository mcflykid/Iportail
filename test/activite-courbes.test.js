import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { setCsrf } from '../web/public/connexion.js';
import { viderMemoirePrivee } from '../web/public/memoire-widgets.js';
import { creerHistorique, etatAppareil, tuileCourbe } from '../web/public/vues-machine.js';

class Noeud extends EventTarget {
  enfants = [];
  attributs = {};
  dataset = {};
  classList = { contains: () => false, toggle: () => {} };

  constructor(balise) { super(); this.balise = balise; }
  get children() { return this.enfants; }
  get isConnected() { return this === document.body || Boolean(this.parent?.isConnected); }
  setAttribute(nom, valeur) {
    this.attributs[nom] = valeur;
    if (nom.startsWith('data-')) this.dataset[nom.slice(5)] = valeur;
  }
  append(...enfants) {
    this.enfants.push(...enfants);
    for (const enfant of enfants) if (enfant instanceof Noeud) enfant.parent = this;
  }
  prepend(...enfants) {
    this.enfants.unshift(...enfants);
    for (const enfant of enfants) enfant.parent = this;
  }
  replaceChildren(...enfants) { this.enfants = []; this.append(...enfants); }
  remove() { this.parent.enfants = this.parent.enfants.filter((n) => n !== this); this.parent = null; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  focus() { document.activeElement = this; }
  lister() { return [this, ...this.enfants.filter((n) => n instanceof Noeud).flatMap((n) => n.lister())]; }
  contains(noeud) { return this.lister().includes(noeud); }
  querySelector() { return null; }
}

function installerDocument(t) {
  globalThis.document = Object.assign(new EventTarget(), {
    body: new Noeud('body'), head: new Noeud('head'), activeElement: null, hidden: true,
    createElement: (balise) => new Noeud(balise), createElementNS: (_espace, balise) => new Noeud(balise),
    querySelector: () => null,
  });
  t.after(() => {
    for (const dialogue of document.body.enfants.filter((n) => n.open)) dialogue.close();
    delete globalThis.document;
  });
}

// Les fenêtres et leur barre sont doublées. Les vues des apps, le rendu SVG et les lectures JSON sont réels.
const web = new URL('../web/public/', import.meta.url);
const socle = 'data:text/javascript,' + encodeURIComponent(`
  ${['connexion', 'dom', 'durees', 'extensions-modules', 'seuils', 'vues-machine', 'periodes-activite'].map((f) => `export * from '${new URL(f + '.js', web)}';`).join('\n')}
  import { el } from '${new URL('dom.js', web)}';
  export { etat as etatSession } from '${new URL('connexion.js', web)}';
  export function equiperFenetre() {}
  export function fermerFenetreReduite() {}
  export function restaurerFenetre() { return false; }
  export function equiperBarreApp(n, { titre, debut = [], fin = [] }) { n.append(...debut, titre, ...fin); return n; }
  export const actionBarre = (nom) => el('button', { 'aria-label': nom });
  export async function chargerFeuilleModule() {}
  export function iconeBarre() {}
  export function surveillerSource() {}
`);
const crochet = registerHooks({ resolve(specifier, contexte, suivant) {
  if (specifier === '/app/socle.js') return suivant(socle, contexte);
  if (specifier.startsWith('/app/')) return suivant(new URL(specifier.slice(5), web).href, contexte);
  return suivant(specifier, contexte);
} });
const { ouvrirSynology } = await import('../modules/synology/portail/synology.js');
const { ouvrirApp } = await import('../modules/serveur/portail/serveur.js');
const { ouvrirFreebox } = await import('../modules/freebox/portail/freebox.js');
const { creerPeriodesActivite } = await import('../web/public/periodes-activite.js');
crochet.deregister();

const traits = (noeud) => noeud.lister().filter((n) => n.balise === 'path' && n.attributs.class === 'viz-trait');
const versActivite = (dialogue) => {
  const onglet = dialogue.lister().find((n) => n.dataset.rubrique === 'activite' && n.attributs.role === 'tab');
  assert.ok(onglet, 'onglet Activité disponible');
  onglet.dispatchEvent(new Event('click'));
};
const mesures = (base, dateReleve) => ({
  dateReleve,
  mesures: [{ libelle: 'Processeur', valeur: base }, { libelle: 'RAM', valeur: base + 10 }],
  sections: [{ titre: 'Réseau', mesures: [{ libelle: 'Réception', valeur: base * 1000 }, { libelle: 'Émission', valeur: base * 2000 }] }],
});

const machines = [
  ['Synology', ouvrirSynology, '/admin/api/prive/serveur/synology', 'Actualiser Synology'],
  ['Serveur', ouvrirApp, '/admin/api/prive/serveur/nexus?inhabituel=1', 'Actualiser le serveur'],
];
const options = { autorise: () => true };
const cliquer = (dialogue, libelle) => {
  dialogue.lister().find((n) => n.attributs['aria-label'] === libelle).dispatchEvent(new Event('click'));
};
function installerSource(t, route, initiale, supervision = () => ({ points: [] })) {
  installerDocument(t);
  setCsrf('session-fictive');
  t.after(() => setCsrf(null));
  let reponse = initiale;
  t.mock.method(globalThis, 'fetch', async (chemin) => {
    if (chemin === route) return reponse instanceof Promise ? reponse : Response.json(reponse);
    if (chemin === '/admin/api/prive/smart') return Response.json({});
    if (chemin.startsWith('/admin/api/prive/supervision/')) return Response.json(await supervision(chemin));
    assert.fail('Lecture inattendue : ' + chemin);
  });
  return (suivante) => { reponse = suivante; };
}

for (const [nom, ouvrir, route, actualiser] of machines) {
  test(`${nom} redessine ses quatre courbes avant la première réponse, puis les complète`, async (t) => {
    installerDocument(t);
    setCsrf('session-fictive');
    t.after(() => setCsrf(null));
    let horloge = Date.UTC(2026, 0, 1, 10);
    t.mock.method(Date, 'now', () => horloge);
    let prochaine = Response.json(mesures(4, horloge));
    t.mock.method(globalThis, 'fetch', async (chemin) => {
      if (chemin === route) return prochaine;
      if (chemin === '/admin/api/prive/smart' || chemin.startsWith('/admin/api/prive/supervision/')) return Response.json({ points: [] });
      assert.fail('Lecture inattendue : ' + chemin);
    });

    const premier = await ouvrir(options);
    t.after(() => { if (premier.open) premier.close(); });
    await setImmediate();
    versActivite(premier);
    assert.equal(traits(premier).length, 0);

    horloge += 60_000;
    prochaine = Response.json(mesures(8, horloge));
    premier.lister().find((n) => n.attributs['aria-label'] === actualiser).dispatchEvent(new Event('click'));
    await setImmediate();
    const traces = traits(premier).map((n) => n.attributs.d);
    assert.equal(traces.length, 4);
    premier.close();

    horloge += 60_000;
    const { promise, resolve } = Promise.withResolvers();
    prochaine = promise;
    const second = await ouvrir(options);
    t.after(() => { if (second.open) second.close(); });
    assert.deepEqual(traits(second).map((n) => n.attributs.d), traces, 'les traits sont déjà présents pendant la lecture');

    resolve(Response.json(mesures(12, horloge)));
    await setImmediate();
    versActivite(second);
    const tracesActualisees = traits(second).map((n) => n.attributs.d);
    assert.equal(tracesActualisees.length, 4);
    for (const d of tracesActualisees) assert.equal(d.split(' L').length, 3);
  });
}

test('l’état commun privilégie l’absence de réponse, puis les problèmes observés et l’activité', () => {
  const cause = { ton: 'erreur', texte: 'Stockage à vérifier' };
  const causes = [cause];
  assert.equal(etatAppareil({ repond: false, causes }).titre, 'Inconnu');
  assert.equal(etatAppareil({ repond: false, horsLigne: true, causes }).titre, 'Hors ligne');
  assert.deepEqual(etatAppareil({ repond: true, causes, veille: 'Repos' }), { ton: 'erreur', titre: 'Erreur', causes });
  assert.equal(etatAppareil({ repond: true, veille: 'Repos' }).texte, 'Repos');
  assert.equal(etatAppareil({ repond: true, veille: 'Repos' }).titre, 'En veille');
  assert.equal(etatAppareil({ repond: true, occupation: 'Mise à jour' }).titre, 'Occupé');
  assert.equal(etatAppareil({ repond: true }).titre, 'Prêt');
});

for (const [nom, ouvrir, route, actualiser] of machines) {
  test(`${nom} sélectionne 1 h, 24 h et 7 j sans perdre les relevés ni le focus`, async (t) => {
    const heure = 3_600_000, maintenant = Date.UTC(2026, 0, 8, 10);
    t.mock.method(Date, 'now', () => maintenant);
    const semaine = Promise.withResolvers();
    let lecturesSemaine = 0;
    installerSource(t, route, mesures(20, maintenant), (chemin) => {
      const valeurs = [8, 12, 1000, 2000, 30];
      if (chemin.endsWith('=7j')) {
        lecturesSemaine++;
        return semaine.promise.then(() => ({ points: [
          { date: maintenant - 120 * heure, valeurs }, { date: maintenant - 119 * heure, valeurs },
          { date: maintenant - heure, valeurs },
        ] }));
      }
      assert.ok(chemin.endsWith('=24h'));
      return { points: [
        { date: maintenant - 2 * heure, valeurs }, { date: maintenant - 2 * heure + 300_000, valeurs },
        { date: maintenant - 300_000, valeurs },
      ] };
    });
    const dialogue = await ouvrir(options);
    await setImmediate();
    versActivite(dialogue);
    const groupe = dialogue.lister().find((n) => n.attributs['aria-label'] === 'Période');
    assert.ok(groupe);
    assert.deepEqual(groupe.children.map((n) => n.enfants[0]), ['1 h', '24 h', '7 j']);
    const [court, jour, long] = groupe.children;
    const points = () => dialogue.lister().find((n) => n.className === 'vm-nom' && n.textContent === 'Processeur').parent;
    const traces = () => traits(points()).map((n) => n.attributs.d);
    assert.equal(court.attributs['aria-checked'], 'true');
    jour.dispatchEvent(new Event('click'));
    assert.equal(jour.attributs['aria-checked'], 'true');
    const tracesJour = traces();
    court.focus();
    court.dispatchEvent(new Event('click'));
    assert.equal(court.attributs['aria-checked'], 'true');
    assert.equal(traces().length, 1);
    assert.notDeepEqual(traces(), tracesJour);
    long.dispatchEvent(new Event('click'));
    jour.dispatchEvent(new Event('click'));
    semaine.resolve();
    await setImmediate();
    assert.deepEqual(traces(), tracesJour, 'la réponse tardive respecte le choix le plus récent');
    long.focus();
    long.dispatchEvent(new Event('click'));
    assert.equal(long.attributs['aria-checked'], 'true');
    assert.notDeepEqual(traces(), tracesJour);
    cliquer(dialogue, actualiser);
    await setImmediate();
    assert.equal(document.activeElement, long);
    assert.equal(lecturesSemaine, nom === 'Synology' ? 1 : 3);
  });

  test(`${nom} affiche un seul état avec sa raison et reste discret quand il répond normalement`, async (t) => {
    const date = Date.UTC(2026, 0, 1, 10);
    t.mock.method(Date, 'now', () => date);
    const sain = mesures(20, date);
    const servir = installerSource(t, route, sain);
    const dialogue = await ouvrir(options);
    await setImmediate();
    const etats = () => dialogue.lister().filter((n) => n.attributs['aria-label'] === 'État général');
    assert.equal(etats().length, 0);
    servir({ ...sain, mesures: [...sain.mesures, { libelle: 'RAID', valeur: 'Dégradé', etat: 'erreur' }] });
    cliquer(dialogue, actualiser);
    await setImmediate();
    assert.equal(etats().length, 1);
    assert.equal(etats()[0].lister().find((n) => n.balise === 'h2').textContent, 'Erreur');
    assert.ok(etats()[0].lister().some((n) => /protection des données|RAID/i.test(n.textContent ?? '')));
    servir(Promise.resolve(new Response(null, { status: 503 })));
    cliquer(dialogue, actualiser);
    await setImmediate();
    assert.equal(etats().length, 1);
    assert.equal(etats()[0].lister().find((n) => n.balise === 'h2').textContent, 'Hors ligne');
    servir(sain);
    cliquer(dialogue, actualiser);
    await setImmediate();
    assert.equal(etats().length, 0);
  });
}

test('Serveur et Synology tracent chaque relevé mis en cache une seule fois', async (t) => {
  for (const [nom, ouvrir, route, actualiser] of machines) {
    await t.test(nom, async (cas) => {
      const dateReleve = Date.UTC(2026, 0, 1, 10);
      let horloge = dateReleve + 80;
      cas.mock.method(Date, 'now', () => horloge);
      const servir = installerSource(cas, route, mesures(20, dateReleve));
      const premier = await ouvrir(options);
      await setImmediate();
      premier.close();

      horloge += 2_137;
      const second = await ouvrir(options);
      await setImmediate();
      versActivite(second);
      assert.equal(traits(second).length, 0, 'un même relevé ne dessine aucun trait');
      assert.deepEqual(creerHistorique(nom.toLowerCase()).lire('cpu'), [{ date: dateReleve, valeur: 20 }]);

      horloge += 60_000;
      servir(mesures(20, horloge - 80));
      cliquer(second, actualiser);
      await setImmediate();
      assert.equal(traits(second).length, 4, 'une vraie collecte complète les courbes même si les valeurs sont identiques');
    });
  }
});

test('Serveur insère le point de supervision collecté pendant la fermeture', async (t) => {
  const debut = Date.UTC(2026, 0, 1, 10);
  let horloge = debut;
  t.mock.method(Date, 'now', () => horloge);
  const servir = installerSource(t, machines[1][2], mesures(20, debut), (chemin) => ({
    points: chemin.includes('/cpu?') && horloge > debut
      ? [{ date: horloge, valeurs: [70] }, { date: debut + 300_000, valeurs: [90] }, { date: debut + 300_000, valeurs: [90] }]
      : [],
  }));
  const premier = await ouvrirApp(options);
  await setImmediate();
  premier.close();

  horloge += 600_000;
  servir(mesures(40, horloge));
  const second = await ouvrirApp(options);
  await setImmediate();
  versActivite(second);
  assert.deepEqual(creerHistorique('serveur').lire('cpu'), [
    { date: debut, valeur: 20 }, { date: debut + 300_000, valeur: 90 }, { date: horloge, valeur: 40 },
  ]);
});

test('Synology trace l’historique de supervision dès l’ouverture puis le complète en direct', async (t) => {
  const debut = Date.UTC(2026, 0, 1, 10);
  let horloge = debut;
  t.mock.method(Date, 'now', () => horloge);
  const historique = {
    points: [
      { date: debut - 7_200_000, valeurs: [8, 24, 0, 1000, 32] },
      { date: debut - 300_000, valeurs: [12, 27, 2000, 0, 35] },
      { date: debut - 600_000, valeurs: [null, null, null, null, null] },
      { date: debut, dateReleve: debut, valeurs: [95, 98, 9000, 9000, 55] },
    ],
  };
  const relever = (base, temperature) => {
    const releve = mesures(base, horloge);
    releve.mesures.push({ libelle: 'Temp. NAS', valeur: temperature });
    return releve;
  };
  const servir = installerSource(t, machines[0][2], relever(20, 38), (chemin) => {
    assert.equal(chemin, '/admin/api/prive/supervision/nas?fenetre=24h');
    return historique;
  });
  const dialogue = await ouvrirSynology(options);
  await setImmediate();
  assert.equal(traits(dialogue).length, 4, 'courbes et température visibles dès le premier Aperçu');
  versActivite(dialogue);
  assert.equal(traits(dialogue).length, 4, 'courbes visibles dès le premier onglet Activité');
  assert.ok(traits(dialogue).every((trait) => !trait.parent.children.some((n) => n.attributs?.['data-isole'] === 'true')),
    'la valeur vieille de deux heures est hors de la première heure');
  dialogue.lister().find((n) => n.attributs['aria-label'] === 'Période').children[1].dispatchEvent(new Event('click'));
  for (const trait of traits(dialogue)) {
    assert.equal(trait.attributs.d.split(' L').length, 2);
    assert.ok(trait.parent.children.some((n) => n.balise === 'circle' && n.attributs['data-isole'] === 'true' && Number(n.attributs.cx) === 0));
  }
  assert.deepEqual(creerHistorique('synology').lire('cpu'), [
    { date: debut - 7_200_000, valeur: 8 }, { date: debut - 300_000, valeur: 12 }, { date: debut, valeur: 20 },
  ]);

  horloge += 60_000;
  servir(relever(25, 40));
  cliquer(dialogue, 'Actualiser Synology');
  await setImmediate();
  for (const trait of traits(dialogue)) assert.equal(trait.attributs.d.split(' L').length, 3);
});

test('Synology conserve deux créneaux archivés malgré des heures DSM dans le même créneau', async (t) => {
  const date = Date.UTC(2026, 0, 1, 10), pas = 300_000;
  t.mock.method(Date, 'now', () => date);
  installerSource(t, machines[0][2], mesures(25, date - 1000), () => ({
    points: [
      { date: date - pas, dateReleve: date - pas + 1000, valeurs: [96] },
      { date, dateReleve: date - 1000, valeurs: [20] },
    ],
  }));
  await ouvrirSynology(options);
  await setImmediate();
  const points = creerHistorique('synology').lire('cpu');
  assert.deepEqual(points.map((p) => [p.date, p.valeur]), [[date - pas, 96], [date, 25]],
    'le pic reste visible et le direct remplace son doublon DSM');
});

test('Synology espace les points selon leur date et coupe le tracé aux créneaux manquants', async (t) => {
  const debut = Date.UTC(2026, 0, 1, 0), minute = 60_000;
  const reprise = debut + 11 * 60 * minute;
  t.mock.method(Date, 'now', () => reprise + minute);
  installerSource(t, machines[0][2], mesures(25, reprise + minute), () => ({
    points: [
      { date: debut, valeurs: [8] },
      { date: debut + 5 * minute, valeurs: [12] },
      { date: debut + 10 * minute, valeurs: [null] },
      { date: reprise, valeurs: [20] },
    ],
  }));
  const dialogue = await ouvrirSynology(options);
  await setImmediate();
  versActivite(dialogue);
  dialogue.lister().find((n) => n.attributs['aria-label'] === 'Période').children[1].dispatchEvent(new Event('click'));
  const abscisses = traits(dialogue).map((n) => [...n.attributs.d.matchAll(/[ML]([\d.]+) /g)].map(([, x]) => Number(x)));
  assert.deepEqual(abscisses, [[0, 2.3], [299.5, 300]]);
});

test('Synology relance l’historique en échec lors de l’actualisation de la fenêtre', async (t) => {
  const date = Date.UTC(2026, 0, 1, 10);
  t.mock.method(Date, 'now', () => date);
  let disponible = false, tentatives = 0;
  const archive = { date: date - 300_000, valeur: 8 };
  installerSource(t, machines[0][2], mesures(20, date), () => {
    tentatives++;
    if (!disponible) throw new Error('Supervision temporairement indisponible');
    return { points: [{ date: archive.date, valeurs: [archive.valeur] }] };
  });
  const dialogue = await ouvrirSynology(options);
  await setImmediate();
  assert.equal(tentatives, 1);
  assert.ok(dialogue.lister().some((n) => n.textContent === 'Historique indisponible'));

  disponible = true;
  cliquer(dialogue, 'Actualiser Synology');
  cliquer(dialogue, 'Actualiser Synology');
  await setImmediate();
  assert.equal(tentatives, 2, 'les actualisations simultanées partagent la nouvelle lecture');
  assert.deepEqual(creerHistorique('synology').lire('cpu'), [archive, { date, valeur: 20 }]);
  assert.ok(!dialogue.lister().some((n) => n.textContent === 'Historique indisponible'));

  cliquer(dialogue, 'Actualiser Synology');
  await setImmediate();
  assert.equal(tentatives, 2, 'la lecture réussie reste en mémoire');
});

test('Synology conserve 23 h 55 d’archives malgré trois heures de relevés directs', async (t) => {
  const debut = Date.UTC(2026, 0, 1, 10), minute = 60_000, pas = 5 * minute;
  let horloge = debut;
  t.mock.method(Date, 'now', () => horloge);
  const servir = installerSource(t, machines[0][2], mesures(20, debut), () => {
    const fin = Math.floor(horloge / pas) * pas;
    return { points: Array.from({ length: 288 }, (_, i) => ({ date: fin - (287 - i) * pas, valeurs: [8] })) };
  });
  const premier = await ouvrirSynology(options);
  await setImmediate();
  for (let i = 1; i <= 180; i++) {
    horloge += minute;
    servir(mesures(40, horloge));
    cliquer(premier, 'Actualiser Synology');
    await setImmediate();
  }
  const historique = creerHistorique('synology');
  const plusAncien = { date: horloge - 287 * pas, valeur: 8 };
  const plusRecent = { date: horloge, valeur: 40 };
  const pendant = historique.lire('cpu');
  premier.close();

  horloge++;
  await ouvrirSynology(options);
  await setImmediate();
  const apres = historique.lire('cpu');
  assert.deepEqual(apres[0], plusAncien);
  assert.deepEqual(apres.at(-1), plusRecent, 'le direct l’emporte à date égale');
  assert.deepEqual(apres.at(-2), { date: plusRecent.date - minute, valeur: 40 }, 'le dernier relevé du créneau conserve sa date');
  assert.equal(apres.length, 288);
  assert.deepEqual(pendant.find((p) => p.date === plusAncien.date), plusAncien, 'l’archive reste disponible pendant les actualisations');
  assert.ok(pendant.length <= 400);
});

test('Synology réaffiche la courbe de température et sa dernière valeur pendant la lecture', async (t) => {
  let horloge = Date.UTC(2026, 0, 1, 10);
  t.mock.method(Date, 'now', () => horloge);
  const donnees = (temperature) => {
    const releve = mesures(20, horloge);
    releve.mesures.push({ libelle: 'Temp. NAS', valeur: temperature });
    return releve;
  };
  const servir = installerSource(t, machines[0][2], donnees(35));
  const premier = await ouvrirSynology(options);
  await setImmediate();
  horloge += 60_000;
  servir(donnees(42));
  cliquer(premier, 'Actualiser Synology');
  await setImmediate();
  const trouver = (dialogue) => dialogue.lister().find((n) => n.className === 'vm-nom' && n.textContent === 'Température')?.parent;
  const trace = traits(trouver(premier))[0].attributs.d;
  premier.close();

  servir(new Promise(() => {}));
  const second = await ouvrirSynology(options);
  const tuile = trouver(second);
  assert.ok(tuile, 'la tuile Température est déjà visible');
  assert.deepEqual(traits(tuile).map((n) => n.attributs.d), [trace]);
  assert.ok(tuile.lister().some((n) => n.textContent === '42 °C'));
  await setImmediate();
});

test('Serveur et Synology conservent et signalent les courbes de démonstration dès la réouverture', async (t) => {
  for (const [nom, ouvrir, route, actualiser] of machines) {
    await t.test(nom, async (cas) => {
      let horloge = Date.UTC(2026, 0, 1, 10);
      cas.mock.method(Date, 'now', () => horloge);
      const servir = installerSource(cas, route, { ...mesures(20, horloge), demo: true });
      const premier = await ouvrir(options);
      await setImmediate();
      horloge += 60_000;
      servir({ ...mesures(40, horloge), demo: true });
      cliquer(premier, actualiser);
      await setImmediate();
      premier.close();

      const lecture = Promise.withResolvers();
      servir(lecture.promise);
      const second = await ouvrir(options);
      assert.ok(traits(second).length >= 3, 'les courbes de démonstration sont disponibles sans attendre');
      assert.ok(second.lister().some((n) => !n.hidden && n.textContent === 'Données de démonstration'));
      lecture.resolve(Response.json(mesures(60, horloge + 1)));
      await setImmediate();
      versActivite(second);
      assert.equal(traits(second).length, 0, 'la première mesure réelle demeure seule');
      second.close();

      viderMemoirePrivee();
      servir(new Promise(() => {}));
      const autreSession = await ouvrir(options);
      assert.equal(traits(autreSession).length, 0);
      await setImmediate();
    });
  }
});

test('Freebox redessine les débits avant la réponse de toute lecture à la réouverture', async (t) => {
  installerDocument(t);
  setCsrf('session-fictive');
  t.after(() => setCsrf(null));
  const maintenant = Date.UTC(2026, 0, 1, 10);
  t.mock.method(Date, 'now', () => maintenant);
  const donnees = {
    '/admin/api/prive/service/freebox': { valeurs: [{ libelle: 'Historique des débits', valeur: [
      { date: maintenant - 120_000, valeurs: [45_000, 700] },
      { date: maintenant - 60_000, valeurs: [90_000, 500] },
    ] }] },
    '/admin/api/prive/serveur/freebox': { etatConnexion: 'En ligne', mesures: [] },
    '/admin/api/prive/freebox/details': {},
    '/admin/api/prive/appareil/freebox': { etat: 'ok' },
    '/admin/api/prive/reseau': { configure: true, appareils: [] },
  };
  let lecture;
  t.mock.method(globalThis, 'fetch', async (chemin) => {
    assert.ok(Object.hasOwn(donnees, chemin), chemin);
    return lecture ? lecture.promise.then(() => Response.json(donnees[chemin])) : Response.json(donnees[chemin]);
  });
  const debits = (dialogue) => dialogue.lister().find((n) => n.className === 'freebox-switch-figure')
    ?.lister().filter((n) => n.balise === 'path').map((n) => n.attributs.d);
  const premier = await ouvrirFreebox(options);
  await setImmediate();
  const traces = debits(premier);
  assert.equal(traces?.length, 2);
  premier.close();

  lecture = Promise.withResolvers();
  const second = await ouvrirFreebox(options);
  assert.deepEqual(debits(second), traces);
  lecture.resolve();
  await setImmediate();
  assert.deepEqual(debits(second), traces);
});

test('la mémoire de courbe isole les sources et les séries, expire et s’efface avec la session', (t) => {
  let date = Date.UTC(2026, 0, 1, 10);
  t.mock.method(Date, 'now', () => date);
  const a = creerHistorique('source-a');
  a.ajouter('cpu', 0);
  const aRouverte = creerHistorique('source-a');
  const b = creerHistorique('source-b');
  assert.deepEqual(aRouverte.lire('cpu'), [{ date, valeur: 0 }]);
  assert.deepEqual(aRouverte.derniers(), { cpu: 0 });
  assert.deepEqual(aRouverte.lire('ram'), []);
  assert.deepEqual(b.lire('cpu'), []);
  date += 3_600_001;
  assert.deepEqual(aRouverte.derniers(), {});
  a.ajouter('cpu', 4);
  viderMemoirePrivee();
  a.ajouter('cpu', 12);
  assert.deepEqual(aRouverte.lire('cpu'), []);
  assert.deepEqual(creerHistorique('source-a').lire('cpu'), []);
});

test('l’amorce conserve les 400 derniers points valides et laisse la priorité au relevé direct', (t) => {
  const date = Date.UTC(2026, 0, 1, 10);
  t.mock.method(Date, 'now', () => date);
  const historique = creerHistorique();
  historique.ajouter('cpu', 8, date);
  historique.amorcer('cpu', Array.from({ length: 420 }, (_, i) => ({ date: date - i * 1000, valeur: i })));
  historique.ajouter('cpu', 12, date);
  const points = historique.lire('cpu');
  assert.equal(points.length, 400);
  assert.equal(points[0].date, date - 399_000);
  assert.deepEqual(points.at(-1), { date, valeur: 12 });
});

test('la tuile explique l’attente pour zéro ou un point de mesure', (t) => {
  installerDocument(t);
  for (const points of [[], [{ date: Date.now(), valeur: 4 }]]) {
    const tuile = tuileCourbe({ nom: 'Processeur', valeur: '4 %', points });
    assert.equal(tuile.lister().some((n) => n.balise === 'circle'), false);
    assert.ok(tuile.lister().some((n) => n.textContent?.includes('Courbe disponible dans quelques minutes')));
  }
});

test('Activité mémorise uniquement la période par app et tolère un stockage refusé', (t) => {
  installerDocument(t);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const choix = new Map();
  const stockage = { getItem: (cle) => choix.get(cle), setItem: (cle, valeur) => choix.set(cle, valeur) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stockage });
  const boutons = (app) => creerPeriodesActivite(app, async () => true, () => {}).noeud.children[0].children;
  const actif = (app) => boutons(app).find((b) => b.attributs['aria-checked'] === 'true').enfants[0];
  assert.equal(actif('serveur'), '1 h');
  boutons('serveur')[1].dispatchEvent(new Event('click'));
  assert.equal(actif('synology'), '1 h');
  boutons('synology')[2].dispatchEvent(new Event('click'));
  assert.equal(actif('serveur'), '24 h');
  assert.equal(actif('synology'), '7 j');
  assert.deepEqual([...choix.values()], ['24h', '7j']);
  stockage.getItem = () => '30j';
  assert.equal(actif('serveur'), '1 h');
  stockage.getItem = stockage.setItem = () => { throw new Error('refus'); };
  const radios = boutons('serveur');
  assert.equal(radios[0].attributs['aria-checked'], 'true');
  radios[1].dispatchEvent(new Event('click'));
  assert.equal(radios[1].attributs['aria-checked'], 'true');
});
