import { randomBytes, randomUUID } from 'node:crypto';

const REFERENCE = /^[a-f0-9]{32}$/;
const SESSION = /^[a-f0-9]{64}$/;
const ACTIONS = new Map([
  ['pause', new Set(['en_cours'])],
  ['reprise', new Set(['en_pause'])],
  ['arreter', new Set(['en_cours', 'en_pause', 'prechauffage', 'nivellement'])],
]);
const VIE_CONFIRMATION_MS = 60_000;
const ETAT_MAX_AGE_MS = 15_000;
const DELAI_COMMANDES_MS = 5_000;
const MAX_TICKETS = 64;

function refuser(code) {
  throw Object.assign(new Error(code), { code });
}

export class ControleCommandes {
  #tickets = new Map();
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

  async preparer(action, session, reference) {
    this.verifierAcces(session);
    if (!ACTIONS.has(action) && action !== 'lancer') refuser('action_inconnue');
    let etat;
    if (action === 'lancer') {
      if (typeof reference !== 'string' || !REFERENCE.test(reference)) refuser('confirmation_invalide');
      if (this.#prevolEnCours) refuser('commande_en_cours');
      this.#prevolEnCours = true;
      try { etat = await this.lireEtat(action, reference); }
      finally { this.#prevolEnCours = false; }
      if (typeof etat?.preuve !== 'string' || !REFERENCE.test(etat.preuve)
          || typeof etat.imprimante !== 'string' || !REFERENCE.test(etat.imprimante)) {
        refuser('etat_incompatible');
      }
    } else {
      etat = await this.etatPour(action);
    }
    const { imprimante, tache, preuve, fichier, bobines } = etat;
    const creeA = this.horloge();
    this.nettoyer(creeA);
    if (this.#tickets.size >= MAX_TICKETS) refuser('confirmations_limitees');
    const cle = randomBytes(16).toString('hex');
    this.#tickets.set(cle, { action, session, imprimante, tache, creeA, reference, preuve });
    return action === 'lancer' ? { jeton: cle, imprimante, fichier, bobines } : { jeton: cle, imprimante };
  }

  async executer(cle, session, saisie) {
    this.verifierAcces(session);
    this.nettoyer(this.horloge());
    const choix = typeof cle === 'string' && REFERENCE.test(cle) && this.#tickets.get(cle);
    if (!choix || choix.session !== session) refuser('confirmation_invalide');
    this.#tickets.delete(cle);

    const { action, imprimante, tache } = choix;
    if (saisie !== { arreter: 'ARRÊTER', lancer: 'PLATEAU DÉGAGÉ' }[action]) refuser('confirmation_invalide');
    if (this.#enCours.has(imprimante)) refuser('commande_en_cours');
    if (this.#derniersEnvois.has(imprimante)) refuser('frequence_limitee');
    this.#enCours.add(imprimante);
    try {
      if (action !== 'lancer') {
        const etat = await this.etatPour(action);
        if (etat.imprimante !== imprimante || etat.tache !== tache) refuser('tache_modifiee');
      }
      const evenement = { id: randomUUID(), action, date: this.horloge() };
      await this.noter({ ...evenement, resultat: 'en_cours' }).catch(() => refuser('journal_indisponible'));
      const terminer = resultat => this.noter({ ...evenement, resultat }).then(() => resultat, () => 'incertaine');
      const expireA = choix.creeA + VIE_CONFIRMATION_MS;
      if (action !== 'lancer') {
        const relu = await this.etatPour(action).catch(() => null);
        if (relu?.imprimante !== imprimante || relu.tache !== tache) return await terminer('rejetee');
      }
      if (this.horloge() >= expireA) return await terminer('rejetee');
      this.#derniersEnvois.set(imprimante, this.horloge());
      let resultat = 'incertaine';
      try {
        const ordre = action === 'lancer' ? { action, imprimante, reference: choix.reference, preuve: choix.preuve, expireA }
          : { action, imprimante, tache, expireA };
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
