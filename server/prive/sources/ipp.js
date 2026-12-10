import { texteAppareil } from './appareils-riches.js';
import { creerTransportPrive } from './destinations.js';
import { lireHPLEDM } from './hp-ledm.js';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { lireOctetsNatifs, adresseNative } from './natif-http.js';

const ATTRIBUTS = ['printer-state', 'printer-state-reasons', 'printer-make-and-model', 'marker-names', 'marker-levels', 'marker-colors', 'printer-up-time', 'printer-impressions-completed'];
const ETATS = { 3: 'Au repos', 4: 'Impression', 5: 'Arrêtée' };
const MOTIFS = { 'cover-open': 'Capot ouvert', 'door-open': 'Porte ouverte',
  'marker-supply-empty': 'Consommables épuisés', 'toner-empty': 'Toner épuisé',
  'output-area-full': 'Bac de sortie plein', paused: 'Imprimante en pause' };
const AVERTISSEMENTS_PAPIER = { 'media-empty': 'Bac vide.', 'media-needed': 'Papier requis.', 'media-jam': 'Bourrage papier signalé.' };
// Une HP ignore parfois « requested-attributes » et renvoie tout (une dizaine de Kio) : marge large.
const LIMITE = 256 * 1024;
const DELAI = 8000;   // une imprimante en veille met plusieurs secondes à répondre

function attribut(tag, nom, valeur) {
  const cle = Buffer.from(nom);
  const texte = Buffer.from(valeur);
  const tailleCle = Buffer.alloc(2), tailleValeur = Buffer.alloc(2);
  tailleCle.writeUInt16BE(cle.length);
  tailleValeur.writeUInt16BE(texte.length);
  return Buffer.concat([Buffer.from([tag]), tailleCle, cle, tailleValeur, texte]);
}

function encoderLectureIPP(uri) {
  return Buffer.concat([
    Buffer.from([1, 1, 0, 0x0b, 0, 0, 0, 1, 1]),
    attribut(0x47, 'attributes-charset', 'utf-8'),
    attribut(0x48, 'attributes-natural-language', 'en'),
    attribut(0x45, 'printer-uri', uri),
    ...ATTRIBUTS.map((nom, i) => attribut(0x44, i === 0 ? 'requested-attributes' : '', nom)),
    Buffer.from([3]),
  ]);
}

// Code d'état IPP (octets 2-3) : 0x0000 ok, 0x0001 ok avec attributs ignorés ou remplacés (une HP l'envoie dès qu'un attribut demandé
// ne lui est pas connu : la réponse est exploitable), 0x0400 et plus : refus (mauvais chemin ou mauvaise adresse d'imprimante, par exemple).
function statutIPP(buffer) {
  return buffer.length >= 4 ? buffer.readUInt16BE(2) : null;
}

export function decoderLectureIPP(buffer) {
  const invalide = () => new Error('Réponse IPP invalide');
  if (buffer.length < 9 || buffer.length > LIMITE || ![1, 2].includes(buffer[0])
      || buffer.readUInt16BE(2) >= 0x100 || buffer.readUInt32BE(4) !== 1) throw invalide();
  const valeurs = Object.create(null);
  let position = 8, groupe, nom;
  function champ() {
    if (position + 2 > buffer.length) throw invalide();
    const taille = buffer.readUInt16BE(position);
    position += 2;
    if (position + taille > buffer.length) throw invalide();
    const valeur = buffer.subarray(position, position + taille);
    position += taille;
    return valeur;
  }
  while (position < buffer.length) {
    const tag = buffer[position++];
    if (tag === 3) return valeurs;
    if (tag <= 0x0f) { groupe = tag; nom = undefined; continue; }
    const cle = champ();
    const donnee = champ();
    if (cle.length) nom = cle.toString('utf8');
    if (groupe !== 4 || !ATTRIBUTS.includes(nom)) continue;
    const entier = tag === 0x21 || tag === 0x23;
    if (entier && donnee.length !== 4) throw invalide();
    (valeurs[nom] ??= []).push(entier ? donnee.readInt32BE() : donnee.toString('utf8'));
  }
  throw invalide();
}

function encre(donnees, noir) {
  const niveaux = donnees['marker-levels'] ?? [];
  const noms = donnees['marker-names'] ?? [];
  const couleurs = donnees['marker-colors'] ?? [];
  const marqueur = noir ? /black|noir|#000000/i : /colour|color|couleur|cyan|magenta|yellow|jaune|tri.?col|cmy|#(?:00ffff|ff00ff|ffff00)/i;
  const connus = niveaux.filter((v, i) => Number.isInteger(v) && v >= 0 && v <= 100 &&
    marqueur.test((noms[i] ?? '') + ' ' + (couleurs[i] ?? '')));
  return connus.length ? Math.min(...connus) : null;
}

// Une panne réseau peut concerner le seul service IPP. La lecture HP LEDM est essayée séparément pour les HP déclarées.
function appelerAvecEtiquette(appeler) {
  return async (url, options) => {
    try { return await appeler(url, options); }
    catch (e) { throw Object.assign(e instanceof Error ? e : new Error('Réseau'), { reseau: true }); }
  };
}

const FORMAT_HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const niveauPourcent = (libelle, valeur) => valeur == null ? [libelle, '—'] : [libelle, valeur, '%'];

// Imprimante qui ne répond pas du tout (éteinte, veille profonde, réseau coupé) : ce n'est pas une panne du portail. La carte reste
// affichée avec le dernier niveau d'encre connu et l'heure de ce relevé ; sans relevé, les niveaux restent « — ».
function injoignable(dernier) {
  return [['État', 'Veille ou injoignable'],
    niveauPourcent('Encre N.', dernier?.noir), niveauPourcent('Encre coul', dernier?.couleur),
    ['Connexion', 'Hors ligne'],
    ...(dernier ? [['Dernier relevé', FORMAT_HEURE.format(dernier.date)]] : [])];
}

// Dernier relevé d'encre gardé sur disque (`fichier`, dans le dossier de données) : l'imprimante dort la plupart du temps et un
// redémarrage du portail effaçait le niveau connu (le widget moyen n'avait alors plus rien à montrer, 25 novembre 2026).
// Seul un vrai relevé est écrit ; un fichier abîmé ou étranger est ignoré.
const niveauValide = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 100);
export function lireDernierReleve(fichier) {
  if (!fichier) return null;
  try {
    const d = JSON.parse(readFileSync(fichier, 'utf8'));
    return d && niveauValide(d.noir) && niveauValide(d.couleur) && (d.noir !== null || d.couleur !== null)
      && Number.isSafeInteger(d.date) && d.date > 0 ? { noir: d.noir, couleur: d.couleur, date: d.date } : null;
  } catch { return null; }
}

// Historique d'encre, dans le même fichier : un point par jour (heure de Paris), le dernier niveau du jour, 90 au plus.
const JOURS_GARDES = 90;
const FORMAT_JOUR = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Paris' });
export function lireHistoriqueEncre(fichier) {
  if (!fichier) return [];
  try {
    return JSON.parse(readFileSync(fichier, 'utf8')).historique
      .filter((p) => /^\d{4}-\d\d-\d\d$/.test(p?.jour) && niveauValide(p.noir) && niveauValide(p.couleur))
      .slice(-JOURS_GARDES).map(({ jour, noir, couleur }) => ({ jour, noir, couleur }));
  } catch { return []; }
}

export function creerImprimanteIPP(env, appelerBrut, horloge = Date.now, { fichier } = {}) {
  if (!env.IMPRIMANTE_URL) return null;
  const base = adresseNative(env.IMPRIMANTE_URL);
  if (!base.port) base.port = '631';
  const appeler = appelerAvecEtiquette(appelerBrut ?? creerTransportPrive(base));
  let candidatMemorise = null;
  let dernier = lireDernierReleve(fichier);   // dernier relevé réussi : { noir, couleur, date }
  let historique = lireHistoriqueEncre(fichier);
  const adresseHpMemeHote = new URL(base.href);
  adresseHpMemeHote.protocol = 'http:';
  adresseHpMemeHote.port = '';
  adresseHpMemeHote.pathname = '/';
  function memoriserEncre(noir, couleur) {
    if (noir === null && couleur === null) return;
    const change = noir !== dernier?.noir || couleur !== dernier?.couleur;
    dernier = { noir: noir ?? dernier?.noir ?? null, couleur: couleur ?? dernier?.couleur ?? null, date: horloge() };
    const jour = FORMAT_JOUR.format(dernier.date);
    if (!change && historique.at(-1)?.jour === jour) return;
    historique = [...historique.filter((p) => p.jour !== jour), { jour, noir: dernier.noir, couleur: dernier.couleur }].slice(-JOURS_GARDES);
    if (!fichier) return;
    try {
      // Écriture atomique : un arrêt en cours d'écriture ne laisse jamais un fichier tronqué.
      mkdirSync(dirname(fichier), { recursive: true, mode: 0o700 });
      writeFileSync(fichier + '.tmp', JSON.stringify({ ...dernier, historique }), { mode: 0o600 });
      renameSync(fichier + '.tmp', fichier);
    } catch { /* Le relevé reste disponible en mémoire si le disque est indisponible. */ }
  }
  const lireHP = (adresse, options) => lireHPLEDM(adresse, appelerBrut ?? creerTransportPrive(adresse, options));
  function mesuresHP(hp) {
    memoriserEncre(hp.noir, hp.couleur);
    return [['État', hp.etat], niveauPourcent('Encre N.', hp.noir),
      niveauPourcent('Encre coul', hp.couleur), ['Connexion', 'En ligne'],
      ...(hp.pages !== null ? [['Impressions', hp.pages]] : [])];
  }
  return async () => {
    // Une HP peut répondre au serveur web tout en laissant expirer toutes ses lectures IPP.
    // Le choix reste limité à la même imprimante, déclarée comme HP dans la configuration privée.
    let hp;
    if (env.HP_DESKJET_URL && adresseNative(env.HP_DESKJET_URL).hostname === base.hostname) {
      try {
        hp = await lireHP(env.HP_DESKJET_URL);
        if (hp.etat !== 'État non communiqué') return mesuresHP(hp);
      } catch { /* Les autres firmwares HP peuvent encore répondre en IPP. */ }
    }
    const schema = base.protocol === 'https:' ? 'ipps://' : 'ipp://';
    // La HP DeskJet 2700 répond à l'IPP sur « / » (et ne répond pas sur /ipp/print) ; d'autres modèles font l'inverse.
    // Chaque essai associe un chemin HTTP à l'adresse d'imprimante (« printer-uri ») annoncée dans la requête : une HP qui reçoit
    // une adresse différente du chemin appelé peut répondre « non trouvé » (0x0406). On essaie donc « / » avec l'adresse « / », puis
    // « / » avec /ipp/print, puis /ipp/print ; l'essai qui a réussi est mémorisé.
    const candidats = base.pathname === '/'
      ? [['/', '/'], ['/', '/ipp/print'], ['/ipp/print', '/ipp/print']]
      : [[base.pathname, base.pathname]];
    const memorise = candidatMemorise?.join('→');
    if (memorise) candidats.sort((a, b) => (b.join('→') === memorise) - (a.join('→') === memorise));
    let reponse, derniere, choisi;
    for (const candidat of candidats) {
      const [chemin, cheminUri] = candidat;
      const url = new URL(base.href); url.pathname = chemin;
      try {
        const essai = await lireOctetsNatifs(url, {
          method: 'POST', headers: { 'Content-Type': 'application/ipp', Accept: 'application/ipp' },
          body: encoderLectureIPP(schema + url.host + cheminUri),
        }, { appeler, types: ['application/ipp'], limite: LIMITE, delai: DELAI });
        const statut = statutIPP(essai.octets);
        if (statut === null || statut >= 0x0400) throw new Error('Réponse IPP refusée');
        reponse = essai; choisi = candidat; break;
      } catch (e) {
        derniere = e;
        if (e.reseau) break;   // aucune réponse : inutile d'essayer d'autres chemins, l'imprimante dort ou est éteinte
      }
    }
    if (!reponse) {
      if (hp) return mesuresHP(hp);
      if (derniere?.reseau) {
        // Certaines HP DeskJet 2700 répondent au HTTP LEDM sur le même hôte alors que
        // leur port IPP ne répond pas. L’adresse IPP, déjà configurée explicitement,
        // borne l’essai au même appareil et le lecteur LEDM n’envoie que des GET.
        if (!env.HP_DESKJET_URL) {
          try {
            return mesuresHP(await lireHP(adresseHpMemeHote.href, { localeSeulement: true }));
          } catch { /* L’imprimante peut être hors ligne ou utiliser un autre service. */ }
        }
        return injoignable(dernier);
      }
      throw derniere ?? new Error('Imprimante indisponible');
    }
    candidatMemorise = choisi;
    let donnees;
    try { donnees = decoderLectureIPP(reponse.octets); }
    catch (erreur) { if (hp) return mesuresHP(hp); throw erreur; }
    const noir = hp?.noir ?? encre(donnees, true), couleur = hp?.couleur ?? encre(donnees, false);
    memoriserEncre(noir, couleur);
    const raisonsBrutes = donnees['printer-state-reasons'] ?? [];
    const sansSeverite = r => String(r).replace(/-(?:warning|report|error)$/, '');
    const raisons = raisonsBrutes.map(sansSeverite);
    // Sans suffixe, IPP donne à la raison la sévérité erreur. « none » et la veille ne sont pas des incidents.
    const incidents = raisonsBrutes.map(String).filter(r => !/-(?:warning|report)$/.test(r)
      && !['none', 'power-save'].includes(sansSeverite(r))).map(sansSeverite);
    const code = donnees['printer-state']?.[0];
    const etat = incidents.length ? 'Arrêtée'
      : raisons.includes('power-save') ? 'En veille'
      : (Number.isInteger(code) && ETATS[code]) || 'État non communiqué';
    const motif = incidents.find(r => Object.hasOwn(MOTIFS, r));
    const annoncesPapier = Object.entries(AVERTISSEMENTS_PAPIER)
      .filter(([raison]) => raisonsBrutes.includes(raison + '-warning') && !incidents.includes(raison))
      .map(([, message]) => message).join(' ');
    const pages = hp?.pages ?? donnees['printer-impressions-completed']?.[0];
    const modele = texteAppareil(donnees['printer-make-and-model']?.[0]);
    return [['État', etat],
      niveauPourcent('Encre N.', noir), niveauPourcent('Encre coul', couleur),
      ['Connexion', 'En ligne'],
      ...(modele ? [['Modèle', modele]] : []),
      ...(incidents.includes('media-empty') ? [['Bac', 'Vide']] : incidents.includes('media-needed') ? [['Bac', 'Papier requis']] : []),
      ...(incidents.includes('media-jam') ? [['Papier', 'Bourrage']] : []),
      ...(annoncesPapier ? [['Avertissement papier', annoncesPapier]] : []),
      ...(raisons.includes('marker-supply-empty') ? [['Consommables', 'Épuisés']] : raisons.includes('marker-supply-low') ? [['Consommables', 'Niveau bas']] : []),
      ...(motif ? [['Motif', MOTIFS[motif]]] : []),
      ...(Number.isSafeInteger(pages) && pages >= 0 ? [['Impressions', pages]] : [])];
  };
}
