import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as calculerCle, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual, promisify } from 'node:util';
import { lstatSync } from 'node:fs';
import { cheminsDonnees } from '../chemins-donnees.js';
import { cheminHistoriqueFichiers } from './fichiers-coffre.js';
import { abonnementsHistoriquesEnConflit, CLE_ABONNEMENTS } from './actualites-coffre.js';
import { catalogueHistoriqueEnConflit, CLE_CATALOGUE } from './catalogue-coffre.js';
import { MAX_VALEURS_HORS_COMPTE, REGLAGES_PRIVES_COFFRE } from './coffre.js';
import { CLE_COMPTE_ADMIN, lireCompteEncode } from './compte-coffre.js';
import { LIMITE_ARCHIVE_COFFRE, LIMITE_CLAIR_COFFRE } from '../../web/public/coffre-limites.js';
import { CLE_MATERIEL_ATELIER3D, validerMaterielAtelier3d } from './coffre-materiel-atelier3d.js';
import { CLE_DISPOSITION } from './disposition-coffre.js';
import { ACCES, adresseValide, nomSecretServeur, VARIABLES_SALONS_DISCORD } from './acces.js';
import { adresseRtsp, MAX_FLUX_RTSP } from './sources/go2rtc-embarque.js';
import { origineAutorisee, origineFixee, origineService } from './sources/destinations.js';
import { ACCES_FOURNIS_PAR_SERVEUR, compacterAdressesAiDot, lireAdressesAiDotConfigurees, lireSecretServeur } from './reprendre-acces.js';
import { nomRepliSalon } from '../supervision/webhooks.js';
import { definitions } from '../catalogue/definitions.js';
import { cleCoffreBoutique } from '../catalogue/services-retires.js';
import { CLE_CONNECTEURS, NOM_ACCES_CONNECTEUR, destinationConnecteurAutorisee, encoderConnecteurs,
  lireConnecteurs, selectionConnecteurs } from './coffre-connecteurs.js';

const scrypt = promisify(calculerCle);
const FORMAT = 'iportail-coffre';
const VERSION_ORDINAIRE = 1;
const VERSION_MATERIEL = 2;
const contexte = version => Buffer.from(FORMAT + ':' + version);
export { LIMITE_ARCHIVE_COFFRE };
export const LIMITE_REQUETE_COFFRE = LIMITE_ARCHIVE_COFFRE + 8192;
const PARAMETRES = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const VARIABLES_TRANSPORTABLES = new Set([...Object.values(ACCES).flat().map(c => c.variable),
  'PSN_REFRESH_ORIGINE', ...VARIABLES_SALONS_DISCORD, ...ACCES_FOURNIS_PAR_SERVEUR, 'AIDOT_CONFIGURATION_TOKEN']);
export const VARIABLES_COFFRE = Object.freeze([...VARIABLES_TRANSPORTABLES,
  ...VARIABLES_SALONS_DISCORD.map(nomRepliSalon).filter(Boolean)]);
const CAMERA = /^CAMERA_[A-Z][A-Z0-9_]{0,23}_RTSP$/;
const NOMS_DYNAMIQUES = /^RESEAU_NOM_[A-Z0-9_]+_KEY$/;
const transportable = nom => VARIABLES_TRANSPORTABLES.has(nom) || Object.hasOwn(REGLAGES_PRIVES_COFFRE, nom) ||
  CAMERA.test(nom) || NOMS_DYNAMIQUES.test(nom) || NOM_ACCES_CONNECTEUR.test(nom);
const ADRESSES = Object.values(ACCES).flat().filter(c => c.id === 'url').map(c => c.variable);
const SERVICES_LIES = Object.values(ACCES).flatMap(champs => {
  const variable = champs.find(c => c.id === 'url')?.variable;
  if (!variable) return [];
  const secrets = champs.filter(c => c.secret && !c.facultatif && c.variable !== 'RESEAU_ALIAS').map(c => c.variable);
  if (variable === 'HUE_URL') secrets.push('HUE_APP_KEY');
  if (variable === 'FREEBOX_URL') secrets.push('FREEBOX_APP_TOKEN');
  if (variable === 'QBITTORRENT_URL') secrets.push('QBITTORRENT_API_KEY');
  return [{ variable, secrets }];
});
let calculEnCours = false;

const erreur = (message, statut = 400) => Object.assign(new Error(message), { statutCoffre: statut });
const archiveInvalide = () => erreur('Phrase incorrecte ou fichier altéré.');
const objet = valeur => valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur);
const champsConnecteur = def => new Set(['url', ...def.acces.map(({ id }) => id)]);

function accesConnecteurAutorise(env, def, valeur) {
  let acces;
  try { acces = JSON.parse(valeur); } catch { return false; }
  const cles = champsConnecteur(def);
  return objet(acces) && Object.entries(acces).every(([nom, v]) => cles.has(nom) && typeof v === 'string' &&
    v.length <= 512 && !/[\u0000-\u001f\u007f]/.test(v)) && destinationConnecteurAutorisee(env, def.id, acces.url);
}

function copieAccesConnecteur(def, valeur) {
  try {
    const acces = JSON.parse(valeur);
    if (!objet(acces) || !adresseValide(acces.url)) return null;
    const cles = champsConnecteur(def);
    return JSON.stringify(Object.fromEntries(Object.entries(acces).filter(([nom]) => cles.has(nom))));
  } catch { return null; }
}

function preparerConnecteurs(env, coffre, valeurs, conflits) {
  if (!Object.hasOwn(valeurs, CLE_CONNECTEURS) && !Object.keys(valeurs).some(nom => NOM_ACCES_CONNECTEUR.test(nom))) {
    return { parAcces: new Map(), valeur: null };
  }
  const natives = new Map(definitions.map(def => [def.id, def]));
  let stockees, locales, importees;
  try {
    stockees = lireConnecteurs(coffre.lire(CLE_CONNECTEURS));
    locales = coffre.lireConnecteursLocaux?.() ?? new Map();
    importees = lireConnecteurs(valeurs[CLE_CONNECTEURS]);
  } catch { throw archiveInvalide(); }
  const actives = new Map([...natives, ...stockees, ...locales]);
  const fusion = new Map(stockees);
  let aCompleter = false;
  for (const [id, def] of importees) {
    const memeDefinition = isDeepStrictEqual(actives.get(id), def);
    const stockageDifferent = stockees.has(id) && !isDeepStrictEqual(stockees.get(id), def);
    if ((def.adresseParDefaut && !destinationConnecteurAutorisee(env, id, def.adresseParDefaut)) ||
      stockageDifferent || (!memeDefinition && (locales.has(id) || def.connexion.certificatLocal || coffre.lire(cleCoffreBoutique(id))))) {
      conflits.push(CLE_CONNECTEURS);
    }
    if (!locales.has(id)) actives.set(id, def);
    if (!stockees.has(id)) {
      fusion.set(id, def);
      aCompleter = true;
    }
  }
  let valeur = null;
  if (aCompleter) {
    try { valeur = encoderConnecteurs(fusion); }
    catch { conflits.push(CLE_CONNECTEURS); }
  }
  const parAcces = new Map([...actives].filter(([id, def]) => isDeepStrictEqual(def, importees.get(id) ?? natives.get(id)))
    .map(([id, def]) => [cleCoffreBoutique(id), def]));
  return { parAcces, valeur };
}

function inclureConnecteurs(coffre, valeurs) {
  const noms = Object.keys(valeurs).filter(nom => NOM_ACCES_CONNECTEUR.test(nom));
  const locales = coffre.lireConnecteursLocaux?.() ?? new Map();
  if (!noms.length && !locales.size && !Object.hasOwn(valeurs, CLE_CONNECTEURS)) return;
  const stockees = lireConnecteurs(valeurs[CLE_CONNECTEURS]);
  const effectives = new Map([...stockees, ...locales]);
  const transportees = selectionConnecteurs(effectives);
  if (transportees.size) valeurs[CLE_CONNECTEURS] = encoderConnecteurs(transportees);
  else delete valeurs[CLE_CONNECTEURS];
  const connus = new Map([...definitions.filter(def => !effectives.has(def.id)), ...transportees.values()]
    .map(def => [cleCoffreBoutique(def.id), def]));
  let accesOmis = 0;
  for (const nom of noms) {
    const def = connus.get(nom);
    const copie = def && copieAccesConnecteur(def, valeurs[nom]);
    if (copie) valeurs[nom] = copie;
    else {
      delete valeurs[nom];
      accesOmis++;
    }
  }
  const definitionsOmises = effectives.size - transportees.size;
  if (definitionsOmises || accesOmis) return { definitions: definitionsOmises, acces: accesOmis };
}

function binaire(champ, longueur) {
  if (typeof champ !== 'string') throw archiveInvalide();
  const buffer = Buffer.from(champ, 'base64');
  if (buffer.length !== longueur || buffer.toString('base64') !== champ) throw archiveInvalide();
  return buffer;
}

async function avecCle(phrase, sel, traiter) {
  if (typeof phrase !== 'string' || [...phrase].length < 12 || Buffer.byteLength(phrase) > 1024) {
    throw erreur('La phrase de passe doit compter au moins 12 caractères et tenir dans 1 Kio.');
  }
  if (calculEnCours) throw erreur('Un autre traitement du coffre est en cours. Réessayez.', 429);
  calculEnCours = true;
  let cle;
  try {
    cle = await scrypt(phrase, sel, 32, PARAMETRES);
    return traiter(cle);
  } finally {
    cle?.fill(0);
    calculEnCours = false;
  }
}

async function chiffrer(contenu, phrase, version) {
  const clair = Buffer.from(JSON.stringify(contenu));
  try {
    if (clair.length > LIMITE_CLAIR_COFFRE) throw erreur('Le contenu du coffre dépasse la taille maximale.');
    const sel = randomBytes(32);
    const iv = randomBytes(12);
    return await avecCle(phrase, sel, cle => {
      const c = createCipheriv('aes-256-gcm', cle, iv);
      c.setAAD(contexte(version));
      const data = Buffer.concat([c.update(clair), c.final()]);
      return JSON.stringify({ format: FORMAT, version, sel: sel.toString('base64'), iv: iv.toString('base64'),
        tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
    });
  } finally { clair.fill(0); }
}

async function dechiffrer(archive, phrase) {
  if (typeof archive !== 'string' || Buffer.byteLength(archive) > LIMITE_ARCHIVE_COFFRE) throw archiveInvalide();
  let fichier;
  try { fichier = JSON.parse(archive); } catch { throw archiveInvalide(); }
  if (!objet(fichier) || fichier.format !== FORMAT) throw archiveInvalide();
  if (![VERSION_ORDINAIRE, VERSION_MATERIEL].includes(fichier.version)) {
    throw erreur('Version du fichier de coffre non prise en charge.');
  }
  if (Object.keys(fichier).length !== 6) throw archiveInvalide();
  const sel = binaire(fichier.sel, 32);
  const iv = binaire(fichier.iv, 12);
  const tag = binaire(fichier.tag, 16);
  const taille = typeof fichier.data === 'string' ? Buffer.from(fichier.data, 'base64').length : 0;
  if (taille < 1 || taille > LIMITE_CLAIR_COFFRE) throw archiveInvalide();
  const data = binaire(fichier.data, taille);
  return avecCle(phrase, sel, cle => {
    let morceau, clair;
    try {
      const d = createDecipheriv('aes-256-gcm', cle, iv);
      d.setAAD(contexte(fichier.version));
      d.setAuthTag(tag);
      morceau = d.update(data);
      clair = Buffer.concat([morceau, d.final()]);
      const contenu = JSON.parse(clair.toString('utf8'));
      if (!objet(contenu) || Object.hasOwn(contenu, 'materielAtelier3d') !== (fichier.version === VERSION_MATERIEL)) {
        throw archiveInvalide();
      }
      return contenu;
    } catch { throw archiveInvalide(); }
    finally { morceau?.fill(0); clair?.fill(0); }
  });
}

export function creerPortabiliteCoffre(coffre, env, { dossier, compteHistorique = false } = {}) {
  const chemins = dossier && cheminsDonnees(dossier);
  const stockage = nom => {
    const repli = nomRepliSalon(nom);
    return coffre.lire(nom) ?? (repli ? coffre.lire(repli) : undefined);
  };
  const lireCoffre = nom => {
    const explicite = nomRepliSalon(nom) ? coffre.lire(nom) : undefined;
    return explicite ?? lireSecretServeur(nom, env) ?? stockage(nom);
  };
  const lire = nom => lireCoffre(nom) ?? env[nom];
  const secretQbittorrentEnConflit = adresse => nomSecretServeur('QBITTORRENT_API_KEY', env) && env.QBITTORRENT_URL &&
    origineService(env.QBITTORRENT_URL) !== origineService(adresse);
  function origines(valeurs, lireAdresse) {
    return Object.fromEntries(SERVICES_LIES.filter(({ secrets }) => secrets.some(nom => Object.hasOwn(valeurs, nom)))
      .map(({ variable }) => [variable, origineService(lireAdresse(variable))]));
  }
  function examiner(contenu, archive, secret) {
    const { valeurs, destinations, materielAtelier3d } = contenu ?? {};
    const reserves = Number(Object.hasOwn(valeurs, CLE_COMPTE_ADMIN)) + Number(Object.hasOwn(valeurs, CLE_DISPOSITION));
    if (!objet(valeurs) || !objet(destinations) ||
        Object.keys(valeurs).length + Number(materielAtelier3d !== undefined) > MAX_VALEURS_HORS_COMPTE + reserves) throw archiveInvalide();
    const ajouts = [], identiques = [], conflits = [], conserves = [];
    const connecteurs = preparerConnecteurs(env, coffre, valeurs, conflits);
    const plan = { ajouts, identiques, conflits };
    const propositions = new Map();
    function origineAdmissible(nom, adresse, protocoles) {
      const approuvee = coffre.origineImportee?.(nom);
      if (origineAutorisee(env, nom, adresse, protocoles, approuvee)) return true;
      if (!secret || !Object.hasOwn(valeurs, nom) || origineFixee(env, nom) || approuvee) return false;
      const origine = origineService(adresse, protocoles);
      if (!origine) return false;
      propositions.set(nom, origine);
      return true;
    }
    const choisir = nom => Object.hasOwn(valeurs, nom) ? valeurs[nom] : lire(nom);
    const originesCible = origines(valeurs, choisir);
    if (Object.hasOwn(valeurs, 'QBITTORRENT_URL') && secretQbittorrentEnConflit(choisir('QBITTORRENT_URL'))) {
      conflits.push('QBITTORRENT_URL');
    }
    if (Object.keys(destinations).length !== Object.keys(originesCible).length) throw archiveInvalide();
    for (const [adresse, origine] of Object.entries(originesCible)) {
      if (destinations[adresse] !== origine || (origine !== null && !origineAdmissible(adresse, choisir(adresse)))) {
        conflits.push(adresse);
      }
    }
    for (const { variable, secrets } of SERVICES_LIES) {
      if (Object.hasOwn(valeurs, variable) && origineService(lire(variable)) !== origineService(valeurs[variable]) &&
          secrets.some(nom => lire(nom) && !Object.hasOwn(valeurs, nom))) conflits.push(variable);
    }
    for (const nom of Object.keys(valeurs).sort()) {
      const valeur = valeurs[nom];
      if (!transportable(nom) || !coffre.nomValide(nom) || typeof valeur !== 'string' || !valeur || valeur !== valeur.trim()) throw archiveInvalide();
      if (Object.hasOwn(REGLAGES_PRIVES_COFFRE, nom) && !REGLAGES_PRIVES_COFFRE[nom].valider(valeur)) throw archiveInvalide();
      if (nom === CLE_COMPTE_ADMIN) {
        if (secret) { conserves.push(nom); continue; }
        const compte = lireCompteEncode(valeur);
        const exige2fa = env.NODE_ENV === 'production' || env.EXIGER_2FA !== '0';
        if (compteHistorique || (exige2fa && !compte.totp?.actif)) { conflits.push(nom); continue; }
      }
      const fichierHistorique = cheminHistoriqueFichiers(chemins, nom);
      if (fichierHistorique && lstatSync(fichierHistorique, { throwIfNoEntry: false })) { conflits.push(nom); continue; }
      if (nom === CLE_CONNECTEURS) {
        (connecteurs.valeur === null ? identiques : ajouts).push(nom);
        continue;
      }
      if (chemins && ((nom === CLE_ABONNEMENTS && abonnementsHistoriquesEnConflit(dossier, chemins.actualitesBase, valeur)) ||
          (nom === CLE_CATALOGUE && catalogueHistoriqueEnConflit(dossier, chemins.catalogueModules, valeur)))) {
        conflits.push(nom);
        continue;
      }
      const enregistree = stockage(nom);
      const fourni = nomSecretServeur(nom, env);
      const aiDot = nom === 'AIDOT_ADRESSES';
      const precedente = lireCoffre(nom) ?? (aiDot ? lireAdressesAiDotConfigurees(env) ?? env[nom] : env[nom]);
      const adresses = aiDot ? compacterAdressesAiDot(valeur) : undefined;
      const identique = precedente === valeur || (adresses !== undefined && compacterAdressesAiDot(precedente) === adresses);
      if (NOM_ACCES_CONNECTEUR.test(nom)) {
        const def = connecteurs.parAcces.get(nom);
        if (!def || !accesConnecteurAutorise(env, def, valeur)) {
          conflits.push(nom);
          continue;
        }
      }
      const historique = coffre.lireReglageHistorique?.(nom);
      if (historique !== undefined && historique !== valeur) {
        conflits.push(nom);
        continue;
      }
      if (CAMERA.test(nom)) {
        let adresse;
        try { adresse = adresseRtsp(valeur); } catch { throw archiveInvalide(); }
        if (!origineAdmissible(nom, adresse, ['rtsp:', 'rtsps:'])) {
          conflits.push(nom);
          continue;
        }
      }
      if (ADRESSES.includes(nom) && (!adresseValide(valeur) || !origineAdmissible(nom, valeur))) conflits.push(nom);
      else if ((precedente === undefined && env[nom + '_FILE']) || (fourni && precedente === '')) conflits.push(nom);
      else if (precedente !== undefined && precedente !== '' && !identique &&
          !REGLAGES_PRIVES_COFFRE[nom]?.estDefaut?.(enregistree)) conflits.push(nom);
      else if (typeof enregistree === 'string' && identique && (!fourni || enregistree === valeur)) identiques.push(nom);
      else ajouts.push(nom);
    }
    if (materielAtelier3d !== undefined) {
      try { validerMaterielAtelier3d(materielAtelier3d); } catch { throw archiveInvalide(); }
      const etat = coffre.materielAtelier3d.etatImport(materielAtelier3d);
      plan[etat].push(CLE_MATERIEL_ATELIER3D);
    }
    const nouveauxFlux = new Set(ajouts.filter(nom => CAMERA.test(nom)));
    for (const nom of identiques) {
      if (CAMERA.test(nom) && propositions.has(nom)) nouveauxFlux.add(nom);
    }
    if (nouveauxFlux.size) {
      const cameras = new Set([...Object.keys(env), ...coffre.noms(), ...nouveauxFlux].filter(nom => CAMERA.test(nom)));
      const protocoles = ['rtsp:', 'rtsps:'];
      const actives = [...cameras].filter(nom => {
        if (nouveauxFlux.has(nom) && propositions.has(nom)) return true;
        const adresse = nouveauxFlux.has(nom) ? valeurs[nom] : lire(nom);
        return origineAutorisee(env, nom, adresse, protocoles, coffre.origineImportee?.(nom));
      });
      if (actives.length > MAX_FLUX_RTSP) {
        for (const nom of nouveauxFlux) {
          conflits.push(nom);
          const liste = ajouts.includes(nom) ? ajouts : identiques;
          liste.splice(liste.indexOf(nom), 1);
        }
      }
    }
    ajouts.sort();
    identiques.sort();
    plan.conflits = [...new Set(conflits)].sort();
    if (conserves.length) plan.conserves = conserves;
    const aApprouver = [...propositions].sort(([a], [b]) => a.localeCompare(b))
      .filter(([variable]) => !plan.conflits.includes(variable))
      .map(([variable, origine]) => ({ variable, origine }));
    if (aApprouver.length) plan.originesAApprouver = aApprouver;
    const h = secret ? createHmac('sha256', secret).update(String(coffre.version())) : createHash('sha256');
    const empreinte = h.update(archive).update(JSON.stringify(plan)).digest('hex');
    return { plan: { ...plan, empreinte }, connecteurs: connecteurs.valeur };
  }
  return {
    async exporter(phrase, { inclureCompte = false } = {}) {
      const fournis = [...VARIABLES_TRANSPORTABLES].filter(nom => nomSecretServeur(nom, env));
      // L’export en ligne de commande n’exécute pas la reprise des accès au démarrage.
      const tunnel = ACCES.cloudflared.filter(({ variable, secret }) => !secret && env[variable]).map(({ variable }) => variable);
      const stockes = coffre.noms();
      const replis = VARIABLES_SALONS_DISCORD.filter(nom => stockes.includes(nomRepliSalon(nom)));
      const noms = [...new Set([...stockes, ...fournis, ...tunnel, ...replis])].sort().filter(nom => transportable(nom) && coffre.nomValide(nom) &&
        (nom !== CLE_COMPTE_ADMIN || inclureCompte)).filter(nom => {
        const reglage = REGLAGES_PRIVES_COFFRE[nom];
        return !(reglage?.omettreExport ?? reglage?.estDefaut)?.(coffre.lire(nom));
      });
      const valeurs = Object.fromEntries(noms.map(nom => [nom, lire(nom)]));
      if (noms.some(nom => valeurs[nom] === '')) throw erreur('Un secret fourni par le serveur est indisponible. Vérifiez sa configuration avant l’export.');
      if (Object.hasOwn(valeurs, 'QBITTORRENT_API_KEY') && secretQbittorrentEnConflit(lire('QBITTORRENT_URL'))) {
        throw erreur('La clé qBittorrent fournie par le serveur dépend d’une autre origine.');
      }
      const omissionsConnecteurs = inclureConnecteurs(coffre, valeurs);
      for (const nom of noms.filter(nom => CAMERA.test(nom))) {
        try { adresseRtsp(valeurs[nom]); }
        catch { throw erreur('Un flux caméra est invalide. Vérifiez son adresse RTSP ou RTSPS avant l’export.'); }
      }
      const materielAtelier3d = coffre.materielAtelier3d?.lire();
      const reserves = Number(Object.hasOwn(valeurs, CLE_COMPTE_ADMIN)) + Number(Object.hasOwn(valeurs, CLE_DISPOSITION));
      if (Object.keys(valeurs).length + Number(Boolean(materielAtelier3d)) > MAX_VALEURS_HORS_COMPTE + reserves) {
        throw erreur('Le coffre contient trop d’entrées pour l’archive portable. Retirez des valeurs ou des connecteurs locaux avant l’export.');
      }
      const contenu = { valeurs, destinations: origines(valeurs, lire) };
      if (materielAtelier3d) contenu.materielAtelier3d = materielAtelier3d;
      const version = materielAtelier3d ? VERSION_MATERIEL : VERSION_ORDINAIRE;
      return { archive: await chiffrer(contenu, phrase, version), nombre: Object.keys(valeurs).length + Number(!!materielAtelier3d),
        ...(omissionsConnecteurs && { omissionsConnecteurs }),
      };
    },
    async completerDepuisEnv(archive, phrase, source) {
      const contenu = await dechiffrer(archive, phrase);
      if (!objet(contenu.valeurs) || !objet(contenu.destinations) || !objet(source)) throw archiveInvalide();
      const valeurs = { ...contenu.valeurs };
      delete valeurs[CLE_COMPTE_ADMIN];
      const divergences = new Set();
      for (const [nom, brut] of Object.entries(source)) {
        const camera = CAMERA.test(nom);
        if (!camera && !VARIABLES_TRANSPORTABLES.has(nom)) continue;
        const texte = typeof brut === 'string' ? brut.trim() : '';
        if (!texte) continue;
        const aiDot = nom === 'AIDOT_ADRESSES';
        const valeur = aiDot ? compacterAdressesAiDot(texte) : texte;
        if (valeur === undefined) {
          divergences.add(nom);
          continue;
        }
        if (Object.hasOwn(valeurs, nom)) {
          const precedente = aiDot ? compacterAdressesAiDot(valeurs[nom]) : valeurs[nom];
          if (precedente !== valeur) divergences.add(nom);
          else if (aiDot) valeurs[nom] = valeur;
        } else {
          if (camera) {
            try { adresseRtsp(valeur); } catch { divergences.add(nom); }
          }
          if (ADRESSES.includes(nom) && !adresseValide(valeur)) divergences.add(nom);
          valeurs[nom] = valeur;
        }
      }
      const destinations = origines(valeurs, nom => valeurs[nom]);
      for (const [nom, ancienne] of Object.entries(contenu.destinations)) {
        if (!Object.hasOwn(destinations, nom) || destinations[nom] !== ancienne) divergences.add(nom);
      }
      if (divergences.size) throw erreur('Divergences coffre et environnement : ' + [...divergences].sort().join(', '), 409);
      const materiel = Object.hasOwn(contenu, 'materielAtelier3d');
      const nombre = Object.keys(valeurs).length + Number(materiel);
      if (nombre > MAX_VALEURS_HORS_COMPTE + Number(Object.hasOwn(valeurs, CLE_DISPOSITION))) {
        throw erreur('Le coffre complété contient trop d’entrées.');
      }
      const fusion = { ...contenu, valeurs, destinations };
      return { archive: await chiffrer(fusion, phrase, materiel ? VERSION_MATERIEL : VERSION_ORDINAIRE), nombre };
    },
    async apercu(archive, phrase, secret) {
      return examiner(await dechiffrer(archive, phrase), archive, secret).plan;
    },
    async importer(archive, phrase, empreinte, secret, autorise = () => true, originesApprouvees = false) {
      const contenu = await dechiffrer(archive, phrase);
      const { plan, connecteurs } = examiner(contenu, archive, secret);
      if (typeof empreinte !== 'string' || !/^[0-9a-f]{64}$/.test(empreinte) ||
          !timingSafeEqual(Buffer.from(empreinte), Buffer.from(plan.empreinte))) {
        throw erreur('L’aperçu a changé. Vérifiez le contenu avant de confirmer.', 409);
      }
      if (plan.conflits.length) throw erreur('Import impossible : conflit avec la configuration de cette installation.', 409);
      if (!autorise()) throw erreur('Session expirée.', 401);
      const origines = plan.originesAApprouver ?? [];
      if (origines.length && originesApprouvees !== true) throw erreur('Approbation explicite des origines requise.', 409);
      const entrees = plan.ajouts.filter(nom => nom !== CLE_MATERIEL_ATELIER3D)
        .map(nom => {
          const valeur = nom === CLE_CONNECTEURS ? connecteurs : contenu.valeurs[nom];
          const repli = valeur === '-' ? undefined : nomRepliSalon(nom);
          return [repli ?? nom, valeur];
        });
      if (plan.ajouts.includes(CLE_MATERIEL_ATELIER3D)) {
        coffre.materielAtelier3d.importer(entrees, contenu.materielAtelier3d, origines);
      } else if (origines.length) coffre.importerLot(entrees, origines);
      else if (entrees.length) coffre.ecrireLot(entrees);
      return plan;
    },
  };
}
