import { CADENCES, noterReleve, reunirSignaux } from '../../server/socle.js';
// Météo Open-Meteo : adresse FIXE (aucune valeur venant du visiteur), cache, délai court, pas de redirection.
const BASE = 'https://api.open-meteo.com/v1/meteofrance';
const TTL_OK_MS = CADENCES.meteo;
const TTL_ERREUR_MS = CADENCES.vigilance;
const MAX_OCTETS = 96 * 1024;
// Âge maximal d'un relevé resservi pendant une panne d'Open-Meteo : au-delà, on ne renvoie plus rien (la route répond 503)
// plutôt qu'une météo ancienne présentée comme actuelle (même règle que les instantanés : jamais de données périmées).
const AGE_MAX_MS = 60 * 60 * 1000;

function fuseauPrevisions(valeur) {
  if (valeur === undefined) return undefined;  // anciennes réponses et fixtures
  if (typeof valeur !== 'string') return null;
  try {
    return new Intl.DateTimeFormat('fr-FR', { timeZone: valeur }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function dateMesure(heure, decalage) {
  if (typeof heure !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(heure)
    || !Number.isInteger(decalage) || Math.abs(decalage) > 14 * 3600) return null;
  const civile = Date.parse(heure + 'Z');
  if (!Number.isFinite(civile) || new Date(civile).toISOString().slice(0, 16) !== heure) return null;
  return civile - decalage * 1000;
}

export function creerMeteo({ lireDisposition, appeler, journal = console.log, horloge = Date.now }) {
  // `releve` = date du dernier succès : elle seule dit si la valeur gardée est encore assez récente.
  let cache = { cle: '', expire: 0, valeur: null, releve: 0 };
  let enCours = null;
  let prochainJournal = -Infinity;

  // La position vient de la disposition validée (nombres bornés), jamais de la requête.
  function position() {
    const d = lireDisposition();
    if (Object.hasOwn(d, 'positionMeteo')) return d.positionMeteo;
    const w = Object.values(d.widgets).find((x) => x.type === 'meteo');
    return w ? w.config : null;
  }

  async function chercher(p) {
    // Open-Meteo choisit le fuseau des coordonnées et fournit des heures et dates civiles locales.
    const url = `${BASE}?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,surface_pressure&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,uv_index_max,sunrise,sunset&hourly=temperature_2m,weather_code,precipitation_probability&forecast_days=7&timezone=auto`;
    const rep = await appeler(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
    if (!rep.ok) throw new Error('statut ' + rep.status);
    // Lecture par fragments : on s'arrête dès que la taille maximale est dépassée (sans tout charger en mémoire).
    const annonce = Number(rep.headers?.get?.('content-length'));
    if (Number.isFinite(annonce) && annonce > MAX_OCTETS) throw new Error('réponse trop grosse');
    let texte = '';
    if (rep.body?.getReader) {
      const lecteur = rep.body.getReader(), decodeur = new TextDecoder();
      let total = 0;
      for (;;) {
        const { done, value } = await lecteur.read();
        if (done) break;
        total += value.length;
        if (total > MAX_OCTETS) { lecteur.cancel().catch(() => {}); throw new Error('réponse trop grosse'); }
        texte += decodeur.decode(value, { stream: true });
      }
    } else {
      texte = await rep.text();
      if (texte.length > MAX_OCTETS) throw new Error('réponse trop grosse');
    }
    const j = JSON.parse(texte), c = j.current;
    const nombre = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const t = nombre(c?.temperature_2m), code = nombre(c?.weather_code);
    if (t === null || code === null) throw new Error('réponse inattendue');
    const arrondi = (v) => (nombre(v) === null ? null : Math.round(v));
    // Prochaines heures (24 au plus) : on repart de l'heure courante donnée par le service. `heures` = les 6 premières (widget).
    const prochaines = [];
    const ts = j.hourly?.time, te = j.hourly?.temperature_2m, co = j.hourly?.weather_code, pl = j.hourly?.precipitation_probability;
    if (Array.isArray(ts) && Array.isArray(te) && Array.isArray(co) && typeof c.time === 'string') {
      const maintenant = c.time.slice(0, 13);
      const debut = ts.findIndex((x) => typeof x === 'string' && x.slice(0, 13) >= maintenant);
      for (let k = 0; debut >= 0 && k < 24 && debut + k < ts.length; k++) {
        const i = debut + k, h = Number(String(ts[i]).slice(11, 13)), tt = nombre(te[i]), cc = nombre(co[i]);
        if (Number.isInteger(h) && tt !== null && cc !== null) prochaines.push({ h, temperature: Math.round(tt), code: cc, pluie: arrondi(pl?.[i]) });
      }
    }
    // Sept jours : date AAAA-MM-JJ, extrêmes, ciel, probabilité de pluie.
    const jours = [];
    const dj = j.daily, dd = dj?.time;
    if (Array.isArray(dd)) for (let i = 0; i < Math.min(7, dd.length); i++) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dd[i]))) continue;
      const mx = arrondi(dj.temperature_2m_max?.[i]), mn = arrondi(dj.temperature_2m_min?.[i]), cc = nombre(dj.weather_code?.[i]);
      if (mx === null || mn === null || cc === null) continue;
      jours.push({ date: dd[i], max: mx, min: mn, code: cc, pluie: arrondi(dj.precipitation_probability_max?.[i]) });
    }
    const hhmm = (v) => (typeof v === 'string' && /T\d{2}:\d{2}/.test(v) ? v.slice(11, 16) : null);
    const details = { humidite: arrondi(c.relative_humidity_2m), vent: arrondi(c.wind_speed_10m), rafales: arrondi(c.wind_gusts_10m), pression: arrondi(c.surface_pressure),
      uv: arrondi(dj?.uv_index_max?.[0]), lever: hhmm(dj?.sunrise?.[0]), coucher: hhmm(dj?.sunset?.[0]) };
    const valeur = { ville: p.ville, fuseau: fuseauPrevisions(j.timezone),
      temperature: Math.round(t * 10) / 10, ressenti: arrondi(c.apparent_temperature), code, jour: c.is_day === 1,
      max: arrondi(dj?.temperature_2m_max?.[0]), min: arrondi(dj?.temperature_2m_min?.[0]), heures: prochaines.slice(0, 6), prochaines, jours, details };
    return { valeur, mesure: dateMesure(c.time, j.utc_offset_seconds) };
  }

  return {
    async lire() {
      const p = position();
      if (!p) return null;
      const cle = `${p.lat},${p.lon}`;
      const t = horloge();
      if (cache.cle !== cle || t >= cache.expire) {
        // #493 : le dernier relevé de la même position, s’il a moins d’une heure, est servi tout de suite ;
        // la collecte part en arrière-plan et une seule reste en vol.
        const servable = cache.cle === cle && cache.valeur !== null && t - cache.releve <= AGE_MAX_MS;
        enCours ??= chercher(p)
          .then(({ valeur, mesure }) => {
            const maintenant = horloge();
            cache = { cle, expire: maintenant + TTL_OK_MS, valeur, releve: maintenant,
              mesure: mesure !== null && mesure <= maintenant ? mesure : null };
          })
          .catch(() => {
            const maintenant = horloge();
            if (maintenant >= prochainJournal) {
              prochainJournal = maintenant + CADENCES.meteo;
              journal('[meteo] Prévisions indisponibles.');
            }
            // Une panne courte conserve la mesure initiale et signale l’échec.
            const garde = cache.cle === cle && cache.valeur !== null && maintenant - cache.releve <= AGE_MAX_MS;
            cache = garde ? { ...cache, expire: maintenant + TTL_OK_MS, echec: true }
              : { cle, expire: maintenant + TTL_OK_MS, valeur: null, releve: 0 };
          })
          .finally(() => { enCours = null; });
        if (!servable) await enCours;
      }
      if (cache.cle !== cle) return null;
      noterReleve({ mesure: cache.mesure, cycle: TTL_OK_MS, echec: cache.echec, actualisation: enCours != null }, horloge());
      return cache.valeur;
    },
  };
}

// Carte nationale officielle en temps réel ; le code public garde Paris comme configuration générique.
const CARTE_VIGILANCE = 'https://public-api.meteofrance.fr/public/DPVigilance/v1/cartevigilance/encours';
const FLUX_METEOALARM = 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-france';
const PHENOMENES = ['Vent', 'Pluie-inondation', 'Orages', 'Crues', 'Neige-verglas',
  'Canicule', 'Grand froid', 'Avalanches', 'Vagues-submersion'];
const NIVEAUX = ['vert', 'jaune', 'orange', 'rouge'];
export const PAS_VIGILANCE = CADENCES.vigilance;
const VIGILANCE_DEFAUT = Object.freeze({ departement: '75', zone: 'Paris', nuts: Object.freeze(['FR101']) });

function configurerVigilance({ departement, zone, nuts } = {}) {
  const dep = typeof departement === 'string' ? departement.trim().toUpperCase() : '';
  const nom = typeof zone === 'string' ? zone.trim() : '';
  const codes = typeof nuts === 'string' ? nuts.split(',').map((v) => v.trim().toUpperCase()).filter(Boolean) : [];
  if (!/^(?:0[1-9]|[1-8]\d|9[0-5]|2A|2B|97[1-6]|98[0-9])$/.test(dep)
    || !/^[\p{L}\p{M}\p{N} .’'-]{1,80}$/u.test(nom)
    || !codes.length || codes.length > 16 || codes.some((code) => !/^FR[A-Z0-9]{3}$/.test(code))) return VIGILANCE_DEFAUT;
  return Object.freeze({ departement: dep, zone: nom, nuts: Object.freeze([...new Set(codes)]) });
}

function periodeVigilance(carte, date) {
  const periodes = carte?.product?.periods;
  if (!Array.isArray(periodes)) return null;
  return periodes.find((p) => ['J', 'J1'].includes(p?.echeance)
    && Date.parse(p.begin_validity_time) <= date && date < Date.parse(p.end_validity_time)) ?? null;
}

export function lireCarteVigilance(carte, date, configuration = VIGILANCE_DEFAUT) {
  const config = configurerVigilance(configuration);
  const domaines = periodeVigilance(carte, date)?.timelaps?.domain_ids;
  if (!Array.isArray(domaines)) return null;
  const departement = domaines.find((d) => String(d?.domain_id ?? '').toUpperCase() === config.departement);
  if (!Array.isArray(departement?.phenomenon_items)) return null;
  const alertes = new Map();
  for (const p of departement.phenomenon_items) {
    const code = Number(p?.phenomenon_id), couleur = p?.phenomenon_max_color_id;
    if (!Number.isInteger(code) || !PHENOMENES[code - 1] ||
      !Number.isInteger(couleur) || !NIVEAUX[couleur - 1]) return null;
    if (couleur > 1) alertes.set(code, Math.max(couleur, alertes.get(code) ?? 1));
  }
  return [...alertes].sort(([a, niveauA], [b, niveauB]) => niveauB - niveauA || a - b)
    .map(([code, couleur]) => ({ code, phenomene: PHENOMENES[code - 1], niveau: NIVEAUX[couleur - 1] }));
}

// Le flux Atom public de MeteoAlarm expose les bulletins CAP officiels par zone NUTS.
const PHENOMENE_METEOALARM = [
  [/\bwind\b/, 1],
  [/\brain[- ]flood\b/, 2],
  [/\bthunderstorm/, 3],
  [/\bflooding\b/, 4],
  [/\b(snow|ice|snow[- ]ice)\b/, 5],
  [/\b(heat|high temperature)\b/, 6],
  [/\b(low temperature|low-temperature|cold)\b/, 7],
  [/\bavalanche/, 8],
  [/\b(coastal|marine|high waves|storm surge)\b/, 9],
];

function decodageXml(texte) {
  return texte.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_entier, code) => {
    if (code[0] === '#') {
      const hexadecimal = code[1]?.toLowerCase() === 'x';
      const nombre = Number.parseInt(code.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      return Number.isFinite(nombre) && nombre > 0 && nombre <= 0x10ffff ? String.fromCodePoint(nombre) : '';
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[code.toLowerCase()];
  });
}

function valeurXml(bloc, nom) {
  const expression = new RegExp(`<(?:(?:[A-Za-z0-9_-]+):)?${nom}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:[A-Za-z0-9_-]+):)?${nom}\\s*>`, 'i');
  const trouve = bloc.match(expression);
  return trouve ? decodageXml(trouve[1].replace(/<[^>]*>/g, '').trim()) : null;
}

// Âge du flux MeteoAlarm (champ <updated> du flux) : le producteur le régénère environ toutes les 30 minutes, même sans
// nouveau bulletin (relevés du flux France du 7 décembre 2026). Le seuil de 2 heures rejetait un flux valide pendant
// un simple retard du producteur. Au-delà de 2 heures, le flux est accepté mais signalé en retard ; au-delà de 12 heures,
// il est périmé : Météo-France publie la vigilance au moins deux fois par jour (6 h et 16 h), un flux figé aussi longtemps
// a donc manqué un bulletin. Une alerte dont l'échéance (<expires>) est passée n'est jamais retenue, même en retard.
export const FLUX_EN_RETARD_MS = 2 * 60 * 60_000;
export const FLUX_PERIME_MS = 12 * 60 * 60_000;

export function lireFluxMeteoAlarm(xml, date, configuration = VIGILANCE_DEFAUT) {
  return analyserFluxMeteoAlarm(xml, date, configuration).alertes ?? null;
}

// Renvoie { alertes, ageMs } ou { erreur: 'perime' | 'invalide', ageMs }.
export function analyserFluxMeteoAlarm(xml, date, configuration = VIGILANCE_DEFAUT) {
  const invalide = { erreur: 'invalide' };
  const config = configurerVigilance(configuration);
  if (typeof xml !== 'string' || xml.length > 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)
    || !/<feed\b[^>]*xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/i.test(xml)
    || !/<\/feed\s*>\s*$/i.test(xml)) return invalide;
  const misAJour = Date.parse(valeurXml(xml, 'updated') ?? '');
  if (!Number.isFinite(misAJour) || misAJour > date + 5 * 60_000) return invalide;
  const ageMs = date - misAJour;
  if (ageMs > FLUX_PERIME_MS) return { erreur: 'perime', ageMs };
  const alertes = new Map();
  const debutsEntree = [...xml.matchAll(/<entry\b/gi)].length;
  const finsEntree = [...xml.matchAll(/<\/entry\s*>/gi)].length;
  if (debutsEntree !== finsEntree) return invalide;
  const entrees = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)];
  if (entrees.length > 500 || entrees.length !== debutsEntree) return invalide;
  for (const [, entree] of entrees) {
    const codeGeo = valeurXml(entree, 'value');
    const nomGeo = valeurXml(entree, 'valueName');
    const zone = valeurXml(entree, 'areaDesc');
    const statut = valeurXml(entree, 'status'), typeMessage = valeurXml(entree, 'message_type');
    const debut = Date.parse(valeurXml(entree, 'onset') ?? valeurXml(entree, 'effective') ?? '');
    const fin = Date.parse(valeurXml(entree, 'expires') ?? '');
    const titre = valeurXml(entree, 'title') ?? '';
    const evenement = valeurXml(entree, 'event') ?? '';
    if (!codeGeo || !zone || nomGeo !== 'NUTS3' || !statut || !typeMessage
      || !Number.isFinite(debut) || !Number.isFinite(fin) || !titre || !evenement) return invalide;
    if (nomGeo !== 'NUTS3') continue;
    if (zone !== config.zone && !config.nuts.includes(codeGeo)) continue;
    // Le code et le nom doivent concorder : on ne fait pas d'inférence sur une zone ambiguë.
    if (zone !== config.zone || !config.nuts.includes(codeGeo)) return invalide;
    if (statut !== 'Actual') continue;
    // Le flux aplati ne conserve pas toujours les références CAP nécessaires pour rejouer un Cancel.
    if (typeMessage === 'Cancel' || !['Alert', 'Update'].includes(typeMessage)) return invalide;
    if (!(debut <= date && date < fin)) continue;
    const couleur = /^(Yellow|Orange|Red)\b/i.exec(titre)?.[1]?.toLowerCase();
    const code = PHENOMENE_METEOALARM.find(([motif]) => motif.test(evenement))?.[1];
    if (!code || !couleur) return invalide;
    const niveau = couleur === 'red' ? 'rouge' : couleur === 'orange' ? 'orange' : 'jaune';
    const rang = NIVEAUX.indexOf(niveau);
    const precedent = alertes.get(code);
    if (!precedent || rang > NIVEAUX.indexOf(precedent.niveau)) {
      alertes.set(code, { code, phenomene: PHENOMENES[code - 1], niveau });
    }
  }
  return { alertes: [...alertes.values()].sort((a, b) => a.code - b.code), ageMs };
}

// Échec du flux public, classé pour le journal : « injoignable » (réseau, délai, statut HTTP, redirection),
// « invalide » (type, taille ou contenu refusés) ou « perime » (flux lisible mais plus mis à jour).
const echecFlux = (cause, ageMs) => Object.assign(new Error('Flux vigilance ' + cause), { cause, ageMs });

async function lireFluxPublic({ appeler, horloge, configuration, journal }) {
  const limite = 1024 * 1024;
  const morceaux = [];
  let taille = 0, reponse;
  try {
    reponse = await appeler(FLUX_METEOALARM, {
      redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: { Accept: '*/*', 'User-Agent': 'NexusPortail/1.0' },
    });
  } catch { throw echecFlux('injoignable'); }
  if (!reponse.ok || reponse.redirected) throw echecFlux('injoignable');
  const type = reponse.headers?.get?.('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/atom+xml' || Number(reponse.headers?.get?.('content-length')) > limite) throw echecFlux('invalide');
  try {
    for await (const morceau of reponse.body) {
      taille += morceau.byteLength;
      if (taille > limite) break;
      morceaux.push(morceau);
    }
  } catch { throw echecFlux('injoignable'); }
  if (taille > limite) throw echecFlux('invalide');
  const resultat = analyserFluxMeteoAlarm(Buffer.concat(morceaux, taille).toString('utf8'), horloge(), configuration);
  if (!resultat.alertes) throw echecFlux(resultat.erreur, resultat.ageMs);
  if (resultat.ageMs > FLUX_EN_RETARD_MS) journal(`[meteo] flux de vigilance publique en retard : dernière mise à jour il y a ${heures(resultat.ageMs)}`);
  return resultat.alertes;
}

const heures = (ms) => `${Math.floor(ms / 3_600_000)} h`;
function messageEchecFlux(erreur) {
  if (erreur?.cause === 'perime') return `[meteo] vigilance publique indisponible : flux MeteoAlarm périmé (dernière mise à jour il y a ${heures(erreur.ageMs)})`;
  if (erreur?.cause === 'invalide') return '[meteo] vigilance publique indisponible : flux MeteoAlarm illisible';
  return '[meteo] vigilance publique indisponible : flux MeteoAlarm injoignable';
}

export function creerVigilance({ cle, jeton, departement, zone, nuts, appeler, horloge = Date.now, journal = console.log }) {
  const configuration = configurerVigilance({ departement, zone, nuts });
  const valide = (v) => typeof v === 'string' && /^[A-Za-z0-9._~+/=-]{1,4096}$/.test(v);
  const authentification = valide(cle) ? { apikey: cle } : valide(jeton) ? { Authorization: 'Bearer ' + jeton } : null;
  const lire = authentification
    ? async () => {
      const controle = new AbortController();
      try {
        const reponse = await appeler(CARTE_VIGILANCE, {
          redirect: 'error', signal: reunirSignaux([controle.signal, AbortSignal.timeout(4000)]),
          headers: { Accept: 'application/json', ...authentification },
        });
        const limite = 1024 * 1024;
        const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
        if (!reponse.ok || reponse.redirected || type !== 'application/json'
          || Number(reponse.headers.get('content-length')) > limite) throw new Error('Réponse refusée');
        const morceaux = [];
        let taille = 0;
        for await (const morceau of reponse.body) {
          taille += morceau.byteLength;
          if (taille > limite) throw new Error('Réponse trop volumineuse');
          morceaux.push(morceau);
        }
        const carte = JSON.parse(Buffer.concat(morceaux, taille).toString('utf8'));
        const date = horloge(), alertes = lireCarteVigilance(carte, date, configuration);
        if (!alertes) throw new Error('Vigilance invalide');
        cache = { expire: Math.min(date + PAS_VIGILANCE, Date.parse(periodeVigilance(carte, date).end_validity_time)), alertes, mesure: date };
      } catch {
        journal('[meteo] vigilance Météo-France indisponible');
        try {
          cache = { expire: horloge() + PAS_VIGILANCE, alertes: await lireFluxPublic({ appeler, horloge, configuration, journal }), mesure: horloge() };
        } catch (e) {
          cache = { expire: horloge() + TTL_ERREUR_MS, alertes: null };
          journal(messageEchecFlux(e));
        }
      } finally { controle.abort(); }
      return cache.alertes;
    }
    : async () => {
      try {
        cache = { expire: horloge() + PAS_VIGILANCE, alertes: await lireFluxPublic({ appeler, horloge, configuration, journal }), mesure: horloge() };
      } catch (e) {
        cache = { expire: horloge() + TTL_ERREUR_MS, alertes: null };
        journal(messageEchecFlux(e));
      }
      return cache.alertes;
    };
  let cache = { expire: 0, alertes: null, mesure: 0 }, enCours;
  // #493 : à l’expiration, des alertes de moins d’une heure restent servies pendant le renouvellement en arrière-plan.
  const lireVigilance = () => {
    if (horloge() < cache.expire) return Promise.resolve(cache.alertes);
    const lecture = (enCours ??= lire().finally(() => { enCours = null; }));
    return cache.alertes !== null && horloge() - cache.mesure <= AGE_MAX_MS ? Promise.resolve(cache.alertes) : lecture;
  };
  lireVigilance.lieu = configuration.zone;
  lireVigilance.departement = configuration.departement;
  return lireVigilance;
}

// Une instance par application : la route et les notifications partagent la collecte de vigilance.
export function creerSources({ lireDisposition, appeler, journal, vigilance }) {
  const previsions = creerMeteo({ lireDisposition, appeler, journal });
  const lireVigilance = vigilance && creerVigilance({ ...vigilance, appeler, journal });
  return {
    lireVigilance,
    async lire() {
      const [meteo, alertes] = await Promise.all([previsions.lire(), lireVigilance?.()]);
      if (!meteo && !alertes?.length) return null;
      return lireVigilance ? { ...(meteo ?? { ville: 'Paris', temperature: null }), vigilance: alertes,
        vigilanceLieu: lireVigilance.lieu, vigilanceDepartement: lireVigilance.departement } : meteo;
    },
  };
}
