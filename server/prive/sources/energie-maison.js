// Relevés privés à la minute, cumulés par jour civil en Europe/Paris.
import { cheminsDonnees } from '../../chemins-donnees.js';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { lireAliasLumieres } from './maison-alias.js';

const MINUTE = 60_000;
const JOUR = MINUTE * 1440;
const RETENTION = 40;
const SECOURS = { marche: 9, veille: 0.5 };
const calendrier = new Intl.DateTimeFormat('fr-CA', { dateStyle: 'short', timeZone: 'Europe/Paris' });
const jourDe = (t) => calendrier.format(t);
export const identifiantMaison = (id) => createHash('sha256').update('maison:' + id).digest('hex').slice(0, 24);

function repartir(debut, fin, ajouter) {
  let t = debut;
  while (t < fin) {
    const jour = jourDe(t);
    let borne = fin;
    if (jourDe(fin - 1) !== jour) {
      let gauche = Math.floor(t / MINUTE), droite = Math.ceil(fin / MINUTE);
      while (droite - gauche > 1) {
        const milieu = Math.floor((gauche + droite) / 2);
        if (jourDe(milieu * MINUTE) === jour) gauche = milieu;
        else droite = milieu;
      }
      borne = droite * MINUTE;
    }
    ajouter(jour, (borne - t) / (fin - debut));
    t = borne;
  }
}

function ajouter(entree, avant, fin, capteur) {
  if (!avant || fin <= avant.t) return;
  const duree = fin - avant.t;
  const heures = duree / (60 * MINUTE);
  const connaitEtat = avant.etat === 'on' || avant.etat === 'off';
  const estimation = avant.puissance && connaitEtat
    ? heures * (avant.etat === 'on' ? avant.puissance.marche * (avant.luminosite ?? 100) / 100 : avant.puissance.veille) : null;
  const precedent = avant.capteur;
  let reel = null;
  if (precedent?.cle && precedent.cle === capteur?.cle && precedent.type === capteur.type) {
    if (precedent.type === 'w') reel = precedent.valeur * heures;
    else if (capteur.valeur >= precedent.valeur) reel = capteur.valeur - precedent.valeur;
    // Un compteur remis à zéro ne permet pas de connaître le delta de cet intervalle.
  }
  if (!connaitEtat && reel === null) return;
  repartir(avant.t, fin, (date, part) => {
    const d = entree.jours[date] ??= { minutes: null, wh: null, estimee: false };
    if (connaitEtat) d.minutes = (d.minutes ?? 0) + (avant.etat === 'on' ? duree / MINUTE * part : 0);
    if ((reel ?? estimation) !== null) d.wh = (d.wh ?? 0) + (reel ?? estimation) * part;
    if (reel === null && estimation !== null) d.estimee = true;
  });
}

function borneIntensite(n) {
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
}

export function creerEnergieMaison({ dossier, env, coffre, lireLampes, lirePuissances = async () => new Map(), lireConsoMaison = async () => null, horloge = Date.now, configuree = () => true }) {
  const { maison: repertoire, maisonAllumage: fichier } = cheminsDonnees(dossier);
  let donnees, enCours, minuterie, consoLinky = null;
  const cleMesure = (m) => m ? { ...m, cle: identifiantMaison(m.cle) } : null;
  function amorcerMesures(entree, historique, capteur, date) {
    historique?.forEach((point, i) => {
      const mesure = point.capteur && { ...point.capteur, cle: capteur.cle };
      const prochain = historique[i + 1];
      const suite = prochain ? prochain.capteur && { ...prochain.capteur, cle: capteur.cle } : capteur;
      ajouter(entree, { t: point.t, capteur: mesure }, prochain?.t ?? date, suite);
    });
  }
  async function releverInterne() {
    if (!donnees) {
      try {
        const lues = JSON.parse(await readFile(fichier, 'utf8'));
        if (lues.version === 1 && lues.lampes && typeof lues.lampes === 'object') donnees = lues;
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
      donnees ??= { version: 1, amorce: false, lampes: {}, maison: { jours: {} } };
      // Les identifiants historiques HA sont convertis une fois depuis l’instantané local vérifié.
      const aliases = await lireAliasLumieres(dossier, coffre);
      for (const [ancien, natif] of Object.entries(aliases)) {
        const cleAncienne = identifiantMaison(ancien), cleNative = identifiantMaison(natif);
        const ancienne = donnees.lampes[cleAncienne];
        if (!ancienne || cleAncienne === cleNative) continue;
        const native = donnees.lampes[cleNative];
        if (!native) donnees.lampes[cleNative] = ancienne;
        else {
          for (const [date, mesure] of Object.entries(ancienne.jours ?? {})) {
            const courante = native.jours?.[date];
            if (!courante) (native.jours ??= {})[date] = mesure;
            else {
              for (const cle of ['minutes', 'wh']) {
                if (Number.isFinite(mesure[cle])) courante[cle] = Math.max(Number.isFinite(courante[cle]) ? courante[cle] : 0, mesure[cle]);
              }
              courante.estimee = Boolean(courante.estimee || mesure.estimee);
            }
          }
          if (ancienne.dernier && (!native.dernier || ancienne.dernier.t > native.dernier.t)) native.dernier = ancienne.dernier;
          native.derniereVue = Math.max(native.derniereVue ?? 0, ancienne.derniereVue ?? 0);
          native.nom ??= ancienne.nom;
        }
        delete donnees.lampes[cleAncienne];
      }
    }
    if (!configuree()) return;
    const lampes = await lireLampes().catch(() => []);
    const date = horloge();
    const midi = Date.parse(jourDe(date) + 'T12:00:00Z');
    const premierJour = jourDe(midi - (RETENTION - 1) * JOUR);
    const debut = midi - RETENTION * JOUR;
    const puissances = lampes.some((l) => l.aidot) ? await lirePuissances().catch(() => new Map()) : new Map();
    const suivant = structuredClone(donnees);
    const dejaVues = new Set();
    for (const lampe of lampes.slice(0, 80)) {
      const id = identifiantMaison(lampe.id);
      const cle = identifiantMaison(lampe.id);
      if (dejaVues.has(cle)) continue;
      dejaVues.add(cle);
      if (!suivant.lampes[cle] && Object.keys(suivant.lampes).length >= 160) continue;
      const entree = suivant.lampes[cle] ??= { jours: {} };
      Object.assign(entree, { id, nom: lampe.nom, derniereVue: date, prise: Boolean(lampe.capteur) });
      const puissance = lampe.capteur ? null : puissances.get(lampe.aidot) ?? SECOURS;
      const capteur = cleMesure(lampe.capteur);
      const etat = lampe.etatConfirme ? lampe.etatConfirme() : lampe.etat;
      const suitAiDot = Boolean(lampe.aidot && lampe.etatConfirme);
      const confirme = etat === 'on' || etat === 'off';
      if (!suivant.amorce && !entree.dernier) {
        if (capteur) amorcerMesures(entree, lampe.mesures, capteur, date);
      }
      const avant = entree.dernier;
      const observation = suitAiDot && confirme && Number.isFinite(lampe.observeLe) ? lampe.observeLe : date;
      const continu = !suitAiDot || (confirme && avant?.confirmeAiDot);
      if (observation - avant?.t <= 2 * MINUTE) {
        ajouter(entree, continu ? avant : { t: avant.t, capteur: avant.capteur }, observation, capteur);
      }
      if (!avant || observation > avant.t) {
        entree.dernier = { t: observation, ...(confirme ? { etat } : {}),
          luminosite: confirme ? borneIntensite(lampe.luminosite) : null, puissance, capteur,
          ...(suitAiDot ? { confirmeAiDot: confirme } : {}) };
      }
    }
    for (const [cle, entree] of Object.entries(suivant.lampes)) {
      if (!dejaVues.has(cle) && entree.dernier?.confirmeAiDot) entree.dernier = null;
    }
    // L’amorçage est local : une ancienne configuration HA n’empêche pas les lecteurs natifs de démarrer leur historique.
    suivant.amorce ||= lampes.length > 0;
    // Le Linky fournit la consommation totale, le coût et la répartition heures creuses / pleines.
    consoLinky = await lireConsoMaison().catch(() => null);
    const joursRecents = Array.isArray(consoLinky) ? consoLinky : consoLinky?.jours;
    const sourceDisponible = lampes.length > 0 || (Array.isArray(joursRecents) && joursRecents.length > 0);
    if (!sourceDisponible) return;
    for (const [cle, l] of Object.entries(suivant.lampes)) if (l.derniereVue < debut) delete suivant.lampes[cle];
    for (const date of Object.keys(suivant.maison.jours)) {
      if (date < jourDe(horloge() - 1100 * JOUR)) delete suivant.maison.jours[date];
    }
    for (const l of Object.values(suivant.lampes)) {
      for (const date of Object.keys(l.jours)) if (date < premierJour) delete l.jours[date];
    }
    await mkdir(repertoire, { recursive: true, mode: 0o700 });
    await writeFile(fichier + '.tmp', JSON.stringify(suivant), { mode: 0o600 });
    await rename(fichier + '.tmp', fichier);
    donnees = suivant;
  }
  function relever() {
    enCours ??= releverInterne().finally(() => { enCours = null; });
    return enCours;
  }
  function lire() {
    const aujourdhui = jourDe(horloge());
    const jours = (entree) => Object.entries(entree?.jours ?? {}).sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date, ...d }));
    const linky = Array.isArray(consoLinky) ? { jours: consoLinky } : consoLinky;
    const joursLinky = (Array.isArray(linky?.jours) ? linky.jours : [])
      .filter((j) => typeof j?.date === 'string' && Number.isFinite(j.wh) && j.date >= jourDe(horloge() - 1100 * JOUR))
      .map(({ date, wh }) => ({ date, minutes: null, wh, estimee: false }));
    const maisonLinky = joursLinky.length ? { watts: null, jours: joursLinky,
      repartition: linky.repartition ?? {}, cout: linky.cout ?? null, contrat: linky.contrat ?? null,
      puissanceMax: linky.puissanceMax ?? null } : null;
    const joursMaisonLocal = jours(donnees?.maison).filter((j) => j.date >= jourDe(horloge() - 1100 * JOUR));
    const maisonHistorique = joursMaisonLocal.length ? { watts: null, source: 'historique', jours: joursMaisonLocal } : null;
    // Une lecture de lampe seule n’est pas une mesure d’énergie : état confirmé ou capteur numérique requis.
    const datesMesures = Object.values(donnees?.lampes ?? {})
      .filter((l) => ['on', 'off'].includes(l.dernier?.etat) || Number.isFinite(l.dernier?.capteur?.valeur))
      .map((l) => l.dernier?.t).filter(Number.isFinite);
    return { aujourdhui, dateDernierReleve: datesMesures.length ? Math.max(...datesMesures) : null,
      lampes: Object.values(donnees?.lampes ?? {}).map((l) => ({ id: l.id, nom: l.nom, prise: l.prise, jours: jours(l) })),
      maison: maisonLinky ?? maisonHistorique };
  }
  return { relever, lire,
    demarrer() {
      if (minuterie) return;
      const tick = () => { if (configuree()) void relever().catch(() => {}); };
      minuterie = setInterval(tick, MINUTE);
      minuterie.unref();
      // Charger une fois l’historique du portail même si aucun appareil n’est configuré.
      return relever().catch(() => {});
    },
    arreter() { clearInterval(minuterie); minuterie = null; },
  };
}
