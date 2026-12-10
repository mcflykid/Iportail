// Lumières Philips Hue en direct (API locale du pont Hue v2), sans passer par Home Assistant.
// Appairage : on appuie sur le bouton du pont, puis le portail demande une clé d'application rangée dans le coffre (HUE_APP_KEY).
// Adresse fixe du pont (HUE_URL), validation TLS par une autorité ou par empreinte approuvée côté serveur.
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { reunirSignaux, signalCollecte } from '../../sources/annulation.js';
import { creerGarde } from '../../sources/commun.js';
import { lireOctetsNatifs } from './natif-http.js';
import { appelerReseauLocal } from './infrastructure.js';
import { CERTIFICAT_TLS_DIFFERENT } from './destinations.js';

const TEXTE = (v, max = 60) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const DELAI_ATTENTE_MS = 4000;
const DELAI_LECTURE_MS = 4000;
const lecturesParPont = new Map();

function transportHue(env, appeler, { appelerLocal = appelerReseauLocal, journal = console.warn } = {}) {
  if (appeler) return appeler;
  const fichier = env.HUE_CA_FICHIER;
  const nomTls = env.HUE_NOM_TLS;
  const empreinte = env.HUE_CERT_SHA256?.trim();
  if (!fichier && !nomTls && !empreinte) return appelerLocal;
  const empreinteTls = empreinte?.replaceAll(':', '').toLowerCase();
  let incident;
  function signaler(message) {
    if (incident === message) return;
    incident = message;
    if (message) journal('[hue] ' + message);
  }
  return async (url, options) => {
    if (nomTls && !/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(nomTls)) throw new Error('Nom TLS Hue invalide');
    if (empreinte) {
      if (!/^(?:[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2})$/i.test(empreinte)) {
        signaler('Empreinte Hue invalide. Vérifiez HUE_CERT_SHA256 dans la configuration du serveur.');
        throw new Error('Empreinte Hue invalide');
      }
      try {
        const reponse = await appelerLocal(url, options, { empreinteTls, nomTls });
        signaler(null);
        return reponse;
      } catch (erreur) {
        if (erreur?.code === CERTIFICAT_TLS_DIFFERENT) {
          signaler('Le certificat du pont Hue a changé. Vérifiez le pont avant de remplacer HUE_CERT_SHA256.');
        }
        throw erreur;
      }
    }
    if (!fichier) return appelerLocal(url, options, { nomTls });
    if (!isAbsolute(fichier)) throw new Error('Certificat Hue indisponible');
    const fd = await open(fichier, 'r');
    try {
      const infos = await fd.stat();
      if (!infos.isFile() || infos.size > 64 * 1024) throw new Error('Certificat Hue indisponible');
      const ca = await fd.readFile();
      return await appelerLocal(url, options, { ca, nomTls });
    } finally { await fd.close(); }
  };
}

function reponseInvalide() {
  return Object.assign(new Error('Réponse du pont Hue invalide'), { statut: 503, causeHue: 'hue-reponse' });
}

async function json(url, chemin, options, appeler) {
  const cible = new URL(chemin, url);
  const lecture = !options.method;
  let reponse;
  try {
    options.signal?.throwIfAborted();
    reponse = await lireOctetsNatifs(cible, options, { appeler, types: ['application/json'] });
  } catch (e) {
    const { statutHttp, reessaiMs } = e ?? {};
    if (lecture && statutHttp >= 200 && statutHttp < 300) throw reponseInvalide();
    const codeTls = e?.code ?? e?.cause?.code;
    const certificat = codeTls === CERTIFICAT_TLS_DIFFERENT ||
      ['DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERTIFICATE_VERIFY_FAILED'].includes(codeTls);
    throw Object.assign(new Error('Pont Hue indisponible'), { statut: 503, statutHttp, reessaiMs,
      causeHue: [401, 403].includes(statutHttp) ? 'hue-cle' : certificat ? 'hue-certificat' : 'hue-pont' });
  }
  try {
    return JSON.parse(reponse.octets.toString('utf8'));
  } catch {
    if (lecture) throw reponseInvalide();
    throw Object.assign(new Error('Pont Hue indisponible'), { statut: 503, causeHue: 'hue-pont' });
  }
}

async function lireClip(url, chemin, options, appeler) {
  const reponse = await json(url, chemin, options, appeler).catch(async (e) => {
    const pause = Math.max(250, e.reessaiMs || 0);
    // Une seule reprise, dans le délai de la lecture initiale.
    if (![429, 503].includes(e.statutHttp) || pause > 1000) throw e;
    await attendre(pause, undefined, { signal: options.signal }).catch(() => { throw e; });
    return json(url, chemin, options, appeler);
  });
  if (Array.isArray(reponse?.errors) && reponse.errors.length) {
    throw Object.assign(new Error('Lecture refusée par le pont Hue'), { statut: 503, causeHue: 'hue-refus' });
  }
  if (!Array.isArray(reponse?.data) || (reponse.errors !== undefined && !Array.isArray(reponse.errors))) throw reponseInvalide();
  return reponse.data;
}

// Appairage : renvoie 'ok' (clé obtenue), 'attente' (bouton du pont pas encore appuyé) ; lève une erreur si le pont ne répond pas.
export async function appairerHue(env, coffre, appeler, transport) {
  if (!env.HUE_URL) throw Object.assign(new Error('Adresse du pont absente'), { statut: 400 });
  const r = await json(env.HUE_URL, '/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ devicetype: 'portail#nexus' }) }, transportHue(env, appeler, transport));
  const cle = r?.[0]?.success?.username;
  if (typeof cle === 'string' && /^[A-Za-z0-9_-]{20,80}$/.test(cle)) { coffre.ecrire('HUE_APP_KEY', cle); return 'ok'; }
  if (r?.[0]?.error?.type === 101) return 'attente';
  throw new Error('Appairage refusé');
}

// Teinte / saturation (comme le sélecteur de couleur de Home Assistant) → coordonnées xy du pont Hue (gamut large, formule officielle).
function hsVersXy(h, s) {
  const c = (s / 100), x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = 1 - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const lin = (v) => { const u = v + m; return u > 0.04045 ? ((u + 0.055) / 1.055) ** 2.4 : u / 12.92; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = R * 0.664511 + G * 0.154324 + B * 0.162028, Y = R * 0.283881 + G * 0.668433 + B * 0.047685, Z = R * 0.000088 + G * 0.07231 + B * 0.986039;
  const t = X + Y + Z || 1;
  return [Math.round((X / t) * 10000) / 10000, Math.round((Y / t) * 10000) / 10000];
}

function lireCouleur(xy) {
  const { x, y } = xy ?? {};
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y <= 0 || x + y > 1) return null;
  const X = x / y, Z = (1 - x - y) / y;
  let rgb = [1.65649 * X - .35485 - .25504 * Z, -.70720 * X + 1.65540 + .03615 * Z,
    .05171 * X - .12136 + 1.01153 * Z].map((v) => Math.max(0, v));
  const normal = Math.max(1, ...rgb);
  rgb = rgb.map((v) => v / normal).map((v) => v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
  const [r, g, b] = rgb, max = Math.max(...rgb), min = Math.min(...rgb), amplitude = max - min;
  const h = amplitude === 0 ? 0 : max === r ? (g - b) / amplitude : max === g ? 2 + (b - r) / amplitude : 4 + (r - g) / amplitude;
  return { rgb: rgb.map((c) => Math.round(255 * c)), teinte: {
    h: Math.round((60 * h + 360) % 360), s: max ? Math.round(100 * amplitude / max) : 0,
  } };
}
const bornesMirek = (l) => {
  const schema = l.color_temperature?.mirek_schema;
  return [Number.isFinite(schema?.mirek_minimum) && schema.mirek_minimum > 0 ? schema.mirek_minimum : 153,
    Number.isFinite(schema?.mirek_maximum) && schema.mirek_maximum > 0 ? schema.mirek_maximum : 500];
};

export function creerHue(env, appeler, transport) {
  const { HUE_URL, HUE_APP_KEY } = env;
  if (!HUE_URL || !HUE_APP_KEY) return null;
  appeler = transportHue(env, appeler, transport);
  const entetes = { 'hue-application-key': HUE_APP_KEY };
  async function lire(chemin) {
    const origine = new URL(HUE_URL).origin;
    let pont = lecturesParPont.get(origine);
    if (!pont) {
      pont = { garde: creerGarde(3), lectures: 0 };
      lecturesParPont.set(origine, pont);
    }
    pont.lectures++;
    const controle = new AbortController();
    const collecte = reunirSignaux([controle.signal, signalCollecte()]);
    let sortir;
    try {
      collecte.throwIfAborted();
      sortir = pont.garde.essayerEntrer() ??
        await pont.garde.entrer(reunirSignaux([collecte, AbortSignal.timeout(DELAI_ATTENTE_MS)]));
      const signal = reunirSignaux([collecte, AbortSignal.timeout(DELAI_LECTURE_MS)]);
      return await lireClip(HUE_URL, '/clip/v2/resource/' + chemin, { headers: entetes, signal }, appeler);
    } finally {
      controle.abort();
      sortir?.();
      if (--pont.lectures === 0) lecturesParPont.delete(origine);
    }
  }
  return {
    async verifierAcces() { await lire('light'); return { ok: true }; },
    async scenes() {
      const ressources = await lire('scene');
      return ressources.filter(scene => scene?.type === 'scene' && typeof scene.id === 'string' &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(scene.id) && TEXTE(scene.metadata?.name))
        .slice(0, 50).map(scene => ({ id: 'hue:' + scene.id, nom: TEXTE(scene.metadata.name) }));
    },
    async rappelerScene(id) {
      // Seule une scène effectivement annoncée par le pont peut recevoir la commande.
      if (!(await this.scenes()).some(scene => scene.id === id)) {
        throw Object.assign(new Error('Scène inconnue'), { statut: 404 });
      }
      const reponse = await json(HUE_URL, '/clip/v2/resource/scene/' + id.slice(4), {
        method: 'PUT', headers: { ...entetes, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recall: { action: 'active' } }),
      }, appeler);
      if (!Array.isArray(reponse?.data) || !reponse.data.some(r => r?.rid === id.slice(4)) || reponse.errors?.length) {
        throw Object.assign(new Error('Le pont a refusé la scène'), { statut: 503 });
      }
    },
    async lampes() {
      const [lumieres, pieces, zones, liaisons] = await Promise.all([
        lire('light'), lire('room'), lire('zone').catch((erreur) => {
          if (erreur.statutHttp === 404) return [];
          throw erreur;
        }), lire('zigbee_connectivity'),
      ]);
      const piece = new Map();
      for (const p of [...zones, ...pieces]) for (const e of p.children ?? []) if (e?.rtype === 'device') piece.set(e.rid, TEXTE(p.metadata?.name));
      const joignable = new Map(liaisons.map((z) => [z.owner?.rid, z.status === 'connected']));
      return lumieres.filter((l) => typeof l?.id === 'string' && /^[a-f0-9-]{36}$/.test(l.id)).slice(0, 40).map((l) => {
        const lum = Number(l.dimming?.brightness);
        const etat = joignable.get(l.owner?.rid) === false ? 'indisponible' : l.on?.on ? 'on' : 'off';
        const mirek = l.color_temperature?.mirek;
        const [mirekMin, mirekMax] = bornesMirek(l);
        const kelvin = Number.isFinite(mirek) && mirek >= mirekMin && mirek <= mirekMax ? Math.round(1_000_000 / mirek) : null;
        return { id: 'hue:' + l.id, nom: TEXTE(l.metadata?.name) || 'Lampe Hue', piece: piece.get(l.owner?.rid) || '', etat,
          // Une lampe que le pont ne joint plus (coupée au mur, hors de portée) : cause lisible.
          ...(etat === 'indisponible' ? { cause: 'hors-tension' } : {}),
          luminosite: etat === 'on' && Number.isFinite(lum) ? Math.max(1, Math.min(100, Math.round(lum))) : null,
          capacites: { luminosite: Boolean(l.dimming), blanc: Boolean(l.color_temperature), couleur: Boolean(l.color) },
          ...(lireCouleur(l.color?.xy) ?? {}),
          ...(l.color_temperature?.mirek_schema ? { kelvin: { min: Math.round(1_000_000 / mirekMax), max: Math.round(1_000_000 / mirekMin), actuel: kelvin } } : {}) };
      });
    },
    // action : 'basculer', 'allumer', 'eteindre', 'luminosite' (1–100), 'blanc' (kelvin 2000–6500), 'teinte' ({ h, s })
    async commander(id, action, valeur) {
      const identifiant = String(id).replace(/^hue:/, '');
      if (!/^[0-9a-f-]{36}$/.test(identifiant)) throw Object.assign(new Error('Lumière inconnue'), { statut: 404 });
      const actuel = (await lire('light')).find((l) => l.id === identifiant);
      if (!actuel) throw Object.assign(new Error('Lumière inconnue'), { statut: 404 });
      const [mirekMin, mirekMax] = bornesMirek(actuel);
      const borner = (v, min, max) => Math.max(min, Math.min(max, v));
      const corps = action === 'basculer' ? { on: { on: !actuel.on?.on } }
        : action === 'luminosite' && actuel.dimming && Number.isFinite(valeur) ? { on: { on: true }, dimming: { brightness: Math.max(1, Math.min(100, Number(valeur))) } }
        : action === 'allumer' ? { on: { on: true } } : action === 'eteindre' ? { on: { on: false } }
        : action === 'blanc' && actuel.color_temperature && Number.isFinite(valeur) ? { on: { on: true }, color_temperature: { mirek: borner(Math.round(1_000_000 / borner(valeur, 1000, 10000)), mirekMin, mirekMax) } }
        : action === 'teinte' && actuel.color && Number.isFinite(valeur?.h) && Number.isFinite(valeur?.s) ? { on: { on: true }, color: { xy: hsVersXy(borner(valeur.h, 0, 360), borner(valeur.s, 0, 100)) } } : null;
      if (!corps) throw Object.assign(new Error('Commande inconnue'), { statut: 400 });
      const r = await json(HUE_URL, '/clip/v2/resource/light/' + identifiant, {
        method: 'PUT', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
      }, appeler);
      if (r?.errors?.length) throw Object.assign(new Error('Le pont a refusé'), { statut: 502 });
    },
  };
}
