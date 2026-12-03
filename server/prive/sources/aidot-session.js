// Les lectures et les sondes partagent la même file et la même session cloud par coffre.
import { constants, createHmac, publicEncrypt, randomBytes } from 'node:crypto';
import { CONTEXTE_AIDOT } from '../coffre.js';
import { signalerAiDot } from '../../supervision/aidot.js';
import { adresseAiDotLocale } from './aidot-decouverte.js';
import { capacitesAiDot } from './aidot-capacites.js';
import { lireOctetsNatifs } from './natif-http.js';

const APP_ID = '1383974540041977857';
const CLE_PUBLIQUE = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCtQAnPCi8ksPnS1Du6z96PsKfN
p2Gp/f/bHwlrAdplbX3p7/TnGpnbJGkLq8uRxf6cw+vOthTsZjkPCF7CatRvRnTj
c9fcy7yE0oXa5TloYyXD6GkxgftBbN/movkJJGQCc7gFavuYoAdTRBOyQoXBtm0m
kXMSjXOldI/290b9BQIDAQAB
-----END PUBLIC KEY-----`;
function jetonExpiration(jeton, maintenant) {
  try {
    const charge = JSON.parse(Buffer.from(jeton.split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(charge.exp) ? charge.exp * 1000 : maintenant + 3_600_000;
  } catch { return maintenant + 3_600_000; }
}

const TERMINAL = 'AIDOT_TERMINAL_ID';
const SESSION = 'AIDOT_SESSION_INTERNE';
const CACHE = 'AIDOT_CACHE_LAN';
const HEURE = 3_600_000;
const RECONNEXION = new Set([21025, 21027, 21041]);
const partages = new WeakMap();
const identifiant = /^[A-Za-z0-9_-]{1,80}$/;
const texteBorne = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const indisponible = (statutHttp, codeAiDot, trucs = {}) => Object.assign(new Error('Service AiDot indisponible'), { statut: 503, statutHttp, codeAiDot, ...trucs });

// Reprise automatique quand le compte a atteint sa limite de sessions : un essai toutes les 30 minutes
// (donc deux par heure au plus, sous le plafond de trois), jamais un refus définitif.
const ATTENTE_SESSIONS = 30 * 60_000;
// Un essai manuel (bouton « Réessayer la connexion AiDot ») au plus toutes les 5 minutes.
const ATTENTE_MANUEL = 5 * 60_000;
const CAUSES = new Set(['mot-de-passe', 'sessions', 'connexion']);
// Le cloud n'a pas de code documenté pour « trop de sessions » : on reconnaît aussi son message, sans le conserver.
const MESSAGE_SESSIONS = /too many|session|trop de|limit|maximum|exceed/i;

function lireObjet(stockage, cle) {
  try { return JSON.parse(stockage?.lire(cle) ?? 'null'); }
  catch { return null; }
}

function creerPartage(stockage) {
  let terminal = stockage?.lire(TERMINAL);
  if (!/^[a-f0-9]{32}$/.test(terminal ?? '')) {
    terminal = randomBytes(16).toString('hex');
    stockage?.ecrire(TERMINAL, terminal);
  }
  return { terminal, file: Promise.resolve() };
}

export function creerSessionAiDot(env, config, { appelerHttp, maintenant, journal }) {
  const contexte = env[CONTEXTE_AIDOT];
  const stockage = typeof contexte?.lire === 'function' && typeof contexte?.ecrire === 'function' ? contexte : null;
  const partage = (stockage && partages.get(stockage)) ?? creerPartage(stockage);
  if (stockage) partages.set(stockage, partage);
  const empreinte = (...champs) => createHmac('sha256', partage.terminal).update(JSON.stringify(champs)).digest('hex');
  const utilisateur = env.AIDOT_USERNAME;
  const motDePasseCompte = env.AIDOT_PASSWORD;
  const compte = empreinte(config.region, utilisateur);
  const cle = empreinte(compte, config.nomPays, motDePasseCompte);
  if (partage.session?.cle === cle) return partage.session;

  const sauvegarde = lireObjet(stockage, SESSION);
  const memeAcces = sauvegarde?.cle === cle;
  const memeCompte = sauvegarde?.compte === compte;
  let jetons = memeAcces && sauvegarde.renouvellement ? { ...sauvegarde.renouvellement, expire: 0 } : null;
  let tentatives = memeCompte && Array.isArray(sauvegarde.tentatives) ? sauvegarde.tentatives.filter(Number.isSafeInteger).slice(-3) : [];
  let echecs = memeAcces && Number.isInteger(sauvegarde.echecs) ? sauvegarde.echecs : 0;
  let prochainEssai = memeAcces && Number.isSafeInteger(sauvegarde.prochainEssai) ? sauvegarde.prochainEssai : 0;
  let refuse = memeAcces && sauvegarde.refuse === true;
  // Dernière cause de blocage de la connexion : 'mot-de-passe' | 'sessions' | 'connexion' | null.
  let cause = memeAcces && CAUSES.has(sauvegarde.cause) ? sauvegarde.cause : (refuse ? 'mot-de-passe' : null);
  let dernierManuel = 0, forcer = false;
  let cloudDisponible = refuse ? false : null;
  let panneJusqua = 0;
  let sauvegardeEnAttente = false;
  let modeLocal;

  const encoreActif = () => partage.session === session;
  const enregistrer = () => {
    if (!encoreActif()) return;
    sauvegardeEnAttente = true;
    stockage?.ecrire(SESSION, JSON.stringify({ cle, compte, refuse, cause, echecs, prochainEssai, tentatives,
      renouvellement: jetons?.refreshToken ? { id: jetons.id, refreshToken: jetons.refreshToken } : null }));
    sauvegardeEnAttente = false;
  };

  async function json(chemin, corps, auth = false) {
    const headers = { Appid: APP_ID, Terminal: 'app', Accept: 'application/json' };
    if (auth) headers.Token = jetons.accessToken;
    if (corps) headers['Content-Type'] = 'application/json';
    const url = new URL(chemin.slice(1), config.base.href.replace(/\/?$/, '/'));
    const { octets, statut } = await lireOctetsNatifs(url, {
      method: corps ? 'POST' : 'GET', headers, ...(corps ? { body: JSON.stringify(corps) } : {}),
    }, { appeler: appelerHttp, types: ['application/json'], limite: 1024 * 1024, statutsAvecCorps: [400, 401, 403] });
    let reponse;
    try { reponse = JSON.parse(octets.toString('utf8')); }
    catch { throw indisponible(statut); }
    const code = Number(reponse?.code ?? reponse?.errorCode);
    if (statut >= 400 || code === 21026 || code === 560080 || RECONNEXION.has(code)) {
      const message = String(reponse?.message ?? reponse?.msg ?? reponse?.error ?? '');
      throw indisponible(statut, code, { sessions: MESSAGE_SESSIONS.test(message) });
    }
    return reponse;
  }

  function enregistrerJetons(reponse, avant) {
    const precedent = avant ?? {};
    const { id = precedent.id, accessToken, refreshToken = precedent.refreshToken } = reponse ?? {};
    if (!texteBorne(id, 256) || !texteBorne(accessToken, 16_384) || !texteBorne(refreshToken, 8192)) throw indisponible();
    const duree = Number(reponse.expiresIn);
    jetons = { id, accessToken, refreshToken,
      expire: Number.isFinite(duree) && duree > 0 ? maintenant() + duree * 1000 : jetonExpiration(accessToken, maintenant()) };
    if (!avant) echecs = prochainEssai = 0;
    enregistrer();
  }

  async function connexion() {
    const date = maintenant();
    tentatives = tentatives.filter((heure) => heure > date - HEURE);
    // Un essai manuel passe le recul et ajoute au plus un essai au plafond horaire.
    const manuel = forcer; forcer = false;
    if (!encoreActif() || refuse || (!manuel && date < prochainEssai) || tentatives.length >= (manuel ? 4 : 3)) throw indisponible();
    tentatives.push(date);
    echecs = Math.min(echecs + 1, 7);
    prochainEssai = date + Math.min(HEURE, 60_000 * 2 ** (echecs - 1));
    // Réserver l'essai avant l'envoi, même en cas d'arrêt brutal du portail.
    enregistrer();
    const motDePasse = publicEncrypt({ key: CLE_PUBLIQUE, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(motDePasseCompte, 'utf8')).toString('base64');
    let reponse;
    try {
      reponse = await json('/users/loginWithFreeVerification', {
        countryKey: `region:${config.nomPays}`, username: utilisateur, password: motDePasse, terminalId: partage.terminal,
        webVersion: '0.5.0', area: 'Asia/Shanghai', UTC: 'UTC+8',
      });
    } catch (erreur) {
      if (erreur.codeAiDot !== 560080) {
        // Limite de sessions : on attend 30 minutes avant de retenter, sans état « refusé ».
        cause = erreur.sessions ? 'sessions' : 'connexion';
        if (erreur.sessions) prochainEssai = Math.max(prochainEssai, date + ATTENTE_SESSIONS);
        try { enregistrer(); } catch { /* Réessayer l'écriture au prochain appel. */ }
      }
      throw erreur;
    }
    cause = null;
    enregistrerJetons(reponse);
    signalerAiDot(stockage?.dossier, 'mot-de-passe', false, maintenant(), journal, stockage?.notifier);
  }

  function invalider() {
    jetons = null;
    enregistrer();
  }

  async function renouveler() {
    try {
      enregistrerJetons(await json('/users/refreshToken', { refreshToken: jetons.refreshToken }), jetons);
    } catch (erreur) {
      if (!RECONNEXION.has(erreur.codeAiDot)) throw erreur;
      invalider();
      await connexion();
    }
  }

  async function interroger(chemin) {
    if (!encoreActif() || refuse && !sauvegardeEnAttente || maintenant() < panneJusqua) throw indisponible();
    try {
      if (sauvegardeEnAttente) enregistrer();
      if (refuse) throw indisponible();
      if (!jetons) await connexion();
      else if (!jetons.accessToken || jetons.expire - maintenant() < 60_000) await renouveler();
      let reponse;
      try { reponse = await json(chemin, null, true); }
      catch (erreur) {
        if (erreur.codeAiDot === 21026) await renouveler();
        else if (RECONNEXION.has(erreur.codeAiDot)) {
          invalider();
          await connexion();
        } else throw erreur;
        reponse = await json(chemin, null, true);
      }
      cloudDisponible = true;
      return reponse;
    } catch (erreur) {
      cloudDisponible = false;
      if (erreur.codeAiDot === 560080) {
        refuse = true; cause = 'mot-de-passe';
        signalerAiDot(stockage?.dossier, 'mot-de-passe', true, maintenant(), journal, stockage?.notifier);
      }
      if (refuse || RECONNEXION.has(erreur.codeAiDot)) {
        try { invalider(); } catch { /* Réessayer l'écriture au prochain appel. */ }
      }
      // Les tentatives de connexion ont leur propre recul et plafond horaire.
      if (jetons && erreur.codeAiDot !== 21026) panneJusqua = maintenant() + 5000;
      throw indisponible(erreur.statutHttp, erreur.codeAiDot);
    }
  }

  const session = {
    cle,
    utilisateur: () => jetons?.id,
    secrets: () => [partage.terminal, jetons?.accessToken, jetons?.refreshToken],
    get cloudDisponible() { return cloudDisponible; },
    // État lisible du compte, sans secret : cause du blocage et date de la prochaine reprise automatique.
    etatCompte() {
      const date = maintenant();
      return { cause: cloudDisponible === true ? null : cause ?? (cloudDisponible === false ? 'connexion' : null), refuse,
        prochainEssai: prochainEssai > date && !refuse ? prochainEssai : null,
        essaisRestants: Math.max(0, 3 - tentatives.filter((h) => h > date - HEURE).length) };
    },
    // Lève le blocage à la demande de l'administrateur : un seul essai, jamais plus d'un toutes les 5 minutes.
    // Un mot de passe refusé ne se lève pas ici : il faut le corriger (la clé de session change alors seule).
    reessayer() {
      const date = maintenant();
      if (!encoreActif() || refuse) throw Object.assign(new Error('Reprise refusée'), { statut: 409 });
      if (date - dernierManuel < ATTENTE_MANUEL) throw Object.assign(new Error('Trop tôt'), { statut: 429 });
      dernierManuel = date;
      forcer = true;
      panneJusqua = 0;
      prochainEssai = 0;
      try { enregistrer(); } catch { /* Réessayé au prochain appel. */ }
    },
    signalerModeLocal(actif) {
      if (stockage && encoreActif() && modeLocal !== actif &&
        signalerAiDot(stockage.dossier, 'mode-local', actif, maintenant(), journal, stockage.notifier)) modeLocal = actif;
    },
    api(chemin) {
      const appel = partage.file.then(() => interroger(chemin));
      partage.file = appel.catch(() => {});
      return appel;
    },
    lireLan() {
      const cache = lireObjet(stockage, CACHE);
      return cache?.compte === compte ? cache : null;
    },
    sauverLan(utilisateur, appareils, adresses) {
      if (!stockage || !encoreActif() || !texteBorne(utilisateur, 256)) return;
      const selection = appareils.slice(0, 40).map(ficheLocale).filter(Boolean);
      const ids = new Set(selection.map((d) => d.id));
      const locaux = [...adresses].filter(([id, ip]) => ids.has(id) && adresseAiDotLocale(ip));
      try { stockage.ecrire(CACHE, JSON.stringify({ compte, utilisateur, appareils: selection, adresses: locaux })); }
      catch { try { journal('Cache LAN AiDot indisponible'); } catch { /* Journal facultatif. */ } }
    },
  };
  partage.session = session;
  if (refuse) signalerAiDot(stockage?.dossier, 'mot-de-passe', true, maintenant(), journal, stockage?.notifier);
  return session;
}

// Projection bornée, sans état OnOff, date cloud ni attribut réseau fourni par le cloud.
function ficheLocale(d) {
  if (!identifiant.test(d?.id ?? '') || typeof d.id !== 'string' || !texteBorne(d.__maison?.id, 256)) return null;
  const drapeaux = (obj) => Object.fromEntries(['rgb', 'tunable', 'dimmable'].filter((cle) => obj?.[cle] === true).map((cle) => [cle, true]));
  const { capacites } = capacitesAiDot(d, d.attr ?? d.attributes ?? d);
  const modules = Array.isArray(d.product?.serviceModules) ? d.product.serviceModules : [];
  const serviceModules = modules.filter((m) => ['control.light.rgbw', 'control.light.cct', 'control.light.dimming'].includes(m?.identity))
    .slice(0, 6).map(({ identity, properties }) => ({ identity, properties: [{
      minValue: Number(properties?.[0]?.minValue) || null, maxValue: Number(properties?.[0]?.maxValue) || null,
    }] }));
  const borne = (v, max) => texteBorne(v, max) ? v : undefined;
  return { id: d.id, __maison: { id: d.__maison.id }, name: borne(d.name, 160), __piece: borne(d.__piece, 60),
    aesKey: texteBorne(d.aesKey?.[0], 64) ? [d.aesKey[0]] : undefined,
    password: borne(d.password, 256), modelId: borne(d.modelId, 80),
    simpleVersion: borne(d.simpleVersion, 40) ?? (Number.isFinite(d.simpleVersion) ? d.simpleVersion : undefined),
    productId: borne(d.productId, 80), product: { name: borne(d.product?.name, 160), serviceModules, ...drapeaux(d.product) },
    rgb: capacites.couleur, tunable: capacites.blanc, dimmable: capacites.luminosite, properties: drapeaux(d.properties) };
}

export function lireCacheAiDot(session) {
  const cache = session.lireLan();
  const appareils = Array.isArray(cache?.appareils) ? cache.appareils.slice(0, 40).map(ficheLocale).filter(Boolean) : [];
  const ids = new Set(appareils.map((d) => d.id));
  const adresses = Array.isArray(cache?.adresses) ? cache.adresses.filter((entree) =>
    Array.isArray(entree) && ids.has(entree[0]) && adresseAiDotLocale(entree[1])) : [];
  return { utilisateur: texteBorne(cache?.utilisateur, 256) ? cache.utilisateur : null, appareils, adresses: new Map(adresses) };
}
