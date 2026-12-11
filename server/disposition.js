import { cheminsDonnees } from './chemins-donnees.js';
import { FOND_ARDOISE } from '../web/public/fonds-livres.js';
import { FORMATS_WIDGETS } from '../web/public/formats-widgets.js';
import { FUSEAU_DEFAUT, varianteWidget } from '../web/public/widgets-variantes.js';
import { fuseauIanaValide, fuseauValide, LOCALES_FORMAT } from '../web/public/region.js';
// Disposition du portail : validation stricte, enregistrement atomique, sauvegardes.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync, unlinkSync, copyFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { validerAlertesPortail } from './supervision/centre-notifications.js';
import { serviceSansDocker, FORMATS_MACHINES, FORMATS_SERVICES, conteneurPetitUniquement, formatsAppareil, MESURES_WIDGET, SERVICES_RETIRES_DU_PORTAIL, SOURCES_PASTILLES, adresseLocale } from '../web/public/services-modele.js';
import { COLONNES_ACCUEIL, LIGNES_ACCUEIL, dockFixe, ICONES_PROFILS, PROFIL_TOUT, widgetsAujourdHui } from '../web/public/accueil-modele.js';
import { grilleMoyenne, creerPlan, identifiantPageAjoutee, LIGNES_HISTORIQUES } from './grille-moyenne.js';
import { rangerAccueil, bornerHauteurHistorique } from './grille-accueil.js';
import { identifiantVitrine, libelleVitrine, widgetsPosesPublics } from './vitrine.js';
import { widgetReservePrive } from '../web/public/widgets-visibilite.js';
import { fileURLToPath } from 'node:url';
import { identifiantModuleValide, lireManifestesModules } from './prive/modules.js';
import { creerDispositionCoffre, VERSION_PROJECTION } from './prive/disposition-coffre.js';
import { creerPositionMeteo } from './stockage/position-meteo.js';
export { widgetReservePrive } from '../web/public/widgets-visibilite.js';

export const GRILLE = { colonnes: COLONNES_ACCUEIL, lignes: LIGNES_ACCUEIL, dockMax: 5 };
const FORMAT_ACCUEIL = `${GRILLE.colonnes}x${GRILLE.lignes}`;
const ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const TYPES_WIDGET = ['prive-services', 'prive-machines', 'horloge', 'meteo', 'lecture', 'sorties', 'disques', 'media-recents', 'media-livres', 'media-classement', 'media-historique', 'prive-conteneurs', 'prive-conteneurs-sante', 'prive-conteneur', 'prive-appareil', 'prive-telechargements', 'prive-lectures', 'prive-lumieres', 'prive-consommation', 'prive-camera', 'prive-catalogue', 'actualites', 'prive-actualites', 'prive-activite', 'musique'];
// Matériel du réseau : un widget `prive-appareil` ne contient que l'identifiant de l'appareil, jamais d'adresse ni de nom Docker.
// « hp » est l'ancien nom de l'imprimante (migré en « imprimante »).
const APPAREILS = ['freebox', 'netgear', 'imprimante', 'synology', 'playstation', 'xbox', 'appletv', 'enedis'];
export const FENETRES_SUPERVISION = Object.freeze(['24h', '7j', '30j']);
export const MESURES_SUPERVISION = Object.freeze(['cpu', 'memoire', 'reseau', 'disques', 'temperatures', 'freebox']);
export const FAMILLES_SUPERVISION = Object.freeze({
  raid: 'RAID', smart: 'SMART', temperature: 'Températures', espace: 'Espace disque',
  memoire: 'Mémoire', conteneurs: 'Santé des conteneurs', systemd: 'Services système',
  vpn: 'Gluetun', synology: 'Synology', montages: 'Partages Synology',
  misesajour: 'Mises à jour Dockhand', maintenance: 'Maintenance',
  bilan08: 'Bilan du matin', bilan21: 'Bilan du soir',
});
export const ALIAS_SUPERVISION = /^[a-z][a-z0-9-]{0,31}$/;
const TYPES_STATS = new Set([...MESURES_SUPERVISION, 'temperature-cpu'].map((mesure) => 'prive-stats-' + mesure));
const HAUTEURS_STATS = Object.freeze({
  'prive-stats-cpu': [2, 4], 'prive-stats-memoire': [2, 4], 'prive-stats-reseau': [2, 4],
  'prive-stats-disques': [4, 6], 'prive-stats-temperatures': [4, 6],
  'prive-stats-freebox': [2, 4], 'prive-stats-temperature-cpu': [2, 2],
});
// Widgets de supervision qui existent aussi en Petit (2×2).
const PETITS_STATS = new Set(['prive-stats-cpu', 'prive-stats-memoire', 'prive-stats-reseau', 'prive-stats-temperature-cpu']);
const FORMATS_SPECIFIQUES = {
  'prive-services': [[2, 2], [4, 2], [4, 4]],
  'prive-machines': FORMATS_MACHINES,
  'prive-conteneurs-sante': [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-catalogue': [[2, 2], [4, 2], [4, 4], [4, 6]],
  ...Object.fromEntries(Object.entries(FORMATS_WIDGETS).filter(([type]) => type.startsWith('prive-'))),
  'prive-consommation': [[2, 2], [4, 2]],
  sorties: FORMATS_WIDGETS.sorties,
  musique: FORMATS_WIDGETS.musique,
  actualites: [[2, 2], [4, 2], [4, 4], [4, 6]], 'prive-activite': [[4, 2], [4, 4], [4, 6]],
};
const estWidgetSonarr = (w) => ['prive-conteneur', 'prive-catalogue'].includes(w.type) && w.config.service === 'sonarr';
// Formats permis d'un widget (undefined : pas de liste imposée côté serveur).
const formatsDuWidget = (widget) => varianteWidget(widget.type, widget.config.variante)?.tailles ??
  (widget.type === 'prive-appareil' ? formatsAppareil(widget.config.appareil)
    : ['prive-conteneur', 'prive-catalogue'].includes(widget.type) && conteneurPetitUniquement(widget.config)
      ? [[2, 2]] : estWidgetSonarr(widget) ? FORMATS_SERVICES.sonarr : FORMATS_SPECIFIQUES[widget.type]);
// Tailles retirées du catalogue : elles étaient permises, un fichier enregistré avant peut donc
// les contenir. Au chargement seulement (lectureHistorique), elles sont ramenées à la taille permise la plus proche ; à l'écriture,
// elles restent refusées. Une taille jamais permise (fichier abîmé) reste refusée dans les deux cas.
const TAILLES_RETIREES = [
  { vise: estWidgetSonarr, tailles: [[4, 4], [4, 6]] },
  { vise: (w) => w.type === 'prive-camera', tailles: [[4, 4]] },
  { vise: (w) => w.type === 'sorties', tailles: [[4, 6]] },
  { vise: (w) => w.type === 'prive-appareil' && w.config.appareil === 'appletv', tailles: [[4, 4]] },
  { vise: (w) => ['prive-conteneur', 'prive-catalogue'].includes(w.type) && conteneurPetitUniquement(w.config), tailles: [[4, 2]] },
  // Disques du serveur et Synology : plus de Grand (4 × 4).
  { vise: (w) => w.type === 'disques' && ['nexus', 'synology'].includes(w.config.variante), tailles: [[4, 4]] },
  // Horloges à cadran, numérique et « Heure d'une ville » : plus de Moyen (4 × 2).
  { vise: (w) => w.type === 'horloge' && ['analogique', 'analogique-sombre', 'numerique', 'ville'].includes(w.config.variante), tailles: [[4, 2]] },
  // PlayStation : seulement Moyen (4 × 2).
  { vise: (w) => w.type === 'prive-appareil' && w.config.appareil === 'playstation', tailles: [[2, 2], [4, 4], [6, 4]] },
  // Baies du Synology : plus de Petit (2 × 2), demande du propriétaire du 26/11/2026 ; le widget passe en Moyen (4 × 2).
  { vise: (w) => (w.type === 'prive-appareil' && w.config.appareil === 'synology') || (w.type === 'disques' && w.config.variante === 'synology'), tailles: [[2, 2]] },
];
// Nouvelle taille d'un widget (ou des membres d'une pile, qui partagent la même taille) dont la taille a été retirée ; null sinon.
// D'abord la plus grande taille permise qui tient dans l'emprise d'origine (aucun voisin touché), sinon la plus petite taille permise.
function tailleDeRemplacement(widgets, w, h) {
  const fautifs = widgets.filter((widget) => widget && formatsDuWidget(widget) && !formatsDuWidget(widget).some(([x, y]) => x === w && y === h));
  if (!fautifs.length || !fautifs.every((widget) => TAILLES_RETIREES.some((r) => r.vise(widget) && r.tailles.some(([x, y]) => x === w && y === h)))) return null;
  const listes = widgets.filter((widget) => widget && formatsDuWidget(widget)).map(formatsDuWidget);
  const permises = listes[0].filter(([x, y]) => listes.every((l) => l.some(([a, b]) => a === x && b === y)));
  const aire = ([x, y]) => x * y;
  const dedans = permises.filter(([x, y]) => x <= w && y <= h).sort((a, b) => aire(b) - aire(a));
  return dedans[0] ?? permises.toSorted((a, b) => aire(a) - aire(b))[0] ?? null;
}
const NOM_CONTENEUR = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
// Identifiant conservé uniquement pour migrer les dispositions enregistrées avant le retrait.
const FRESHRSS_RETIRE = 'freshrss';
const STATS_IMPRESSION_RETIREES = new Set(['prive-stats-buse', 'prive-stats-plateau', 'prive-stats-ace-humidite', 'prive-stats-ace-temperature']);
// Widgets retirés du catalogue le 25 novembre 2026 : Home Assistant (conteneur ou service) et NetGear (appareil).
const HOME_ASSISTANT = /^home-?assistant\d*$/;
export const widgetRetire = (w) => (w?.type === 'prive-appareil' && w.config?.appareil === 'netgear')
  || (['prive-conteneur', 'prive-service', 'prive-catalogue'].includes(w?.type)
    && (HOME_ASSISTANT.test(String(w.config?.service ?? '')) || HOME_ASSISTANT.test(String(w.config?.conteneur ?? ''))));
// Un widget est « privé seulement » s'il est de type prive-* : il ne peut pas être posé sur une page publique
// (décision du propriétaire : ce que voit l'administrateur doit être ce que voit le visiteur). Les baies de disques (Serveur, Synology : pastilles d'état seulement) sont autorisées en public.
export const widgetPriveSeulement = widgetReservePrive;
export const SERVICES_PRIVES = ['plex', 'kavita', 'tautulli', 'gluetun', 'qbittorrent', 'prowlarr', 'sonarr', 'radarr', 'seerr', 'posterizarr', 'filebrowser', 'dockhand', 'cloudflared', 'beszel', 'synology', 'freebox', 'imprimante', 'playstation', 'xbox', 'appletv', 'crossseed'];
export function conteneursAttendus(disposition) {
  return [...new Set(Object.values(disposition.widgets ?? {}).flatMap((widget) => {
    const { conteneur, service } = widget?.config ?? {};
    return ['prive-conteneur', 'prive-catalogue'].includes(widget?.type) &&
      typeof conteneur === 'string' && NOM_CONTENEUR.test(conteneur) && !serviceSansDocker(service) ? [conteneur] : [];
  }))];
}
const TYPES_ELEMENT = ['app', 'dossier', 'widget', 'systeme', 'pile'];
const APP_STORE = 'appstore';
const dockSysteme = (appStoreActif) => appStoreActif ? [APP_STORE, 'reglages'] : ['reglages'];
// Réglages appartient au socle. L’ancien raccourci Électricité ouvre Maison → Énergie.
const porteeSysteme = (id, manifestes) => id === 'reglages' ? 'publique'
  : id === 'electricite' ? 'privee' : manifestes.get(id)?.portee;
const manifestesLivres = lireManifestesModules(fileURLToPath(new URL('../modules/', import.meta.url)));
const modulesPublicsLivres = new Set([...manifestesLivres].filter(([, meta]) => meta.portee === 'publique').map(([id]) => id));
const COULEUR = /^#[0-9a-fA-F]{6}$|^(dark|light)$/;

const texte = (v, max, requis = true) => {
  if (typeof v !== 'string') return requis ? null : '';
  const s = v.trim();
  if (requis && !s) return null;
  return s.length <= max ? s : null;
};
const entier = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);

// Adresses autorisées : http(s) uniquement (jamais javascript:, data:, etc.).
function urlSure(v) {
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}
// Images : fichier local du portail uniquement.
function cheminAsset(v) {
  return typeof v === 'string' && /^\/assets\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,120}$/.test(v) && !v.includes('..') ? v : null;
}

// Fond d'écran : un fichier du portail (/assets/…) ou une image ajoutée par le propriétaire (/fonds/<empreinte>.png|jpg|webp).
// Les anciennes images retirées ont toutes le même remplaçant, y compris les replis JPEG.
const FONDS_RETIRES = new Set([
  '/assets/fond/fond.webp', '/assets/fond/fond.jpg', '/assets/fond/accueil.jpg',
  '/assets/fond/aquarelle-petales.jpg', '/assets/fond/crepuscule-silhouette.jpg',
  '/assets/fond/papillon-marguerite.jpg', '/assets/fond/vagues.svg',
  '/assets/fonds/fond-nuit.jpg', '/assets/fonds/accueil-nuit.jpg',
  '/assets/fond/miniatures/classique.webp', '/assets/fond/miniatures/horizon.webp',
]);
export function cheminFond(v) {
  if (typeof v === 'string' && FONDS_RETIRES.has(v.replace(/\?v=[0-9a-f]{8,64}$/i, ''))) return FOND_ARDOISE;
  return cheminAsset(v) || (typeof v === 'string' && /^\/fonds\/[0-9a-f]{16}\.(png|jpg|webp)$/.test(v) ? v : null);
}

function validerFond(r, e) {
  const ancien = r.fond === undefined || typeof r.fond === 'string';
  const fond = ancien ? { mode: 'image', chemin: r.fond, repli: cheminFond(r.fondRepli) || '',
    flou: Math.round((r.flouFond ?? 0) * 100 / 24) } : r.fond;
  if (!fond || !['image', 'couleur', 'degrade'].includes(fond.mode)) {
    e('Mode du fond invalide.');
    return;
  }
  const pourcentage = (v, defaut, message) => {
    if (v === undefined) return defaut;
    if (!Number.isInteger(v) || v < 0 || v > 100) e(message);
    return v;
  };
  const flou = pourcentage(typeof fond.flou === 'boolean' ? Number(fond.flou) * 100 : fond.flou, 0, 'Flou du fond invalide.');
  if (fond.mode === 'image') {
    const chemin = (v) => {
      if (v === undefined || v === '') return '';
      const resultat = cheminFond(v);
      if (!resultat) e('Chemin du fond invalide.');
      return resultat || '';
    };
    return { mode: 'image', chemin: chemin(fond.chemin), repli: chemin(fond.repli), flou,
      x: pourcentage(fond.x, 50, 'Cadrage horizontal du fond invalide.'),
      y: pourcentage(fond.y, 50, 'Cadrage vertical du fond invalide.') };
  }
  const couleur = (v) => {
    if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
    e('Couleur du fond invalide.');
  };
  return { mode: fond.mode, couleur: couleur(fond.couleur),
    ...(fond.mode === 'degrade' ? { couleurFin: couleur(fond.couleurFin) } : {}), flou };
}

// Anciens fichiers : version 1 (pages + dock) et version 2 (paysage + portrait : on garde « paysage », on ignore « portrait »).
// La Boutique a été supprimée (décision du propriétaire, 25 novembre 2026) : on retire son icône des anciennes dispositions
// (pages et dock) au chargement, pour qu'un fichier enregistré avant la suppression reste valide.
// Les pages qui perdent l'icône sont notées dans `touchees` (correction du 26 novembre 2026, revue) : une page qui ne contenait
// que la Boutique devient vide et disparaît ; elle doit alors être retirée des profils qui la citaient, sans les rendre invalides.
const sansBoutique = (pages, touchees) => Array.isArray(pages)
  ? pages.map((p) => {
    if (!p || !Array.isArray(p.elements)) return p;
    const elements = p.elements.filter((e) => !(e?.type === 'systeme' && e?.id === 'boutique'));
    if (elements.length !== p.elements.length && typeof p.id === 'string') touchees.add(p.id);
    return { ...p, elements };
  })
  : pages;
const dockSansBoutique = (dock) => (Array.isArray(dock) ? dock.filter((id) => id !== 'boutique') : dock);

function sourceDesPages(brut, lectureHistorique) {
  // Grille moyenne (12 × 6) : une seule fois, les éléments qui dépassent la 6e ligne passent sur des pages « suite » (voir grille-moyenne.js).
  // `suites` relie chaque page d'origine aux pages ajoutées après elle, pour les ajouter aux mêmes profils (sinon leurs éléments
  // disparaissaient de l'affichage d'un profil qui ne citait que la page d'origine).
  const suites = new Map(), pagesBoutique = new Set();
  const migrer = (pages) => {
    const source = sansBoutique(pages, pagesBoutique);
    return lectureHistorique && brut.reglages?.grilleAccueil !== FORMAT_ACCUEIL && brut.reglages?.grilleMoyenne !== true ? grilleMoyenne(source, { suites }) : source;
  };
  if (brut.paysage) return { pages: migrer(brut.paysage.pages), dock: dockSansBoutique(brut.paysage.dock ?? brut.portrait?.dock), suites, pagesBoutique };
  return { pages: migrer(brut.pages), dock: dockSansBoutique(brut.dock), suites, pagesBoutique };
}

// Une page d'origine suivie de ses pages ajoutées par une migration (pages « suite », éléments déplacés), dans l'ordre.
function avecSuites(ids, suites) {
  const resultat = [];
  const ajouter = (id) => {
    if (resultat.includes(id)) return;
    resultat.push(id);
    for (const suite of suites.get(id) ?? []) ajouter(suite);
  };
  for (const id of ids) ajouter(id);
  return resultat;
}

function validerProfils(brut, pages, pagesMigreesRetirees, signaler, suites = new Map()) {
  const profils = [{ ...PROFIL_TOUT, pages: [] }];
  if (brut === undefined) return profils;
  if (!Array.isArray(brut) || brut.length > 12) { signaler('Liste de profils invalide.'); return profils; }
  const ids = new Set(), pagesConnues = new Set(pages.map(({ id }) => id));
  for (const p of brut) {
    if (!p || typeof p !== 'object' || Array.isArray(p) ||
        Object.keys(p).some((k) => !['id', 'nom', 'icone', 'public', 'pages'].includes(k)) ||
        typeof p.id !== 'string' || !ID.test(p.id) || ids.has(p.id) ||
        !texte(p.nom, 40) || !Object.hasOwn(ICONES_PROFILS, p.icone) || typeof p.public !== 'boolean' ||
        !Array.isArray(p.pages) || new Set(p.pages).size !== p.pages.length ||
        p.pages.some((id) => !pagesConnues.has(id) && !pagesMigreesRetirees.has(id))) {
      signaler('Profil ou référence de page invalide.');
      continue;
    }
    ids.add(p.id);
    if (p.id === 'tout') {
      if (p.nom !== PROFIL_TOUT.nom || p.icone !== PROFIL_TOUT.icone || !p.public || p.pages.length) signaler('Le profil Tout est fixe.');
    } else {
      // Les pages ajoutées par une migration suivent leur page d'origine ; une page retirée par une migration disparaît du profil.
      profils.push({ id: p.id, nom: p.nom.trim(), icone: p.icone, public: p.public,
        pages: avecSuites(p.pages, suites).filter((id) => pagesConnues.has(id) && !pagesMigreesRetirees.has(id)) });
    }
  }
  if (profils.length > 12) signaler('Douze profils au maximum.');
  return profils;
}

export function valider(brut, { aliasSupervision, lectureHistorique = false, manifestes = manifestesLivres,
  placementsModulesAbsents = new Set(), projectionStockee = false,
  appStoreActif = porteeSysteme(APP_STORE, manifestes) === 'privee' } = {}) {
  const erreurs = [];
  const e = (m) => erreurs.push(m);
  // Lecture d'une disposition déjà enregistrée : ce qui a été permis autrefois est corrigé sans perte et noté ici
  // (renvoyé dans `avertissements`, journalisé au chargement) au lieu d'empêcher le démarrage. L'écriture reste stricte.
  const avertissements = [];
  const avertir = (m) => avertissements.push(m);
  if (!brut || typeof brut !== 'object' || Array.isArray(brut)) return { ok: false, erreurs: ['La disposition doit être un objet.'] };

  const sortie = { version: 3, rev: Number.isInteger(brut.rev) && brut.rev >= 0 ? brut.rev : 0, reglages: {}, apps: {}, dossiers: {}, widgets: {}, piles: {}, pages: [], dock: [] };

  const r = brut.reglages || {};
  const fond = validerFond(r, e);
  const lum = typeof r.luminosite === 'number' && r.luminosite >= 0.3 && r.luminosite <= 1.3 ? r.luminosite : 1;
  sortie.reglages = { langue: 'fr', fond, luminosite: lum, etiquettes: r.etiquettes !== false, apparence: ['clair', 'sombre', 'automatique'].includes(r.apparence) ? r.apparence : 'automatique',
    accessibilite: { animations: r.accessibilite?.animations === true, contraste: r.accessibilite?.contraste === true, gras: r.accessibilite?.gras === true,
      transparenceReduite: r.accessibilite?.transparenceReduite === true,
      tailleTexte: r.accessibilite?.tailleTexte ?? 100 },
    notifications: { connexion: r.notifications?.connexion === true, echecs: r.notifications?.echecs === true } };

  const activites = r.activites === undefined ? {} : r.activites;
  const sourcesActivites = ['active', 'plex', 'qbittorrent', 'supervision'];
  if (!activites || typeof activites !== 'object' || Array.isArray(activites) ||
      Object.entries(activites).some(([cle, valeur]) => !sourcesActivites.includes(cle) || typeof valeur !== 'boolean')) {
    e('Réglages d’activités en direct invalides.');
  }
  sortie.reglages.activites = { active: activites?.active !== false, plex: activites?.plex !== false,
    qbittorrent: activites?.qbittorrent === true, supervision: activites?.supervision === true };

  // Les dispositions anciennes peuvent omettre ces groupes.
  const options = (nom, defauts, verifier = {}) => {
    const groupe = r[nom] === undefined ? {} : r[nom];
    if (!groupe || typeof groupe !== 'object' || Array.isArray(groupe) ||
        Object.entries(groupe).some(([cle, valeur]) => !Object.hasOwn(defauts, cle) ||
          !(verifier[cle]?.(valeur) ?? (typeof valeur === 'boolean')))) {
      e('Réglages invalides : ' + nom + '.');
      return defauts;
    }
    return { ...defauts, ...groupe };
  };
  sortie.reglages.maison = options('maison', { tarifKwh: null }, {
    tarifKwh: (v) => v === null || Number.isFinite(v) && v >= 0 && v <= 100,
  });
  sortie.reglages.accueil = options('accueil', { bibliothequeSeulement: false });
  sortie.reglages.recherche = options('recherche', { suggestions: 0, recentes: false, apps: true, serveur: true, pages: true },
    { suggestions: (n) => entier(n, 0, 8) !== null });
  // Langue et région : format de l'heure, premier jour de la semaine et unités (appliqués aux horloges, au calendrier et à la météo).
  sortie.reglages.region = options('region', { heures: '24', semaine: 'lundi', unites: 'metrique', fuseau: FUSEAU_DEFAUT, locale: 'fr-FR' }, {
    heures: (v) => ['24', '12'].includes(v),
    semaine: (v) => ['lundi', 'samedi', 'dimanche'].includes(v),
    unites: (v) => ['metrique', 'imperial'].includes(v),
    fuseau: (v) => v === 'auto' || fuseauValide(v),
    locale: (v) => v === 'auto' || Object.hasOwn(LOCALES_FORMAT, v),
  });
  sortie.reglages.equipements = options('equipements', { synology: '' }, {
    synology: (v) => v === '' || Boolean(texte(v, 40)),
  });
  if (sortie.reglages.equipements.synology) sortie.reglages.equipements.synology = sortie.reglages.equipements.synology.trim();
  sortie.reglages.multitache = options('multitache', { mode: 'fenetres', doubleClic: false },
    { mode: (v) => ['plein-ecran', 'fenetres'].includes(v) });

  if (r.flouFond !== undefined && entier(r.flouFond, 0, 24) === null) e('Flou du fond invalide.');
  sortie.reglages.flouFond = Math.round((fond?.flou ?? 0) * 24 / 100);
  // Options du dock (les icônes du dock se choisissent en les déplaçant, pas dans Réglages).
  const dk = r.dock && typeof r.dock === 'object' && !Array.isArray(r.dock) ? r.dock : {};
  if (['bibliotheque', 'recentes', 'masquer'].some((cle) => dk[cle] !== undefined && typeof dk[cle] !== 'boolean')) {
    e('Réglages du dock invalides.');
  }
  sortie.reglages.dock = { taille: ['petit', 'moyen', 'grand'].includes(dk.taille) ? dk.taille : 'moyen', agrandir: dk.agrandir !== false, masquer: dk.masquer === true, bibliotheque: dk.bibliotheque !== false, recentes: dk.recentes === true };
  if (r.intensiteVerre !== undefined && entier(r.intensiteVerre, 0, 100) === null) e('Intensité du verre invalide.');
  sortie.reglages.grilleAccueil = FORMAT_ACCUEIL;
  sortie.reglages.grilleMoyenne = true;   // la conversion vers la grille moyenne (12 × 6) est faite (voir grille-moyenne.js)
  sortie.reglages.intensiteVerre = r.intensiteVerre ?? 15;   // défaut 15 % : widgets presque opaques comme sur l'iPad (décision du propriétaire, 25 novembre 2026)

  const auto = r.apparenceAuto ?? {};
  const HHMM = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
  if (typeof auto !== 'object' || Array.isArray(auto) ||
      (auto.mode !== undefined && !['systeme', 'soleil', 'horaires'].includes(auto.mode)) ||
      [auto.debut, auto.fin].some((v) => v !== undefined && (typeof v !== 'string' || !HHMM.test(v))) ||
      (auto.mode === 'horaires' && (auto.debut ?? '20:00') === (auto.fin ?? '07:00'))) {
    e('Horaires d’apparence invalides.');
  }
  sortie.reglages.apparenceAuto = { mode: auto.mode ?? 'systeme', debut: auto.debut ?? '20:00', fin: auto.fin ?? '07:00' };

  const accessibilite = r.accessibilite ?? {};
  if (accessibilite.tailleTexte !== undefined && entier(accessibilite.tailleTexte, 70, 140) === null ||
      accessibilite.transparenceReduite !== undefined && typeof accessibilite.transparenceReduite !== 'boolean') {
    e('Réglages de lisibilité invalides.');
  }

  const icones = r.icones ?? {};
  const stylesIcones = ['automatique', 'clair', 'sombre', 'transparent', 'teinte'];
  if (typeof icones !== 'object' || Array.isArray(icones) ||
      (icones.style !== undefined && !stylesIcones.includes(icones.style)) ||
      (icones.teinte !== undefined && (typeof icones.teinte !== 'string' || !/^#[a-f0-9]{6}$/i.test(icones.teinte))) ||
      (icones.saturation !== undefined && entier(icones.saturation, 0, 100) === null) ||
      (icones.luminosite !== undefined && entier(icones.luminosite, 0, 100) === null) ||
      (icones.grandes !== undefined && typeof icones.grandes !== 'boolean') ||
      (icones.pastilles !== undefined && typeof icones.pastilles !== 'boolean') ||
      (icones.pastillesBibliotheque !== undefined && typeof icones.pastillesBibliotheque !== 'boolean')) e('Apparence des icônes invalide.');
  sortie.reglages.icones = {
    style: icones.style ?? 'automatique', teinte: icones.teinte ?? '#4179b4',
    saturation: icones.saturation ?? 70, luminosite: icones.luminosite ?? 50, grandes: icones.grandes === true, pastilles: icones.pastilles !== false, pastillesBibliotheque: icones.pastillesBibliotheque !== false,
  };

  sortie.reglages.alertesPortail = validerAlertesPortail(r.alertesPortail, e, aliasSupervision);
  const supervision = r.supervision === undefined ? {} : r.supervision;
  if (!supervision || typeof supervision !== 'object' || Array.isArray(supervision) ||
      Object.keys(supervision).some((nom) => !Object.hasOwn(FAMILLES_SUPERVISION, nom))) {
    e('Réglages de supervision invalides.');
  }
  sortie.reglages.supervision = Object.fromEntries(Object.keys(FAMILLES_SUPERVISION).map((nom) => {
    const recue = supervision?.[nom];
    const regle = recue ?? {};
    const alias = regle.alias ?? null;
    if (recue === null || typeof regle !== 'object' || Array.isArray(regle) ||
        Object.keys(regle).some((k) => k !== 'active' && k !== 'alias') ||
        (regle.active !== undefined && typeof regle.active !== 'boolean') ||
        (alias !== null && (typeof alias !== 'string' || !ALIAS_SUPERVISION.test(alias) ||
          (aliasSupervision && !aliasSupervision.includes(alias)))) ||
        (regle.active === true && alias === null)) {
      e('Destination ou réglage de supervision invalide.');
    }
    return [nom, { active: regle.active === true, alias }];
  }));

  const appsRetirees = new Set([FRESHRSS_RETIRE, 'gluetun']);
  for (const [id, a] of Object.entries(brut.apps || {})) {
    if (typeof a?.label === 'string' && a.label.trim().toLowerCase() === 'gluetun') appsRetirees.add(id);
    // L’identifiant imprimante sert aussi aux imprimantes de bureau personnalisées.
    if (lectureHistorique && a && (a.href === '/imprimante' || a.href === '/admin/atelier3d/' ||
        (id === 'imprimante' && a.label === 'Imprimante 3D'))) appsRetirees.add(id);
    if (appsRetirees.has(id)) continue;
    if (!ID.test(id) || id === 'boutique') { e(`app « ${id} » : identifiant invalide.`); continue; }
    if (!a || typeof a !== 'object' || Array.isArray(a)) { e(`app ${id} : définition invalide.`); continue; }
    const label = texte(a?.label, 40), icone = cheminAsset(a?.icone) ?? (typeof a?.icone === 'string' && /^\/icones-boutique\/[a-f0-9]{32}\.(png|jpg|webp)$/.test(a.icone) ? a.icone : null);
    const href = urlSure(a.href);
    if (!label) e(`app ${id} : nom manquant ou trop long.`);
    if (!href) e(`app ${id} : adresse http(s) invalide.`);
    if (!icone) e(`app ${id} : icône /assets/… invalide.`);
    if (a?.couleur !== undefined && !COULEUR.test(a.couleur)) e(`app ${id} : couleur invalide.`);
    if (a.ajoutee !== undefined && entier(a.ajoutee, 0, Number.MAX_SAFE_INTEGER - 1) === null) e(`app ${id} : ordre d’ajout invalide.`);
    if (a.bibliothequePublique !== undefined && typeof a.bibliothequePublique !== 'boolean') e(`app ${id} : visibilité invalide.`);
    if (label && href && icone) sortie.apps[id] = {
      label, href, icone, ...(a.couleur ? { couleur: a.couleur } : {}),
      ...(a.ajoutee ? { ajoutee: a.ajoutee } : {}),
      ...(a.bibliothequePublique === true ? { bibliothequePublique: true } : {}),
    };
  }
  // Avant ce réglage, une icône du même nom que la source recevait automatiquement la pastille.
  const anciennesPastilles = Object.fromEntries(Object.keys(SOURCES_PASTILLES)
    .filter((id) => Object.hasOwn(sortie.apps, id)).map((id) => [id, id]));
  const pastilles = r.pastillesAppareils === undefined ? anciennesPastilles : r.pastillesAppareils;
  if (!pastilles || typeof pastilles !== 'object' || Array.isArray(pastilles)
    || Object.entries(pastilles).some(([id, app]) => !Object.hasOwn(SOURCES_PASTILLES, id) || typeof app !== 'string' || !ID.test(app))
    || new Set(Object.values(pastilles)).size !== Object.keys(pastilles).length) {
    e('Attribution des pastilles d’appareils invalide.');
  }
  sortie.reglages.pastillesAppareils = Object.fromEntries(Object.entries(pastilles ?? {})
    .filter(([id, app]) => Object.hasOwn(SOURCES_PASTILLES, id) && Object.hasOwn(sortie.apps, app)));

  for (const [id, d] of Object.entries(brut.dossiers || {})) {
    if (!ID.test(id)) { e(`dossier « ${id} » : identifiant invalide.`); continue; }
    const label = texte(d?.label, 40);
    const enfants = Array.isArray(d?.enfants) ? d.enfants.filter((id) => !appsRetirees.has(id)) : null;
    if (!label || !enfants || enfants.length > 24) { e(`dossier ${id} : nom ou contenu invalide.`); continue; }
    for (const c of enfants) if (!Object.hasOwn(sortie.apps, c)) e(`dossier ${id} : app inconnue « ${c} ».`);
    sortie.dossiers[id] = { label, enfants: enfants.filter((c) => Object.hasOwn(sortie.apps, c)) };
  }

  const widgetsRetires = new Set();
  for (const [id, ancien] of Object.entries(brut.widgets || {})) {
    let w = ancien;
    if (w?.type === 'prive-serveur' && lectureHistorique
        && ['freebox', 'synology'].includes(w.config?.machine)
        && varianteWidget('prive-appareil', w.config.variante)?.appareil === w.config.machine) {
      // Les variantes d’appareil utilisaient le type Serveur. Elles gardent leur place et leur configuration.
      const { machine, ...config } = w.config;
      w = { ...w, type: 'prive-appareil', config: { ...config, appareil: machine } };
    }
    // Le widget VPN autonome a été retiré le 24 novembre 2026 ; les widgets Home Assistant et NetGear le 25 novembre 2026
    // (demande du propriétaire). Leurs intégrations restent : seuls le widget et sa place disparaissent.
    if ((lectureHistorique && ['prive-reseau', 'prive-serveur', 'prive-stats-equipements'].includes(w?.type))
        || ['prive-imprimante3d', 'prive-ace'].includes(w?.type) || STATS_IMPRESSION_RETIREES.has(w?.type) || w?.type === 'vpn' || (['prive-conteneur', 'prive-service', 'prive-catalogue'].includes(w?.type) &&
        (w.config?.service === FRESHRSS_RETIRE || w.config?.conteneur === FRESHRSS_RETIRE || ['anycubic-cloud-page', 'anycubic-cloud-page-next'].includes(w.config?.conteneur))) || widgetRetire(w)) {
      widgetsRetires.add(id);
      continue;
    }
    if (!ID.test(id)) { e(`widget « ${id} » : identifiant invalide.`); continue; }
    const label = texte(w?.label, 60);
    if (projectionStockee && w?.type === 'vitrine' && label && /^vitrine-[a-f0-9]{24}$/.test(id) &&
      w.config?.id === id.slice('vitrine-'.length)) {
      sortie.widgets[id] = { type: 'vitrine', label, config: { id: w.config.id } };
      continue;
    }
    // « prive-service » : ancien type de widget, converti plus bas en widget conteneur.
    if (!label || !(TYPES_WIDGET.includes(w?.type) || w?.type === 'prive-service' || TYPES_STATS.has(w?.type))) { e(`widget ${id} : nom ou type invalide.`); continue; }
    const cfg = {};
    const c = w.config && typeof w.config === 'object' && !Array.isArray(w.config) ? w.config : {};
    if (Object.hasOwn(c, 'variante')) {
      if (typeof c.variante !== 'string' || !varianteWidget(w.type, c.variante)) {
        e(`widget ${id} : variante invalide.`); continue;
      }
      cfg.variante = c.variante;
    }
    if (TYPES_STATS.has(w.type)) {
      const fenetre = c.fenetre === undefined ? '24h' : c.fenetre;
      if ((w.config !== undefined && w.config !== c) || !FENETRES_SUPERVISION.includes(fenetre) ||
          Object.keys(c).some((k) => k !== 'fenetre')) {
        e(`widget ${id} : configuration de supervision invalide.`); continue;
      }
      cfg.fenetre = fenetre;
    }
    if (w.type === 'prive-camera' && c.camera !== undefined) {
      if (typeof c.camera !== 'string' || !/^[a-z][a-z0-9_]{0,23}$/.test(c.camera) || ['liste', 'flux'].includes(c.camera)) {
        e(`widget ${id} : caméra invalide.`); continue;
      }
      cfg.camera = c.camera;
    }
    if (w.type === 'prive-appareil') {                                // état d'un appareil du réseau : seulement son identifiant, jamais une adresse
      const appareil = c.appareil === 'hp' ? 'imprimante' : c.appareil;
      if (!APPAREILS.includes(appareil)) { e(`widget ${id} : appareil inconnu.`); continue; }
      if (cfg.variante && varianteWidget(w.type, cfg.variante).appareil !== appareil) { e(`widget ${id} : variante incompatible avec l'appareil.`); continue; }
      cfg.appareil = appareil;
    }
    if (w.type === 'meteo') {
      const lat = typeof c.lat === 'number' && c.lat >= -90 && c.lat <= 90 ? c.lat : null;
      const lon = typeof c.lon === 'number' && c.lon >= -180 && c.lon <= 180 ? c.lon : null;
      const ville = texte(c.ville, 60);
      if (projectionStockee && ville) cfg.ville = ville;
      else if (lat === null || lon === null || !ville) e(`widget ${id} : ville, lat et lon requis.`);
      else Object.assign(cfg, { lat, lon, ville });
    }
    if (w.type === 'horloge') {
      if (!cfg.variante) {
        if (c.fuseau !== undefined) cfg.fuseau = fuseauValide(c.fuseau) ? c.fuseau : FUSEAU_DEFAUT;
        cfg.style = ['analogique', 'numerique'].includes(c.style) ? c.style : 'analogique';
      } else if (cfg.variante === 'mondiale') {
        const villes = c.fuseaux;
        if (c.fuseau !== undefined || !Array.isArray(villes) || ![3, 4].includes(villes.length) ||
            new Set(villes).size !== villes.length || !villes.every(fuseauIanaValide)) {
          e(`widget ${id} : trois ou quatre fuseaux IANA distincts sont requis.`); continue;
        }
        cfg.fuseaux = [...villes];
      } else {
        const valide = cfg.variante === 'ville' ? fuseauIanaValide(c.fuseau)
          : c.fuseau === undefined || fuseauValide(c.fuseau);
        if (c.fuseaux !== undefined || !valide) {
          e(`widget ${id} : fuseau IANA invalide.`); continue;
        }
        if (c.fuseau !== undefined) cfg.fuseau = c.fuseau;
      }
    }
    if (w.type === 'disques') cfg.source = cfg.variante ?? (['nexus', 'synology', 'smart'].includes(c.source) ? c.source : 'nexus');
    let type = w.type === 'prive-actualites' ? 'actualites' : w.type;
    // Migration : un ancien widget « conteneur » qui décrit en réalité un matériel (Xbox, imprimante, Freebox…) devient un widget d'appareil.
    if (type === 'prive-conteneur' && serviceSansDocker(c.service) && APPAREILS.includes(c.service)) {
      sortie.widgets[id] = { type: 'prive-appareil', label, config: { appareil: c.service, ...(c.app !== undefined && c.app !== '' && (c.app === 'aucune' || Object.hasOwn(sortie.apps, c.app)) ? { app: c.app } : {}) } };
      continue;
    }
    const serviceRetire = ['prive-conteneur', 'prive-catalogue', 'prive-service'].includes(type) &&
      SERVICES_RETIRES_DU_PORTAIL.includes(c.service);
    // Un widget de catalogue sans nom Docker était uniquement API. Ne pas créer une cible de supervision.
    if (serviceRetire && type === 'prive-catalogue' && !c.conteneur) {
      widgetsRetires.add(id);
      continue;
    }
    const conteneur = serviceRetire && type === 'prive-service' ? c.conteneur ?? c.service : c.conteneur;
    if (serviceRetire) type = 'prive-conteneur';
    if (type === 'prive-catalogue') {
      if (typeof c.service !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(c.service)) {
        e(`widget ${id} : service de catalogue invalide.`); continue;
      }
      cfg.service = c.service;
      if (c.conteneur !== undefined && (typeof c.conteneur !== 'string' || !NOM_CONTENEUR.test(c.conteneur))) {
        e(`widget ${id} : conteneur invalide.`); continue;
      }
      if (c.conteneur) cfg.conteneur = c.conteneur;
      if (c.icone !== undefined && !cheminAsset(c.icone)) { e(`widget ${id} : icône invalide.`); continue; }
      if (c.icone) cfg.icone = c.icone;
    }
    if (type === 'prive-service') {                                  // ancien widget : devient un widget conteneur avec son API
      if (!SERVICES_PRIVES.includes(c.service)) { e(`widget ${id} : service inconnu.`); continue; }
      type = 'prive-conteneur'; cfg.conteneur = c.service; cfg.service = c.service;
    } else if (type === 'prive-conteneur') {
      if (typeof conteneur !== 'string' || !NOM_CONTENEUR.test(conteneur)) { e(`widget ${id} : nom de conteneur invalide.`); continue; }
      cfg.conteneur = conteneur;
      if (!serviceRetire && c.service !== undefined && c.service !== '') {
        if (!SERVICES_PRIVES.includes(c.service) && !(lectureHistorique && c.service === 'cloudflare')) { e(`widget ${id} : service inconnu.`); continue; }
        cfg.service = c.service === 'cloudflare' ? 'cloudflared' : c.service;
      }
    }
    if (type === 'prive-conteneur' && c.reseau !== undefined) {
      if (!['cumul', 'debit'].includes(c.reseau)) { e(`widget ${id} : mode réseau invalide.`); continue; }
      cfg.reseau = c.reseau;
    }
    if (['prive-conteneur', 'prive-catalogue'].includes(type) && c.mesures !== undefined) {
      if (typeof c.mesures !== 'string' || !Object.hasOwn(MESURES_WIDGET, c.mesures)) {
        e(`widget ${id} : choix des mesures affichées invalide.`); continue;
      }
      if (!serviceRetire || c.mesures !== 'service') cfg.mesures = c.mesures;
    }
    // Application ouverte au clic sur le widget : une app existante, « aucune », ou automatique (absent).
    if (type !== 'actualites' && c.app !== undefined && c.app !== '' && !appsRetirees.has(c.app)) {
      if (SERVICES_RETIRES_DU_PORTAIL.includes(c.app)) cfg.app = 'aucune';
      else if (c.app === 'aucune' || (typeof c.app === 'string' && Object.hasOwn(sortie.apps, c.app))) cfg.app = c.app;
      else { e(`widget ${id} : application « ${String(c.app).slice(0, 40)} » inconnue.`); continue; }
    }
    sortie.widgets[id] = { type, label, config: cfg };
  }

  // Piles de widgets (comme sur iOS) : 2 à 7 widgets de même taille empilés, avec rotation automatique facultative.
  // Une pile réduite à un widget garde ce widget à son emplacement. Une pile vidée disparaît.
  const pilesMigrees = new Map();
  for (const [id, p] of Object.entries(brut.piles || {})) {
    if (!ID.test(id)) { e(`pile « ${id} » : identifiant invalide.`); continue; }
    const anciensMembres = Array.isArray(p?.widgets) ? [...new Set(p.widgets)] : [];
    const membres = anciensMembres.filter((id) => !widgetsRetires.has(id));
    if (membres.length > 10 || membres.some((x) => typeof x !== 'string' || !Object.hasOwn(sortie.widgets, x))) { e(`pile ${id} : de 2 à 10 widgets existants.`); continue; }
    if (membres.length < 2) {
      if (membres.length === anciensMembres.length) e(`pile ${id} : de 2 à 10 widgets existants.`);
      else pilesMigrees.set(id, membres[0]);
      continue;
    }
    sortie.piles[id] = { label: texte(p.label, 40, false) || 'Pile', widgets: membres, auto: p.auto === true, secondes: [5, 10, 20, 30, 60].includes(p.secondes) ? p.secondes : 10 };
  }

  const source = sourceDesPages(brut, lectureHistorique);
  const lignesAdmissibles = lectureHistorique && r.grilleAccueil !== FORMAT_ACCUEIL ? LIGNES_HISTORIQUES : GRILLE.lignes;
  // Les quatre places des apps ordinaires précèdent le groupe des icônes fixes.
  const dockApps = [], dockVersPrive = [];
  for (const id of Array.isArray(source.dock) ? source.dock : []) {
    if (dockFixe(id) || ['boutique', 'atelier3d'].includes(id) || appsRetirees.has(id) || dockApps.includes(id)) continue;
    if (Object.hasOwn(sortie.apps, id)) {
      if (!adresseLocale(sortie.apps[id].href)) dockApps.push(id);
      // Ancien fichier : l'app locale quitte le dock pour une page privée ajoutée à la fin (rien n'est perdu).
      else if (lectureHistorique) { dockVersPrive.push(id); avertir(`dock : l'app « ${sortie.apps[id].label} » pointe vers le réseau local : déplacée sur une page privée.`); }
      else e(`dock : l'app « ${sortie.apps[id].label} » pointe vers le réseau local : elle ne peut pas être dans le dock.`);
    } else e(`dock : app inconnue « ${id} ».`);
  }
  sortie.dock = [...dockApps.slice(0, GRILLE.dockMax - 1), ...dockSysteme(appStoreActif)];

  const idsPages = new Set(), reserves = new Set(Array.isArray(source.pages) ? source.pages.map((p) => p?.id) : []);
  const pagesMigrees = new Set(source.pagesBoutique);
  const suites = source.suites;
  // Pages ajoutées au chargement d'un ancien fichier (élément déplacé vers une page privée, ou agrandi sans place libre) :
  // Identifiant unique dérivé de la page d’origine et place d’origine prioritaire quand elle est libre.
  const nouvelleIdPage = (base, suffixe) => {
    const id = identifiantPageAjoutee(base, suffixe, (id) => reserves.has(id) || idsPages.has(id));
    idsPages.add(id);
    return id;
  };
  const placer = (plan, it, conserverPlace = true) => {
    const place = conserverPlace && plan.libre(it.col, it.lig, it.w, it.h) ? { col: it.col, lig: it.lig } : plan.premiere(it.w, it.h);
    if (!place) return null;
    plan.poser(place.col, place.lig, it.w, it.h);
    return { ...it, ...place };
  };
  const ajouterPages = (origine, elements, privee, suffixe, { relier = true, debordes = [] } = {}) => {
    const pagesAjoutees = [];
    for (const [i, it] of [...debordes, ...elements].entries()) {
      const conserverPlace = i >= debordes.length;
      let place;
      for (const { plan, page } of pagesAjoutees) {
        place = placer(plan, it, conserverPlace);
        if (place) { page.elements.push(place); break; }
      }
      if (place) continue;
      const plan = creerPlan(GRILLE.colonnes, GRILLE.lignes);
      const page = { id: nouvelleIdPage(origine, suffixe), elements: [placer(plan, it, conserverPlace)], ...(privee ? { prive: true } : {}) };
      pagesAjoutees.push({ plan, page });
      sortie.pages.push(page);
      if (relier) suites.set(origine, [...(suites.get(origine) ?? []), page.id]);
    }
  };
  if (!Array.isArray(source.pages) || source.pages.length < 1) e('Il faut au moins une page.');
  else source.pages.forEach((p, i) => {
    let idPage = p?.id;
    if (idPage === undefined) {
      let n = i + 1;
      do { idPage = 'page-' + n++; } while (reserves.has(idPage) || idsPages.has(idPage));
    }
    if (typeof idPage !== 'string' || !ID.test(idPage) || idsPages.has(idPage)) { e('Identifiant de page invalide ou dupliqué.'); return; }
    idsPages.add(idPage);
    const items = [], versPrive = [], aReloger = [];
    const occupe = creerPlan(GRILLE.colonnes, lignesAdmissibles);
    const privee = p?.prive === true;
    if (!Array.isArray(p?.elements)) {
      e(`Page ${i + 1} : liste d'éléments invalide.`);
      sortie.pages.push({ id: idPage, elements: [], ...(privee ? { prive: true } : {}) }); return;
    }
    for (const it of p.elements) {
      let type = it?.type, id = it?.id;
      if (!TYPES_ELEMENT.includes(type) || typeof id !== 'string') { e(`Page ${i + 1} : élément invalide.`); continue; }
      if (type === 'systeme' && id === APP_STORE) {
        if (!privee && !lectureHistorique) { e(`Page ${i + 1} : cette icône exige une page privée.`); continue; }
        pagesMigrees.add(idPage);
        continue;
      }
      if ((type === 'app' && appsRetirees.has(id)) || (type === 'widget' && widgetsRetires.has(id))) {
        pagesMigrees.add(idPage);
        continue;
      }
      if (type === 'pile' && pilesMigrees.has(id)) {
        id = pilesMigrees.get(id);
        if (id === undefined) { pagesMigrees.add(idPage); continue; }
        type = 'widget';
      }
      const portee = type === 'systeme' ? porteeSysteme(id, manifestes) : undefined;
      const systemeConnu = Boolean(portee) || (identifiantModuleValide(id)
        && (lectureHistorique || placementsModulesAbsents.has(`${privee}:${id}`)));
      const existe = type === 'systeme' ? systemeConnu : type === 'app' ? Object.hasOwn(sortie.apps, id) : type === 'dossier' ? Object.hasOwn(sortie.dossiers, id) : type === 'pile' ? Object.hasOwn(sortie.piles, id) : Object.hasOwn(sortie.widgets, id);
      if (!existe) { e(`Page ${i + 1} : ${type} inconnu « ${id} ».`); continue; }
      // Élément réservé aux pages privées posé sur une page publique : refusé à l'écriture ; dans un ancien fichier, il est
      // déplacé sur une page privée ajoutée juste après (rien ne devient public, rien n'est perdu, le démarrage n'échoue pas).
      const exigePrive = privee ? null
        : type === 'app' && adresseLocale(sortie.apps[id]?.href) ? `l'app « ${sortie.apps[id].label} » pointe vers le réseau local : elle exige une page privée`
        : portee === 'privee' ? 'cette icône exige une page privée'
        : type === 'widget' && widgetPriveSeulement(sortie.widgets[id]) ? `le widget « ${id} » n'est autorisé que sur une page privée`
        : type === 'pile' && sortie.piles[id].widgets.some((m) => widgetPriveSeulement(sortie.widgets[m])) ? `la pile « ${id} » contient un widget privé`
        : null;
      if (exigePrive && !lectureHistorique) { e(`Page ${i + 1} : ${exigePrive}.`); continue; }
      if (exigePrive) avertir(`Page ${i + 1} : ${exigePrive} ; élément déplacé sur une page privée ajoutée après elle.`);
      const redim = type === 'widget' || type === 'pile';
      let w = redim ? entier(it.w, 1, GRILLE.colonnes) : 1;
      const ancienProwlarr = lectureHistorique && type === 'widget' && ['prive-conteneur', 'prive-catalogue'].includes(sortie.widgets[id].type)
        && sortie.widgets[id].config.service === 'prowlarr' && w === 4 && [4, 6].includes(it.h);
      let h = ancienProwlarr ? 2 : redim ? entier(it.h, 1, lignesAdmissibles) : 1;
      // Tailles retirées le 25 novembre 2026 (demande du propriétaire), ramenées sans perte, au chargement comme à l'écriture :
      // le widget Conteneurs n'existe plus qu'en Grand (4 × 4) ; les anciens formats Énorme de Sonarr et Radarr passent respectivement en Moyen et Grand.
      // Réduire ne peut ni sortir de la grille ni chevaucher un voisin : la case reste dans l'emprise d'origine.
      const widgetPlace = type === 'widget' ? sortie.widgets[id] : null;
      if (w !== null && h !== null && widgetPlace?.type === 'prive-conteneurs' && w >= 4 && h >= 4 && (w !== 4 || h !== 4)) { w = 4; h = 4; }
      if (w === 4 && h === 6 && widgetPlace?.type === 'prive-conteneur') {
        if (widgetPlace.config.service === 'sonarr') h = 2;
        if (widgetPlace.config.service === 'radarr') h = 4;
      }
      const col = entier(it.col, 0, GRILLE.colonnes - 1), lig = entier(it.lig, 0, lignesAdmissibles - 1);
      if (w === null || h === null || col === null || lig === null || col + w > GRILLE.colonnes || lig + h > lignesAdmissibles) { e(`Page ${i + 1} : ${id} hors grille.`); continue; }
      const stats = type === 'widget' && TYPES_STATS.has(sortie.widgets[id].type)
        ? [sortie.widgets[id].type]
        : type === 'pile' ? sortie.piles[id].widgets.map((m) => sortie.widgets[m]?.type).filter((t) => TYPES_STATS.has(t)) : [];
      const ancienneTailleStatDisque = lectureHistorique && h === 2 &&
        stats.every((t) => t === 'prive-stats-disques' || t === 'prive-stats-temperatures');
      // Petit (2×2) : seulement CPU, mémoire et réseau (compteur et courbe). Les autres widgets de supervision restent en largeur 4.
      const petitStats = stats.length > 0 && w === 2 && h === 2 && stats.every((t) => PETITS_STATS.has(t));
      if (stats.length && !petitStats && (w !== 4 || (!stats.every((t) => HAUTEURS_STATS[t].includes(h)) && !ancienneTailleStatDisque))) {
        e(`Page ${i + 1} : taille de widget de supervision invalide.`); continue;
      }
      const widgets = type === 'widget' ? [sortie.widgets[id]]
        : type === 'pile' ? sortie.piles[id].widgets.map((m) => sortie.widgets[m]) : [];
      const formatInvalide = widgets.find((widget) => {
        if (!widget) return false;
        const formats = formatsDuWidget(widget);
        return formats && !formats.some(([x, y]) => w === x && h === y);
      });
      let aAgrandir = false;
      if (formatInvalide) {
        // Ancien fichier : une taille retirée le 25 novembre 2026 est ramenée à la taille permise la plus proche.
        const remplacement = lectureHistorique ? tailleDeRemplacement(widgets, w, h) : null;
        if (!remplacement) {
          const libelle = formatInvalide.type.startsWith('prive-') ? 'widget privé' : 'widget';
          e(`Page ${i + 1} : taille de ${libelle} invalide.`); continue;
        }
        avertir(`Page ${i + 1} : ${id} passe de ${w} × ${h} (format retiré) à ${remplacement[0]} × ${remplacement[1]}.`);
        // Plus petit : la case reste dans son emprise d'origine. Plus grand (PlayStation 2 × 2 → 4 × 2) : il faut lui trouver une place.
        aAgrandir = remplacement[0] > w || remplacement[1] > h;
        [w, h] = remplacement;
      }
      if (!aAgrandir && !exigePrive) {
        if (!occupe.libre(col, lig, w, h)) { e(`Page ${i + 1} : ${id} chevauche un autre élément.`); continue; }
        occupe.poser(col, lig, w, h);
      }
      const placement = bornerHauteurHistorique({ type, id, col, lig, w, h }, widgets.map(formatsDuWidget), avertir, e);
      if (exigePrive || aAgrandir) {
        (exigePrive ? versPrive : aReloger).push(placement);
        pagesMigrees.add(idPage);
      } else items.push(placement);
    }
    const { plan, gardes, debordes } = rangerAccueil(items);
    if (debordes.length && !gardes.length) pagesMigrees.add(idPage);
    // Les éléments agrandis par une migration de format passent après les placements compatibles.
    const debordement = [];
    for (const it of aReloger) {
      const place = placer(plan, it);
      if (place) gardes.push(place); else debordement.push(it);
    }
    sortie.pages.push({ id: idPage, elements: gardes, ...(privee ? { prive: true } : {}) });
    ajouterPages(idPage, debordement, privee, '-suite', { debordes });
    ajouterPages(idPage, versPrive, true, '-prive');
  });
  // Page ajoutée à la fin, reliée à aucun profil (le dock n'est pas une page) : visible dans le profil Tout.
  if (dockVersPrive.length) ajouterPages('dock', dockVersPrive.map((id) => ({ type: 'app', id, col: 0, lig: 0, w: 1, h: 1 })), true, '-prive', { relier: false });
  let aujourd = r.aujourdhui === undefined ? [] : r.aujourdhui;
  if (Array.isArray(aujourd)) aujourd = aujourd.filter((id) => !widgetsRetires.has(id));
  if (!Array.isArray(aujourd) || aujourd.length > 8 || new Set(aujourd).size !== aujourd.length ||
      aujourd.some((id) => typeof id !== 'string' || !Object.hasOwn(sortie.widgets, id))) e('Widgets de la vue Aujourd’hui invalides.');
  else sortie.reglages.aujourdhui = [...aujourd];
  // Comme sur iPadOS : une app n'existe qu'une seule fois (dock, page ou dossier). Priorité au dock, puis aux pages dans l'ordre, puis aux dossiers.
  const cleApp = (id) => `app:${id}`;
  const dejaPlacee = new Set(sortie.dock.filter((id) => !dockFixe(id)).map(cleApp));
  for (const p of sortie.pages) p.elements = p.elements.filter((it) => {
    if (it.type !== 'app' && it.type !== 'systeme') return true;
    const cle = it.type === 'systeme' ? `systeme:${it.id}` : cleApp(it.id);
    if (dejaPlacee.has(cle)) return false;
    dejaPlacee.add(cle); return true;
  });
  for (const dos of Object.values(sortie.dossiers)) {
    dos.enfants = dos.enfants.filter((c) => { const cle = cleApp(c); if (dejaPlacee.has(cle)) return false; dejaPlacee.add(cle); return true; });
  }
  // Comme sur iPadOS : une page vide n'existe pas (on garde toujours au moins une page publique).
  const gardees = sortie.pages.filter((p) => p.elements.length > 0);
  if (!projectionStockee) {
    if (gardees.some((p) => !p.prive)) sortie.pages = gardees;
    else if (sortie.pages.length) sortie.pages = [sortie.pages.find((p) => !p.prive) ?? sortie.pages[0], ...gardees.filter((p) => p.prive)];
  }
  for (const page of sortie.pages) pagesMigrees.delete(page.id);
  sortie.profils = validerProfils(brut.profils, sortie.pages, pagesMigrees, e, suites);
  if (sortie.pages.length && !sortie.pages.some((p) => !p.prive)) e('Il faut au moins une page publique.');

  if (erreurs.length) return { ok: false, erreurs };
  return avertissements.length ? { ok: true, disposition: sortie, avertissements } : { ok: true, disposition: sortie };
}

// lectureSeule : conteneur public. Il ne crée ni n'écrit rien ; il relit la disposition quand le fichier change
// (l'écriture est faite par le conteneur privé, qui partage le même dossier de données).
export function creerStockage({ dossierDonnees, fichierDefaut, lectureSeule = false, aliasSupervision, manifestes = manifestesLivres, coffre,
  appStoreActif = () => !lectureSeule && porteeSysteme(APP_STORE, manifestes) === 'privee',
  journal = (m) => console.log(new Date().toISOString() + ' ' + m) }) {
  let { disposition: fichier, sauvegardes, coffre: fichierCoffre, meteoPublicCle } = cheminsDonnees(dossierDonnees);
  if (!lectureSeule) mkdirSync(sauvegardes, { recursive: true, mode: 0o700 });
  const meteo = () => creerPositionMeteo({ dossier: dossierDonnees, fichierCle: meteoPublicCle });
  const modulesPublics = new Set([...manifestes].filter(([, m]) => m.portee === 'publique').map(([id]) => id));
  const prive = !lectureSeule && coffre ? creerDispositionCoffre({ dossierDonnees, fichier, sauvegardes, fichierCoffre, coffre,
    verifier: brut => valider(brut, { lectureHistorique: true, manifestes }).ok,
    preparerPublication(brut, ancienneCapsule) {
      const { disposition } = valider(brut, { lectureHistorique: true, manifestes });
      if (!disposition) throw new Error('Disposition privée invalide.');
      const position = Object.values(disposition.widgets).find(w => w.type === 'meteo')?.config;
      return { ...projectionPublique(disposition, modulesPublics), meteoServeur: meteo().sceller(position, ancienneCapsule) };
    },
  }) : null;

  const marque = () => { try { return statSync(fichier).mtimeMs; } catch { return -1; } };
  function charger(octets) {
    const source = existsSync(fichier) ? fichier : fichierDefaut;
    // Adapter les formats historiques à la lecture et retenir les raccourcis de modules absents.
    const brut = JSON.parse(octets ?? readFileSync(source, 'utf8'));
    const projectionStockee = lectureSeule && brut?.dispositionCoffre === VERSION_PROJECTION;
    const v = valider(brut, { lectureHistorique: true, manifestes, projectionStockee, appStoreActif: appStoreActif() });
    if (!v.ok) throw new Error('Disposition invalide : ' + v.erreurs.join(' | '));
    if (projectionStockee) return { ...v.disposition, positionMeteo: meteo().lire(brut.meteoServeur) };
    // Corrections faites sur un ancien fichier : notées dans le journal (le fichier lui-même n'est réécrit qu'au prochain enregistrement).
    for (const m of v.avertissements ?? []) journal('[disposition] Ancienne donnée corrigée au chargement : ' + m);
    // Un alias retiré du déploiement ne doit pas empêcher de modifier les autres réglages.
    if (!lectureSeule && aliasSupervision) {
      for (const choix of Object.values(v.disposition.reglages.alertesPortail.sources)) {
        if (choix.alias !== null && !aliasSupervision.includes(choix.alias)) {
          choix.alias = null;
          if (choix.discord === true) choix.discord = false;
        }
      }
      const regles = v.disposition.reglages.supervision;
      for (const [nom, regle] of Object.entries(regles)) {
        if (regle.alias !== null && !aliasSupervision.includes(regle.alias)) regles[nom] = { active: false, alias: null };
      }
    }
    return v.disposition;
  }

  let courante = charger(prive?.charger());
  let valeurChargee = prive ? prive.valeur() : undefined;
  let vue = marque();

  function rafraichirPrive() {
    if (prive && prive.valeur() !== valeurChargee) {
      courante = charger(prive.actualiser());
      valeurChargee = prive.valeur();
      vue = marque();
    }
  }

  return {
    dernierEnregistrement() { return vue >= 0 ? new Date(vue).toISOString() : null; },
    lire() {
      rafraichirPrive();
      if (lectureSeule) {
        const { disposition: suivant, meteoPublicCle: cleSuivante } = cheminsDonnees(dossierDonnees);
        const bascule = suivant !== fichier;
        fichier = suivant;
        meteoPublicCle = cleSuivante;
        const m = marque();
        if (bascule || m !== vue) {
          try { courante = charger(); vue = m; }
          catch {
            if (bascule) {
              fichier = null;
              throw new Error('Disposition active illisible.');
            }
            // Un JSON historique modifié hors de l’application peut être temporairement illisible.
          }
        }
      }
      const actif = appStoreActif();
      if (courante.dock.includes(APP_STORE) === actif) return courante;
      const dock = courante.dock.filter((id) => !dockFixe(id));
      return { ...courante, dock: [...dock, ...dockSysteme(actif)] };
    },
    // `avantEcriture(courante, suivante)` est appelé une fois la disposition validée, juste avant de l’écrire.
    ecrire(brut, { avantEcriture } = {}) {
      if (lectureSeule) return { ok: false, erreurs: ['Ce conteneur est en lecture seule.'] };
      rafraichirPrive();
      // Garder les placements masqués d’une app absente lors de l’enregistrement des autres réglages.
      const placementsModulesAbsents = new Set(courante.pages.flatMap(page => page.elements
        .filter(it => it.type === 'systeme' && !porteeSysteme(it.id, manifestes))
        .map(it => `${Boolean(page.prive)}:${it.id}`)));
      const v = valider(brut, { aliasSupervision, manifestes, placementsModulesAbsents, appStoreActif: appStoreActif() });
      if (!v.ok) return { ok: false, erreurs: v.erreurs };
      if (brut.rev !== courante.rev) return { ok: false, conflit: true, erreurs: ['La disposition a changé entre-temps. Rechargez avant d’enregistrer.'] };
      const suivante = { ...v.disposition, rev: courante.rev + 1 };
      try { avantEcriture?.(courante, suivante); } catch { /* Une alerte en échec ne bloque pas l’enregistrement. */ }
      if (prive) {
        prive.ecrire(suivante, courante.rev);
        valeurChargee = prive.valeur();
        courante = suivante; vue = marque();
        return { ok: true, disposition: suivante };
      }
      if (existsSync(fichier)) copyFileSync(fichier, join(sauvegardes, `disposition-${String(courante.rev).padStart(6, '0')}.json`));
      const tmp = fichier + '.tmp';
      writeFileSync(tmp, JSON.stringify(suivante, null, 2), { mode: 0o600 });
      renameSync(tmp, fichier);
      courante = suivante; vue = marque();
      const anciennes = readdirSync(sauvegardes).filter((f) => f.startsWith('disposition-')).sort();
      for (const f of anciennes.slice(0, Math.max(0, anciennes.length - 20))) unlinkSync(join(sauvegardes, f));
      return { ok: true, disposition: suivante };
    },
  };
}


// Ce que le site public a le droit de savoir : jamais les pages privées, ni les applications ou widgets qui n'y figurent que là.
export function projectionPublique(d, modulesPublics = modulesPublicsLivres) {
  const apps = new Set(), dossiers = new Set(), widgets = new Set();
  const estWidgetPrive = (id) => widgetPriveSeulement(d.widgets[id]);
  const appPublique = (id) => Object.hasOwn(d.apps, id) && !adresseLocale(d.apps[id].href);
  const dock = d.dock.filter((id) => id === 'reglages' || !dockFixe(id) && appPublique(id));
  const dossierPublic = (id) => d.dossiers[id].enfants.some(appPublique);
  const pages = d.pages.filter((p) => !p.prive).map((p) => ({
    ...p,
    elements: p.elements.filter((it) => {
      if (it.type === 'systeme') return it.id === 'reglages' || modulesPublics.has(it.id);
      if (it.type === 'app') return appPublique(it.id);
      if (it.type === 'dossier') return dossierPublic(it.id);
      if (it.type === 'widget') return !estWidgetPrive(it.id);
      if (it.type === 'pile') return !d.piles?.[it.id]?.widgets.some(estWidgetPrive);
      return true;
    }),
  }));
  const pagesVisibles = pages.filter((p) => p.elements.length > 0);   // pas de page vide à l'affichage public non plus
  if (pagesVisibles.length) pages.splice(0, pages.length, ...pagesVisibles);
  for (const id of dock) if (id !== 'reglages') apps.add(id);
  for (const pg of pages) for (const it of pg.elements) {
    if (it.type === 'app') apps.add(it.id);
    else if (it.type === 'dossier') dossiers.add(it.id);
    else if (it.type === 'widget') widgets.add(it.id);
  }
  const dossiersPublics = Object.fromEntries([...dossiers].map((id) => {
    const dossier = d.dossiers[id];
    const enfants = dossier.enfants.filter(appPublique);
    for (const enfant of enfants) apps.add(enfant);
    return [id, { ...dossier, enfants }];
  }));
  // La position exacte (latitude, longitude) du widget météo ne sort jamais en public : le serveur calcule la météo, le navigateur n'a besoin que de la ville.
  const widgetsPublics = (table) => Object.fromEntries(Object.entries(table).map(([k, w]) => {
    if (w.type === 'actualites') return [k, { type: w.type, label: w.label, config: {} }];
    if (w.config?.app && !apps.has(w.config.app) && w.config.app !== 'aucune') {
      const { app, ...config } = w.config;
      w = { ...w, config };
    }
    if (w.type !== 'meteo') return [k, w];
    const { lat, lon, ...config } = w.config ?? {};
    return [k, { ...w, config }];
  }));
  const garder = (table, ids) => Object.fromEntries(Object.entries(table).filter(([k]) => ids.has(k)));
  const piles = new Set();
  for (const pg of pages) for (const it of pg.elements) if (it.type === 'pile') { piles.add(it.id); for (const m of (d.piles?.[it.id]?.widgets || [])) widgets.add(m); }
  // Une app sans emplacement n'est publiée que si le propriétaire l'a explicitement autorisée.
  // Une référence privée (page, dossier ou raccourci de widget) garde la priorité sur cette option.
  const prives = new Set();
  for (const page of d.pages.filter((p) => p.prive)) for (const it of page.elements) {
    if (it.type === 'app') prives.add(it.id);
    if (it.type === 'dossier') for (const id of d.dossiers[it.id].enfants) prives.add(id);
    if (it.type === 'widget') prives.add(d.widgets[it.id]?.config?.app);
    if (it.type === 'pile') for (const id of d.piles?.[it.id]?.widgets ?? []) prives.add(d.widgets[id]?.config?.app);
  }
  for (const [id, app] of Object.entries(d.apps)) {
    if (app.bibliothequePublique && !prives.has(id) && appPublique(id)) apps.add(id);
  }
  const { supervision, notifications, alertesPortail, maison, actualites, equipements, pastillesAppareils, appStorePropose, ...reglages } = d.reglages;
  const placesVitrine = widgetsPosesPublics(d);
  reglages.aujourdhui = widgetsAujourdHui(d).filter((id) => !d.widgets[id]?.type.startsWith('prive-') || placesVitrine.has(id));
  for (const id of reglages.aujourdhui) widgets.add(id);
  if (reglages.activites) {
    const { active, plex } = reglages.activites;
    reglages.activites = { active, plex };
  }
  const idsPublics = new Set(pages.map((p) => p.id));
  const profils = (d.profils ?? [PROFIL_TOUT]).filter((p) => p.public)
    .map((p) => ({ ...p, pages: p.pages.filter((id) => idsPublics.has(id)) }));
  const identifiantsPublics = new Map();
  for (const id of widgets) if (placesVitrine.has(id)) {
    identifiantsPublics.set(id, 'vitrine-' + identifiantVitrine(id, d.widgets[id]));
  }
  const sourceWidgets = Object.fromEntries([...widgets]
    .filter((id) => !d.widgets[id]?.type.startsWith('prive-') || placesVitrine.has(id))
    .map((id) => [identifiantsPublics.get(id) ?? id, d.widgets[id]]));
  const widgetsRendus = widgetsPublics(sourceWidgets);
  for (const id of widgets) if (placesVitrine.has(id)) {
    const original = d.widgets[id];
    widgetsRendus[identifiantsPublics.get(id)] = {
      type: 'vitrine',
      label: libelleVitrine(original.type),
      config: { id: identifiantVitrine(id, original) },
    };
  }
  const pagesVitrine = pages.map((page) => ({ ...page, elements: page.elements.map((item) =>
    item.type === 'widget' && identifiantsPublics.has(item.id) ? { ...item, id: identifiantsPublics.get(item.id) } : item) }));
  const pilesRendues = Object.fromEntries([...piles].map((id) => [id, { ...d.piles[id],
    widgets: d.piles[id].widgets.map((widgetId) => identifiantsPublics.get(widgetId) ?? widgetId) }]));
  reglages.aujourdhui = reglages.aujourdhui.map((id) => identifiantsPublics.get(id) ?? id);
  return { version: d.version, rev: d.rev, reglages, profils, apps: garder(d.apps, apps), dossiers: dossiersPublics, widgets: widgetsRendus, piles: pilesRendues, pages: pagesVitrine, dock };
}
