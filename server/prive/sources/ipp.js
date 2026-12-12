import { texteAppareil } from './appareils-riches.js';
import { creerTransportPrive } from './destinations.js';
import { lireHPLEDM } from './hp-ledm.js';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { lireOctetsNatifs, adresseNative } from './natif-http.js';
import { signalCollecte } from '../../sources/annulation.js';

const ATTRIBUTS = ['printer-state', 'printer-state-reasons', 'printer-make-and-model', 'marker-names', 'marker-levels', 'marker-colors', 'printer-up-time', 'printer-impressions-completed'];
const ETATS = { 3: 'Au repos', 4: 'Impression', 5: 'Arrêtée' };
const MOTIFS = { 'cover-open': 'Capot ouvert', 'door-open': 'Porte ouverte',
  'marker-supply-empty': 'Consommables épuisés', 'toner-empty': 'Toner épuisé',
  'output-area-full': 'Bac de sortie plein', paused: 'Imprimante en pause', shutdown: 'Imprimante arrêtée' };
const AVERTISSEMENTS_PAPIER = { 'media-empty': 'Bac vide.', 'media-needed': 'Papier requis.', 'media-jam': 'Bourrage papier signalé.' };
const NON_COMMUNIQUE = 'État non communiqué';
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

function etatIPP(donnees) {
  const code = donnees['printer-state']?.[0];
  const brutes = (donnees['printer-state-reasons'] ?? []).filter(r => typeof r === 'string' && /^[a-z][a-z0-9._-]{0,254}$/.test(r));
  const sansSeverite = r => r.replace(/-(?:warning|report|error)$/, '');
  const raisons = brutes.map(sansSeverite);
  // RFC 8011 : sans suffixe, une raison n’est bloquante que si l’imprimante est arrêtée.
  const incidents = brutes.filter(r => r.endsWith('-error') || (code === 5 && !/-(?:warning|report)$/.test(r)))
    .map(sansSeverite).filter(r => r !== 'none' && r !== 'power-save');
  const etat = incidents.length || code === 5 ? ETATS[5]
    : raisons.includes('power-save') ? 'En veille' : (Number.isInteger(code) && ETATS[code]) || null;
  return { etat, brutes, raisons, incidents };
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

function mesuresIPP({ donnees, statut }, secours, hp, noir, couleur) {
  const { brutes, raisons, incidents } = statut;
  // Un repos générique ne doit pas masquer une indication plus précise de la même imprimante.
  const etat = !statut.etat || statut.etat === 'Au repos' ? hp?.etat ?? statut.etat : statut.etat;
  const traduit = incidents.find(r => Object.hasOwn(MOTIFS, r));
  const motif = traduit ? MOTIFS[traduit]
    : incidents.find(r => !Object.hasOwn(AVERTISSEMENTS_PAPIER, r)) ?? (etat === hp?.etat ? hp?.motif : undefined);
  const annoncesPapier = Object.entries(AVERTISSEMENTS_PAPIER)
    .filter(([raison]) => (brutes.includes(raison + '-warning') || brutes.includes(raison)) && !incidents.includes(raison))
    .map(([, message]) => message).join(' ');
  const pages = hp?.pages ?? donnees['printer-impressions-completed']?.[0] ?? secours['printer-impressions-completed']?.[0];
  const modele = texteAppareil(donnees['printer-make-and-model']?.[0] ?? secours['printer-make-and-model']?.[0]);
  return [['État', etat ?? NON_COMMUNIQUE],
    niveauPourcent('Encre N.', noir), niveauPourcent('Encre coul', couleur),
    ['Connexion', 'En ligne'],
    ...(modele ? [['Modèle', modele]] : []),
    ...(incidents.includes('media-empty') ? [['Bac', 'Vide']] : incidents.includes('media-needed') ? [['Bac', 'Papier requis']] : []),
    ...(incidents.includes('media-jam') ? [['Papier', 'Bourrage']] : []),
    ...(annoncesPapier ? [['Avertissement papier', annoncesPapier]] : []),
    ...(raisons.includes('marker-supply-empty') ? [['Consommables', 'Épuisés']] : raisons.includes('marker-supply-low') ? [['Consommables', 'Niveau bas']] : []),
    ...(motif ? [['Motif', motif]] : []),
    ...(Number.isSafeInteger(pages) && pages >= 0 ? [['Impressions', pages]] : [])];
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

export function creerImprimanteIPP(env, appelerBrut, horloge = Date.now, { fichier, ecrire } = {}) {
  if (!env.IMPRIMANTE_URL) return null;
  const base = adresseNative(env.IMPRIMANTE_URL);
  if (!base.port) base.port = '631';
  const appeler = appelerAvecEtiquette(appelerBrut ?? creerTransportPrive(base));
  let candidatEtat, candidatNoir, candidatCouleur;
  const schema = base.protocol === 'https:' ? 'ipps://' : 'ipp://';
  // Les HP peuvent répondre sur « / » et d'autres imprimantes sur /ipp/print. Un essai fixe le chemin HTTP
  // et le chemin annoncé dans « printer-uri », qui peuvent différer selon le serveur IPP.
  const candidats = base.pathname === '/'
    ? [['/', '/'], ['/', '/ipp/print'], ['/ipp/print', '/ipp/print']]
    : [[base.pathname, base.pathname]];
  let dernier = lireDernierReleve(fichier);   // dernier relevé réussi : { noir, couleur, date }
  let historique = lireHistoriqueEncre(fichier);
  const adresseHpMemeHote = new URL(base.href);
  adresseHpMemeHote.protocol = 'http:';
  adresseHpMemeHote.port = '';
  adresseHpMemeHote.pathname = '/';
  async function memoriserEncre(noir, couleur) {
    if (noir === null && couleur === null) return;
    const change = noir !== dernier?.noir || couleur !== dernier?.couleur;
    dernier = { noir: noir ?? dernier?.noir ?? null, couleur: couleur ?? dernier?.couleur ?? null, date: horloge() };
    const jour = FORMAT_JOUR.format(dernier.date);
    if (!change && historique.at(-1)?.jour === jour) return;
    historique = [...historique.filter((p) => p.jour !== jour), { jour, noir: dernier.noir, couleur: dernier.couleur }].slice(-JOURS_GARDES);
    if (!fichier) return;
    try {
      const contenu = JSON.stringify({ ...dernier, historique });
      if (ecrire) { await ecrire(contenu); return; }
      // Écriture atomique : un arrêt en cours d'écriture ne laisse jamais un fichier tronqué.
      mkdirSync(dirname(fichier), { recursive: true, mode: 0o700 });
      writeFileSync(fichier + '.tmp', contenu, { mode: 0o600 });
      renameSync(fichier + '.tmp', fichier);
    } catch { /* Le relevé reste disponible en mémoire si le disque est indisponible. */ }
  }
  const lireHP = (adresse, options) => lireHPLEDM(adresse, appelerBrut ?? creerTransportPrive(adresse, options));
  async function lireRepliHP() {
    if (env.HP_DESKJET_URL) return null;
    // Sans adresse LEDM déclarée, borner la lecture HTTP au même hôte local.
    try { return await lireHP(adresseHpMemeHote.href, { localeSeulement: true }); }
    catch { return null; }
  }
  function mesuresHP(hp) {
    return [['État', hp.etat ?? NON_COMMUNIQUE], niveauPourcent('Encre N.', hp.noir),
      niveauPourcent('Encre coul', hp.couleur), ['Connexion', 'En ligne'],
      ...(hp.motif ? [['Motif', hp.motif]] : []),
      ...(hp.pages !== null ? [['Impressions', hp.pages]] : [])];
  }
  async function enregistrerHP(hp) {
    await memoriserEncre(hp.noir, hp.couleur);
    return mesuresHP(hp);
  }
  return async (publierPartiel) => {
    // Une HP peut répondre au serveur web tout en laissant expirer toutes ses lectures IPP.
    // Le choix reste limité à la même imprimante, déclarée comme HP dans la configuration privée.
    const signal = signalCollecte();
    let hp;
    if (env.HP_DESKJET_URL && adresseNative(env.HP_DESKJET_URL).hostname === base.hostname) {
      try { hp = await lireHP(env.HP_DESKJET_URL); }
      catch { /* Les autres firmwares HP peuvent encore répondre en IPP. */ }
      signal.throwIfAborted();
      if (hp?.etat && (hp.noir !== null || hp.couleur !== null)) return enregistrerHP(hp);
      if (hp) publierPartiel?.(mesuresHP(hp));
    }
    let releve, premiereLecture, encreNoire, encreCouleur, derniere;
    function mesures(choisi, enregistrer = false) {
      const noir = hp?.noir ?? choisi.noir ?? encreNoire?.noir ?? null;
      const couleur = hp?.couleur ?? choisi.couleur ?? encreCouleur?.couleur ?? null;
      const valeurs = mesuresIPP(choisi, premiereLecture.donnees, hp, noir, couleur);
      return enregistrer ? memoriserEncre(noir, couleur).then(() => valeurs) : valeurs;
    }
    const essais = new Set([candidatEtat, candidatNoir, candidatCouleur, ...candidats].filter(Boolean));
    const cheminsInterrompus = new Set();
    for (const candidat of essais) {
      signal.throwIfAborted();
      // Une fois l’état connu, seuls les chemins qui complétaient l’encre peuvent encore servir.
      if (releve && !(candidat === candidatNoir && hp?.noir == null && !encreNoire)
        && !(candidat === candidatCouleur && hp?.couleur == null && !encreCouleur)) continue;
      const [chemin, cheminUri] = candidat;
      if (cheminsInterrompus.has(chemin)) continue;
      const url = new URL(base.href); url.pathname = chemin;
      try {
        const essai = await lireOctetsNatifs(url, {
          method: 'POST', headers: { 'Content-Type': 'application/ipp', Accept: 'application/ipp' },
          body: encoderLectureIPP(schema + url.host + cheminUri),
        }, { appeler, types: ['application/ipp'], limite: LIMITE, delai: DELAI });
        const code = statutIPP(essai.octets);
        if (code === null || code >= 0x0400) throw new Error('Réponse IPP refusée');
        const donnees = decoderLectureIPP(essai.octets);
        const statut = etatIPP(donnees);
        const lecture = { candidat, donnees, statut, noir: encre(donnees, true), couleur: encre(donnees, false) };
        premiereLecture ??= lecture;
        if (statut.etat) releve ??= lecture;
        if (lecture.noir !== null) encreNoire ??= lecture;
        if (lecture.couleur !== null) encreCouleur ??= lecture;
      } catch (e) {
        derniere = e;
        if (e.reseau) {
          if (!premiereLecture && !hp) break;
          // Si l’imprimante a déjà répondu, essayer l’autre chemin sans répéter la même URL.
          cheminsInterrompus.add(chemin);
        }
        continue;
      }
      publierPartiel?.(mesures(releve ?? premiereLecture));
    }
    signal.throwIfAborted();
    const choisi = releve ?? premiereLecture;
    if (!choisi) {
      if (derniere?.reseau) hp ??= await lireRepliHP();
      signal.throwIfAborted();
      if (hp) return enregistrerHP(hp);
      if (derniere?.reseau) return injoignable(dernier);
      throw derniere ?? new Error('Imprimante indisponible');
    }
    if (!choisi.statut.etat) hp ??= await lireRepliHP();
    signal.throwIfAborted();
    candidatEtat = choisi.candidat;
    candidatNoir = choisi.noir !== null ? choisi.candidat : encreNoire?.candidat ?? candidatNoir;
    candidatCouleur = choisi.couleur !== null ? choisi.candidat : encreCouleur?.candidat ?? candidatCouleur;
    return mesures(choisi, true);
  };
}
