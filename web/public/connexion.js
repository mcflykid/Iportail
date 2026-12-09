// Connexion à la gestion du portail, dans la page : un code (mot de passe + code à 6 chiffres) débloque
// l'administration et les pages privées. Aucun secret ici : tout est vérifié par le serveur.
import { equiperFenetre } from './fenetres.js';
import { el, invaliderReponsesPrivees, lireReponsePortail } from './dom.js';
import { renouvelerContextesPrives } from './contexte-app.js';
import { definirSessionMemoire } from './memoire-widgets.js';

let csrf = null;
const sessionsNavigateur = typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
  ? new window.BroadcastChannel('iportail-session') : null;
sessionsNavigateur?.addEventListener('message', ({ data }) => {
  if (data === 'deconnexion') window.dispatchEvent(new Event('session-expiree'));
  if (data === 'actualiser-verrou') window.dispatchEvent(new Event('actualiser-verrou'));
});

const CLE_VERROU = 'iportail-etat-verrou';
if (!sessionsNavigateur) globalThis.addEventListener?.('storage', (event) => {
  if (event.key === CLE_VERROU) window.dispatchEvent(new Event('actualiser-verrou'));
});

export function signalerChangementVerrou() {
  if (sessionsNavigateur) sessionsNavigateur.postMessage('actualiser-verrou');
  else {
    try { localStorage.setItem(CLE_VERROU, String(Date.now())); } catch { /* l’état est relu au retour dans l’onglet */ }
  }
}

export const setCsrf = (v) => {
  const avant = csrf;
  if (v !== avant) {
    invaliderReponsesPrivees();
    renouvelerContextesPrives(Boolean(v && v !== 'essai'));
    // `csrf` est encore l’ancien jeton : en quitter un (déconnexion, autre session) efface les relevés gardés.
    definirSessionMemoire(Boolean(v), Boolean(csrf));
  }
  csrf = v;
  // Fin d’une vraie session (déconnexion, expiration), annoncée une fois le jeton retiré : les lecteurs encore actifs
  // hors des fenêtres s’arrêtent.
  if (avant && avant !== 'essai' && (!v || v === 'essai')) globalThis.dispatchEvent?.(new Event('fin-session-privee'));
};
export const lireCsrf = () => csrf;   // pour les envois de fichiers (corps binaire, hors JSON)
globalThis.addEventListener?.('session-expiree', () => renouvelerContextesPrives(false));

// `entetes` : en-têtes de lecture en plus (par exemple Cache-Control: no-cache pour « Actualiser »).
export async function api(chemin, { method = 'GET', corps, signal, entetes: autres = {} } = {}) {
  const sessionRequete = csrf;
  const entetes = { ...autres, Accept: 'application/json' };
  if (corps !== undefined) entetes['Content-Type'] = 'application/json';
  if (sessionRequete && method !== 'GET') entetes['X-CSRF'] = sessionRequete;
  let r;
  try { r = await lireReponsePortail('/admin/api/' + chemin, { method, headers: entetes, body: corps === undefined ? undefined : JSON.stringify(corps), credentials: 'same-origin', signal }); }
  catch { return { ok: false, statut: 0, donnees: null }; }
  let donnees = null;
  try { donnees = await r.json(); } catch { /* corps vide */ }
  if (sessionRequete === csrf && chemin === 'deconnexion' && method === 'POST' && (r.ok || r.status === 401)) {
    renouvelerContextesPrives(false);
    sessionsNavigateur?.postMessage('deconnexion');
  }
  return { ok: r.ok, statut: r.status, donnees };
}

export async function etat() { const r = await api('etat', { signal: AbortSignal.timeout(8000) }); return r.ok ? r.donnees : null; }

// #869 : après une saisie réussie du mot de passe administrateur, le serveur ne le redemande pas pendant 15 minutes dans la
// même session. Le champ reste affiché par défaut ; il n’est masqué que si le serveur annonce une fenêtre encore ouverte.
export async function masquerSiConfirme(champ, bloc = champ) {
  if (!champ) return false;
  const e = await etat();
  if (!(e?.confirmationRestanteMs > 10_000) || champ.value || !champ.isConnected) return false;
  bloc.hidden = true;
  champ.required = false;
  return true;
}
// Le serveur redemande le mot de passe (fenêtre écoulée entre-temps) : le champ masqué réapparaît. Vrai s'il était masqué.
export function exigerMotDePasse(champ, bloc = champ, requis = true) {
  if (!champ || !bloc.hidden) return false;
  bloc.hidden = false;
  champ.required = requis;
  return true;
}

// Feuille commune ouverte depuis la carte de compte des Réglages ou de la Boutique.
export function demanderConnexion({ exige2fa = true, utilisateur = false } = {}) {
  return new Promise((resolve) => {
    const zone = document.getElementById('connexion');
    const nom = el('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '40', required: true });
    const mdp = el('input', { type: 'password', autocomplete: 'current-password', required: true });
    const code = el('input', { type: 'text', inputmode: 'text', autocomplete: 'one-time-code', maxlength: '11' });
    const retour = el('p', { classe: 'retour', role: 'alert' });
    const bouton = el('button', { type: 'submit', classe: 'valider', texte: 'Se connecter' });
    let enCours = false;
    // <dialog> natif : Échap, focus et blocage de l'arrière-plan sont gérés par le navigateur.
    const fenetre = el('dialog', { classe: 'connexion-carte', 'aria-labelledby': 'connexion-titre' });
    fenetre.addEventListener('close', () => {
      zone.hidden = true;
      zone.replaceChildren();
      resolve(fenetre.returnValue === 'connecte');
    }, { once: true });
    const titre = 'Connexion administrateur';
    const barre = el('header', { classe: 'detail-entete' }, el('h1', { id: 'connexion-titre', texte: titre }));
    const annuler = el('button', { type: 'button', classe: 'discret', texte: 'Annuler', onclick: () => void commandes.fermer() });
    const champ = (texte, input) => el('label', { classe: 'connexion-champ' }, el('span', { texte }), input);
    const formulaire = el('form', { classe: 'connexion-formulaire', onsubmit: async (e) => {
      e.preventDefault();
      if (enCours) return;
      enCours = true; bouton.disabled = annuler.disabled = true; retour.textContent = '';
      const r = await api('connexion', { method: 'POST', corps: { utilisateur: nom.value, motDePasse: mdp.value, code2fa: code.value } });
      mdp.value = ''; code.value = '';
      if (r.ok && r.donnees?.csrf) { setCsrf(r.donnees.csrf); return fenetre.close('connecte'); }
      // Le serveur précise l’attente et rappelle, si le compte est protégé, qu’un code de secours reste accepté.
      const attente = typeof r.donnees?.erreur === 'string' && r.donnees.erreur.length <= 160 ? r.donnees.erreur : 'Trop de tentatives. Réessayez plus tard.';
      retour.textContent = r.statut === 429 ? attente : r.statut === 0 ? 'Serveur injoignable.' : 'Identifiants incorrects.';
      enCours = false; bouton.disabled = annuler.disabled = false; (utilisateur ? nom : mdp).focus();
    } },
      el('p', { classe: 'aide', texte: 'Entrez votre code pour gérer le portail et afficher les pages privées.' }),
      utilisateur ? champ('Nom d’utilisateur', nom) : null,
      champ('Mot de passe', mdp), exige2fa ? champ('Code à 6 chiffres ou de secours', code) : null, retour,
      el('div', { classe: 'ligne' }, annuler, bouton));
    fenetre.append(barre, formulaire);
    zone.replaceChildren(fenetre);
    (utilisateur ? nom : mdp).setAttribute('autofocus', '');
    zone.hidden = false;
    const commandes = equiperFenetre(fenetre, barre, { id: 'connexion', titre, conserver: false,
      // Une réponse en cours ne doit pas créer une session derrière une feuille annulée.
      avantFermer() {
        if (enCours) return false;
        enCours = true;
        bouton.disabled = annuler.disabled = true;
        return true;
      },
    });

  });
}
