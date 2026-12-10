import { auNettoyage, el, jsonGet } from './dom.js';
import { CADENCES, RELIRE_MIN, decalageSource, minimumSource, reculer } from './cadences-sources.js';
import { marquerReleve, qualifierReleve } from './releve.js';
import { RELEVE } from './dom.js';
import { jetonMemoire, memoriser, oublier, relire, viderMemoirePrivee } from './memoire-widgets.js';

const RYTHMES = [5, 10, 30, 60];
const CLE = 'iportail-rythme-widgets';
const ATTENTE_PREPARATION = 15_000;
export function normaliserRythme(valeur) {
  const secondes = Number(valeur);
  return RYTHMES.includes(secondes) ? secondes : CADENCES.rapide / 1000;
}

// Budget de rafraîchissement (docs/etude/architecture-modules.md, § 5.5) : la cadence retenue est la plus lente entre
// celle de la source, le réglage de l’utilisateur et celle de l’abonné ; seuls l’onglet visible et les widgets à
// l’écran lisent, et les widgets identiques partagent une seule lecture par clé. `decaler` étale les cycles.
export function creerOrdonnanceur({ maintenant = () => performance.now(), reveiller, minimum = minimumSource, decaler = () => 0 } = {}) {
  const sources = new Map();
  let visible = true, rythme = CADENCES.rapide, eco = false;
  const actifs = (source) => [...source.abonnes].filter((a) => visible && a.visible && !a.occupe);
  const delai = (source) => Math.max(source.minimum, rythme, eco ? 30_000 : 0,
    Math.min(...actifs(source).map((a) => a.intervalle)));
  // Cycle vu par le navigateur : rythme réel des abonnés visibles, ou rythme général pour une lecture ponctuelle.
  const cycleClient = (source) => (actifs(source).length ? delai(source) : Math.max(source.minimum, rythme));
  const repriseImmediate = (source) => source.echecs === 0 && (!source.preparation || source.attente === null);
  // Le recul diffère la collecte. Un abonné qui découvre ce rejet peut le recevoir immédiatement.
  const rejetALivrer = (a, source) => source.echecs > 0 && !source.preparation && a.derniereReponse !== source.reponse;
  const prochaineLecture = (source) => {
    const base = delai(source);
    // En préparation (#529), Retry-After reste une borne minimale, même si le cycle normal est plus court.
    if (source.preparation) return source.mesure + Math.max(CADENCES.rapide, source.attente ?? Math.min(base, ATTENTE_PREPARATION));
    return source.mesure + source.decalage + Math.max(base, Math.min(900_000, reculer(base, source.echecs)), source.attente ?? 0);
  };
  const reveil = () => {
    let prochaine = Infinity;
    for (const source of sources.values()) {
      if (source.enCours) continue;
      for (const a of actifs(source)) {
        const date = a.reprise && (repriseImmediate(source) || rejetALivrer(a, source))
          ? maintenant() : prochaineLecture(source);
        prochaine = Math.min(prochaine, date);
      }
    }
    reveiller(prochaine - maintenant());
  };
  function sourcePour(cle, charger) {
    if (!sources.has(cle)) sources.set(cle, {
      charger, minimum: minimum(cle), decalage: decaler(cle), abonnes: new Set(), mesure: -Infinity, echecs: 0, attente: null,
      preparation: false, forcage: -Infinity,
    });
    return sources.get(cle);
  }
  function lancer(source) {
    if (source.enCours) return source.enCours;
    const lecture = Promise.resolve().then(source.charger);
    source.enCours = lecture.then(
      (valeur) => {
        const qualifie = qualifierReleve(valeur, cycleClient(source));
        source.reponse = Promise.resolve(qualifie);
        // Un ancien relevé reste visible, mais le serveur prépare déjà sa mise à jour.
        const info = qualifie?.[RELEVE];
        source.preparation = info?.actualisation === true && ['perime', 'inconnu'].includes(info.etat);
        source.attente = source.preparation ? CADENCES.rapide : null;
        source.echecs = 0;
      },
      (erreur) => {
        source.reponse = Promise.reject(erreur);
        source.reponse.catch(() => {});
        source.preparation = erreur?.preparation === true;
        // Une préparation n'est pas un échec : pas de recul exponentiel tant que le serveur collecte.
        if (!source.preparation) source.echecs = Math.min(5, source.echecs + 1);
        source.attente = Number.isFinite(erreur?.reessaiMs) ? erreur.reessaiMs : null;
      },
    ).finally(() => { source.mesure = maintenant(); source.enCours = null; reveil(); });
    return source.enCours;
  }
  function livrer(a, source) {
    const reponse = source.reponse;
    a.derniereReponse = reponse;
    a.reprise = false;
    a.occupe = true;
    return Promise.resolve().then(() => a.recevoir(reponse)).catch(() => {})
      .finally(() => { a.occupe = false; reveil(); });
  }
  return {
    abonner(cle, charger, recevoir, intervalle = 0) {
      const source = sourcePour(cle, charger);
      const a = { recevoir, intervalle, visible: false, reprise: true, occupe: false };
      source.abonnes.add(a);
      return {
        visible(etat) { if (etat && !a.visible) a.reprise = true; a.visible = etat; reveil(); },
        arreter() { a.visible = false; source.abonnes.delete(a); reveil(); },
      };
    },
    ongletVisible(etat) {
      visible = etat;
      if (etat) for (const source of sources.values()) for (const a of source.abonnes) a.reprise = true;
      reveil();
    },
    viderPrive() {
      for (const [cle, source] of sources) {
        if (!cle.startsWith('/admin/')) continue;
        source.abonnes.clear();
        sources.delete(cle);
      }
      reveil();
    },
    // Dernière valeur gardée par le navigateur (memoire-widgets.js) : livrée aussitôt aux abonnés, sans retarder
    // la lecture réseau, qui reste due immédiatement et la remplace (succès ou échec).
    amorcer(cle, charger, lireMemoire) {
      const source = sourcePour(cle, charger);
      if (source.reponse || source.enCours) return;
      const gardee = lireMemoire();
      if (!gardee) return;
      const info = { ...gardee.info, cycle: gardee.info.cycle ?? source.minimum };
      Object.defineProperty(gardee.valeur, RELEVE, { value: info, configurable: true });
      source.reponse = Promise.resolve(qualifierReleve(gardee.valeur, cycleClient(source)));
    },
    regler(secondes, reduire = false) { rythme = normaliserRythme(secondes) * 1000; eco = reduire; reveil(); },
    async lire(cle, charger) {
      const source = sourcePour(cle, charger);
      const attente = source.attente ?? (source.preparation ? ATTENTE_PREPARATION : 0);
      if (maintenant() >= source.mesure + Math.max(reculer(source.minimum, source.echecs), attente)) await lancer(source);
      return source.reponse;
    },
    // « Relire maintenant » après une action de l’utilisateur : au plus une fois par RELIRE_MIN et par source,
    // jamais avant la fin d’une attente demandée par le serveur (Retry-After).
    relireMaintenant(cle) {
      const source = sources.get(cle);
      const t = maintenant();
      if (!source || source.enCours || t < source.forcage + RELIRE_MIN || t < source.mesure + (source.attente ?? 0)) return false;
      source.forcage = t;
      source.mesure = -Infinity;
      for (const a of source.abonnes) a.reprise = true;
      reveil();
      return true;
    },
    async verifier() {
      // Premier chargement groupé : toutes les sources dues démarrent avant la première attente. Le parallélisme
      // existait déjà (`lancer` était appelé dans la boucle) ; ce regroupement le rend explicite et vérifiable :
      // un widget lent ne retarde pas les autres, et chaque source ne collecte qu'une fois (voir `lancer`).
      const lancements = [];
      const taches = [];
      for (const source of sources.values()) {
        const abonnes = actifs(source);
        if (!abonnes.length || source.enCours) continue;
        const t = maintenant();
        if (t >= prochaineLecture(source) ||
          (repriseImmediate(source) && t >= source.mesure + source.minimum && abonnes.some((a) => a.reprise))) {
          // Un nouvel abonné (aperçu de la galerie, carte qui réapparaît) reçoit aussitôt le dernier relevé réussi,
          // puis le nouveau dès son arrivée, au lieu de « Chargement… » pendant la collecte (#685).
          const anciens = source.reponse && source.echecs === 0
            ? abonnes.filter((a) => a.reprise && a.derniereReponse !== source.reponse).map((a) => livrer(a, source)) : [];
          lancements.push([source, lancer(source), Promise.all(anciens)]);
        } else {
          for (const a of abonnes.filter((a) => a.reprise && (source.echecs === 0 || rejetALivrer(a, source)))) {
            taches.push(livrer(a, source));
          }
        }
      }
      for (const [source, lecture, anciens] of lancements) {
        taches.push(Promise.all([lecture, anciens]).then(() => Promise.all(actifs(source).map((a) => livrer(a, source)))));
      }
      reveil();
      await Promise.all(taches);
    },
  };
}

let ordonnanceur, observateur, choix, minuteur;
const observations = new WeakMap();

function lireRythme() {
  try { return normaliserRythme(localStorage.getItem(CLE)); } catch { return normaliserRythme(); }
}

function commun() {
  if (ordonnanceur) return ordonnanceur;
  const reduction = globalThis.matchMedia?.('(prefers-reduced-data: reduce)');
  const connexion = globalThis.navigator?.connection;
  const appliquer = () => ordonnanceur.regler(choix, reduction?.matches || connexion?.saveData);
  ordonnanceur = creerOrdonnanceur({ decaler: decalageSource, reveiller: (delai) => {
    clearTimeout(minuteur);
    if (Number.isFinite(delai)) {
      minuteur = setTimeout(() => ordonnanceur.verifier(), Math.min(2_147_483_647, Math.max(0, delai)));
      minuteur?.unref?.();
    }
  } });
  choix = lireRythme();
  appliquer();
  ordonnanceur.ongletVisible(!document.hidden);
  document.addEventListener?.('visibilitychange', () => ordonnanceur.ongletVisible(!document.hidden));
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key === CLE || event.key === null) { choix = lireRythme(); appliquer(); }
  });
  reduction?.addEventListener?.('change', appliquer);
  connexion?.addEventListener?.('change', appliquer);
  if (typeof IntersectionObserver === 'function') {
    observateur = new IntersectionObserver((entrees) => {
      for (const { target, isIntersecting, intersectionRatio } of entrees) {
        for (const abonne of observations.get(target) ?? []) abonne.visible(isIntersecting && intersectionRatio > 0);
      }
    }, { threshold: [0, 0.001] });
  }
  return ordonnanceur;
}

// Délai borné : une source silencieuse est réessayée au cycle suivant au lieu de bloquer le widget 30 s.
// Chaque réponse réussie est gardée (bornée, cloisonnée) pour le prochain affichage.
const json = (chemin) => {
  const jeton = jetonMemoire();
  return jsonGet(chemin, { signal: AbortSignal.timeout(12_000) }).then((valeur) => {
    memoriser(chemin, valeur, valeur?.[RELEVE], jeton);
    return valeur;
  }, (erreur) => {
    // Une source en préparation n’est pas en panne : sa dernière valeur reste utile.
    if (!erreur?.preparation) oublier(chemin);
    throw erreur;
  });
};
// Le choix appartient à l’abonné. La galerie et une autre vue peuvent partager la même réponse en cache.
let signalerSource;
// Suivi en cours, à reprendre pour un widget construit plus tard (widget d’app chargé à la demande).
export const suiviSourcesCourant = () => signalerSource;
export function construireAvecSourcesReelles(construire, signaler) {
  const precedent = signalerSource;
  signalerSource = signaler;
  try { return construire(); } finally { signalerSource = precedent; }
}

// État d’une source pour l’aperçu de la galerie (#685). Le serveur sert une démonstration quand la source
// n’est pas configurée ; un refus de session la réserve au privé ; toute autre erreur est une panne.
// Une source vide reste disponible : le widget affiche alors son propre état vide.
// Actualités sert ses articles d'exemple tant qu'aucun flux n'est suivi : ils illustrent le widget (il porte lui-même la mention
// « Données de démonstration »), l'aperçu ne doit donc pas rester vide (#876).
const DEMO_ILLUSTRATIVE = new Set(['/api/actualites', '/admin/api/prive/actualites']);

function lecturePourWidget(lecture, chemin, signaler) {
  if (!signaler) return lecture;
  return lecture.then(donnees => {
    if (donnees == null || (donnees.demo === true && !DEMO_ILLUSTRATIVE.has(chemin))) {
      throw Object.assign(new Error('Indisponible'), { etatSource: donnees?.demo === true ? 'non_configuree' : 'panne' });
    }
    signaler(chemin, 'disponible');
    return donnees;
  }).catch(erreur => {
    // Une source non configurée (lecture de Docker absente) n’est pas en panne.
    if (!erreur?.preparation) signaler(chemin, erreur?.nonConfiguree ? 'non_configuree'
      : erreur?.etatSource ?? ([401, 403].includes(erreur?.statut) ? 'privee' : 'panne'));
    throw erreur;
  });
}

export function lireSource(chemin, charger = () => json(chemin)) {
  return lecturePourWidget(commun().lire(chemin, charger), chemin, signalerSource);
}

// À appeler après une action de l’utilisateur qui change la source (allumer une lampe, ajouter un flux…).
export function relireSource(chemin) { return commun().relireMaintenant(chemin); }

export function viderSourcesPrivees() { ordonnanceur?.viderPrive(); viderMemoirePrivee(); }

export function surveillerSource(noeud, chemin, actualiser, {
  charger, global = false, gererCycle = true, intervalle = 0, lireReleve = (valeur) => valeur?.[RELEVE],
} = {}) {
  let actif = true;
  const signaler = signalerSource;
  // Seule la lecture JSON par défaut a une mémoire : un chargeur particulier peut renvoyer autre chose.
  if (!charger) {
    charger = () => json(chemin);
    commun().amorcer(chemin, charger, () => relire(chemin));
  }
  const abonne = commun().abonner(chemin, charger, async (lecture) => {
    if (!actif || !global && noeud.isConnected === false) return;
    let lue = false;
    try { return await actualiser(() => { lue = true; return lecturePourWidget(lecture, chemin, signaler); }); }
    finally {
      if (!global && actif && noeud.isConnected !== false) {
        const accueil = noeud.matches?.('#pages .carte');
        await lecture.then((v) => {
          const info = lireReleve(v);
          // Une carte qui diffère son rendu (par exemple pendant le focus) garde son signal de fraîcheur.
          if (!accueil || lue || info?.etat && info.etat !== 'frais') marquerReleve(noeud, info, undefined, abonne);
        }, (e) => {
          if (e?.nonConfiguree) marquerReleve(noeud, null, undefined, abonne);
          else if (!accueil || !e?.preparation) marquerReleve(noeud, { etat: 'echec' }, undefined, abonne);
        });
      }
    }
  }, intervalle);
  const arreter = () => {
    actif = false;
    abonne.arreter();
    if (noeud.matches?.('#pages .carte')) marquerReleve(noeud, null, undefined, abonne);
    const abonnes = observations.get(noeud);
    if (abonnes?.delete(abonne) && !abonnes.size) {
      observateur.unobserve(noeud);
      observations.delete(noeud);
    }
  };
  if (!global && gererCycle) auNettoyage(arreter);
  if (observateur && !global) {
    if (!observations.has(noeud)) { observations.set(noeud, new Set()); observateur.observe(noeud); }
    observations.get(noeud).add(abonne);
  } else abonne.visible(true);
  return arreter;
}

export function choixRythmeWidgets() {
  commun();
  const select = el('select', { classe: 'choix-rythme-widgets', 'aria-label': 'Mise à jour des widgets' },
    RYTHMES.map((secondes) => el('option', { value: secondes, texte: secondes === 60 ? 'Chaque minute' : `Toutes les ${secondes} s` })));
  select.value = String(choix);
  select.addEventListener('change', () => {
    choix = normaliserRythme(select.value);
    try { localStorage.setItem(CLE, String(choix)); } catch { /* La préférence reste active dans cet onglet. */ }
    ordonnanceur.regler(choix, globalThis.matchMedia?.('(prefers-reduced-data: reduce)')?.matches || globalThis.navigator?.connection?.saveData);
  });
  return select;
}
