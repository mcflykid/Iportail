// Pont HomeKit : un second go2rtc, dédié, présente les caméras choisies à l'app Maison d'Apple.
// Il écoute seulement sur l'adresse LAN réservée à HomeKit (HOMEKIT_ADRESSE, réseau macvlan) et n'expose que
// l'appairage HomeKit : ni /api, ni RTSP, ni WebRTC sur le réseau local. Le go2rtc principal reste sur 127.0.0.1.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { cheminsDonnees } from '../../chemins-donnees.js';
import { epinglerDestination } from './destinations.js';
import { adresseRtsp, sourcesRtspCameras } from './go2rtc-embarque.js';
import { lireFichierPrive, preparerStockageHomekit, verifierStockageHomekit } from './homekit-stockage.js';
import { codeQr } from './qr-code.js';

const NOM = /^[a-z][a-z0-9_]{0,23}$/;
const DUREE_APPAIRAGE = 10 * 60_000;
// Délai laissé à l'iPhone pour terminer l'ajout après l'appairage, avant de refermer l'appairage.
const GRACE_APRES_APPAIRAGE = 60_000;
// Codes refusés par HomeKit (et par go2rtc).
const CODES_INTERDITS = new Set([...'0123456789'].map((c) => c.repeat(8)).concat(['12345678', '87654321']));
const APPAIRAGE = /^client_id=[A-Za-z0-9:-]{1,64}&client_public=[0-9a-f]{64}&permissions=[01]$/;
const MAX_APPAIRAGES = 16;
export const cleCoffreHomekit = (nom) => 'HOMEKIT_' + nom.toUpperCase() + '_KEY';
const refus = (statut) => Object.assign(new Error('HomeKit indisponible.'), { statut });
const variable = (nom, champ) => 'HK_' + nom.toUpperCase() + '_' + champ;
const libelleCamera = (nom) => nom[0].toUpperCase() + nom.slice(1).replaceAll('_', ' ');

function adressePrivee(adresse) {
  const parties = adresse.split('.');
  if (parties.length !== 4 || parties.some((p) => !/^(?:0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255)) return false;
  const [a, b] = parties.map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function port(valeur, defaut) {
  if (valeur === undefined || valeur === '') return defaut;
  const n = Number(valeur);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : null;
}

// Réglage réseau du pont. Sans HOMEKIT_ADRESSE, la fonction reste désactivée.
export function reglagesReseauHomekit(env) {
  const adresse = env.HOMEKIT_ADRESSE?.trim();
  if (!adresse) return null;
  const hap = port(env.HOMEKIT_PORT, 51826), srtp = port(env.HOMEKIT_PORT_SRTP, 51827);
  if (!adressePrivee(adresse) || !hap || !srtp || hap === srtp) throw refus(503);
  return { adresse, hap, srtp };
}

export function nouvelleIdentite() {
  let code;
  do code = String(randomInt(0, 100_000_000)).padStart(8, '0'); while (CODES_INTERDITS.has(code));
  const id = [...randomBytes(6)].map((o) => o.toString(16).padStart(2, '0').toUpperCase()).join(':');
  // Graine de la clé Ed25519 de l'accessoire (go2rtc la dérive par SHA-512).
  return { code, id, cle: randomBytes(32).toString('hex') };
}

export function identiteValide(v) {
  return Boolean(v && typeof v === 'object' && /^\d{8}$/.test(v.code) && !CODES_INTERDITS.has(v.code)
    && /^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(v.id) && /^[0-9a-f]{64}$/.test(v.cle));
}

// Charge « X-HM:// » lue par l'iPhone (catégorie caméra 17, appairage IP), comme go2rtc la calcule.
export function chargeAppairage(code, nom) {
  const empreinte = createHash('sha512').update(nom).digest();
  const setupId = [empreinte[44], empreinte[46]].map((o) => o.toString(16).padStart(2, '0').toUpperCase()).join('');
  const charge = (17n << 31n) | (2n << 27n) | (BigInt(Number(code)) & 0x7ffffffn);
  return 'X-HM://' + charge.toString(36).toUpperCase().padStart(9, '0') + setupId;
}

export const codeAffiche = (code) => code.slice(0, 3) + '-' + code.slice(3, 5) + '-' + code.slice(5);

// Fichier lu et réécrit par go2rtc : identités en références d'environnement (jamais en clair), appairages en liste.
export function yamlHomekit(actives, appairages) {
  const lignes = ['# Fichier géré par Iportail (pont HomeKit). Ne pas modifier.', 'homekit:'];
  for (const nom of actives) {
    if (!NOM.test(nom)) throw refus(503);
    const liste = (appairages[nom] ?? []).filter((a) => APPAIRAGE.test(a));
    lignes.push(`  ${nom}:`, `    pin: "\${${variable(nom, 'CODE')}}"`, `    name: "${libelleCamera(nom)}"`,
      `    device_id: "\${${variable(nom, 'ID')}}"`, `    device_private: "\${${variable(nom, 'CLE')}}"`,
      ...(liste.length ? ['    pairings:', ...liste.map((a) => '      - ' + a)] : ['    pairings: []']));
  }
  return lignes.join('\n') + '\n';
}

// Lecture stricte : un contenu inattendu est refusé plutôt que d'effacer des appairages.
export function lireAppairages(texte) {
  const resultat = {};
  let courant = null, liste = false;
  for (const ligne of texte.split(/\r?\n/)) {
    if (!ligne.trim() || ligne.trimStart().startsWith('#') || ligne === 'homekit:') continue;
    let m;
    if ((m = /^ {2}([a-z][a-z0-9_]{0,23}):\s*$/.exec(ligne))) { courant = m[1]; resultat[courant] = []; liste = false; continue; }
    if (courant && (m = /^ {4}pairings:\s*(\[\])?\s*$/.exec(ligne))) { liste = !m[1]; continue; }
    if (courant && /^ {4}[a-z_]+:/.test(ligne)) { liste = false; continue; }
    m = /^ {5,}- ["']?([^"'\s]+)["']?\s*$/.exec(ligne);
    if (liste && m && APPAIRAGE.test(m[1]) && resultat[courant].length < MAX_APPAIRAGES) { resultat[courant].push(m[1]); continue; }
    throw refus(503);
  }
  return resultat;
}

export function configTemporaire({ reseau, sources, appairage, portRtsp }) {
  const streams = Object.fromEntries(Object.entries(sources).map(([nom, adresse]) => {
    if (!NOM.test(nom)) throw refus(503);
    const url = adresseRtsp(adresse);
    // go2rtc remplace « ${…} » par des variables d'environnement : une adresse qui en contient est refusée.
    if (url.includes('${')) throw refus(400);
    // L'audio AAC de la caméra est converti en Opus, seul format audio accepté par go2rtc côté HomeKit.
    return [nom, [url, `ffmpeg:${nom}#audio=opus`]];
  }));
  return {
    app: { modules: ['api', 'rtsp', 'homekit', 'exec', 'ffmpeg', 'srtp'] }, log: { level: 'error' },
    // Seuls les chemins d'appairage HomeKit existent sur le réseau local. Pas de /api.
    api: { listen: `${reseau.adresse}:${reseau.hap}`, allow_paths: ['/pair-verify', ...(appairage ? ['/pair-setup'] : [])] },
    rtsp: { listen: '127.0.0.1:' + portRtsp }, srtp: { listen: `${reseau.adresse}:${reseau.srtp}` },
    webrtc: { listen: '' }, exec: { allow_paths: ['ffmpeg'] }, streams,
  };
}

// Contrôle du réseau macvlan : l'adresse doit appartenir au conteneur, et la route par défaut doit rester
// sur le réseau Docker habituel (sinon le conteneur ne joint plus le NAS lui-même). Renvoie null si tout va bien.
export function diagnosticReseauHomekit(adresse, { interfaces = networkInterfaces(), routes } = {}) {
  const carte = Object.entries(interfaces ?? {}).find(([, liste]) => liste?.some((i) => i.family === 'IPv4' && i.address === adresse));
  if (!carte) return 'adresse-absente';
  let table = routes;
  if (table === undefined) { try { table = readFileSync('/proc/net/route', 'utf8'); } catch { table = null; } }
  if (typeof table !== 'string') return null;
  const parDefaut = table.split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c[1] === '00000000' && c[7] === '00000000');
  return parDefaut.some((c) => c[0] === carte[0]) ? 'route-homekit' : null;
}
const MESSAGES_RESEAU = {
  'adresse-absente': '[homekit] HOMEKIT_ADRESSE n’appartient à aucune interface du conteneur : vérifier le réseau macvlan.',
  'route-homekit': '[homekit] La route par défaut passe par le réseau HomeKit : le conteneur risque de ne plus joindre le NAS.',
};

async function ecrireFichierPrive(chemin, contenu) {
  const temporaire = chemin + '.' + randomBytes(6).toString('hex');
  await writeFile(temporaire, contenu, { mode: 0o600, flag: 'wx' });
  try { await rename(temporaire, chemin); }
  catch (e) { await rm(temporaire, { force: true }); throw e; }
}

export function creerPontHomekit({ env = process.env, coffre, dossierDonnees, cameras, journal = () => {},
  lancer = spawn, binaire = '/usr/local/bin/go2rtc-portail', portRtsp = 1988, maintenant = Date.now,
  epingler = lancer === spawn ? epinglerDestination : null, minuteurs = globalThis, existe = existsSync, diagnostiquer = diagnosticReseauHomekit } = {}) {
  let reseau;
  try { reseau = reglagesReseauHomekit(env); }
  catch { journal('[homekit] Réglage HOMEKIT_ADRESSE ou ports invalides : Apple Maison désactivé.'); return null; }
  if (!reseau || !coffre || !dossierDonnees || !isAbsolute(binaire)) return null;
  if (!existe(binaire)) { journal('[homekit] Relais go2rtc absent de cette image : Apple Maison désactivé.'); return null; }
  const racine = resolve(dossierDonnees);
  const { homekit: dossier, homekitHistorique } = cheminsDonnees(racine);
  const fichierGo2rtc = join(dossier, 'go2rtc.yaml');
  const fichierEtat = join(dossier, 'etat.json');
  let etat = { actives: [], appairages: {} };
  let charge = false;
  let enfant, temporaire, ferme = false, operation = Promise.resolve(), echecs = 0, relance;
  let fenetre = null; // { nom, expire, minuteur, surveillance, grace }
  let alerteReseau = null;

  const noter = (message) => { try { journal(message); } catch { /* journal facultatif */ } };
  const sources = () => sourcesRtspCameras({ env, coffre, cameras: cameras().filter((nom) => NOM.test(nom)) });

  function identite(nom, creer = false) {
    let valeur;
    try { valeur = JSON.parse(coffre.lire(cleCoffreHomekit(nom)) ?? 'null'); } catch { valeur = null; }
    if (identiteValide(valeur)) return valeur;
    if (!creer) return null;
    valeur = nouvelleIdentite();
    coffre.ecrire(cleCoffreHomekit(nom), JSON.stringify(valeur));
    return valeur;
  }

  async function synchroniser({ recupererActives = false, proteger = false } = {}) {
    await verifierStockageHomekit(racine, dossier);
    const texte = await lireFichierPrive(fichierGo2rtc, proteger);
    if (texte === null) return;
    let lus;
    // go2rtc réécrit ce fichier sans écriture atomique : un arrêt forcé peut le laisser tronqué. Le dernier état
    // connu est alors conservé, et la réécriture qui suit répare le fichier au lieu de bloquer le pont.
    try { lus = lireAppairages(texte.toString()); }
    catch (e) {
      if (recupererActives) throw e;
      noter('[homekit] Fichier des appairages illisible : dernier état connu conservé.');
      return;
    }
    if (recupererActives) etat.actives = Object.keys(lus).sort();
    for (const nom of etat.actives) if (Object.hasOwn(lus, nom)) etat.appairages[nom] = lus[nom];
  }

  async function enregistrer() {
    await verifierStockageHomekit(racine, dossier);
    await ecrireFichierPrive(fichierEtat, JSON.stringify(etat));
    await ecrireFichierPrive(fichierGo2rtc, yamlHomekit(etat.actives, etat.appairages));
  }

  async function charger() {
    if (charge) return verifierStockageHomekit(racine, dossier);
    await preparerStockageHomekit(racine, dossier, homekitHistorique);
    const texte = await lireFichierPrive(fichierEtat, true);
    if (texte !== null) {
      const lu = JSON.parse(texte);
      const actives = Array.isArray(lu?.actives) ? lu.actives.filter((n) => typeof n === 'string' && NOM.test(n)) : [];
      const appairages = {};
      for (const [nom, liste] of Object.entries(lu?.appairages ?? {})) {
        if (NOM.test(nom) && Array.isArray(liste)) appairages[nom] = liste.filter((a) => typeof a === 'string' && APPAIRAGE.test(a)).slice(0, MAX_APPAIRAGES);
      }
      etat = { actives: [...new Set(actives)].sort(), appairages };
    }
    await synchroniser({ recupererActives: texte === null && Boolean(homekitHistorique), proteger: true });
    charge = true;
  }

  async function arreterEnfant() {
    minuteurs.clearTimeout(relance);
    relance = undefined;
    const courant = enfant;
    enfant = undefined;
    if (courant) {
      const sortie = once(courant, 'exit').catch(() => {});
      courant.kill('SIGTERM');
      const garde = minuteurs.setTimeout(() => courant.kill('SIGKILL'), 1500);
      try { await sortie; } finally { minuteurs.clearTimeout(garde); }
    }
    if (temporaire) await rm(temporaire, { recursive: true, force: true });
    temporaire = undefined;
    // Les appairages éventuellement ajoutés ou retirés par l'iPhone sont repris avant toute réécriture.
    if (charge) await synchroniser();
  }

  async function lancerEnfant() {
    const disponibles = sources();
    const actives = etat.actives.filter((nom) => disponibles[nom] && identite(nom));
    if (ferme || !actives.length) return [];
    alerteReseau = diagnostiquer(reseau.adresse);
    if (alerteReseau) noter(MESSAGES_RESEAU[alerteReseau]);
    // Sans l'adresse, go2rtc ne pourrait pas écouter : rien n'est lancé.
    if (alerteReseau === 'adresse-absente') return [];
    const cibles = {};
    for (const nom of actives) {
      const url = new URL(disponibles[nom]);
      if (epingler) {
        // L'adresse vérifiée est celle écrite dans la configuration de go2rtc (adresseRtsp ne fait que valider).
        const pin = await epingler(url, { localeSeulement: true });
        if (url.protocol === 'rtsp:') url.hostname = pin.family === 6 ? `[${pin.address}]` : pin.address;
      }
      cibles[nom] = url.href;
    }
    const config = configTemporaire({ reseau, sources: cibles, appairage: fenetre && actives.includes(fenetre.nom), portRtsp });
    await enregistrer();
    temporaire = await mkdtemp(join(tmpdir(), 'iportail-homekit-'));
    const fichierTemporaire = join(temporaire, 'flux.json');
    await writeFile(fichierTemporaire, JSON.stringify(config), { mode: 0o600, flag: 'wx' });
    const secrets = {};
    for (const nom of actives) {
      const { code, id, cle } = identite(nom);
      Object.assign(secrets, { [variable(nom, 'CODE')]: code, [variable(nom, 'ID')]: id, [variable(nom, 'CLE')]: cle });
    }
    const courant = lancer(binaire, ['-config', fichierGo2rtc, '-config', fichierTemporaire],
      { cwd: temporaire, stdio: 'ignore', env: { PATH: '/usr/bin:/bin', ...secrets } });
    enfant = courant;
    const debut = maintenant();
    const surArret = () => {
      if (enfant !== courant) return;
      enfant = undefined;
      if (ferme) return;
      echecs = maintenant() - debut >= 60_000 ? 1 : Math.min(echecs + 1, 6);
      noter('[homekit] Pont arrêté, nouvel essai prévu.');
      relance = minuteurs.setTimeout(() => { relance = undefined; void redemarrer(); }, Math.min(2000 * 2 ** (echecs - 1), 60_000));
      relance.unref?.();
    };
    courant.once('error', surArret);
    courant.once('exit', surArret);
    await once(courant, 'spawn');
    return actives;
  }

  function enchainer(travail) {
    const suite = operation.then(travail);
    operation = suite.catch(() => {});
    return suite;
  }

  const redemarrer = () => enchainer(async () => {
    await arreterEnfant();
    try { await lancerEnfant(); }
    catch (e) { noter('[homekit] Pont indisponible.'); throw e; }
  });

  function fermerFenetre() {
    if (!fenetre) return;
    minuteurs.clearTimeout(fenetre.minuteur);
    minuteurs.clearInterval(fenetre.surveillance);
    minuteurs.clearTimeout(fenetre.grace);
    fenetre = null;
  }

  async function nombreAppairages(nom) {
    try {
      await verifierStockageHomekit(racine, dossier);
      const texte = await lireFichierPrive(fichierGo2rtc);
      if (texte !== null) return lireAppairages(texte.toString())[nom]?.length ?? 0;
    } catch { /* fichier en cours d'écriture : valeur connue */ }
    return etat.appairages[nom]?.length ?? 0;
  }

  return {
    reseau,
    demarrer: () => enchainer(async () => { await charger(); if (!enfant) await lancerEnfant(); }).catch(() => noter('[homekit] Pont indisponible.')),
    arreter() {
      ferme = true;
      fermerFenetre();
      return enchainer(() => arreterEnfant()).catch(() => {});
    },
    async etat() {
      await operation;
      const disponibles = sources();
      const liste = await Promise.all(Object.keys(disponibles).sort().map(async (nom) => ({
        id: nom, nom: libelleCamera(nom), active: etat.actives.includes(nom),
        appareils: etat.actives.includes(nom) ? await nombreAppairages(nom) : (etat.appairages[nom]?.length ?? 0),
        appairageJusqua: fenetre?.nom === nom ? fenetre.expire : null,
      })));
      return { cameras: liste, enMarche: Boolean(enfant), alerteReseau };
    },
    activer(nom, actif) {
      if (!NOM.test(nom) || typeof actif !== 'boolean') return Promise.reject(refus(400));
      return enchainer(async () => {
        if (!sources()[nom]) throw refus(404);
        await charger();
        if (actif) identite(nom, true);
        await arreterEnfant();
        if (!actif && fenetre?.nom === nom) fermerFenetre();
        etat.actives = [...new Set(actif ? [...etat.actives, nom] : etat.actives.filter((n) => n !== nom))].sort();
        await enregistrer();
        await lancerEnfant();
      });
    },
    ouvrirAppairage(nom) {
      if (!NOM.test(nom)) return Promise.reject(refus(400));
      return enchainer(async () => {
        await charger();
        if (!etat.actives.includes(nom) || !sources()[nom]) throw refus(409);
        const { code } = identite(nom, true);
        fermerFenetre();
        await arreterEnfant();
        const depart = etat.appairages[nom]?.length ?? 0;
        fenetre = { nom, expire: maintenant() + DUREE_APPAIRAGE };
        const refermer = () => { fermerFenetre(); void redemarrer().catch(() => {}); };
        fenetre.minuteur = minuteurs.setTimeout(refermer, DUREE_APPAIRAGE);
        fenetre.surveillance = minuteurs.setInterval(async () => {
          const courante = fenetre;
          if (!courante || courante.grace) return;
          if (await nombreAppairages(nom) > depart && fenetre === courante) {
            courante.grace = minuteurs.setTimeout(refermer, GRACE_APRES_APPAIRAGE);
            courante.grace.unref?.();
          }
        }, 2000);
        fenetre.minuteur.unref?.();
        fenetre.surveillance.unref?.();
        // Pas de code affiché si le pont ne sert pas cette caméra (adresse absente, source retirée entre-temps).
        let lancees = [];
        try { lancees = await lancerEnfant(); } finally { if (!lancees.includes(nom)) fermerFenetre(); }
        if (!lancees.includes(nom)) throw refus(503);
        const charge = chargeAppairage(code, nom);
        return { code: codeAffiche(code), charge, qr: codeQr(charge), expire: fenetre.expire };
      });
    },
    // Retire l'accessoire de tous les appareils Apple : appairages effacés et nouvelle identité.
    revoquer(nom) {
      if (!NOM.test(nom)) return Promise.reject(refus(400));
      return enchainer(async () => {
        await charger();
        if (!sources()[nom] && !etat.appairages[nom]) throw refus(404);
        if (fenetre?.nom === nom) fermerFenetre();
        await arreterEnfant();
        etat.appairages[nom] = [];
        const nouvelle = nouvelleIdentite();
        coffre.ecrire(cleCoffreHomekit(nom), JSON.stringify(nouvelle));
        await enregistrer();
        await lancerEnfant();
      });
    },
  };
}
