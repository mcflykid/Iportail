// Réglages > Apps : liste des apps du portail (refonte du 8/12/2026, proposition A validée par le propriétaire).
// Une phrase dit ce qu’on regarde, les apps sont rangées en « Activées » et « Désactivées », chacune avec un interrupteur
// qui demande confirmation ; la fiche s’ouvre d’un toucher sur le nom. Les raccourcis vers des sites suivent.
import { el } from '/app/dom.js';
import { imageIconeApp } from '/app/icones-apps.js';
import { correspondRecherche, emplacementApp } from './reglages-modele.js';
import { groupe, interrupteur } from './composants-ios.js';
import { filtrerCatalogue, libelleEtat, PREFIXE_FICHE } from './catalogue-apps.js';

const INTRO = 'Les apps de votre portail. Une app désactivée quitte l’accueil mais garde ses réglages et ses données.';

// Ligne d’une app : le nom ouvre la fiche, l’interrupteur active ou désactive (un bouton ne peut pas contenir de case à cocher).
function ligneAppReglages(catalogue, e, ouvrir, basculer) {
  const peutBasculer = !e.operation && (e.actions.includes('activer') || e.actions.includes('desactiver'));
  const problemeStockage = e.problemeStockage && !e.operation;
  const valeur = e.operation || e.redemarrageRequis || e.statut === 'indisponible' ? libelleEtat(e)
    : peutBasculer ? null : e.statut === 'active' ? 'Toujours active' : libelleEtat(e);
  const controle = peutBasculer ? interrupteur(e.statut === 'active', (v) => basculer(e.id, v, controle)) : null;
  if (controle) {
    controle.dataset.bascule = e.id;
    controle.setAttribute('aria-label', (e.statut === 'active' ? 'Désactiver ' : 'Activer ') + e.nom);
  }
  return el('div', { classe: 'ios-ligne avec-icone reg-app cat-ligne' },
    el('button', { type: 'button', classe: 'reg-app-ouvrir', 'data-destination': 'app-' + e.id,
      onclick: () => ouvrir(PREFIXE_FICHE + e.id, 'app-' + e.id) },
    catalogue.icone(e), el('span', { classe: 'ios-texte' }, el('span', { classe: 'ios-titre', texte: e.nom }),
      el('span', { classe: problemeStockage ? 'ios-sous reg-app-stockage' : 'ios-sous',
        texte: problemeStockage ? libelleEtat(e) : e.sousTitre || e.categorie })),
    valeur && !problemeStockage ? el('span', { classe: 'ios-valeur', texte: valeur }) : null),
  controle);
}

export function sectionApps(o) {
  const { ctx, catalogue, ligne, recherche } = o;
  const m = ctx.modele();
  const zone = el('div', { classe: 'ios-apps-resultats' });
  const resultats = el('p', { classe: 'ios-visuellement-cache', role: 'status' });
  const champ = o.rechercheDetail('Rechercher dans les apps', recherche(), (valeur) => { recherche(valeur); dessiner(); }, zone);
  champ.querySelector('input').dataset.destination = 'recherche-catalogue';
  const basculer = (id, actif, source) => { o.bascule(id); catalogue.basculer(id, actif, o.racine, source); };
  // Résultat d’une bascule faite depuis cette liste : la réponse du serveur, jamais une hypothèse locale.
  const statut = el('p', { classe: 'ios-pied cat-statut', role: 'status', 'aria-live': 'polite' });
  const message = o.bascule() && catalogue.message();
  if (message) { statut.textContent = message.texte; statut.classList.toggle('rouge', !message.ok); }

  function dessiner() {
    const valeur = recherche();
    const apps = catalogue.apps();
    const idsModules = new Set(apps.map((a) => a.id));
    const etat = catalogue.etat();
    const entrees = etat === 'ok'
      ? filtrerCatalogue(apps, { vue: 'installees', recherche: valeur }).toSorted((a, b) => a.nom.localeCompare(b.nom, 'fr')) : [];
    const raccourcis = Object.entries(m.apps).filter(([id, a]) => !idsModules.has(id) && !idsModules.has(a.systeme)
      && correspondRecherche(valeur, a.label, emplacementApp(m, id, ctx.pageActuelle()).libelle));
    const total = entrees.length + raccourcis.length;
    const rechercheActive = Boolean(valeur.trim());
    resultats.textContent = rechercheActive && etat === 'ok' ? `${total} résultat${total === 1 ? '' : 's'}` : '';
    const focusAvant = zone.contains(document.activeElement) ? document.activeElement.dataset.destination : null;
    const lignes = (liste) => liste.map((e) => ligneAppReglages(catalogue, e, o.ouvrirFiche, basculer));
    const actives = entrees.filter((e) => e.statut === 'active'), inactives = entrees.filter((e) => e.statut !== 'active');
    const vide = (texte) => [el('p', { classe: 'ios-pied', texte })];
    // Pendant une recherche, un groupe vide disparaît ; sans aucun résultat, un seul message.
    const colonne = (titre, liste, videTexte, pied) => liste.length ? groupe(`${titre} (${liste.length})`, lignes(liste), pied)
      : rechercheActive ? null : groupe(`${titre} (0)`, vide(videTexte));
    const groupes = etat === 'ok' && rechercheActive && !total ? [groupe(null, vide('Aucun résultat.'))]
      : etat === 'ok' ? [el('div', { classe: 'reg-haut' }, colonne('Activées', actives, 'Aucune app activée.'),
        colonne('Désactivées', inactives, 'Aucune app désactivée.', 'Réglages et données sont conservés : réactivez-les quand vous voulez.'))]
      : [groupe(null, etat === 'erreur'
        ? [ligne({ titre: 'Catalogue indisponible', sousTitre: 'Réessayer', destination: 'actualiser-apps', onclick: charger })]
        : vide(etat === 'session' ? 'Une session administrateur est nécessaire pour gérer les apps.' : 'Chargement des apps…'))];
    if (raccourcis.length) groupes.push(groupe('Raccourcis vers des sites', raccourcis.toSorted(([, a], [, b]) => a.label.localeCompare(b.label, 'fr'))
      .map(([id, a]) => ligne({ icone: a.icone ? imageIconeApp(a.icone, { classe: 'ios-pict photo' }, { id }) : null,
        pict: 'grille', couleur: 'gris', titre: a.label, sousTitre: emplacementApp(m, id, ctx.pageActuelle()).libelle,
        destination: 'app-' + id, chevron: true, onclick: () => o.ouvrirFiche(id, 'app-' + id) })),
    'Des liens vers des sites ou des services : ils se placent sur l’accueil ou dans le Dock.'));
    zone.replaceChildren(...groupes);
    if (focusAvant) (zone.querySelector(`[data-destination="${CSS.escape(focusAvant)}"]`)
      ?? champ.querySelector('input')).focus({ preventScroll: true });
  }
  async function charger() {
    const attente = catalogue.charger();
    dessiner();
    await attente;
    if (zone.isConnected) dessiner();
  }
  dessiner();
  if (catalogue.etat() === 'attente') void charger();
  return [el('p', { classe: 'reg-intro', texte: INTRO }),
    el('div', { classe: 'ios-gestion-apps' }, el('div', { classe: 'ios-apps-outils' }, champ, o.versAppStore, resultats), zone), statut];
}
