import test from 'node:test';
import assert from 'node:assert/strict';
import { creerSondesServices } from '../server/prive/sources/supervision-services.js';
import { creerSuiviServices, PAS_SERVICES } from '../server/supervision/services.js';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { creerLecteurSauvegardes } from '../server/prive/sources/sauvegardes.js';
import { creerApplication } from './serveur-fixture.mjs';
import { valider, projectionPublique } from '../server/disposition.js';
import { cartesDuService } from '../web/public/services-cartes.js';

test('les cartes liées tiennent compte des mesures et du format de la pile', () => {
  const carte = { type: 'prive-conteneur', config: { service: 'plex', conteneur: 'exemple' } };
  const d = {
    pages: [{ elements: [
      { type: 'widget', id: 'mini', w: 2, h: 2 }, { type: 'widget', id: 'conteneur', w: 4, h: 2 },
      { type: 'pile', id: 'pile', w: 4, h: 2 }, { type: 'widget', id: 'pile-plex', w: 4, h: 2 },
    ] }],
    piles: { pile: { widgets: ['pile-plex', 'pile-kavita'] } },
    widgets: { mini: carte, conteneur: { ...carte, config: { ...carte.config, mesures: 'conteneur' } },
      'pile-plex': carte, 'pile-kavita': { type: 'media-livres' } },
  };
  assert.deepEqual(cartesDuService(d, 'plex'), ['pile-plex']);
  assert.deepEqual(cartesDuService(d, 'kavita'), ['pile-kavita']);
});

test('sondes fixes, HTTPS strict et catalogue sans redirection suivie', async () => {
  const env = { PLEX_URL: 'http://plex.local:32400/', FREEBOX_URL: 'https://mafreebox.local',
    SUPERVISION_SERVICES: JSON.stringify([
      'plex', { service: 'freebox', https: 'https://exemple.test/sante' },
      { service: 'kavita', https: 'http://invalide.test/' }, 'inconnu',
    ]) };
  const appels = [];
  const sondes = creerSondesServices({ env, appeler: async (url, options) => {
    appels.push([url.href, options.method, options.redirect]);
    return new Response(null, { status: 302, headers: { Location: 'https://ailleurs.test/' } });
  } })();
  assert.deepEqual(sondes.map((s) => s.id), ['plex', 'freebox']);
  assert.equal(await sondes[0].sonder(), true);
  assert.equal(await sondes[1].sonder(), false);
  assert.deepEqual(appels, [
    ['http://plex.local:32400/web', 'HEAD', 'manual'],
    ['https://exemple.test/sante', 'HEAD', 'manual'],
  ]);
});

for (const statut of [405, 501]) {
  test(`la sonde reprend en GET après HEAD ${statut} et annule le corps sans le lire`, async () => {
    const adresse = 'https://service.example.test/sante';
    const env = { SUPERVISION_SERVICES: JSON.stringify([{ service: 'plex', https: adresse }]) };
    const appels = [];
    let lectures = 0, annulations = 0;
    const corps = new ReadableStream({
      pull() { lectures++; },
      cancel() { annulations++; },
    }, { highWaterMark: 0 });
    const [sonde] = creerSondesServices({ env, appeler: async (url, options) => {
      appels.push({ url: url.href, ...options });
      return options.method === 'HEAD' ? new Response(null, { status: statut }) : new Response(corps);
    } })();
    assert.equal(await sonde.sonderEtat(), 'ok');
    assert.deepEqual(appels.map(({ url, method, redirect }) => [url, method, redirect]), [
      [adresse, 'HEAD', 'manual'], [adresse, 'GET', 'manual'],
    ]);
    assert.equal(appels[1].signal, appels[0].signal);
    assert.equal(appels[1].signal.aborted, true);
    assert.equal(lectures, 0);
    assert.equal(annulations, 1);
  });
}

test('le repli GET reste soumis à l’échéance de la sonde HEAD', async (t) => {
  const echeance = new AbortController();
  const delai = t.mock.method(AbortSignal, 'timeout', () => echeance.signal);
  const env = { PLEX_URL: 'https://service.example.test' };
  const methodes = [];
  const [sonde] = creerSondesServices({ env, appeler: async (_url, { method, signal }) => {
    methodes.push(method);
    if (method === 'HEAD') return new Response(null, { status: 405 });
    echeance.abort(new DOMException('Échéance de la sonde', 'TimeoutError'));
    signal.throwIfAborted();
    return new Response(null);
  } })();
  assert.equal(await sonde.sonderEtat(), 'injoignable');
  assert.deepEqual(methodes, ['HEAD', 'GET']);
  assert.deepEqual(delai.mock.calls.map(({ arguments: args }) => args), [[3500]]);
});

test('la sonde épingle HEAD et GET et ne se connecte pas à une résolution refusée', async (t) => {
  const adresse = 'https://service.example.test/sante';
  const env = { SUPERVISION_SERVICES: JSON.stringify([{ service: 'plex', https: adresse }]) };
  const appels = [];
  const adresses = [{ address: '10.20.30.40', family: 4 }];
  const refus = [{ address: '127.0.0.1', family: 4 }];
  let resolutions = [];
  const fetchDirect = t.mock.method(globalThis, 'fetch', async (_url, { method }) =>
    new Response(null, { status: method === 'HEAD' ? 405 : 200 }));
  const [sonde] = creerSondesServices({
    env,
    resoudre: async () => resolutions.shift(),
    https(url, { method, lookup }, recevoir) {
      assert.equal(url.href, adresse);
      lookup(url.hostname, { all: true }, (erreur, selection) => {
        assert.ifError(erreur);
        appels.push([method, selection]);
      });
      const req = new EventEmitter();
      req.end = () => recevoir(Object.assign(Readable.from([]), { statusCode: method === 'HEAD' ? 405 : 200, headers: {} }));
      return req;
    },
  })();
  resolutions = [refus];
  assert.equal(await sonde.sonderEtat(), 'injoignable');
  assert.deepEqual(appels, []);

  resolutions = [adresses, refus];
  assert.equal(await sonde.sonderEtat(), 'injoignable');
  assert.deepEqual(appels, [['HEAD', adresses]]);

  appels.length = 0;
  resolutions = [adresses, adresses];
  assert.equal(await sonde.sonderEtat(), 'ok');
  assert.deepEqual(appels, [['HEAD', adresses], ['GET', adresses]]);
  assert.equal(fetchDirect.mock.callCount(), 0);
});

test('historique, observation manquante et alertes persistantes sur panne, retour et sauvegarde ancienne', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-services-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fichier = join(dir, 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 24, 10);
  let disponible = false, sauvegarde = date - 10 * 86_400_000, replis = 0;
  const discord = [];
  const suivi = () => creerSuiviServices({ fichier, horloge: () => date,
    sondes: () => [{ id: 'plex', cle: 'configuration', sonder: async () => disponible }],
    lireSauvegardes: async () => { replis++; return { portail: [{ id: 'portail', date: sauvegarde }] }; },
    noterDiscord: (_, e) => { if (e.type === 'service-plex') discord.push(e); },
  });
  const lireCentre = () => {
    const db = new DatabaseSync(fichier);
    try { return creerCentreNotifications(db).lire(date); } finally { db.close(); }
  };
  await Promise.all([suivi().relever(), suivi().relever()]);
  assert.deepEqual(lireCentre().map((n) => n.type), ['sauvegarde-portail']);
  date += PAS_SERVICES;
  await suivi().relever();
  assert.equal(lireCentre()[0].type, 'service-plex');
  const incident = lireCentre()[0].incident;
  assert.ok(Number.isSafeInteger(incident));
  assert.deepEqual(suivi().lireIncident('plex', incident), { debut: date - PAS_SERVICES, date, resolution: null });
  assert.equal(suivi().lireIncident('kavita', incident), null);
  date += 2 * PAS_SERVICES;
  disponible = true;
  await suivi().relever();
  assert.match(lireCentre()[0].texte, /indisponible/);
  date += PAS_SERVICES;
  await suivi().relever();
  const { services: [plex], sauvegardes } = suivi().lire();
  assert.equal(plex.disponibilite24h, 50);
  assert.equal(plex.disponibilite7j, 50);
  assert.equal(plex.historique.reduce((n, x) => n + x.observations, 0), 4);
  assert.match(lireCentre()[0].texte, /répond de nouveau/);
  assert.equal(lireCentre()[0].incident, incident);
  assert.equal(suivi().lireIncident('plex', incident).resolution, date);
  await Promise.all([suivi().relever(), suivi().relever()]);
  assert.deepEqual(discord.map((e) => e.variante), ['incident', 'retabli']);
  assert.ok(discord.every((e) => !Object.hasOwn(e, 'incident')));
  assert.equal(sauvegardes[0].ancienne, true);
  assert.ok(replis <= 2);
  date += 60 * 60_000;
  sauvegarde = date;
  await suivi().relever();
  assert.equal(suivi().lire().sauvegardes[0].ancienne, false);
  date += 8 * 86_400_000;
  await suivi().relever();
  assert.equal(suivi().lire().services[0].disponibilite7j, 100);
  const db = new DatabaseSync(fichier);
  try { assert.equal(db.prepare('SELECT COUNT(*) n FROM suivi_services_releves').get().n, 1); }
  finally { db.close(); }
});

const sansHistorique = ({ incidents, maintenance, ...fiche }) => fiche;

test('la fiche distingue les quatre causes et garde le dernier succès après la purge', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-fiche-service-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fichier = join(dir, 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 24, 10), statut = 200;
  const sondes = creerSondesServices({ env: { PLEX_URL: 'https://plex.example' }, appeler: async () => {
    if (!statut) throw new Error('Détail fictif de transport');
    return new Response(null, { status: statut });
  } });
  const suivi = () => creerSuiviServices({ fichier, sondes, horloge: () => date, lireSauvegardes: async () => ({}) });
  assert.equal(suivi().lireFiche('kavita').etat, 'non-configure');
  assert.equal(suivi().lireFiche('plex').etat, 'perime');
  assert.equal(suivi().lireFiche('inconnu'), null);
  const succes = date;
  await suivi().relever();
  const historiqueSeul = new DatabaseSync(fichier);
  try { historiqueSeul.exec('DROP TABLE suivi_services_fiches'); }
  finally { historiqueSeul.close(); }
  assert.deepEqual(sansHistorique(suivi().lireFiche('plex')), { id: 'plex', nom: 'Plex', etat: 'ok', date, dernierSucces: succes });
  date += PAS_SERVICES;
  statut = 403;
  await suivi().relever();
  assert.deepEqual(sansHistorique(suivi().lireFiche('plex')), { id: 'plex', nom: 'Plex', etat: 'refuse', date, dernierSucces: succes });
  date += PAS_SERVICES;
  statut = 0;
  await suivi().relever();
  assert.equal(suivi().lireFiche('plex').etat, 'injoignable');
  date += 2 * PAS_SERVICES;
  assert.equal(suivi().lireFiche('plex').etat, 'perime');
  date += 8 * 86_400_000;
  await suivi().relever();
  assert.deepEqual(sansHistorique(suivi().lireFiche('plex')), { id: 'plex', nom: 'Plex', etat: 'injoignable', date, dernierSucces: succes });
});

test('sauvegardes : date locale, succès DSM et copie du portail sans consulter une ancienne adresse HA', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-sauvegardes-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dossier = join(dir, 'sauvegardes');
  mkdirSync(dossier);
  const fichier = join(dossier, 'disposition-000001.json');
  writeFileSync(fichier, '{}');
  const date = Date.UTC(2026, 10, 19, 18);
  utimesSync(fichier, date / 1000, date / 1000);
  symlinkSync(fichier, join(dossier, 'disposition-000002.json'));
  writeFileSync(join(dossier, 'autre-copie.json'), '{}');
  const appels = [];
  const lecture = creerLecteurSauvegardes({ dossierDonnees: dir, env: {
    HOMEASSISTANT_URL: 'http://ha.test:8123', HOMEASSISTANT_TOKEN: 'jeton-fictif',
    SYNOLOGY_URL: 'https://dsm.test:5001', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'secret-fictif',
  }, appeler: async (url, options) => {
    appels.push([url, options]);
    if (url.pathname.endsWith('auth.cgi')) return Response.json({ success: true, data: { sid: 'session-fictive' } });
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Cookie, 'id=session-fictive');
    assert.equal(url.searchParams.get('api'), 'SYNO.Backup.Task');
    if (url.searchParams.get('method') === 'status') {
      if (url.searchParams.get('task_id') === '29') return Response.json({ success: false, error: { code: 104 } });
      assert.equal(url.searchParams.get('task_id'), '27');
      assert.equal(url.searchParams.get('blOnline'), 'false');
      return Response.json({ success: true, data: {
        last_bkp_result: 'done', progress: { progress: 42, total_size: 1024 },
        last_bkp_success_time: '2026/11/12 01:30:00', last_bkp_time: '2026/11/22 01:30:00',
      } });
    }
    assert.deepEqual(JSON.parse(url.searchParams.get('additional')), ['last_bkp_time', 'last_bkp_result']);
    return Response.json({ success: true, data: { task_list: [
      { repo_id: 12, task_id: 29, name: '/chemin/à/ne/pas/projeter',
        last_bkp_result: 'done', last_bkp_end_time: '2026/11/20 01:30:00' },
      { repo_id: 17, last_bkp_result: 'failed', last_bkp_time: '2026/11/22 01:30:00' },
      { repo_id: 24, last_bkp_result: 'done', last_bkp_time: '2026/03/29 02:30:00' },
      { repo_id: 25 },
      { repo_id: 26, last_bkp_result: 'fail', last_bkp_time: '2026/11/22 01:30:00',
        last_bkp_success_time: '2026/11/20 01:30:00' },
      { repo_id: 28, task_id: 27 },
      { repo_id: 30, last_bkp_result: 'done', last_bkp_success_time: '2026/11/22 01:29:58',
        last_bkp_time: '2026/11/22 01:30:00', last_bkp_end_time: '2026/11/22 01:30:07' },
    ] } });
  } });
  assert.deepEqual(await lecture(), {
    portail: [{ id: 'portail', date }],
    synology: [
      { id: 'synology-12', date: Date.UTC(2026, 10, 20, 0, 30), tentative: null, etat: 'reussie' },
      { id: 'synology-17', date: null, tentative: Date.UTC(2026, 10, 22, 0, 30), etat: 'echec' },
      { id: 'synology-24', date: null, tentative: null, etat: 'reussie' },
      { id: 'synology-25', date: null, tentative: null, etat: 'inconnu' },
      { id: 'synology-26', date: Date.UTC(2026, 10, 20, 0, 30), tentative: Date.UTC(2026, 10, 22, 0, 30), etat: 'echec' },
      { id: 'synology-28', date: Date.UTC(2026, 10, 12, 0, 30), tentative: Date.UTC(2026, 10, 22, 0, 30), etat: 'en-cours' },
      { id: 'synology-30', date: Date.UTC(2026, 10, 22, 0, 30, 7), tentative: Date.UTC(2026, 10, 22, 0, 30), etat: 'reussie' },
    ],
  });
  assert.ok(appels.every(([url]) => url.hostname === 'dsm.test'));
  assert.ok(appels.every(([, options]) => ['manual', 'error'].includes(options.redirect)));
});

test('DSM : une liste de 21 tâches reste lisible avec au plus 20 demandes de statut', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-sauvegardes-limite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statuts = [];
  const lecture = creerLecteurSauvegardes({ dossierDonnees: dir,
    env: { SYNOLOGY_URL: 'https://dsm.test', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'secret-fictif' },
    appeler: async (url) => {
      if (url.pathname.endsWith('auth.cgi')) return Response.json({ success: true, data: { sid: 'session-fictive' } });
      if (url.searchParams.get('method') === 'list') return Response.json({ success: true, data: {
        task_list: Array.from({ length: 21 }, (_, id) => ({ repo_id: id, task_id: id, last_bkp_result: 'done' })),
      } });
      statuts.push(Number(url.searchParams.get('task_id')));
      return Response.json({ success: true, data: { last_bkp_time: '2026-11-22T00:30:00Z' } });
    },
  });
  const { synology } = await lecture();
  const ids = Array.from({ length: 20 }, (_, id) => id);
  assert.deepEqual(synology?.map(({ id }) => id), ids.map((id) => 'synology-' + id));
  assert.deepEqual(statuts, ids);
});

test('DSM : après le délai partagé, les tâches restantes utilisent la liste sans requête de statut', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-sauvegardes-delai-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statuts = [];
  let interruption;
  const lecture = creerLecteurSauvegardes({ dossierDonnees: dir, delaisDsm: { delaiLecture: 250 },
    env: { SYNOLOGY_URL: 'https://dsm.test', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'secret-fictif' },
    appeler: async (url, { signal }) => {
      if (url.pathname.endsWith('auth.cgi')) return Response.json({ success: true, data: { sid: 'session-fictive' } });
      if (url.searchParams.get('method') === 'list') return Response.json({ success: true, data: { task_list: [
        { repo_id: 1, task_id: 1, last_bkp_result: 'done', last_bkp_time: '2026-11-22T00:30:00Z' },
        { repo_id: 2, task_id: 2, last_bkp_result: 'fail' },
      ] } });
      statuts.push(url.searchParams.get('task_id'));
      return new Promise((_, rejeter) => {
        // Garde l’horloge active pendant le délai non référencé d’AbortSignal.timeout.
        const secours = setTimeout(() => rejeter(new Error('Délai DSM non appliqué')), 2000);
        signal.addEventListener('abort', () => {
          clearTimeout(secours);
          interruption = signal.reason.name;
          rejeter(signal.reason);
        }, { once: true });
      });
    },
  });
  assert.deepEqual((await lecture()).synology?.map(({ etat }) => etat), ['reussie', 'echec']);
  assert.equal(interruption, 'TimeoutError');
  assert.deepEqual(statuts, ['1']);
});

test('DSM : reprise SQLite ancienne, fraîcheur indépendante et un événement par transition confirmée', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-sauvegardes-etats-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fichier = join(dir, 'supervision.sqlite');
  const heure = 3_600_000;
  const succes = Date.UTC(2026, 10, 24, 8);
  const id = 'synology-12';
  let maintenant = succes + 47 * heure;
  let valeurs;
  const transmissions = [];
  const suivi = () => creerSuiviServices({ fichier, sondes: () => [], horloge: () => maintenant,
    lireSauvegardes: async () => ({ synology: valeurs }), seuilsJours: { synology: 2 },
    noterDiscord: (_, evenement) => transmissions.push(evenement),
  });
  const relever = async (suite) => {
    valeurs = suite;
    await suivi().relever();
    return suivi().lire().sauvegardeSynology;
  };
  // Le format ancien possède déjà la date de succès, mais aucune observation de l’exécution.
  await relever(undefined);
  const db = new DatabaseSync(fichier);
  db.prepare("INSERT INTO suivi_sauvegardes VALUES ('synology', ?, ?, ?)").run(id, succes, maintenant);
  db.exec('DROP TABLE suivi_sauvegardes_synology');
  assert.deepEqual(suivi().lire().sauvegardeSynology, {
    disponibilite: 'inconnue', observe: null, seuilJours: 2,
    taches: [{ id, tentative: null, etat: 'inconnu', dernierSucces: succes, fraicheur: 'a-jour' }],
  });
  maintenant += heure;
  const debut = maintenant;
  const enCours = { id, tentative: debut, etat: 'en-cours', date: null };
  assert.deepEqual((await relever([enCours])).taches, [
    { id, tentative: debut, etat: 'en-cours', dernierSucces: succes, fraicheur: 'en-retard' },
  ]);
  assert.equal(suivi().lire().sauvegardes[0].date, succes);
  await relever([enCours]);
  maintenant += heure;
  await relever([{ id, tentative: debut, etat: 'echec', date: null }]);
  assert.deepEqual(transmissions.map(({ variante }) => variante), ['incident']);
  maintenant += heure;
  const panne = await relever(null);
  assert.equal(panne.disponibilite, 'indisponible');
  assert.deepEqual(panne.taches[0], {
    id, tentative: debut, etat: 'inconnu', dernierSucces: succes, fraicheur: 'en-retard',
  });
  maintenant += heure;
  const ok = { id, date: maintenant, tentative: maintenant - 2000, etat: 'reussie' };
  const sansHistorique = { id: 'synology-25', date: null, etat: 'inconnu' };
  const retour = await relever([ok, sansHistorique]);
  assert.deepEqual(retour.taches.map(({ fraicheur }) => fraicheur), ['a-jour', 'sans-historique']);
  assert.deepEqual(transmissions.map(({ variante }) => variante), ['incident', 'retabli']);
  maintenant += heure;
  await relever([ok]);
  maintenant += heure;
  const echec = { id, date: succes, tentative: maintenant, etat: 'echec' };
  assert.deepEqual((await relever([echec])).taches[0], {
    id, tentative: maintenant, etat: 'echec', dernierSucces: ok.date, fraicheur: 'a-jour',
  });
  maintenant += heure;
  await relever([echec]);
  const centre = creerCentreNotifications(db).lire(maintenant);
  assert.deepEqual(transmissions.map(({ variante }) => variante), ['incident', 'retabli', 'echec-sauvegarde']);
  assert.deepEqual(centre.map(({ type }) => type), Array(3).fill('sauvegarde-synology'));
  assert.deepEqual(centre.map(({ gravite }) => gravite), ['avertissement', 'info', 'avertissement']);
  assert.match(centre[0].texte, /tentative.*échoué/);
  assert.match(centre[1].texte, /à jour/);
  assert.match(centre[2].texte, /dépasse le délai/);
  db.close();
});

test('DSM : une liste vide ou un résultat inconnu libère la déduplication sans annoncer un succès', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-sauvegardes-rearmement-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const variantes = [];
  const id = 'synology-12';
  let maintenant = Date.UTC(2026, 10, 26, 8);
  const relever = async (synology) => {
    maintenant += 3_600_000;
    const suivi = creerSuiviServices({ fichier: join(dir, 'supervision.sqlite'), sondes: () => [],
      horloge: () => maintenant, lireSauvegardes: async () => ({ synology }),
      noterDiscord: (_, { variante }) => variantes.push(variante),
    });
    await suivi.relever();
    return suivi.lire().sauvegardeSynology;
  };
  const echec = { id, date: null, etat: 'echec' };
  await relever([echec]);
  await relever([]);
  await relever([echec]);
  await relever([{ id, date: null, etat: 'inconnu' }]);
  await relever([echec]);
  assert.deepEqual(variantes, ['echec-sauvegarde', 'echec-sauvegarde', 'echec-sauvegarde']);
});

test('relevé privé : authentification, lecture seule et aucune projection publique', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-route-services-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees: dir, env: { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '1',
    SUPERVISION_SERVICES: '["plex"]', PLEX_URL: 'http://adresse-privee.test:32400' }, journal: () => {},
    sources: {}, medias: {},
  });
  const suivi = creerSuiviServices({ fichier: join(dir, 'supervision.sqlite'),
    sondes: creerSondesServices({ env: { PLEX_URL: 'http://adresse-privee.test:32400' }, appeler: async () => new Response(null, { status: 200 }) }),
    lireSauvegardes: async () => ({ synology: [{ id: 'synology-666', date: null, etat: 'echec', tentative: Date.now() - 1000 }] }),
  });
  await suivi.relever();
  const chemin = '/admin/api/prive/services-supervises';
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const csrf = app.auth.session({ headers: { cookie } }, { passif: true }).csrf;
  const appel = async (serveur, url, { avecSession = true, method = 'GET' } = {}) => {
    const entetes = {};
    let statut, corps;
    await serveur.listeners('request')[0]({
      url, method, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', origin: 'http://localhost', ...(avecSession ? { cookie, 'x-csrf': csrf } : {}) },
    }, {
      setHeader: (cle, valeur) => { entetes[cle] = valeur; },
      writeHead: (code, extra) => { statut = code; Object.assign(entetes, extra); },
      end: (valeur) => { corps = JSON.parse(valeur); },
    });
    return { statut, corps, entetes };
  };
  assert.equal((await appel(app.admin, chemin, { avecSession: false })).statut, 401);
  assert.equal((await appel(app.publique, chemin)).statut, 404);
  const notifications = '/admin/api/prive/notifications/centre';
  assert.equal((await appel(app.admin, notifications, { avecSession: false })).statut, 401);
  assert.equal((await appel(app.publique, notifications)).statut, 404);
  assert.equal((await appel(app.admin, chemin + '?cible=https://invalide.test')).statut, 400);
  assert.equal((await appel(app.admin, chemin, { method: 'POST' })).statut, 405);
  const reponse = await appel(app.admin, chemin);
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['Cache-Control'], 'no-store');
  assert.equal(reponse.corps.services[0].nom, 'Plex');
  assert.equal(reponse.corps.sauvegardeSynology.taches[0].etat, 'echec');
  assert.match(JSON.stringify((await appel(app.admin, notifications)).corps), /sauvegarde-synology/);
  assert.doesNotMatch(JSON.stringify(reponse.corps), /adresse-privee|32400|configuration/);

  const disposition = app.stockage.lire();
  const fiche = chemin + '/plex';
  assert.equal((await appel(app.admin, fiche, { avecSession: false })).statut, 401);
  assert.equal((await appel(app.publique, fiche)).statut, 404);
  assert.equal((await appel(app.admin, fiche, { method: 'POST' })).statut, 405);
  assert.equal((await appel(app.admin, fiche + '?cible=https://example.test')).statut, 400);
  assert.equal((await appel(app.admin, chemin + '/inconnu')).statut, 404);
  const dFiche = structuredClone(disposition);
  dFiche.widgets['carte-plex-fixture'] = { type: 'prive-catalogue', label: 'Lectures Plex', config: { service: 'plex' } };
  dFiche.widgets['carte-sans-placement'] = structuredClone(dFiche.widgets['carte-plex-fixture']);
  dFiche.pages = [dFiche.pages.find((p) => !p.prive), {
    id: 'fixture-fiche', prive: true, elements: [{ id: 'carte-plex-fixture', type: 'widget', col: 0, lig: 0, w: 4, h: 2 }],
  }];
  assert.equal(app.stockage.ecrire(dFiche).ok, true);
  const etat = await appel(app.admin, fiche);
  assert.equal(etat.statut, 200);
  assert.equal(etat.entetes['Cache-Control'], 'no-store');
  assert.equal(etat.corps.etat, 'ok');
  assert.ok(etat.corps.cartes.includes('carte-plex-fixture'));
  assert.ok(!etat.corps.cartes.includes('carte-sans-placement'));
  assert.doesNotMatch(JSON.stringify(etat.corps), /adresse-privee|32400|https?:|Lectures Plex/);
  const dbIncident = new DatabaseSync(join(dir, 'supervision.sqlite'));
  const maintenant = Date.now();
  try {
    dbIncident.prepare('INSERT INTO suivi_services_incidents VALUES (?, ?, ?, ?, ?, ?)').run(
      42, 'plex', 'configuration-fictive', maintenant - 2000, maintenant - 1000, null);
  } finally { dbIncident.close(); }
  const cheminIncident = fiche + '?incident=42';
  assert.equal((await appel(app.admin, cheminIncident, { avecSession: false })).statut, 401);
  assert.equal((await appel(app.publique, cheminIncident)).statut, 404);
  assert.equal((await appel(app.admin, chemin + '/kavita?incident=42')).statut, 404);
  assert.equal((await appel(app.admin, fiche + '?incident=42&incident=43')).statut, 400);
  const prive = await appel(app.admin, cheminIncident);
  assert.equal(prive.statut, 200);
  assert.deepEqual(prive.corps.incident, { debut: maintenant - 2000, date: maintenant - 1000, resolution: null });
  assert.doesNotMatch(JSON.stringify(prive.corps), /configuration-fictive|adresse-privee/);
  disposition.widgets['essai-services'] = { type: 'prive-services', label: 'Supervision', config: {} };
  for (const [w, h] of [[2, 2], [4, 2], [4, 4], [4, 6]]) {
    const d = structuredClone(disposition);
    d.pages = [d.pages.find((p) => !p.prive),
      { id: 'essai', prive: true, elements: [{ id: 'essai-services', type: 'widget', col: 0, lig: 0, w, h }] }];
    assert.equal(valider(d).ok, h !== 6, JSON.stringify(valider(d).erreurs));
    if (h !== 6) assert.equal(Object.hasOwn(projectionPublique(valider(d).disposition).widgets, 'essai-services'), false);
    d.pages.at(-1).prive = false;
    const publice = valider(d);
    assert.equal(publice.ok, h !== 6, JSON.stringify(publice.erreurs));
    if (h !== 6) assert.equal(Object.values(projectionPublique(publice.disposition).widgets).some((widget) => widget.type === 'vitrine'), true);
  }
});

test('TCP fixe et Cloudflare : sondes fermées, sans réponse ou identifiant sensible projeté', async () => {
  const compte = '1'.repeat(32), tunnel = '00000000-0000-0000-0000-000000000001';
  const env = {
    SYNOLOGY_URL: 'https://nas.test:5001',
    CLOUDFLARED_ACCOUNT_ID: compte, CLOUDFLARED_TUNNEL_ID: tunnel, CLOUDFLARED_TOKEN: 'jeton-fictif',
    SUPERVISION_SERVICES: JSON.stringify([
      'synology', 'cloudflare', { service: 'freebox', tcp: '[::1]:443' },
      { service: 'radarr', tcp: '169.254.169.254:80' }, { service: 'sonarr', tcp: 'sonarr.test:70000' },
    ]),
  };
  const connexions = [], sockets = [];
  const sondes = creerSondesServices({
    env,
    connecter(options) {
      const socket = new EventEmitter();
      connexions.push(options);
      sockets.push(socket);
      socket.destroy = () => { socket.ferme = true; };
      queueMicrotask(() => socket.emit('connect'));
      return socket;
    },
    appeler: async (url, options) => {
      assert.equal(url.origin, 'https://api.cloudflare.com');
      assert.equal(options.headers.Authorization, 'Bearer jeton-fictif');
      return Response.json({ success: true, result: { status: 'degraded', autre: 'secret-ne-pas-projeter' } });
    },
  })();
  assert.deepEqual(sondes.map(({ id }) => id), ['synology', 'cloudflare', 'freebox']);
  assert.deepEqual(await Promise.all(sondes.map(({ sonder }) => sonder())), [true, false, true]);
  assert.deepEqual(connexions, [{ host: 'nas.test', port: 5001 }, { host: '::1', port: 443 }]);
  assert.ok(sockets.every((socket) => socket.ferme));
});
