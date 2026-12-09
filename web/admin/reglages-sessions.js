// Sessions actives (#594), Réglages > Compte et sécurité > Session. « Cet appareil » d’abord, puis les autres sessions,
// chacune révocable après confirmation ; « Révoquer toutes les autres » en dernier. Le serveur ne fournit qu’un identifiant
// opaque, le type d’appareil, la famille du navigateur, la provenance et les dates : aucune adresse, aucun secret.
// Tout est rendu en nœuds texte. La session courante se ferme par « Se déconnecter », jamais d’ici.
import { el } from '/app/dom.js';
import { api, exigerMotDePasse, masquerSiConfirme } from '/app/connexion.js';
import { groupe } from './composants-ios.js';
import { dateRelative, ORIGINES } from './journal-connexions.js';

const appareils = (n) => `${n} appareil${n > 1 ? 's' : ''}`;

// Première ligne du groupe Session : le nombre de sessions ouvertes, et l’accès à leur liste.
export function ligneSessionsActives({ ligne, aller }) {
  const valeur = el('span', { classe: 'ios-valeur', texte: '…' });
  api('prive/securite/sessions').then((r) => { valeur.textContent = r.ok ? appareils(r.donnees.sessions.length) : 'Indisponible'; });
  return ligne({ titre: 'Sessions actives', controle: valeur, chevron: true, destination: 'sessions', onclick: () => aller('sessions') });
}

// Feuille de confirmation. Le mot de passe n’est demandé que si la fenêtre de 15 minutes est fermée (le serveur décide :
// s’il le redemande entre-temps, le champ réapparaît). Annuler a le focus quand aucun mot de passe n’est demandé, comme
// toute confirmation destructive ; sinon le champ l’a. À la fermeture, le navigateur rend le focus au bouton d’origine.
let ouverture = false;
async function confirmerRevocation({ racine, titre, description, libelle, source, chemin, corps, apres }) {
  if (ouverture || racine.querySelector('dialog[open]')) return;
  ouverture = true;
  const mdp = el('input', { type: 'password', autocomplete: 'current-password', required: true, maxlength: '200', enterkeyhint: 'done' });
  const champ = el('label', { classe: 'secours-champ' }, el('span', { texte: 'Mot de passe administrateur' }), mdp);
  const erreur = el('p', { classe: 'secours-erreur', role: 'alert' });
  const valider = el('button', { type: 'submit', classe: 'rouge', texte: libelle });
  const annuler = el('button', { type: 'button', texte: 'Annuler', onclick: () => feuille.close() });
  const formulaire = el('form', { classe: 'secours-formulaire' }, champ, erreur, valider, annuler);
  const entete = el('h1', { id: 'sessions-confirmation-titre', texte: titre });
  const explication = el('p', { id: 'sessions-confirmation-description', texte: description });
  const feuille = el('dialog', { classe: 'ios-feuille-actions feuille-secours', 'aria-labelledby': entete.id, 'aria-describedby': explication.id },
    entete, explication, formulaire);
  let resultat = null;
  // La feuille est posée (fermée, donc invisible) avant la lecture de la fenêtre : le champ doit être dans le document.
  racine.append(feuille);
  try { await masquerSiConfirme(mdp, champ); } finally { ouverture = false; }
  if (!source?.isConnected || !racine.open || racine.querySelector('dialog[open]')) { feuille.remove(); return; }
  (champ.hidden ? annuler : mdp).autofocus = true;
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (valider.disabled) return;
    valider.disabled = true; erreur.textContent = '';
    const motDePasse = champ.hidden ? undefined : mdp.value;
    mdp.value = '';
    const r = await api(chemin, { method: 'POST', corps: { ...corps, ...(motDePasse !== undefined && { motDePasse }) } });
    valider.disabled = false;
    if (!feuille.open) return;
    if (r.ok || r.statut === 404) { resultat = r; feuille.close(); return; }
    if (r.donnees?.motDePasseRequis) {
      erreur.textContent = exigerMotDePasse(mdp, champ) ? 'Les 15 minutes sont écoulées : saisissez le mot de passe administrateur.' : 'Mot de passe incorrect.';
      mdp.focus();
      return;
    }
    erreur.textContent = r.statut === 429 ? 'Trop d’essais. Réessayez dans un quart d’heure.'
      : r.statut === 401 ? 'Votre session a expiré. Reconnectez-vous.' : 'Révocation impossible. Réessayez.';
    (champ.hidden ? valider : mdp).focus();
  });
  // Pas de fermeture par Échap pendant l’envoi : la réponse doit pouvoir s’afficher.
  feuille.addEventListener('cancel', (e) => { if (valider.disabled) e.preventDefault(); });
  feuille.addEventListener('close', () => {
    mdp.value = '';
    feuille.remove();
    if (source.isConnected) source.focus({ preventScroll: true });
    if (resultat) apres(resultat);
  }, { once: true });
  feuille.showModal();
}

// Sous-page « Sessions actives ».
export function sectionSessions({ racine, ligne }) {
  const zone = el('div', { classe: 'sessions-actives', 'aria-busy': 'true' },
    el('p', { classe: 'ios-pied indicateur-chargement', texte: 'Chargement des sessions…' }));
  const statut = el('p', { classe: 'ios-pied', role: 'status' });
  const signaler = (texte, erreur = false) => { statut.textContent = texte; statut.classList.toggle('rouge', erreur); };
  const pictSession = (s) => /iPhone|Téléphone/.test(s.appareil) ? 'telephone' : /iPad/.test(s.appareil) && !/Mac/.test(s.appareil) ? 'tablette' : 'ordinateur';
  const details = (s) => [s.navigateur, ORIGINES[s.origine], s.verrouillee ? 'Verrouillée' : ''].filter((t) => t && t !== 'Inconnu').join(' · ');
  const nomSession = (s) => s.appareil && s.appareil !== 'Inconnu' ? s.appareil : 'Appareil inconnu';
  // Après une révocation, la liste est relue ; le focus va au bouton « Révoquer » restant, sinon au titre de la page.
  async function apres(r, reussite) {
    if (!zone.isConnected) return;
    if (r.ok) signaler(reussite(r.donnees.revoquees));
    else signaler('Cette session était déjà fermée.');
    await charger();
    (zone.querySelector('.sessions-revoquer') ?? racine.querySelector('.ios-titre-barre'))?.focus({ preventScroll: true });
  }
  const revoquer = (source, options, reussite) => confirmerRevocation({ racine, source, ...options, apres: (r) => apres(r, reussite) });
  async function charger() {
    const r = await api('prive/securite/sessions');
    if (!zone.isConnected) return;
    zone.removeAttribute('aria-busy');
    if (!r.ok) {
      zone.replaceChildren(groupe('Sessions', [ligne({ titre: 'Liste des sessions indisponible', valeur: 'Réessayer', accent: true,
        onclick: () => { zone.setAttribute('aria-busy', 'true'); void charger(); } })]));
      return;
    }
    const maintenant = Date.now();
    const sessions = r.donnees.sessions;
    const courante = sessions.find((s) => s.courante);
    const autres = sessions.filter((s) => !s.courante);
    const ligneSession = (s) => {
      const nom = nomSession(s);
      const bouton = s.courante ? null : el('button', { type: 'button', classe: 'sessions-revoquer', texte: 'Révoquer',
        'aria-label': `Révoquer la session ${nom}`, onclick: ({ currentTarget }) => revoquer(currentTarget, {
          titre: `Révoquer la session « ${nom} » ?`, libelle: 'Révoquer', chemin: 'prive/securite/sessions/revoquer', corps: { session: s.id },
          description: 'Cet appareil devra se reconnecter avec le mot de passe et le code. Cette session-ci reste ouverte.',
        }, () => `Session « ${nom} » révoquée.`) });
      // La dernière activité ouvre le sous-titre, qui peut passer à la ligne : rien n’est tronqué sur téléphone.
      const activite = s.courante ? 'Active maintenant' : 'Active ' + dateRelative(s.dernier, maintenant).replace(/^À/, 'à');
      return ligne({ pict: pictSession(s), couleur: s.courante ? 'vert' : 'bleu', titre: nom,
        sousTitre: [activite, details(s)].filter(Boolean).join(' · '), controle: bouton });
    };
    zone.replaceChildren(...[
      courante ? groupe('Cet appareil', [ligneSession(courante)], 'Pour fermer cette session, utilisez « Se déconnecter ».') : null,
      groupe('Autres sessions', autres.length ? [
        ...autres.map(ligneSession),
        ligne({ titre: 'Révoquer toutes les autres sessions', rouge: true, onclick: ({ currentTarget }) => revoquer(currentTarget, {
          titre: `Révoquer ${autres.length === 1 ? 'l’autre session' : 'les ' + autres.length + ' autres sessions'} ?`,
          libelle: 'Tout révoquer', chemin: 'prive/securite/sessions/revoquer-autres', corps: {},
          description: 'Les autres appareils devront se reconnecter avec le mot de passe et le code. Cette session-ci reste ouverte.',
        }, (n) => n === 1 ? '1 session révoquée.' : `${n} sessions révoquées.`) }),
      ] : [ligne({ titre: 'Aucune autre session ouverte' })],
      'Dernière activité, appareil, navigateur et provenance. Aucune adresse n’est affichée. Une session verrouillée reste ouverte jusqu’à sa révocation.'),
    ].filter(Boolean));
  }
  void charger();
  return [zone, statut];
}
