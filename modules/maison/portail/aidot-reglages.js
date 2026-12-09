import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

function adressePrivee(adresse) {
  const octets = adresse.split('.');
  if (octets.length !== 4 || octets.some((o) => !/^(0|[1-9]\d{0,2})$/.test(o) || Number(o) > 255)) return false;
  const [a, b] = octets.map(Number);
  return a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
}

const titre = (texte) => el('h2', { texte });
const note = (texte) => el('p', { classe: 'maison-feuille-note', texte });
// Le bouton « Enregistrer » est unique, en pied de feuille : chaque formulaire expose son enregistrement.
// La touche Entrée continue d’enregistrer le seul formulaire saisi.
function formulaireReglage(enregistrer, ...contenu) {
  const formulaire = el('form', { onsubmit: (e) => { e.preventDefault(); void formulaire.enregistrer(); } }, ...contenu);
  formulaire.enregistrer = async () => {
    const reussi = await enregistrer();
    if (reussi) delete formulaire.dataset.modifie;
    return reussi;
  };
  return formulaire;
}

const CAUSES_COMPTE = {
  sessions: 'Trop de sessions actives sur le compte AiDot. Coupez l’intégration AiDot de Home Assistant et fermez les anciennes sessions dans l’application AiDot : le portail réessaie tout seul toutes les 30 minutes.',
  'mot-de-passe': 'Mot de passe AiDot refusé. Corrigez-le dans les accès privés.',
  connexion: 'Connexion au cloud AiDot refusée ou impossible pour le moment.',
};

// Section « Compte AiDot » : état de la connexion et bouton « Réessayer la connexion AiDot » (une reprise toutes les 5 minutes au plus).
function vueCompteAiDot() {
  const etat = el('p', { classe: 'maison-feuille-note', role: 'status', texte: 'Vérification du compte AiDot…' });
  const bouton = el('button', { type: 'button', classe: 'maison-action', texte: 'Réessayer la connexion AiDot', hidden: true });
  function afficher(compte) {
    if (!compte) { etat.textContent = 'AiDot n’est pas configuré dans le portail.'; bouton.hidden = true; return; }
    etat.textContent = compte.cause ? (CAUSES_COMPTE[compte.cause] ?? CAUSES_COMPTE.connexion) : 'Compte AiDot connecté.';
    if (compte.prochainEssai) {
      const minutes = Math.max(1, Math.ceil((compte.prochainEssai - Date.now()) / 60_000));
      etat.textContent += ` Prochain essai automatique dans ${minutes} min.`;
    }
    bouton.hidden = !compte.cause || compte.refuse;
  }
  bouton.addEventListener('click', async () => {
    bouton.disabled = true;
    const r = await api('prive/lumieres/aidot/reessayer', { method: 'POST', corps: {} });
    if (r.ok) afficher(r.donnees?.etat);
    else etat.textContent = r.statut === 429 ? 'Une reprise vient d’être demandée : attendez 5 minutes.'
      : r.statut === 409 ? 'Le mot de passe AiDot est refusé : corrigez-le d’abord.' : 'Reprise indisponible.';
    setTimeout(() => { bouton.disabled = false; }, 5000);
  });
  void api('prive/lumieres/aidot/etat').then((r) => { if (r.ok) afficher(r.donnees?.etat); else etat.textContent = 'État du compte AiDot indisponible.'; });
  return el('section', {}, titre('Compte AiDot'), etat, bouton);
}

export function vueReglagesAiDot(apresEnregistrement) {
  const route = 'prive/lumieres/aidot';
  const lampes = el('div', { classe: 'maison-feuille-groupe' });
  const groupes = el('div', { classe: 'maison-feuille-groupe' });
  const chargement = el('p', { classe: 'maison-feuille-note', role: 'status', texte: 'Recherche des lampes AiDot…' });
  const sectionGroupes = el('section', {}, titre('Groupes de lampes'), groupes);
  const zone = el('div', { classe: 'maison-feuille-aidot' }, vueCompteAiDot(),
    el('section', {}, titre('Lampes'), chargement, lampes,
      note('L’adresse IPv4 locale de chaque lampe AiDot est visible dans la Freebox.')),
    sectionGroupes);

  let enCours = false;
  async function sauver(entree, formulaire, etat) {
    if (enCours) { etat.textContent = 'Un autre enregistrement est en cours.'; return null; }
    enCours = true;
    const champs = formulaire.querySelector('fieldset');
    champs.disabled = true;
    etat.textContent = 'Enregistrement…';
    try {
      const r = await api(route, { method: 'POST', corps: entree });
      etat.textContent = r.ok ? 'Réglage enregistré.'
        : r.statut === 400 ? 'Réglage refusé. Vérifiez la saisie.'
          : r.statut === 409 || r.statut === 429 ? 'Réessayez dans un instant.' : 'Enregistrement indisponible.';
      if (r.ok) apresEnregistrement();
      return r.ok ? r.donnees : null;
    } finally {
      champs.disabled = false;
      enCours = false;
    }
  }

  function ligneLampe(lampe) {
    const etatLampe = el('span', { classe: 'maison-feuille-secondaire',
      texte: lampe.adresseRenseignee ? 'Configurée' : 'Non configurée' });
    const champ = el('input', { type: 'text', inputmode: 'decimal', required: true, maxlength: 15,
      autocomplete: 'off', spellcheck: 'false', placeholder: 'IPv4 locale', 'aria-label': 'IPv4 locale de ' + lampe.nom });
    const retour = el('p', { classe: 'maison-feuille-note', role: 'status' });
    const formulaire = formulaireReglage(async () => {
      const adresse = champ.value.trim();
      if (!adressePrivee(adresse)) {
        retour.textContent = 'Saisissez une adresse IPv4 privée valide.';
        champ.setAttribute('aria-invalid', 'true');
        champ.focus();
        return false;
      }
      const resultat = await sauver({ action: 'adresse', id: lampe.id, adresse }, formulaire, retour);
      if (resultat?.appareils?.find((a) => a.id === lampe.id)?.adresseRenseignee) {
        etatLampe.textContent = 'Configurée';
        champ.value = '';
      }
      return Boolean(resultat);
    },
      el('fieldset', {}, el('div', { classe: 'maison-feuille-ligne maison-lampe-reglage' },
        el('label', {}, el('span', { texte: lampe.nom }), etatLampe, champ))),
      retour);
    champ.addEventListener('input', () => champ.removeAttribute('aria-invalid'));
    return formulaire;
  }

  function lignePiece(lampe) {
    const actuelle = el('p', { classe: 'maison-feuille-note', texte: `Pièce actuelle : ${lampe.piece || 'aucune'}` });
    const champ = el('input', { type: 'text', required: true, maxlength: 60, autocomplete: 'off', spellcheck: 'false',
      value: lampe.piecePersonnalisee ? lampe.piece : '', placeholder: lampe.pieceFournisseur || 'Nom de la pièce',
      'aria-label': 'Pièce personnalisée pour ' + lampe.nom });
    const retour = el('p', { classe: 'maison-feuille-note', role: 'status' });
    const reinitialiser = el('button', { type: 'button', classe: 'maison-action', texte: 'Utiliser la pièce fournie par AiDot',
      hidden: !lampe.piecePersonnalisee, onclick: async () => {
        const resultat = await sauver({ action: 'supprimer-piece', id: lampe.id }, formulaire, retour);
        const enregistree = resultat?.appareils?.find((a) => a.id === lampe.id);
        if (!enregistree) return;
        actuelle.textContent = `Pièce actuelle : ${enregistree.piece || 'aucune'}`;
        champ.value = '';
        reinitialiser.hidden = true;
      } });
    const formulaire = formulaireReglage(async () => {
      const piece = champ.value.trim();
      if (!piece) { retour.textContent = 'Saisissez un nom de pièce.'; champ.focus(); return false; }
      const resultat = await sauver({ action: 'piece', id: lampe.id, piece }, formulaire, retour);
      const enregistree = resultat?.appareils?.find((a) => a.id === lampe.id);
      if (!enregistree) return false;
      actuelle.textContent = `Pièce actuelle : ${enregistree.piece || 'aucune'}`;
      champ.value = enregistree.piece;
      reinitialiser.hidden = !enregistree.piecePersonnalisee;
      return true;
    },
      el('fieldset', { classe: 'maison-feuille-piece' }, el('legend', { texte: 'Pièce de ' + lampe.nom }),
        actuelle,
        el('label', { classe: 'maison-feuille-ligne' }, el('span', { texte: 'Pièce personnalisée' }), champ),
        el('div', { classe: 'maison-feuille-actions' }, retour, reinitialiser)));
    return formulaire;
  }

  function editeurGroupe(appareils, groupe) {
    const resume = el('summary', { classe: 'maison-feuille-ligne', texte: groupe?.nom ?? 'Ajouter un groupe' });
    const nom = el('input', { type: 'text', required: true, maxlength: 60, value: groupe?.nom });
    const piece = el('input', { type: 'text', required: true, maxlength: 60, value: groupe?.piece });
    const cases = appareils.map((a) => {
      const champ = el('input', { type: 'checkbox', value: a.id, checked: groupe?.membres.includes(a.id) });
      return { champ, ligne: el('label', { classe: 'maison-feuille-ligne' }, el('span', { texte: a.nom }), champ) };
    });
    const retour = el('p', { classe: 'maison-feuille-note', role: 'status' });
    const supprimer = groupe ? el('button', { type: 'button', classe: 'maison-action maison-supprimer', texte: 'Supprimer le groupe',
      onclick: async () => {
        if (enCours || !window.confirm('Supprimer le groupe « ' + groupe.nom + ' » ?')) return;
        if (await sauver({ action: 'supprimer-groupe', slug: groupe.slug }, formulaire, retour)) {
          details.remove();
          groupes.querySelector('details:last-child summary')?.focus();
        }
      } }) : null;
    const formulaire = formulaireReglage(async () => {
      const membres = cases.filter(({ champ }) => champ.checked).map(({ champ }) => champ.value);
      if (membres.length < 2) { details.open = true; retour.textContent = 'Sélectionnez au moins deux lampes.'; return false; }
      const slug = groupe?.slug ?? 'aidot-' + crypto.randomUUID().slice(0, 12);
      const resultat = await sauver({ action: 'groupe', slug, nom: nom.value, piece: piece.value, membres }, formulaire, retour);
      const enregistre = resultat?.groupes?.find((g) => g.slug === slug);
      if (!enregistre) return false;
      const suivant = editeurGroupe(appareils, enregistre);
      if (groupe) details.replaceWith(suivant);
      else {
        formulaire.reset();
        retour.textContent = '';
        details.open = false;
        details.before(suivant);
      }
      suivant.querySelector('summary').focus();
      return true;
    },
      el('fieldset', {},
        el('label', { classe: 'maison-feuille-ligne' }, el('span', { texte: 'Nom' }), nom),
        el('label', { classe: 'maison-feuille-ligne' }, el('span', { texte: 'Pièce' }), piece),
        el('fieldset', { classe: 'maison-feuille-membres' },
          el('legend', { texte: 'Membres · au moins deux lampes' }), cases.map(({ ligne }) => ligne)),
        el('div', { classe: 'maison-feuille-actions' }, retour, supprimer)));
    const details = el('details', {}, resume, formulaire);
    return details;
  }

  void api(route).then((r) => {
    if (!r.ok || !r.donnees) {
      chargement.textContent = 'Réglages AiDot indisponibles.';
      groupes.append(note('Impossible de charger les groupes.'));
      return;
    }
    const { appareils = [], groupes: existants = [] } = r.donnees;
    chargement.textContent = 'Aucune lampe AiDot trouvée.';
    chargement.hidden = appareils.length > 0;
    lampes.replaceChildren(...appareils.flatMap(lampe => [lignePiece(lampe), ligneLampe(lampe)]));
    groupes.replaceChildren(...existants.map((g) => editeurGroupe(appareils, g)),
      appareils.length >= 2 ? editeurGroupe(appareils) : note('Deux lampes disponibles sont nécessaires pour créer un groupe.'));
  });
  return zone;
}
