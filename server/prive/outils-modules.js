// Outils du socle remis à une app par creerModule(outils), selon les permissions de son manifeste
// (docs/etude/architecture-modules.md, § 5.3 ; fiche #883). Une permission absente : l’outil est absent, pas désactivé.
// Ce sont des réexportations des fonctions existantes ; seuls le stockage et le coffre ajoutent leur confinement.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { cheminsDonnees } from '../chemins-donnees.js';
import { creerTransportPrive } from './sources/destinations.js';
import { cacheSource, creerGarde, creerLimite } from '../sources/commun.js';
import { cadenceRetenue } from '../../web/public/cadences-sources.js';
const COMPOSANT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const TAILLE_MAX = 32 * 1024 * 1024;

const refus = () => Object.assign(new Error('Accès refusé par le socle.'), { code: 'OUTIL_REFUSE' });

// Découpe un chemin relatif en composants sûrs : ni absolu, ni « . » ou « .. », ni fichier caché, ni caractère spécial.
function decouper(chemin, vide = false) {
  if (typeof chemin !== 'string' || chemin.length > 400) throw refus();
  if (chemin === '' && vide) return [];
  const parties = chemin.split('/');
  if (parties.some((p) => !COMPOSANT.test(p))) throw refus();
  return parties;
}

// Vérifie un dossier sans suivre de lien ; le crée s’il manque et que `creer` est demandé. Renvoie false s’il manque.
async function dossierSur(chemin, creer) {
  for (let essai = 0; essai < 2; essai += 1) {
    try {
      const info = await lstat(chemin);
      if (info.isSymbolicLink() || !info.isDirectory()) throw refus();
      return true;
    } catch (erreur) {
      if (erreur.code !== 'ENOENT') throw erreur.code === 'OUTIL_REFUSE' ? erreur : refus();
      if (!creer) return false;
      try { await mkdir(chemin, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw refus(); }
    }
  }
  throw refus();
}

// Stockage confiné à DATA_DIR/modules/<id>/ (ou son emplacement rangé) : chaque composant, du dossier de données
// au fichier, est contrôlé sans suivre de lien, et le fichier final est ouvert avec O_NOFOLLOW.
export function creerStockageModule(dossierDonnees, id) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) throw refus();
  const racine = dossierDonnees;
  const base = join(cheminsDonnees(dossierDonnees).modules, id);
  const depuisRacine = relative(racine, base).split(sep);
  if (depuisRacine.some((p) => !p || p === '..')) throw refus();

  // Parcourt les dossiers jusqu’au parent du fichier ; renvoie son chemin, ou null s’il manque (lecture).
  async function parent(parties, creer) {
    if (!(await dossierSur(racine, false))) {
      if (creer) throw refus();
      return null;
    }
    let courant = racine;
    for (const p of [...depuisRacine, ...parties]) {
      courant = join(courant, p);
      if (!(await dossierSur(courant, creer))) return null;
    }
    return courant;
  }

  async function ouvrirLecture(chemin) {
    const parties = decouper(chemin);
    const dossier = await parent(parties.slice(0, -1), false);
    if (!dossier) return null;
    try { return await open(join(dossier, parties.at(-1)), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (e) { if (e.code === 'ENOENT') return null; throw refus(); }
  }

  return Object.freeze({
    async lire(chemin) {
      const fichier = await ouvrirLecture(chemin);
      if (!fichier) return null;
      try {
        const info = await fichier.stat();
        if (!info.isFile() || info.nlink !== 1 || info.size > TAILLE_MAX) throw refus();
        return await fichier.readFile();
      } finally { await fichier.close(); }
    },
    async ecrire(chemin, donnees) {
      const parties = decouper(chemin);
      const contenu = typeof donnees === 'string' ? Buffer.from(donnees) : donnees;
      if (!Buffer.isBuffer(contenu) || contenu.length > TAILLE_MAX) throw refus();
      const dossier = await parent(parties.slice(0, -1), true);
      const temporaire = join(dossier, `.${parties.at(-1)}.${randomBytes(6).toString('hex')}.tmp`);
      const fichier = await open(temporaire, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { await fichier.writeFile(contenu); await fichier.sync(); } catch (e) { await fichier.close(); await unlink(temporaire).catch(() => {}); throw e; }
      await fichier.close();
      // rename remplace l’entrée elle-même : un lien posé à la place du fichier n’est jamais suivi.
      try { await rename(temporaire, join(dossier, parties.at(-1))); } catch { await unlink(temporaire).catch(() => {}); throw refus(); }
    },
    async supprimer(chemin) {
      const parties = decouper(chemin);
      const dossier = await parent(parties.slice(0, -1), false);
      if (!dossier) return false;
      const cible = join(dossier, parties.at(-1));
      try {
        const info = await lstat(cible);
        if (!info.isFile() && !info.isSymbolicLink()) throw refus();
        await unlink(cible);
        return true;
      } catch (e) { if (e.code === 'ENOENT') return false; throw e.code === 'OUTIL_REFUSE' ? e : refus(); }
    },
    async lister(chemin = '') {
      const dossier = await parent(decouper(chemin, true), false);
      if (!dossier) return [];
      return (await readdir(dossier)).filter((nom) => COMPOSANT.test(nom)).sort();
    },
  });
}

// Coffre limité aux clés déclarées par l’app (champ « cles » du manifeste), lues à la demande par l’hôte.
function creerCoffreModule(id, cles, { lireValeurPrivee, coffre, secretsMontes }) {
  const permises = new Set(cles);
  // Une clé propre à l’app peut être saisie depuis son interface. Les clés des services restent en lecture seule.
  const propre = 'MODULE_' + id.replaceAll('-', '_').toUpperCase() + '_API_KEY';
  function verifier(cle) {
    if (!permises.has(cle) || (cle.startsWith('MODULE_') && cle.endsWith('_API_KEY') && cle !== propre)) throw refus();
  }
  return Object.freeze({
    lireSecret(cle) { verifier(cle); return secretsMontes?.get(id)?.get(cle)?.(); },
    lire(cle) {
      verifier(cle);
      return cle === propre ? coffre?.lire(cle) : lireValeurPrivee?.(cle);
    },
    ...(permises.has(propre) && { ecrire(cle, valeur) {
      if (cle !== propre || !coffre || typeof valeur !== 'string' || valeur.length > 200) throw refus();
      coffre.ecrire(cle, valeur);
    } }),
  });
}

// Transport épinglé (destinations.js) : sans « reseau-local », seules les adresses publiques ; sans « internet », seules les locales.
function creerTransportModule(permissions) {
  const internet = permissions.has('internet'), locale = permissions.has('reseau-local');
  return (adresse, options = {}) => creerTransportPrive(adresse, { ...options,
    ...(!locale && { publiqueSeulement: true, localeSeulement: false, boucleLocale: false }),
    ...(!internet && { localeSeulement: true, publiqueSeulement: false }) });
}

// Sources déclarées par l’app (champ « sources » du manifeste) : l’app propose, le socle décide (étude, § 5.5).
// Toutes les sources d’une app partagent une garde de 2 collectes simultanées ; une `limite` du fournisseur est
// commune à toutes les lectures de la même source déclarée. Une source non déclarée est refusée.
function creerSourcesModule(declarees, journal) {
  const garde = creerGarde(2);
  const limites = new Map(declarees.filter((s) => s.limite).map((s) => [s.id, creerLimite(s.limite)]));
  const parId = new Map(declarees.map((s) => [s.id, s]));
  return (id, charger, options = {}) => {
    const declaree = parId.get(id);
    if (!declaree || typeof charger !== 'function') throw refus();
    return cacheSource(charger, () => journal?.(`Source ${id} indisponible.`), { ...options,
      duree: Math.max(options.duree ?? 0, cadenceRetenue(declaree)), garde, limite: limites.get(id) });
  };
}

// Outils d’une app. `contexte` vient de l’hôte : journal, versionPortail, env, dossierDonnees, lireValeurPrivee.
export function creerOutils(id, meta, contexte) {
  const permissions = new Set(meta.permissions ?? []);
  const outils = { journal: contexte.journal, versionPortail: contexte.versionPortail };
  if (permissions.has('stockage') && contexte.dossierDonnees) outils.stockage = creerStockageModule(contexte.dossierDonnees, id);
  if (permissions.has('coffre')) outils.coffre = creerCoffreModule(id, meta.cles ?? [], contexte);
  if (permissions.has('internet') || permissions.has('reseau-local')) outils.transport = creerTransportModule(permissions);
  if (permissions.has('sous-processus')) outils.sousProcessus = spawn;
  if (meta.sources?.length) outils.source = creerSourcesModule(meta.sources, contexte.journal);
  return outils;
}
