import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import paquet from '../package.json' with { type: 'json' };
import modele from './exemples/catalogue.json' with { type: 'json' };
import { valider, projectionPublique } from '../server/disposition.js';
import { creerApplication } from './serveur-fixture.mjs';
import { appsRecentes } from '../web/public/bibliotheque.js';

test('les anciennes dispositions gardent leurs comportements après lecture et nouvelle sauvegarde', () => {
  const resultat = valider(modele);
  assert.equal(resultat.ok, true);
  const d = resultat.disposition;
  assert.deepEqual(d.reglages.recherche, { suggestions: 0, recentes: false, apps: true, serveur: true, pages: true });
  assert.deepEqual(d.reglages.multitache, { mode: 'fenetres', doubleClic: false });
  assert.equal(d.reglages.dock.recentes, false);
  assert.equal(d.reglages.accueil.bibliothequeSeulement, false);
  assert.deepEqual(valider(d).disposition, d);
  assert.ok(!Object.hasOwn(projectionPublique(d), 'creditsReglages'));
});

test('chaque préférence est typée et les préférences d’affichage sont projetées', () => {
  const valide = {
    accueil: { bibliothequeSeulement: true },
    dock: { bibliotheque: false, recentes: true, masquer: true },
    icones: { pastillesBibliotheque: false },
    recherche: { suggestions: 8, recentes: true, apps: false, serveur: false, pages: false },
    multitache: { mode: 'plein-ecran', doubleClic: true },
  };
  const suite = (reglages) => valider({ ...modele, reglages: { ...modele.reglages, ...reglages } });
  const resultat = suite(valide);
  assert.equal(resultat.ok, true);
  for (const [groupe, options] of Object.entries(valide)) {
    for (const [cle, valeur] of Object.entries(options)) {
      assert.equal(projectionPublique(resultat.disposition).reglages[groupe][cle], valeur);
      assert.equal(suite({ [groupe]: { [cle]: 'invalide' } }).ok, false, cle);
    }
  }
  for (const recherche of [null, [], { suggestions: -1 }, { suggestions: 9 }, { suggestions: 2.5 }]) {
    assert.equal(suite({ recherche }).ok, false);
  }
});

test('le Dock ignore les apps invisibles, supprimées et déjà épinglées', () => {
  const recentes = ['privee', 'epinglee', 'supprimee', 'b', 'b', 'a', 'c'];
  const autorisees = new Set(['a', 'b', 'c', 'epinglee']);
  assert.deepEqual(appsRecentes(autorisees, ['epinglee'], recentes), ['b', 'a', 'c']);
  assert.deepEqual(appsRecentes(new Set(), [], recentes), []);
});

// Appel du véritable routeur avec un transport mémoire, utilisable sans ouverture de port.
function requete(serveur, url, cookie, method = 'GET') {
  const req = { url, method, headers: { host: 'localhost', ...(cookie && { cookie }) }, socket: { remoteAddress: '127.0.0.1' } };
  const entetes = {};
  return new Promise((resolve, reject) => {
    const res = {
      setHeader(nom, valeur) { entetes[nom.toLowerCase()] = valeur; },
      writeHead(statut, extra) {
        this.statut = statut;
        for (const [nom, valeur] of Object.entries(extra || {})) this.setHeader(nom, valeur);
      },
      end(corps) { resolve({ statut: this.statut, entetes, donnees: corps ? JSON.parse(corps) : null }); },
    };
    serveur.listeners('request')[0](req, res).catch(reject);
  });
}

test('Informations exige un cookie valide et renvoie uniquement les données prévues', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-infos-'));
  const app = creerApplication({ dossierDonnees, role: 'tout',
    env: { DEV: '1', AUTH_DESACTIVEE: '1', IPORTAIL_VERSION_DEVELOPPEMENT: `${paquet.version}-dev.9` }, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  await writeFile(join(dossierDonnees, 'echantillon'), 'octets-fictifs');
  await symlink('/dev/zero', join(dossierDonnees, 'lien-fictif'));
  const chemin = '/admin/api/prive/informations';
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const refus = await requete(app.admin, chemin);
  assert.equal(refus.statut, 401);
  assert.equal(refus.entetes['cache-control'], 'no-store');
  assert.equal((await requete(app.publique, chemin, cookie)).statut, 404);
  assert.equal((await requete(app.admin, chemin, cookie, 'HEAD')).statut, 404);
  const rep = await requete(app.admin, chemin, cookie);
  assert.equal(rep.statut, 200);
  assert.equal(rep.entetes['cache-control'], 'no-store');
  assert.match(rep.entetes['content-security-policy'], /style-src 'self'/);
  assert.equal(rep.donnees.nom, 'Iportail');
  assert.equal(rep.donnees.version, `${paquet.version}-dev.9`);
  assert.equal(rep.donnees.canalVersion, 'Développement');
  assert.equal(rep.donnees.versionDeclaree, paquet.version);
  assert.equal(rep.donnees.versionCompatibilite, paquet.version);
  assert.equal(rep.donnees.pages, modele.pages.length);
  assert.equal(rep.donnees.apps, Object.keys(modele.apps).length);
  assert.equal(rep.donnees.widgets, Object.keys(app.stockage.lire().widgets).length);
  assert.equal(rep.donnees.conteneurs, null);
  assert.equal(rep.donnees.etatConteneurs, 'non_configure');
  assert.ok(rep.donnees.stockage.utilise >= 14 && rep.donnees.stockage.disponible >= 0);
  assert.deepEqual(rep.donnees.credits.map(credit => credit.titre), [
    'Polices DejaVu', 'Icônes et marques', 'Atelier 3D', 'Apple TV et PlayStation', 'Vidéo et disques',
    'Outils de développement', 'Références d’interface',
  ]);
  assert.match(rep.donnees.licencePolices, /Bitstream Vera Fonts Copyright/);
  assert.doesNotMatch(JSON.stringify(rep.donnees), /echantillon|lien-fictif|portail-infos-|octets-fictifs/);
});

test('Informations ignore une métadonnée de build invalide et conserve la version déclarée', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-version-invalide-'));
  const app = creerApplication({ dossierDonnees, role: 'tout',
    env: { DEV: '1', AUTH_DESACTIVEE: '1', IPORTAIL_VERSION_DEVELOPPEMENT: '0.2.41-dev.009' }, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const rep = await requete(app.admin, '/admin/api/prive/informations', cookie);
  assert.equal(rep.statut, 200);
  assert.equal(rep.donnees.version, paquet.version);
  assert.equal(rep.donnees.canalVersion, 'Version de construction inconnue');
  assert.equal(rep.donnees.versionDeclaree, paquet.version);
  assert.equal(rep.donnees.versionCompatibilite, paquet.version);
});

test('Informations marque inconnue une construction sans métadonnées', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-version-sans-metadata-'));
  const app = creerApplication({ dossierDonnees, role: 'tout', env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const rep = await requete(app.admin, '/admin/api/prive/informations', cookie);
  assert.equal(rep.donnees.version, paquet.version);
  assert.equal(rep.donnees.canalVersion, 'Version de construction inconnue');
});

test('Informations ne marque Stable que lorsque le canal est explicitement déclaré', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-version-stable-'));
  const app = creerApplication({ dossierDonnees, role: 'tout',
    env: { DEV: '1', AUTH_DESACTIVEE: '1', IPORTAIL_CANAL: 'stable' }, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const rep = await requete(app.admin, '/admin/api/prive/informations', cookie);
  assert.equal(rep.donnees.version, paquet.version);
  assert.equal(rep.donnees.canalVersion, 'Stable');
});

test('Informations refuse un suffixe dev dont la base ne correspond pas au paquet', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-version-dev-incoherente-'));
  const [major, minor, patch] = paquet.version.split('.').map(Number);
  const app = creerApplication({ dossierDonnees, role: 'tout',
    env: { DEV: '1', AUTH_DESACTIVEE: '1', IPORTAIL_CANAL: 'developpement',
      IPORTAIL_VERSION_DEVELOPPEMENT: `${major}.${minor}.${patch + 1}-dev.9` }, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const rep = await requete(app.admin, '/admin/api/prive/informations', cookie);
  assert.equal(rep.donnees.version, paquet.version);
  assert.equal(rep.donnees.canalVersion, 'Version de construction inconnue');
});

async function canalAffiche(t, env) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-version-canal-'));
  const app = creerApplication({ dossierDonnees, role: 'tout', env: { DEV: '1', AUTH_DESACTIVEE: '1', ...env }, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const { donnees } = await requete(app.admin, '/admin/api/prive/informations', cookie);
  return [donnees.version, donnees.canalVersion];
}

// #680 : l'image grave ces variables, vides par défaut pour une construction locale sans argument.
test('Informations lit les métadonnées gravées dans l’image, variables vides comprises', async (t) => {
  const revision = 'abcdef0123456789abcdef0123456789abcdef01';
  assert.deepEqual(await canalAffiche(t, { IPORTAIL_CANAL: 'stable', IPORTAIL_VERSION_DEVELOPPEMENT: '', IPORTAIL_REVISION: revision }),
    [paquet.version, 'Stable']);
  assert.deepEqual(await canalAffiche(t, { IPORTAIL_CANAL: '', IPORTAIL_VERSION_DEVELOPPEMENT: '', IPORTAIL_REVISION: '' }),
    [paquet.version, 'Version de construction inconnue']);
  assert.deepEqual(await canalAffiche(t, { IPORTAIL_CANAL: 'developpement', IPORTAIL_VERSION_DEVELOPPEMENT: '', IPORTAIL_REVISION: revision }),
    [paquet.version, 'Développement · révision abcdef012345']);
  assert.deepEqual(await canalAffiche(t, { IPORTAIL_CANAL: 'developpement', IPORTAIL_REVISION: 'pas-une-revision' }),
    [paquet.version, 'Version de construction inconnue']);
  // Deux images dev successives au même package.json restent distinguables.
  assert.deepEqual(await canalAffiche(t, { IPORTAIL_CANAL: 'stable', IPORTAIL_VERSION_DEVELOPPEMENT: `${paquet.version}-dev.8` }),
    [`${paquet.version}-dev.8`, 'Développement']);
});

test('les workflows gravent canal, version de développement et révision dans l’image', async () => {
  const lire = (chemin) => readFile(new URL('../' + chemin, import.meta.url), 'utf8');
  const docker = (await lire('Dockerfile')).trimEnd().split('\n');
  // En toute fin de l'étape finale : le numéro qui change n'invalide aucune couche.
  assert.match(docker.at(-2), /^ARG IPORTAIL_CANAL= IPORTAIL_VERSION_DEVELOPPEMENT= IPORTAIL_REVISION=$/);
  assert.match(docker.at(-1), /^ENV IPORTAIL_CANAL=\$IPORTAIL_CANAL IPORTAIL_VERSION_DEVELOPPEMENT=\$IPORTAIL_VERSION_DEVELOPPEMENT IPORTAIL_REVISION=\$IPORTAIL_REVISION$/);
  const dev = await lire('.github/workflows/developpement.yml');
  assert.match(dev, /^            IPORTAIL_CANAL=developpement$/m);
  assert.match(dev, /^            IPORTAIL_VERSION_DEVELOPPEMENT=\$\{\{ steps\.reference\.outputs\.version \}\}$/m);
  assert.match(dev, /printf 'version=%s-dev\.%s\\n' "\$version" "\$GITHUB_RUN_NUMBER"/);
  const release = await lire('.github/workflows/release.yml');
  assert.match(release, /^            IPORTAIL_CANAL=stable$/m);
  assert.doesNotMatch(release, /IPORTAIL_VERSION_DEVELOPPEMENT/);
});

test('Informations distingue une panne Docker d’un inventaire réellement vide ou peuplé', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-inventaire-'));
  let docker;
  const app = creerApplication({
    dossierDonnees, role: 'tout', env: { DEV: '1' }, journal() {},
    sourcesPrivees: { async lire(nom) {
      if (nom !== 'conteneurs' || !docker) throw new Error('Source de recette indisponible');
      return docker;
    } },
  });
  t.after(async () => {
    await app.fermer();
    await rm(dossierDonnees, { force: true, recursive: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const lire = async () => {
    const { donnees } = await requete(app.admin, '/admin/api/prive/informations', cookie);
    return [donnees.etatConteneurs, donnees.conteneurs];
  };
  assert.deepEqual(await lire(), ['indisponible', null]);
  docker = { demo: false, elements: [] };
  assert.deepEqual(await lire(), ['disponible', 0]);
  docker = { demo: false, elements: [{ nom: 'conteneur-fictif' }] };
  assert.deepEqual(await lire(), ['disponible', 1]);
});
