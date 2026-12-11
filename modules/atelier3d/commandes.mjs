import { randomBytes, randomUUID } from 'node:crypto';
import { PROFILS_ACE } from './portail/profils-ace.js';

const REFERENCE = /^[a-f0-9]{32}$/;
const SESSION = /^[a-f0-9]{64}$/;
const ACTIONS = new Map([
  ['pause', new Set(['en_cours'])],
  ['reprise', new Set(['en_pause'])],
  ['arreter', new Set(['en_cours', 'en_pause', 'prechauffage', 'nivellement'])],
]);
export const ACTIONS_REGLAGE_ACE = new Set(['secher', 'arreter-sechage', 'activer-relais', 'desactiver-relais', 'modifier-bobine']);
export const ACTIONS_AXES = new Set(['deplacer', 'origine', 'liberer-moteurs']);
export function axesAdmis(action, choix) {
  if (!choix || typeof choix !== 'object' || Array.isArray(choix)) return false;
  const taille = Object.keys(choix).length;
  if (action === 'liberer-moteurs') return taille === 0;
  if (action === 'origine') return taille === 1 && ['xy', 'z', 'xyz'].includes(choix.axe);
  return action === 'deplacer' && taille === 3 && ['x', 'y', 'z'].includes(choix.axe) &&
    [-1, 1].includes(choix.sens) && [1, 15, 50].includes(choix.pas);
}
export const ACTIONS_FILAMENT = new Set(['charger', 'decharger']);
// Consignes bornées : une cible par commande, la famille de la cible doit correspondre à l’action.
const CIBLES_CONSIGNE = {
  chauffer: { buse: 320, plateau: 120 }, ventiler: { piece: 100, auxiliaire: 100, caisson: 100 },
  // Éclairage : 0 éteint, 1 allumé ; le canal est fixé côté lecteur, jamais choisi par le navigateur.
  eclairer: { lumiere: 1 },
  // Mode de vitesse : code court ; le lecteur n’admet que les modes annoncés par le projet en cours.
  'regler-vitesse': { mode: 99 },
};
export const ACTIONS_CONSIGNE = new Set(Object.keys(CIBLES_CONSIGNE));
export const LANCEMENTS = new Set(['lancer', 'lancer-interne', 'lancer-usb', 'reimprimer']);
export const emplacementAdmis = valeur => Number.isInteger(valeur) && valeur >= 1 && valeur <= 4;
export function consigneAdmise(action, consigne) {
  const cibles = Object.hasOwn(CIBLES_CONSIGNE, action) ? CIBLES_CONSIGNE[action] : null;
  return Boolean(cibles && consigne && typeof consigne === 'object' && Object.keys(consigne).length === 2 &&
    typeof consigne.cible === 'string' && Object.hasOwn(cibles, consigne.cible) &&
    Number.isSafeInteger(consigne.valeur) && consigne.valeur >= 0 && consigne.valeur <= cibles[consigne.cible]);
}
export function choixBobineAdmis(choix) {
  return choix && Object.keys(choix).length === 2 && emplacementAdmis(choix.emplacement) &&
    typeof choix.profil === 'string' && Object.hasOwn(PROFILS_ACE, choix.profil);
}
// Seul le lancement garde une saisie (contrôle du plateau). Les autres commandes reposent sur le ticket
// à usage unique, lié à la session et à l’état relu (#895).
export const SAISIE_LANCEMENT = 'PLATEAU DÉGAGÉ';
const VIE_CONFIRMATION_MS = 60_000;
const ETAT_MAX_AGE_MS = 15_000;
const DELAI_COMMANDES_MS = 5_000;
const MAX_TICKETS = 64;

// Avis consultatifs du prévol : une liste mal formée est ignorée, jamais transmise telle quelle.
function alertesAdmises(valeur) {
  const position = nombre => Number.isInteger(nombre) && nombre >= 1 && nombre <= 4;
  const grammes = nombre => typeof nombre === 'number' && Number.isFinite(nombre) && nombre >= 0 && nombre <= 100_000;
  if (!Array.isArray(valeur) || valeur.length > 8) return [];
  const avis = [];
  for (const ligne of valeur) {
    const { code, ace, emplacement, restant_g: restant, besoin_g: besoin, relais, ...autres } = ligne ?? {};
    if (Object.keys(autres).length || code !== 'filament_insuffisant' || !position(ace) || !position(emplacement) ||
        !grammes(restant) || !grammes(besoin) || !Array.isArray(relais) || relais.length > 3 || !relais.every(position)) {
      return [];
    }
    avis.push({ code, ace, emplacement, restant_g: restant, besoin_g: besoin, relais });
  }
  return avis;
}

function refuser(code) {
  throw Object.assign(new Error(code), { code });
}

export class ControleCommandes {
  #tickets = new Map();
  #generation = 0;
  #enCours = new Set();
  #derniersEnvois = new Map();
  #prevolEnCours = false;

  constructor({ actif = false, horloge = Date.now, lireEtat, noter, transmettre } = {}) {
    this.actif = actif === true;
    this.horloge = horloge;
    this.lireEtat = lireEtat;
    this.noter = noter;
    this.transmettre = transmettre;
  }

  invalider() {
    this.#generation++;
    this.#tickets.clear();
    this.#derniersEnvois.clear();
  }

  verifierAcces(session) {
    if (!this.actif) refuser('lecture_seule');
    if (typeof session !== 'string' || !SESSION.test(session)) refuser('session_requise');
  }

  async etatPour(action) {
    const etat = await this.lireEtat(action);
    const age = this.horloge() - etat?.luA;
    if (typeof etat?.imprimante !== 'string' || !REFERENCE.test(etat.imprimante) ||
        !Number.isSafeInteger(etat.tache) || etat.tache <= 0 ||
        !Number.isFinite(age) || age < 0 || age > ETAT_MAX_AGE_MS) refuser('etat_ancien');
    if (!ACTIONS.get(action).has(etat.phase)) refuser('etat_incompatible');
    return etat;
  }

  nettoyer(maintenant) {
    for (const [cle, ticket] of this.#tickets) {
      if (maintenant < ticket.creeA || maintenant - ticket.creeA >= VIE_CONFIRMATION_MS) this.#tickets.delete(cle);
    }
    for (const [imprimante, dernierEnvoi] of this.#derniersEnvois) {
      if (maintenant - dernierEnvoi >= DELAI_COMMANDES_MS) this.#derniersEnvois.delete(imprimante);
    }
  }

  async preparer(action, session, reference, imprimanteCible) {
    this.verifierAcces(session);
    const generation = this.#generation;
    const reglageAce = ACTIONS_REGLAGE_ACE.has(action);
    const filament = ACTIONS_FILAMENT.has(action);
    const axes = ACTIONS_AXES.has(action);
    const chauffe = ACTIONS_CONSIGNE.has(action);
    const lancement = LANCEMENTS.has(action);
    if (!ACTIONS.has(action) && !lancement && !reglageAce && !filament && !chauffe && !axes) refuser('action_inconnue');
    if ((reglageAce || filament) && (typeof imprimanteCible !== 'string' || !REFERENCE.test(imprimanteCible))) {
      refuser('confirmation_invalide');
    }
    let etat;
    if (lancement || reglageAce || filament || chauffe || axes) {
      if (axes) {
        if (!axesAdmis(action, reference)) refuser('confirmation_invalide');
        reference = { ...reference };
      }
      if (lancement && (typeof reference !== 'string' || !REFERENCE.test(reference))) {
        refuser('confirmation_invalide');
      }
      if (chauffe) {
        if (!consigneAdmise(action, reference)) refuser('confirmation_invalide');
        reference = { cible: reference.cible, valeur: reference.valeur };
      }
      if ((action === 'charger' && !emplacementAdmis(reference)) ||
          (action === 'decharger' && reference !== undefined)) refuser('confirmation_invalide');
      if (action === 'modifier-bobine') {
        if (!choixBobineAdmis(reference)) refuser('confirmation_invalide');
        reference = { emplacement: reference.emplacement, profil: reference.profil };
      }
      if (this.#prevolEnCours) refuser('commande_en_cours');
      this.#prevolEnCours = true;
      try { etat = await this.lireEtat(action, reference, imprimanteCible); }
      finally { this.#prevolEnCours = false; }
      if (typeof etat?.preuve !== 'string' || !REFERENCE.test(etat.preuve)
          || typeof etat.imprimante !== 'string' || !REFERENCE.test(etat.imprimante)) {
        refuser('etat_incompatible');
      }
      if (chauffe && etat.etat !== 'valide') refuser('etat_incompatible');
      if (imprimanteCible !== undefined && etat.imprimante !== imprimanteCible) refuser('etat_incompatible');
    } else {
      etat = await this.etatPour(action);
    }
    if (generation !== this.#generation) refuser('confirmation_invalide');
    const { imprimante, tache, preuve, fichier, bobines, modele, temperature, duree, emplacement, matiere, couleurs } = etat;
    const creeA = this.horloge();
    this.nettoyer(creeA);
    if (this.#tickets.size >= MAX_TICKETS) refuser('confirmations_limitees');
    const cle = randomBytes(16).toString('hex');
    this.#tickets.set(cle, { action, session, imprimante, tache, creeA, reference, preuve });
    const ticket = { jeton: cle, imprimante };
    if (lancement) return { ...ticket, fichier, bobines, alertes: alertesAdmises(etat.alertes) };
    if (action === 'modifier-bobine') return { ...ticket, modele, emplacement, matiere, couleurs };
    if (reglageAce) return { ...ticket, modele, temperature, duree };
    if (filament) return { ...ticket, modele, emplacement, matiere, couleurs };
    return ticket;
  }

  async executer(cle, session, saisie) {
    this.verifierAcces(session);
    this.nettoyer(this.horloge());
    const choix = typeof cle === 'string' && REFERENCE.test(cle) && this.#tickets.get(cle);
    if (!choix || choix.session !== session) refuser('confirmation_invalide');
    this.#tickets.delete(cle);

    const generation = this.#generation;
    const { action, imprimante, tache } = choix;
    if (saisie !== (LANCEMENTS.has(action) ? SAISIE_LANCEMENT : undefined)) refuser('confirmation_invalide');
    if (this.#enCours.has(imprimante)) refuser('commande_en_cours');
    if (this.#derniersEnvois.has(imprimante)) refuser('frequence_limitee');
    this.#enCours.add(imprimante);
    try {
      if (ACTIONS.has(action)) {
        const etat = await this.etatPour(action);
        if (etat.imprimante !== imprimante || etat.tache !== tache) refuser('tache_modifiee');
      }
      if (generation !== this.#generation) refuser('confirmation_invalide');
      const evenement = { id: randomUUID(), action, date: this.horloge() };
      await this.noter({ ...evenement, resultat: 'en_cours' }).catch(() => refuser('journal_indisponible'));
      const terminer = resultat => this.noter({ ...evenement, resultat }).then(() => resultat, () => 'incertaine');
      const expireA = choix.creeA + VIE_CONFIRMATION_MS;
      if (ACTIONS.has(action)) {
        const relu = await this.etatPour(action).catch(() => null);
        if (relu?.imprimante !== imprimante || relu.tache !== tache) return await terminer('rejetee');
      }
      if (ACTIONS_CONSIGNE.has(action) || ACTIONS_AXES.has(action)) {
        const relu = await this.lireEtat(action, choix.reference).catch(() => null);
        if (!relu || (ACTIONS_CONSIGNE.has(action) && relu.etat !== 'valide') || relu.preuve !== choix.preuve ||
            relu.imprimante !== imprimante || relu.tache !== tache) return await terminer('rejetee');
      }
      if (generation !== this.#generation || this.horloge() >= expireA) return await terminer('rejetee');
      this.#derniersEnvois.set(imprimante, this.horloge());
      let resultat = 'incertaine';
      try {
        const ordre = { action, imprimante, expireA };
        if (ACTIONS.has(action)) ordre.tache = tache;
        else ordre.preuve = choix.preuve;
        if (LANCEMENTS.has(action)) ordre.reference = choix.reference;
        if (ACTIONS_CONSIGNE.has(action)) {
          ordre.cible = choix.reference.cible;
          ordre.valeur = choix.reference.valeur;
          ordre.tache = tache;
        }
        if (ACTIONS_FILAMENT.has(action) || ACTIONS_AXES.has(action) || action === 'modifier-bobine') ordre.choix = choix.reference ?? null;
        const reponse = await this.transmettre(ordre);
        if (reponse === 'acceptee' || reponse === 'rejetee') resultat = reponse;
      } catch {
        // Une réponse perdue peut suivre un ordre reçu. Une seule tentative.
      }
      return await terminer(resultat);
    } finally {
      this.#enCours.delete(imprimante);
    }
  }
}
