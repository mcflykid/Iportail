import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { lireOctetsNatifs } from './natif-http.js';

const HOTES = {
  playstation: new Set(['static-resource.np.community.playstation.net', 'psnobj.prod.dl.playstation.net',
    'trophy01.np.community.playstation.net', 'image.api.playstation.com']),
  xbox: new Set(['images-eds.xboxlive.com', 'images-eds-ssl.xboxlive.com', 'avatar-ssl.xboxlive.com',
    'xboxuserrp-uds.xboxlive.com', 'store-images.s-microsoft.com']),
};
const LIMITE = 2 * 1024 * 1024;   // 2 Mo : jaquettes Xbox d'images-eds ≈ 1,4 Mo, non réductibles (journal du 26/11/2026)
const DUREE = 10 * 60_000;
// Listes de jeux et de trophées (#877) : 512 identifiants au plus, 32 Mo d'images gardées en mémoire ;
// au-delà, les plus anciennes sont relues à la demande. Quatre téléchargements à la fois, 96 demandes en attente.
const ENTREES = 512;
const BUDGET = 32 * 1024 * 1024;
const PARALLELES = 4;
const ATTENTE = 96;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Types annoncés acceptés au téléchargement ; le contenu est ensuite vérifié octet par octet (signatureImage).
const TYPES_ACCEPTES = [...TYPES, 'image/jpg', 'application/octet-stream', 'binary/octet-stream'];
const FORMAT = /^[a-f0-9]{24}$/;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function urlAvatar(nom, adresse) {
  if (!Object.hasOwn(HOTES, nom) || typeof adresse !== 'string' || adresse.length > 2048) return null;
  let url;
  try { url = new URL(adresse); } catch { return null; }
  if (!HOTES[nom].has(url.hostname) || url.port || url.username || url.password || url.hash) return null;
  // Les catalogues peuvent encore renvoyer des liens HTTP sur ces CDN connus.
  if (url.protocol === 'http:') url.protocol = 'https:';
  // Xbox sert des images en pleine taille (photo de profil 1080 px, jaquettes plus grandes encore) qui dépassaient la limite :
  // toutes les images Xbox échouaient (404 côté portail, 26/11/2026). Ses CDN savent réduire l'image avec w et h.
  // Seul store-images.s-microsoft.com accepte w et h : images-eds(-ssl).xboxlive.com répond 400 avec eux (journal du 26/11/2026).
  if (url.hostname === 'store-images.s-microsoft.com' && !url.searchParams.has('w')) { url.searchParams.set('w', '256'); url.searchParams.set('h', '256'); }
  return url.protocol === 'https:' ? url : null;
}

function signatureImage(octets, type) {
  if (type === 'image/png') return octets.subarray(0, 8).equals(PNG);
  if (type === 'image/jpeg') return octets[0] === 255 && octets[1] === 216 && octets[2] === 255;
  return octets.toString('ascii', 0, 4) === 'RIFF' && octets.toString('ascii', 8, 12) === 'WEBP';
}

export function creerAvatars(appeler = fetch, horloge = Date.now, journal = () => {}) {
  const entrees = new Map();
  const chargees = new Set();   // ordre d'arrivée en mémoire, pour libérer d'abord les plus anciennes
  const file = [];
  let actifs = 0, octets = 0;
  function memoriser(cle, charger) {
    const date = horloge();
    let existant;
    for (const [id, entree] of entrees) {
      if (entree.fin <= date) oublier(id);
      else if (entree.cle === cle) existant = id;
    }
    // Une image redonnée par le relevé suivant est encore affichée : elle passe en dernier dans l'ordre d'éviction (#878).
    if (existant) {
      const entree = entrees.get(existant);
      entrees.delete(existant);
      entrees.set(existant, entree);
      return existant;
    }
    if (entrees.size >= ENTREES) oublier(entrees.keys().next().value);
    const id = randomBytes(12).toString('hex');
    entrees.set(id, { cle, charger, fin: date + DUREE });
    return id;
  }
  function liberer(id) {
    const entree = entrees.get(id);
    if (entree?.resultat) octets -= entree.resultat.octets.length;
    if (entree) entree.resultat = undefined;
    chargees.delete(id);
  }
  function oublier(id) { liberer(id); entrees.delete(id); }
  function garder(id, entree, resultat) {
    entree.resultat = resultat;
    if (!resultat) return;
    octets += resultat.octets.length;
    chargees.add(id);
    for (const ancienne of chargees) {
      if (octets <= BUDGET || ancienne === id) break;
      liberer(ancienne);
    }
  }
  // Une place de téléchargement ; sans place libre, la demande attend son tour dans une file bornée.
  async function place() {
    if (actifs < PARALLELES) { actifs++; return true; }
    if (file.length >= ATTENTE) return false;
    await new Promise((ok) => file.push(ok));
    return true;
  }
  function rendrePlace() {
    const suivante = file.shift();
    if (suivante) suivante();
    else actifs--;
  }
  function inscrire(nom, adresse) {
    const url = urlAvatar(nom, adresse);
    if (!url) return null;
    return memoriser(url.href, async () => {
      try {
        const { octets } = await lireOctetsNatifs(url, {
          headers: { Accept: TYPES.join(', ') },
        }, { appeler, types: TYPES_ACCEPTES, limite: LIMITE });
        // Le type annoncé n'est pas toujours exact (images-eds, 26/11/2026) : le vrai format se lit dans les premiers octets.
        const type = TYPES.find((t) => signatureImage(octets, t));
        if (type) return { octets, type };
        journal(`Image ${nom} refusée (${url.hostname}) : contenu non reconnu`);
        return null;
      } catch (e) {
        // Hôte et cause seulement (jamais l'adresse complète, qui peut contenir des identifiants de profil).
        journal(`Image ${nom} indisponible (${url.hostname}) : ${e.statutHttp ? `HTTP ${e.statutHttp}, type « ${e.typeRecu} », ${e.tailleRecue || '?'} octets` : e.message}`);
        throw e;
      }
    });
  }
  function demo(nom) {
    if (!Object.hasOwn(HOTES, nom)) return null;
    return memoriser('demo:' + nom, async () => ({
      octets: await readFile(new URL('../../../assets/avatars-demo/' + nom + '.png', import.meta.url)), type: 'image/png',
    }));
  }
  async function image(id) {
    if (typeof id !== 'string' || !FORMAT.test(id)) return null;
    const entree = entrees.get(id);
    if (!entree || entree.fin <= horloge()) return null;
    if (entree.resultat !== undefined) return entree.resultat;
    entree.enCours ??= (async () => {
      if (!await place()) return null;
      try {
        const resultat = await entree.charger().catch(() => null);
        if (entrees.get(id) === entree) garder(id, entree, resultat);
        return resultat;
      } finally { rendrePlace(); }
    })().finally(() => { entree.enCours = null; });
    return entree.enCours;
  }
  return { inscrire, demo, image };
}
