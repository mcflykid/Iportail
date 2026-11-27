import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAliasDepuisRegistre, lireAliasLumieres } from '../server/prive/sources/maison-alias.js';
import { identifiantMaison, creerEnergieMaison } from '../server/prive/sources/energie-maison.js';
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
