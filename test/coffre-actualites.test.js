import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ouvrirStockage } from '../modules/actualites/serveur/stockage.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { cheminsDonnees } from '../server/chemins-donnees.js';

const jeton = 'jeton-fictif-actualites-99';
const url = 'https://flux.invalid/exemple.xml?acces=' + jeton;
const phrase = 'Phrase fictive pour les abonnements';

test('la migration des abonnements retire l’URL privée de SQLite et conserve les articles', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'iportail-abonnements-coffre-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dossier = join(parent, 'source');
  const horloge = Date.now;
  const ancien = ouvrirStockage(dossier, horloge);
  ancien.abonner([{ url, titre: 'Flux fictif', categorie: 'Catégorie privée fictive' }]);
  const [source] = ancien.aCollecter();
  ancien.enregistrer(source, { url, etag: null, modifie: null }, [
    { identifiant: 'article-fixture', titre: 'Article fictif', texte: 'Résumé fictif', lien: 'https://exemple.invalid/article', date: horloge() },
  ]);
  ancien.ajouterVue({ nom: 'Ma vue fictive', filtres: { filtre: 'tous', source: source.id } });
  const coffre = creerCoffre({ dossier, env: {} });
  const apres = ouvrirStockage(dossier, horloge, { coffre });
  assert.equal(apres.aCollecter()[0].url, url);
  assert.throws(() => ouvrirStockage(dossier, horloge), /coffre est requis/);
  assert.throws(() => ancien.abonner([{ url, titre: 'Ancien accès', categorie: '' }]), /coffre est requis/);
  assert.equal(apres.lister({}, 10, 0).length, 1);
  assert.equal(apres.lister({}, 10, 0)[0].sourceId, source.id);
  const repertoire = cheminsDonnees(dossier).actualites;
  for (const nom of await readdir(repertoire)) {
    assert.ok(!(await readFile(join(repertoire, nom))).includes(jeton), 'URL privée supprimée du fichier SQLite');
  }
  const { archive } = await creerPortabiliteCoffre(coffre, {}).exporter(phrase);
  const dossierCible = join(parent, 'cible');
  const cible = creerCoffre({ dossier: dossierCible, env: {} });
  const restaure = ouvrirStockage(dossierCible, horloge, { coffre: cible });
  assert.deepEqual(restaure.reglages().sources, []);
  const outil = creerPortabiliteCoffre(cible, { MODULES_DESACTIVES: 'actualites' });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['ACTUALITES_ABONNEMENTS']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.deepEqual(restaure.reglages().sources.map(({ id, url }) => ({ id, url })), [{ id: source.id, url }]);
  assert.equal(restaure.vues()[0].filtres.source, source.id);
  assert.equal(restaure.lister({}, 10, 0).length, 0);
});

test('les nouvelles écritures gardent les URL et les recherches privées dans le coffre', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-abonnements-ecritures-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const coffre = creerCoffre({ dossier, env: {} });
  const base = ouvrirStockage(dossier, Date.now, { coffre });
  const [entrant] = base.abonner([{ url, titre: 'Nouveau flux', categorie: 'Catégorie fictive' }]);
  const vue = base.ajouterVue({ nom: 'Une vue', filtres: { recherche: jeton, source: entrant.id } })[0];
  const destination = 'https://redirection.invalid/flux?acces=' + jeton;
  base.enregistrer(entrant, { url: destination, etag: '"test"', modifie: null }, []);
  const relu = ouvrirStockage(dossier, Date.now, { coffre: creerCoffre({ dossier, env: {} }) });
  assert.equal(relu.candidatsPublics().abonnements[0].destination, destination);
  assert.equal(relu.aCollecter()[0].url, url);
  assert.equal(relu.aCollecter()[0].destination, destination);
  assert.equal(relu.vues()[0].filtres.recherche, jeton);
  relu.renommerVue(vue.id, { nom: 'Vue renommée' });
  assert.equal(relu.vues()[0].nom, 'Vue renommée');
  relu.configurerCategorie('Catégorie fictive', false);
  assert.equal(relu.reglages().sources[0].categorieMasquee, true);
  assert.ok(!(await readFile(cheminsDonnees(dossier).actualitesBase)).includes(jeton));
  relu.supprimer(entrant.id);
  assert.equal(relu.reglages().sources.length, 0);
  assert.equal(relu.abonner([{ url, titre: 'Flux réabonné', categorie: '' }])[0].id, entrant.id);
});

test('une interruption avant validation SQLite laisse une reprise sûre au démarrage suivant', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-abonnements-reprise-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const ancien = ouvrirStockage(dossier, Date.now);
  ancien.abonner([{ url, titre: 'Flux à reprendre', categorie: '' }]);
  const coffre = creerCoffre({ dossier, env: {} });
  const enPanne = { ...coffre, relireValeur: () => undefined };
  assert.throws(() => ouvrirStockage(dossier, Date.now, { coffre: enPanne }), /Configuration Actualités indisponible/);
  assert.ok((await readFile(cheminsDonnees(dossier).actualitesBase)).includes(jeton));
  assert.equal(ancien.aCollecter()[0].url, url);
  const reprise = ouvrirStockage(dossier, Date.now, { coffre: creerCoffre({ dossier, env: {} }) });
  assert.equal(reprise.aCollecter()[0].url, url);
  assert.ok(!(await readFile(cheminsDonnees(dossier).actualitesBase)).includes(jeton));
});

test('le choix « article complet » désactivé suit le coffre ; le choix par défaut ne change pas son encodage (#872)', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'iportail-abonnements-complet-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dossier = join(parent, 'source');
  const coffre = creerCoffre({ dossier, env: {} });
  const base = ouvrirStockage(dossier, Date.now, { coffre });
  const [source] = base.abonner([{ url, titre: 'Flux fictif', categorie: '' }]);
  const lireEtat = () => JSON.parse(Buffer.from(coffre.lire('ACTUALITES_ABONNEMENTS'), 'base64').toString());
  assert.deepEqual(Object.keys(lireEtat().flux[0]).sort(), ['categorie', 'id', 'position', 'suspendu', 'titre', 'url', 'visible']);
  base.configurer(source.id, { visible: true, articleComplet: false });
  assert.equal(lireEtat().flux[0].articleComplet, 0);
  const { archive } = await creerPortabiliteCoffre(coffre, {}).exporter(phrase);
  const dossierCible = join(parent, 'cible');
  const cible = creerCoffre({ dossier: dossierCible, env: {} });
  const restaure = ouvrirStockage(dossierCible, Date.now, { coffre: cible });
  const outil = creerPortabiliteCoffre(cible, { MODULES_DESACTIVES: 'actualites' });
  const plan = await outil.apercu(archive, phrase);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.equal(restaure.reglages().sources[0].articleComplet, false);
  restaure.configurer(source.id, { visible: true, articleComplet: true });
  assert.equal(restaure.reglages().sources[0].articleComplet, true);
  assert.equal(JSON.parse(Buffer.from(cible.lire('ACTUALITES_ABONNEMENTS'), 'base64').toString()).flux[0].articleComplet, undefined);
});
