// Derniers relevés des widgets, gardés dans le navigateur pour un affichage immédiat à l’ouverture.
// Le widget montre aussitôt la dernière valeur connue, avec son âge réel (« il y a 2 min »), puis la remplace
// dès que la lecture réseau répond. Une lecture en échec remplace la valeur affichée et efface la valeur
// gardée : jamais d’ancienne valeur qui masque une panne, ni maintenant ni à la prochaine ouverture.
// Cloisonnement :
// - sans session (visiteur), seules les routes publiques sont gardées, dans localStorage ;
// - avec une session, tout est gardé dans sessionStorage (propre à l’onglet) et effacé au verrouillage,
//   à la déconnexion, à l’expiration et à chaque changement de session. Un visiteur ne lit donc jamais
//   ce qu’une session a reçu, même une route publique.
// Bornes : 48 entrées, 16 Kio par entrée, 24 h d’âge, au plus une écriture par minute et par route si la
// donnée ne change pas.
import { reinitialiserHistoriqueApps } from './bibliotheque.js';
import { viderRecherchesPrivees } from './historique-recherche.js';
import { viderHistoriques } from './historique-courbes.js';

const PREFIXE = 'iportail-memoire-widgets:';
export const BORNES = Object.freeze({ entrees: 48, octets: 16_384, age: 86_400_000, ecriture: 60_000 });

// Une entrée enveloppe la donnée (texte JSON échappé) : sa taille stockée est bornée au double.
const ENTREE_MAX = BORNES.octets * 2;
let session = false;
let generation = 0;
const dernieres = new Map();   // dernière écriture par route : { texte, t }

function stockage(prive) {
  try { return prive ? globalThis.sessionStorage : globalThis.localStorage; } catch { return null; }
}

function cles(magasin) {
  const liste = [];
  for (let i = 0; i < magasin.length; i++) {
    const cle = magasin.key(i);
    if (cle?.startsWith(PREFIXE)) liste.push(cle);
  }
  return liste;
}

// Date d’écriture d’une entrée ; une entrée illisible compte comme la plus ancienne et part en premier.
function dateEntree(magasin, cle) {
  try { return Number(JSON.parse(magasin.getItem(cle) ?? '{}')?.t) || 0; } catch { return 0; }
}

function effacer(magasin) {
  if (!magasin) return;
  try { for (const cle of cles(magasin)) magasin.removeItem(cle); } catch { /* stockage indisponible */ }
}

// Appelé par la connexion à chaque changement de jeton : `active` dit si un jeton est connu, `quitte` si un
// jeton précédent existait (déconnexion ou autre session). Quitter une session efface sa mémoire ; reprendre
// la session de l’onglet après un rechargement (aucun jeton connu avant) la conserve.
export function definirSessionMemoire(active, quitte = false) {
  const precedente = session;
  session = Boolean(active);
  if (precedente && (!session || quitte)) viderMemoirePrivee();
  else if (!precedente && session) {
    reinitialiserHistoriqueApps(true);
    viderRecherchesPrivees();
  }
}

// Verrouillage, déconnexion ou vue publique au démarrage : la mémoire de session disparaît, et les lectures
// encore en vol ne peuvent plus l’écrire.
export function viderMemoirePrivee() {
  generation++;
  dernieres.clear();
  viderHistoriques();
  reinitialiserHistoriqueApps(session);
  viderRecherchesPrivees();
  effacer(stockage(true));
}

// Jeton à prendre AVANT la lecture réseau : une réponse arrivée après un effacement n’est pas gardée.
export function jetonMemoire() {
  return { generation, session };
}

const magasinPour = (chemin, enSession) => {
  // Une route d’administration n’est jamais gardée hors session.
  if (!enSession && chemin.startsWith('/admin/')) return null;
  return stockage(enSession);
};

// Lecture en échec (réponse en erreur, ou dernière collecte du serveur en échec) : la valeur gardée est oubliée.
export function oublier(chemin) {
  dernieres.delete(chemin);
  try { magasinPour(chemin, session)?.removeItem(PREFIXE + chemin); } catch { /* stockage indisponible */ }
}

export function memoriser(chemin, valeur, info, jeton = jetonMemoire(), maintenant = Date.now()) {
  if (jeton.generation !== generation || jeton.session !== session) return;
  if (info?.echec || valeur == null || typeof valeur !== 'object') return oublier(chemin);
  const magasin = magasinPour(chemin, session);
  if (!magasin) return;
  let texte;
  try { texte = JSON.stringify(valeur); } catch { return; }
  if (texte.length > BORNES.octets) return;
  const precedente = dernieres.get(chemin);
  if (precedente?.texte === texte && maintenant - precedente.t < BORNES.ecriture) return;
  const mesure = maintenant - (Number.isFinite(info?.age) ? info.age : 0);
  const entree = JSON.stringify({ t: maintenant, m: mesure, c: Number.isFinite(info?.cycle) ? info.cycle : null, d: texte });
  // Même borne qu’à la relecture : une entrée gardée est toujours relisible.
  if (entree.length > ENTREE_MAX) return;
  try {
    const cle = PREFIXE + chemin;
    if (magasin.getItem(cle) === null) {
      // Nouvelle route : les plus anciennes entrées laissent la place.
      const existantes = cles(magasin).map((k) => [k, dateEntree(magasin, k)])
        .sort((a, b) => a[1] - b[1]);
      for (const [k] of existantes.slice(0, Math.max(0, existantes.length - BORNES.entrees + 1))) magasin.removeItem(k);
    }
    magasin.setItem(cle, entree);
    dernieres.set(chemin, { texte, t: maintenant });
  } catch { /* quota atteint ou stockage refusé : la mémoire reste un confort */ }
}

// Dernière valeur gardée pour cette route, avec l’âge de sa mesure, ou null.
export function relire(chemin, maintenant = Date.now()) {
  const magasin = magasinPour(chemin, session);
  if (!magasin) return null;
  let brut;
  try { brut = magasin.getItem(PREFIXE + chemin); } catch { return null; }
  if (!brut) return null;
  try {
    if (brut.length > ENTREE_MAX) throw new RangeError('entrée trop grande');
    const { m, c, d } = JSON.parse(brut);
    const age = maintenant - m;
    if (!Number.isFinite(age) || age < 0 || age > BORNES.age || typeof d !== 'string') {
      magasin.removeItem(PREFIXE + chemin);
      return null;
    }
    const valeur = JSON.parse(d);
    if (valeur == null || typeof valeur !== 'object') return null;
    return { valeur, info: { age, recu: maintenant, cycle: c > 0 ? c : null, echec: false } };
  } catch {
    // Entrée illisible (corrompue, tronquée ou trop grande) : on la retire pour qu’elle ne revienne pas.
    try { magasin.removeItem(PREFIXE + chemin); } catch { /* stockage indisponible */ }
    return null;
  }
}
