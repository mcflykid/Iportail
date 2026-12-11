// Exerce les portes du registre sur un paquet fictif et sur chacun des paquets livrés.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as registre from '../server/prive/modules.js';
import * as navigateur from '../web/public/modules-apps.js';
import { variantesDuWidget, configPourVariante } from '../web/public/variantes-widgets.js';
import { appsNativesVisibles } from '../web/public/affichage.js';
import { creerFournisseursRecherche } from '../server/recherche-routes.js';
import { valider, projectionPublique } from '../server/disposition.js';
import { widgetsPosesPublics } from '../server/vitrine.js';
import { createServer } from 'node:http';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import dispositionDefaut from '../data/disposition.defaut.json' with { type: 'json' };
import paquet from '../package.json' with { type: 'json' };

function dossier(t) {
  const d = mkdtempSync(join(tmpdir(), 'contrat-app-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}
function ajouter(d, id, declaration = {}, fichiers = {}) {
  const racine = join(d, id);
  mkdirSync(join(racine, 'portail/widgets'), { recursive: true });
  for (const [nom, contenu] of Object.entries(fichiers)) writeFileSync(join(racine, nom), contenu);
  writeFileSync(join(racine, 'manifest.json'), JSON.stringify({ id, contrat: 1, nom: id, portee: 'publique', ...declaration }));
}
const charger = (racine, options = {}) => registre.creerModules({ racine, env: {}, journal() {}, versionPortail: '1.10.0', ...options });

test('le minimum du portail borne le chargement privé, public et unitaire avant exécution', t => {
  const d = dossier(t);
  for (const [id, iportailMin] of [['avant', '1.9.9'], ['egal', '1.10.0'], ['apres', '1.10.1'], ['illisible', 'inconnu']]) {
    ajouter(d, id, { iportailMin });
  }
  for (const publicSeulement of [false, true]) assert.deepEqual([...charger(d, { publicSeulement }).keys()].sort(), ['avant', 'egal']);
  const meta = registre.lireManifestesModules(d).get('apres');
  assert.equal(registre.creerModule('apres', meta, { racine: d, versionPortail: '1.10.0', journal() {} }), null);
});

test('la bibliothèque découvre un écran par son manifeste et respecte le retrait', t => {
  const d = dossier(t);
  ajouter(d, 'exemple', { interface: {}, ressources: ['icone.png'] }, {
    'portail/exemple.js': '', 'portail/exemple.css': '', 'portail/icone.png': '',
  });
  const actifs = charger(d);
  const interfaces = registre.interfacesDesModules(actifs, ['exemple']);
  assert.equal(interfaces.exemple.script, '/app/modules/exemple/exemple.js');
  assert.equal(interfaces.exemple.feuille, '/app/modules/exemple/exemple.css');
  navigateur.definirInterfacesModules(interfaces);
  navigateur.definirModules(['exemple']);
  assert.ok(appsNativesVisibles().some(([id]) => id === 'systeme:exemple'));
  navigateur.definirModules([]);
  assert.ok(!appsNativesVisibles().some(([id]) => id === 'systeme:exemple'));
  navigateur.definirInterfacesModules({});
});

test('une ressource déclarée reste un fichier du portail de son module', t => {
  const d = dossier(t);
  ajouter(d, 'voisin', {}, { 'portail/image.png': '' });
  for (const [id, chemin] of [['parent', '../manifest.json'], ['serveur', 'module.mjs'], ['absent', 'absent.png'], ['lien', 'image.png']]) {
    ajouter(d, id, { ressources: [chemin] });
  }
  symlinkSync(join(d, 'voisin/portail/image.png'), join(d, 'lien/portail/image.png'));
  assert.deepEqual([...charger(d).keys()], ['voisin']);
});

test('un type de placement ambigu ne charge aucun des deux scripts', t => {
  const d = dossier(t);
  for (const id of ['alpha', 'beta']) ajouter(d, id, { widgets: [{ id, alias: ['commun'] }] }, { ['portail/widgets/' + id + '.js']: '' });
  const groupes = charger(d);
  const widgets = registre.widgetsDesModules(groupes, ['alpha', 'beta']);
  assert.equal(registre.widgetsDesModules(groupes, ['alpha']).commun, undefined);
  assert.equal(widgets.commun, undefined);
  assert.equal(widgets.alpha.module, 'alpha');
  assert.equal(widgets.beta.module, 'beta');
});

test('la recherche appelle la source paresseuse avec la seule capacité de lecture prévue', async t => {
  const d = dossier(t);
  ajouter(d, 'exemple', { recherche: { type: 'Note' } }, { 'sources.mjs': 'export const rechercher = (q, { ouvrir }) => ouvrir(q);' });
  const modules = charger(d, { lectures: { exemple: q => ['lu ' + q] } });
  const fournisseur = creerFournisseursRecherche({ modules }).exemple('Note');
  assert.deepEqual(await fournisseur.chercher('ici'), ['lu ici']);
});

test('chaque paquet livré peut être retiré et les autres restent disponibles', async t => {
  const d = dossier(t);
  const racines = ['modules', 'distribution'].map(nom => join(import.meta.dirname, '..', nom));
  const ids = racines.flatMap(racine => readdirSync(racine).filter(id => existsSync(join(racine, id, 'manifest.json')))).sort();
  const manifestes = new Map(racines.flatMap(racine => [...registre.lireManifestesModules(racine)]));
  for (const retire of ['', ...ids]) {
    const actifs = charger(racines[0], { manifestes, versionPortail: paquet.version, env: { MODULES_DESACTIVES: retire }, dossierDonnees: d });
    try {
      assert.deepEqual([...actifs.keys()].sort(), ids.filter(id => id !== retire), retire);
      const widgets = registre.widgetsDesModules(manifestes, actifs.keys());
      assert.ok(Object.values(widgets).every(w => w.module !== retire));
      for (const { module, script, feuille } of new Set(Object.values(widgets))) {
        const base = '/app/modules/' + module + '/';
        for (const url of [script, feuille].filter(Boolean)) {
          const serveur = createServer((req, res) => actifs.get(module).servirInterface(req, res, url.slice(base.length)));
          assert.equal((await viaMemoire(serveur, url, { method: 'HEAD' })).statut, 200, url);
        }
      }
      const visiteur = creerApplication({ role: 'public', dossierDonnees: d, env: { MODULES_DESACTIVES: retire }, journal() {} }).publique;
      const publication = await viaMemoire(visiteur, '/api/modules/actualites?vue=app');
      if (retire === 'actualites') {
        assert.equal(publication.statut, 404);
        const horloge = await viaMemoire(visiteur, '/app/modules/horloge/horloge.js');
        assert.equal(horloge.statut, 200);
        assert.match(horloge.corps.toString(), /export function ouvrirApp/);
      } else {
        assert.equal(publication.statut, 200);
        assert.ok(JSON.parse(publication.corps).articles.length > 0);
      }
      for (const [id, m] of actifs) {
        const entree = readdirSync(join(m.dossier, 'portail')).find(nom => nom.endsWith('.js'));
        const serveur = createServer((req, res) => m.servirInterface(req, res, entree));
        assert.equal((await viaMemoire(serveur, '/' + entree, { method: 'HEAD' })).statut, 200, id);
        assert.equal(typeof m.servirInterface, 'function', id);
        if (m.recherche) assert.equal(typeof (await m.chargerSources()).rechercher, 'function', id);
      }
    } finally { await Promise.all([...actifs.values()].map(m => m.arreter?.())); }
  }
});

test('le retrait physique de chaque paquet libère ses ressources et la remise en place le recharge', async t => {
  const d = dossier(t), projet = join(import.meta.dirname, '..');
  const racines = ['modules', 'distribution'].map(nom => join(d, nom));
  for (const nom of ['modules', 'distribution']) cpSync(join(projet, nom), join(d, nom), { recursive: true });
  for (const nom of ['server', 'web', 'package.json']) symlinkSync(join(projet, nom), join(d, nom));
  const inventaire = () => new Map(racines.flatMap(racine => [...registre.lireManifestesModules(racine)]));
  const livres = inventaire(), attente = join(d, 'absent');
  const chargerPresents = () => charger(racines[0], { manifestes: inventaire(), versionPortail: paquet.version, dossierDonnees: d });
  for (const [id, meta] of livres) {
    renameSync(meta.dossier, attente);
    try {
      const actifs = chargerPresents();
      try {
        assert.deepEqual([...actifs.keys()].sort(), [...livres.keys()].filter(present => present !== id).sort(), id);
        assert.ok(!Object.values(registre.widgetsDesModules(actifs, actifs.keys())).some(w => w.module === id));
        assert.ok(!Object.hasOwn(registre.interfacesDesModules(actifs, [...actifs.keys()]), id));
      } finally { await Promise.all([...actifs.values()].map(m => m.arreter?.())); }
    } finally { renameSync(attente, meta.dossier); }
    const revenu = registre.creerModule(id, inventaire().get(id), { racine: racines[0], versionPortail: paquet.version,
      env: {}, dossierDonnees: d, journal() {} });
    assert.ok(revenu?.servirInterface, id);
    await revenu.arreter?.();
  }
});

test('les formats et variantes du manifeste gouvernent le placement, la projection et la réactivation', t => {
  const d = dossier(t);
  ajouter(d, 'exemple', { widgets: [{ id: 'mesure', nom: 'Mesure', formats: [[2, 2]],
    variantes: [{ id: 'courbe', nom: 'Courbe', formats: [[4, 2]] }] }] }, { 'portail/widgets/mesure.js': '' });
  const manifestes = registre.lireManifestesModules(d);
  const brut = structuredClone(dispositionDefaut);
  brut.pages = [{ id: 'essai', elements: [{ id: 'fiche', type: 'widget', col: 0, lig: 0, w: 4, h: 2 }] }];
  brut.dock = ['reglages'];
  brut.widgets = { fiche: { type: 'mesure', label: 'Mesure fictive', config: { variante: 'courbe' } } };
  const actif = valider(brut, { manifestes });
  assert.equal(actif.ok, true, actif.erreurs?.join(', '));
  assert.equal(projectionPublique(actif.disposition, new Set(['exemple']), manifestes).widgets.fiche.config.variante, 'courbe');
  assert.equal(projectionPublique(actif.disposition, new Set()).widgets.fiche, undefined);
  assert.equal(projectionPublique(actif.disposition, new Set(['exemple']), new Map()).widgets.fiche, undefined);
  const apres = valider(actif.disposition, { manifestes: new Map(), lectureHistorique: true });
  assert.deepEqual(apres.disposition?.widgets.fiche, actif.disposition.widgets.fiche);
  assert.deepEqual(valider(apres.disposition, { manifestes }).disposition.widgets.fiche, actif.disposition.widgets.fiche);
  brut.pages[0].elements[0].w = 2;
  assert.equal(valider(brut, { manifestes }).ok, false);
  brut.widgets.fiche.config.variante = 'inconnue';
  assert.equal(valider(brut, { manifestes }).ok, false);
});

test('la lecture publique déclarée passe par sources.mjs et se retire avec son module', async t => {
  const d = dossier(t);
  ajouter(d, 'exemple', { lecturePublique: true }, {
    'sources.mjs': 'export const lirePublique = ({ chemin }) => chemin === "/etat" ? { valeur: 7 } : null;',
    'module.mjs': 'throw new Error("Chargement privé inattendu");',
  });
  const ouvrir = retire => creerApplication({ role: 'public', racineModules: d, env: { MODULES_DESACTIVES: retire },
    dossierDonnees: dossier(t), fichierDefaut: join(import.meta.dirname, '../data/disposition.defaut.json'), journal() {} });
  const app = ouvrir('').publique;
  const chemin = '/api/modules/exemple/etat';
  assert.deepEqual(JSON.parse((await viaMemoire(app, chemin)).corps), { valeur: 7 });
  const tete = await viaMemoire(app, chemin, { method: 'HEAD' });
  assert.equal(tete.statut, 200);
  assert.equal(tete.corps.length, 0);
  assert.equal((await viaMemoire(app, chemin, { method: 'POST' })).statut, 405);
  assert.equal((await viaMemoire(ouvrir('exemple').publique, chemin)).statut, 404);
});

test('la galerie et le menu proposent la même variante déclarée que le serveur', () => {
  const declaration = { module: 'exemple', script: '/app/modules/exemple/widgets/mesure.js', id: 'mesure', nom: 'Mesure', formats: [[2, 2]],
    variantes: [{ id: 'courbe', nom: 'Courbe', formats: [[4, 2]] }] };
  navigateur.definirWidgetsModules({ mesure: declaration, ancien: declaration });
  navigateur.definirModules(['exemple']);
  const w = { type: 'mesure', config: {} };
  assert.deepEqual(navigateur.widgetsDeGalerie().map(m => m.id), ['mesure']);
  assert.deepEqual(variantesDuWidget(w).options.map(o => o.id), ['', 'courbe']);
  assert.deepEqual(configPourVariante(w, 'courbe'), { type: 'mesure', config: { variante: 'courbe' } });
  navigateur.definirModules([]);
  assert.deepEqual(navigateur.widgetsDeGalerie(), []);
  navigateur.definirWidgetsModules({});
});

test('une recherche terminée après désactivation ne rend aucun contenu', async () => {
  const attente = Promise.withResolvers();
  const modules = new Map([['exemple', { chargerSources: async () => ({ rechercher: () => attente.promise }) }]]);
  const reponse = creerFournisseursRecherche({ modules }).exemple('Note').chercher('texte');
  await Promise.resolve();
  modules.delete('exemple');
  attente.resolve(['ancien']);
  assert.deepEqual(await reponse, []);
});

test('la notification est liée à une instance active et à son type déclaré', t => {
  const d = dossier(t), recus = [];
  ajouter(d, 'exemple', { notifications: [{ type: 'publie', libelle: 'Publié', destination: 'exemple', detail: null }] },
    { 'module.mjs': 'export const creerModule = ({ notifier }) => ({ signaler: notifier });' });
  let modules;
  const contexte = { notifier: evenement => recus.push(evenement), instanceActive: (id, m) => modules?.get(id) === m };
  modules = charger(d, contexte);
  const instance = modules.get('exemple');
  assert.equal(instance.signaler('publie'), true);
  assert.equal(recus[0].module, 'exemple');
  assert.equal(instance.signaler('autre'), false);
  modules.delete('exemple');
  assert.equal(instance.signaler('publie'), false);
  assert.equal(recus.length, 1);
});

test('un lien de paquet ne charge aucune entrée serveur ou source extérieure', t => {
  const d = dossier(t);
  ajouter(d, 'exemple', {});
  ajouter(d, 'voisin', {}, { 'module.mjs': 'export const provenance = "voisin";', 'sources.mjs': 'export const lire = () => null;' });
  for (const nom of ['module.mjs', 'sources.mjs']) symlinkSync(join(d, 'voisin', nom), join(d, 'exemple', nom));
  assert.equal(charger(d).has('exemple'), false);
});

test('les widgets déclarés ne peuvent pas emprunter la source privée d’une vitrine historique', () => {
  const d = { pages: [{ elements: [{ id: 'carte', type: 'widget' }, { id: 'groupe', type: 'pile' }] }],
    piles: { groupe: { widgets: ['carte'] } }, widgets: { carte: { type: 'prive-machines', module: 'exemple', config: {} } } };
  assert.deepEqual([...widgetsPosesPublics(d)], []);
});

test('la galerie refuse tout script extérieur au dossier de widgets déclaré', () => {
  navigateur.definirModules(['exemple']);
  navigateur.definirWidgetsModules({ mesure: { module: 'exemple', script: '/app/modules/voisin/widgets/mesure.js' } });
  assert.equal(navigateur.widgetDuModule('mesure'), null);
});

test('une nouvelle app sans dessin de secours produit un bouton accessible dans le dock', async t => {
  const { iconeSysteme } = await import('../web/public/affichage.js');
  const element = () => ({ attrs: {}, append() {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {} });
  globalThis.document = { createElement: element, createElementNS: element };
  t.after(() => { delete globalThis.document; navigateur.definirInterfacesModules({}); });
  navigateur.definirInterfacesModules({ exemple: { script: '/app/modules/exemple/exemple.js', label: 'Exemple' } });
  assert.equal(iconeSysteme('exemple', { dansDock: true }).attrs['aria-label'], 'Exemple');
});

test('les écrans à ouverture standard annoncent le même nom et leur vrai point d’entrée', () => {
  const ms = registre.lireManifestesModules('modules');
  for (const [id, label] of Object.entries({ airvpn: 'AirVPN', notifications: 'Notifications', appstore: 'App Store', calendrier: 'Calendrier', meteo: 'Météo', horloge: 'Horloge' })) {
    const ui = registre.interfacesDesModules(ms, [id])[id];
    assert.equal(ui?.label, label);
    assert.equal(ui.script, '/app/modules/' + id + '/' + id + '.js');
  }
});

test('la recherche ne reçoit que le lecteur de son instance', async () => {
  const modules = new Map([['exemple', { chargerSources: () => ({ rechercher: (_q, { ouvrir }) => ouvrir?.() ?? [] }) }]]);
  const r = creerFournisseursRecherche({ modules, services: { exemple: () => ['hors contrat'] } });
  assert.deepEqual(await r.exemple('Article').chercher('texte'), []);
});

test('les ressources symboliques sont exclues de la découverte et de l’empreinte', async t => {
  const d = dossier(t), hors = dossier(t);
  ajouter(d, 'exemple', { widgets: [{ id: 'horloge' }] });
  mkdirSync(join(d, 'lien'));
  symlinkSync(hors, join(d, 'lien', 'portail'));
  symlinkSync(join(hors, 'absent.js'), join(d, 'exemple/portail/widgets/horloge.js'));
  assert.deepEqual(registre.dossiersInterfaces(d), [join(d, 'exemple/portail')]);
  const { empreinteDossiers } = await import('../server/statique.js');
  assert.match(empreinteDossiers(registre.dossiersInterfaces(d)), /^[a-f0-9]{10}$/);
  writeFileSync(join(hors, 'absent.js'), 'export const exemple = true');
  assert.deepEqual(registre.lireManifestesModules(d).get('exemple').widgets, []);
});

test('un alias réattribué ne transfère jamais un placement historique au nouveau module', async () => {
  const { lirePlacementModule } = await import('../server/prive/widgets-modules.js');
  const w = { type: 'carte', module: 'precedent', label: 'Carte', config: { variante: 'petit' } };
  const nouveau = { module: 'nouveau', formats: [[2, 2]], variantes: [] };
  assert.deepEqual(lirePlacementModule(w, 'Carte', nouveau, w, false), w);
  assert.equal(lirePlacementModule(w, 'Carte', nouveau, null, false), null);
  const { widgetDeModule } = await import('../web/public/widgets-modules.js');
  navigateur.definirModules(['nouveau']);
  assert.equal(widgetDeModule('nouveau', '/inutilise.js', '')(w), null);
});

test('l’écran et le widget réutilisent la même adresse versionnée pour leur feuille', async t => {
  const adresses = [];
  const ancien = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    querySelector(selecteur) { adresses.push(selecteur); return { sheet: {} }; },
  } });
  t.after(() => ancien ? Object.defineProperty(globalThis, 'document', ancien) : Reflect.deleteProperty(globalThis, 'document'));
  const { chargerFeuilleModule, chargerFeuille } = await import('../web/public/feuilles.js?v=exemple');
  await chargerFeuilleModule('exemple');
  await chargerFeuille('/app/modules/exemple/exemple.css?v=exemple');
  assert.deepEqual(adresses, Array(2).fill('link[href="/app/modules/exemple/exemple.css?v=exemple"]'));
});

test('réactiver aussitôt une app ne publie pas une lecture commencée avant son retrait', async t => {
  const d = dossier(t), donnees = dossier(t);
  ajouter(d, 'exemple', { recherche: { type: 'Article' } });
  const actifs = charger(d), m = actifs.get('exemple');
  const debut = Promise.withResolvers(), fin = Promise.withResolvers();
  m.chargerSources = async () => ({ async rechercher(_q, { signal }) { debut.resolve(signal); return fin.promise; } });
  const { creerCatalogueApps } = await import('../server/prive/catalogue-apps.js');
  const catalogue = creerCatalogueApps({ dossierDonnees: donnees, racineModules: d, modules: actifs,
    manifestes: registre.lireManifestesModules(d), distribution: new Map(), creerInstance: () => m });
  const r = creerFournisseursRecherche({ modules: actifs }).exemple('Article').chercher('texte');
  const signal = await debut.promise;
  assert.equal((await catalogue.desactiver('exemple')).ok, true);
  assert.equal((await catalogue.activer('exemple')).ok, true);
  fin.resolve(['ancienne lecture']);
  assert.deepEqual(await r, []);
  assert.equal(signal.aborted, true);
});

test('le chargeur du portail ne résout que les scripts appartenant au paquet demandé', async () => {
  const { cheminScriptModuleValide } = await import('../web/public/chargement-modules.js');
  assert.equal(cheminScriptModuleValide('exemple', '/app/modules/exemple/exemple.js'), true);
  assert.equal(cheminScriptModuleValide('exemple', '/app/modules/exemple/widgets/carte.js'), true);
  for (const chemin of ['/app/modules/voisin/exemple.js', '/app/modules/exemple/../voisin/exemple.js',
    '/app/modules/exemple/tests/test.js', '/app/modules/exemple/carte.js?version=1', '/app/modules/exemple/.cache.js']) {
    assert.equal(cheminScriptModuleValide('exemple', chemin), false);
  }
  assert.equal(cheminScriptModuleValide('exemple/../voisin', '/app/modules/exemple/../voisin/a.js'), false);
});

test('un nouveau modèle de placement ne prend pas le nom ou l’alias d’un widget historique', t => {
  const d = dossier(t);
  ajouter(d, 'exemple', { widgets: [{ id: 'carte', nom: 'Carte', formats: [[2, 2]], alias: ['prive-machines'] }] },
    { 'portail/widgets/carte.js': '' });
  ajouter(d, 'voisin', { widgets: [{ id: 'vitrine', nom: 'Carte', formats: [[2, 2]] }] },
    { 'portail/widgets/vitrine.js': '' });
  ajouter(d, 'autre');
  assert.deepEqual([...charger(d).keys()], ['autre']);
});

test('une publication conserve son alias de lecture et borne ses images GET et HEAD', async t => {
  const d = dossier(t);
  ajouter(d, 'exemple', { lecturePublique: true, aliasLecturePublique: true }, {
    'sources.mjs': 'export const lirePublique = () => ({ fiche: 7 }); export const lireImagePublique = ({ id }) => ({ type: id[0] === "a" ? "image/png" : "text/html", octets: Buffer.from("89504e470d0a1a0a00000000","hex") });',
  });
  const app = creerApplication({ role: 'public', racineModules: d, env: {}, dossierDonnees: dossier(t), journal() {} }).publique;
  for (const base of ['/api/modules/exemple', '/api/exemple']) {
    assert.deepEqual(JSON.parse((await viaMemoire(app, base)).corps), { fiche: 7 });
    const url = base + '/image/' + 'a'.repeat(24);
    const image = await viaMemoire(app, url);
    assert.deepEqual(image.corps, Buffer.from('89504e470d0a1a0a00000000', 'hex'));
    assert.equal(image.entetes['content-type'], 'image/png');
    const tete = await viaMemoire(app, url, { method: 'HEAD' });
    assert.equal(tete.entetes['content-length'], '12');
    assert.equal(tete.corps.length, 0);
    assert.equal((await viaMemoire(app, base + '/image/' + 'b'.repeat(24))).statut, 404);
    assert.equal((await viaMemoire(app, url, { method: 'POST' })).statut, 405);
  }
});
