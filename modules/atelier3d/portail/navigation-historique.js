import { el, jsonGet } from '/app/socle.js';
import { PLAGE_PAR_DEFAUT, rechercherHistorique, TAILLE_PAGE, titreImpression } from './historique.js';
import { RACINE, IMPRESSIONS, ERREURS_HISTORIQUE } from './libelles-atelier.js';
import { HEURE, horodatage, nombre, duree, miniatureImpression } from './cartes-suivi.js';

export function creerNavigationHistorique({ sessionAtelier, autorise, titreHistorique, statutHistorique,
  liste, recherche, filtre, plage, lancerRecherche, effacerRecherche, filtres, zoneRecherche, precedent,
  suivant, relireHistorique, historique, titreFiche, etatFiche, contenuFiche, originaux, fermerFiche,
  dialogueFiche, preparerLancement }) {
  let suiteHistorique = false, criteresRecherche = null, resultatRecherche = null, requeteFiche;
  function pagination(lecture) {
    precedent.setAttribute('aria-disabled', String(lecture || sessionAtelier.pageHistorique === 1));
    suivant.setAttribute('aria-disabled', String(lecture || !suiteHistorique || sessionAtelier.pageHistorique === 1000));
    relireHistorique.setAttribute('aria-disabled', String(lecture || !sessionAtelier.dernier?.imprimante));
    lancerRecherche.setAttribute('aria-disabled', String(lecture));
    const actif = document.activeElement;
    if (!lecture && (actif === precedent || actif === suivant) && actif.getAttribute('aria-disabled') === 'true') {
      const secours = [precedent, suivant, relireHistorique].find(bouton => bouton.getAttribute('aria-disabled') !== 'true');
      (secours ?? titreHistorique).focus({ preventScroll: true });
    }
  }

  function fermerDetail() {
    requeteFiche?.abort();
    requeteFiche = null;
    originaux.fermer();
    if (dialogueFiche.open) dialogueFiche.close();
  }

  fermerFiche.addEventListener('click', fermerDetail);
  dialogueFiche.addEventListener('close', () => {
    if (!dialogueFiche.open) fermerDetail();
  });

  function afficherFiche(fiche, reference) {
    const ligneFiche = (libelle, valeur) => el('div', { classe: 'atelier3d-mesure' },
      el('dt', { texte: libelle }), el('dd', {}, valeur));
    const lignes = [
      ligneFiche('Résultat', IMPRESSIONS[fiche.etat] ?? 'État non renseigné'),
      fiche.depart && ligneFiche('Début', horodatage(fiche.depart)),
      fiche.fin && ligneFiche('Fin', horodatage(fiche.fin)),
      Number.isFinite(fiche.minutes) && ligneFiche(
        fiche.origine_duree === 'intervalle' ? 'Durée entre début et fin' : 'Durée déclarée', duree(fiche.minutes)),
      Number.isFinite(fiche.estimation_minutes) && ligneFiche('Durée estimée', duree(fiche.estimation_minutes)),
      Number.isFinite(fiche.grammes) && ligneFiche('Masse totale déclarée', nombre(fiche.grammes, ' g')),
      Number.isSafeInteger(fiche.code_erreur) && ligneFiche('Erreur Anycubic',
        String(fiche.code_erreur) + (fiche.code_erreur === 10107 ? ' · Problème de filament' : '')),
    ];
    contenuFiche.replaceChildren(...[
      fiche.apercu ? miniatureImpression(reference) : null,
      el('dl', {}, lignes),
      fiche.reimprimable === true && sessionAtelier.dernier?.commandes_actives === true
        ? el('div', { classe: 'atelier3d-actions' }, el('button', { type: 'button', texte: 'Préparer la réimpression',
          'aria-haspopup': 'dialog',
          onclick: event => void preparerLancement({ reference }, event.currentTarget, undefined, 'reimprimer') }))
        : null,
    ].filter(Boolean));
  }

  async function ouvrirDetail(impression, bouton) {
    if (!sessionAtelier.visible || !autorise() || historique.hidden || dialogueFiche.open) return;
    const imprimante = sessionAtelier.dernier?.imprimante;
    const reference = impression.reference;
    const controle = new AbortController();
    requeteFiche = controle;
    titreFiche.textContent = impression.nom;
    etatFiche.textContent = 'Lecture de la fiche…';
    afficherFiche({ ...impression, minutes: undefined }, reference);
    bouton.focus({ preventScroll: true });
    dialogueFiche.showModal();
    try {
      const resultat = await jsonGet(RACINE + 'historique/detail?' + new URLSearchParams({ ref: reference }),
        { signal: controle.signal });
      if (controle.signal.aborted || !dialogueFiche.open || !autorise() || sessionAtelier.dernier?.imprimante !== imprimante) return;
      if (resultat.etat !== 'disponible') {
        etatFiche.textContent = 'Fiche indisponible. Actualisez l’historique.';
        return;
      }
      etatFiche.textContent = resultat.fiche.complet ? '' : 'Détails supplémentaires indisponibles pour cette impression.';
      const date = resultat.fiche.depart && new Date(resultat.fiche.depart);
      [titreFiche.textContent] = titreImpression(resultat.fiche.nom,
        date && Number.isFinite(date.getTime()) ? ' du ' + HEURE.format(date) : '');
      afficherFiche(resultat.fiche, reference);
      originaux.afficherFiche(resultat.fiche, reference);
    } catch {
      if (!controle.signal.aborted && autorise()) etatFiche.textContent = 'Fiche indisponible. Actualisez l’historique.';
    } finally {
      if (requeteFiche === controle) requeteFiche = null;
    }
  }

  function afficherImpressions(impressions) {
    liste.replaceChildren(...impressions.map(impression => {
      const { etat, depart, minutes, reference } = impression;
      const date = depart && new Date(depart);
      const [nom, contexte] = titreImpression(impression.nom,
        date && Number.isFinite(date.getTime()) ? ' du ' + HEURE.format(date) : '');
      const fiche = typeof reference === 'string' && /^[a-f0-9]{32}$/.test(reference)
        ? el('button', { type: 'button', classe: 'atelier3d-ouvrir-fiche', texte: nom, 'aria-haspopup': 'dialog',
          'aria-label': 'Ouvrir la fiche de ' + nom + contexte, title: nom,
        }) : el('strong', { texte: nom, title: nom });
      if (fiche.tagName === 'BUTTON') fiche.addEventListener('click', () => void ouvrirDetail({ ...impression, nom }, fiche));
      return el('li', { classe: 'atelier3d-carte' },
        fiche,
        el('span', { 'data-etat': etat, texte: IMPRESSIONS[etat] ?? 'État non renseigné' }),
        el('small', {}, depart ? horodatage(depart) : 'Départ inconnu', ' · ',
          Number.isFinite(minutes) ? duree(minutes) : 'Durée inconnue'));
    }));
  }

  function afficherResultatsRecherche(page) {
    const { impressions, limiteAtteinte } = resultatRecherche;
    const pages = Math.ceil(impressions.length / TAILLE_PAGE);
    sessionAtelier.pageHistorique = Math.max(1, Math.min(page, pages));
    suiteHistorique = sessionAtelier.pageHistorique < pages;
    const nombreResultats = impressions.length;
    const message = nombreResultats
      ? nombreResultats + (nombreResultats === 1 ? ' résultat' : ' résultats') + ' · Page ' + sessionAtelier.pageHistorique + ' sur ' + pages + '.'
      : 'Aucune impression ne correspond aux filtres.';
    statutHistorique.textContent = message + (limiteAtteinte
      ? ' Recherche limitée aux ' + criteresRecherche.plage + ' dernières fiches.' : '');
    const debut = (sessionAtelier.pageHistorique - 1) * TAILLE_PAGE;
    afficherImpressions(impressions.slice(debut, debut + TAILLE_PAGE));
    pagination(false);
  }

  function reinitialiserRecherche() {
    criteresRecherche = resultatRecherche = null;
    recherche.value = filtre.value = '';
    plage.value = String(PLAGE_PAR_DEFAUT);
    effacerRecherche.hidden = true;
  }

  filtres.addEventListener('submit', event => {
    event.preventDefault();
    if (lancerRecherche.getAttribute('aria-disabled') === 'true') return;
    criteresRecherche = { texte: recherche.value.slice(0, 120), etat: filtre.value, plage: Number(plage.value) };
    effacerRecherche.hidden = false;
    void chargerHistorique(1);
  });
  effacerRecherche.addEventListener('click', () => {
    reinitialiserRecherche();
    recherche.focus({ preventScroll: true });
    void chargerHistorique(1);
  });

  async function chargerHistorique(page) {
    if (!sessionAtelier.visible || historique.hidden || !autorise()) return;
    sessionAtelier.requeteHistorique?.abort();
    sessionAtelier.requeteHistorique = null;
    const imprimante = sessionAtelier.dernier?.imprimante;
    const criteres = criteresRecherche;
    resultatRecherche = null;
    sessionAtelier.pageHistorique = page;
    suiteHistorique = false;
    zoneRecherche.hidden = !imprimante;
    liste.replaceChildren();
    liste.removeAttribute('aria-busy');
    pagination(Boolean(imprimante));
    if (!imprimante) {
      statutHistorique.textContent = 'Sélectionnez une Kobra dans les Réglages pour consulter son historique.';
      return;
    }
    const controle = new AbortController();
    sessionAtelier.requeteHistorique = controle;
    liste.setAttribute('aria-busy', 'true');
    statutHistorique.textContent = criteres ? 'Recherche dans l’historique…' : 'Lecture de l’historique…';
    const lirePage = numero => jsonGet(RACINE + 'historique?' + new URLSearchParams({ page: numero, imprimante }),
      { signal: controle.signal });
    try {
      const resultat = criteres ? await rechercherHistorique(criteres, lirePage, controle.signal) : await lirePage(page);
      if (controle.signal.aborted || !autorise() || sessionAtelier.dernier?.imprimante !== imprimante) return;
      if (resultat.etat !== 'disponible') {
        statutHistorique.textContent = ERREURS_HISTORIQUE[resultat.etat] ?? 'Historique Anycubic indisponible.';
        return;
      }
      if (criteres) {
        resultatRecherche = resultat;
        afficherResultatsRecherche(page);
        return;
      }
      suiteHistorique = resultat.suite;
      const nombreImpressions = resultat.impressions.length;
      statutHistorique.textContent = nombreImpressions
        ? 'Page ' + sessionAtelier.pageHistorique + ' · ' + nombreImpressions + (nombreImpressions === 1 ? ' impression' : ' impressions')
        : page === 1 && !suiteHistorique ? 'Aucune impression remontée.' : 'Aucune impression sur cette page.';
      afficherImpressions(resultat.impressions);
    } catch {
      if (!controle.signal.aborted && autorise()) statutHistorique.textContent = 'Historique Anycubic indisponible.';
    } finally {
      if (sessionAtelier.requeteHistorique === controle) {
        sessionAtelier.requeteHistorique = null;
        liste.removeAttribute('aria-busy');
        pagination(false);
      }
    }
  }

  for (const [bouton, decalage] of [[precedent, -1], [suivant, 1], [relireHistorique, 0]]) {
    bouton.addEventListener('click', () => {
      if (bouton.getAttribute('aria-disabled') === 'true') return;
      const page = sessionAtelier.pageHistorique + decalage;
      if (decalage && resultatRecherche) afficherResultatsRecherche(page);
      else void chargerHistorique(page);
    });
  }

  return { fermerDetail, reinitialiserRecherche, chargerHistorique };
}
