// Pilote AiDot : découverte Cloud puis état et commandes chiffrées sur le réseau local.
import { creerSessionAiDot, lireCacheAiDot } from './aidot-session.js';
import { creerTransportAiDot, lireOnOff } from './aidot-tcp.js';
import { adresseAiDotLocale, decouvrirAiDot } from './aidot-decouverte.js';
export { adresseAiDotLocale } from './aidot-decouverte.js';
import { capacitesAiDot } from './aidot-capacites.js';
import { GARDE_ETAT, creerGardeEtat, observationValide, pendantCommande } from './aidot-etat.js';

const PAYS = { FR: 'France', US: 'United States', CA: 'Canada', GB: 'United Kingdom', DE: 'Germany', ES: 'Spain', IT: 'Italy', NL: 'Netherlands', BE: 'Belgium', AU: 'Australia', JP: 'Japan' };
const texte = (v, max = 60) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const indisponible = () => Object.assign(new Error('Appareil AiDot indisponible'), { statut: 503 });

const AGE_CLOUD = 15_000;

function dateCloud(brut) {
  if (typeof brut === 'number' || typeof brut === 'string' && /^\d{10}(?:\d{3})?$/.test(brut)) {
    const nombre = Number(brut);
    return nombre >= 1e12 ? nombre : nombre * 1000;
  }
  // Une date sans décalage peut être dans le fuseau du cloud ou de la lampe.
  if (typeof brut === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(brut)) return Date.parse(brut);
  return NaN;
}

function lireAdresses(env) {
  try {
    const objet = JSON.parse(env.AIDOT_ADRESSES ?? '{}');
    if (!objet || Array.isArray(objet) || typeof objet !== 'object') return {};
    return Object.fromEntries(Object.entries(objet).filter(([id, ip]) => /^[A-Za-z0-9_-]{1,80}$/.test(id) && adresseAiDotLocale(ip)));
  } catch { return {}; }
}
function lirePieces(env) {
  try {
    const objet = JSON.parse(env.AIDOT_PIECES ?? '{}');
    if (!objet || Array.isArray(objet) || typeof objet !== 'object') return {};
    return Object.fromEntries(Object.entries(objet).filter(([id, piece]) => /^[A-Za-z0-9_-]{1,80}$/.test(id) &&
      typeof piece === 'string' && piece.trim() && piece.length <= 60 && !/[\u0000-\u001f\u007f]/.test(piece))
      .map(([id, piece]) => [id, piece.trim()]));
  } catch { return {}; }
}
function creerBase(env) {
  const region = String(env.AIDOT_REGION || 'us').toLowerCase();
  if (!['us', 'eu', 'jp'].includes(region)) throw new Error('Configuration AiDot invalide');
  const origine = env.AIDOT_URL || `https://prod-${region}-api.arnoo.com/v35`;
  const url = new URL(origine);
  if (url.protocol !== 'https:' || url.hostname !== `prod-${region}-api.arnoo.com` || url.port ||
    !['/v35', '/v35/'].includes(url.pathname) || url.search || url.hash || url.username || url.password) {
    throw new Error('Configuration AiDot invalide');
  }
  const pays = String(env.AIDOT_COUNTRY || 'US');
  const nomPays = PAYS[pays.toUpperCase()] ?? pays;
  if (!/^[A-Za-z][A-Za-z .'-]{1,60}$/.test(nomPays)) throw new Error('Configuration AiDot invalide');
  return { base: url, region, nomPays };
}
function tableau(reponse) {
  if (Array.isArray(reponse)) return reponse;
  if (Array.isArray(reponse?.data)) return reponse.data;
  if (Array.isArray(reponse?.result)) return reponse.result;
  throw indisponible();
}
function tableauFacultatif(reponse) {
  try { return tableau(reponse); } catch { return []; }
}
function couleur(value) {
  if (!Number.isFinite(value)) return {};
  const u = value >>> 0;
  const rgbw = [(u >>> 24) & 255, (u >>> 16) & 255, (u >>> 8) & 255, u & 255];
  const [r, g, b] = rgbw;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const h = d === 0 ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return { rgb: [r, g, b], teinte: { h: Math.round((h + 360) % 360), s: max ? Math.round(d * 100 / max) : 0 } };
}
function couleurEnEntier(valeur) {
  const h = ((valeur.h % 360) + 360) % 360, s = Math.max(0, Math.min(100, valeur.s)) / 100;
  const c = s, x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return ((Math.round(r * 255) << 24) | (Math.round(g * 255) << 16) | (Math.round(b * 255) << 8)) | 0;
}

export function creerAiDot(env = {}, options = {}) {
  if (!env.AIDOT_USERNAME || !env.AIDOT_PASSWORD) return null;
  let config;
  try { config = creerBase(env); } catch { return null; }
  const appelerHttp = typeof options === 'function' ? options : options.appelerHttp ?? fetch;
  const maintenant = typeof options === 'object' && options.maintenant ? options.maintenant : Date.now;
  const echangeTcp = options.echangeTcp ?? creerTransportAiDot({ maintenant });
  const decouverte = options.decouvrirUdp ?? (options.echangeTcp ? async () => new Map() : decouvrirAiDot);
  const journal = typeof options === 'object' && options.journal ? options.journal : () => {};
  const adresses = lireAdresses(env);
  const pieces = lirePieces(env);
  let session;
  try { session = creerSessionAiDot(env, config, { appelerHttp, maintenant, journal }); }
  catch {
    try { journal('Coffre AiDot indisponible'); } catch { /* Journal facultatif. */ }
    return null;
  }
  const cache = lireCacheAiDot(session);
  let chargement, lecture, appareilsBruts = cache.appareils, inventaireExpire = 0;
  let utilisateurLocal = cache.utilisateur, inventaireConfirme = false;
  let adressesDecouvertes = cache.adresses, prochaineDecouverte = 0;
  let confirmationLocale = -Infinity;
  const precedentsLocaux = new Map(), gardes = new Map();
  function gardePour(id) {
    if (!gardes.has(id)) gardes.set(id, creerGardeEtat());
    return gardes.get(id);
  }
  let puissanceCache, puissanceEnCours;
  const api = session.api;

  function conserverLan() {
    session.sauverLan(utilisateurLocal, appareilsBruts, adressesDecouvertes);
  }

  function signalerModeLocal() {
    if (session.cloudDisponible === false && maintenant() - confirmationLocale < AGE_CLOUD) {
      session.signalerModeLocal(true);
    }
  }

  function libelle(donnee, device) {
    if (typeof donnee !== 'string') return '';
    const sensibles = [env.AIDOT_PASSWORD, env.AIDOT_USERNAME, ...session.secrets(), utilisateurLocal,
      adresse(device.id), device.password, ...(Array.isArray(device.aesKey) ? device.aesKey : [])];
    return sensibles.some((secret) => typeof secret === 'string' && secret && donnee.includes(secret)) ? '' : texte(donnee);
  }

  async function chargerInventaire() {
    if (inventaireExpire > maintenant()) return appareilsBruts;
    if (chargement) return chargement;
    chargement = (async () => {
      const maisons = tableau(await api('/houses')).filter((h) => typeof h?.id === 'string' && h.isOwner !== false).slice(0, 10);
      const toutes = [];
      for (const maison of maisons) {
        const appareils = tableau(await api(`/devices?houseId=${encodeURIComponent(maison.id)}`));
        for (const device of appareils) if (device?.type === 'light' && typeof device.id === 'string' &&
          /^[A-Za-z0-9_-]{1,80}$/.test(device.id) && toutes.length < 40) {
          toutes.push({ ...device, __maison: maison });
        }
      }
      const ids = [...new Set(toutes.map((d) => d.productId).filter((id) => typeof id === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(id)))];
      if (ids.length) {
        const produits = tableauFacultatif(await api(`/products/${ids.map(encodeURIComponent).join(',')}`).catch(() => []));
        const parId = new Map(produits.filter((p) => typeof p?.id === 'string').map((p) => [p.id, p]));
        const precedents = new Map(appareilsBruts.map((d) => [d.productId, d.product]));
        for (const device of toutes) device.product = parId.get(device.productId) ?? device.product ?? precedents.get(device.productId) ?? null;
      }
      const pieceParId = new Map();
      for (const maison of maisons) for (const piece of Array.isArray(maison.rooms) ? maison.rooms : Array.isArray(maison.roomsList) ? maison.roomsList : []) {
        if (typeof piece?.id === 'string' && typeof piece?.name === 'string') pieceParId.set(piece.id, piece.name);
      }
      utilisateurLocal = session.utilisateur();
      for (const device of toutes) {
        device.name = libelle(device.name, device);
        device.__pieceFournisseur = libelle(pieceParId.get(device.roomId) ?? device.roomName, device);
        device.__piece = libelle(pieces[device.id], device) || device.__pieceFournisseur;
      }
      appareilsBruts = toutes;
      inventaireConfirme = true;
      const disponibles = new Set(toutes.map((d) => d.id));
      adressesDecouvertes = new Map([...adressesDecouvertes].filter(([id]) => disponibles.has(id)));
      conserverLan();
      if (session.cloudDisponible) session.signalerModeLocal(false);
      for (const id of precedentsLocaux.keys()) if (!disponibles.has(id)) precedentsLocaux.delete(id);
      for (const [id, garde] of gardes) if (!garde.enCours && !disponibles.has(id)) gardes.delete(id);
      inventaireExpire = maintenant() + 15_000;
      return toutes;
    })().catch(() => {
      try { journal('Source AiDot indisponible'); } catch { /* Journal facultatif. */ }
      inventaireConfirme = false;
      signalerModeLocal();
      if (!appareilsBruts.length) throw indisponible();
      // Le LAN reste utilisable avec les identités de la dernière découverte cloud.
      inventaireExpire = maintenant() + 5000;
      return appareilsBruts;
    }).finally(() => { chargement = null; });
    return chargement;
  }

  const adresse = (id) => Object.hasOwn(adresses, id) ? adresses[id] : adressesDecouvertes.get(id);
  async function chercherAdresses(toutes) {
    if (options.cloudSeulement || prochaineDecouverte > maintenant()) return;
    const sansAdresseFixe = new Set(toutes.filter((d) => !Object.hasOwn(adresses, d.id) && d.aesKey?.[0] && d.password).map((d) => d.id));
    prochaineDecouverte = maintenant() + 30_000;
    if (!utilisateurLocal || !sansAdresseFixe.size) return;
    const trouvees = await decouverte(sansAdresseFixe, utilisateurLocal).catch(() => new Map());
    adressesDecouvertes = new Map([...adressesDecouvertes, ...trouvees]
      .filter(([id, ip]) => sansAdresseFixe.has(id) && adresseAiDotLocale(ip)));
    conserverLan();
  }

  async function lireLocale(device, depuisPush = false) {
    const ip = adresse(device.id);
    if (options.cloudSeulement || !utilisateurLocal || !ip || !device.aesKey?.[0]) return null;
    const avant = maintenant();
    try {
      const retour = await echangeTcp(ip, device, utilisateurLocal, { type: 'lire', depuisPush });
      const attr = retour?.attr ?? retour;
      const observeLe = retour?.date ?? avant;
      const etat = lireOnOff(attr);
      if (!etat) return null;
      precedentsLocaux.set(device.id, { etat, observeLe });
      if (observeLe >= avant && observeLe <= maintenant()) confirmationLocale = observeLe;
      signalerModeLocal();
      return { attr, etat, observeLe, sourceEtat: 'local' };
    } catch { return null; }
  }

  function lireCloud(device, attr) {
    const observeLe = dateCloud(attr?.lastUpdate ?? device.lastUpdate);
    const age = maintenant() - observeLe;
    const etat = lireOnOff(attr);
    const precedent = precedentsLocaux.get(device.id);
    const enLigne = [device.online, attr?.online].filter((v) => v != null);
    if (!etat || !enLigne.length || enLigne.some((v) => ![true, 1, '1', 'true'].includes(v)) ||
        !(age >= 0 && age < AGE_CLOUD) || (precedent && precedent.etat !== etat && precedent.observeLe >= observeLe)) return null;
    return { attr, etat, observeLe, expireLe: observeLe + AGE_CLOUD, sourceEtat: 'cloud' };
  }

  // Pourquoi une lampe n'est pas confirmée : compte (cloud), lampe hors ligne, adresse locale inconnue ou état trop ancien.
  function causeLampe(device, fiche, cloud, attr) {
    const compte = session.etatCompte();
    if (session.cloudDisponible === false || compte.cause) {
      return compte.cause === 'sessions' ? 'aidot-sessions' : compte.cause === 'mot-de-passe' ? 'aidot-mot-de-passe' : 'aidot-connexion';
    }
    const enLigne = [fiche?.online, device.online, cloud?.online, attr?.online].filter((v) => v != null);
    if (enLigne.some((v) => [false, 0, '0', 'false'].includes(v))) return 'hors-tension';
    return adresse(device.id) ? 'aidot-local' : 'aidot-adresse';
  }
  async function appareils() {
    lecture ??= (async () => {
      const actualisation = chargerInventaire();
      // Une lecture LAN réussie peut se terminer avant le rafraîchissement cloud.
      void actualisation.catch(() => {});
      // Une liste déjà connue permet de lire les lampes locales pendant le
      // renouvellement cloud. Seules les lampes sans réponse en ont besoin.
      const toutes = appareilsBruts.length ? appareilsBruts : await actualisation;
      await chercherAdresses(toutes);
      return Promise.all(toutes.map(async (device) => {
        const garde = gardePour(device.id);
        const local = await lireLocale(device, maintenant() >= garde.termineLe + 8000);
        const fiche = local ? device : (await actualisation).find((d) => d.id === device.id);
        const cloud = fiche?.attr ?? fiche?.attributes ?? fiche;
        const actif = local ?? (fiche && inventaireConfirme && session.cloudDisponible ? lireCloud(fiche, cloud) : null);
        const { attr, etat: releve, ...observation } = actif ?? { etat: 'indisponible', observeLe: maintenant() };
        const caps = capacitesAiDot(device, { ...cloud, ...attr });
        const intensite = Number(attr?.Dimming);
        const couleurEtat = couleur(Number(attr?.RGBW));
        const kelvin = Number(attr?.CCT);
        const lampe = { id: `aidot:${device.id}`, nom: libelle(device.name, device) || 'Lampe AiDot',
          piece: libelle(device.__piece, device), ...observation };
        Object.defineProperty(lampe, GARDE_ETAT, { value: garde });
        const etat = observationValide(lampe, maintenant()) ? releve : 'indisponible';
        // Cause lisible quand la lampe n'est pas confirmée (codes traduits par lumieres.js, aucune adresse ni secret).
        if (etat === 'indisponible') lampe.cause = causeLampe(device, fiche, cloud, attr);
        return Object.assign(lampe, { etat,
          luminosite: etat === 'on' && Number.isFinite(intensite) ? Math.max(1, Math.min(100, Math.round(intensite))) : null,
          capacites: caps.capacites, ...(caps.kelvin ? { kelvin: { ...caps.kelvin, actuel: Number.isFinite(kelvin) ? kelvin : null } } : {}),
          ...(caps.capacites.couleur ? couleurEtat : {}) });
      }));
    })().finally(() => { lecture = null; });
    return lecture;
  }
  async function puissances() {
    if (puissanceCache?.fin > maintenant()) return puissanceCache.valeurs;
    puissanceEnCours ??= (async () => {
      await chargerInventaire();
      if (!session.cloudDisponible) return puissanceCache?.valeurs ?? new Map();
      const maisons = new Map(appareilsBruts.map((d) => [d.__maison.id, d.__maison]));
      const valeurs = new Map();
      const watts = (v, defaut) => (typeof v === 'number' || typeof v === 'string' && v.trim()) && Number.isFinite(Number(v))
        ? Math.max(0, Math.min(200, Number(v))) : defaut;
      for (const [id] of maisons) {
        const lampes = new Set(appareilsBruts.filter((d) => d.__maison.id === id).map((d) => d.id));
        const lignes = await api(`/energy?houseId=${encodeURIComponent(id)}`).catch(() => []);
        for (const l of tableauFacultatif(lignes).slice(0, 200)) {
          if (!lampes.has(l?.deviceId)) continue;
          valeurs.set('aidot:' + l.deviceId, { marche: watts(l.workingPower, 9), veille: watts(l.standbyPower, 0.5) });
        }
      }
      puissanceCache = { valeurs, fin: maintenant() + 6 * 3600_000 };
      return valeurs;
    })().finally(() => { puissanceEnCours = null; });
    return puissanceEnCours;
  }
  async function commander(id, action, valeur) {
    if (typeof id !== 'string' || !id.startsWith('aidot:')) throw Object.assign(new Error('Lumière inconnue'), { statut: 404 });
    const actualisation = chargerInventaire();
    const connues = appareilsBruts.some((d) => `aidot:${d.id}` === id);
    if (connues) void actualisation.catch(() => {});
    const toutes = connues ? appareilsBruts : await actualisation;
    const info = toutes.find((d) => `aidot:${d.id}` === id);
    if (!info) throw Object.assign(new Error('Lumière inconnue'), { statut: 404 });
    if (!['basculer', 'allumer', 'eteindre', 'luminosite', 'blanc', 'teinte'].includes(action)) throw Object.assign(new Error('Commande inconnue'), { statut: 400 });
    await chercherAdresses(toutes);
    if (!utilisateurLocal || !adresse(info.id) || options.cloudSeulement) throw indisponible();
    const etat = ['allumer', 'eteindre'].includes(action) ? null : await lireLocale(info);
    if (!etat && !['allumer', 'eteindre'].includes(action)) throw indisponible();
    const { capacites, kelvin: bornes } = capacitesAiDot(info, { ...(info.attr ?? info.attributes ?? info), ...etat?.attr });
    const allume = etat?.etat === 'on';
    const actionAttr = action === 'basculer' ? { OnOff: allume ? 0 : 1 }
      : action === 'allumer' ? { OnOff: 1 }
      : action === 'eteindre' ? { OnOff: 0 }
      : action === 'luminosite' && Number.isFinite(Number(valeur)) && capacites.luminosite ? { Dimming: Math.max(1, Math.min(100, Math.round(Number(valeur)))) }
      : action === 'blanc' && bornes && Number.isFinite(Number(valeur)) && capacites.blanc ? { CCT: Math.max(bornes.min, Math.min(bornes.max, Math.round(Number(valeur)))) }
      : action === 'teinte' && capacites.couleur && Number.isFinite(Number(valeur?.h)) && Number.isFinite(Number(valeur?.s)) ? { RGBW: couleurEnEntier({ h: Number(valeur.h), s: Number(valeur.s) }) } : null;
    if (!actionAttr) throw Object.assign(new Error('Réglage non géré par cette lampe'), { statut: 400 });
    if (!('OnOff' in actionAttr) && !allume) actionAttr.OnOff = 1;
    await pendantCommande([gardePour(info.id)], async () => {
      try { await echangeTcp(adresse(info.id), info, utilisateurLocal, { type: 'commander', attr: actionAttr }); }
      catch { throw indisponible(); }
    }, maintenant);
  }
  async function decouvrir() {
    await chargerInventaire();
    return appareilsBruts.map((device) => ({ id: device.id, nom: libelle(device.name, device) || 'Lampe AiDot',
      produit: libelle(device.product?.name || device.productId, device), adresseRenseignee: Object.hasOwn(adresses, device.id),
      piece: device.__pieceFournisseur ?? '' }));
  }
  return { lampes: appareils, commander, decouvrir, puissances,
    // État du compte (cause du blocage, prochaine reprise) et reprise manuelle limitée à une toutes les 5 minutes.
    etatCompte: () => session.etatCompte(),
    reessayer() { session.reessayer(); inventaireExpire = 0; },
    async verifierAcces() { await api('/houses'); return { ok: true }; },
  };
}
