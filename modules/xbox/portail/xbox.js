import { nombres, ouvrirConsole, quand } from '/app/app-console.js';
import { api } from '/app/connexion.js';
import { el, lienSur } from '/app/dom.js';
import { carte } from '/app/vues-machine.js';
import { lireProfil, vueDepuisReponse } from './xbox-modele.js';

const XBOX_NON_CONFIGUREE = 'L’application Xbox n’est pas encore configurée. Renseignez son identifiant (ou un jeton de liaison) dans Réglages, aux accès de l’app Xbox, puis réessayez.';
const jourHeure = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
const g = (valeur) => valeur === null ? null : nombres.format(valeur) + ' G';

// Gamerscore : total du profil en anneau, puis le score des jeux les plus récents en barres.
function resume(p) {
  const jeux = p.jeux.filter((j) => j.score !== null).slice(0, 5);
  if (!jeux.length && p.gamerscore === null) return null;
  const max = Math.max(1, ...jeux.map((j) => j.total ?? j.score));
  return carte('cs-resume', 'Gamerscore', p.gamerscore === null ? null : el('span', { classe: 'xbox-total' }, el('b', { texte: nombres.format(p.gamerscore) }), el('small', { texte: 'Gamerscore' })),
    jeux.length ? el('ul', { classe: 'xbox-barres' }, jeux.map((j) => el('li', {},
      el('span', { texte: j.titre }), el('b', { texte: g(j.score) }), el('progress', { value: j.score, max: j.total ?? max, 'aria-label': 'Gamerscore de ' + j.titre })))) : null);
}

// Sur l’accueil : la collection en une ligne (jeux, jeux terminés, succès débloqués).
function collection(p) {
  if (!p.jeux.length) return null;
  const termines = p.jeux.filter((j) => j.progression === 100).length;
  const succes = p.jeux.reduce((a, j) => a + (j.succes ?? 0), 0);
  return el('section', { classe: 'vm-carte cs-collection', 'aria-label': 'Votre collection' }, el('header', {}, el('h2', { texte: 'Votre collection' })),
    el('ul', { classe: 'xbox-puces' }, el('li', {}, el('b', { texte: nombres.format(p.jeux.length) }), p.jeux.length > 1 ? ' jeux récents' : ' jeu récent'),
      termines ? el('li', {}, el('b', { texte: nombres.format(termines) }), termines > 1 ? ' terminés' : ' terminé') : null,
      succes ? el('li', {}, el('b', { texte: nombres.format(succes) }), ' succès') : null));
}

function lire(donnees) {
  const p = lireProfil(donnees);
  const jour = (nom, iso) => iso ? [[nom, quand(iso, jourHeure)]] : [];
  const sur = (a, b) => a === null || a === undefined ? null : nombres.format(a) + (b ? ' sur ' + nombres.format(b) : '');
  const jeux = p.jeux.map((j) => ({ ...j, progression: j.progression ?? null, court: g(j.score), valeur: g(j.score),
    legende: j.score === null ? null : g(j.score) + (j.total ? ' sur ' + g(j.total) : ''),
    detail: [...(j.score === null ? [] : [['Gamerscore', g(j.score) + (j.total ? ' sur ' + g(j.total) : '')]]),
      ...(j.succes === undefined ? [] : [['Succès débloqués', sur(j.succes, j.succesTotal)]]),
      ...(j.plateforme ? [['Plateforme', j.plateforme]] : []), ...jour('Dernière partie', j.date)] }));
  const faits = p.succes.map((f) => ({ ...f, progression: null, court: g(f.score),
    detail: [...(f.jeu ? [['Jeu', f.jeu]] : []), ...(f.score === null ? [] : [['Gamerscore', g(f.score)]]), ...jour('Débloqué le', f.date),
      ...(f.rarete === undefined ? [] : [['Rareté', nombres.format(f.rarete) + ' % des joueurs']])] }));
  return {
    pseudo: p.pseudo, imageId: p.imageId, pochetteId: p.pochetteId,
    enCours: p.statut?.ton === 'jeu' ? p.enCours : null,
    presence: { ton: p.statut?.ton ?? 'inconnu', texte: p.statut?.libelle ?? 'Présence indisponible' },
    abonnement: [p.gamePass === null ? null : 'Game Pass ' + (p.gamePass ? 'actif' : 'inactif'),
      p.amis === null ? null : nombres.format(p.amis) + (p.amis > 1 ? ' amis' : ' ami')].filter(Boolean).join(' · ') || null,
    score: p.gamerscore === null ? null : el('span', { classe: 'cs-score' }, el('b', { texte: nombres.format(p.gamerscore) }), el('small', { texte: 'Gamerscore' })),
    jeux, faits,
    avecFaits: p.succes.length > 0, faitsLarges: true,
    resume: () => resume({ ...p, jeux }),
    collection: () => collection(p),
    avance: [['Offre', p.offre], ['Abonnés', p.abonnes], ['Abonnements', p.abonnements],
      ['Dernière connexion', quand(p.derniereConnexion, jourHeure)], ['Présence relevée', quand(p.presenceReleve, jourHeure)]],
    notes: [],
    alerte: p.profilReleve ? el('span', {}, 'Certaines informations datent du ', quand(p.profilReleve, jourHeure)) : null,
  };
}

// Liaison par code Microsoft : l’écriture passe par api(), qui porte le jeton CSRF de la session.
function creerLiaison({ redessiner, recharger, vivant }) {
  let liaison = null, generationLiaison = 0, minuteurLiaison;
  const arreter = () => { liaison = null; generationLiaison++; clearTimeout(minuteurLiaison); };

  function page(raison, { message, bouton }) {
    const intro = raison === 'expiree'
      ? { t: 'Session Xbox expirée', c: 'Xbox n’accepte plus la liaison actuelle. Reliez de nouveau votre compte Microsoft pour retrouver votre profil.' }
      : { t: 'Compte Xbox à relier', c: 'Aucun compte Xbox n’est relié à Iportail. Reliez votre compte Microsoft pour afficher votre profil, votre présence, vos jeux et vos succès.' };
    let extra = null;
    if (liaison?.etat === 'attente') {
      const lien = lienSur(liaison.verification);
      const sur = lien && new URL(lien).hostname.endsWith('microsoft.com') ? lien : null;
      extra = el('div', { classe: 'xbox-code', role: 'group', 'aria-label': 'Code de liaison' },
        el('p', { texte: 'Saisissez ce code sur la page de liaison Microsoft :' }),
        el('output', { classe: 'xbox-code-valeur', texte: liaison.code }),
        sur ? el('a', { classe: 'cs-secondaire', href: sur, target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir la page Microsoft', 'data-cle': 'lien-microsoft' }) : null,
        navigator.clipboard?.writeText ? bouton({ ok: 'Code copié', erreur: 'Copie impossible' }[liaison.copie] ?? 'Copier le code', async (e) => {
          const cible = e.currentTarget, code = liaison.code;
          let resultat = 'ok';
          try { await navigator.clipboard.writeText(code); } catch { resultat = 'erreur'; }
          // Le résultat survit aux redessins du suivi tant que le code est le même.
          if (liaison?.code === code) liaison.copie = resultat;
          if (cible.isConnected) cible.textContent = resultat === 'ok' ? 'Code copié' : 'Copie impossible';
        }, 'copier-code', false) : null,
        el('p', { classe: 'xbox-attente', role: 'status', texte: 'En attente de votre validation…' }));
    } else if (liaison?.message) {
      extra = el('p', { classe: 'vm-note xbox-note', role: 'alert', texte: liaison.message });
    }
    const principal = bouton(liaison?.etat === 'attente' ? 'Nouveau code' : raison === 'expiree' ? 'Relier de nouveau' : 'Relier mon compte', () => void lier(true), 'nouveau-code', liaison?.etat !== 'attente');
    return message(intro.t, intro.c, [principal, bouton('Actualiser', () => void recharger(), 'actualiser-liaison', false)], extra);
  }

  async function lier(nouveau) {
    clearTimeout(minuteurLiaison);
    const revision = nouveau ? ++generationLiaison : generationLiaison;
    if (nouveau) {
      // Sans identifiant d’application Xbox, la liaison ne peut pas démarrer : on l’explique au lieu d’échouer.
      const fiche = await api('prive/boutique/fiche/xbox');
      if (revision !== generationLiaison || !vivant()) return;
      if (fiche.ok && fiche.donnees?.acces?.find((c) => c.id === 'client')?.renseigne === false) {
        liaison = { message: XBOX_NON_CONFIGUREE };
        redessiner();
        return;
      }
    }
    const r = await api('prive/xbox/autoriser', { method: 'POST' });
    if (revision !== generationLiaison || !vivant()) return;
    const e = r.donnees?.etat;
    if (r.statut === 400) liaison = { message: XBOX_NON_CONFIGUREE };
    else if (r.statut === 429) liaison = { message: 'Trop de tentatives. Patientez quelques minutes avant de réessayer.' };
    else if (!r.ok) liaison = { message: 'La liaison est momentanément indisponible. Réessayez dans un instant.' };
    else if (e === 'accorde') { liaison = null; await recharger(); return; }
    else if (e === 'attente') {
      const code = String(r.donnees.code ?? '');
      // Même code qu’au suivi précédent : la confirmation de copie est conservée.
      liaison = { etat: 'attente', code, verification: r.donnees.verification, copie: liaison?.etat === 'attente' && liaison.code === code ? liaison.copie : undefined };
      minuteurLiaison = setTimeout(() => void lier(false), 6000);
    } else if (e === 'expire') liaison = { message: 'Le code a expiré. Demandez un nouveau code.' };
    else liaison = { message: 'La liaison a été refusée. Vous pouvez demander un nouveau code.' };
    redessiner();
  }

  return { page, arreter };
}

export function ouvrirApp(options = {}) {
  // La présence change vite : relevé discret toutes les minutes tant que l’app est visible.
  return ouvrirConsole({ ...options, id: 'xbox', nom: 'Xbox', classe: 'xbox-fenetre', motFaits: 'Succès', lire,
    motUnite: 'succès', vue: vueDepuisReponse, liaison: creerLiaison, intervalle: 60_000 });
}
