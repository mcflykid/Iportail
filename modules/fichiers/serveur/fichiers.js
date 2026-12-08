// App « Fichiers » : remplace FileBrowser dans notre conteneur (administration seulement, session + jeton anti-CSRF).
// Tout est confiné à UN dossier racine (FICHIERS_RACINE). Aucune dépendance. Les chemins du navigateur sont relatifs à cette racine.
// Sécurité : pas de « .. », pas de lien symbolique sortant, pas d'écrasement silencieux, suppression = déplacement dans « .corbeille ».
import { cheminsDonnees } from '../../../server/chemins-donnees.js';
import { CLE_REGLAGES_FICHIERS, ecrireEtatFichiers, lireEtatFichiers } from '../../../server/prive/fichiers-coffre.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, opendir, readdir, readFile, readlink, realpath, rename, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { fluxZip, LIMITE_ENTREES_ZIP, LIMITE_FICHIER_ZIP, LIMITE_ARCHIVE_ZIP } from '../../../server/prive/zip.js';

export const CORBEILLE = '.corbeille';
// Apparence des dossiers (façon app Fichiers d'iPadOS 26) : listes fermées, jamais de valeur libre venue du navigateur.
const COULEURS_DOSSIER = Object.freeze(['bleu', 'rouge', 'orange', 'jaune', 'vert', 'violet', 'rose', 'gris']);
const ICONES_DOSSIER = Object.freeze(['aucune', 'etoile', 'coeur', 'musique', 'film', 'photo', 'document', 'maison', 'jeu', 'telechargement', 'outil']);
const QUOTA_DEFAUT = 1024 ** 4, RESERVE_DEFAUT = 1024 ** 3;
const MAX_ENTREES_QUOTA = 200_000, MAX_PROFONDEUR_QUOTA = 64, DUREE_MESURE_QUOTA = 30_000;
const MAX_FAVORIS = 30, MAX_STYLES = 300, MAX_ETIQUETTES = 2000;
// Recherche dans les sous-dossiers : bornes par défaut (résultats, profondeur, dossiers parcourus, entrées lues, durée).
const LIMITES_RECHERCHE = Object.freeze({ resultats: 200, profondeur: 12, dossiers: 5000, entrees: 100_000, dureeMs: 5000 });
const MAX_REQUETE = 100, MAX_RECENTS = 40;
// Conflit à l'envoi : refuser (défaut), remplacer le fichier existant ou garder les deux (nom numéroté).
const CONFLITS = Object.freeze(['refuser', 'remplacer', 'garder']);
const MAX_ELEMENTS = 3000, MAX_COPIE = 20000, MAX_TEXTE = 512 * 1024;
const TAILLE_LOT_LISTE = 64;
// Ouverture d'un fichier : jamais par un lien (dernier élément), jamais bloquante (tube nommé), puis on contrôle le type SUR le descripteur ouvert.
const OUVERTURE = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
// Limites d'une archive : éléments visités (dossiers compris), profondeur, octets au total.
const LIMITES_ZIP = { visites: 50000, profondeur: 32, octets: LIMITE_ARCHIVE_ZIP, entrees: LIMITE_ENTREES_ZIP };
// Fichiers modifiables depuis le navigateur (texte seulement, 512 Kio au plus).
const EXT_MODIFIABLES = /\.(txt|md|log|json|ya?ml|conf|ini|csv|xml|toml)$/i;
const ENTREE_CORBEILLE = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)-(.+)$/;
const MAX_NOM = 200;
const erreur = (statut, message) => Object.assign(new Error(message), { statut });

// Types montrables dans la fenêtre d'aperçu (jamais de HTML ni de SVG : ils sont toujours téléchargés).
const TYPES_APERCU = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  '.json': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };

// Un nom d'élément : ni séparateur, ni caractère de contrôle, ni « . » / « .. », 200 caractères au plus.
export function nomValide(nom) {
  if (typeof nom !== 'string') return false;
  const bas = nom.normalize('NFC').toLowerCase();      // « .CORBEILLE », « .Envoi-… » : même chose sur un système de fichiers insensible à la casse
  return nom.length > 0 && nom.length <= MAX_NOM && nom !== '.' && nom !== '..' &&
    !/[\\/\u0000-\u001f\u007f]/.test(nom) && nom.trim() === nom && bas !== CORBEILLE && !bas.startsWith('.envoi-');
}

// Chemin relatif « a/b/c » → segments vérifiés. Racine = []. Refuse « .. », absolus, doubles barres, .corbeille.
export function segments(rel) {
  if (rel === undefined || rel === null || rel === '') return [];
  if (typeof rel !== 'string' || rel.length > 1024 || rel.startsWith('/') || rel.endsWith('/')) throw erreur(400, 'Chemin invalide.');
  const liste = rel.split('/');
  if (!liste.every(nomValide)) throw erreur(400, 'Chemin invalide.');
  return liste;
}

const joinRel = (dossier, nom) => (dossier ? dossier + '/' : '') + nom;
const parentRel = (rel) => rel.split('/').slice(0, -1).join('/');

// Une entrée affichable de plus suffit à prouver la troncature. Lire les métadonnées par lots.
async function listerAuSeuil(candidats, decrire) {
  const elements = [];
  for (let i = 0; i < candidats.length; i += TAILLE_LOT_LISTE) {
    const lot = await Promise.all(candidats.slice(i, i + TAILLE_LOT_LISTE).map(decrire));
    for (const element of lot) {
      if (!element) continue;
      if (elements.length === MAX_ELEMENTS) return { elements, tronque: true };
      elements.push(element);
    }
  }
  return { elements, tronque: false };
}

async function synchroniserDossier(dossier) {
  const fh = await open(dossier, constants.O_RDONLY | constants.O_DIRECTORY);
  try { await fh.sync(); } finally { await fh.close(); }
}

export async function ecrireJsonDurable(chemin, valeur) {
  const temporaire = join(dirname(chemin), '.envoi-' + randomUUID());
  const fh = await open(temporaire, 'wx', 0o600);
  try {
    try { await fh.writeFile(JSON.stringify(valeur)); await fh.sync(); }
    finally { await fh.close(); }
    await rename(temporaire, chemin);
    try { await synchroniserDossier(dirname(chemin)); }
    catch (e) { e.renomme = true; throw e; }
  } finally { await unlink(temporaire).catch(() => {}); }
}

const identique = (a, b) => a.dev === b.dev && a.ino === b.ino;
const linux = process.platform === 'linux';

// Comparer les identités inclut les alias directs d’un même dossier monté deux fois.
async function contientDossier(identite, chemin) {
  for (;;) {
    if (identique(identite, await stat(chemin))) return true;
    const parent = dirname(chemin);
    if (parent === chemin) return false;
    chemin = parent;
  }
}

export function creerFichiers({ racine, dossierDonnees, coffre, journal = () => {}, limiteEnvoi = 2 * 1024 ** 3, surChemin = () => {}, limitesZip = {},
  quotaOctets = QUOTA_DEFAUT, reserveOctets = RESERVE_DEFAUT, maxEntreesQuota = MAX_ENTREES_QUOTA }) {
  const limZip = { ...LIMITES_ZIP, ...limitesZip };
  if (!racine || typeof racine !== 'string' || !racine.startsWith('/')) return null;
  if (!Number.isSafeInteger(quotaOctets) || quotaOctets <= 0 || !Number.isSafeInteger(reserveOctets) || reserveOctets < 0) {
    throw new Error('Limites du volume Fichiers invalides.');
  }
  let vraieRacine, initialisation, mesureQuota, transfertEnCours = false;
  const espaceInsuffisant = () => erreur(507, 'Quota ou réserve d’espace de Fichiers atteint.');
  const transferer = faire => async (...args) => {
    if (transfertEnCours) throw erreur(429, 'Un transfert Fichiers est déjà en cours.');
    transfertEnCours = true;
    try { return await faire(...args); }
    finally { transfertEnCours = false; }
  };
  const identites = new Map();
  const contexte = new AsyncLocalStorage();
  function operation(faire) {
    return async (...args) => {
      const ouverts = [];
      return contexte.run(ouverts, async () => {
        try { return await faire(...args); }
        finally { await Promise.allSettled(ouverts.map((fh) => fh.close())); }
      });
    };
  }
  function initialiser() {
    return initialisation ??= (async () => {
      const origine = await lstat(racine);
      if (!origine.isDirectory()) throw erreur(503, 'Racine de Fichiers indisponible.');
      const canonique = await realpath(racine);
      if (dossierDonnees) {
        const donnees = await realpath(dossierDonnees);
        if (await contientDossier(origine, donnees) || await contientDossier(await stat(donnees), canonique)) {
          journal('[fichiers] La racine de partage et les données du portail doivent être disjointes.');
          throw erreur(503, 'Racine de Fichiers indisponible.');
        }
      }
      vraieRacine = canonique;
      identites.set(vraieRacine, origine);
    })().catch(() => { initialisation = null; throw erreur(503, 'Racine de Fichiers indisponible.'); });
  }
  const change = () => erreur(503, 'Un dossier de Fichiers a changé.');
  function oublier(reel) {
    for (const nom of identites.keys()) if (nom === reel || nom.startsWith(reel + sep)) identites.delete(nom);
  }
  async function ouvrirDossier(cible, logique, memoriser = true) {
    let fh;
    try {
      fh = await open(cible, OUVERTURE | constants.O_DIRECTORY);
      const infos = await fh.stat();
      const lu = linux ? await readlink('/proc/self/fd/' + fh.fd) : await realpath(cible);
      if (lu !== logique || !identique(infos, await lstat(logique))) throw change();
      const attendu = identites.get(logique);
      if (attendu && !identique(infos, attendu)) throw change();
      if (memoriser) {
        if (!attendu && identites.size >= LIMITES_ZIP.visites) throw change();
        identites.set(logique, infos);
      }
      contexte.getStore().push(fh);
      return linux ? '/proc/self/fd/' + fh.fd : logique;
    } catch (e) {
      await fh?.close().catch(() => {});
      throw e.statut || identites.has(logique) ? change() : erreur(404, 'Introuvable.');
    }
  }
  // Sur Linux, chaque composant est ouvert sans suivre de lien, relativement
  // au descripteur du parent. Les descripteurs restent ouverts jusqu'à la fin de l'opération.
  async function existant(rel) {
    const liste = segments(rel);
    await initialiser();
    let logique = vraieRacine;
    if (await realpath(racine).catch(() => null) !== logique) throw change();
    let reel = await ouvrirDossier(logique, logique);
    for (const [i, nom] of liste.entries()) {
      logique = join(logique, nom);
      reel = join(reel, nom);
      if (i === liste.length - 1) {
        let infos;
        try { infos = await lstat(reel); }
        catch { throw identites.has(logique) ? change() : erreur(404, 'Introuvable.'); }
        if (infos.isSymbolicLink()) throw erreur(404, 'Introuvable.');
        if (!infos.isFile() && !infos.isDirectory()) throw erreur(400, 'Type de fichier non pris en charge.');
        if (!infos.isDirectory() && identites.has(logique)) throw change();
        if (!infos.isDirectory()) return { cible: logique, reel, infos };
      }
      reel = await ouvrirDossier(reel, logique);
    }
    return { cible: logique, reel, infos: identites.get(logique) };
  }
  async function compterOctets(entree, { limite, max, accepterNom = () => true }) {
    let total = 0, visites = 0;
    async function parcourir({ reel, cible, infos }, profondeur) {
      if (++visites > max || profondeur > MAX_PROFONDEUR_QUOTA) {
        throw Object.assign(erreur(413, 'Trop d’éléments à mesurer.'), { code: 'MESURE_QUOTA_INCOMPLETE' });
      }
      if (infos.isFile()) {
        total += infos.size;
        if (total > limite) throw espaceInsuffisant();
      } else if (infos.isDirectory()) {
        for await (const enfant of await opendir(reel)) {
          if (!accepterNom(enfant.name)) continue;
          const chemin = join(reel, enfant.name), logique = join(cible, enfant.name);
          const infosEnfant = await lstat(chemin);
          await operation(async () => {
            const cheminOuvert = infosEnfant.isDirectory() ? await ouvrirDossier(chemin, logique, false) : chemin;
            await parcourir({ reel: cheminOuvert, cible: logique, infos: infosEnfant }, profondeur + 1);
          })();
        }
      }
    }
    await parcourir(entree, 0);
    return total;
  }
  function ajusterQuota(delta) {
    if (mesureQuota?.octets != null) mesureQuota.octets += delta;
  }
  async function mesurerQuota(remplace) {
    if (mesureQuota && mesureQuota.expire > performance.now()) return mesureQuota.octets;
    let octets;
    try {
      octets = await compterOctets(await existant(''), { limite: quotaOctets + remplace, max: maxEntreesQuota });
    } catch (e) {
      if (e.code !== 'MESURE_QUOTA_INCOMPLETE') throw e;
      if (quotaOctets !== QUOTA_DEFAUT) throw erreur(503, 'Le quota Fichiers ne peut pas être mesuré.');
      journal('[fichiers] Racine trop grande pour mesurer le quota par défaut. La réserve de disque reste active.');
      octets = null;
    }
    mesureQuota = { octets, expire: performance.now() + DUREE_MESURE_QUOTA };
    return octets;
  }
  async function budgetEcriture(destination, { remplace = 0 } = {}) {
    const utilise = await mesurerQuota(remplace);
    const disque = await statfs(destination, { bigint: true });
    const disponible = disque.bavail * disque.bsize - BigInt(reserveOctets);
    const budget = Math.min(utilise === null ? Infinity : quotaOctets - utilise + remplace, Number(disponible));
    if (budget < 0) throw espaceInsuffisant();
    return budget;
  }
  function borneEcriture(budget, ajouter, limite = Infinity) {
    return new Transform({ transform(morceau, _enc, fait) {
      try {
        const total = ajouter(morceau.length);
        if (total > limite) throw erreur(413, 'Fichier trop volumineux.');
        if (total > budget) throw espaceInsuffisant();
        fait(null, morceau);
      } catch (e) { fait(e); }
    } });
  }
  // Dossier parent EXISTANT d'un élément à créer.
  async function parent(rel) {
    const liste = segments(rel);
    if (!liste.length) throw erreur(400, 'Chemin invalide.');
    const dossier = await existant(liste.slice(0, -1).join('/'));
    if (!(await stat(dossier.reel)).isDirectory()) throw erreur(400, 'Ce n’est pas un dossier.');
    return { dossier: dossier.reel, nom: liste.at(-1) };
  }
  const libre = async (chemin) => {
    try { await lstat(chemin); return false; }
    catch (e) { if (e.code === 'ENOENT') return true; throw e; }
  };

  async function listerReel(reel, chemin) {
    if (!(await stat(reel)).isDirectory()) throw erreur(400, 'Ce n’est pas un dossier.');
    const noms = (await readdir(reel)).filter(nomValide);
    const { elements, tronque } = await listerAuSeuil(noms, async nom => {
      const infos = await lstat(join(reel, nom)).catch(() => null);
      if (!infos || (!infos.isDirectory() && (!infos.isFile() || infos.nlink !== 1))) return null;
      return { nom, type: infos.isDirectory() ? 'dossier' : 'fichier', taille: infos.isDirectory() ? null : infos.size, modifie: Math.floor(infos.mtimeMs) };
    });
    elements.sort((a, b) => (a.type === b.type ? 0 : a.type === 'dossier' ? -1 : 1) || a.nom.localeCompare(b.nom, 'fr', { numeric: true }));
    return { chemin, elements, tronque };
  }
  async function lister(rel) {
    const { reel } = await existant(rel);
    return listerReel(reel, segments(rel).join('/'));
  }

  // Contenu d'un fichier : en ligne seulement pour les types sûrs ; sinon téléchargement forcé.
  async function lire(rel, options) {
    return lireReel(await existant(rel), options);
  }
  async function ouvrirFichier({ reel, cible, infos: attendu }) {
    if (!attendu.isFile()) throw erreur(400, 'Ce n’est pas un fichier.');
    let fh;
    try {
      fh = await open(reel, OUVERTURE);
      const infos = await fh.stat();
      if (!infos.isFile() || infos.nlink !== 1 || !identique(infos, attendu) || !identique(infos, await lstat(cible)) ||
          (linux ? await readlink('/proc/self/fd/' + fh.fd) : await realpath(reel)) !== cible) throw change();
      return { fh, infos };
    } catch {
      await fh?.close().catch(() => {});
      throw erreur(404, 'Introuvable.');
    }
  }
  async function lireReel({ reel, cible, infos: attendu }, { telecharger = false, plage } = {}) {
    const { fh, infos } = await ouvrirFichier({ reel, cible, infos: attendu });
    const ext = extname(cible).toLowerCase();
    const type = TYPES_APERCU[ext];
    const enLigne = Boolean(type) && !telecharger;
    let debut = 0, fin = infos.size - 1, partiel = false;
    const m = /^bytes=(\d*)-(\d*)$/.exec(plage ?? '');
    if (m && infos.size > 0 && (m[1] || m[2])) {
      if (m[1]) { debut = Number(m[1]); if (m[2]) fin = Math.min(fin, Number(m[2])); }
      else { debut = Math.max(0, infos.size - Number(m[2])); }
      if (debut > fin || debut >= infos.size) { await fh.close().catch(() => {}); throw erreur(416, 'Plage invalide.'); }
      partiel = true;
    }
    const nom = basename(cible).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    if (!infos.size) await fh.close().catch(() => {});
    return { flux: infos.size ? fh.createReadStream({ start: debut, end: fin }) : null, taille: infos.size, debut, fin, partiel,
      entetes: { 'Content-Type': enLigne ? type : 'application/octet-stream',
        'Content-Disposition': `${enLigne ? 'inline' : 'attachment'}; filename="${nom}"; filename*=UTF-8''${encodeURIComponent(basename(cible))}`,
        'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' } };
  }

  async function creerDossier(rel) {
    const { dossier, nom } = await parent(rel);
    const cible = join(dossier, nom);
    if (!(await libre(cible))) throw erreur(409, 'Ce nom existe déjà.');
    await mkdir(cible, { mode: 0o775 });
    journal('[fichiers] dossier créé');
  }
  async function renommer(rel, nouveauNom) {
    if (!nomValide(nouveauNom)) throw erreur(400, 'Nom invalide.');
    const liste = segments(rel);
    if (!liste.length) throw erreur(400, 'La racine ne se renomme pas.');
    const source = await existant(rel);
    const { dossier, nom } = await parent(rel);
    const cible = join(dossier, nouveauNom);
    if (!(await libre(cible))) throw erreur(409, 'Ce nom existe déjà.');
    await rename(join(dossier, nom), cible);
    oublier(source.cible);
    journal('[fichiers] élément renommé');
  }
  async function deplacer(rel, versDossier) {
    const liste = segments(rel);
    if (!liste.length) throw erreur(400, 'La racine ne se déplace pas.');
    const source = await existant(rel), dest = await existant(versDossier);
    const { dossier, nom } = await parent(rel);
    if (!dest.infos.isDirectory()) throw erreur(400, 'La destination n’est pas un dossier.');
    if (dest.cible === source.cible || dest.cible.startsWith(source.cible + sep)) throw erreur(400, 'Un dossier ne peut pas entrer dans lui-même.');
    const cible = join(dest.reel, nom);
    if (!(await libre(cible))) throw erreur(409, 'Ce nom existe déjà à destination.');
    await rename(join(dossier, nom), cible);
    oublier(source.cible);
    journal('[fichiers] élément déplacé');
  }
  // ---- Corbeille : « .corbeille » à la racine ; un petit index garde l'emplacement d'origine pour pouvoir restaurer ----
  // Le dossier de corbeille est dans un volume que d'autres programmes (FileBrowser, Samba) peuvent modifier : avant TOUTE opération on exige que ce soit
  // un vrai dossier (ni lien, ni fichier), directement dans la racine, sans lien sur le chemin. Au moindre doute on refuse, avant d'écrire quoi que ce soit.
  const refusCorbeille = () => erreur(503, 'Corbeille indisponible : son dossier n’est pas celui attendu.');
  let fileCorbeille = Promise.resolve();
  function serialiserCorbeille(faire) {
    return async (...args) => {
      const courant = fileCorbeille.then(() => faire(...args));
      fileCorbeille = courant.catch(() => {});
      return courant;
    };
  }
  async function dossierCorbeille({ creer = false } = {}) {
    const racine = await existant('');
    const chemin = join(racine.reel, CORBEILLE), logique = join(racine.cible, CORBEILLE);
    try {
      const infos = await lstat(chemin).catch((e) => { if (e.code !== 'ENOENT') throw e; });
      if (!infos && !identites.has(logique)) {
        if (!creer) return null;
        await mkdir(chemin, { mode: 0o775 });
        await synchroniserDossier(racine.reel);
      }
      return await ouvrirDossier(chemin, logique);
    } catch { throw refusCorbeille(); }
  }
  const fichierOrigine = (dossier, entree) => join(dossier, '.origine-' + createHash('sha256').update(entree).digest('hex'));
  const indexMax = 4 * 1024 * 1024;
  async function lireJson(chemin, max) {
    const fh = await open(chemin, OUVERTURE);
    try {
      const infos = await fh.stat();
      if (!infos.isFile() || infos.size > max) throw new SyntaxError('Fichier de métadonnées invalide.');
      const tampon = Buffer.alloc(infos.size + 1);
      const { bytesRead } = await fh.read(tampon, 0, tampon.length, 0);
      if (bytesRead !== infos.size) throw new SyntaxError('Fichier de métadonnées incomplet.');
      return JSON.parse(tampon.subarray(0, bytesRead).toString('utf8'));
    } finally { await fh.close(); }
  }
  function origineValide(origine) {
    try { return typeof origine === 'string' && segments(origine).length > 0; }
    catch { return false; }
  }
  async function sauverIndex(dossier, index) {
    if (Buffer.byteLength(JSON.stringify(index)) > indexMax) throw erreur(413, 'Index de la corbeille trop volumineux.');
    await ecrireJsonDurable(join(dossier, 'index.json'), index);
  }
  async function lireIndexCorbeille(dossier) {
    const chemin = join(dossier, 'index.json');
    try {
      const brut = await lireJson(chemin, indexMax);
      if (!brut || typeof brut !== 'object' || Array.isArray(brut) ||
          Object.entries(brut).some(([entree, origine]) => !ENTREE_CORBEILLE.test(entree) || !origineValide(origine))) {
        throw new SyntaxError('Index invalide.');
      }
      return Object.assign(Object.create(null), brut);
    } catch (e) {
      if (!['ENOENT', 'ELOOP'].includes(e.code) && !(e instanceof SyntaxError)) throw e;
      if (e.code !== 'ENOENT') {
        const invalide = chemin + '.invalide';
        await rename(chemin, await libre(invalide) ? invalide : invalide + '-' + randomUUID());
        await synchroniserDossier(dossier);
        journal('[fichiers] index de la corbeille mis de côté');
      }
      const index = Object.create(null);
      for (const entree of await readdir(dossier)) {
        if (!ENTREE_CORBEILLE.test(entree)) continue;
        const origine = await lireJson(fichierOrigine(dossier, entree), 128 * 1024).catch(() => null);
        if (origineValide(origine)) index[entree] = origine;
      }
      await sauverIndex(dossier, index);
      return index;
    }
  }
  async function supprimer(rel) {
    if (!segments(rel).length) throw erreur(400, 'La racine ne se supprime pas.');
    const source = await existant(rel);
    const { dossier, nom } = await parent(rel);
    const corbeille = await dossierCorbeille({ creer: true });
    const index = await lireIndexCorbeille(corbeille);
    let entree, moment = Date.now();
    const suffixe = Buffer.byteLength(nom) <= 230 ? nom : randomUUID();
    do {
      const horodatage = new Date(moment++).toISOString().replace(/[:.]/g, '-');
      entree = `${horodatage}-${suffixe}`;
    } while (Object.hasOwn(index, entree) || !(await libre(join(corbeille, entree))) || !(await libre(fichierOrigine(corbeille, entree))));
    // L'origine est durable AVANT de déplacer les données. Un arrêt avant
    // le déplacement laisse au pire une entrée sans fichier, jamais affichée.
    await ecrireJsonDurable(fichierOrigine(corbeille, entree), rel);
    index[entree] = rel;
    await sauverIndex(corbeille, index);
    await rename(join(dossier, nom), join(corbeille, entree));
    oublier(source.cible);
    await synchroniserDossier(corbeille);
    await synchroniserDossier(dossier);
    journal('[fichiers] élément mis à la corbeille');
  }
  async function listerCorbeille() {
    const corbeille = await dossierCorbeille();
    if (!corbeille) return { elements: [], tronque: false };
    const candidats = [];
    for (const entree of await readdir(corbeille)) {
      const morceaux = ENTREE_CORBEILLE.exec(entree);
      if (!morceaux) continue;
      const date = Date.parse(morceaux[1].replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/, 'T$1:$2:$3.$4Z'));
      candidats.push({ entree, nom: morceaux[2], supprime: Number.isFinite(date) ? date : null });
    }
    candidats.sort((a, b) => (b.supprime ?? 0) - (a.supprime ?? 0));
    const index = await lireIndexCorbeille(corbeille);
    return listerAuSeuil(candidats, async ({ entree, nom, supprime }) => {
      const infos = await lstat(join(corbeille, entree)).catch(() => null);
      if (!infos || (!infos.isDirectory() && !infos.isFile())) return null;
      const origine = index[entree];
      return { entree, nom: origine ? basename(origine) : nom, type: infos.isDirectory() ? 'dossier' : 'fichier',
        taille: infos.isFile() ? infos.size : null, supprime, origine: origine ? parentRel(origine) : '' };
    });
  }
  async function entreeCorbeille(entree) {
    const morceaux = typeof entree === 'string' && ENTREE_CORBEILLE.exec(entree);
    if (!morceaux || !nomValide(morceaux[2])) throw erreur(400, 'Élément invalide.');
    const dossier = await dossierCorbeille();
    if (!dossier) throw erreur(404, 'Introuvable.');
    const chemin = join(dossier, entree);
    const infos = await lstat(chemin).catch(() => null);
    if (!infos || (!infos.isDirectory() && !infos.isFile())) throw erreur(404, 'Introuvable.');
    return { dossier, chemin };
  }
  async function retirerOrigine(dossier, entree, index) {
    delete index[entree];
    await sauverIndex(dossier, index);
    await unlink(fichierOrigine(dossier, entree)).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    await synchroniserDossier(dossier);
  }
  async function restaurer(entree) {
    const { dossier, chemin } = await entreeCorbeille(entree);
    const index = await lireIndexCorbeille(dossier);
    const origine = index[entree] ?? ENTREE_CORBEILLE.exec(entree)[2];
    let dest;
    try { dest = await existant(parentRel(origine)); }
    catch (e) { if (e.statut !== 404) throw e; }
    if (!dest?.infos.isDirectory()) dest = await existant('');
    const nom = basename(origine);
    const cibleNom = await libre(join(dest.reel, nom)) ? nom : await nomVariante(dest.reel, nom, ' restauré');
    await rename(chemin, join(dest.reel, cibleNom));
    await synchroniserDossier(dossier);
    await synchroniserDossier(dest.reel);
    await retirerOrigine(dossier, entree, index);
    journal('[fichiers] élément restauré');
    return { chemin: join(dest.cible, cibleNom).slice(vraieRacine.length + 1) };
  }
  async function purger(entree) {
    const { dossier, chemin } = await entreeCorbeille(entree);
    const index = await lireIndexCorbeille(dossier);
    await rm(chemin, { recursive: true, force: false });
    mesureQuota = null;
    await synchroniserDossier(dossier);
    await retirerOrigine(dossier, entree, index);
    journal('[fichiers] élément supprimé définitivement');
  }

  // ---- Copier, dupliquer, créer un fichier, modifier un texte ----
  // Nom + suffixe, tronqué pour rester valide (200 caractères, 255 octets) ; chaîne vide si rien ne reste du nom.
  function suffixer(nom, suffixe) {
    const ext = extname(nom), base = ext ? nom.slice(0, -ext.length) : nom;
    const fin = suffixe + ext;
    const limiteCaracteres = MAX_NOM - fin.length, limiteOctets = 255 - Buffer.byteLength(fin);
    let prefixe = '', octets = 0;
    for (const caractere of base) {
      const taille = Buffer.byteLength(caractere);
      if (prefixe.length + caractere.length > limiteCaracteres || octets + taille > limiteOctets) break;
      prefixe += caractere;
      octets += taille;
    }
    return prefixe ? prefixe + fin : '';
  }
  async function nomVariante(dossier, nom, mot) {
    for (let n = 1; n < 1000; n++) {
      const candidat = suffixer(nom, `${mot}${n > 1 ? ' ' + n : ''}`);
      if (candidat && (await libre(join(dossier, candidat)))) return candidat;
    }
    throw erreur(409, 'Trop de copies du même nom.');
  }
  const copierRecursif = operation(async ({ reel, cible, infos }, vers, cibleLogique, compteur) => {
    if (++compteur.n > MAX_COPIE) throw erreur(413, 'Trop d’éléments à copier.');
    if (infos.isDirectory()) {
      await mkdir(vers, { mode: 0o775 });
      const destination = await ouvrirDossier(vers, cibleLogique);
      for (const nom of await readdir(reel)) {
        if (!nomValide(nom)) continue;
        const chemin = join(reel, nom), logique = join(cible, nom);
        const enfant = await lstat(chemin);
        if (!enfant.isDirectory() && !enfant.isFile()) continue;
        await operation(async () => {
          const entree = enfant.isDirectory() ? await ouvrirDossier(chemin, logique) : chemin;
          await copierRecursif({ reel: entree, cible: logique, infos: enfant }, join(destination, nom), join(cibleLogique, nom), compteur);
        })();
      }
    } else {
      const { fh } = await ouvrirFichier({ reel, cible, infos });
      try {
        const borne = borneEcriture(compteur.budget, taille => (compteur.octets += taille));
        await pipeline(fh.createReadStream(), borne, createWriteStream(vers, { flags: 'wx', mode: infos.mode & 0o777 }));
      } finally { await fh.close().catch(() => {}); }
    }
  });
  // Copie dans un autre dossier (409 si le nom existe) ; dans le même dossier : « nom copie », « nom copie 2 »…
  async function copier(rel, versDossier) {
    if (!segments(rel).length) throw erreur(400, 'La racine ne se copie pas.');
    const source = await existant(rel), dest = await existant(versDossier);
    if (!dest.infos.isDirectory()) throw erreur(400, 'La destination n’est pas un dossier.');
    const dossierSource = source.infos.isDirectory();
    if (dossierSource && (dest.cible === source.cible || dest.cible.startsWith(source.cible + sep))) throw erreur(400, 'Un dossier ne peut pas être copié dans lui-même.');
    let nom = basename(source.cible);
    if (!(await libre(join(dest.reel, nom)))) {
      if (dirname(source.cible) !== dest.cible) throw erreur(409, 'Ce nom existe déjà à destination.');
      nom = await nomVariante(dest.reel, nom, ' copie');
    }
    const budget = await budgetEcriture(dest.reel);
    await compterOctets(source, { limite: budget, max: MAX_COPIE, accepterNom: nomValide });
    const copie = { n: 0, octets: 0, budget };
    try { await copierRecursif(source, join(dest.reel, nom), join(dest.cible, nom), copie); }
    catch (e) { mesureQuota = null; throw e; }
    ajusterQuota(copie.octets);
    journal('[fichiers] élément copié');
    return { nom };
  }
  async function creerFichier(rel) {
    const { dossier, nom } = await parent(rel);
    const cible = join(dossier, nom);
    if (!(await libre(cible))) throw erreur(409, 'Ce nom existe déjà.');
    await writeFile(cible, '', { flag: 'wx', mode: 0o664 });
    journal('[fichiers] fichier créé');
  }
  // Modification d'un fichier texte : contrôle de version (refus si le fichier a changé depuis l'ouverture), écriture atomique.
  async function ecrireTexte(rel, contenu, modifie) {
    if (typeof contenu !== 'string' || Buffer.byteLength(contenu, 'utf8') > MAX_TEXTE) throw erreur(413, 'Texte trop volumineux (512 Kio au plus).');
    const { reel, infos } = await existant(rel);
    if (!infos.isFile() || !EXT_MODIFIABLES.test(basename(reel))) throw erreur(400, 'Ce type de fichier ne se modifie pas ici.');
    if (infos.size > MAX_TEXTE) throw erreur(413, 'Fichier trop volumineux pour l’éditeur.');
    if (Number.isFinite(modifie) && Math.floor(infos.mtimeMs) !== modifie) throw erreur(409, 'Le fichier a été modifié ailleurs depuis son ouverture.');
    const budget = await budgetEcriture(dirname(reel), { remplace: infos.size });
    const taille = Buffer.byteLength(contenu, 'utf8');
    if (taille > budget) throw espaceInsuffisant();
    const temporaire = join(dirname(reel), `.envoi-${process.pid}-${Date.now()}`);
    try { await writeFile(temporaire, contenu, { flag: 'wx', mode: infos.mode & 0o777 }); await rename(temporaire, reel); }
    catch (e) { await unlink(temporaire).catch(() => {}); throw e; }
    ajusterQuota(taille - infos.size);
    journal('[fichiers] texte enregistré');
    const apres = await stat(reel);
    return { modifie: Math.floor(apres.mtimeMs), taille: apres.size };
  }
  // Envoi d'un fichier : flux borné, écrit sous un nom temporaire puis publié ; jamais d'écrasement silencieux.
  // conflit = « refuser » (409), « remplacer » (le fichier existant, et lui seul) ou « garder » (les deux : nom numéroté).
  // La publication est atomique : link() échoue si le nom existe, même apparu pendant l'envoi ; « garder » essaie les noms
  // un à un avec link() (création exclusive), sans jamais vérifier puis écrire.
  async function televerser(dossierRel, nom, req, { taille, conflit = 'refuser' } = {}) {
    if (!nomValide(nom)) throw erreur(400, 'Nom invalide.');
    if (!CONFLITS.includes(conflit)) throw erreur(400, 'Choix de conflit invalide.');
    const dest = await existant(dossierRel);
    if (!dest.infos.isDirectory()) throw erreur(400, 'La destination n’est pas un dossier.');
    const cible = join(dest.reel, nom);
    let ancienne = 0;
    const present = await lstat(cible).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });
    if (present && conflit === 'refuser') throw erreur(409, 'Ce nom existe déjà.');
    if (present && conflit === 'remplacer') {
      if (!present.isFile() || present.nlink !== 1) throw erreur(409, 'Seul un fichier ordinaire peut être remplacé.');
      ancienne = present.size;
    }
    if (Number.isFinite(taille) && taille > limiteEnvoi) throw erreur(413, 'Fichier trop volumineux.');
    const budget = await budgetEcriture(dest.reel, { remplace: ancienne });
    if (Number.isFinite(taille) && taille > budget) throw espaceInsuffisant();
    const temporaire = join(dest.reel, `.envoi-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    let recu = 0, nomFinal = nom, remplace = false;
    const borne = borneEcriture(budget, taille => (recu += taille), limiteEnvoi);
    try {
      await pipeline(req, borne, createWriteStream(temporaire, { flags: 'wx', mode: 0o664 }));
      if (conflit === 'remplacer') {
        // Le fichier visé a pu devenir un dossier ou un lien pendant l'envoi : on revérifie le type juste avant ;
        // rename() refuse de poser un fichier sur un dossier, et remplace un lien lui-même (jamais sa cible).
        const courant = await lstat(cible).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });
        if (courant && (!courant.isFile() || courant.nlink !== 1)) throw erreur(409, 'Seul un fichier ordinaire peut être remplacé.');
        try { await rename(temporaire, cible); }
        catch (e) { throw ['EISDIR', 'ENOTDIR', 'ENOTEMPTY'].includes(e.code) ? erreur(409, 'Seul un fichier ordinaire peut être remplacé.') : e; }
        remplace = Boolean(courant);
      } else {
        for (let n = 0; ; n++) {
          const candidat = n === 0 ? nom : conflit === 'garder' && n < 1000 ? suffixer(nom, ` (${n})`) : null;
          if (!candidat) throw erreur(409, n === 0 ? 'Ce nom existe déjà.' : 'Trop de fichiers du même nom.');
          try { await link(temporaire, join(dest.reel, candidat)); nomFinal = candidat; break; }
          catch (e) { if (e.code !== 'EEXIST') throw e; }
        }
      }
    } catch (e) { mesureQuota = null; await unlink(temporaire).catch(() => {}); throw e; }
    await unlink(temporaire).catch(() => {});
    if (remplace) mesureQuota = null; else ajusterQuota(recu);
    journal('[fichiers] fichier reçu');
    return { taille: recu, nom: nomFinal, remplace };
  }

  // ---- Recherche dans les sous-dossiers ----
  // Parcours en largeur sous un dossier donné. Chaque dossier est rouvert composant par composant par existant() (sans suivre
  // de lien, identités contrôlées) ; seuls les vrais dossiers sont empilés, donc un lien ne mène jamais hors du volume.
  // Bornes : résultats, profondeur, dossiers, entrées lues, durée ; annulable par le signal reçu. Un dossier illisible est ignoré.
  const normaliserRecherche = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');
  // `recents` : même parcours borné, sans requête ; ne garde que les fichiers modifiés le plus récemment.
  async function chercher(rel, requete, { signal: signalExterne, fermeture, limites, recents = false } = {}) {
    const annulation = new AbortController();
    fermeture?.(() => annulation.abort());
    const signal = signalExterne ?? annulation.signal;
    if (!recents && (typeof requete !== 'string' || !requete.trim() || requete.length > MAX_REQUETE || /[\u0000-\u001f\u007f]/.test(requete))) throw erreur(400, 'Recherche invalide.');
    const lim = { ...LIMITES_RECHERCHE, ...limites };
    const racineRecherche = segments(rel).join('/');
    await existant(racineRecherche);
    const motif = recents ? '' : normaliserRecherche(requete.trim());
    const parDate = (a, b) => b.modifie - a.modifie;
    const debut = Date.now(), resultats = [], file = [{ rel: racineRecherche, profondeur: 0 }];
    let tronque = null, dossiers = 0, entrees = 0;
    const arret = () => (signal?.aborted ? 'annule' : Date.now() - debut > lim.dureeMs ? 'duree' : null);
    for (let i = 0; i < file.length && !tronque; i++) {
      tronque = arret() ?? (++dossiers > lim.dossiers ? 'dossiers' : null);
      if (tronque) break;
      const courant = file[i];
      await operation(async () => {
        let dossier, flux;
        try { dossier = await existant(courant.rel); flux = await opendir(dossier.reel); } catch { return; }
        for await (const entree of flux) {
          if (++entrees > lim.entrees) { tronque = 'entrees'; break; }
          if ((entrees & 63) === 0 && (tronque = arret())) break;
          if (!nomValide(entree.name)) continue;
          const estDossier = entree.isDirectory();
          if (!estDossier && !entree.isFile()) continue;       // liens, tubes, sockets : jamais suivis
          const relEntree = joinRel(courant.rel, entree.name);
          if (estDossier && courant.profondeur < lim.profondeur) file.push({ rel: relEntree, profondeur: courant.profondeur + 1 });
          if ((recents && estDossier) || !normaliserRecherche(entree.name).includes(motif)) continue;
          const infos = await lstat(join(dossier.reel, entree.name)).catch(() => null);
          if (!infos || (!infos.isDirectory() && (!infos.isFile() || infos.nlink !== 1))) continue;
          if (!recents && resultats.length >= lim.resultats) { tronque = 'resultats'; break; }
          resultats.push({ nom: entree.name, chemin: relEntree, type: infos.isDirectory() ? 'dossier' : 'fichier',
            taille: infos.isDirectory() ? null : infos.size, modifie: Math.floor(infos.mtimeMs) });
          if (recents && resultats.length > 4 * MAX_RECENTS) resultats.sort(parDate).length = MAX_RECENTS;
        }
      })();
    }
    return { resultats: recents ? resultats.sort(parDate).slice(0, MAX_RECENTS) : resultats, tronque };
  }

  // ---- Accès confiné à un dossier PARTAGÉ (utilisé par les liens publics) ----
  // Un lien symbolique à l'intérieur du dossier partagé ne doit jamais mener à un autre endroit de la racine : on vérifie contre le dossier partagé.
  async function sous(base, rel) {
    const b = await existant(base);
    if (!b.infos.isDirectory()) throw erreur(400, 'Ce n’est pas un dossier.');
    return existant(joinRel(base, segments(rel).join('/')).replace(/\/$/, ''));
  }
  async function infosPartage(base) {
    const { cible, infos } = await existant(base);
    return { type: infos.isDirectory() ? 'dossier' : 'fichier', nom: basename(cible), taille: infos.isDirectory() ? null : infos.size };
  }
  async function listerSous(base, rel) {
    const { reel } = await sous(base, rel);
    return listerReel(reel, segments(rel).join('/'));
  }
  async function lireSous(base, rel, options) {
    return lireReel(await sous(base, rel), options);
  }
  // Liste vérifiée avant le début du flux. Le producteur ZIP ouvre ensuite chaque membre.
  async function archiveSous(base, rel) {
    const racine = await sous(base, rel);
    if (!racine.infos.isDirectory()) throw erreur(400, 'Ce n’est pas un dossier.');
    const entrees = [];
    let visites = 0, octets = 0;
    async function parcourir(dossier, logique, prefixe, profondeur) {
      if (profondeur > limZip.profondeur) throw erreur(413, 'Dossiers trop imbriqués pour une archive.');
      for (const nom of (await readdir(dossier)).sort()) {
        if (++visites > limZip.visites) throw erreur(413, 'Trop d’éléments à parcourir pour une archive.');
        if (!nomValide(nom)) continue;
        const reelNom = join(dossier, nom), logiqueNom = join(logique, nom);
        const infos = await lstat(reelNom).catch(() => null);
        if (!infos) continue;
        if (infos.isDirectory()) {
          await operation(async () => {
            await parcourir(await ouvrirDossier(reelNom, logiqueNom), logiqueNom, prefixe + nom + '/', profondeur + 1);
          })();
          continue;
        }
        if (!infos.isFile() || infos.nlink !== 1) continue;
        if (infos.size > LIMITE_FICHIER_ZIP) throw erreur(413, 'Un fichier est trop volumineux pour une archive.');
        octets += infos.size;
        if (octets > limZip.octets) throw erreur(413, 'Contenu trop volumineux pour une archive.');
        const cible = logiqueNom.slice(vraieRacine.length + 1);
        const ouvrir = operation(async () => {
          try {
            const courant = await existant(cible);
            if (!identique(courant.infos, infos) || courant.infos.size !== infos.size ||
                courant.infos.mtimeMs !== infos.mtimeMs || courant.infos.ctimeMs !== infos.ctimeMs) return null;
            return (await ouvrirFichier({ ...courant, infos })).fh;
          } catch { return null; }
        });
        entrees.push({ nom: prefixe + nom, taille: infos.size, modifie: infos.mtimeMs, change: infos.ctimeMs, ouvrir });
        if (entrees.length > Math.min(LIMITE_ENTREES_ZIP, limZip.entrees)) throw erreur(413, 'Trop de fichiers pour une archive.');
      }
    }
    await parcourir(racine.reel, racine.cible, '', 0);
    if (!entrees.length) throw erreur(404, 'Dossier vide.');
    return { nom: basename(racine.cible) || 'partage', flux: Readable.from(fluxZip(entrees)), nombre: entrees.length };
  }

  // Favoris et styles de dossiers : un petit fichier JSON dans le dossier de données du portail (jamais dans le dossier partagé).
  const fichierReglages = dossierDonnees ? cheminsDonnees(dossierDonnees).fichiersReglages : null;
  let reglages = null;
  async function chargerReglages() {
    if (!coffre && reglages) return reglages;
    const propres = { favoris: [], styles: {}, etiquettes: {} };
    if (!fichierReglages) return propres;
    try {
      const brut = coffre ? lireEtatFichiers(CLE_REGLAGES_FICHIERS, coffre.lire(CLE_REGLAGES_FICHIERS))
        : JSON.parse(await readFile(fichierReglages, 'utf8'));
      for (const f of brut?.favoris ?? []) { try { segments(f); propres.favoris.push(f); } catch { /* entrée ignorée */ } }
      for (const [c, v] of Object.entries(brut?.styles ?? {})) {
        try { segments(c); if (COULEURS_DOSSIER.includes(v?.couleur) && ICONES_DOSSIER.includes(v?.icone)) propres.styles[c] = { couleur: v.couleur, icone: v.icone }; } catch { /* entrée ignorée */ }
      }
      for (const [c, v] of Object.entries(brut?.etiquettes ?? {})) {
        if (Object.keys(propres.etiquettes).length >= MAX_ETIQUETTES) break;
        try { segments(c); if (COULEURS_DOSSIER.includes(v)) propres.etiquettes[c] = v; } catch { /* entrée ignorée */ }
      }
    } catch { /* premier démarrage ou fichier illisible : on repart de zéro */ }
    if (!coffre) reglages = propres;
    return propres;
  }
  async function sauverReglages(propres, avant) {
    if (!fichierReglages) return;
    if (coffre) {
      if (coffre.lire(CLE_REGLAGES_FICHIERS) !== avant) throw erreur(409, 'Réglages modifiés. Réessayez.');
      ecrireEtatFichiers(coffre, dossierDonnees, CLE_REGLAGES_FICHIERS, propres);
      return;
    }
    const temporaire = fichierReglages + '.tmp';
    await writeFile(temporaire, JSON.stringify(propres), { mode: 0o600 });
    await rename(temporaire, fichierReglages);
  }
  const lireReglages = async () => structuredClone(await chargerReglages());
  async function ecrireReglages({ favoris, style, etiquette }) {
    const avant = coffre?.lire(CLE_REGLAGES_FICHIERS);
    const g = await chargerReglages();
    if (favoris !== undefined) {
      if (!Array.isArray(favoris) || favoris.length > MAX_FAVORIS) throw erreur(400, 'Favoris invalides.');
      const propres = [];
      for (const f of favoris) {
        if (typeof f !== 'string' || !segments(f).length) throw erreur(400, 'Favori invalide.');
        const { reel } = await existant(f);
        if (!(await stat(reel)).isDirectory()) throw erreur(400, 'Un favori doit être un dossier.');
        if (!propres.includes(f)) propres.push(f);
      }
      g.favoris = propres;
    }
    if (style !== undefined) {
      if (!style || typeof style !== 'object' || !segments(style.chemin).length) throw erreur(400, 'Dossier invalide.');
      if (!COULEURS_DOSSIER.includes(style.couleur) || !ICONES_DOSSIER.includes(style.icone)) throw erreur(400, 'Style invalide.');
      const { reel } = await existant(style.chemin);
      if (!(await stat(reel)).isDirectory()) throw erreur(400, 'Ce n’est pas un dossier.');
      if (style.couleur === 'bleu' && style.icone === 'aucune') delete g.styles[style.chemin];       // style par défaut : rien à retenir
      else if (Object.keys(g.styles).length >= MAX_STYLES && !g.styles[style.chemin]) throw erreur(400, 'Trop de dossiers personnalisés.');
      else g.styles[style.chemin] = { couleur: style.couleur, icone: style.icone };
    }
    // Étiquette : une couleur de la liste fermée (ou null pour l'ôter) sur un élément existant ; stockée ici, jamais dans les fichiers.
    if (etiquette !== undefined) {
      if (!etiquette || typeof etiquette !== 'object' || !segments(etiquette.chemin).length) throw erreur(400, 'Élément invalide.');
      if (etiquette.couleur !== null && !COULEURS_DOSSIER.includes(etiquette.couleur)) throw erreur(400, 'Étiquette invalide.');
      await existant(etiquette.chemin);
      if (etiquette.couleur === null) delete g.etiquettes[etiquette.chemin];
      else if (Object.keys(g.etiquettes).length >= MAX_ETIQUETTES && !g.etiquettes[etiquette.chemin]) throw erreur(400, 'Trop d’éléments étiquetés.');
      else g.etiquettes[etiquette.chemin] = etiquette.couleur;
    }
    await sauverReglages(g, avant);
  }
  // Un dossier renommé, déplacé ou mis à la corbeille emporte (ou perd) son style et ses favoris.
  async function reecrireCles(ancien, nouveau) {
    const avant = coffre?.lire(CLE_REGLAGES_FICHIERS);
    const g = await chargerReglages();
    const change = (c) => (c === ancien || c.startsWith(ancien + '/') ? (nouveau === null ? null : nouveau + c.slice(ancien.length)) : c);
    g.favoris = g.favoris.map(change).filter((c) => c !== null);
    g.styles = Object.fromEntries(Object.entries(g.styles).flatMap(([c, v]) => { const n = change(c); return n === null ? [] : [[n, v]]; }));
    g.etiquettes = Object.fromEntries(Object.entries(g.etiquettes).flatMap(([c, v]) => { const n = change(c); return n === null ? [] : [[n, v]]; }));
    await sauverReglages(g, avant).catch(() => {});
    try { await surChemin(ancien, nouveau); } catch { /* le suivi des partages ne doit jamais faire échouer l'action */ }
  }
  const brutRenommer = renommer, brutDeplacer = deplacer, brutSupprimer = supprimer;
  const renommerSuivi = async (rel, nom) => { await brutRenommer(rel, nom); await reecrireCles(rel, joinRel(parentRel(rel), nom)); };
  const deplacerSuivi = async (rel, vers) => { await brutDeplacer(rel, vers); await reecrireCles(rel, joinRel(vers, basename(rel))); };
  const supprimerSuivi = async (rel) => { await brutSupprimer(rel); mesureQuota = null; await reecrireCles(rel, null); };

  const operations = { lister, lire, creerDossier, renommer: renommerSuivi, deplacer: deplacerSuivi,
    supprimer: serialiserCorbeille(supprimerSuivi), televerser: transferer(televerser), lireReglages, ecrireReglages,
    chercher, infosPartage, listerSous, lireSous, archiveSous, copier: transferer(copier), creerFichier, ecrireTexte: transferer(ecrireTexte),
    listerCorbeille: serialiserCorbeille(listerCorbeille), restaurer: serialiserCorbeille(restaurer), purger: serialiserCorbeille(purger),
    existant: async (rel) => { const { cible } = await existant(rel); return { cible, reel: cible }; },
  };
  return Object.fromEntries(Object.entries(operations).map(([nom, faire]) => [nom, operation(faire)]));
}
