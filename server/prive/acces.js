// Accès aux services (adresse + clé) saisis depuis l'interface. Liste fermée : on ne peut renseigner que ces champs.
// Les clés ne sortent jamais : l'interface voit seulement « enregistrée dans le coffre », « fournie par le serveur » ou « absente ».
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { VARIABLES_SALONS_DISCORD } from '../supervision/webhooks.js';
export { VARIABLES_SALONS_DISCORD };
import { origineAutorisee, origineFixee, origineService } from './sources/destinations.js';
import { CLE_LIAISON_XBOX, modeXbox } from './sources/xbox-native.js';
import { LIMITE_JETON_LIAISON_XBOX } from './coffre.js';
import { familleAdresseAppleTv, portAppleTv } from './sources/appletv-native.js';
import { lireIdentifiants } from './sources/appletv-hap.js';

import { adressePlayerValide, codePlayerValide } from './sources/freebox-player.js';
import { lirePortsAgregation } from './sources/freebox-complements.js';
import { clientIdValide, clientSecretValide, heuresCreusesValides, jetonValide, pdlValide, prixValide } from './sources/enedis.js';
import { configurerSecret } from './sources/http.js';

const url = (variable) => ({ id: 'url', libelle: 'Adresse du service', variable, secret: false });
const secret = (id, libelle, variable) => ({ id, libelle, variable, secret: true });

const parametre = (id, libelle, variable) => ({ id, libelle, variable, secret: false });

export const ACCES = Object.freeze({
  plex: [url('PLEX_URL'), secret('cle', 'Jeton Plex', 'PLEX_TOKEN')],
  kavita: [url('KAVITA_URL'), secret('cle', 'Clé d’API', 'KAVITA_KEY')],
  tautulli: [url('TAUTULLI_URL'), secret('cle', 'Clé d’API', 'TAUTULLI_API_KEY')],
  gluetun: [url('GLUETUN_URL'), secret('cle', 'Clé d’API', 'GLUETUN_API_KEY')],
  airvpn: [
    { ...secret('cle', 'Clé d’API AirVPN', 'AIRVPN_API_KEY'), revelable: false, coffreSeulement: true, longueurMax: 256 },
    { ...parametre('appareil', 'Appareil suivi', 'AIRVPN_APPAREIL'), coffreSeulement: true, longueurMax: 60 },
  ],
  qbittorrent: [url('QBITTORRENT_URL'), secret('utilisateur', 'Utilisateur', 'QBITTORRENT_USERNAME'), secret('motdepasse', 'Mot de passe', 'QBITTORRENT_PASSWORD')],
  prowlarr: [url('PROWLARR_URL'), secret('cle', 'Clé d’API', 'PROWLARR_API_KEY')],
  sonarr: [url('SONARR_URL'), secret('cle', 'Clé d’API', 'SONARR_API_KEY')],
  radarr: [url('RADARR_URL'), secret('cle', 'Clé d’API', 'RADARR_API_KEY')],
  seerr: [url('SEERR_URL'), secret('cle', 'Clé d’API', 'SEERR_API_KEY')],
  posterizarr: [url('POSTERIZARR_URL'), secret('cle', 'Clé d’API', 'POSTERIZARR_API_KEY')],
  freebox: [url('FREEBOX_URL'), parametre('appid', 'Identifiant d’application (avancé)', 'FREEBOX_APP_ID'), secret('alias', 'Alias réseau (JSON)', 'RESEAU_ALIAS'),
    { ...parametre('port-netgear', 'Port Freebox du switch Netgear', 'NETGEAR_PORT_AMONT_FREEBOX'), facultatif: true, cablage: true,
      choix: Array.from({ length: 8 }, (_, i) => [String(i + 1), 'Port ' + (i + 1)]) },
    { ...parametre('ports-agregation', 'Ports Freebox du NAS agrégé (séparés par une virgule)', 'RESEAU_PORTS_AGREGATION_NAS'),
      facultatif: true, cablage: true, longueurMax: 16 },
    { ...parametre('filaires-netgear', 'Autres appareils filaires derrière le Netgear', 'RESEAU_FILAIRES_VIA_NETGEAR'),
      facultatif: true, cablage: true, choix: [['1', 'Oui'], ['0', 'Non']] },
    { ...secret('adresse-player', 'Adresse IP locale du Player', 'FREEBOX_PLAYER_ADRESSE'), facultatif: true },
    { ...secret('code-player', 'Code de télécommande réseau du Player', 'FREEBOX_PLAYER_CODE'), facultatif: true, longueurMax: 8 }],
  imprimante: [url('IMPRIMANTE_URL')],
  // Compteur Linky via MyElectricalData (consentement donné sur www.myelectricaldata.fr) : PDL à 14 chiffres et jeton de la passerelle.
  // Nouvelle passerelle (v2, www.v2.myelectricaldata.fr > Paramètres > API) : client_id et client_secret ; le PDL est alors facultatif
  // (détecté sur le compte). Ancienne passerelle : PDL et jeton.
  // Client ID : un identifiant, pas un secret (26/11/2026) : visible avec « Afficher les informations ». Le Client Secret reste secret.
  enedis: [{ ...parametre('client', 'Client ID MyElectricalData', 'MYELECTRICALDATA_CLIENT_ID'), facultatif: true },
    { ...secret('secret', 'Client Secret MyElectricalData', 'MYELECTRICALDATA_CLIENT_SECRET'), facultatif: true },
    { ...parametre('pdl', 'Point de livraison (PDL, 14 chiffres)', 'ENEDIS_PDL'), facultatif: true },
    // Ancien jeton v1 retiré des Réglages (26/11/2026, demande du propriétaire) : seule la passerelle v2 sert.
    // Prix TTC du contrat (pour afficher le coût) ; les heures creuses viennent du contrat Enedis, sauf saisie ici.
    { ...parametre('prix-hc', 'Prix du kWh en heures creuses (€)', 'ENEDIS_PRIX_HC'), facultatif: true },
    { ...parametre('prix-hp', 'Prix du kWh en heures pleines (€)', 'ENEDIS_PRIX_HP'), facultatif: true },
    { ...parametre('abonnement', 'Abonnement mensuel (€)', 'ENEDIS_ABONNEMENT'), facultatif: true },
    { ...parametre('creuses', 'Heures creuses (ex. 22:00-06:00)', 'ENEDIS_HEURES_CREUSES'), facultatif: true }],
  // Procédure de PSNAWP : le jeton se lit sur le point NPSSO de Sony, dans le navigateur déjà connecté au compte.
  playstation: [{ ...secret('cle', 'Jeton NPSSO', 'PSN_NPSSO'), aide: '1. Connectez-vous sur playstation.com. 2. Dans le même navigateur, ouvrez ca.account.sony.com/api/v1/ssocookie. 3. Copiez la valeur de « npsso » (64 caractères) et collez-la ici. Le jeton expire au bout d’environ deux mois : recommencez alors.' }],
  xbox: [parametre('client', 'Identifiant de l’application Xbox', 'XBOX_CLIENT_ID'),
    { ...secret('liaison', 'Jeton de liaison Xbox (avancé, facultatif)', CLE_LIAISON_XBOX),
      facultatif: true, longueurMax: LIMITE_JETON_LIAISON_XBOX }],
  appletv: [
    { ...secret('adresse', 'Adresse IP locale Companion', 'APPLETV_ADRESSE'), facultatif: true },
    { ...secret('port', 'Port Companion', 'APPLETV_COMPANION_PORT'), facultatif: true },
    { ...secret('companion', 'Appairage Companion', 'APPLETV_COMPANION_CREDENTIALS'), facultatif: true },
    { ...secret('airplay', 'Appairage AirPlay', 'APPLETV_AIRPLAY_CREDENTIALS'), facultatif: true },
    { ...secret('raop', 'Appairage RAOP', 'APPLETV_RAOP_CREDENTIALS'), facultatif: true },
    { ...secret('identifiant', 'Identifiant Apple TV', 'APPLETV_IDENTIFIANT'), facultatif: true },
    { ...secret('identifiants', 'Identifiants Apple TV (JSON)', 'APPLETV_IDENTIFIANTS'), facultatif: true },
    { ...secret('hote', 'Adresse ou nom local de la sonde AirPlay', 'APPLETV_HOTE'), facultatif: true },
  ],
  hue: [url('HUE_URL'), { ...parametre('certificat', 'Empreinte SHA-256 approuvée du certificat HTTPS', 'HUE_CERT_SHA256'),
    aide: 'Saisie manuelle uniquement après vérification indépendante. Le certificat présenté par le pont n’est jamais approuvé automatiquement.', longueurMax: 95 }],
  aidot: [secret('utilisateur', 'Compte AiDot', 'AIDOT_USERNAME'), secret('motdepasse', 'Mot de passe AiDot', 'AIDOT_PASSWORD')],
  dockhand: [url('DOCKHAND_URL'), secret('utilisateur', 'Utilisateur', 'DOCKHAND_USERNAME'), secret('motdepasse', 'Mot de passe', 'DOCKHAND_PASSWORD')],
  cloudflared: [
    { ...parametre('compte', 'Identifiant du compte Cloudflare', 'CLOUDFLARED_ACCOUNT_ID'), longueurMax: 32 },
    { ...parametre('tunnel', 'Identifiant du tunnel Cloudflare', 'CLOUDFLARED_TUNNEL_ID'), longueurMax: 36 },
    { ...secret('cle', 'Jeton d’API Cloudflare', 'CLOUDFLARED_TOKEN'), revelable: false },
  ],
  // Synology DSM : un compte dédié en lecture (sans double authentification) suffit pour les disques.
  synology: [url('SYNOLOGY_URL'), { ...parametre('nom-tls', 'Nom DNS du certificat TLS', 'SYNOLOGY_NOM_TLS'), facultatif: true, longueurMax: 253 },
    secret('utilisateur', 'Utilisateur', 'SYNOLOGY_USERNAME'), secret('motdepasse', 'Mot de passe', 'SYNOLOGY_PASSWORD')],
});

const VARIABLES_ADRESSES = new Set(Object.values(ACCES).flat().filter(champ => champ.id === 'url').map(champ => champ.variable));

const SECRETS_SERVEUR = new Set(['QBITTORRENT_API_KEY', 'DISCORD_WEBHOOK', 'CLOUDFLARED_TOKEN',
  ...VARIABLES_SALONS_DISCORD.filter(nom => !nom.endsWith('_NOM'))]);

export function fichierSecretServeur(nom, env) {
  if (nom === 'CLOUDFLARED_TOKEN') return configurerSecret(env, nom, 'cloudflared-token').fichier;
  return env[nom + '_FILE'];
}

export function nomSecretServeur(nom, env) {
  if (!SECRETS_SERVEUR.has(nom)) return undefined;
  if (env[nom] || env[nom + '_FILE']) return nom;
  if (nom === 'CLOUDFLARED_TOKEN') {
    const fichier = fichierSecretServeur(nom, env);
    if (fichier && existsSync(fichier)) return nom;
  }
  const ancien = 'SUPERVISION_WEBHOOK_JOURNAUX_SYNOLOGY';
  if (nom === 'SUPERVISION_WEBHOOK_SYNOLOGY_LOGS' && (env[ancien] || env[ancien + '_FILE'])) return ancien;
}

export function creerEnvironnementPrive(env, coffre) {
  if (!coffre) return env;
  return new Proxy(env, { get(cible, cle) {
    if (typeof cle !== 'string') return cible[cle];
    if (cle.endsWith('_ORIGINES')) {
      const variable = cle.slice(0, -'_ORIGINES'.length);
      if (!origineFixee(cible, variable)) return coffre.origineImportee?.(variable) ?? cible[cle];
    }
    if (nomSecretServeur(cle, cible)) return cible[cle];
    const valeur = coffre.lire(cle);
    if (cle === 'QBITTORRENT_URL' && nomSecretServeur('QBITTORRENT_API_KEY', cible) && cible.QBITTORRENT_URL && valeur !== undefined &&
        origineService(cible.QBITTORRENT_URL) !== origineService(valeur)) return undefined;
    if (valeur === undefined) return cible[cle];
    if (VARIABLES_ADRESSES.has(cle) && !origineAutorisee(cible, cle, valeur, undefined, coffre.origineImportee?.(cle))) return undefined;
    return valeur;
  } });
}

export function adresseValide(v) {
  if (typeof v !== 'string' || v.length > 200) return false;
  let u;
  try { u = new URL(v); } catch { return false; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || !u.hostname) return false;
  return !/^169\.254\./.test(u.hostname);                        // jamais l'adresse « métadonnées » des hébergeurs
}

// Secrets liés à l’origine du service et gérés en dehors de son formulaire.
const SECRETS_LIES_HORS_FORMULAIRE = Object.freeze({
  hue: ['HUE_APP_KEY'], freebox: ['FREEBOX_APP_TOKEN'], qbittorrent: ['QBITTORRENT_API_KEY'],
});
// Secrets d'un service qui partent vers son adresse « url » : les champs secrets obligatoires (les facultatifs
// de la Freebox visent le Player, les alias réseau ne sont envoyés nulle part).
const secretsLies = (defs) => defs.filter((d) => d.secret && !d.facultatif && d.variable !== 'RESEAU_ALIAS');
const origine = (v) => { try { return new URL(v).origin; } catch { return null; } };
const refus = (message) => Object.assign(new Error(message), { statut: 400 });

export function creerAcces({ coffre, env = process.env }) {
  const environnement = creerEnvironnementPrive(env, coffre);
  // Un secret « existe » s'il est dans le coffre, dans l'environnement, dans un fichier _FILE, ou peut-être dans
  // SECRETS_PRIVE_DIR (on ne connaît pas le nom du fichier ici : par prudence, on le compte comme présent).
  const secretPresent = (variable) => coffre.existe(variable) || Boolean(env[variable] || env[variable + '_FILE'] || env.SECRETS_PRIVE_DIR);
  const etatChamp = (c) => {
    const jetonCloudflaredServeur = c.variable === 'CLOUDFLARED_TOKEN' && Boolean(nomSecretServeur(c.variable, env));
    const dansCoffre = !jetonCloudflaredServeur && coffre.existe(c.variable);
    const serveur = !c.coffreSeulement && (jetonCloudflaredServeur || Boolean(env[c.variable] || env[c.variable + '_FILE']));
    return {
      id: c.id, libelle: c.libelle, secret: c.secret,
      ...(c.choix ? { choix: c.choix } : {}),
      ...(c.cablage ? { cablage: true } : {}),
      ...(c.facultatif ? { facultatif: true } : {}),
      ...(c.longueurMax ? { longueurMax: c.longueurMax } : {}),
      ...(c.revelable === false ? { revelable: false } : {}),
      ...(c.aide ? { aide: c.aide } : {}),
      ...(c.id === 'url' ? { variableOrigines: c.variable + '_ORIGINES' } : {}),
      etat: dansCoffre ? 'coffre' : serveur ? 'serveur' : 'absent',
      ...(c.secret ? {} : { valeur: (c.coffreSeulement ? coffre.lire(c.variable) : environnement[c.variable]) ?? c.defaut ?? '' }),
    };
  };
  return {
    // La route de révélation vérifie la session authentifiée avant d’appeler ce lecteur.
    reveler(service, id) {
      const def = Object.hasOwn(ACCES, service) ? ACCES[service].find((c) => c.id === id && c.secret) : null;
      if (!def || def.revelable === false) return null;
      // Coffre d'abord, puis la configuration du conteneur (« Fourni par le serveur ») : le propriétaire veut tout voir (26/11/2026).
      const valeur = coffre.existe(def.variable) ? coffre.lire(def.variable) : env[def.variable];
      return typeof valeur === 'string' && valeur.trim() ? valeur.trim() : null;
    },
    xboxConfigure: () => Boolean(modeXbox(env, coffre)),
    etat: () => Object.fromEntries(Object.entries(ACCES).map(([nom, champs]) => [nom, champs.map(etatChamp)])),
    // champs : { url?, cle?, utilisateur?, motdepasse? }. Un champ absent ou vide n'est pas touché ; « supprimer: [ids] » retire du coffre.
    ecrire(service, champs = {}, supprimer = []) {
      if (!Object.hasOwn(ACCES, service)) throw Object.assign(new Error('Service inconnu'), { statut: 404 });
      const defs = ACCES[service];
      const entrees = [];
      const supprimes = new Set(Array.isArray(supprimer) ? supprimer : []);
      for (const [id, valeur] of Object.entries(champs)) {
        const d = defs.find((x) => x.id === id);
        if (!d) throw Object.assign(new Error('Champ inconnu'), { statut: 400 });
        if (typeof valeur !== 'string' || !valeur.trim()) continue;
        let v = valeur.trim();
        if (d.id === 'url' && !adresseValide(valeur.trim())) throw Object.assign(new Error('Adresse invalide (http ou https, sans identifiant)'), { statut: 400 });
        if (d.variable === 'SYNOLOGY_NOM_TLS') {
          const nom = valeur.trim().toLowerCase();
          const etiquettes = nom.split('.');
          if (nom.length > 253 || isIP(nom) || etiquettes.some((etiquette) => etiquette.length > 63 ||
            !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(etiquette))) {
            throw Object.assign(new Error('Nom DNS du certificat DSM invalide.'), { statut: 400 });
          }
          v = nom;
        }
        if (d.variable === 'HUE_CERT_SHA256') {
          if (!/^(?:[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2})$/i.test(v)) {
            throw refus('Empreinte SHA-256 Hue invalide : saisissez 64 caractères hexadécimaux, avec ou sans deux-points.');
          }
          v = v.replaceAll(':', '').toLowerCase();
        }
        if (d.choix && !d.choix.some(([id]) => id === valeur.trim())) throw Object.assign(new Error('Source invalide'), { statut: 400 });
        if (d.variable === 'RESEAU_ALIAS') {
          let alias;
          try { alias = JSON.parse(valeur); } catch { /* validation ci-dessous */ }
          if (!alias || typeof alias !== 'object' || Array.isArray(alias)) {
            throw Object.assign(new Error('Les alias doivent être un objet JSON.'), { statut: 400 });
          }
        }
        if (d.variable === 'ENEDIS_PDL' && !pdlValide(valeur)) throw Object.assign(new Error('Le PDL compte 14 chiffres.'), { statut: 400 });
        if (d.variable === 'MYELECTRICALDATA_TOKEN' && !jetonValide(valeur)) throw Object.assign(new Error('Jeton MyElectricalData invalide.'), { statut: 400 });
        if (d.variable === 'MYELECTRICALDATA_CLIENT_ID' && !clientIdValide(valeur)) throw Object.assign(new Error('Client ID invalide (6 caractères au moins, sans espace).'), { statut: 400 });
        if (d.variable === 'MYELECTRICALDATA_CLIENT_SECRET' && !clientSecretValide(valeur)) throw Object.assign(new Error('Client Secret invalide (12 caractères au moins, sans espace).'), { statut: 400 });
        if (['ENEDIS_PRIX_HC', 'ENEDIS_PRIX_HP', 'ENEDIS_ABONNEMENT'].includes(d.variable) && !prixValide(valeur)) throw Object.assign(new Error('Prix invalide (ex. 0,2142).'), { statut: 400 });
        if (d.variable === 'ENEDIS_HEURES_CREUSES' && !heuresCreusesValides(valeur.trim())) throw Object.assign(new Error('Heures creuses invalides (ex. 22:00-06:00).'), { statut: 400 });
        if (d.variable === 'PSN_NPSSO' && !/^[A-Za-z0-9_-]{64}$/.test(valeur.trim())) throw Object.assign(new Error('Le jeton NPSSO doit contenir 64 caractères.'), { statut: 400 });
        if (d.variable === 'CLOUDFLARED_ACCOUNT_ID' && !/^[a-f0-9]{32}$/i.test(v)) throw refus('Identifiant de compte Cloudflare invalide.');
        if (d.variable === 'CLOUDFLARED_TUNNEL_ID' && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v)) {
          throw refus('Identifiant de tunnel Cloudflare invalide.');
        }
        if (d.variable === 'CLOUDFLARED_TOKEN') {
          if (nomSecretServeur(d.variable, env)) throw refus('Le jeton d’API Cloudflare est fourni par le serveur.');
          if (!/^[\x21-\x7e]{1,2048}$/.test(v)) throw refus('Jeton d’API Cloudflare invalide.');
        }
        if (d.variable === 'AIRVPN_API_KEY' && !/^[!-~]{1,256}$/.test(v)) throw refus('Clé AirVPN invalide.');
        if (d.variable === 'AIRVPN_APPAREIL' && !/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,59}$/u.test(v)) {
          throw refus('Nom d’appareil invalide.');
        }
        if (d.id === 'ports-agregation') {
          const numeros = lirePortsAgregation(v);
          if (!numeros.length) throw refus('Indiquez deux ports distincts de 1 à 8, séparés par une virgule.');
          v = numeros.join(',');
        }
        if ((d.variable === 'FREEBOX_PLAYER_ADRESSE' && !adressePlayerValide(v)) ||
            (d.variable === 'FREEBOX_PLAYER_CODE' && !codePlayerValide(v))) {
          throw Object.assign(new Error('Adresse IPv4 locale ou code réseau du Player invalide'), { statut: 400 });
        }
        if ((d.variable === 'APPLETV_ADRESSE' && !familleAdresseAppleTv(v)) ||
            (d.variable === 'APPLETV_COMPANION_PORT' && !portAppleTv(v))) {
          throw Object.assign(new Error('Adresse locale ou port Companion invalide'), { statut: 400 });
        }
        if (d.variable === 'APPLETV_COMPANION_CREDENTIALS') {
          try { lireIdentifiants(v); }
          catch { throw Object.assign(new Error('Appairage Companion invalide'), { statut: 400 }); }
        }
        entrees.push([d.variable, v]);
      }
      for (const id of supprimes) {
        const d = defs.find((x) => x.id === id);
        if (d) entrees.push([d.variable, '']);
      }
      // Garde-fou (revue de sécurité du 26/11/2026) : changer l'adresse d'un service ne doit jamais envoyer sa clé
      // existante à la nouvelle adresse. Sinon, une session d'administration volée suffirait à faire partir le jeton
      // Plex ou le mot de passe DSM vers un serveur choisi par l'attaquant, sans jamais lire la clé.
      // Quand l'origine (schéma, hôte, port) change, chaque secret déjà présent doit donc être ressaisi dans la même
      // requête ; les secrets d'appairage (Hue, Freebox) sont effacés du coffre (il faudra réappairer) et le
      // changement est refusé s'ils viennent du serveur (.env), car on ne peut pas les y effacer.
      const defUrl = defs.find((d) => d.id === 'url');
      const final = new Map(entrees);                              // dernière valeur de chaque variable (une suppression l'emporte)
      const nouvelle = defUrl && final.get(defUrl.variable);
      if (nouvelle) {
        if (!origineAutorisee(env, defUrl.variable, nouvelle, undefined, coffre.origineImportee?.(defUrl.variable))) throw refus('Adresse non autorisée par le serveur. Ajoutez « ' + (origineService(nouvelle) ?? 'protocole://hôte:port') + ' » à ' + defUrl.variable + '_ORIGINES dans iportail.env, puis relancez Iportail.');
        const ancienne = coffre.lire(defUrl.variable) ?? env[defUrl.variable];
        if (!ancienne || origine(ancienne) !== origine(nouvelle)) {
          for (const d of secretsLies(defs)) {
            if (secretPresent(d.variable) && !final.get(d.variable)) {
              throw refus('Saisissez de nouveau « ' + d.libelle + ' » : l’adresse change de serveur, et l’ancienne clé ne doit pas lui être envoyée sans votre accord.');
            }
          }
          for (const variable of SECRETS_LIES_HORS_FORMULAIRE[service] ?? []) {
            if (env[variable] || env[variable + '_FILE']) {
              throw refus('Ce service est appairé par le serveur : son adresse ne se change pas depuis l’interface.');
            }
            if (coffre.existe(variable)) entrees.push([variable, '']);
          }
        }
      }
      coffre.ecrireLot(entrees);
      return defs.map(etatChamp);
    },
  };
}
