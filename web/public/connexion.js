// Connexion à la gestion du portail, dans la page : un code (mot de passe + code à 6 chiffres) débloque
// l'administration et les pages privées. Aucun secret ici : tout est vérifié par le serveur.
import { equiperFenetre } from './fenetres.js';
import { el } from './dom.js';

let csrf = null;
export const setCsrf = (v) => { csrf = v; };
export const lireCsrf = () => csrf;   // pour les envois de fichiers (corps binaire, hors JSON)

export async function api(chemin, { method = 'GET', corps } = {}) {
  const entetes = { Accept: 'application/json' };
  if (corps !== undefined) entetes['Content-Type'] = 'application/json';
  if (csrf && method !== 'GET') entetes['X-CSRF'] = csrf;
  let r;
  try { r = await fetch('/admin/api/' + chemin, { method, headers: entetes, body: corps === undefined ? undefined : JSON.stringify(corps), credentials: 'same-origin' }); }
  catch { return { ok: false, statut: 0, donnees: null }; }
  let donnees = null;
  try { donnees = await r.json(); } catch { /* corps vide */ }
  return { ok: r.ok, statut: r.status, donnees };
}

export async function etat() { const r = await api('etat'); return r.ok ? r.donnees : null; }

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
      retour.textContent = r.statut === 429 ? 'Trop de tentatives. Réessayez plus tard.' : r.statut === 0 ? 'Serveur injoignable.' : 'Identifiants incorrects.';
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
