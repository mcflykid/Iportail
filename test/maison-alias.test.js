import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAliasDepuisRegistre, lireAliasLumieres } from '../server/prive/sources/maison-alias.js';
import { identifiantMaison, creerEnergieMaison } from '../server/prive/sources/energie-maison.js';
import { sauvegarderVolume, restaurerVolume } from '../server/stockage/sauvegarde-volume.js';
import { creerGroupesMaison } from '../server/prive/sources/lumieres.js';

test('les alias hors ligne ne retiennent que les identités AiDot univoques', () => {
  const alias = creerAliasDepuisRegistre({ data: { entities: [
    { entity_id: 'light.lampe_salon', platform: 'aidot', unique_id: 'ampoule-01' },
    { entity_id: 'light.autre', platform: 'aidot', unique_id: 'ampoule-01' },
    { entity_id: 'light.ambigue', platform: 'aidot', unique_id: 'un', disabled_by: null },
    { entity_id: 'light.ambigue', platform: 'aidot', unique_id: 'deux' },
    { entity_id: 'light.hue', platform: 'hue', unique_id: 'resource-uuid' },
    { entity_id: 'sensor.inutile', platform: 'aidot', unique_id: 'capteur' },
  ] } });
  assert.deepEqual(alias, {});
});

test('un groupe historique light.* est conservé seulement avec un alias explicite', () => {
  const lampes = [
    { id: 'aidot:ampoule-01', nom: 'Lampe 1', piece: 'Salon', etat: 'on', luminosite: 65, capacites: { luminosite: true } },
    { id: 'hue:01234567-89ab-cdef-0123-456789abcdef', nom: 'Lampe 2', piece: 'Salon', etat: 'off', luminosite: null, capacites: { luminosite: true } },
  ];
  const groupes = [{ slug: 'paire', nom: 'Paire', piece: 'Salon', membres: ['light.lampe_salon', lampes[1].id] }];
  assert.equal(creerGroupesMaison(lampes, groupes).length, 2);
  const resultat = creerGroupesMaison(lampes, groupes, { 'light.lampe_salon': lampes[0].id });
  assert.equal(resultat.length, 3);
  assert.equal(resultat.at(-1).id, 'groupe:paire');
});

test('l’historique de lampe suit son identité native sans perdre les jours déjà cumulés', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-alias-maison-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const maintenant = Date.parse('2026-11-27T12:00:00Z'), natif = 'aidot:ampoule-01', ancien = 'light.lampe_salon';
  await mkdir(join(dossier, 'maison'), { recursive: true });
  await writeFile(join(dossier, 'maison', 'alias-lumieres.json'), JSON.stringify({
    version: 1, aliases: { [ancien]: natif },
  }));
  await writeFile(join(dossier, 'maison', 'allumage.json'), JSON.stringify({
    version: 1, amorce: true,
    lampes: { [identifiantMaison(ancien)]: {
      id: identifiantMaison(ancien), nom: 'Lampe 1', derniereVue: maintenant - 60_000,
      jours: { '2026-11-27': { minutes: 20, wh: 3, estimee: true } },
      dernier: { t: maintenant - 60_000, etat: 'on', luminosite: 50 },
    } },
    maison: { jours: {} },
  }));
  const source = creerEnergieMaison({
    dossier, horloge: () => maintenant, lireLampes: async () => [{ id: natif, nom: 'Lampe 1', etat: 'off' }],
  });
  await source.relever();
  const donnees = source.lire();
  assert.equal(donnees.lampes.length, 1);
  assert.deepEqual(donnees.lampes[0].jours.at(-1), { date: '2026-11-27', minutes: 21, wh: 3, estimee: true });
  const sauve = JSON.parse(await readFile(join(dossier, 'maison', 'allumage.json'), 'utf8'));
  assert.ok(sauve.lampes[identifiantMaison(natif)]);
  assert.equal(Object.hasOwn(sauve.lampes, identifiantMaison(ancien)), false);
});

test('alias absents, invalides ou trop longs sont ignorés sans ouvrir de source externe', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-alias-invalide-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  assert.deepEqual(await lireAliasLumieres(dossier), {});
  await mkdir(join(dossier, 'maison'));
  await writeFile(join(dossier, 'maison', 'alias-lumieres.json'), JSON.stringify({
    version: 1, aliases: { 'light.a': 'aidot:un', 'light.b': 'aidot:un', 'light.c': 'light.d' },
  }));
  assert.deepEqual(await lireAliasLumieres(dossier), {});
});

test('la migration des alias vérifie le coffre, retire le JSON et reste idempotente', async (t) => {
  const { migrerAliasLumieres, CLE_ALIAS_LUMIERES } = await import('../server/prive/sources/maison-alias.js');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-alias-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'maison'), { mode: 0o700 });
  const fichier = join(dossier, 'maison', 'alias-lumieres.json');
  const contenu = Buffer.from('{"version":1,"aliases":{"light.lampe_fictive":"aidot:ampoule-fictive"}}\n');
  await writeFile(fichier, contenu, { mode: 0o600 });
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.equal(migrerAliasLumieres(dossier, ouvrir), true);
  await assert.rejects(readFile(fichier), { code: 'ENOENT' });
  assert.deepEqual(Buffer.from(ouvrir().lire(CLE_ALIAS_LUMIERES), 'base64'), contenu);
  const coffre = join(dossier, 'coffre.json');
  const avant = await readFile(coffre);
  assert.equal((await stat(coffre)).mode & 0o777, 0o600);
  assert.ok(!avant.includes('ampoule-fictive'));
  assert.deepEqual(await lireAliasLumieres(dossier, ouvrir()), { 'light.lampe_fictive': 'aidot:ampoule-fictive' });
  // Un arrêt après l’écriture chiffrée et avant le retrait laisse les deux copies. La relance ne réécrit pas le coffre.
  await writeFile(fichier, contenu, { mode: 0o600 });
  assert.equal(migrerAliasLumieres(dossier, ouvrir), true);
  assert.equal(migrerAliasLumieres(dossier, ouvrir), false);
  assert.deepEqual(await readFile(coffre), avant);
  await assert.rejects(readFile(fichier), { code: 'ENOENT' });
});

test('la migration conserve une source liée ou différente du coffre', async (t) => {
  const { migrerAliasLumieres } = await import('../server/prive/sources/maison-alias.js');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-alias-conflit-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'maison'), { mode: 0o700 });
  const fichier = join(dossier, 'maison', 'alias-lumieres.json');
  const autre = join(dossier, 'autre.json');
  const avant = '{"version":1,"aliases":{"light.fictive":"aidot:identite-fictive"}}';
  await writeFile(autre, avant, { mode: 0o600 });
  await symlink(autre, fichier);
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.throws(() => migrerAliasLumieres(dossier, ouvrir), /Source privée invalide/);
  assert.equal(await readFile(fichier, 'utf8'), avant);
  await rm(fichier);
  await writeFile(fichier, avant, { mode: 0o600 });
  assert.equal(migrerAliasLumieres(dossier, ouvrir), true);
  const different = '{"version":1,"aliases":{"light.fictive":"aidot:autre-identite-fictive"}}';
  await writeFile(fichier, different, { mode: 0o600 });
  assert.throws(() => migrerAliasLumieres(dossier, ouvrir), /Conflit/);
  assert.equal(await readFile(fichier, 'utf8'), different);
});

test('la sauvegarde chiffrée antérieure permet à l’ancien lecteur de reprendre les alias', async (t) => {
  const { migrerAliasLumieres } = await import('../server/prive/sources/maison-alias.js');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const parent = await mkdtemp(join(await realpath(tmpdir()), 'iportail-alias-retour-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const volume = join(parent, 'volume');
  const cle = join(parent, 'cle-archive');
  const archives = join(parent, 'archives');
  const archive = join(archives, 'volume.ipbk');
  const image = 'sha256:' + 'a'.repeat(64);
  await mkdir(join(volume, 'maison'), { recursive: true, mode: 0o700 });
  await mkdir(archives, { mode: 0o700 });
  const contenu = Buffer.from('{"version":1,"aliases":{"light.lampe_fictive":"aidot:ampoule-fictive"}}');
  await writeFile(join(volume, 'maison', 'alias-lumieres.json'), contenu, { mode: 0o600 });
  await writeFile(cle, randomBytes(32), { mode: 0o600 });
  await sauvegarderVolume({ volume, cle, archive, image });
  assert.equal(migrerAliasLumieres(volume, () => creerCoffre({ dossier: volume, env: {}, lectureStricte: true })), true);
  const retour = join(parent, 'retour');
  await restaurerVolume({ volume: retour, cle, archive, image });
  assert.deepEqual(await readFile(join(retour, 'maison', 'alias-lumieres.json')), contenu);
  assert.deepEqual(await lireAliasLumieres(retour), { 'light.lampe_fictive': 'aidot:ampoule-fictive' });
});

test('le démarrage privé normal migre les alias avant d’ouvrir l’écoute', { timeout: 8000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-alias-demarrage-'));
  const fichier = join(dossier, 'maison', 'alias-lumieres.json');
  await mkdir(join(dossier, 'maison'), { mode: 0o700 });
  await writeFile(fichier, '{"version":1,"aliases":{"light.fictive":"aidot:ampoule-fictive"}}', { mode: 0o600 });
  const enfant = spawn(process.execPath, ['server/index.js'], {
    env: { ROLE: 'prive', DEV: '1', DATA_DIR: dossier, PORT_ADMIN: '0' },
  });
  const fin = once(enfant, 'close');
  t.after(async () => {
    enfant.kill('SIGTERM');
    await fin;
    await rm(dossier, { recursive: true, force: true });
  });
  enfant.stderr.resume();
  let sortie = '';
  for await (const partie of enfant.stdout) {
    sortie += partie;
    if (sortie.includes('Portail + administration')) break;
  }
  assert.ok(sortie.includes('Portail + administration'));
  assert.ok(!sortie.includes('ampoule-fictive'));
  await assert.rejects(readFile(fichier), { code: 'ENOENT' });
  assert.deepEqual(await lireAliasLumieres(dossier, creerCoffre({ dossier, env: {} })),
    { 'light.fictive': 'aidot:ampoule-fictive' });
});

test('les alias repris sont portables vers un coffre vierge', async (t) => {
  const { migrerAliasLumieres } = await import('../server/prive/sources/maison-alias.js');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const { creerPortabiliteCoffre } = await import('../server/prive/coffre-portable.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-alias-portable-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'maison'), { mode: 0o700 });
  const contenu = '{"version":1,"aliases":{"light.fictive":"aidot:ampoule-fictive"}}';
  await writeFile(join(dossier, 'maison', 'alias-lumieres.json'), contenu, { mode: 0o600 });
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.equal(migrerAliasLumieres(dossier, ouvrir), true);
  const phrase = 'Phrase fictive pour les alias';
  const { archive } = await creerPortabiliteCoffre(ouvrir(), {}).exporter(phrase);
  const cible = join(dossier, 'vierge');
  const coffreCible = creerCoffre({ dossier: cible, env: {} });
  const outil = creerPortabiliteCoffre(coffreCible, {});
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['MAISON_ALIAS_LUMIERES']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.deepEqual(await lireAliasLumieres(cible, coffreCible), { 'light.fictive': 'aidot:ampoule-fictive' });
  assert.ok(!archive.includes('ampoule-fictive'));
});
