import { actualiserActionsModules, definirExtensionsModules, interfaceModule as extensionPrivee } from './extensions-modules.js';
import { chargerScriptModule } from './chargement-modules.js';
import { definirContributionsReglages } from './recherche-reglages.js';
import { definirContributionsNotifications } from './notifications-apps.js';
import { chargerFeuille } from './feuilles.js';
import { surveillerSource, viderSourcesPrivees } from './rafraichissement.js';
import { APPS_SOURCES } from './apps-sources-modele.js';
import { fenetresDeLApp, fermerFenetreReduite, fermerFenetresPrivees, restaurerFenetre } from './fenetres.js';
import { directionPage } from './navigation-clavier.js';
// Page du portail : Réglages s’ouvre en visiteur, la session débloque la gestion.
import { el, svg, jsonGet, invaliderReponsesPrivees } from './dom.js';
import { $, appliquerFond, rendre, majPoints, pageCourante, allerPage, appSystemePublique } from './affichage.js';
import { suivreDefilement, suivrePageAuRedimensionnement, suivreVoileStatut } from './defilement.js';
import { dockFixe } from './accueil-modele.js';
import { installerRecherche } from './recherche.js';
import { ouvrirReglagesVisiteur, reglagesVisiteur } from './reglages-visiteur.js';
import { actualiserPastilles } from './pastilles-appareils.js';
import { actionsContextuelles, installerMenuContextuel, ouvertureContextuelle } from './menu-contextuel.js';
import { etat, demanderConnexion, api, setCsrf, lireCsrf, signalerChangementVerrou } from './connexion.js';
import { installerEcranVerrouille } from './ecran-verrouille.js';
import { renouvelerContextesPrives } from './contexte-app.js';
import { serviceDeCarte } from './services-cartes.js';
import { ouvrirFicheService } from './fiche-service.js';
import { definirModules, definirInterfacesModules, interfaceModule, idsInterfacesModules, definirWidgetsModules, moduleDisponible, avecEquipementsNatifs, redirigerReseauHistorique } from './modules-apps.js';
const versionInterface = new URL(import.meta.url).search;
function definirExtensions(d) {
  definirExtensionsModules(d?.extensionsModules);
  definirWidgetsModules(d?.widgetsModules);
  definirInterfacesModules(d?.interfacesModules);
  definirContributionsReglages(d?.contributionsModules?.reglages);
  definirContributionsNotifications(d?.contributionsModules?.notifications);
}
let suivisPastilles = [];
function suivrePastillesModules(autorise) {
  for (const arreter of suivisPastilles) arreter();
  const suivis = suivisPastilles = [];
  if (!autorise()) return;
  for (const id of idsInterfacesModules()) {
    const ui = interfaceModule(id);
    if (!ui.pastille || !moduleDisponible(id) || !document.querySelector(`[data-systeme="${id}"]`)) continue;
    const actif = () => suivis === suivisPastilles && autorise() && moduleDisponible(id);
    void chargerScriptModule(id, ui.script).then(module => {
      if (!actif()) return;
      const arreter = module.suivrePastille?.(actif, surveillerSource);
      if (typeof arreter === 'function') suivis.push(arreter);
    }).catch(() => { /* Une pastille indisponible laisse son icône utilisable. */ });
  }
}
import { definirRegion, formaterHeure, fuseauReglages, localeReglages } from './region.js';
import { installerModaliteEntree } from './modalite-entree.js';

installerModaliteEntree();   // pas de cadres de sélection fantômes au toucher/souris (voir modalite-entree.js)

// Fichiers (remplace FileBrowser) : module chargé à la demande, comme l'éditeur.
async function ouvrirFichiers(options) {
  const { ouvrirFichiers: ouvrir } = await import('/app/modules/fichiers/fichiers.js');
  return ouvrir(options);
}

let vueEditeur = null, actionEditeur = null, fermerMenu = () => {};
let dernierePublique, repriseSession, nomAdministrateur, centreNotifications, centreControle, gestesCentres, ecranVerrouille;
let chargementCentres;
let verrouServeur = false, changementVerrou = false, revisionVerrou = 0;
let initialisationSession = true, synchronisationDemandee = false, synchronisationEnCours = false;
let brouillonEdition = null;
let fenetreVisiteur, versionSession = 0;
let disposition = null, deverrouille = false, enEdition = false, privees = false, recherche, verrouillageEnCours = false;

const avis = (texte) => {
  if (verrouServeur) return;
  const n = el('div', { classe: 'avis', role: 'status', texte }); document.body.append(n); setTimeout(() => n.remove(), 4500);
};
function sessionPourCentres() {
  const jeton = lireCsrf();
  return deverrouille && Boolean(jeton) && jeton !== 'essai';
}

// Les centres ne s'ouvrent que sur l'accueil : ni pendant le verrouillage, ni en modification, ni par-dessus une autre fenêtre.
const autoriseCentres = () => !verrouillageEnCours && !verrouServeur && !changementVerrou && !enEdition && $('connexion').hidden && !document.querySelector('dialog[open]');

async function installerCentres() {
  const [{ installerCentreNotifications }, { installerCentreControle }, { installerGestesCentres }] = await Promise.all([
    import('./centre-notifications.js'), import('./centre-controle.js'), import('./gestes-centres.js'),
  ]);
  // La session peut avoir expiré pendant le téléchargement.
  if (!sessionPourCentres()) return;
  centreNotifications ??= installerCentreNotifications({
    surCompte: (n) => gestesCentres?.compte(n),
    ouvrirIncident: ({ type, incident }, source, surFermeture) => {
      if (!autoriseFiche() || !/^service-[a-z]+$/.test(type) || !Number.isSafeInteger(incident) || incident < 1) return false;
      ouvrirEtatService(type.slice('service-'.length), { source, incident, surFermeture });
      return true;
    },
  });
  const verrouiller = () => void modifierVerrou(true);
  centreControle ??= installerCentreControle({
    lireDisposition: () => disposition,
    // Une écriture du Centre de contrôle (thème, Ne pas déranger) s'applique aussitôt à l'écran.
    surDisposition: (d) => { if (disposition && d.rev > disposition.rev) { disposition = d; appliquerReglages(); centreControle?.redessiner(); } },
    moduleDisponible,
    ouvrirReglages: () => ouvrirReglages(),
    autorise: autoriseCentres,
    verrouiller,
  });
  gestesCentres ??= installerGestesCentres({
    ouvrirNotifications: () => centreNotifications?.ouvrir(),
    ouvrirControle: () => centreControle?.ouvrir(),
    autorise: autoriseCentres,
    verrouiller,
  });
  actualiserCentre();
}

function actualiserCentre() {
  const sessionCentre = sessionPourCentres();
  if (sessionCentre && (!centreNotifications || !centreControle || !gestesCentres)) {
    chargementCentres ??= installerCentres().catch(() => {
      if (sessionPourCentres()) avis('Impossible de charger les centres.');
    }).finally(() => { chargementCentres = null; });
    return chargementCentres;
  }
  centreNotifications?.actualiser(sessionCentre);
  centreControle?.actualiser(sessionCentre);
  gestesCentres?.actualiser(sessionCentre, () => centreNotifications?.nonLues() ?? 0);
}
function commandeDansWidget(e, bouton) {
  if (e.defaultPrevented) return true;
  if (!bouton?.classList.contains('carte')) return false;
  const commande = e.target.closest?.('button, a, input, select, textarea, [role="button"]');
  return Boolean(commande && commande !== bouton);
}
const autoriseAppPrivee = () => deverrouille && privees && !enEdition && !verrouillageEnCours;
const autoriseAppStore = () => sessionPourCentres() && !enEdition && !verrouillageEnCours;
const autoriseFiche = () => autoriseAppPrivee() && Boolean(lireCsrf() && lireCsrf() !== 'essai');
function ouvrirEtatService(id, options) {
  ouvrirFicheService(id, { ...options, autorise: autoriseFiche, nomCarte: idCarte => disposition.widgets[idCarte]?.label,
    carteAvecAcces: idCarte => ['prive-conteneur', 'prive-appareil', 'prive-catalogue'].includes(disposition.widgets[idCarte]?.type),
    ouvrirAcces: idCarte => ouvrirReglages({ page: { section: 'conteneurs', sous: idCarte } }),
  });
}
const ouvrirMaisonPortail = (onglet, source) => moduleDisponible('maison') && import('/app/modules/maison/maison.js').then(({ ouvrirMaison }) => ouvrirMaison({ onglet, source, autorise: autoriseAppPrivee,
  surDisposition: (d) => { if (d.rev > disposition.rev) disposition = d; },
})).catch(() => avis('Impossible d’ouvrir Maison.'));
// La rubrique Réseau vit dans Freebox : les anciens liens vers Réglages › Réseau y aboutissent.
const ouvrirFreeboxPortail = (rubrique) => moduleDisponible('freebox') && autoriseAppPrivee() && import('/app/modules/freebox/freebox.js')
  .then(({ ouvrirFreebox }) => ouvrirFreebox({ autorise: autoriseAppPrivee, rubrique })).catch(() => avis('Impossible d’ouvrir Freebox.'));
addEventListener('ouvrir-freebox-reseau', () => { void ouvrirFreeboxPortail('Réseau'); });   // recherche de Réglages
// L’éditeur garde toutes les positions, y compris celles d’un module retiré.
function dispositionVisible() {
  return redirigerReseauHistorique(autoriseAppPrivee() ? avecEquipementsNatifs(disposition) : disposition);
}

function afficher() {
  majCadenas();
  rendre(dispositionVisible(), { privees, session: deverrouille, garderDock: true });
  actualiserPastilles(deverrouille, disposition.reglages.pastillesAppareils);
  actualiserCentre();
  suivrePastillesModules(autoriseAppPrivee);
}
// Cadenas en haut à droite : visible seulement quand la session est ouverte ; il déverrouille la modification (taille, déplacement).
// En modification, le CSS fait s'effacer le cadenas en fondu pendant que la pastille « Terminer » prend sa place.
function majCadenas() { const c = $('cadenas'); if (c) c.hidden = !deverrouille; document.body.classList.toggle('session-ouverte', deverrouille); }

// Seul le masquage volontaire est conservé lors du rechargement de l’onglet.
function memoriserMasquagePrivees(masquees) {
  try {
    if (masquees) sessionStorage.setItem('nexus-privees', '0');
    else sessionStorage.removeItem('nexus-privees');
  } catch { /* stockage indisponible */ }
}

function masquagePriveesRetenu() {
  try { return sessionStorage.getItem('nexus-privees') === '0'; }
  catch { return false; }
}

// Les fenêtres s'ouvrent depuis l'élément touché (comme l'ouverture d'une app sur iPad) : on mémorise son centre.
function origineAnimation(n) { if (!n) return; const r = n.getBoundingClientRect(); document.documentElement.style.setProperty('--origine', `${Math.round(r.left + r.width / 2)}px ${Math.round(r.top + r.height / 2)}px`); }

function appliquerReglages() {
  const r = disposition.reglages;
  definirRegion(r);   // Langue et région : 24 h / 12 h, premier jour de la semaine, unités
  appliquerFond(deverrouille ? r : reglagesVisiteur(r), disposition);
}

async function chargerPublic() {
  dernierePublique = await jsonGet('/api/disposition');
  if (!deverrouille) afficherVuePublique();
}

function appliquerVerrou() {
  if (verrouServeur) return;
  verrouServeur = true;
  revisionVerrou++;
  invaliderReponsesPrivees();
  renouvelerContextesPrives(false);
  deverrouille = false;
  privees = false;
  dispatchEvent(new Event('fermer-editeur-verrou'));
  nettoyerVuePrivee();
  afficherVuePublique();
  ecranVerrouille ??= installerEcranVerrouille({
    deverrouiller: () => modifierVerrou(false), expirer: expirerSession, moduleDisponible,
  });
  ecranVerrouille.verrouiller();
}

function expirerSession() { dispatchEvent(new Event('session-expiree')); }

async function modifierVerrou(verrouillee) {
  if (changementVerrou || verrouillee === verrouServeur || !lireCsrf() || lireCsrf() === 'essai') return false;
  changementVerrou = true;
  const session = versionSession;
  revisionVerrou++;
  try {
    const action = verrouillee ? 'verrouiller' : 'deverrouiller';
    const r = await api('prive/securite/' + action, { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (session !== versionSession) return false;
    if (r.statut === 401) { expirerSession(); return false; }
    const confirme = r.ok && r.donnees?.verrouillee === verrouillee;
    if (confirme) signalerChangementVerrou();
    if (confirme && verrouillee) { appliquerVerrou(); return true; }
    // Une coupure peut masquer la confirmation. Seul l'état relu permet alors de changer la vue.
    const e = confirme || r.statut === 0 ? await etat() : null;
    if (session !== versionSession) return false;
    if (e?.connecte === false) { expirerSession(); return false; }
    if (e?.connecte && e.verrouillee === verrouillee) {
      if (!confirme) signalerChangementVerrou();
      if (verrouillee) { appliquerVerrou(); return true; }
      return await reprendreSession(e, { restaurerPrivees: true, session });
    }
    if (verrouillee) avis('Impossible de verrouiller le portail. Réessayez.');
    return false;
  } finally {
    changementVerrou = false;
    if (synchronisationDemandee) void synchroniserVerrou();
  }
}

async function synchroniserVerrou() {
  if (initialisationSession) { synchronisationDemandee = true; return; }
  if (!lireCsrf() || lireCsrf() === 'essai') return;
  synchronisationDemandee = true;
  if (synchronisationEnCours || changementVerrou) return;
  synchronisationEnCours = true;
  try {
    while (synchronisationDemandee && !changementVerrou) {
      synchronisationDemandee = false;
      const session = versionSession, revision = revisionVerrou;
      const e = await etat();
      if (session !== versionSession || revision !== revisionVerrou || synchronisationDemandee || !e) continue;
      if (!e.connecte) { expirerSession(); break; }
      if (e.verrouillee || verrouServeur) await reprendreSession(e, { restaurerPrivees: true, session });
    }
  } finally { synchronisationEnCours = false; }
}

// La disposition privée n'est réinstallée qu'après une lecture autorisée.
async function reprendreSession(e, { restaurerPrivees = false, session = versionSession } = {}) {
  if (session !== versionSession || !e?.connecte) return false;
  if (brouillonEdition?.csrf !== e.csrf) brouillonEdition = null;
  setCsrf(e.csrf);
  if (e.verrouillee === true) { appliquerVerrou(); return false; }
  if (!restaurerPrivees) memoriserMasquagePrivees(false);
  const revision = revisionVerrou;
  const r = await api('disposition');
  if (session !== versionSession || revision !== revisionVerrou) return false;
  if (!r.ok || !Array.isArray(r.donnees?.pages)) {
    if (r.statut === 401) expirerSession();
    else if (!verrouServeur && r.statut !== 423) setCsrf(null);
    return false;
  }
  const sortDuVerrou = verrouServeur;
  if (sortDuVerrou) {
    verrouServeur = false;
    invaliderReponsesPrivees();
    renouvelerContextesPrives(true);
  }
  disposition = r.donnees;
  definirModules(disposition.modulesActifs);
  definirExtensions(disposition);
  nomAdministrateur = e.nomAdministrateur;
  privees = !(restaurerPrivees && masquagePriveesRetenu());
  deverrouille = true;
  appliquerReglages();
  afficher();
  ecranVerrouille?.fermer();
  if (sortDuVerrou && brouillonEdition) avis('Rouvrez l’éditeur de l’accueil pour reprendre vos modifications.');
  // Vraie session : signaler ce qui s’est passé sur d’autres appareils depuis la dernière visite de celui-ci.
  if (e.nomAdministrateur !== undefined && e.csrf && e.csrf !== 'essai') void signalerNouveautesConnexion(e.csrf);
  return true;
}

// Une fois par session (jeton CSRF propre à chacune) : le module d’administration n’est chargé qu’après la connexion.
let nouveautesSignalees = null;
async function signalerNouveautesConnexion(session) {
  if (nouveautesSignalees === session) return;
  nouveautesSignalees = session;
  try {
    const { afficherNouveautesConnexion } = await import('/admin/app/nouveautes-connexion.js');
    await afficherNouveautesConnexion({ api, ouvrirJournal: () => ouvrirReglages({ page: { section: 'journal' } }),
      actuelle: () => lireCsrf() === session,
      occupe: () => enEdition || ouvertureEnCours || verrouServeur
        || Boolean(document.querySelector('dialog[open], .menu-contextuel:not([hidden]), .bibliotheque-active')) });
  } catch { /* La feuille est une aide : son absence ne bloque jamais l’accueil. */ }
}

function nettoyerVuePrivee() {
  centreNotifications?.actualiser(false);
  centreControle?.actualiser(false);
  gestesCentres?.actualiser(false);
  fermerFenetresPrivees();
  for (const dialogue of document.querySelectorAll(
    '.cal-fenetre[open], .maison-fenetre[open], .fichiers-fenetre[open], .actualites-fenetre[open], .dossier-carte[open], .act-dialogue[open], .camera-direct[open]',
  )) dialogue.close();
  fermerMenu();
  recherche?.fermer();
  viderSourcesPrivees();
}

function afficherVuePublique() {
  disposition = dernierePublique;
  definirModules(disposition?.modulesActifs);
  definirExtensions(disposition);
  if (!disposition) return;
  appliquerReglages();
  afficher();
}

async function reverrouiller(message, retourReglages = false) {
  revisionVerrou++;
  verrouillageEnCours = true;
  deverrouille = false;
  verrouServeur = false;
  privees = false;
  nomAdministrateur = null;
  brouillonEdition = null;
  setCsrf(null);
  memoriserMasquagePrivees(false);
  nettoyerVuePrivee();
  afficherVuePublique();
  ecranVerrouille?.fermer();
  verrouillageEnCours = false;
  if (retourReglages) ouvrirModeVisiteur();
  if (message) avis(message);
  try { await chargerPublic(); }
  catch { /* la dernière vue publique reste affichée si le réseau est indisponible */ }
}

async function sessionActive() {
  await repriseSession;
  if (!deverrouille) return false;
  const e = await etat();
  if (!e) throw new Error('Session indisponible');
  if (!e.connecte) {
    void reverrouiller('Session expirée.');
    return false;
  }
  if (e.verrouillee) appliquerVerrou();
  if (!deverrouille) return false;
  setCsrf(e.csrf);
  nomAdministrateur = e.nomAdministrateur;
  return true;
}

async function connecterDepuisCarte(suite, { sessionReelle = false } = {}) {
  await repriseSession;
  if (deverrouille) return suite;
  let e = await etat();
  if (!e) return 'Connexion administrateur indisponible.';
  if (!e.configure) { location.href = '/admin/'; return; }
  if (!e.connecte) {
    if (e.repriseLocale) {
      if (sessionReelle) return 'Une session administrateur est nécessaire pour ouvrir l’atelier.';
      const retour = await api('reprendre-local', { method: 'POST', corps: {} });
      if (!retour.ok) return 'Accès local indisponible.';
    } else if (!(await demanderConnexion({ exige2fa: e.exige2fa, utilisateur: e.utilisateur === true }))) return;
    e = await etat();
  }
  return await reprendreSession(e) ? suite : 'Connexion administrateur indisponible.';
}

// Après une connexion, on reste sur l’accueil : Réglages visiteur se ferme et rien d’autre ne s’ouvre.
function revenirAccueil() {
  if (document.documentElement.dataset.entree === 'clavier') document.querySelector('#dock [data-systeme="reglages"]')?.focus({ preventScroll: true });
}

function ouvrirModeVisiteur() {
  if (fenetreVisiteur?.open || restaurerFenetre('reglages-visiteur')) return;
  fenetreVisiteur = ouvrirReglagesVisiteur({
    connecter: () => connecterDepuisCarte(revenirAccueil),
    lireReglages: () => reglagesVisiteur(dernierePublique.reglages),
    actualiser: appliquerReglages,
  });
}

let ouvertureEnCours = false;   // un double clic (dock, cadenas) ne doit pas ouvrir deux éditeurs
// Raccourcis propres à une app du portail dans son menu d'appui long (comme « Wi-Fi », « Bluetooth » sur iPadOS).
// Seuls ceux que le portail sait ouvrir sont proposés : sections de Réglages, onglets de Maison.
function raccourcisDeLApp(systeme, source) {
  if (systeme === 'reglages') {
    return [['Notifications', 'notifications'], ['Salons Discord', 'notifications', 'discord'], ['Activité', 'activite']]
      .map(([texte, section, sous]) => ({ texte, action: () => ouvrirReglages({ page: { section, sous } }) }));
  }
  if (systeme === 'freebox' && privees) {
    return ['Réseau', 'Wi-Fi'].map((texte) => ({ texte, action: () => ouvrirFreeboxPortail(texte) }));
  }
  if (systeme === 'maison' && privees) {
    return ['Caméras', 'Électricité', 'Activité'].map((texte) => ({ texte, action: () => ouvrirMaisonPortail(texte, source) }));
  }
  return [];
}

async function ouvrirReglages({ edition = false, actionInitiale, page, source } = {}) {
  if (enEdition || ouvertureEnCours || verrouillageEnCours || verrouServeur) return;
  if (page?.section === 'reseau') { void ouvrirFreeboxPortail('Réseau'); return; }   // ancien lien : la page Réseau est dans Freebox
  if (!edition && !page && restaurerFenetre('reglages')) return;
  const depuisDock = Boolean(source?.closest('#dock'));
  ouvertureEnCours = true;
  try {
    if (!(await sessionActive())) { if (!verrouServeur) ouvrirModeVisiteur(); return; }
    if (page) fermerFenetreReduite('reglages');
    origineAnimation(document.querySelector('[data-systeme="reglages"]'));
    enEdition = true;
    if (!document.querySelector('link[href="/admin/app/editeur.css"]')) {
      document.head.append(el('link', { rel: 'stylesheet', href: '/admin/app/editeur.css' }));
    }
    const { lancerEditeur } = await import('/admin/app/editeur.js');
    if (!deverrouille) { enEdition = false; return; }
    const csrf = lireCsrf();
    const reserve = brouillonEdition?.csrf === csrf ? brouillonEdition.donnees[0] : null;
    lancerEditeur({
      disposition, brouillon: reserve, privees, nomAdministrateur, demarrerEnEdition: edition, actionInitiale, surMenu: (f) => { actionEditeur = f; },
      ouvrirCentreNotifications: async () => {
        await actualiserCentre();
        if (sessionPourCentres()) centreNotifications?.ouvrir();
      },
      surRepriseBrouillon: () => {
        if (brouillonEdition?.donnees[0] !== reserve) return;
        brouillonEdition.donnees.shift();
        if (!brouillonEdition.donnees.length) brouillonEdition = null;
      },
      surVerrou: (donnees, { fusionne, repris }) => {
        if (brouillonEdition?.csrf !== csrf) brouillonEdition = { csrf, donnees: [] };
        const brouillons = brouillonEdition.donnees;
        if (fusionne && brouillons[0] === reserve) brouillons[0] = donnees;
        else if (repris) brouillons.unshift(donnees);
        else brouillons.push(donnees);
      },
      surChoixPrivees: (visibles) => memoriserMasquagePrivees(!visibles),
      pageReglages: page, surVue: (modele, privees) => { vueEditeur = { modele, privees }; actualiserCentre(); },
      surFin: (d, visibles) => {
        vueEditeur = null; enEdition = false;
        if (!deverrouille) return;
        if (d) disposition = d;
        const masquerPrivees = privees && !visibles;
        privees = Boolean(visibles);
        if (masquerPrivees) fermerFenetresPrivees();
        appliquerReglages(); afficher();
        if (depuisDock && document.documentElement.dataset.entree === 'clavier'
          && [document.body, document.getElementById('pages')].includes(document.activeElement)) {
          document.querySelector('#dock [data-systeme="reglages"]')?.focus({ preventScroll: true });
        }
        if (brouillonEdition) avis('Un brouillon reste disponible dans l’éditeur de l’accueil.');
      },
      verrouiller: (retourReglages, expiree) => {
        vueEditeur = null; enEdition = false;
        void reverrouiller(expiree ? 'Session expirée.' : 'Session fermée.', retourReglages);
      },
    });
  } catch {
    enEdition = false;
    const e = await etat();
    if (e && !e.connecte) await reverrouiller('Session expirée.', true);
    else avis('Impossible d’ouvrir les Réglages.');
  } finally { ouvertureEnCours = false; }
}

// Barre d'état comme sur iPad : heure et date à gauche, cadenas à droite quand la session est ouverte.
function majStatut() {
  const n = new Date(), locale = localeReglages();
  $('st-heure').textContent = formaterHeure(n);
  $('st-date').textContent = n.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseauReglages() })
    .replace(/^./, (c) => c.toLocaleUpperCase(locale));
  majCadenas();
}

async function demarrer() {
  // Le catalogue d'apps a changé les modules actifs : l'accueil se redessine sans recharger la page.
  addEventListener('modules-actifs', async (e) => {
    if (!Array.isArray(e.detail) || !disposition) return;
    disposition = { ...disposition, modulesActifs: e.detail };
    definirModules(e.detail);
    actualiserActionsModules();
    afficher();
    if (!deverrouille || verrouillageEnCours) return;
    const precedente = disposition;
    const r = await api('disposition');
    if (!r.ok || precedente !== disposition || !deverrouille || verrouillageEnCours) return;
    definirExtensions(r.donnees);
    disposition = { ...disposition, extensionsModules: r.donnees.extensionsModules, contributionsModules: r.donnees.contributionsModules, interfacesModules: r.donnees.interfacesModules, widgetsModules: r.donnees.widgetsModules };
    afficher();
  });
  addEventListener('session-verrouillee', () => {
    if (lireCsrf() && lireCsrf() !== 'essai' && !verrouServeur) {
      appliquerVerrou();
      signalerChangementVerrou();
      // Une réponse 423 en transit a pu précéder un déverrouillage déjà confirmé ailleurs.
      void synchroniserVerrou();
    }
  });
  addEventListener('actualiser-verrou', synchroniserVerrou);
  addEventListener('pageshow', (e) => { if (e.persisted) synchroniserVerrou(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) synchroniserVerrou(); });
  addEventListener('session-expiree', () => {
    versionSession++;
    brouillonEdition = null;
    memoriserMasquagePrivees(false);
    // Quand l’éditeur est actif, son écouteur ferme ses fenêtres avant de reverrouiller.
    if ((deverrouille || lireCsrf()) && !vueEditeur) void reverrouiller('Session expirée.');
  });
  // La vérification de session et la lecture de la disposition publique sont indépendantes.
  const versionInitiale = versionSession;
  const etatInitial = etat();
  // Portail injoignable au chargement (redémarrage, mise en ligne) : la page se remet seule dès qu'il répond, sans rechargement
  // à la main (amélioration du 26/11/2026). Nouvel essai toutes les 5 s, puis toutes les 30 s après une minute.
  try { await chargerPublic(); }
  catch {
    document.body.append(el('p', { classe: 'sans-js', role: 'status', texte: 'Portail momentanément indisponible. Nouvel essai automatique…' }));
    const debut = Date.now();
    const reessayer = async () => {
      try { const r = await fetch('/api/disposition', { cache: 'no-store' }); if (r.ok) { location.reload(); return; } } catch { /* toujours injoignable */ }
      setTimeout(reessayer, Date.now() - debut > 60_000 ? 30_000 : 5_000);
    };
    setTimeout(reessayer, 5_000);
    return;
  }
  document.body.classList.add('pret', 'entree'); setTimeout(() => document.body.classList.remove('entree'), 1800);   // entrée en cascade des éléments
  // Session déjà ouverte : la disposition privée ne s’affiche qu’après sa lecture autorisée.
  repriseSession = etatInitial.then(async (e) => {
    if (synchronisationDemandee) {
      synchronisationDemandee = false;
      e = await etat() ?? e;
    }
    if (versionSession !== versionInitiale) return false;
    // Aucune session à reprendre : la mémoire de session d’un onglet restauré disparaît.
    if (e?.connecte === false) { memoriserMasquagePrivees(false); viderSourcesPrivees(); }
    return reprendreSession(e, { restaurerPrivees: true, session: versionInitiale });
  }).catch(() => {}).finally(() => {
    initialisationSession = false;
    if (synchronisationDemandee) void synchroniserVerrou();
  });
  recherche = installerRecherche({ lire: () => ({ disposition: dispositionVisible(), session: deverrouille, privees,
      contenusPrives: autoriseFiche(), ouvrirService: (id, source) => ouvrirEtatService(id, { source }),
      ouvrirReglages: (section, sous) => ouvrirReglages({ page: { section, sous } }) }),
    autorisee: () => !verrouillageEnCours && !enEdition && $('connexion').hidden && !document.querySelector('dialog[open]') });
  $('ouvrir-recherche').addEventListener('click', recherche.ouvrir);
  fermerMenu = installerMenuContextuel({
    autorise: () => !verrouillageEnCours && $('connexion').hidden && !document.querySelector('dialog[open]'),
    surFond: () => { if (deverrouille && !enEdition) ouvrirReglages({ actionInitiale: [{}, 'edition'] }); },
    async options(n) {
      const session = deverrouille;
      // Fond d'une page : l'appui long entre directement en modification (comme sur iPadOS) ; le clic droit et la touche Menu
      // ouvrent ce petit menu (comme sur un bureau).
      if (n.classList.contains('page')) return deverrouille && !enEdition ? [
        { texte: 'Modifier l’écran d’accueil', action: () => ouvrirReglages({ actionInitiale: [{}, 'edition'] }) },
        { texte: 'Modifier le fond d’écran', action: () => ouvrirReglages({ actionInitiale: [{}, 'fond'] }) }] : [];
      const ouvrir = ouvertureContextuelle(n);
      const systeme = n.dataset.systeme;
      const fenetres = fenetresDeLApp(systeme, session);
      if (!session) return actionsContextuelles({ session, ouvrir, fenetres });
      if (n.dataset.biblioApp) {
        const id = n.dataset.biblioApp, d = vueEditeur?.modele || disposition;
        const natif = id.startsWith('systeme:');
        const placee = natif ? d.pages.some((pg) => pg.elements.some((e) => e.type === 'systeme' && e.id === id.slice(8))) || d.dock.includes(id) || dockFixe(id.slice(8))
          : d.pages.some((pg) => pg.elements.some((e) => e.type === 'app' && e.id === id)) || d.dock.includes(id)
          || Object.values(d.dossiers || {}).some((x) => x.enfants.includes(id));
        const placeDock = (!natif || appSystemePublique(id.slice(8))) && d.dock.filter((x) => !dockFixe(x)).length < 4;
        const cibleB = { type: 'app', id, biblio: true };
        return actionsContextuelles({ session, ouvrir, biblio: { placee, placeDock },
          changer: (...action) => actionEditeur ? actionEditeur(cibleB, ...action) : ouvrirReglages({ actionInitiale: [cibleB, ...action] }) });
      }
      const page = n.closest('.page');
      const type = n.dataset.type || (systeme && (!n.dataset.dock || dockFixe(n.dataset.dock)) ? 'systeme' : 'app');
      const cible = { type, id: n.dataset.id || n.dataset.dock || systeme,
        p: Number(page?.dataset.p), pageId: page?.dataset.pageId, dock: Boolean(n.dataset.dock),
        widgetActif: n.querySelector('.pile-element.actif')?.dataset.pileWidget };
      try {
        const { taillesContextuelles, variantesContextuelles, empilableContextuel } = await import('/admin/app/editeur.js');
        if (!deverrouille) return [];
        const d = vueEditeur?.modele || disposition;
        const tailles = taillesContextuelles(d, cible);
        const idCarte = cible.type === 'widget' ? cible.id : cible.widgetActif;
        const emplacement = d.pages[cible.p]?.elements.find((it) => it.type === cible.type && it.id === cible.id);
        const widget = d.widgets[idCarte];
        const conteneurOuCatalogue = ['prive-conteneur', 'prive-catalogue'].includes(widget?.type);
        const service = conteneurOuCatalogue ? null : serviceDeCarte(widget, emplacement);
        const etatService = service && autoriseFiche() ? () => ouvrirEtatService(service, { source: n }) : null;
        return actionsContextuelles({ session, ouvrir, type: cible.type, tailles, fenetres,
          etatService,
          raccourcis: raccourcisDeLApp(cible.type === 'systeme' ? systeme : null, n),
          variantes: variantesContextuelles(d, cible), empilable: empilableContextuel(d, cible),
          supprimable: !cible.dock || !dockFixe(cible.id),
          widgetActif: d.widgets[cible.widgetActif],
          changer: (...action) => actionEditeur ? actionEditeur(cible, ...action) : ouvrirReglages({ actionInitiale: [cible, ...action] }) });
      } catch { return actionsContextuelles({ session: false, ouvrir, fenetres }); }
    },
  });
  majStatut(); setInterval(majStatut, 15000);
  addEventListener('click', async (e) => {
    // « reseau » est l’ancien identifiant (widgets réseau, anciens raccourcis) : il ouvre la rubrique Réseau de Freebox.
    const bouton = e.target.closest?.('[data-systeme="freebox"], [data-systeme="reseau"], [data-systeme="synology"]');
    if (!bouton) return;
    const id = bouton.dataset.systeme === 'reseau' ? 'freebox' : bouton.dataset.systeme;
    if (commandeDansWidget(e, bouton) || !autoriseAppPrivee() || !moduleDisponible(id)) return;
    const rubrique = bouton.dataset.systeme === 'reseau' ? 'Réseau' : bouton.dataset.rubriqueFreebox;
    try {
      const ouvrir = id === 'freebox' ? (await import('/app/modules/freebox/freebox.js')).ouvrirFreebox
        : (await import('/app/modules/synology/synology.js')).ouvrirSynology;
      if (autoriseAppPrivee()) await ouvrir({ source: bouton, autorise: autoriseAppPrivee, nom: disposition.reglages.equipements?.synology, rubrique });
    } catch { avis(id === 'freebox' ? 'Impossible d’ouvrir Freebox.' : 'Impossible d’ouvrir Synology.'); }
  });
  function ouvrirEcranModule(id, bouton) {
    const declaree = interfaceModule(id);
    const historique = Object.hasOwn(APPS_SOURCES, id) && APPS_SOURCES[id];
    const application = extensionPrivee(id) ?? (historique || declaree);
    if (!application) return false;
    const autorise = application.publique
      ? () => !enEdition && !verrouillageEnCours
      : application.sessionReelle ? autoriseFiche : id === 'appstore' ? autoriseAppStore : autoriseAppPrivee;
    if (moduleDisponible(id) && autorise()) {
      origineAnimation(bouton);
      const prive = autoriseAppPrivee();
      const script = declaree?.script ?? '/app/modules/' + id + '/' + id + '.js';
      void Promise.all([chargerScriptModule(id, script), declaree?.feuille && chargerFeuille(declaree.feuille + versionInterface).catch(() => undefined)])
        .then(([{ ouvrirApp }]) => {
          if (moduleDisponible(id) && autorise()) return ouvrirApp({ source: bouton, autorise, prive, autoriseContenusPrives: autoriseAppPrivee,
            autorisePrive: () => deverrouille && !enEdition && !verrouillageEnCours });
        }).catch(() => avis('Impossible d’ouvrir ' + application.label + '.'));
    }
    return true;
  }
  addEventListener('click', e => {
    const bouton = e.target.closest?.('[data-ouvrir-module]');
    if (bouton && !e.defaultPrevented) ouvrirEcranModule(bouton.dataset.ouvrirModule, bouton);
  });
  const clicSysteme = (e) => {
    const bouton = e.target.closest('[data-systeme]');
    if (!bouton || commandeDansWidget(e, bouton) || enEdition || !moduleDisponible(bouton.dataset.systeme)) return;
    const idSource = bouton.dataset.systeme;
    if (idSource === 'maison') {
      if (!(deverrouille && privees)) return;
      origineAnimation(bouton);
      void ouvrirMaisonPortail(bouton.dataset.maisonEnergie === 'true' ? 'Énergie' : undefined, bouton);
      return;
    }
    if (ouvrirEcranModule(idSource, bouton)) return;
    if (bouton.dataset.systeme === 'reglages') { ouvrirReglages({ source: bouton }); return; }
    if (bouton.dataset.systeme === 'fichiers' && deverrouille && privees) {
      origineAnimation(bouton);
      void ouvrirFichiers({ source: bouton, autorise: () => deverrouille && privees && !enEdition }).catch(() => avis('Impossible d’ouvrir Fichiers.'));
      return;
    }
    if (bouton.dataset.systeme === 'hp' && autoriseAppPrivee()) {
      origineAnimation(bouton);
      void import('/app/modules/hp/hp.js').then(({ ouvrirHP }) => ouvrirHP({ source: bouton, autorise: autoriseAppPrivee }))
        .catch(() => avis('Impossible d’ouvrir l’imprimante HP.'));
      return;
    }

  };
  $('pages').addEventListener('click', clicSysteme); $('dock').addEventListener('click', clicSysteme);
  // Voie explicite pour lancer une app depuis Réglages (catalogue) : un relais éphémère dans #pages repasse par
  // les gestionnaires communs, donc par les mêmes contrôles d'accès que depuis l'accueil.
  addEventListener('ouvrir-app-systeme', async (e) => {
    // Réglages se ferme avec une animation : attendre que l'éditeur ait rendu la main avant de contrôler l'accès.
    for (let i = 0; i < 40 && enEdition; i++) await new Promise((fin) => setTimeout(fin, 25));
    const id = String(e.detail?.id ?? '');
    if (!/^[a-z][a-z0-9-]*$/.test(id)) return;
    if (!moduleDisponible(id)) { avis('Cette app n’est pas disponible.'); return; }
    const publique = (APPS_SOURCES[id] ?? interfaceModule(id))?.publique === true || ['calendrier', 'reglages'].includes(id);
    if (!publique && !(id === 'appstore' ? autoriseAppStore() : autoriseAppPrivee())) { avis('Ouverture impossible pour le moment.'); return; }
    const relais = el('button', { type: 'button', hidden: true, 'data-systeme': id });
    $('pages').append(relais);
    try { relais.click(); } finally { relais.remove(); }
  });
  // Rubrique de Réglages demandée par une app (Notifications : « Ouvrir le Journal »). Liste fermée de rubriques ;
  // ouvrirReglages vérifie ensuite la vraie session.
  addEventListener('ouvrir-rubrique-reglages', (e) => {
    const section = e.detail?.section;
    if (!['journal', 'conteneurs'].includes(section) || !autoriseAppPrivee()) return;
    // Accès d’un appareil : la fiche de son widget, sinon la liste.
    const sous = Object.entries(disposition.widgets).find(([, w]) => w.config?.appareil && w.config.appareil === e.detail.appareil)?.[0];
    void ouvrirReglages({ page: { section, sous } });
  });
  addEventListener('click', (e) => {
    const bouton = e.target.closest?.('[data-onglet-maison]');
    if (!bouton || !deverrouille || !privees || enEdition) return;
    origineAnimation(bouton);
    void ouvrirMaisonPortail(bouton.dataset.ongletMaison, bouton);
  });
  const cad = $('cadenas');
  cad.append(svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }), svg('path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' })));
  cad.addEventListener('click', () => { if (!enEdition && !document.querySelector('.bibliotheque-active')) ouvrirReglages({ edition: true }); });   // pas de déverrouillage depuis la bibliothèque d'apps
  const pages = $('pages');
  const accueilActif = () => !enEdition && !document.querySelector('dialog[open], .menu-contextuel:not([hidden])') && $('connexion').hidden;
  function changerPage(delta) {
    const i = pageCourante();
    const k = Math.max(0, Math.min(pages.querySelectorAll('.page').length - 1, i + delta));
    if (k === i) return false;
    allerPage(k);
    return true;
  }
  $('page-precedente').addEventListener('click', () => changerPage(-1));
  $('page-suivante').addEventListener('click', () => changerPage(1));
  addEventListener('keydown', (e) => {
    const direction = directionPage(e);
    if (direction && accueilActif() && changerPage(direction)) e.preventDefault();
    if (!e.defaultPrevented && e.key === 'Escape' && accueilActif()) {
      $('pages').querySelector('.bibliotheque-active .biblio-fermer')?.click();
    }
  });
  let cumul = 0, repos, pageChangee = false;
  pages.addEventListener('wheel', (e) => {
    if (!accueilActif() || e.ctrlKey || e.metaKey || e.target.closest('input,textarea,select')) return;
    const valeur = e.shiftKey ? e.deltaX || e.deltaY : e.deltaX;
    if (!valeur || !e.shiftKey && Math.abs(e.deltaY) > Math.abs(valeur)) return;
    e.preventDefault();
    clearTimeout(repos);
    repos = setTimeout(() => { cumul = 0; pageChangee = false; }, 170);
    if (pageChangee) return;
    if (Math.sign(cumul) !== Math.sign(valeur)) cumul = 0;
    cumul += valeur * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? pages.clientWidth : 1);
    if (Math.abs(cumul) >= 24) pageChangee = changerPage(Math.sign(cumul));
  }, { passive: false });
  const finDefilement = suivrePageAuRedimensionnement(pages, window, {
    lirePage: pageCourante,
    restaurerPage(i) {
      if (enEdition) return;
      const origine = pages.children[i];
      const id = origine?.dataset.pageId;
      const ancre = origine?.querySelector('.element');
      afficher();
      // Une page en portrait peut être la suite d’une page de paysage.
      const sections = [...pages.children];
      const memePage = (page) => page.dataset.pageId === id;
      const cible = ancre && sections.find(page => memePage(page) && [...page.children].some(n =>
        n.dataset.id === ancre.dataset.id && n.dataset.type === ancre.dataset.type));
      const rang = sections.indexOf(cible || sections.find(memePage));
      requestAnimationFrame(() => allerPage(rang < 0 ? Math.min(i, sections.length - 1) : rang, 'instant'));
    },
  });
  suivreDefilement(pages, () => { if (finDefilement()) majPoints(); });
  suivreVoileStatut(pages);
}
demarrer();
