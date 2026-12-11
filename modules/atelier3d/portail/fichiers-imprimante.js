import { el, api } from '/app/socle.js';

const ROUTE = '/admin/api/prive/atelier3d/fichiers-imprimante';
const LIBELLES = { interne: 'Stockage interne', usb: 'Clé USB' };

export function creerFichiersImprimante(autorise, apercu, gestion, tailleFichier, duree, preparerLancement,
  commandesActives = () => true) {
  const etat = el('p', { role: 'status', tabindex: '-1' });
  const retour = el('p', { role: 'status' });
  const chemin = el('ol', { classe: 'atelier3d-actions atelier3d-fil-dossiers' });
  const navigation = el('nav', { 'aria-label': 'Dossiers de l’imprimante', hidden: true }, chemin);
  const recherche = el('input', { id: 'atelier3d-recherche-stockage', type: 'search', maxlength: 100,
    placeholder: 'Rechercher dans ce dossier' });
  const tri = el('select', { id: 'atelier3d-tri-stockage' },
    el('option', { value: 'nom', texte: 'Nom' }), el('option', { value: 'taille', texte: 'Taille' }),
    el('option', { value: 'date', texte: 'Date' }), el('option', { value: 'duree', texte: 'Durée estimée' }));
  const filtres = el('form', { classe: 'atelier3d-filtres atelier3d-actions', 'aria-label': 'Recherche dans le stockage' },
    el('label', {}, 'Rechercher', recherche), el('label', {}, 'Trier', tri),
    el('button', { type: 'submit', texte: 'Rechercher' }));
  const relire = el('button', { type: 'button', texte: 'Actualiser' });
  const liste = el('ul', { classe: 'atelier3d-impressions' });
  const element = el('div', { hidden: true }, navigation, filtres, etat, retour,
    el('div', { classe: 'atelier3d-actions atelier3d-pagination' }, relire), liste);
  let requete, sourceActive, dossierActif = 'racine';
  let actionsMachine = [];

  function fermer() {
    requete?.abort();
    requete = null;
  }

  function actualiserCommandes() {
    for (const bouton of actionsMachine) bouton.hidden = !autorise();
  }

  async function charger(source, dossier = 'racine', replacerFocus = false) {
    if (element.hidden) return;
    if (source !== sourceActive) retour.textContent = '';
    sourceActive = source;
    dossierActif = dossier;
    fermer();
    apercu.fermer();
    gestion.fermer();
    const controle = new AbortController();
    requete = controle;
    const actualiserMateriel = commandesActives();
    relire.textContent = actualiserMateriel ? 'Actualiser' : 'Lire le cache';
    navigation.hidden = true;
    relire.setAttribute('aria-disabled', 'true');
    liste.setAttribute('aria-busy', 'true');
    liste.replaceChildren();
    actionsMachine = [];
    etat.textContent = 'Lecture du stockage…';
    if (replacerFocus) etat.focus({ preventScroll: true });
    try {
      const resultat = await api(ROUTE.replace('/admin/api/', '') + '?' + new URLSearchParams({ source, dossier,
        q: recherche.value.slice(0, 100), tri: tri.value }), {
        ...(actualiserMateriel ? { method: 'POST', corps: {} } : {}), signal: controle.signal,
      });
      if (controle.signal.aborted || element.hidden) return;
      const r = resultat.donnees;
      if (!resultat.ok || r?.etat !== 'disponible') {
        etat.textContent = r?.etat === 'imprimante_indisponible' ? 'L’imprimante doit être connectée pour afficher ses fichiers.'
          : r?.etat === 'cache_indisponible' ? 'Aucun relevé récent en cache. Activez les commandes pour actualiser le stockage.'
          : source === 'usb' ? 'Clé USB ou dossier indisponible.' : 'Dossier indisponible.';
        if (dossier !== 'racine') afficherChemin(source, []);
        return;
      }
      afficherChemin(source, r.navigation);
      etat.textContent = r.entrees.length ? '' : 'Ce dossier ne contient aucun fichier.';
      liste.replaceChildren(...r.entrees.map(fichier => {
        if (fichier.dossier) return el('li', {},
          el('button', { type: 'button', classe: 'atelier3d-ouvrir-fiche', texte: fichier.nom,
            'aria-label': 'Ouvrir le dossier ' + fichier.nom, onclick: () => void charger(source, fichier.reference, true) }));
        const supprimer = el('button', { type: 'button', texte: 'Supprimer',
          'aria-label': 'Supprimer ' + fichier.nom, 'aria-haspopup': 'dialog',
          onclick: event => gestion.ouvrir(fichier, event.currentTarget, [], source) });
        const formatAdmis = /\.gcode$/i.test(fichier.nom) || (source === 'interne' && /\.gcode\.3mf$/i.test(fichier.nom));
        const lancer = fichier.octets > 0 && formatAdmis ? el('button', { type: 'button', texte: 'Préparer l’impression',
          'aria-label': 'Préparer l’impression de ' + fichier.nom, 'aria-haspopup': 'dialog',
          onclick: event => preparerLancement(fichier, event.currentTarget, source) }) : null;
        if (fichier.octets !== null) actionsMachine.push(supprimer);
        if (lancer) actionsMachine.push(lancer);
        return el('li', {},
          el('strong', { texte: fichier.nom }),
          el('span', { texte: [tailleFichier(fichier.octets), Number.isFinite(fichier.duree_estimee) &&
            'Environ ' + duree(fichier.duree_estimee)].filter(Boolean).join(' · ') }),
          el('div', { classe: 'atelier3d-actions' },
            el('button', { type: 'button', texte: 'Afficher l’aperçu', 'aria-label': 'Aperçu de ' + fichier.nom,
              'aria-haspopup': 'dialog', onclick: event => apercu.ouvrir(fichier, event.currentTarget, source, commandesActives()) }),
            lancer, fichier.octets !== null ? supprimer : null));
      }));
      actualiserCommandes();
    } catch {
      if (!controle.signal.aborted && !element.hidden) etat.textContent = 'Stockage de l’imprimante indisponible.';
    } finally {
      if (requete === controle) {
        requete = null;
        relire.removeAttribute('aria-disabled');
        liste.removeAttribute('aria-busy');
      }
    }
  }

  function afficherChemin(source, niveaux) {
    const dossiers = [{ reference: 'racine', nom: LIBELLES[source] }, ...niveaux];
    chemin.replaceChildren(...dossiers.map(({ reference, nom }, index) => el('li', {},
      index === dossiers.length - 1 && reference === dossierActif ? el('span', { 'aria-current': 'location', texte: nom })
        : el('button', { type: 'button', texte: nom, onclick: () => void charger(source, reference, true) }))));
    navigation.hidden = false;
  }

  function actualiser() {
    if (!requete) void charger(sourceActive, dossierActif);
  }

  relire.addEventListener('click', actualiser);
  filtres.addEventListener('submit', event => {
    event.preventDefault();
    void charger(sourceActive, dossierActif, true);
  });
  return { element, fermer, charger, actualiser, actualiserCommandes,
    afficherResultat(message) { retour.textContent = message; actualiser(); } };
}
