import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { creerStockage, projectionPublique, valider } from '../server/disposition.js';
import { ouvrirStockage, PAS } from '../server/supervision/stockage.js';
import { fileURLToPath } from 'node:url';

const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const route = '/admin/api/prive/supervision/';
const ecouter = (serveur) => new Promise((resolve) =>
  serveur.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + serveur.address().port)));

function donnees(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'nexus-supervision-portail-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return dossier;
}

function avecWidget() {
  const disposition = defaut();
  disposition.widgets['courbe-test'] = { type: 'prive-stats-cpu', label: 'CPU test', config: { fenetre: '7j' } };
  return disposition;
}

test('supervision : tailles, périodes, alias serveur, portée privée et défauts', () => {
  const d = avecWidget();
  d.pages.push({ prive: true, elements: [{ type: 'widget', id: 'courbe-test', col: 0, lig: 0, w: 4, h: 2 }] });
  const valide = valider(d);
  assert.equal(valide.ok, true, valide.erreurs?.join(', '));
  assert.deepEqual(valide.disposition.widgets['courbe-test'].config, { fenetre: '7j' });
  assert.ok(Object.values(valide.disposition.reglages.supervision).length >= 8);
  assert.ok(Object.values(valide.disposition.reglages.supervision).every(({ active, alias }) => !active && alias === null));
  const publicD = projectionPublique(valide.disposition);
  assert.equal(publicD.reglages.supervision, undefined);
  assert.equal(publicD.widgets['courbe-test'], undefined);

  const alt = structuredClone(d);
  alt.pages.at(-1).prive = false;
  assert.equal(valider(alt).ok, true);
  assert.equal(projectionPublique(alt).widgets['courbe-test'], undefined);
  assert.equal(Object.values(projectionPublique(alt).widgets).some((widget) => widget.type === 'vitrine'), true);
  alt.pages.at(-1).prive = true;
  // 2×2 est désormais valide pour CPU (format Petit) ; une largeur de 2 avec 4 lignes reste refusée.
  alt.pages.at(-1).elements[0].w = 2; alt.pages.at(-1).elements[0].h = 4;
  assert.equal(valider(alt).ok, false);
  alt.pages.at(-1).elements[0].w = 4; alt.pages.at(-1).elements[0].h = 2;
  alt.widgets['courbe-test'].config.fenetre = '365j';
  assert.equal(valider(alt).ok, false);
  alt.widgets['courbe-test'].config = { fenetre: '24h', webhook: 'https://example.invalid/secret-factice' };
  assert.equal(valider(alt).ok, false);

  d.reglages.supervision = { raid: { active: true, alias: 'nexus' } };
  assert.equal(valider(d, { aliasSupervision: ['nexus'] }).ok, true);
  assert.equal(valider(d, { aliasSupervision: ['autre'] }).ok, false);
  d.reglages.supervision.raid.alias = 'https://example.invalid/';
  assert.equal(valider(d).ok, false);
});

test('les graphiques n’acceptent que leur format de lecture', () => {
  for (const [type, hauteurs] of [
    ['prive-stats-cpu', [2, 4]], ['prive-stats-memoire', [2, 4]], ['prive-stats-reseau', [2, 4]],
    ['prive-stats-disques', [4, 6]], ['prive-stats-temperatures', [4, 6]],
    ['prive-stats-freebox', [2, 4]],
  ]) {
    const d = defaut();
    d.widgets['stats-test'] = { type, label: 'Graphique test', config: { fenetre: '24h' } };
    const emplacement = { type: 'widget', id: 'stats-test', col: 0, lig: 0, w: 4, h: 2 };
    d.pages.push({ prive: true, elements: [emplacement] });
    for (const h of [2, 4, 6]) {
      emplacement.h = h;
      assert.equal(valider(d).ok, hauteurs.includes(h), type + ' en ' + h + ' lignes');
    }
  }
});

test('un ancien graphique Disques 4×2 se lit en mode temporaire, mais ne peut pas être réenregistré sans redimensionnement', (t) => {
  const dossier = donnees(t);
  const ancien = defaut();
  ancien.widgets['anciens-disques'] = { type: 'prive-stats-disques', label: 'Disques', config: { fenetre: '24h' } };
  ancien.widgets['anciennes-temperatures'] = { type: 'prive-stats-temperatures', label: 'Températures', config: { fenetre: '24h' } };
  ancien.pages.push({ prive: true, elements: [
    { type: 'widget', id: 'anciens-disques', col: 0, lig: 0, w: 4, h: 2 },
    { type: 'widget', id: 'anciennes-temperatures', col: 4, lig: 0, w: 4, h: 2 },
  ] });
  writeFileSync(join(dossier, 'disposition.json'), JSON.stringify(ancien));
  const stockage = creerStockage({
    dossierDonnees: dossier,
    fichierDefaut: fileURLToPath(new URL('./exemples/catalogue.json', import.meta.url)),
  });
  const chargee = stockage.lire();
  const elements = chargee.pages.at(-1).elements;
  assert.deepEqual(elements.map(({ id, w, h }) => [id, w, h]), [
    ['anciens-disques', 4, 2], ['anciennes-temperatures', 4, 2],
  ]);
  assert.equal(stockage.ecrire(chargee).ok, false, 'l’écriture de dispositions reste stricte');
  for (const item of elements) item.h = 4;
  assert.equal(stockage.ecrire(chargee).ok, true, 'une disposition redimensionnée peut être enregistrée');
});

test('route supervision privée, bornée et sans détails internes', async (t) => {
  const dossier = donnees(t);
  const app = creerApplication({ dossierDonnees: dossier, env: {}, journal() {} });
  const admin = await ecouter(app.admin);
  const publique = await ecouter(app.publique);
  try {
    assert.equal((await fetch(publique + route + 'cpu')).status, 404);
    const anonyme = await fetch(admin + route + 'cpu');
    assert.equal(anonyme.status, 401);
    assert.equal(anonyme.headers.get('cache-control'), 'no-store');
    const session = app.auth.creerSession();
    const headers = { cookie: app.auth.nomCookie + '=' + session.jeton };
    const a = (suffixe) => fetch(admin + route + suffixe, { headers });
    assert.equal((await a('cpu?fenetre=365j')).status, 400);
    assert.equal((await a('cpu?fenetre=24h&fenetre=30j')).status, 400);
    assert.equal((await a('prive')).status, 404);
    assert.equal((await fetch(admin + route + 'capteurs')).status, 401);
    assert.equal((await fetch(publique + route + 'capteurs', { headers })).status, 404);
    assert.equal((await a('capteurs?fenetre=365j')).status, 400);
    assert.equal((await a('capteurs?fenetre=24h&fenetre=30j')).status, 400);
    assert.equal((await a('capteurs?chemin=fictif')).status, 400);
    const indisponible = await a('cpu?fenetre=24h');
    assert.equal(indisponible.status, 503);
    assert.equal(indisponible.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await indisponible.text(), /sqlite|fichier|\/lecture/);
    const etat = await (await a('notifications')).json();
    assert.equal(etat.disponible, false);
    assert.equal(etat.enAttente, 0);
    assert.equal(existsSync(join(dossier, 'supervision.sqlite')), false);
  } finally {
    app.admin.close(); app.admin.closeAllConnections();
    app.publique.close(); app.publique.closeAllConnections();
  }
});

test('collecte opt-in, heartbeat après un relevé valide, fenêtres agrégées et arrêt', async (t) => {
  const dossier = donnees(t);
  const date = Date.parse('2026-11-23T15:00:00Z');
  const db = ouvrirStockage(join(dossier, 'supervision.sqlite'));
  db.ajouter(date - 3 * PAS, { cpu: 35, memoire: 50, donneePrivee: 'ne-doit-pas-sortir' });
  db.ajouter(date - 2 * PAS, { cpu: 45, memoire: 55 });
  db.fermer();
  const racine = join(dossier, 'lecture');
  mkdirSync(join(racine, 'proc'), { recursive: true });
  writeFileSync(join(racine, 'proc/stat'), 'cpu 100 0 0 300 0 0 0 0\n');
  writeFileSync(join(racine, 'proc/uptime'), '100 0\n');
  writeFileSync(join(racine, 'proc/meminfo'), 'MemTotal: 1000 kB\nMemAvailable: 400 kB\n');
  const sys = join(racine, 'sys');
  const hwmon = join(sys, 'class/hwmon/hwmon1');
  mkdirSync(hwmon, { recursive: true });
  writeFileSync(join(hwmon, 'name'), 'fictive');
  writeFileSync(join(hwmon, 'temp1_input'), '0');
  const app = creerApplication({ dossierDonnees: dossier, horlogeSupervision: () => date, env: {
    DISQUES_SYS: sys, SUPERVISION_ACTIVE: '1', SUPERVISION_RACINE: racine, SUPERVISION_INTERFACE: 'eno1',
    SUPERVISION_WEBHOOK_NEXUS_FILE: '/chemin-prive-factice',
  }, journal() {} });
  const admin = await ecouter(app.admin);
  try {
    const session = app.auth.creerSession();
    const headers = { cookie: app.auth.nomCookie + '=' + session.jeton };
    const a = (suffixe) => fetch(admin + route + suffixe, { headers });
    await app.supervision.relever();
    const court = await a('cpu?fenetre=24h');
    assert.equal(court.status, 200);
    assert.equal(court.headers.get('cache-control'), 'no-store');
    const c = await court.json();
    assert.equal(c.points.length, 288);
    assert.deepEqual(c.points.at(-2), { date: date - PAS, valeurs: [null] });
    assert.equal(c.dateDernierReleve, date - 2 * PAS);
    const reseau = await (await a('reseau?fenetre=24h')).json();
    assert.equal(reseau.interface, 'eno1');
    assert.doesNotMatch(JSON.stringify(reseau), /\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    const long = await (await a('cpu?fenetre=30j')).json();
    assert.equal(long.points.length, 240);
    assert.equal(long.pasMs, 3 * 60 * 60 * 1000);
    assert.doesNotMatch(JSON.stringify(long), /donneePrivee/);
    const capteurs = await a('capteurs?fenetre=24h');
    assert.equal(capteurs.status, 200);
    assert.equal(capteurs.headers.get('cache-control'), 'no-store');
    const historique = await capteurs.json();
    assert.equal(historique.series[0].nom, 'fictive · Sonde 1');
    assert.deepEqual(historique.points.slice(-2).map(({ valeurs }) => valeurs[0]), [null, 0]);
    assert.doesNotMatch(JSON.stringify(historique), /hwmon1|donneePrivee/);
    const etat = await (await a('notifications')).json();
    assert.deepEqual(etat.alias, ['nexus']);
    assert.doesNotMatch(JSON.stringify(etat), /chemin-prive/);
    assert.equal(existsSync(join(dossier, 'supervision.heartbeat.json')), false, 'le premier delta CPU est indisponible');
  } finally {
    await app.supervision?.arreter();
    app.admin.close(); app.admin.closeAllConnections();
  }
});

test('le cycle écrit un heartbeat sain et livre les bilans au salon de chaque créneau', async (t) => {
  const dossier = donnees(t);
  let date = Date.parse('2026-11-23T06:55:00Z');
  const URL_MATIN = 'https://discord.com/api/webhooks/123456789012345678/jeton_factice_matin_supervision';
  const URL_SOIR = 'https://discord.com/api/webhooks/123456789012345679/jeton_factice_soir_supervision';
  const envois = [];
  const app = creerApplication({
    dossierDonnees: dossier, role: 'prive', journal() {}, horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ cpu: 20, memoire: 25, temperature: 60 }),
    appelerSupervision: async (adresse, options) => {
      envois.push([adresse, JSON.parse(options.body instanceof FormData ? options.body.get('payload_json') : options.body).content]);
      return Response.json({ id: 'confirmation-factice' });
    },
    env: { SUPERVISION_ACTIVE: '1', SUPERVISION_WEBHOOK_TEST_MATIN: URL_MATIN, SUPERVISION_WEBHOOK_TEST_SOIR: URL_SOIR },
  });
  const admin = await ecouter(app.admin);
  try {
    const session = app.auth.creerSession();
    const headers = { cookie: app.auth.nomCookie + '=' + session.jeton };
    const etat = async () => (await fetch(admin + route + 'notifications', { headers })).json();
    await app.supervision.relever();
    assert.deepEqual(JSON.parse(readFileSync(join(dossier, 'supervision.heartbeat.json'), 'utf8')), { date });
    assert.equal((await etat()).dernierEnvoi, null);

    const disposition = structuredClone(app.stockage.lire());
    disposition.reglages.supervision.bilan08 = { active: true, alias: 'test-matin' };
    disposition.reglages.supervision.bilan21 = { active: true, alias: 'test-soir' };
    assert.equal(app.stockage.ecrire(disposition).ok, true);
    date += PAS;
    await app.supervision.relever();
    assert.equal(envois[0]?.[0], URL_MATIN + '?wait=true');
    assert.match(envois[0][1], /08:00/);
    assert.equal((await etat()).dernierEnvoi, date);

    date = Date.parse('2026-11-23T20:00:00Z');
    await app.supervision.relever();
    assert.equal(envois[1]?.[0], URL_SOIR + '?wait=true');
    assert.match(envois[1][1], /21:00/);
    assert.equal(envois.length, 2, 'les températures restent désactivées par défaut');
    const status = await etat();
    assert.equal(status.enAttente, 0);
    assert.equal(status.dernierEnvoi, date);
    assert.doesNotMatch(JSON.stringify(status), /discord\.com|jeton_factice/);
  } finally {
    await app.supervision.arreter();
    app.admin.close(); app.admin.closeAllConnections();
  }
});

test('même avec la variable active, le rôle public ne démarre pas de collecte', async (t) => {
  const dossier = donnees(t);
  const app = creerApplication({
    dossierDonnees: dossier, role: 'public', env: { SUPERVISION_ACTIVE: '1' },
    mesurerSupervision: () => { throw new Error('Ne doit jamais être appelée'); }, journal() {},
  });
  const publique = await ecouter(app.publique);
  try {
    assert.equal(app.supervision, null);
    assert.equal((await fetch(publique + route + 'notifications')).status, 404);
    assert.equal(existsSync(join(dossier, 'supervision.sqlite')), false);
  } finally {
    app.publique.close(); app.publique.closeAllConnections();
  }
});

test('séries physiques : limite, relevés historiques inchangés et détail des débits agrégés', async (t) => {
  const { lireCourbe } = await import('../server/notifications.js');
  const { mesuresValides } = await import('../server/supervision/index.js');
  const { DatabaseSync } = await import('node:sqlite');
  const fichier = join(donnees(t), 'supervision.sqlite');
  const stockage = ouvrirStockage(fichier);
  const date = Date.UTC(2026, 10, 24, 12, 15);
  const disques = Array.from({ length: 13 }, (_, i) => ({ dev: 'nvme' + i + 'n1', nom: 'Disque ' + i }));
  const valeurs = Object.fromEntries(disques.flatMap(({ dev }) =>
    [['dl_' + dev, 512], ['de_' + dev, 1024], ['t_' + dev, 40]]));
  const valide = mesuresValides({ ...valeurs, 't_sda/../': 25, t_md0: 20, t_sda: 500 });
  assert.equal(valide.t_nvme0n1, 40);
  assert.equal(valide.t_nvme12n1, undefined);
  assert.equal(valide['t_sda/../'], undefined);
  assert.equal(valide.t_md0, undefined);
  assert.equal(mesuresValides({ t_sda: 500, de_sda: -1 }).t_sda, null);
  assert.equal(mesuresValides({ t_sda: 500, de_sda: -1 }).de_sda, null);
  assert.ok(JSON.stringify(valide).length <= 4096);
  stockage.ajouter(date - 3 * PAS, { temperature: 48, disqueLecture: 900 });
  stockage.ajouter(date - 2 * PAS, mesuresValides({ dl_nvme0n1: 500, de_nvme0n1: 1000, t_nvme0n1: 40, temperature: 52 }));
  stockage.ajouter(date - PAS, mesuresValides({ dl_nvme0n1: 1000, de_nvme0n1: 2000, t_nvme0n1: 42 }));
  stockage.ajouter(date, mesuresValides({ dl_nvme0n1: 2000 }));
  stockage.fermer();
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    const ancien = lireCourbe(db, 'disques', '24h', date);
    assert.deepEqual(ancien.points.at(-4).valeurs, [900, null]);
    const journalier = lireCourbe(db, 'disques', '24h', date, disques);
    assert.equal(journalier.series.length, 12);
    assert.equal(journalier.series[0].nom, 'Disque 0');
    assert.equal(journalier.series[0].id, disques[0].dev);
    assert.ok(journalier.points.at(-4).valeurs.every((v) => v === null));
    assert.deepEqual(journalier.points.at(-2).details[0], { lecture: 1000, ecriture: 2000 });
    assert.equal(journalier.points.at(-1).valeurs[0], null);
    assert.ok(journalier.points.every((p) => p.valeurs[1] === null));
    const semaine = lireCourbe(db, 'disques', '7j', date, disques);
    assert.equal(semaine.points.at(-1).valeurs[0], 2250);
    assert.deepEqual(semaine.points.at(-1).details[0], { lecture: 750, ecriture: 1500 });
    const temperatures = lireCourbe(db, 'temperatures', '24h', date, disques);
    assert.equal(temperatures.series.length, 12);
    assert.equal(temperatures.points.at(-4).valeurs.at(-1), 48);   // le processeur est la dernière série : les disques gardent les mêmes positions que dans le widget Disques
    assert.equal(temperatures.points.at(-2).valeurs[0], 42);
  } finally {
    db.close();
  }
});
