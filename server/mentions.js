// Textes génériques pour Réglages. L’hébergeur peut publier ses propres rubriques dans mentions-legales.json.
// Format : { confidentialite|conditions|cookies: { title, date, blocks: [ ['h2'|'p', [ 'texte' | { text, href? } ]] ] } }
import { cheminsDonnees } from './chemins-donnees.js';
import { createHash, randomBytes } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { lireSourcePrivee, preparerSourcePrivee, synchroniserDossier } from './stockage/reprise-coffre.js';

export const CLE_MENTIONS = 'PORTAIL_MENTIONS_LEGALES';
export const DATE_MENTIONS = '10 décembre 2026';
const LIMITE_SOURCE = 200 * 1024;
const LIMITE_PUBLICATION = 208 * 1024;
export const LIMITE_MENTIONS_ENCODEES = Math.ceil(LIMITE_PUBLICATION / 3) * 4;
const RUBRIQUES = ['confidentialite', 'conditions', 'cookies'];
const DEFAUT = Object.fromEntries(RUBRIQUES.map((cle, i) => [cle, {
  title: ['Politique de confidentialité', 'Conditions d’utilisation', 'Cookies'][i], date: '',
  blocks: [['p', ['Ce texte n’a pas encore été renseigné.']]],
}]));

const titre = (contenu) => ['h2', [contenu]];
const paragraphe = (...contenu) => ['p', contenu];
const JOURNAL_ACCES = [
  titre('Journal des accès'),
  paragraphe('Si le portail dispose d’un service d’administration, le journal des accès peut consigner les visites, les tentatives de connexion et les déconnexions qu’il reçoit. Il enregistre la date, l’adresse IP, le navigateur, le système et le type d’appareil détectés. Un intermédiaire de confiance peut fournir un lieu approximatif. Les accès authentifiés sont associés au compte.'),
  paragraphe('Le serveur conserve 7 jours d’entrées consultables dans l’administration. Il retire les entrées plus anciennes lors de la purge automatique. Iportail ne propose pas de les effacer plus tôt.'),
  paragraphe('Le serveur conserve une empreinte du repère d’appareil (cookie iportail_repere) et la date du dernier passage pour reconnaître l’appareil lors des connexions réussies.'),
];
const TEXTES = {
  confidentialite: [
    titre('Sur le serveur'),
    paragraphe('Le dossier de données de cette installation, souvent un volume Docker, contient la disposition du portail, les réglages, les sessions et les fichiers ou historiques produits par les apps utilisées. Le coffre chiffré du serveur conserve notamment le compte administrateur, ses réglages de connexion et les accès aux services enregistrés dans le coffre. Les bases et les fichiers hors du coffre ont leur propre stockage. Les fichiers d’un dossier monté restent sur ce montage.'),
    paragraphe('La durée dépend de la donnée. Les réglages restent jusqu’à leur modification ou leur retrait. Les sessions expirent au plus tard après 7 jours. Les caches et les historiques suivent les règles de chaque app.'),
    paragraphe('Iportail écrit des messages techniques dans les logs du serveur. Leur conservation dépend de l’hébergement. Un proxy placé devant le portail peut aussi tenir ses propres journaux.'),
    titre('Dans votre navigateur'),
    paragraphe('Iportail mémorise sur cet appareil des choix comme le thème, l’accessibilité et l’ouverture des fenêtres, ainsi que des recherches récentes et des caches de widgets. Ces données sont stockées notamment dans le stockage local du navigateur. Il n’a pas de date d’expiration générale. Vous pouvez effacer les données du site dans votre navigateur.'),
    titre('Services contactés'),
    paragraphe('Les apps actives et les fonctions configurées contactent les services nécessaires. Par exemple, Météo envoie les coordonnées choisies à Open-Meteo et consulte des sources de vigilance. L’Atelier 3D peut joindre Anycubic pour le compte et l’imprimante et utiliser Agora pour la vidéo. AirVPN utilise son API et, si configuré, le contrôle Gluetun. Musique lit les bibliothèques et les médias du serveur Plex configuré. Actualités contacte les sites et les sources de flux choisis.'),
    paragraphe('Selon les réglages, d’autres connexions sont possibles, par exemple vers des appareils locaux, des services de jeux ou d’énergie, des registres d’images ou un service de notification. Ces services reçoivent les informations nécessaires à la demande, par exemple un jeton d’accès. Iportail n’envoie ni copie des données de l’instance ni statistiques d’utilisation au projet.'),
    titre('Exporter ou effacer'),
    paragraphe('Dans Réglages > Coffre et transfert, l’administrateur peut créer une sauvegarde chiffrée des données portables du coffre avec une phrase de passe. Cet export exclut le compte administrateur et ne couvre pas tous les fichiers ni les historiques du volume. Pour une copie complète, l’hébergeur sauvegarde le volume et les montages externes séparément.'),
    paragraphe('Pour retirer une donnée, utilisez la commande de l’app lorsqu’elle existe ou adressez-vous à l’hébergeur. Pour supprimer une installation entière, l’hébergeur gère son volume, les fichiers montés et les sauvegardes qu’il a créées. Effacer les données du site dans le navigateur ne supprime pas celles du serveur.'),
  ],
  conditions: [
    titre('Le logiciel'),
    paragraphe('Iportail est un logiciel libre sous ', { text: 'licence GNU AGPL version 3 ou ultérieure', href: 'https://github.com/mcflykid/Iportail/blob/main/LICENSE' }, '. Il est fourni sans garantie, dans les limites prévues par cette licence.'),
    titre('Cette installation'),
    paragraphe('Ce portail est auto-hébergé et destiné à un usage personnel. La personne qui l’héberge gère l’installation, les accès, les contenus qu’elle met à disposition et ses sauvegardes.'),
    paragraphe('Utilisez les accès qui vous sont accordés. La personne qui configure une intégration ou partage un fichier veille à avoir l’autorisation d’utiliser ce service ou de diffuser ce contenu. Les services tiers appliquent leurs propres conditions.'),
  ],
  cookies: [
    paragraphe('Iportail utilise des cookies pour la connexion, la sécurité, le mode visiteur local et les partages protégés. Il ne pose aucun cookie publicitaire ou de mesure d’audience. Tous ses cookies utilisent HttpOnly, qui les rend inaccessibles aux scripts de la page, et SameSite=Strict, qui empêche leur envoi depuis un autre site.'),
    titre('__Host-nexus_session'),
    paragraphe('Garde l’administration connectée pendant 7 jours au maximum et est effacé à la déconnexion. Variante avec l’attribut Secure, réservée à l’accès HTTPS lorsque le serveur active COOKIE_SECURE.'),
    titre('nexus_session'),
    paragraphe('Même usage et durée de 7 jours au maximum lorsque COOKIE_SECURE est désactivé. Ce cookie est posé sans l’attribut Secure.'),
    titre('nexus_appareil'),
    paragraphe('Reconnaît un appareil après une connexion réussie pour appliquer les limites de tentatives de connexion. Il dure 90 jours et porte l’attribut Secure si COOKIE_SECURE est activé.'),
    titre('iportail_repere'),
    paragraphe('Repère les événements de sécurité déjà vus sur cet appareil. Après une connexion réussie, le serveur utilise aussi ce repère pour reconnaître l’appareil et déclencher une alerte de sécurité si un nouveau navigateur ou un nouvel appareil est détecté. Il dure 400 jours et porte l’attribut Secure si COOKIE_SECURE est activé.'),
    titre('nexus_visiteur_local'),
    paragraphe('Garde le choix de rester visiteur après une déconnexion sur un portail local configuré sans mot de passe. Il dure le temps de la session du navigateur et est posé sans l’attribut Secure.'),
    titre('partage_<identifiant>'),
    paragraphe('Évite de ressaisir le mot de passe d’un lien Fichiers protégé pendant 1 heure au maximum. Chaque cookie est réservé à son lien et porte l’attribut Secure si COOKIE_SECURE est activé.'),
    paragraphe('Le jeton CSRF qui protège les actions d’administration est transmis dans une réponse du serveur, puis dans un en-tête des requêtes. Il ne fait pas partie des cookies. Les préférences du navigateur sont décrites dans Confidentialité.'),
    paragraphe('Un proxy ou un service placé devant Iportail peut poser ses propres cookies, par exemple pour détecter les robots. Cela dépend de la configuration de l’hébergeur.'),
  ],
};

const texte = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const lienSur = (h) => (typeof h === 'string' && /^(https:\/\/|mailto:)[^\s<>"']{1,300}$/.test(h) ? h : null);

export function validerMentions(brut) {
  const sortie = {};
  for (const cle of RUBRIQUES) {
    const r = brut?.[cle];
    if (!r || !Array.isArray(r.blocks)) { sortie[cle] = DEFAUT[cle]; continue; }
    const blocks = r.blocks.slice(0, 200).filter((b) => Array.isArray(b) && ['h2', 'p'].includes(b[0]) && Array.isArray(b[1])).map((b) => [b[0],
      b[1].slice(0, 40).map((x) => (typeof x === 'string' ? texte(x, 4000)
        : { text: texte(x?.text, 400), ...(lienSur(x?.href) ? { href: lienSur(x.href) } : {}) })).filter((x) => (typeof x === 'string' ? x : x.text))]);
    sortie[cle] = { title: texte(r.title, 120) || DEFAUT[cle].title, date: texte(r.date, 120), blocks: blocks.length ? blocks : DEFAUT[cle].blocks };
  }
  return sortie;
}

export function mentionsEncodeesValides(valeur) {
  try {
    const octets = Buffer.from(valeur, 'base64');
    return octets.length <= LIMITE_PUBLICATION && octets.toString('base64') === valeur &&
      JSON.stringify(validerMentions(JSON.parse(octets))) === octets.toString();
  } catch { return false; }
}

function lireTexte(contenu) {
  if (!contenu) return null;
  const texte = validerMentions(JSON.parse(contenu));
  if (contenu.length > LIMITE_SOURCE && !contenu.equals(Buffer.from(JSON.stringify(texte)))) return null;
  return texte;
}

export function lireMentionsLocales(dossier) {
  try {
    const fichier = cheminsDonnees(dossier).mentions;
    const contenu = lireSourcePrivee(dossier, fichier, LIMITE_PUBLICATION);
    if (!contenu) return undefined;
    const texte = lireTexte(contenu);
    return texte ? Buffer.from(JSON.stringify(texte)).toString('base64') : '';
  } catch { return ''; }
}

function synchroniserMentions(dossier, coffre) {
  const { mentions, coffre: fichierCoffre } = cheminsDonnees(dossier);
  const preparer = () => preparerSourcePrivee(dossier, mentions, LIMITE_PUBLICATION);
  let source;
  try { source = preparer(); } catch { return; }
  const avant = coffre.lire(CLE_MENTIONS);
  let publication;
  if (source) {
    try {
      const texte = lireTexte(source.contenu);
      if (!texte) return;
      publication = Buffer.from(JSON.stringify(texte));
    }
    catch { return; }
  } else if (avant !== undefined) publication = Buffer.from(avant, 'base64');
  else return;

  const erreur = () => new Error('Reprise des mentions légales indisponible. Vérifiez le volume et le coffre.');
  const valeur = publication.toString('base64');
  if (!mentionsEncodeesValides(valeur)) throw erreur();
  if (valeur !== avant) coffre.ecrire(CLE_MENTIONS, valeur);
  const relue = coffre.relireReglage(CLE_MENTIONS);
  const empreinte = octets => createHash('sha256').update(octets).digest('hex');
  if (!relue || empreinte(Buffer.from(relue, 'base64')) !== empreinte(publication)) throw erreur();
  synchroniserDossier(fichierCoffre);
  if (source?.contenu.equals(publication)) return;

  const temporaire = mentions + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    writeFileSync(temporaire, publication, { mode: 0o600, flag: 'wx', flush: true });
    if (source) source.verifier();
    else if (preparer()) throw erreur();
    renameSync(temporaire, mentions);
    synchroniserDossier(mentions);
  } finally { rmSync(temporaire, { force: true }); }
}

export function creerMentions(dossier, { journalActif = false, coffre, journal = () => {} } = {}) {
  if (coffre) {
    try { synchroniserMentions(dossier, coffre); }
    catch { journal('[coffre] Reprise des mentions légales indisponible. Le texte local reste en service.'); }
  }
  let fichier;
  let cache = null, lu = 0;
  return () => {
    const suivant = cheminsDonnees(dossier).mentions;
    if (cache && suivant === fichier && Date.now() - lu < 60_000) return cache;
    fichier = suivant;
    let texte = null;
    try {
      texte = lireTexte(lireSourcePrivee(dossier, fichier, LIMITE_PUBLICATION));
    } catch { /* fichier absent ou invalide : texte par défaut */ }
    // Garder le format historique du fichier et de l’archive. Le texte générique est un repli à la lecture.
    cache = Object.fromEntries(RUBRIQUES.map((cle) => {
      const rubrique = texte?.[cle];
      return [cle, !rubrique || JSON.stringify(rubrique.blocks) === JSON.stringify(DEFAUT[cle].blocks)
        ? { title: rubrique?.title ?? DEFAUT[cle].title, date: DATE_MENTIONS, blocks: TEXTES[cle] }
        : rubrique];
    }));
    if (journalActif) {
      const rubrique = cache.confidentialite;
      const blocs = rubrique.blocks;
      cache.confidentialite = { ...rubrique, blocks: blocs === TEXTES.confidentialite
        ? [...JOURNAL_ACCES, ...blocs] : [...blocs, ...JOURNAL_ACCES] };
    }
    lu = Date.now();
    return cache;
  };
}
