import { FORMATS_WIDGETS } from '../../web/public/formats-widgets.js';
import { widgetPropose } from '../../web/public/widgets-variantes.js';
import { cheminsDonnees } from '../chemins-donnees.js';
import { cadenceService } from '../../web/public/cadences-sources.js';
import { cacheSource } from '../sources/commun.js';
import { ACCES } from './acces.js';
import { SERVICES_PRIVES } from '../disposition.js';
import { creerMoteur, definitions, validerAdresse } from '../catalogue/index.js';
import { SERVICES_RETIRES, cleCoffreBoutique } from '../catalogue/services-retires.js';
import { CLE_CONNECTEURS, lireConnecteurs, reprendreConnecteurs } from './coffre-connecteurs.js';
import { demoServiceRiche } from './sources/services-riches.js';
import { DEMO_CONTENEURS } from './sources/index.js';
import { DEMO_FREEBOX } from './sources/freebox.js';
import { mesureDemo } from '../supervision/demo.js';
import { demoMachines } from '../supervision/machines.js';
import { familleDe, natureDe, FORMATS_MACHINES, FORMATS_SERVICES, SERVICES_RICHES, conteneurSansApi, formatsAppareil } from '../../web/public/services-modele.js';

export { NOM_ICONE_BOUTIQUE } from '../catalogue/validation.js';

const TAILLES = { petit: [2, 2], moyen: [4, 2], grand: [4, 4], enorme: [4, 6] };
const CONNUS = {
  plex: ['Plex', 'Médias'], kavita: ['Kavita', 'Médias'], tautulli: ['Tautulli', 'Médias'],
  sonarr: ['Sonarr', 'Automatisation'], radarr: ['Radarr', 'Automatisation'], prowlarr: ['Prowlarr', 'Automatisation'],
  cloudflared: ['Cloudflare', 'Infrastructure'], seerr: ['Seerr', 'Médias'], gluetun: ['Gluetun', 'Réseau'], freebox: ['Freebox', 'Réseau'],
  synology: ['Synology', 'Infrastructure'], hue: ['Philips Hue', 'Domotique'],
  qbittorrent: ['qBittorrent', 'Téléchargements'],
  imprimante: ['Imprimante HP', 'Appareils'], appletv: ['Apple TV', 'Appareils'], xbox: ['Xbox', 'Appareils'],
  playstation: ['PlayStation', 'Appareils'], conteneur: ['Conteneur Docker', 'Infrastructure'],
};
const WIDGETS = [
  ['horloge', 'Horloge', 'Utilitaires', [[2, 2]], { style: 'numerique' }],
  ['meteo', 'Météo', 'Utilitaires', [[2, 2], [4, 2], [4, 4]], { ville: 'Paris', lat: 48.86, lon: 2.35 }],
  ['sorties', 'Sorties', 'Médias', FORMATS_WIDGETS.sorties],
  ['disques', 'Baies de disques', 'Infrastructure', [[4, 2]], { source: 'nexus' }],
  ['lecture', 'En cours sur Plex', 'Médias', [[2, 2], [4, 2], [4, 4], [4, 6]]],
  ['media-recents', 'Ajouts récents Plex', 'Médias', [[4, 4], [4, 6]]],
  ['media-livres', 'Livres Kavita', 'Médias', [[4, 4], [4, 6]]],
  ['media-classement', 'Classement Plex', 'Médias', FORMATS_WIDGETS['media-classement']],
  ['media-historique', 'Activité Plex', 'Médias', [[4, 2]]],
  ['musique', 'Ajouts récents Musique', 'Médias', FORMATS_WIDGETS.musique],
  ['prive-lumieres', 'Lumières', 'Domotique', [[4, 2], [4, 4], [4, 6]]],
  ['prive-consommation', 'Consommation', 'Domotique', FORMATS_WIDGETS['prive-consommation'], {}, 'maison'],
  ['prive-camera', 'Caméra', 'Domotique', [[4, 2]]],
  ['prive-conteneurs', 'Liste des conteneurs', 'Infrastructure', [[4, 4], [6, 4], [8, 4], [8, 6], [10, 6]]],
  ['prive-conteneurs-sante', 'Santé des conteneurs', 'Infrastructure', [[2, 2], [4, 2], [4, 4], [4, 6]], {}, 'portail'],
  ['prive-machines', 'Machines', 'Infrastructure', FORMATS_MACHINES, {}, 'portail'],
  ['prive-actualites', 'Actualités', 'Médias', FORMATS_WIDGETS.actualites],
  ['prive-activite', 'Activité des appareils', 'Appareils', [[4, 2], [4, 4], [4, 6]]],
  ...[['cpu', 'CPU Serveur'], ['memoire', 'Mémoire Serveur'], ['reseau', 'Réseau du serveur'],
    ['disques', 'Disques du serveur'], ['temperatures', 'Températures du serveur'], ['freebox', 'Débits Freebox']].map(([id, nom]) =>
    ['prive-stats-' + id, nom, 'Supervision', ['disques', 'temperatures'].includes(id) ? [[4, 4], [4, 6]] : [[4, 2], [4, 4]], { fenetre: '24h' }]),
];
// Widgets déjà faits qui viennent d'un même service : la Boutique les regroupe dans la fiche du service (clé = widget, valeur = id du service).
const GROUPES = { lecture: 'plex', 'media-recents': 'plex', 'media-classement': 'plex', 'media-historique': 'plex',
  'media-livres': 'kavita', 'prive-stats-freebox': 'freebox' };
const FIXES = new Set([...SERVICES_PRIVES, ...Object.keys(ACCES), 'conteneur', ...WIDGETS.map(([id]) => id)]);
const generique = '/assets/icons/portail.png';
const erreur = (statut, message) => Object.assign(new Error(message), { statut });
function objet(o) { return o && typeof o === 'object' && !Array.isArray(o); }

// `valeurs` : valeurs d'exemple de la définition (alignées sur ses champs) ; à défaut, des valeurs génériques selon le format.
function exemples(champs, valeurs) {
  const formats = { texte: 'Exemple', etat: 'En ligne', octets: 20_000_000, 'octets-par-seconde': 1_800_000, 'octets/s': 1_800_000, duree: 120 };
  const unites = { pourcentage: '%', octets: 'o', 'octets-par-seconde': 'o/s', 'octets/s': 'o/s', duree: 's' };
  return champs.map((c, i) => [c.libelle, valeurs?.[i] ?? formats[c.format] ?? 24 - i * 3, c.unite ?? unites[c.format]]);
}
function exempleListe(def) {
  if (!def.liste) return undefined;
  const cases = exemples(def.liste.champs);
  return { champs: cases.map(([libelle, , unite]) => ({ libelle, unite })),
    elements: [cases.map(([, valeur]) => valeur)] };
}

const APERCUS_MOYENS = {
  qbittorrent: { valeurs: [['En téléchargement', 5], ['Réception', 12_400_000, 'o/s'], ['En partage', 18], ['Envoi', 1_800_000, 'o/s']],
    transfert: { ratio: 1.35, restant: 245 } },
  gluetun: { valeurs: [['IP publique', '203.0.113.11'], ['Région', 'Hollande-Septentrionale'], ['Pays', 'Pays-Bas'], ['Port ouvert', 42001]] },
  cloudflared: { valeurs: [['Statut', 'Healthy'], ['IP publique', '203.0.113.8'], ['Connexions', 4]] },
};
function apercuRiche(id) {
  if (id === 'freebox') {
    const { series, points } = mesureDemo('freebox', '6h');
    return { apercuRiche: { valeurs: DEMO_FREEBOX.map(([libelle, valeur, unite]) => ({ libelle, valeur, unite })),
      historique: { series, points } } };
  }
  if (id === 'prive-machines') {
    const exemple = demoMachines();
    for (const courbe of Object.values(exemple.courbes)) courbe.points = courbe.points.filter((_, i) => i % 12 === 11);
    return { apercuRiche: exemple };
  }
  if (SERVICES_RICHES.includes(id)) {
    const resume = demoServiceRiche(id, 'resume');
    if (id === 'sonarr') return { apercuRiche: { ...resume,
      conteneur: DEMO_CONTENEURS.find(({ nom }) => nom === id) } };
    return { apercuRiche: { ...resume,
      ...(id === 'radarr' ? { file: demoServiceRiche(id, 'file'), sorties: demoServiceRiche(id, 'sorties') } : {}) } };
  }
  if (Object.hasOwn(APERCUS_MOYENS, id)) {
    const { valeurs, transfert } = APERCUS_MOYENS[id];
    return { apercuRiche: { valeurs: valeurs.map(([libelle, valeur, unite]) => ({ libelle, valeur, unite })), transfert } };
  }
  return {};
}

export function creerBoutique({ dossier, coffre, acces, privees, journal = () => {}, iconeLocale = () => generique, transport, reprendre = true }) {
  const options = transport ?? {};
  if (reprendre && coffre?.relireReglage) {
    try { reprendreConnecteurs(dossier, coffre); }
    catch { journal('[coffre] Reprise des définitions de connecteurs interrompue. Vérifiez le volume et le coffre.'); }
  }
  let versionDefinitions;
  let definitionsLocales = new Map();
  function lireDefinitions() {
    const valeur = coffre?.lire(CLE_CONNECTEURS);
    if (valeur !== versionDefinitions) {
      definitionsLocales = lireConnecteurs(valeur);
      versionDefinitions = valeur;
    }
    return definitionsLocales;
  }
  const moteur = creerMoteur({ dossierDefinitions: cheminsDonnees(dossier).catalogueSources, definitions, journal,
    lireDefinitions,
    ...(options.lireJson ? { lireJson: options.lireJson } : {}) });
  const catalogue = moteur.catalogue;
  const natifs = new Set(definitions.map((d) => d.id));
  const cache = new Map();

  const sommaire = (d) => ({ id: d.id, nom: d.nom, categorie: familleDe(d.id, d.categorie), nature: natureDe(d.id), icone: iconeLocale(d.icone), description: d.description,
    tailles: Object.hasOwn(FORMATS_SERVICES, d.id) ? FORMATS_SERVICES[d.id] : d.tailles.map((t) => TAILLES[t]).filter(Boolean), declaratif: true, historique: FIXES.has(d.id), importe: !natifs.has(d.id),
    exemple: exemples(d.champs.slice(0, 4), d.exemple), ...apercuRiche(d.id), ...(d.liste ? { exempleListe: exempleListe(d) } : {}) });
  function ancien(id) {
    const [nom, categorie] = CONNUS[id] ?? [id, 'Infrastructure'];
    return { id, nom, categorie: familleDe(id, categorie), nature: natureDe(id), icone: iconeLocale(id), description: id === 'conteneur' ? 'Mesures de fonctionnement du conteneur.' : 'Intégration du portail.',
      tailles: id === 'freebox' ? formatsAppareil(id) : FORMATS_SERVICES[id] ?? (id === 'conteneur' || conteneurSansApi({ service: id }) ? [[2, 2]] : [[4, 2]]),
      historique: true, ajout: SERVICES_PRIVES.includes(id) || id === 'conteneur',
      ...apercuRiche(id), exemple: id === 'conteneur' ? [['CPU', 12, '%'], ['RAM', 256_000_000, 'o']] : [['État', 'En ligne'], ['Mesure', 24]] };
  }
  const widget = ([id, nom, categorie, tailles, config, icone = id]) => ({
    id, nom, categorie: familleDe(id, categorie), tailles, config, icone: iconeLocale(icone), typeWidget: id,
    ...(id === 'prive-machines' ? { nature: natureDe(id), ...apercuRiche(id) } : {}),
    ...(GROUPES[id] ? { groupe: GROUPES[id] } : {}), prive: id.startsWith('prive-'), exemple: id === 'prive-consommation' ? [['Prises', 36, 'Wh'], ['Maison', 845, 'Wh']] : [['Mesure', 24], ['État', 'En ligne']],
  });
  async function lister() {
    const defs = await catalogue.lister({ complet: true });
    const declaratifs = new Set(defs.map(({ id }) => id));
    const energie = privees?.energieMaison?.lire();
    return [...defs.map(sommaire), ...[...new Set([...SERVICES_PRIVES, ...Object.keys(ACCES), 'conteneur'])]
      .filter((id) => !declaratifs.has(id)).map(ancien), ...WIDGETS.filter(([id]) => widgetPropose(id, energie)).map(widget)];
  }
  function configEnregistree(id) {
    try { return JSON.parse(coffre.lire(cleCoffreBoutique(id)) ?? '{}'); } catch { return {}; }
  }
  function configRiche(id) {
    if (!SERVICES_RICHES.includes(id)) return undefined;
    const config = configEnregistree(id);
    return config.url && config.cle ? { ...config, lireJson: options.lireJson } : undefined;
  }
  const accesDef = (def) => [{ id: 'url', libelle: 'Adresse du service', secret: false,
    aide: def.adresseParDefaut ?? 'Adresse HTTP(S) configurée' }, ...def.acces.filter((a) => a.id !== 'url')];
  function preparer(def, champs) {
    if (!objet(champs)) throw erreur(400, 'Accès invalide.');
    const connus = new Set(accesDef(def).map((c) => c.id));
    const courant = configEnregistree(def.id);
    // On ne travaille que sur les valeurs nettoyées : une valeur faite d'espaces (y compris insécables, que trim()
    // retire aussi) compte comme « non fournie ». Avant la revue de sécurité du 26/11/2026, le garde-fou ci-dessous
    // testait la valeur brute : une clé « » le contentait alors que l'ancienne clé restait en place et partait
    // vers la nouvelle adresse.
    const fournis = {};
    for (const [id, valeur] of Object.entries(champs)) {
      if (!connus.has(id) || typeof valeur !== 'string' || valeur.length > 512 || /[\u0000-\u001f\u007f]/.test(valeur)) {
        throw erreur(400, 'Un champ d’accès est invalide.');
      }
      const v = valeur.trim();
      if (v) fournis[id] = v;
    }
    const fusion = { ...courant, ...fournis };
    if (!validerAdresse(fusion.url)) throw erreur(400, 'Adresse de service HTTP(S) invalide.');
    const origine = (u) => { try { return new URL(u).origin; } catch { return null; } };
    if (courant.url && origine(courant.url) !== origine(fusion.url)) {
      // L'origine change : on repart sans les secrets enregistrés ; seul un secret fourni non vide dans la requête est gardé.
      for (const c of def.acces.filter((c) => c.secret)) {
        if (courant[c.id] && !fournis[c.id]) throw erreur(400, 'Saisissez de nouveau les secrets lorsque l’origine change.');
        if (!fournis[c.id]) delete fusion[c.id];
      }
    }
    if (JSON.stringify(fusion).length > 2048) throw erreur(400, 'Accès trop volumineux.');
    return fusion;
  }
  const presenter = ({ valeurs, demo, liste }) => ({ demo, etat: 'ok', valeurs: valeurs.map(([libelle, valeur, unite]) =>
    ({ libelle, valeur, ...(unite ? { unite } : {}) })), ...(liste ? { liste } : {}) });
  async function lire(id, { legacy = false } = {}) {
    if (SERVICES_RETIRES.has(id)) {
      if (legacy) throw erreur(404, 'Service introuvable.');
      return { demo: false, etat: 'retire', valeurs: [{ libelle: 'État', valeur: 'Service retiré du catalogue' }] };
    }
    const def = await catalogue.lire(id);
    const cfg = configEnregistree(id);
    if (!def) {
      if (SERVICES_PRIVES.includes(id)) return privees.lire('service', id);
      throw erreur(404, 'Service introuvable.');
    }
    if (!cfg.url) {
      if (legacy) return null;
      if (SERVICES_PRIVES.includes(id)) return privees.lire('service', id);
      return presenter({ valeurs: exemples(def.champs.slice(0, 4), def.exemple), liste: exempleListe(def), demo: true });
    }
    const version = coffre.version();
    let e = cache.get(id);
    if (e?.version !== version) {
      e = { version, lire: cacheSource(() => moteur.lire(id, { adresse: cfg.url, acces: cfg }).then(presenter),
        null, { duree: cadenceService(id),
          erreurPublique: (erreur) => erreur }) };
      cache.set(id, e);
    }
    try { return await e.lire(); }
    catch (panne) {
      if (SERVICES_PRIVES.includes(id)) {
        const secours = await privees.lire('service', id).catch(() => null);
        if (secours?.demo === false) return secours;
      }
      throw panne;
    }
  }
  // Cache de la source configurée dans la Boutique, pour le diagnostic : attendre un renouvellement
  // déjà lancé et signaler un échec, sans nouvelle requête.
  function etatCache(id) { return cache.get(id)?.lire; }
  async function fiche(id) {
    const entree = WIDGETS.find(([type]) => type === id);
    if (id === 'prive-machines' && entree) return { ...widget(entree), acces: [] };
    if (SERVICES_RETIRES.has(id)) throw erreur(404, 'Service introuvable.');
    const def = await catalogue.lire(id);
    if (!def && !FIXES.has(id)) throw erreur(404, 'Service introuvable.');
    if (!def) {
      const champs = (acces.etat()[id] ?? []).map((c) => ({ ...c, renseigne: c.etat !== 'absent',
        ...(c.id === 'url' && !validerAdresse(c.valeur ?? '') ? { valeur: '' } : {}) }));
      return { ...ancien(id), passerelle: false, acces: champs,
        ...(id === 'xbox' ? { configure: acces.xboxConfigure() } : {}) };
    }
    const cfg = configEnregistree(id);
    return { ...sommaire(def), passerelle: false, acces: accesDef(def).map((c) => ({ ...c, renseigne: Boolean(cfg[c.id]),
      ...(c.secret ? {} : { valeur: cfg[c.id] ?? '' }) })) };
  }
  async function modifierAcces(id, champs) {
    if (SERVICES_RETIRES.has(id)) throw erreur(404, 'Service introuvable.');
    const def = await catalogue.lire(id);
    if (!def) {
      if (champs?.url && !validerAdresse(champs.url)) throw erreur(400, 'Adresse de service HTTP(S) invalide.');
      return acces.ecrire(id, champs);
    }
    coffre.ecrire(cleCoffreBoutique(id), JSON.stringify(preparer(def, champs)));
    cache.delete(id);
  }
  return { lister, fiche, lire, modifierAcces, etatCache,
    lireServiceRiche: (id, format) => privees.lireServiceRiche(id, { format, config: configRiche(id) }),
    async tester(id, champs) {
      if (SERVICES_RETIRES.has(id)) throw erreur(404, 'Service introuvable.');
      const def = await catalogue.lire(id);
      if (!def) throw erreur(404, 'Définition introuvable.');
      const cfg = preparer(def, champs);
      const r = await moteur.lire(id, { adresse: cfg.url, acces: cfg });
      return { nombre: r.valeurs.length };
    },
  };
}
