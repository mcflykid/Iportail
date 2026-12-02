import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { definitions } from '../server/catalogue/definitions.js';
import { cleCoffreBoutique } from '../server/catalogue/services-retires.js';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerBoutique } from '../server/prive/boutique.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

const id = 'connecteur-factice';
const nom = 'PORTAIL_DEFINITIONS_CONNECTEURS';
const origine = 'https://connecteur.example.test';
const phrase = 'Phrase fictive du transfert des connecteurs';
const token = cleCoffreBoutique(id);
const def = { ...definitions.find(d => d.id === 'sonarr'), id, nom: 'Connecteur fictif', adresseParDefaut: origine };
const autorisations = { BOUTIQUE_CONNECTEUR_FACTICE_URL_ORIGINES: origine };

function volume(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-connecteurs-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const coffre = creerCoffre({ dossier, env: {} });
  return { dossier, coffre, ouvrir: () => creerBoutique({ dossier, coffre }) };
}

test('la reprise et le transfert associent le connecteur à son origine exacte', async t => {
  const source = volume(t);
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  const fichier = join(catalogueSources, id + '.json');
  writeFileSync(fichier, JSON.stringify(def), { mode: 0o600 });
  source.coffre.ecrire(token, JSON.stringify({ url: origine, cle: 'cle-factice-connecteur', obsolete: 'valeur-fictive-obsolete' }));
  const boutique = source.ouvrir();
  assert.equal((await boutique.fiche(id)).nom, def.nom);
  assert.ok(source.coffre.lire(nom));
  assert.equal(existsSync(fichier), false);
  assert.doesNotMatch(JSON.stringify(await boutique.fiche(id)), /cle-factice-connecteur/);

  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const cible = volume(t);
  const sansAutorisation = await creerPortabiliteCoffre(cible.coffre, {}).apercu(archive, phrase);
  assert.ok(sansAutorisation.conflits.includes(token));
  const mauvaisPort = creerPortabiliteCoffre(cible.coffre, { BOUTIQUE_CONNECTEUR_FACTICE_URL_ORIGINES: origine + ':444' });
  const refus = await mauvaisPort.apercu(archive, phrase);
  await assert.rejects(mauvaisPort.importer(archive, phrase, refus.empreinte), /conflit/);
  assert.deepEqual(cible.coffre.noms(), []);
  const portable = creerPortabiliteCoffre(cible.coffre, autorisations);
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.ajouts, [token, nom].sort());
  await portable.importer(archive, phrase, plan.empreinte);
  assert.equal((await cible.ouvrir().fiche(id)).nom, def.nom);
  assert.deepEqual(JSON.parse(cible.coffre.lire(token)), { url: origine, cle: 'cle-factice-connecteur' });
  assert.equal(JSON.parse(source.coffre.lire(token)).obsolete, 'valeur-fictive-obsolete');
  assert.deepEqual((await portable.apercu(archive, phrase)).identiques, plan.ajouts);
});

test('la relecture du coffre précède le retrait des fichiers, et un lien reste exclu', async t => {
  const source = volume(t);
  const ailleurs = volume(t);
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  const chemin = join(catalogueSources, id + '.json');
  const fichier = Buffer.from(JSON.stringify(def));
  writeFileSync(chemin, fichier, { mode: 0o600 });
  const lien = join(catalogueSources, 'lien-factice.json');
  const destination = join(ailleurs.dossier, 'fichier.json');
  writeFileSync(destination, JSON.stringify({ ...def, id: 'lien-factice' }), { mode: 0o600 });
  symlinkSync(destination, lien);
  const journaux = [];
  const boutique = creerBoutique({ dossier: source.dossier, journal: message => journaux.push(message),
    coffre: { ...source.coffre, relireReglage: () => undefined },
  });
  assert.deepEqual(readFileSync(chemin), fichier);
  await assert.rejects(boutique.fiche('lien-factice'), { statut: 404 });
  assert.ok(journaux.some(m => m.includes('Reprise des définitions')));
  assert.doesNotMatch(journaux.join('\n'), /connecteur\.example\.test/);
  assert.equal((await source.ouvrir().fiche(id)).nom, def.nom);
  assert.equal(existsSync(chemin), false);
  assert.equal(existsSync(lien), true);
});

test('l’archive seule ne peut écarter la vérification du certificat TLS', async t => {
  const source = volume(t);
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  writeFileSync(join(catalogueSources, id + '.json'), JSON.stringify({ ...def,
    connexion: { ...def.connexion, certificatLocal: true },
  }), { mode: 0o600 });
  source.ouvrir();
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const cible = volume(t);
  const portable = creerPortabiliteCoffre(cible.coffre, autorisations);
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, [nom]);
  await assert.rejects(portable.importer(archive, phrase, plan.empreinte), /conflit/);
});

test('l’aperçu refuse une définition locale différente qui aurait priorité sur celle de l’archive', async t => {
  const source = volume(t);
  const cible = volume(t);
  for (const installation of [source, cible]) {
    const { catalogueSources } = cheminsDonnees(installation.dossier);
    mkdirSync(catalogueSources, { mode: 0o700 });
    const document = installation === source ? def : { ...def, nom: 'Autre définition locale fictive' };
    writeFileSync(join(catalogueSources, id + '.json'), JSON.stringify(document), { mode: 0o600 });
  }
  source.ouvrir();
  source.coffre.ecrire(token, JSON.stringify({ url: origine, cle: 'cle-factice-connecteur' }));
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const portable = creerPortabiliteCoffre(cible.coffre, autorisations);
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, [token, nom].sort());
  await assert.rejects(portable.importer(archive, phrase, plan.empreinte), /conflit/);
  assert.deepEqual(cible.coffre.noms(), []);
});

test('une définition locale ajoutée en cours de service part avec son accès, sans exporter un accès orphelin', async t => {
  const source = volume(t);
  const boutique = source.ouvrir();
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  writeFileSync(join(catalogueSources, id + '.json'), JSON.stringify(def), { mode: 0o600 });
  await boutique.modifierAcces(id, { url: origine, cle: 'cle-factice-connecteur' });
  source.coffre.ecrire(cleCoffreBoutique('orphelin-factice'), JSON.stringify({ url: origine, cle: 'orphelin-factice' }));
  assert.equal(source.coffre.lire(nom), undefined);
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const cible = volume(t);
  const portable = creerPortabiliteCoffre(cible.coffre, autorisations);
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.ajouts, [token, nom].sort());
});

test('la reprise compacte une définition historique mise en forme au-delà de 32 Kio', async t => {
  const source = volume(t);
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  const fichier = join(catalogueSources, id + '.json');
  writeFileSync(fichier, JSON.stringify(def) + ' '.repeat(64 * 1024), { mode: 0o600 });
  assert.equal((await source.ouvrir().fiche(id)).nom, def.nom);
  assert.equal(existsSync(fichier), false);
  assert.ok(source.coffre.lire(nom));
});

test('les définitions transportées complètent celles déjà approuvées, sans les remplacer', async t => {
  const source = volume(t);
  const cible = volume(t);
  const tls = { ...def, connexion: { ...def.connexion, certificatLocal: true } };
  for (const installation of [source, cible]) {
    const { catalogueSources } = cheminsDonnees(installation.dossier);
    mkdirSync(catalogueSources, { mode: 0o700 });
    writeFileSync(join(catalogueSources, id + '.json'), JSON.stringify(tls), { mode: 0o600 });
    if (installation === source) writeFileSync(join(catalogueSources, 'autre-factice.json'),
      JSON.stringify({ ...def, id: 'autre-factice', adresseParDefaut: '' }), { mode: 0o600 });
    installation.ouvrir();
  }
  source.coffre.ecrire(token, JSON.stringify({ url: origine, cle: 'cle-factice-connecteur' }));
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const portable = creerPortabiliteCoffre(cible.coffre, autorisations);
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  await portable.importer(archive, phrase, plan.empreinte);
  assert.ok(await cible.ouvrir().fiche('autre-factice'));
  assert.ok(await cible.ouvrir().fiche(id));
  const relu = await portable.apercu(archive, phrase);
  assert.deepEqual(relu.identiques, plan.ajouts);
});

test('un catalogue trop grand laisse exporter les autres valeurs avec un compte des omissions', async t => {
  const source = volume(t);
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  const { liste, exemple, ...modele } = def;
  for (let i = 0; i < 65; i++) {
    const id = 'mini-factice-' + String(i).padStart(2, '0');
    writeFileSync(join(catalogueSources, id + '.json'), JSON.stringify({ ...modele, id, adresseParDefaut: '' }), { mode: 0o600 });
  }
  source.coffre.ecrire('RADARR_API_KEY', 'cle-radarr-factice');
  source.coffre.ecrire(cleCoffreBoutique('mini-factice-64'), JSON.stringify({ url: origine, cle: 'cle-du-surplus' }));
  const resultat = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  assert.deepEqual(resultat.omissionsConnecteurs, { definitions: 1, acces: 1 });
  const cible = volume(t);
  const portable = creerPortabiliteCoffre(cible.coffre, {});
  const plan = await portable.apercu(resultat.archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.ok(plan.ajouts.includes('RADARR_API_KEY'));
  assert.ok(plan.ajouts.includes(nom));
});

test('l’export refuse une archive au-delà du quota après synthèse des connecteurs locaux', async t => {
  const source = volume(t);
  const { catalogueSources } = cheminsDonnees(source.dossier);
  mkdirSync(catalogueSources, { mode: 0o700 });
  const fichier = join(catalogueSources, id + '.json');
  writeFileSync(fichier, JSON.stringify(def), { mode: 0o600 });
  source.coffre.ecrireLot(Array.from({ length: 200 }, (_, i) => [`RESEAU_NOM_QUOTA${i}_KEY`, 'valeur-fictive-' + i]));
  await assert.rejects(
    () => creerPortabiliteCoffre(source.coffre, {}).exporter(phrase),
    (e) => e.statutCoffre === 400 && /trop d’entrées/i.test(e.message),
  );
  assert.ok(existsSync(fichier), 'la définition locale reste en place');
});
