// Partages publics en lecture seule. Les mutations administratives et les
// réservations sont validées sur disque avant de devenir visibles en mémoire.
import { cheminsDonnees } from '../../../server/chemins-donnees.js';
import { CLE_PARTAGES_FICHIERS, ecrireEtatFichiers, lireEtatFichiers } from '../../../server/prive/fichiers-coffre.js';
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { ecrireJsonDurable, segments } from './fichiers.js';

const erreur = (statut, message) => Object.assign(new Error(message), { statut });
const FORMAT_ID = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const DUREES = Object.freeze({ '1h': 3600e3, '1j': 86400e3, '7j': 7 * 86400e3, '30j': 30 * 86400e3, '90j': 90 * 86400e3 });
const MAX_PARTAGES = 200, MAX_TELECHARGEMENTS = 10000, VIE_JETON_MS = 3600e3;
const MAX_STOCKAGE = 4 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/, SEL = /^[a-f0-9]{32}$/;
const deriver = (mdp, sel) => new Promise((resolve, reject) => scrypt(mdp, sel, 32, { N: 16384, r: 8, p: 1 }, (e, cle) => (e ? reject(e) : resolve(cle))));
const idValide = (id) => typeof id === 'string' && FORMAT_ID.test(id);
const stockageIndisponible = () => erreur(503, 'Stockage des partages indisponible.');
function verifierChemin(cible) {
  try { return typeof cible === 'string' && segments(cible).length > 0; }
  catch { return false; }
}
const verifierLimite = (limite) => limite === null || (Number.isInteger(limite) && limite >= 1 && limite <= MAX_TELECHARGEMENTS);

// Code court d'un lien, affiché dans Fichiers et noté dans le journal des connexions à chaque ouverture :
// il permet de reconnaître le lien sans pouvoir s'en servir (32 bits d'une empreinte de l'identifiant de 128 bits).
export const codePartage = (id) => createHash('sha256').update('partage:' + id).digest('hex').slice(0, 8);

export function creerPartages({ dossierDonnees, fichiers, coffre, journal = () => {}, maintenant = () => Date.now() }) {
  if (!dossierDonnees || !fichiers) return null;
  const chemin = cheminsDonnees(dossierDonnees).fichiersPartages;
  let chargement, valeurCoffre, ecriture = Promise.resolve(), panne = false;
  async function lireEtatFichier() {
    let fh;
    try { fh = await open(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (e) {
      if (e.code === 'ENOENT') return { secret: randomBytes(32).toString('hex'), partages: {} };
      throw e;
    }
    try {
      const infos = await fh.stat();
      if (!infos.isFile() || infos.size > MAX_STOCKAGE) throw stockageIndisponible();
      const tampon = Buffer.alloc(infos.size + 1);
      const { bytesRead } = await fh.read(tampon, 0, tampon.length, 0);
      if (bytesRead !== infos.size) throw stockageIndisponible();
      return JSON.parse(tampon.subarray(0, bytesRead).toString('utf8'));
    } finally { await fh.close(); }
  }
  async function lireEtat() {
    const brut = coffre ? (valeurCoffre === undefined ? { secret: randomBytes(32).toString('hex'), partages: {} }
      : lireEtatFichiers(CLE_PARTAGES_FICHIERS, valeurCoffre)) : await lireEtatFichier();
    if (typeof brut?.secret !== 'string' || !HASH.test(brut.secret) ||
        !brut.partages || typeof brut.partages !== 'object' || Array.isArray(brut.partages) ||
        Object.keys(brut.partages).length > MAX_PARTAGES) throw stockageIndisponible();
    const partages = {};
    for (const [id, p] of Object.entries(brut.partages)) {
      const sansMotDePasse = p?.hash === undefined && p?.sel === undefined;
      const protege = typeof p?.hash === 'string' && HASH.test(p.hash) && typeof p.sel === 'string' && SEL.test(p.sel);
      if (!idValide(id) || !verifierChemin(p?.chemin) || typeof p.nom !== 'string' || !['fichier', 'dossier'].includes(p.type) ||
          !Number.isSafeInteger(p.cree) || p.cree < 0 || !Number.isSafeInteger(p.cree + DUREES['90j']) ||
          (p.expire !== null && (!Number.isSafeInteger(p.expire) || p.expire < p.cree)) ||
          !verifierLimite(p.limite) || !Number.isSafeInteger(p.telechargements) || p.telechargements < 0 ||
          !(sansMotDePasse || protege)) continue;
      // Les anciens liens sans échéance ont maintenant une échéance calculée depuis leur création.
      partages[id] = { ...p, expire: Math.min(p.expire ?? Infinity, p.cree + DUREES['90j']) };
    }
    return { secret: brut.secret, partages };
  }
  function charger() {
    if (panne) return Promise.reject(stockageIndisponible());
    if (coffre && coffre.lire(CLE_PARTAGES_FICHIERS) !== valeurCoffre) {
      valeurCoffre = coffre.lire(CLE_PARTAGES_FICHIERS);
      chargement = undefined;
    }
    return chargement ??= lireEtat().catch(() => { chargement = undefined; throw stockageIndisponible(); });
  }
  function modifier(action) {
    const courant = ecriture.then(async () => {
      const chargementCourant = charger();
      const avant = valeurCoffre;
      const g = await chargementCourant;
      if (coffre && coffre.lire(CLE_PARTAGES_FICHIERS) !== avant) throw stockageIndisponible();
      const copie = { ...g.partages };
      const projet = action(copie);
      if (!projet) return false;
      const suivant = { secret: g.secret, partages: copie };
      try {
        if (Buffer.byteLength(JSON.stringify(suivant)) > MAX_STOCKAGE) throw stockageIndisponible();
        if (coffre) {
          ecrireEtatFichiers(coffre, dossierDonnees, CLE_PARTAGES_FICHIERS, suivant);
          valeurCoffre = coffre.lire(CLE_PARTAGES_FICHIERS);
        } else await ecrireJsonDurable(chemin, suivant);
      } catch (e) {
        // Après une erreur de synchronisation, la version durable est incertaine.
        // Suspendre les liens jusqu'au redémarrage, sans revenir à un ancien compteur.
        panne = e.renomme === true;
        journal('[partages] enregistrement impossible');
        throw stockageIndisponible();
      }
      chargement = Promise.resolve(suivant);
      return projet.resultat ?? true;
    });
    ecriture = courant.catch(() => {});
    return courant;
  }
  const expire = (p) => p.expire <= maintenant();
  const epuise = (p) => p.limite !== null && p.telechargements >= p.limite;
  const disponible = (p) => p && !expire(p) && !epuise(p);
  const presenter = (p) => ({ nom: p.nom, chemin: p.chemin, type: p.type, cree: p.cree, expire: p.expire, limite: p.limite,
    telechargements: p.telechargements, protege: Boolean(p.hash), actif: Boolean(disponible(p)) });

  async function creer({ chemin: cible, duree = '7j', motDePasse = '', limite = null }) {
    if (!verifierChemin(cible)) throw erreur(400, 'Choisissez un fichier ou un dossier.');
    if (typeof duree !== 'string' || !Object.hasOwn(DUREES, duree)) throw erreur(400, 'Durée invalide (90 jours maximum).');
    if (typeof motDePasse !== 'string' || (motDePasse && (motDePasse.length < 8 || motDePasse.length > 128))) throw erreur(400, 'Mot de passe : 8 à 128 caractères.');   // 8 au moins depuis le 26/11/2026 (revue de sécurité)
    if (!verifierLimite(limite)) throw erreur(400, 'Limite de téléchargements invalide.');
    const infos = await fichiers.infosPartage(cible);
    const protection = {};
    if (motDePasse) {
      const sel = randomBytes(16);
      protection.sel = sel.toString('hex');
      protection.hash = (await deriver(motDePasse, sel)).toString('hex');
    }
    const resultat = await modifier((partages) => {
      if (Object.keys(partages).length >= MAX_PARTAGES) throw erreur(409, 'Trop de partages : révoquez-en.');
      let id;
      do { id = randomBytes(16).toString('base64url'); } while (Object.hasOwn(partages, id));
      const cree = maintenant();
      const p = { chemin: cible, type: infos.type, nom: infos.nom, cree, expire: cree + DUREES[duree], limite, telechargements: 0, ...protection };
      partages[id] = p;
      return { resultat: { id, code: codePartage(id), ...presenter(p) } };
    });
    journal('[partages] lien créé');
    return resultat;
  }
  async function lister() {
    const g = await charger();
    return Object.entries(g.partages).map(([id, p]) => ({ id, code: codePartage(id), ...presenter(p) })).sort((a, b) => b.cree - a.cree);
  }
  async function revoquer(id) {
    if (!idValide(id)) throw erreur(404, 'Partage introuvable.');
    await modifier((partages) => {
      if (!Object.hasOwn(partages, id)) throw erreur(404, 'Partage introuvable.');
      delete partages[id];
      return {};
    });
    journal('[partages] lien révoqué');
  }
  const transferts = new Map();
  function transfertValide(id, ticket, ressource) {
    const t = typeof ticket === 'string' && FORMAT_ID.test(ticket) ? transferts.get(ticket) : null;
    return t && t.id === id && t.ressource === ressource && t.fin > maintenant() && !t.complet ? t : null;
  }
  async function emettreTransfert(id, ressource) {
    if (typeof ressource !== 'string' || !ressource || ressource.length > 1024 || !await trouver(id)) return null;
    for (const [ticket, t] of transferts) if (!t.actif && t.fin <= maintenant()) transferts.delete(ticket);
    if (transferts.size >= 512) return null;
    let ticket;
    do { ticket = randomBytes(16).toString('base64url'); } while (transferts.has(ticket));
    transferts.set(ticket, { id, ressource, fin: maintenant() + 10 * 60_000, actif: false, compte: false, complet: false });
    return ticket;
  }
  async function trouver(id, { ticket, ressource } = {}) {
    if (!idValide(id)) return null;
    const g = await charger().catch(() => null);
    const p = g?.partages[id];
    return p && !expire(p) && (!epuise(p) || transfertValide(id, ticket, ressource)?.compte) ? { ...p } : null;
  }
  async function verifierMotDePasse(p, mdp) {
    if (!p.hash) return true;
    if (typeof mdp !== 'string' || !mdp || mdp.length > 128) return false;
    return timingSafeEqual(await deriver(mdp, Buffer.from(p.sel, 'hex')), Buffer.from(p.hash, 'hex'));
  }
  const signer = (secret, base, hash) => createHmac('sha256', secret).update(base + hash).digest('base64url');
  async function emettreJeton(id, p) {
    const courant = await trouver(id);
    if (!courant || !p.hash || courant.hash !== p.hash) return null;
    const g = await charger();
    const fin = Math.min(maintenant() + VIE_JETON_MS, courant.expire);
    const base = `${id}.${fin}`;
    return base + '.' + signer(g.secret, base, p.hash);
  }
  async function jetonValide(id, p, jeton, transfert) {
    const courant = await trouver(id, transfert);
    if (!courant || courant.hash !== p.hash) return false;
    if (!p.hash) return true;
    if (typeof jeton !== 'string' || jeton.length > 100) return false;
    const m = /^([A-Za-z0-9_-]{22})\.(\d{10,14})\.([A-Za-z0-9_-]{43})$/.exec(jeton);
    if (!m || m[1] !== id || Number(m[2]) <= maintenant() || Number(m[2]) > courant.expire) return false;
    const g = await charger();
    const attendu = signer(g.secret, `${id}.${m[2]}`, p.hash);
    return timingSafeEqual(Buffer.from(m[3]), Buffer.from(attendu));
  }
  async function reserver(id) {
    if (!idValide(id)) return false;
    return modifier((partages) => {
      const p = partages[id];
      if (!disponible(p) || p.telechargements >= Number.MAX_SAFE_INTEGER) return null;
      partages[id] = { ...p, telechargements: p.telechargements + 1 };
      return {};
    }).catch(() => false);
  }
  async function rendre(id) {
    if (!idValide(id)) return;
    await modifier((partages) => {
      const p = partages[id];
      if (!p || p.telechargements <= 0) return null;
      partages[id] = { ...p, telechargements: p.telechargements - 1 };
      return {};
    });
  }
  async function ouvrirTransfert(id, { ticket, ressource } = {}) {
    const t = transfertValide(id, ticket, ressource);
    if (!t || t.actif) return null;
    t.actif = true;
    const premier = !t.compte;
    if (premier && !await reserver(id)) { t.actif = false; return null; }
    if (!premier && !await trouver(id, { ticket, ressource })) { t.actif = false; return null; }
    let fini = false;
    return {
      premierOctet() { if (!fini) t.compte = true; },
      async terminer({ complet = false } = {}) {
        if (fini) return;
        fini = true;
        t.complet = complet && t.compte;
        try { if (premier && !t.compte) await rendre(id); }
        finally { t.actif = false; if (t.complet) transferts.delete(ticket); }
      },
    };
  }
  async function suivre(ancien, nouveau) {
    await modifier((partages) => {
      let change = false;
      for (const [id, p] of Object.entries(partages)) {
        if (p.chemin !== ancien && !p.chemin.startsWith(ancien + '/')) continue;
        change = true;
        if (nouveau === null) delete partages[id];
        else {
          const cible = nouveau + p.chemin.slice(ancien.length);
          partages[id] = { ...p, chemin: cible, nom: cible.split('/').at(-1) };
        }
      }
      return change ? {} : null;
    });
  }
  return { creer, lister, revoquer, trouver, verifierMotDePasse, emettreJeton, jetonValide, reserver, rendre, emettreTransfert, ouvrirTransfert, suivre, attendre: () => ecriture };
}
