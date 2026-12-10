// Lumières Hue et AiDot lues et commandées par leurs pilotes locaux.
import { readFile } from 'node:fs/promises';
import { lireAliasLumieres } from './maison-alias.js';
import { GARDE_ETAT, creerGardeEtat, observationValide, pendantCommande } from './aidot-etat.js';

export const DEMO_LUMIERES = [
  { nom: 'Plafonnier', piece: 'Salon', etat: 'on', luminosite: 80 },
  { nom: 'Lampadaire', piece: 'Salon', etat: 'on', luminosite: 35 },
  { nom: 'Chevet', piece: 'Chambre', etat: 'off', luminosite: null },
  { nom: 'Bureau', piece: 'Bureau', etat: 'indisponible', luminosite: null },
];

const texte = (v, max = 60) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const MEMBRES_GROUPE = Symbol('membres internes du groupe Maison');
const MAX_GROUPES = 20, MAX_MEMBRES_GROUPE = 10, MAX_CONFIGURATION = 16 * 1024;
const ID_AIDOT = /^aidot:(?:groupe:)?[a-zA-Z0-9_-]{1,80}$/;

// Causes lisibles d'une lampe ou d'une source indisponible. Aucun secret, aucune adresse : seulement ces phrases.
export const LIBELLES_CAUSES = Object.freeze({
  'aidot-sessions': 'AiDot : trop de sessions actives sur le compte',
  'aidot-mot-de-passe': 'AiDot : mot de passe refusé',
  'aidot-connexion': 'AiDot : connexion refusée',
  'aidot-adresse': 'AiDot : adresse locale inconnue et état du cloud trop ancien',
  'aidot-local': 'AiDot : la lampe ne répond pas sur le réseau local',
  'hors-tension': 'Lampe hors tension',
  'hue-pont': 'Pont Hue injoignable',
  'hue-certificat': 'Certificat HTTPS du pont Hue non approuvé : vérifiez son empreinte dans Réglages',
  'hue-cle': 'Pont Hue : clé d’application refusée',
  'hue-cle-absente': 'Pont Hue : clé d’application à importer',
  'hue-refus': 'Le pont Hue a refusé la lecture',
  'hue-reponse': 'Réponse du pont Hue invalide',
  membre: 'Une lampe du groupe est indisponible',
});
// Libellé de la cause d'une lampe indisponible (null si elle est disponible ou si la cause est inconnue).
export function causeLumiere(lampe) {
  if (etatLumiereActuel(lampe) !== 'indisponible') return null;
  const membres = lampe[MEMBRES_GROUPE];
  if (membres) {
    const causes = [...new Set(membres.map(causeLumiere).filter(Boolean))];
    return causes.length === 1 ? causes[0] : LIBELLES_CAUSES.membre;
  }
  return LIBELLES_CAUSES[lampe.cause] ?? null;
}

export function etatLumiereActuel(lampe) {
  const membres = lampe[MEMBRES_GROUPE];
  if (membres?.some((m) => etatLumiereActuel(m) === 'indisponible') ||
      !observationValide(lampe, Date.now())) return 'indisponible';
  return lampe.etat;
}

const ID_LUMIERE = /^(?:hue:[a-f0-9-]{36}|aidot:[a-zA-Z0-9_-]{1,80})$/;
const fichierGroupes = new URL('./maison-groupes.json', import.meta.url);

// Le fichier est une liste blanche de regroupements du portail, indépendante des sources externes.
// Les anciens membres « light.* » sont traduits uniquement par l’instantané d’alias local univoque.
export async function lireConfigurationGroupes(env = {}) {
  const valeur = env.MAISON_GROUPES;
  if (valeur !== undefined && valeur !== '') {
    if (typeof valeur !== 'string' || Buffer.byteLength(valeur, 'utf8') > MAX_CONFIGURATION) return [];
    try { const json = JSON.parse(valeur); return Array.isArray(json) ? json : json?.MAISON_GROUPES ?? []; } catch { return []; }
  }
  try { return JSON.parse(await readFile(fichierGroupes, 'utf8'))?.MAISON_GROUPES ?? []; } catch { return []; }
}
// Groupes livrés avec le portail (fichier), ajoutés à ceux de l'administrateur : un groupe de même « slug » saisi
// dans Réglages remplace le groupe livré. Ainsi « Lampes 1 et 2 » existe avec les sources natives.
async function lireGroupesMaison(env = {}) {
  const livres = await lireConfigurationGroupes({}), perso = await lireConfigurationGroupes(env);
  const slugsPerso = new Set(perso.map((g) => g?.slug));
  return [...livres.filter((g) => !slugsPerso.has(g?.slug) && !(env.MAISON_GROUPES_SANS_DEFAUT === '1')), ...perso];
}
const simplifier = (v) => texte(v, 80).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');

// Les groupes ne sont conservés que si leur forme et tous leurs membres sont valides et présents.
export function creerGroupesMaison(lampes, configurations, aliases = {}) {
  const resultat = [...lampes], connues = new Map();
  for (const lampe of lampes) {
    for (const id of [lampe.id]) {
      if (typeof id === 'string' && ID_LUMIERE.test(id)) connues.set(id, lampe);
    }
  }
  const slugs = new Set();
  if (!Array.isArray(configurations)) return resultat;
  for (const configuration of configurations.slice(0, MAX_GROUPES)) {
    const slug = configuration?.slug, nom = texte(configuration?.nom);
    let piece = texte(configuration?.piece);
    let ids = Array.isArray(configuration?.membres)
      ? configuration.membres.map((id) => aliases[id] ?? id) : configuration?.membres;
    // Membres désignés par leur nom (« Lampe 1 ») : chaque nom doit désigner une seule lampe physique connue.
    if (!ids && Array.isArray(configuration?.membresNoms) && configuration.membresNoms.length <= MAX_MEMBRES_GROUPE) {
      const physiques = lampes.filter((l) => !l[MEMBRES_GROUPE] && !l.id.startsWith('aidot:groupe:'));
      const trouvees = configuration.membresNoms.map((n) => physiques.filter((l) => simplifier(l.nom) === simplifier(n)));
      if (trouvees.every((t) => t.length === 1)) {
        ids = trouvees.map(([l]) => l.id);
        piece ||= trouvees[0][0].piece || 'Maison';
      }
    }
    if (typeof slug !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug) || slugs.has(slug) ||
        !nom || !piece || !Array.isArray(ids) || ids.length < 2 || ids.length > MAX_MEMBRES_GROUPE ||
        ids.some((id) => typeof id !== 'string' || !ID_LUMIERE.test(id)) || new Set(ids).size !== ids.length ||
        ids.some((id) => !connues.has(id))) continue;
    const membres = ids.map((id) => connues.get(id));
    if (new Set(membres.map((m) => m.id)).size !== membres.length) continue;
    const capacites = Object.fromEntries(['luminosite', 'blanc', 'couleur'].map((nomCapacite) =>
      [nomCapacite, membres.every((m) => m.etat !== 'indisponible' && m.capacites?.[nomCapacite] === true)]));
    const couleursCommunes = (membres[0].supportedColorModes || []).filter((mode) => membres.every((m) => m.supportedColorModes?.includes(mode)));
    const membresBlancs = membres.map((m) => m.kelvin).filter(Boolean);
    const borneMin = membresBlancs.length === membres.length ? Math.max(...membresBlancs.map((k) => Number(k.min) || 2000)) : null;
    const borneMax = membresBlancs.length === membres.length ? Math.min(...membresBlancs.map((k) => Number(k.max) || 6500)) : null;
    if (borneMin !== null && borneMax !== null && borneMin > borneMax) capacites.blanc = false;
    const actives = membres.filter((m) => m.etat === 'on' && Number.isFinite(m.luminosite));
    const couleur = membres.find((m) => m.etat === 'on' && m.teinte)?.teinte ?? null;
    const kelvinActuel = membres.find((m) => m.etat === 'on' && Number.isFinite(m.kelvin?.actuel))?.kelvin?.actuel ?? null;
    const dates = membres.map((m) => m.observeLe);
    const groupe = {
      ...(dates.every(Number.isFinite) ? { observeLe: Math.min(...dates) } : {}),
      expireLe: Math.min(...membres.map((m) => m.expireLe ?? Infinity)),
      id: `groupe:${slug}`, nom, piece,
      etat: membres.some((m) => etatLumiereActuel(m) === 'indisponible') ? 'indisponible' : membres.some((m) => m.etat === 'on') ? 'on' : 'off',
      luminosite: actives.length ? Math.round(actives.reduce((s, m) => s + m.luminosite, 0) / actives.length) : null,
      capacites, supportedColorModes: couleursCommunes,
      rgb: membres.find((m) => m.etat === 'on' && Array.isArray(m.rgb))?.rgb ?? null,
      hs: couleur,
      color_temp_kelvin: kelvinActuel,
      ...(capacites.blanc ? { kelvin: { min: borneMin, max: borneMax, actuel: kelvinActuel } } : {}),
      ...(couleur ? { teinte: couleur } : {}),
    };
    Object.defineProperty(groupe, MEMBRES_GROUPE, { value: membres });
    resultat.push(groupe); slugs.add(slug);
  }
  return resultat;
}

// Les mesures portent sur les points lumineux physiques, sans compter deux fois les groupes.
export function lampesPourEnergie(lampes) {
  return lampes.filter((l) => !l[MEMBRES_GROUPE] && !l.id.startsWith('aidot:groupe:'))
    .map((l) => ({
      id: l.id, nom: l.nom, etat: etatLumiereActuel(l), luminosite: l.luminosite,
      ...(l[GARDE_ETAT] || l.expireLe ? { etatConfirme: () => etatLumiereActuel(l), observeLe: l.observeLe } : {}),
      aidot: l.id.startsWith('aidot:') ? l.id : undefined,
    }));
}

// Commande d'une lampe avec des actions indépendantes de la marque.
// Actions : basculer · allumer · eteindre · luminosite (1–100) · blanc (kelvin dans la plage de la lampe) · teinte ({ h: 0–360, s: 0–100 }).
// Seules les lampes connues et capables de l'action peuvent être commandées.
export async function commanderLumiere(env, id, action, valeur, lampes, appeler = fetch, hue = null, aidot = null) {
  const lampe = lampes.find((l) => l.id === id);
  const gardes = [...new Set((lampe?.[MEMBRES_GROUPE] ?? (lampe ? [lampe] : []))
    .map((l) => l[GARDE_ETAT]).filter(Boolean))];
  return pendantCommande(gardes, () => transmettreCommande(env, id, action, valeur, lampes, appeler, hue, aidot));
}

async function transmettreCommande(env, id, action, valeur, lumieresConnues, appeler, hue, aidot) {
  if (action === 'couleur') action = 'teinte';
  const lampe = lumieresConnues.find((x) => x.id === id);
  if (typeof id !== 'string' || !lampe) throw Object.assign(new Error('Lumière inconnue'), { statut: 404 });
  const membres = lampe[MEMBRES_GROUPE];
  if (membres) {
    if (lampe.etat === 'indisponible') throw Object.assign(new Error('Groupe Maison indisponible'), { statut: 503 });
    if (action === 'luminosite' && !lampe.capacites.luminosite || action === 'blanc' && !lampe.capacites.blanc || action === 'teinte' && !lampe.capacites.couleur)
      throw Object.assign(new Error('Réglage non géré par ce groupe'), { statut: 400 });
    const actionMembre = action === 'basculer' ? (lampe.etat === 'on' ? 'eteindre' : 'allumer') : action;
    const valeurBornee = action === 'blanc' && lampe.kelvin
      ? Math.max(lampe.kelvin.min, Math.min(lampe.kelvin.max, Math.round(Number(valeur)))) : valeur;
    const resultat = await Promise.allSettled(membres.map((m) => transmettreCommande(env, m.id, actionMembre, valeurBornee, lumieresConnues, appeler, hue, aidot)));
    const echec = resultat.find((r) => r.status === 'rejected');
    if (echec) {
      // Une API de lampes n'offre pas de transaction : on restaure au mieux les valeurs déjà connues.
      await Promise.allSettled(membres.map((m) => {
        if (actionMembre === 'allumer' || actionMembre === 'eteindre') return transmettreCommande(env, m.id, m.etat === 'on' ? 'allumer' : 'eteindre', undefined, lumieresConnues, appeler, hue, aidot);
        if (actionMembre === 'luminosite') return m.etat === 'on' && m.luminosite != null
          ? transmettreCommande(env, m.id, 'luminosite', m.luminosite, lumieresConnues, appeler, hue, aidot)
          : transmettreCommande(env, m.id, 'eteindre', undefined, lumieresConnues, appeler, hue, aidot);
        if (actionMembre === 'blanc' && m.kelvin?.actuel != null) return transmettreCommande(env, m.id, 'blanc', m.kelvin.actuel, lumieresConnues, appeler, hue, aidot);
        if (actionMembre === 'teinte' && m.teinte) return transmettreCommande(env, m.id, 'teinte', m.teinte, lumieresConnues, appeler, hue, aidot);
        return Promise.resolve();
      }));
      throw echec.reason;
    }
    return;
  }
  if (action === 'luminosite' && !lampe.capacites?.luminosite) throw Object.assign(new Error('Réglage non géré par cette lampe'), { statut: 400 });
  if (action === 'blanc' && !lampe.capacites?.blanc) throw Object.assign(new Error('Réglage non géré par cette lampe'), { statut: 400 });
  if (action === 'teinte' && !lampe.capacites?.couleur) throw Object.assign(new Error('Réglage non géré par cette lampe'), { statut: 400 });
  if (id.startsWith('hue:')) {
    if (!hue) throw Object.assign(new Error('Pont Hue non appairé'), { statut: 501 });
    return hue.commander(id, action, valeur);
  }
  if (ID_AIDOT.test(id)) {
    // Un basculement répété après une réponse perdue pourrait inverser l’action appliquée.
    if (action === 'basculer' && !['on', 'off'].includes(lampe.etat)) throw Object.assign(new Error('État de la lumière inconnu'), { statut: 503 });
    const ordre = action === 'basculer' ? (lampe.etat === 'on' ? 'eteindre' : 'allumer') : action;
    if (aidot && lampe.id === id) return aidot.commander(id, ordre, valeur);
    throw Object.assign(new Error('Lumière AiDot indisponible'), { statut: 503 });
  }
  throw Object.assign(new Error('Pilote natif indisponible'), { statut: 503 });
}

export const identiteLampeObservee = (lampe) => lampe.id;

export function creerLumieres(env, hue = null, aidot = null, { dossierDonnees, coffre } = {}) {
  if (!hue && !aidot) return null;
  const gardes = new Map();
  function surveiller(lampe, identite, observeLe, gardeNative) {
    const garde = gardeNative ?? gardes.get(identite) ?? creerGardeEtat();
    gardes.set(identite, garde);
    Object.defineProperty(lampe, GARDE_ETAT, { value: garde });
    Object.defineProperty(lampe, 'observeLe', { value: lampe.observeLe ?? observeLe, enumerable: false, writable: true });
    lampe.etat = etatLumiereActuel(lampe);
    if (lampe.etat === 'indisponible') lampe.luminosite = null;
  }
  return async () => {
    const debut = Date.now();
    const [h, a] = await Promise.allSettled([hue ? hue.lampes() : [], aidot ? aidot.lampes() : []]);
    const problemes = [];
    if (h.status === 'rejected') problemes.push(h.reason?.causeHue ?? 'hue-pont');
    if (a.status === 'rejected') {
      const compte = aidot.etatCompte?.();
      problemes.push(compte?.cause === 'sessions' ? 'aidot-sessions' : compte?.cause === 'mot-de-passe' ? 'aidot-mot-de-passe' : 'aidot-connexion');
    }
    if (!hue && env.HUE_URL && !env.HUE_APP_KEY) problemes.push('hue-cle-absente');
    const natives = (a.value ?? []).flatMap((objet) => {
      if (!ID_AIDOT.test(objet?.id ?? '')) return [];
      const { membres, ...lampe } = objet;
      surveiller(lampe, lampe.id, debut, objet[GARDE_ETAT]);
      return [lampe];
    });
    const lampes = [...(h.value ?? []), ...natives];
    for (const lampe of lampes) if (!lampe[GARDE_ETAT]) surveiller(lampe, lampe.id, debut);
    if (!lampes.length && [hue ? h : null, aidot ? a : null].filter(Boolean).every((x) => x.status === 'rejected') && !problemes.length)
      throw Object.assign(new Error('Lumières indisponibles'), { statut: 503 });
    const aliases = await lireAliasLumieres(dossierDonnees, coffre);
    const resultat = creerGroupesMaison(lampes, await lireGroupesMaison(env), aliases);
    const connues = new Set(lampes.map((l) => l.id));
    for (const [id, garde] of gardes) if (!garde.enCours && !connues.has(id)) gardes.delete(id);
    resultat.sort((x, y) => (x.etat === 'on' ? 0 : 1) - (y.etat === 'on' ? 0 : 1) || x.nom.localeCompare(y.nom, 'fr'));
    Object.defineProperty(resultat, 'problemes', { value: [...new Set(problemes)] });
    return resultat;
  };
}
