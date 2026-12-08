import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { equiperBarreApp } from '/app/barre-app.js';
import { api } from '/app/connexion.js';
import { el, lienSur, svg } from '/app/dom.js';
import { formaterDateRegionale, formaterHeure } from '/app/region.js';
import { lireProfil, urlImage, vueDepuisReponse } from './xbox-modele.js';

const nombres = new Intl.NumberFormat('fr-FR');
const jour = { day: 'numeric', month: 'short' };
const jourHeure = { ...jour, hour: '2-digit', minute: '2-digit' };
const jourLong = { day: 'numeric', month: 'long', year: 'numeric' };
const XBOX_NON_CONFIGUREE = 'L’application Xbox n’est pas encore configurée. Renseignez son identifiant (ou un jeton de liaison) dans Réglages, aux accès de l’app Xbox, puis réessayez.';
const quand = (iso, format = jourHeure) => iso ? formaterDateRegionale(iso, format, format === jourHeure ? jour : format) : null;

// Pictogrammes propres à iPortail (aucun logo de marque).
const ICONES = {
  manette: 'M7 8h10a4 4 0 0 1 3.9 3.1l.9 4.2a2.6 2.6 0 0 1-4.5 2.2L15.5 16h-7l-2.8 1.5a2.6 2.6 0 0 1-4.5-2.2l.9-4.2A4 4 0 0 1 7 8zM8 10.5v3M6.5 12h3M16 11.2h.01M18 13h.01',
  coupe: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5c0 3 1.2 4.5 3.5 5M16 6h3.5c0 3-1.2 4.5-3.5 5M12 13v4M8.5 20h7M10 17h4',
  actualiser: 'M20 11a8 8 0 1 0-2.3 6.1M20 4v7h-7',
  retour: 'M15 5l-7 7 7 7',
  suite: 'M9 5l7 7-7 7',
  profil: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0',
  lien: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
};
const icone = (nom, classe = '') => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: 'xbox-icone ' + classe },
  svg('path', { d: ICONES[nom] }));

// Image distante du portail : en cas d’échec ou d’absence, un repli lisible remplace la case.
function vignette(id, classe, nomIcone, repli = nomIcone) {
  const boite = el('span', { classe: 'xbox-vignette ' + classe, 'aria-hidden': 'true' }, icone(repli));
  const url = urlImage(id);
  if (url) {
    const img = el('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
    img.addEventListener('error', () => img.remove(), { once: true });
    boite.prepend(img);
  }
  return boite;
}

const pastille = (profil) => el('span', { classe: 'xbox-presence', 'data-ton': profil.statut?.ton ?? 'inconnu' },
  el('i', { 'aria-hidden': 'true' }), el('span', { texte: profil.statut?.libelle ?? 'Présence indisponible' }));

const gamerscore = (valeur, classe = '') => el('span', { classe: 'xbox-g ' + classe },
  el('b', { 'aria-hidden': 'true', texte: 'G' }), el('span', { texte: nombres.format(valeur) }),
  el('span', { classe: 'xbox-invisible', texte: ' Gamerscore' }));

function note(texteNote, ton = 'info', role) {
  return el('p', { classe: 'xbox-note', 'data-ton': ton, role }, texteNote);
}

export async function ouvrirApp({ autorise = () => document.body.classList.contains('session-ouverte'), source } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('xbox')) return document.querySelector('dialog.xbox-fenetre[open]');
  if (!document.querySelector('link[href="/app/modules/xbox/xbox.css"]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/xbox/xbox.css' }));
  }

  // Pas de croix : on quitte par la barre d’accueil du portail. Le bouton ‹ ne sert qu’à remonter dans l’app.
  const titre = el('h1', { classe: 'xbox-titre', texte: 'Xbox', tabindex: '-1' });
  const retour = el('button', { type: 'button', classe: 'xbox-retour', hidden: true, 'aria-label': 'Retour à Xbox' },
    icone('retour'), el('span', { texte: 'Xbox' }));
  const actualiser = el('button', { type: 'button', classe: 'xbox-actualiser', 'aria-label': 'Actualiser Xbox' }, icone('actualiser'));
  const barre = equiperBarreApp(el('header', { classe: 'xbox-barre' }), { debut: [retour], titre, fin: [actualiser] });
  const ecran = el('div', { classe: 'xbox-ecran' });
  const corps = el('main', { classe: 'xbox-corps', tabindex: '-1', 'aria-busy': 'true' }, ecran);
  const annonce = el('p', { classe: 'xbox-invisible', role: 'status', 'aria-live': 'polite' });
  const dialogue = el('dialog', { classe: 'xbox-fenetre', 'aria-label': 'Xbox', 'data-vue': 'chargement' }, barre, corps, annonce);

  // État de l’app : la dernière lecture réussie est conservée si une actualisation échoue.
  let vue = 'chargement', profil = null, miseAJour = null, detail = null, liaison = null, generation = 0, generationLiaison = 0, minuteurLiaison, minuteurAuto;
  let focusRetour = null;

  const fin = () => { generation++; generationLiaison++; clearTimeout(minuteurLiaison); clearInterval(minuteurAuto); };

  // Le focus et le défilement survivent à un rendu : ligne active retrouvée par sa clé, sinon titre de l’écran.
  function monter(contenu, focus) {
    const actif = document.activeElement;
    const dedans = ecran.contains(actif);
    const cle = dedans ? actif.dataset?.cle : null;
    const defilement = corps.scrollTop;
    ecran.replaceChildren(...[].concat(contenu));
    dialogue.dataset.vue = vue;
    corps.setAttribute('aria-busy', String(vue === 'chargement'));
    retour.hidden = !detail;
    titre.textContent = detail ? detail.titre : 'Xbox';
    if (focus === 'ligne') (ecran.querySelector('[data-cle="' + focusRetour + '"]') ?? titre).focus({ preventScroll: true });
    else if (focus === 'titre') titre.focus({ preventScroll: true });
    else if (dedans) (cle && ecran.querySelector('[data-cle="' + cle + '"]') || ecran.querySelector('h2'))?.focus({ preventScroll: true });
    corps.scrollTop = focus === 'titre' ? 0 : defilement;
    if (focus === 'ligne') focusRetour = null;
  }

  // ----- Pages de détail (navigation interne, retour par le bouton ‹) -----
  function ouvrirDetail(element, declencheur) {
    detail = { titre: element.type === 'jeu' ? 'Jeu' : 'Succès', element };
    focusRetour = declencheur?.dataset.cle ?? null;
    rendre('titre');
  }
  function revenir() {
    if (!detail) return;
    detail = null;
    rendre(focusRetour ? 'ligne' : 'titre');
  }
  retour.addEventListener('click', revenir);
  dialogue.addEventListener('keydown', (e) => {
    // Alt + ← comme dans un navigateur ; Échap garde son rôle habituel (fermer l’app).
    if (e.altKey && e.key === 'ArrowLeft' && detail) { e.preventDefault(); revenir(); }
  });

  function pageDetail({ element }) {
    const jeu = element.type === 'jeu';
    const infos = el('dl', { classe: 'xbox-liste xbox-liste-infos' },
      element.score !== null ? el('div', {}, el('dt', { texte: jeu ? 'Gamerscore gagné' : 'Gamerscore obtenu' }), el('dd', {}, gamerscore(element.score))) : null,
      jeu && element.total ? el('div', {}, el('dt', { texte: 'Gamerscore du jeu' }), el('dd', {}, gamerscore(element.total))) : null,
      jeu && element.succes != null ? el('div', {}, el('dt', { texte: 'Succès débloqués' }), el('dd', { texte: nombres.format(element.succes) })) : null,
      element.date ? el('div', {}, el('dt', { texte: jeu ? 'Dernière partie' : 'Débloqué le' }), el('dd', { texte: quand(element.date, jourLong) })) : null);
    return el('article', { classe: 'xbox-detail', 'data-type': element.type },
      vignette(element.imageId, 'xbox-detail-image', jeu ? 'manette' : 'coupe'),
      el('h2', { classe: 'xbox-detail-titre', texte: element.titre }),
      infos.children.length ? infos : note(jeu ? 'Aucune autre information sur ce jeu.' : 'Aucune autre information sur ce succès.'));
  }

  // ----- Écran principal -----
  function ligne(element, cle) {
    const jeu = element.type === 'jeu';
    const secondaire = [element.score !== null ? nombres.format(element.score) + ' G' : null,
      element.date ? (jeu ? 'Joué le ' : 'Débloqué le ') + quand(element.date) : null].filter(Boolean).join(' · ');
    const bouton = el('button', { type: 'button', classe: 'xbox-ligne', 'data-cle': cle,
      'aria-label': [element.titre, secondaire].filter(Boolean).join(', ') },
    vignette(element.imageId, jeu ? 'xbox-pochette' : 'xbox-succes-icone', jeu ? 'manette' : 'coupe'),
    el('span', { classe: 'xbox-ligne-texte' }, el('strong', { texte: element.titre }), secondaire ? el('small', { texte: secondaire }) : null),
    icone('suite', 'xbox-chevron'));
    bouton.addEventListener('click', () => ouvrirDetail(element, bouton));
    return el('li', {}, bouton);
  }

  function section(nom, id, liste, vide, prefixe) {
    return el('section', { classe: 'xbox-section xbox-section-' + id, 'aria-labelledby': 'xbox-' + id },
      el('h2', { id: 'xbox-' + id, texte: nom }),
      liste.length ? el('ul', { classe: 'xbox-liste xbox-liste-lignes', 'data-nombre': String(liste.length) }, liste.map((e, i) => ligne(e, prefixe + i)))
        : note(vide));
  }

  function pageProfil(p) {
    const nom = p.pseudo ?? 'Profil Xbox';
    const identite = el('div', { classe: 'xbox-identite' },
      el('h2', { classe: 'xbox-gamertag', texte: nom, tabindex: '-1' }),
      el('div', { classe: 'xbox-etat' }, pastille(p),
        p.presenceReleve && p.statut ? el('small', { texte: 'relevé le ' + quand(p.presenceReleve) }) : null),
      p.gamerscore !== null ? gamerscore(p.gamerscore, 'xbox-g-grand') : null);
    const abonnement = [p.gamePass !== null ? el('span', { classe: 'xbox-badge', 'data-actif': String(p.gamePass), texte: p.gamePass ? 'Game Pass actif' : 'Game Pass inactif' }) : null,
      p.offre ? el('span', { classe: 'xbox-badge', texte: 'Offre ' + p.offre }) : null].filter(Boolean);
    const hero = el('section', { classe: 'xbox-hero', 'aria-label': 'Profil' },
      vignette(p.imageId, 'xbox-avatar', 'profil'), identite, abonnement.length ? el('div', { classe: 'xbox-badges' }, abonnement) : null);

    const enJeu = p.statut?.ton === 'jeu' && p.enCours;
    const jeuEnCours = enJeu ? el('section', { classe: 'xbox-en-cours', 'aria-label': 'Jeu en cours' },
      vignette(p.pochetteId, 'xbox-pochette-grande', 'manette'),
      el('div', {}, el('small', { texte: 'En train de jouer' }), el('strong', { texte: p.enCours }))) : null;

    const stats = [['Amis', p.amis], ['Abonnés', p.abonnes], ['Abonnements', p.abonnements]].filter(([, v]) => v !== null);
    const social = stats.length ? el('section', { classe: 'xbox-section xbox-social', 'aria-labelledby': 'xbox-social' },
      el('h2', { id: 'xbox-social', texte: 'Communauté' }),
      el('dl', { classe: 'xbox-stats' }, stats.map(([n, v]) => el('div', {}, el('dd', { texte: nombres.format(v) }), el('dt', { texte: n }))))) : null;
    const derniere = !enJeu && p.statut?.ton !== 'ligne' && p.derniereConnexion
      ? note('Dernière connexion le ' + quand(p.derniereConnexion) + '.') : null;

    const partiel = p.profilReleve ? note('Certaines informations datent du ' + quand(p.profilReleve) + ' : Xbox ne répond pas à toutes les requêtes pour le moment.', 'attention', 'status') : null;
    const jeux = section('Jeux récents', 'jeux', p.jeux, 'Aucun jeu récent à afficher.', 'j');
    const succes = section('Succès récents', 'succes', p.succes, 'Aucun succès récent à afficher.', 's');
    const maj = miseAJour ? el('p', { classe: 'xbox-maj', texte: 'Actualisé à ' + formaterHeure(miseAJour) }) : null;
    return el('div', { classe: 'xbox-accueil' },
      el('div', { classe: 'xbox-colonne xbox-colonne-profil' }, hero, jeuEnCours, partiel, social, derniere),
      el('div', { classe: 'xbox-colonne xbox-colonne-activite' }, jeux, succes, maj));
  }

  // ----- États sans données -----
  function carte({ symbole, titre: t, texte: contenu, actions = [], extra, ton = 'info' }) {
    return el('section', { classe: 'xbox-etat-vide', 'data-ton': ton, 'aria-labelledby': 'xbox-etat-titre' },
      el('span', { classe: 'xbox-etat-icone', 'aria-hidden': 'true' }, icone(symbole)),
      el('h2', { id: 'xbox-etat-titre', texte: t, tabindex: '-1' }), el('p', { texte: contenu }), extra ?? null,
      actions.length ? el('div', { classe: 'xbox-actions' }, actions) : null);
  }
  // `cle` permet de retrouver le bouton (et son focus) quand l’écran est redessiné, par exemple à chaque suivi de la liaison.
  const bouton = (libelle, onclick, principal = false, cle = null) => el('button', { type: 'button',
    classe: 'xbox-bouton' + (principal ? ' xbox-bouton-principal' : ''), onclick, texte: libelle, 'data-cle': cle });

  function pageLiaison(raison) {
    const intro = raison === 'expiree'
      ? { t: 'Session Xbox expirée', c: 'Xbox n’accepte plus la liaison actuelle. Reliez de nouveau votre compte Microsoft pour retrouver votre profil.' }
      : { t: 'Compte Xbox à relier', c: 'Aucun compte Xbox n’est relié à iPortail. Reliez votre compte Microsoft pour afficher votre profil, votre présence, vos jeux et vos succès.' };
    let extra = null;
    if (liaison?.etat === 'attente') {
      const lien = lienSur(liaison.verification);
      const sur = lien && new URL(lien).hostname.endsWith('microsoft.com') ? lien : null;
      extra = el('div', { classe: 'xbox-code', role: 'group', 'aria-label': 'Code de liaison' },
        el('p', { texte: 'Saisissez ce code sur la page de liaison Microsoft :' }),
        el('output', { classe: 'xbox-code-valeur', texte: liaison.code }),
        sur ? el('a', { classe: 'xbox-bouton', href: sur, target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir la page Microsoft', 'data-cle': 'lien-microsoft' }) : null,
        navigator.clipboard?.writeText ? bouton({ ok: 'Code copié', erreur: 'Copie impossible' }[liaison.copie] ?? 'Copier le code', async (e) => {
          const cible = e.currentTarget, code = liaison.code;
          let resultat = 'ok';
          try { await navigator.clipboard.writeText(code); } catch { resultat = 'erreur'; }
          // Le résultat survit aux redessins du suivi tant que le code est le même.
          if (liaison?.code === code) liaison.copie = resultat;
          if (cible.isConnected) cible.textContent = resultat === 'ok' ? 'Code copié' : 'Copie impossible';
        }, false, 'copier-code') : null,
        el('p', { classe: 'xbox-attente', role: 'status', texte: 'En attente de votre validation…' }));
    } else if (liaison?.message) {
      extra = note(liaison.message, liaison.ton ?? 'attention', 'alert');
    }
    const principal = bouton(liaison?.etat === 'attente' ? 'Nouveau code' : raison === 'expiree' ? 'Relier de nouveau' : 'Relier mon compte', () => void lier(true), liaison?.etat !== 'attente', 'nouveau-code');
    return carte({ symbole: 'lien', titre: intro.t, texte: intro.c, extra, ton: 'attention',
      actions: [principal, bouton('Actualiser', () => void charger(), false, 'actualiser-liaison')] });
  }

  async function lier(nouveau) {
    clearTimeout(minuteurLiaison);
    const revision = nouveau ? ++generationLiaison : generationLiaison;
    if (nouveau) {
      // Sans identifiant d’application Xbox, la liaison ne peut pas démarrer : on l’explique au lieu d’échouer.
      const fiche = await api('prive/boutique/fiche/xbox');
      if (revision !== generationLiaison || !dialogue.isConnected) return;
      if (fiche.ok && fiche.donnees?.acces?.find((c) => c.id === 'client')?.renseigne === false) {
        liaison = { message: XBOX_NON_CONFIGUREE };
        rendre();
        return;
      }
    }
    const r = await api('prive/xbox/autoriser', { method: 'POST' });
    if (revision !== generationLiaison || !dialogue.isConnected) return;
    const e = r.donnees?.etat;
    if (r.statut === 400) liaison = { message: XBOX_NON_CONFIGUREE };
    else if (r.statut === 429) liaison = { message: 'Trop de tentatives. Patientez quelques minutes avant de réessayer.' };
    else if (!r.ok) liaison = { message: 'La liaison est momentanément indisponible. Réessayez dans un instant.' };
    else if (e === 'accorde') { liaison = null; await charger(); return; }
    else if (e === 'attente') {
      const code = String(r.donnees.code ?? '');
      // Même code qu’au suivi précédent : la confirmation de copie est conservée.
      liaison = { etat: 'attente', code, verification: r.donnees.verification, copie: liaison?.etat === 'attente' && liaison.code === code ? liaison.copie : undefined };
      minuteurLiaison = setTimeout(() => void lier(false), 6000);
    } else if (e === 'expire') liaison = { message: 'Le code a expiré. Demandez un nouveau code.' };
    else liaison = { message: 'La liaison a été refusée. Vous pouvez demander un nouveau code.' };
    if (['a-relier', 'expiree'].includes(vue)) rendre();
  }

  function pageErreur(raison) {
    if (raison === 'connexion') return carte({ symbole: 'profil', titre: 'Session iPortail expirée', ton: 'attention',
      texte: 'Votre session a expiré. Quittez Xbox, puis reconnectez-vous au portail.' });
    return carte({ symbole: 'manette', titre: 'Xbox est indisponible', ton: 'erreur',
      texte: 'Impossible de lire les informations Xbox pour le moment. Vérifiez la connexion, puis réessayez.',
      actions: [bouton('Réessayer', () => void charger(), true)] });
  }

  function squelette() {
    const bloc = (classe) => el('span', { classe: 'xbox-sq ' + classe });
    return el('div', { classe: 'xbox-squelette', 'aria-hidden': 'true' }, bloc('sq-hero'), bloc('sq-ligne'), bloc('sq-ligne'), bloc('sq-ligne'));
  }

  function rendre(focus) {
    let contenu;
    if (vue === 'chargement') contenu = squelette();
    else if (detail) contenu = pageDetail(detail);
    else if (vue === 'ok') contenu = pageProfil(profil);
    else if (vue === 'a-relier' || vue === 'expiree') contenu = pageLiaison(vue);
    else contenu = pageErreur(vue);
    monter(contenu, focus);
  }

  // ----- Chargement -----
  async function charger({ silencieux = false } = {}) {
    const revision = ++generation;
    if (!silencieux) {
      actualiser.disabled = true;
      annonce.textContent = 'Actualisation…';
      if (!profil) { vue = 'chargement'; rendre(); }
    }
    const r = await api('prive/service/xbox');
    if (revision !== generation || !dialogue.isConnected) return;
    if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
    const resultat = vueDepuisReponse(r);
    actualiser.disabled = false;
    if (resultat === 'ok') {
      profil = lireProfil(r.donnees); miseAJour = new Date(); vue = 'ok'; liaison = null; generationLiaison++; clearTimeout(minuteurLiaison);
      annonce.textContent = silencieux ? '' : 'Xbox actualisé.';
    } else if (profil && resultat === 'erreur') {
      // Dernière lecture conservée : on garde l’écran et on prévient sans le remplacer.
      vue = 'ok'; annonce.textContent = 'Actualisation impossible. Les dernières informations sont conservées.';
    } else {
      profil = null; detail = null; vue = resultat; annonce.textContent = '';
    }
    rendre();
  }
  actualiser.addEventListener('click', () => void charger());

  document.body.append(dialogue);
  dialogue.addEventListener('close', () => { fin(); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id: 'xbox', titre: 'Xbox', systeme: 'xbox', privee: true, autorise, source });
  dialogue.showModal();
  rendre('titre');
  void charger();
  // La présence change vite : relevé discret toutes les minutes tant que l’app est visible.
  minuteurAuto = setInterval(() => {
    if (document.visibilityState === 'visible' && vue === 'ok' && !detail) void charger({ silencieux: true });
  }, 60_000);
  return dialogue;
}
