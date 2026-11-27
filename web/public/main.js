import { fenetresDeLApp, fermerFenetresPrivees, restaurerFenetre } from './fenetres.js';
import { directionPage } from './navigation-clavier.js';
// Page du portail : Réglages s’ouvre en visiteur, la session débloque la gestion.
import { el, svg, jsonGet } from './dom.js';
import { $, appliquerFond, rendre, majPoints, pageCourante, pageReelle, allerPage } from './affichage.js';
import { suivreDefilement } from './defilement.js';
import { installerRecherche } from './recherche.js';
import { installerCentreNotifications } from './centre-notifications.js';
import { ouvrirReglagesVisiteur, reglagesVisiteur } from './reglages-visiteur.js';
import { actualiserPastilles } from './pastilles-appareils.js';
import { actionsContextuelles, installerMenuContextuel, ouvertureContextuelle } from './menu-contextuel.js';
import { etat, demanderConnexion, api, setCsrf, lireCsrf } from './connexion.js';
import { definirModules, moduleDisponible, sansRaccourciImprimante, avecEquipementsNatifs } from './modules-apps.js';
async function actualiserPastilleActualites(autorise) {
  if (moduleDisponible('actualites')) {
    try { await (await import('/app/modules/actualites/actualites.js')).actualiserPastilleActualites(autorise); } catch { /* pastille facultative */ }
  }
}
import { definirRegion, formaterHeure } from './region.js';
import { installerCentreControle } from './centre-controle.js';
import { installerModaliteEntree } from './modalite-entree.js';

installerModaliteEntree();   // pas de cadres de sélection fantômes au toucher/souris (voir modalite-entree.js)

// Fichiers (remplace FileBrowser) : module chargé à la demande, comme l'éditeur.
async function ouvrirFichiers(options) {
  for (const href of ['/app/modules/fichiers/fichiers.css']) if (!document.querySelector('link[href="' + href + '"]')) document.head.append(el('link', { rel: 'stylesheet', href }));
  const { ouvrirFichiers: ouvrir } = await import('/app/modules/fichiers/fichiers.js');
  return ouvrir(options);
}

let vueEditeur = null, actionEditeur = null, fermerMenu = () => {};
let dernierePublique, repriseSession, nomAdministrateur, centreNotifications, centreControle;
let fenetreVisiteur;
let disposition = null, deverrouille = false, enEdition = false, privees = false, recherche, verrouillageEnCours = false;

const avis = (texte) => {
  const n = el('div', { classe: 'avis', role: 'status', texte }); document.body.append(n); setTimeout(() => n.remove(), 4500);
};
function actualiserCentre() {
  const jeton = lireCsrf();
  const sessionCentre = deverrouille && Boolean(jeton) && jeton !== 'essai';
  if (sessionCentre) centreNotifications ??= installerCentreNotifications({ surCompte: (n) => centreControle?.compte(n) });
  centreNotifications?.actualiser(sessionCentre);
  // Centre de contrôle « Serveur » : même condition (session administrateur réelle), jamais sur l'écoute publique.
  if (sessionCentre) centreControle ??= installerCentreControle({
    lireDisposition: () => disposition,
    surDisposition: (d) => { if (disposition && d.rev > disposition.rev) disposition = d; },
    lirePrivees: () => privees,
    async basculerPrivees(visibles) {
      if (!deverrouille || enEdition || verrouillageEnCours) return;
      const masquer = privees && !visibles;
      privees = Boolean(visibles);
      if (masquer) fermerFenetresPrivees();
      memoirePrivees(privees); appliquerReglages(); afficher();
    },
    ouvrirReglages: () => ouvrirReglages(),
    ouvrirNotifications: () => centreNotifications?.ouvrir(),
    lireNonLues: () => centreNotifications?.nonLues() ?? 0,
    autorise: () => !verrouillageEnCours && !enEdition && $('connexion').hidden && !document.querySelector('dialog[open]'),
  });
  centreControle?.actualiser(sessionCentre);
}
const autoriseAppPrivee = () => deverrouille && privees && !enEdition && !verrouillageEnCours;
const ouvrirMaisonPortail = (onglet) => moduleDisponible('maison') && import('/app/modules/maison/maison.js').then(({ ouvrirMaison }) => ouvrirMaison({ onglet, autorise: autoriseAppPrivee,
  surDisposition: (d) => { if (d.rev > disposition.rev) disposition = d; },
})).catch(() => avis('Impossible d’ouvrir Maison.'));
// L’éditeur garde toutes les positions, y compris celles d’un module retiré.
function dispositionVisible() {
  let visible = disposition;
  if (deverrouille && !moduleDisponible('atelier3d')) visible = sansRaccourciImprimante(visible);
  return autoriseAppPrivee() ? avecEquipementsNatifs(visible) : visible;
}
function afficher() {
  rendre(dispositionVisible(), { privees, session: deverrouille }); majCadenas(); actualiserPastilles(deverrouille);
  actualiserCentre();
  void actualiserPastilleActualites(autoriseAppPrivee);
}
// Cadenas en haut à droite : visible seulement quand la session est ouverte ; il déverrouille la modification (taille, déplacement).
// En modification, le CSS fait s'effacer le cadenas en fondu pendant que la pastille « Terminer » prend sa place.
function majCadenas() { const c = $('cadenas'); if (c) c.hidden = !deverrouille; document.body.classList.toggle('session-ouverte', deverrouille); }

// Le choix « Pages privées » (affichées ou non) est retenu pendant la session, même si on recharge la page ; il s'efface quand la session se ferme.
const memoirePrivees = (v) => { try { if (v) sessionStorage.setItem('nexus-privees', '1'); else sessionStorage.removeItem('nexus-privees'); } catch { /* stockage indisponible : le choix n'est simplement pas retenu */ } };
const priveesRetenues = () => { try { return sessionStorage.getItem('nexus-privees') === '1'; } catch { return false; } };

// Les fenêtres s'ouvrent depuis l'élément touché (comme l'ouverture d'une app sur iPad) : on mémorise son centre.
function origineAnimation(n) { if (!n) return; const r = n.getBoundingClientRect(); document.documentElement.style.setProperty('--origine', `${Math.round(r.left + r.width / 2)}px ${Math.round(r.top + r.height / 2)}px`); }

function appliquerReglages() {
  const r = disposition.reglages;
  definirRegion(r);   // Langue et région : 24 h / 12 h, premier jour de la semaine, unités
  appliquerFond(deverrouille ? r : reglagesVisiteur(r), disposition);
}

async function chargerPublic() {
  dernierePublique = await jsonGet('/api/disposition');
  if (deverrouille) return;
  disposition = dernierePublique;
  definirModules(disposition?.modulesActifs);
  appliquerReglages();
  afficher();
}

// La disposition complète reste en mémoire pendant la session. Son affichage privé dépend du commutateur.
async function reprendreSession(e, { restaurerPrivees = false } = {}) {
  if (!e?.connecte) return false;
  setCsrf(e.csrf);
  const r = await api('disposition');
  if (!r.ok) { setCsrf(null); return false; }
  disposition = r.donnees;
  definirModules(disposition.modulesActifs);
  nomAdministrateur = e.nomAdministrateur;
  privees = restaurerPrivees && priveesRetenues();
  deverrouille = true;
  appliquerReglages();
  afficher();
  return true;
}

async function reverrouiller(message, retourReglages = false) {
  verrouillageEnCours = true;
  deverrouille = false;
  privees = false;
  nomAdministrateur = null;
  setCsrf(null);
  memoirePrivees(false);
  centreNotifications?.actualiser(false);
  centreControle?.actualiser(false);
  fermerFenetresPrivees();
  for (const dialogue of document.querySelectorAll(
    '.cal-fenetre[open], .maison-fenetre[open], .fichiers-fenetre[open], .actualites-fenetre[open], .dossier-carte[open], .act-dialogue[open], .conteneur-detail[open], .camera-direct[open]',
  )) dialogue.close();
  fermerMenu();
  recherche?.fermer();
  disposition = dernierePublique;
  definirModules(disposition?.modulesActifs);
  appliquerReglages();
  afficher();
  verrouillageEnCours = false;
  if (retourReglages) ouvrirModeVisiteur(ouvrirReglages);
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

function ouvrirModeVisiteur(suite) {
  if (fenetreVisiteur?.open || restaurerFenetre('reglages-visiteur')) return;
  fenetreVisiteur = ouvrirReglagesVisiteur({
    connecter: () => connecterDepuisCarte(suite),
    lireReglages: () => reglagesVisiteur(dernierePublique.reglages),
    actualiser: appliquerReglages,
  });
}

let ouvertureEnCours = false;   // un double clic (dock, cadenas) ne doit pas ouvrir deux éditeurs
// Raccourcis propres à une app du portail dans son menu d'appui long (comme « Wi-Fi », « Bluetooth » sur iPadOS).
// Seuls ceux que le portail sait ouvrir sont proposés : sections de Réglages, onglets de Maison.
function raccourcisDeLApp(systeme) {
  if (systeme === 'reglages') {
    return [['Notifications', 'notifications'], ['Salons Discord', 'notifications', 'discord'], ['Réseau', 'reseau'], ['Activité', 'activite']]
      .map(([texte, section, sous]) => ({ texte, action: () => ouvrirReglages({ page: { section, sous } }) }));
  }
  if (systeme === 'maison' && privees) {
    return ['Lumières', 'Caméras', 'Énergie', 'Activité'].map((texte) => ({ texte, action: () => ouvrirMaisonPortail(texte) }));
  }
  return [];
}

async function ouvrirReglages({ edition = false, actionInitiale, page } = {}) {
  if (enEdition || ouvertureEnCours || verrouillageEnCours) return;
  if (!edition && restaurerFenetre('reglages')) return;
  ouvertureEnCours = true;
  try {
    if (!(await sessionActive())) { ouvrirModeVisiteur(ouvrirReglages); return; }
    origineAnimation(document.querySelector('[data-systeme="reglages"]'));
    enEdition = true;
    if (!document.querySelector('link[href="/admin/app/editeur.css"]')) {
      document.head.append(el('link', { rel: 'stylesheet', href: '/admin/app/editeur.css' }));
    }
    const { lancerEditeur } = await import('/admin/app/editeur.js');
    lancerEditeur({
      disposition, privees, nomAdministrateur, demarrerEnEdition: edition, actionInitiale, surMenu: (f) => { actionEditeur = f; },
      ouvrirCentreNotifications: () => centreNotifications?.ouvrir(),
      pageReglages: page, surVue: (modele, privees) => { vueEditeur = { modele, privees }; actualiserCentre(); },
      surFin: (d, visibles) => {
        vueEditeur = null; enEdition = false;
        if (!deverrouille) return;
        if (d) disposition = d;
        const masquerPrivees = privees && !visibles;
        privees = Boolean(visibles);
        if (masquerPrivees) fermerFenetresPrivees();
        memoirePrivees(privees); appliquerReglages(); afficher();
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
  const n = new Date(), tz = { timeZone: 'Europe/Paris' };
  $('st-heure').textContent = formaterHeure(n);
  $('st-date').textContent = n.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...tz }).replace(/^./, (c) => c.toUpperCase());
  majCadenas();
}

async function demarrer() {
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
  // Session déjà ouverte (rechargement de la page, ou mode essai) : on la reprend pour afficher le cadenas, sans rien débloquer de visible.
  repriseSession = etat().then((e) => {
    if (e?.connecte === false) memoirePrivees(false);
    return reprendreSession(e, { restaurerPrivees: true });
  }).catch(() => {});
  const adresse = new URL(location.href);
  async function ouvrirImprimante(source) {
    const resultat = await connecterDepuisCarte(true, { sessionReelle: true });
    if (typeof resultat === 'string') return avis(resultat);
    if (!resultat) return;
    if (lireCsrf() === 'essai') return avis('Une session administrateur est nécessaire pour ouvrir l’atelier.');
    const autorise = () => deverrouille && !enEdition && !verrouillageEnCours && moduleDisponible('atelier3d');
    if (autorise()) {
      const { ouvrirAtelier3D } = await import('/app/modules/atelier3d/atelier3d.js');
      await ouvrirAtelier3D({ source, autorise });
    }
  }
  if (adresse.searchParams.get('ouvrir') === 'imprimante') {
    adresse.searchParams.delete('ouvrir');
    history.replaceState(history.state, '', adresse);
    void ouvrirImprimante().catch(() => avis('Impossible d’ouvrir l’atelier.'));
  }
  addEventListener('click', e => {
    const source = e.target.closest?.('a[href="/imprimante"]');
    if (!source || enEdition || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void ouvrirImprimante(source).catch(() => avis('Impossible d’ouvrir l’atelier.'));
  });
  recherche = installerRecherche({ lire: () => ({ disposition: dispositionVisible(), session: deverrouille, privees,
      ouvrirReglages: (section, sous) => ouvrirReglages({ page: { section, sous } }) }),
    autorisee: () => !verrouillageEnCours && !enEdition && $('connexion').hidden && !document.querySelector('dialog[open]') });
  $('ouvrir-recherche').addEventListener('click', recherche.ouvrir);
  fermerMenu = installerMenuContextuel({
    autorise: () => !verrouillageEnCours && $('connexion').hidden && !document.querySelector('dialog[open]'),
    surFond: () => { if (deverrouille && !enEdition) ouvrirReglages({ actionInitiale: [{}, 'edition'] }); },
    async options(n) {
      const session = deverrouille;
      // Le fond d'une page n'a plus de menu : l'appui long, le clic droit et la touche Menu entrent directement en mode modification
      // (comme sur iPadOS). Le fond d'écran reste à un geste, dans le menu de la pastille pinceau.
      if (n.classList.contains('page')) return [];
      const ouvrir = ouvertureContextuelle(n);
      const systeme = n.dataset.systeme;
      const fenetres = fenetresDeLApp(systeme, session);
      if (!session) return actionsContextuelles({ session, ouvrir, fenetres });
      if (n.dataset.biblioApp) {
        const id = n.dataset.biblioApp, d = vueEditeur?.modele || disposition;
        const natif = id.startsWith('systeme:');          // app native : placée sur une page, jamais dans le dock ni un dossier
        const placee = natif ? d.pages.some((pg) => pg.elements.some((e) => e.type === 'systeme' && e.id === id.slice(8))) || d.dock.includes(id.slice(8))
          : d.pages.some((pg) => pg.elements.some((e) => e.type === 'app' && e.id === id)) || d.dock.includes(id)
          || Object.values(d.dossiers || {}).some((x) => x.enfants.includes(id));
        const placeDock = !natif && d.dock.filter((x) => x !== 'reglages').length < 4;
        const cibleB = { type: 'app', id, biblio: true };
        return actionsContextuelles({ session, ouvrir, biblio: { placee, placeDock },
          changer: (...action) => actionEditeur ? actionEditeur(cibleB, ...action) : ouvrirReglages({ actionInitiale: [cibleB, ...action] }) });
      }
      const page = n.closest('.page');
      const cible = { type: n.dataset.type || (systeme ? 'systeme' : 'app'), id: n.dataset.id || n.dataset.dock || systeme,
        p: Number(page?.dataset.p), pageId: page?.dataset.pageId, dock: Boolean(n.dataset.dock),
        widgetActif: n.querySelector('.pile-element.actif')?.dataset.pileWidget };
      try {
        const { taillesContextuelles, variantesContextuelles, empilableContextuel } = await import('/admin/app/editeur.js');
        if (!deverrouille) return [];
        const d = vueEditeur?.modele || disposition;
        const tailles = taillesContextuelles(d, cible);
        return actionsContextuelles({ session, ouvrir, type: cible.type, tailles, fenetres,
          raccourcis: raccourcisDeLApp(cible.type === 'systeme' ? systeme : null),
          variantes: variantesContextuelles(d, cible), empilable: empilableContextuel(d, cible),
          supprimable: cible.id !== 'reglages' && (cible.type !== 'systeme' || Boolean(page)),
          widgetActif: d.widgets[cible.widgetActif],
          changer: (...action) => actionEditeur ? actionEditeur(cible, ...action) : ouvrirReglages({ actionInitiale: [cible, ...action] }) });
      } catch { return actionsContextuelles({ session: false, ouvrir, fenetres }); }
    },
  });
  majStatut(); setInterval(majStatut, 15000);
  setInterval(() => { if (!document.hidden && autoriseAppPrivee()) void actualiserPastilleActualites(autoriseAppPrivee); }, 120_000);
  suivreDefilement($('pages'), () => { majPoints(); });
  addEventListener('click', (e) => {
    const bouton = e.target.closest?.('[data-ouvrir-calendrier], [data-systeme="calendrier"]');
    if (!bouton || !moduleDisponible('calendrier') || enEdition || verrouillageEnCours || e.defaultPrevented) return;
    const prive = () => deverrouille && privees && !enEdition && !verrouillageEnCours;
    const modePrive = prive();
    origineAnimation(bouton);
    void import('/app/modules/calendrier/calendrier.js').then(({ ouvrirCalendrier }) => ouvrirCalendrier({
      prive: modePrive, source: bouton, autorise: modePrive ? prive : () => !enEdition && !verrouillageEnCours,
    })).catch(() => avis('Impossible d’ouvrir Calendrier.'));
  });
  addEventListener('click', async (e) => {
    const bouton = e.target.closest?.('[data-systeme="freebox"], [data-systeme="synology"]');
    if (!bouton || !autoriseAppPrivee() || !moduleDisponible(bouton.dataset.systeme)) return;
    const id = bouton.dataset.systeme;
    try {
      const ouvrir = id === 'freebox' ? (await import('/app/modules/freebox/freebox.js')).ouvrirFreebox
        : (await import('/app/modules/synology/synology.js')).ouvrirSynology;
      if (autoriseAppPrivee()) await ouvrir({ source: bouton, autorise: autoriseAppPrivee });
    } catch { avis(id === 'freebox' ? 'Impossible d’ouvrir Freebox.' : 'Impossible d’ouvrir Synology.'); }
  });
  const clicSysteme = (e) => {
    const bouton = e.target.closest('[data-systeme]');
    if (!bouton || enEdition || !moduleDisponible(bouton.dataset.systeme)) return;
    if (bouton.dataset.systeme === 'reglages') { ouvrirReglages(); return; }
    if (bouton.dataset.systeme === 'actualites') {
      const autorise = () => deverrouille && !enEdition && !verrouillageEnCours;
      const prive = autorise();
      void import('/app/modules/actualites/actualites.js').then(({ ouvrirActualites }) => ouvrirActualites({ prive, autorise: prive ? autorise : () => !enEdition && !verrouillageEnCours, source: bouton })).catch(() => avis('Impossible d’ouvrir Actualités.'));
      return;
    }
    if (bouton.dataset.systeme === 'fichiers' && deverrouille && privees) {
      origineAnimation(bouton);
      void ouvrirFichiers({ autorise: () => deverrouille && privees && !enEdition }).catch(() => avis('Impossible d’ouvrir Fichiers.'));
      return;
    }
    if (bouton.dataset.systeme === 'maison' && deverrouille && privees) {
      origineAnimation(bouton);
      void ouvrirMaisonPortail();
      return;
    }
    if (bouton.dataset.systeme === 'electricite' && deverrouille && privees) {
      origineAnimation(bouton);
      void import('/app/modules/electricite/electricite-app.js').then(({ ouvrirElectricite }) => ouvrirElectricite({ autorise: () => deverrouille && privees && !enEdition }))
        .catch(() => avis('Impossible d’ouvrir Électricité.'));
    }
    if (bouton.dataset.systeme === 'atelier3d' && deverrouille && privees) {
      origineAnimation(bouton);
      void import('/app/modules/atelier3d/atelier3d.js').then(({ ouvrirAtelier3D }) =>
        ouvrirAtelier3D({ autorise: autoriseAppPrivee }))
        .catch(() => avis('Impossible d’ouvrir Atelier 3D.'));
    }
  };
  $('pages').addEventListener('click', clicSysteme); $('dock').addEventListener('click', clicSysteme);
  addEventListener('click', (e) => {
    const bouton = e.target.closest?.('[data-onglet-maison]');
    if (!bouton || !deverrouille || !privees || enEdition) return;
    origineAnimation(bouton);
    void ouvrirMaisonPortail(bouton.dataset.ongletMaison);
  });
  const cad = $('cadenas');
  cad.append(svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }), svg('path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' })));
  cad.addEventListener('click', () => { if (!enEdition && !document.querySelector('.bibliotheque-active')) ouvrirReglages({ edition: true }); });   // pas de déverrouillage depuis la bibliothèque d'apps
  addEventListener('session-expiree', () => { if (deverrouille && !enEdition) reverrouiller('Session expirée.'); });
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
  let t, pageRegardee = 0, redimension = false;
  // Page regardée retenue en continu (26/11/2026) : pendant un redimensionnement, la position de défilement glisse vers la page
  // suivante avant qu'on la lise ; depuis la dernière page privée on tombait sur la bibliothèque d'apps.
  $('pages').addEventListener('scroll', () => {
    if (redimension) return;
    const zone = $('pages');
    pageRegardee = Math.round(zone.scrollLeft / Math.max(1, zone.clientWidth));
  }, { passive: true });
  addEventListener('resize', () => { redimension = true; clearTimeout(t); t = setTimeout(() => {
    if (enEdition) { redimension = false; return; }
    const zone = $('pages'), i = pageRegardee;   // on reste sur la page regardée (barre d'adresse qui se replie, clavier…)
    afficher(); zone.scrollTo({ left: i * zone.clientWidth, behavior: 'instant' }); majPoints();
    requestAnimationFrame(() => { redimension = false; });
    if (document.body.classList.contains('reduire-animations')) {
      zone.children[i]?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease' });
    }
  }, 150); });
}
demarrer();
