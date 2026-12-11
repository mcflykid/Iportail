import { montrerCommande } from './commande.js';
import { api, chargerFeuille, chargerFeuilleModule, el, equiperBarreApp, equiperFenetre, fermerFenetreReduite, lireCsrf, moduleDisponible, restaurerFenetre } from '/app/socle.js';

const RACINE = 'prive/assistant/';
const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
const ERREURS = { 'non-configure': 'Enregistrez une clé DeepSeek dans Assistant.', plafond: 'Limite du jour atteinte. Réessayez demain.',
  occupe: 'Une demande est déjà en cours.', 'cle-refusee': 'DeepSeek a refusé la clé.' };
const disponible = () => moduleDisponible('assistant') && Boolean(lireCsrf()) && lireCsrf() !== 'essai';
const bouton = (texte, onclick) => el('button', { type: 'button', texte, onclick });
const paragraphe = texte => el('p', { texte });
const erreur = r => ERREURS[r.donnees?.code] ?? (r.statut === 404 ? 'Aperçu expiré. Rouvrez-le pour continuer.' : 'Assistant indisponible.');
const styles = () => Promise.all([chargerFeuille('/app/app-source.css'), chargerFeuilleModule('assistant')]);

export async function ouvrirAction(contexte, donnees, source) {
  const session = lireCsrf();
  if (!disponible()) return;
  await styles();
  if (!source.isConnected || !disponible() || session !== lireCsrf()) return;
  const genre = ({ 'mesure-serveur': 'pourquoi', 'bilan-serveur': 'bilan' })[contexte] ?? contexte;
  const statut = el('p', { role: 'status', texte: 'Préparation de l’aperçu…' });
  const fermer = bouton('Fermer', () => feuille.close());
  const zone = el('div', { classe: 'assistant-contenu' }, statut, fermer);
  const titre = contexte === 'recherche' ? 'Commande Maison' : 'Aperçu avant envoi';
  const feuille = el('dialog', { classe: 'assistant-feuille', 'aria-label': titre }, el('h2', { texte: titre }), zone);
  const parent = source.closest('dialog') ?? document.body;
  const valide = () => feuille.open && parent.isConnected && disponible() && session === lireCsrf();
  const controle = new AbortController();
  const quitter = () => feuille.close();
  parent.addEventListener('close', quitter, { signal: controle.signal });
  globalThis.addEventListener('fin-session-privee', quitter, { signal: controle.signal });
  globalThis.addEventListener('modules-actifs', e => {
    if (!e.detail?.includes('assistant') || (contexte === 'recherche' && !e.detail.includes('maison'))) quitter();
  }, { signal: controle.signal });
  feuille.addEventListener('close', () => { controle.abort(); feuille.remove(); if (source.isConnected) source.focus(); }, { once: true });
  parent.append(feuille);
  feuille.showModal();
  if (contexte === 'recherche') return montrerCommande(donnees.saisie, zone, fermer, valide);
  const [etat, apercu] = await Promise.all([api(RACINE + 'etat'), api(RACINE + 'apercu', { method: 'POST', corps: { ...donnees, genre } })]);
  if (!feuille.open) return;
  if (!valide()) { quitter(); return; }
  if (!etat.ok || !apercu.ok || !etat.donnees.moteur) {
    statut.textContent = etat.ok && !etat.donnees.moteur ? ERREURS['non-configure'] : 'Aperçu indisponible.';
    return;
  }
  statut.textContent = '';
  const envoyer = bouton('Envoyer à DeepSeek', async () => {
    if (!valide()) { quitter(); return; }
    envoyer.disabled = true;
    statut.textContent = 'En attente de la réponse…';
    const r = await api(RACINE + 'envoyer', { method: 'POST', corps: { jeton: apercu.donnees.jeton } });
    if (!feuille.open) return;
    if (!disponible() || lireCsrf() !== session) { quitter(); return; }
    envoyer.remove();
    statut.textContent = r.ok ? 'Réponse par IA, à vérifier.' : erreur(r);
    if (r.ok) statut.after(el('p', { classe: 'assistant-texte', texte: r.donnees.reponse }));
    if (r.ok && r.donnees.jetonBilan) {
      const joindre = bouton('Joindre ces phrases au prochain bilan', async () => {
        if (!valide()) { quitter(); return; }
        joindre.disabled = true;
        const b = await api(RACINE + 'bilan', { method: 'POST', corps: { jeton: r.donnees.jetonBilan } });
        statut.textContent = b.ok ? 'Phrases retenues pour le prochain bilan sous 24 heures.' : erreur(b);
      });
      fermer.before(joindre);
    }
    fermer.focus();
  });
  zone.replaceChildren(paragraphe('Si vous confirmez, ce texte sera transmis à api.deepseek.com. DeepSeek peut le conserver hors d’Europe.'),
    ...(apercu.donnees.note ? [paragraphe(apercu.donnees.note)] : []),
    el('pre', { classe: 'assistant-texte', texte: apercu.donnees.texte }), envoyer, statut, fermer);
}

export async function ouvrirApp({ source, autorise = disponible } = {}) {
  const session = lireCsrf();
  if (!disponible() || !autorise() || document.body.classList.contains('edition')) return;
  await styles();
  if (lireCsrf() !== session || !disponible() || !autorise() || restaurerFenetre('assistant')) return;
  const titre = el('h1', { texte: 'Assistant' });
  const barre = equiperBarreApp(el('header', { classe: 'app-source-barre' }), { titre });
  const contenu = el('main', { classe: 'app-source-contenu assistant-contenu' }, paragraphe('Chargement…'));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'aria-label': 'Assistant' }, barre, contenu);
  const active = () => dialogue.open && disponible() && autorise() && lireCsrf() === session;
  let revision = 0;
  async function afficher(message = '') {
    const n = ++revision;
    const r = await api(RACINE + 'etat');
    if (!active() || n !== revision) return;
    if (!r.ok) {
      contenu.replaceChildren(el('p', { role: 'alert', texte: erreur(r) }), bouton('Réessayer', () => afficher()));
      return;
    }
    const { moteur, restant, historique } = r.donnees;
    const champ = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', maxlength: 200, 'aria-label': 'Clé DeepSeek' });
    async function enregistrer(cle) {
      if (!active()) return;
      champ.value = '';
      const e = await api(RACINE + 'cle', { method: 'PUT', corps: { cle } });
      await afficher(e.ok ? 'Clé mise à jour.' : 'Impossible d’enregistrer la clé.');
    }
    contenu.replaceChildren(paragraphe(moteur ? 'DeepSeek configuré.' : 'Ajoutez une clé DeepSeek pour activer les demandes.'),
      paragraphe(restant + ' demandes restantes aujourd’hui sur 20.'),
      el('label', {}, 'Clé DeepSeek', champ),
      bouton('Enregistrer dans le coffre', () => { if (champ.value.trim()) void enregistrer(champ.value.trim()); }),
      ...(moteur ? [bouton('Retirer la clé', () => enregistrer(''))] : []),
      paragraphe('Ouvrez une mesure inhabituelle dans Serveur, un article dans Actualités ou le bilan Énergie dans Maison pour préparer une demande.'),
      el('p', { role: 'status', texte: message }), el('h2', { texte: 'Historique des 30 derniers jours' }),
      ...(historique.length ? [
        ...historique.toReversed().map(h => el('details', {}, el('summary', { texte: DATE.format(h.date) }),
          el('pre', { classe: 'assistant-texte', texte: h.fiche }), el('p', { classe: 'assistant-texte', texte: h.reponse }))),
        bouton('Effacer l’historique', async () => {
          if (!active()) return;
          const e = await api(RACINE + 'historique', { method: 'DELETE' });
          await afficher(e.ok ? 'Historique effacé.' : erreur(e));
        }),
      ] : [paragraphe('Aucune demande envoyée.')]));
  }
  document.body.append(dialogue);
  const controle = new AbortController();
  globalThis.addEventListener('modules-actifs', e => {
    if (e.detail?.includes('assistant')) return;
    if (dialogue.open) dialogue.close();
    else fermerFenetreReduite('assistant');
  }, { signal: controle.signal });
  dialogue.addEventListener('close', () => { controle.abort(); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id: 'assistant', titre: 'Assistant', systeme: 'assistant', privee: true, source,
    autorise: () => disponible() && autorise() });

  await afficher();
}
