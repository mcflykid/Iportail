// Centre de contrôle façon iPadOS : une grille de tuiles de verre de plusieurs tailles, ouverte depuis la barre d'état
// (bouton) ou par un glissement vers le bas depuis le coin supérieur droit. Plein écran sur iPad, panneau sur bureau
// (maquette validée par le propriétaire le 1er décembre 2026, docs/conception/2026-12-01-centre-controle-design.md).
// Réservé à la session administrateur : tout passe par /admin/api/ (jamais par l'écoute publique) et les données ne quittent pas ce panneau.
// Seules des routes déjà existantes sont utilisées ; aucune adresse IP n'est rendue.
import { el, svg } from './dom.js';
import { api } from './connexion.js';
import { lireSource } from './rafraichissement.js';
import { formaterHeure } from './region.js';
import { grouperLumieresParPiece, planScene, reglerCurseur } from './maison-modele.js';
import { envoyerCommandeLampe } from './maison-commandes.js';
import { zoneBordHaut } from './gestes-centres.js';
import { ouvrirTelecommande } from './telecommande.js';
import { appliquerDispositionCentre, chargerDispositionCentre, enregistrerDispositionCentre } from './centre-controle-disposition.js';
import { installerEdition } from './centre-controle-edition.js';
import { lignesEmpilees } from './grille-accueil.js';

const INTERVALLE = 10_000;      // actualisation tant que le panneau est ouvert
const DELAI_RELECTURE_MAISON = 2 * INTERVALLE; // laisse au cycle périodique une chance de répondre
const APPUI_LONG = 500;         // toucher prolongé (ms) : ouvre l'app du module, comme le geste « options » d'iPadOS
const SEUIL_GLISSE = 60;        // distance (px) du glissement vers le bas depuis le coin

const DESSINS = {
  reglage: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 4v6', 'M9 14v6'],
  vpn: ['M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z', 'M9 14h6a1.5 1.5 0 0 0 0-3 2.5 2.5 0 0 0-4.9-.5A1.8 1.8 0 1 0 9 14z'],
  box: ['M3 9h18v9H3z', 'M7 13.5h.01', 'M11 13.5h6', 'M8 9 6.5 5', 'M16 9l1.5-4'],
  wifi: ['M2.5 9a14 14 0 0 1 19 0', 'M5.5 12.5a9.5 9.5 0 0 1 13 0', 'M8.7 15.8a4.8 4.8 0 0 1 6.6 0', 'M12 19.3h.01'],
  internet: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z'],
  theme: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 3v18'],
  cadenas: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  telecommande: ['M9 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M10 8h4M10 13h4M11 17h2'],
  lune: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  maison: ['M3 11l9-7 9 7', 'M5.5 9.5V20h13V9.5', 'M10 20v-5h4v5'],
  ampoule: ['M9.5 18h5', 'M10.5 21h3', 'M12 3a6 6 0 0 0-4 10.5c.8.8 1.2 1.7 1.2 2.5h5.6c0-.8.4-1.7 1.2-2.5A6 6 0 0 0 12 3z'],
  scene: ['M11 3l1.7 4.3L17 9l-4.3 1.7L11 15l-1.7-4.3L5 9l4.3-1.7z', 'M18 14.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z'],
  eteindre: ['M12 3v8', 'M6.3 6.6a8 8 0 1 0 11.4 0'],
  lecture: ['M4 5h16v11H4z', 'M9 20h6', 'M12 16v4', 'M10.5 8.5v4l3.5-2z'],
  imprimante: ['M4 4h16v4H4z', 'M10 8v4l2 2 2-2V8', 'M5 20h14', 'M7 20v-3h10v3'],
};
// Pictogramme de chaque tuile dans la feuille d'ajout.
const PICTOS = { reseau: 'wifi', lecture: 'lecture', telecommande: 'telecommande', maison: 'maison', soiree: 'scene', eteindre: 'eteindre',
  theme: 'theme', verrou: 'cadenas', silence: 'lune', reglages: 'reglage', imprimante: 'imprimante' };
// Moitié pleine du pictogramme Thème : l'état se lit aussi sans couleur.
const PLEINS = { theme: 'M12 3a9 9 0 0 0 0 18z' };
const icone = (cle) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'cc-icone' },
  [...DESSINS[cle].map((d) => svg('path', { d })), ...(PLEINS[cle] ? [svg('path', { d: PLEINS[cle], class: 'cc-plein' })] : [])]);

// ---------- Mise en forme des données (fonctions pures, testées) ----------
// « Ne pas déranger » = le silence programmé des notifications (réglage alertesPortail.silence, le même que Réglages > Notifications).
function etatSilence(disposition) {
  const s = disposition?.reglages?.alertesPortail?.silence;
  if (!s || typeof s !== 'object') return null;
  const debut = s.debut ?? '22:00', fin = s.fin ?? '07:00';
  const maintenant = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(new Date());
  const dans = debut < fin ? maintenant >= debut && maintenant < fin : maintenant >= debut || maintenant < fin;
  return { actif: s.actif === true, debut, fin, enCours: s.actif === true && dans };
}
const nombre = (v) => (Number.isFinite(v) ? v : null);

export function debitOctets(o) {
  if (!Number.isFinite(o) || o < 0) return '—';
  const f = (v, u) => v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 }) + ' ' + u;
  return o >= 1e6 ? f(o / 1e6, 'Mo/s') : o >= 1e3 ? f(o / 1e3, 'Ko/s') : f(o, 'o/s');
}

// VPN Gluetun : on n'affiche JAMAIS l'adresse IP, seulement l'état et le pays.
export function resumeVpn(service) {
  if (!service || !Array.isArray(service.valeurs)) return { etat: 'inconnu', lieu: '' };
  const valeur = (nom) => service.valeurs.find((v) => v.libelle === nom)?.valeur;
  const connecte = valeur('IP publique') && valeur('IP publique') !== '—';
  const pays = valeur('Pays');
  return { etat: connecte ? 'securise' : 'coupe', lieu: connecte && typeof pays === 'string' && pays !== '—' ? pays : '' };
}

// Carte « serveur/freebox » : état de la connexion, appareils associés au Wi-Fi (toutes bornes) et débit descendant (o/s).
const ETATS_FREEBOX = { 'En ligne': 'en-ligne', 'Hors ligne': 'hors-ligne', Connexion: 'connexion', 'Déconnexion': 'hors-ligne' };
export function resumeFreebox(carte) {
  const libelle = typeof carte?.etatConnexion === 'string' && Object.hasOwn(ETATS_FREEBOX, carte.etatConnexion) ? carte.etatConnexion : '';
  const bornes = Array.isArray(carte?.complements?.bornes) ? carte.complements.bornes : [];
  const totaux = bornes.map((b) => b?.total).filter((t) => Number.isSafeInteger(t) && t >= 0);
  const debit = nombre((Array.isArray(carte?.mesures) ? carte.mesures : []).find((m) => m?.libelle === 'Débit ↓')?.valeur);
  return { etat: libelle ? ETATS_FREEBOX[libelle] : 'inconnu', libelle, appareilsWifi: totaux.length ? totaux.reduce((a, b) => a + b, 0) : null,
    debit: debit !== null && debit >= 0 ? debit : null };
}

// Ordre par défaut de la grille (maquette validée), que l'utilisateur peut personnaliser sur chaque appareil
// (centre-controle-edition.js). Une tuile dont le module est désactivé disparaît ; les autres se resserrent.
// Pas de tuile Notifications (elle n'existe pas sur iPadOS) : le Centre de notifications s'ouvre par son geste, la touche N
// et le bouton date et heure de la barre d'état (gestes-centres.js).
export function tuilesActives(moduleDisponible, { lecture = true } = {}) {
  const ronds = [moduleDisponible('airvpn') && 'vpn', ...(moduleDisponible('freebox') ? ['freebox', 'wifi', 'internet'] : [])].filter(Boolean);
  const maison = moduleDisponible('maison');
  return [
    ronds.length ? { cle: 'reseau', taille: '2x2', ronds } : null,
    // Lecture en cours : Plex n'est pas un module (source du serveur), la tuile reste et dit « Rien en lecture ».
    // Rien en lecture : une bande 2×1 au lieu d'un carré presque vide (revue du 8 décembre 2026).
    { cle: 'lecture', taille: lecture ? '2x2' : '2x1' },
    // Plus de curseur d'intensité à part : il répétait une pièce déjà présente dans Maison (« Autres » deux fois) ;
    // le réglage fin reste dans l'app Maison.
    maison ? { cle: 'maison', taille: '2x2' } : null,
    // Verrouiller (étape 3a) : écran de confidentialité, à côté de Thème comme dans la maquette validée.
    { cle: 'theme', taille: '1x1' }, { cle: 'verrou', taille: '1x1' }, { cle: 'silence', taille: '2x1' }, { cle: 'reglages', taille: '1x1' },
    moduleDisponible('appletv') ? { cle: 'telecommande', taille: '1x1' } : null,
    moduleDisponible('atelier3d') ? { cle: 'imprimante', taille: '2x1' } : null,
    // Scènes : deux tuiles 1×1 de même gabarit que Thème ou Réglages, sans boutons imbriqués dans une carte.
    ...(maison ? [{ cle: 'soiree', taille: '1x1' }, { cle: 'eteindre', taille: '1x1' }] : []),
  ].filter(Boolean);
}

// Grille sans trou : tant que la dernière rangée n'est pas pleine, une tuile courte s'élargit (1×1 en 2×1, puis 2×1
// en 4×1), en commençant par la fin. Les tuiles qui gardent leur forme (pièces, scènes, ronds) ne bougent pas.
const ELARGIES = { '1x1': '2x1', '2x1': '4x1' };
const ELARGISSABLES = new Set(['theme', 'verrou', 'reglages', 'silence', 'telecommande', 'imprimante', 'soiree', 'eteindre']);
function equilibrerTuiles(tuiles, colonnes = 4) {
  const resultat = tuiles.map((t) => ({ ...t }));
  const cases = (t) => Number(t.taille[0]) * Number(t.taille[2]);
  for (const ordre of ['1x1', '2x1']) {
    for (const t of resultat.toReversed()) {
      const reste = (colonnes - resultat.reduce((n, u) => n + cases(u), 0) % colonnes) % colonnes;
      if (!reste) return resultat;
      if (t.taille === ordre && ELARGISSABLES.has(t.cle) && cases(t) <= reste && Number(ELARGIES[ordre][0]) <= colonnes) t.taille = ELARGIES[ordre];
    }
  }
  return resultat;
}
// iPad en paysage : huit colonnes seulement si elles se remplissent sans trou ; sinon quatre, toujours pleines.
// Une disposition personnalisée garde les tailles choisies (equilibrer: false) : seul le nombre de colonnes s'adapte.
const pleine = (liste, colonnes) => {
  const placees = liste.map((t, i) => ({ col: i, lig: 0, w: Number(t.taille[0]), h: Number(t.taille[2]) }));
  return lignesEmpilees(placees, colonnes) * colonnes === placees.reduce((n, t) => n + t.w * t.h, 0);
};
export function grilleCentre(tuiles, large, { equilibrer = true } = {}) {
  const ajuster = (colonnes) => (equilibrer ? equilibrerTuiles(tuiles, colonnes) : tuiles);
  const huit = large ? ajuster(8) : null;
  return huit && pleine(huit, 8) ? { colonnes: 8, tuiles: huit } : { colonnes: 4, tuiles: ajuster(4) };
}

// Maison : une entrée par pièce, groupes exclus. La tuile en affiche au plus quatre (les pièces allumées d'abord quand il
// faut choisir).
// Une lampe de groupe ou sans commande n'est jamais pilotée ici : l'app Maison garde ces cas.
const MAX_PIECES = 4;
export function piecesMaison(lampes, { limite = MAX_PIECES } = {}) {
  const utiles = (Array.isArray(lampes) ? lampes : []).filter((l) => l && typeof l === 'object' && !l.groupe && !l.sansCommande);
  const toutes = grouperLumieresParPiece(utiles).map(({ nom, lampes: liste }, rang) => {
    const dispo = liste.filter((l) => l.etat !== 'indisponible');
    const allumees = dispo.filter((l) => l.etat === 'on');
    const niveaux = allumees.map((l) => l.luminosite).filter(Number.isFinite);
    const moyenne = niveaux.length ? reglerCurseur(niveaux.reduce((a, b) => a + b, 0) / niveaux.length, 1, 100) : null;
    const etat = !dispo.length ? 'indisponible' : allumees.length ? 'on' : 'off';
    const texte = etat === 'indisponible' ? 'Indisponible' : etat === 'off' ? 'Éteinte'
      : (dispo.length > 1 ? `${allumees.length} sur ${dispo.length}` : 'Allumée') + (moyenne === null ? '' : ` · ${moyenne} %`);
    return { nom, rang, etat, texte, lampes: liste, luminosite: moyenne };
  });
  if (toutes.length <= limite) return toutes;
  const choisies = [...toutes.filter((p) => p.etat === 'on'), ...toutes.filter((p) => p.etat !== 'on')].slice(0, limite);
  return choisies.sort((a, b) => a.rang - b.rang);
}
// Toucher une pièce : si une lampe est allumée, on éteint ce qui l'est ; sinon on allume tout ce qui est disponible.
export function planPiece(piece) {
  const dispo = (piece?.lampes ?? []).filter((l) => l.etat !== 'indisponible');
  const allumees = dispo.filter((l) => l.etat === 'on');
  return allumees.length ? allumees.map((lampe) => ({ lampe, action: 'eteindre' })) : dispo.map((lampe) => ({ lampe, action: 'allumer' }));
}
// Lecture en cours, AFFICHAGE SEUL (décision du propriétaire, 1er décembre 2026) : aucune commande vers l'Apple TV.
// Plex d'abord (une lecture active plutôt qu'en pause), puis l'Apple TV si elle annonce un titre ; la démonstration est ignorée.
const AFFICHE = /^[A-Za-z0-9_-]{1,128}$/;
const texteLu = (v) => (typeof v === 'string' && v.trim() && v.trim() !== '—' ? v.trim().slice(0, 160) : '');
export function resumeLecture(plex, appletv) {
  const lectures = plex && !plex.demo && Array.isArray(plex.lectures) ? plex.lectures.filter((l) => l && texteLu(l.titre)) : [];
  const l = lectures.find((x) => x.etat === 'lecture') ?? lectures[0];
  if (l) {
    return { etat: l.etat === 'pause' ? 'pause' : 'lecture', source: 'Plex', titre: texteLu(l.titre), sousTitre: texteLu(l.sousTitre),
      progression: Number.isFinite(l.progression) ? Math.max(0, Math.min(100, Math.round(l.progression))) : null,
      imageId: typeof l.imageId === 'string' && AFFICHE.test(l.imageId) ? l.imageId : null };
  }
  const valeur = (nom) => (Array.isArray(appletv?.valeurs) ? appletv.valeurs.find((v) => v?.libelle === nom)?.valeur : undefined);
  const titre = texteLu(valeur('Titre'));
  if (titre && valeur('État') !== 'Veille') return { etat: 'lecture', source: 'Apple TV', titre, sousTitre: texteLu(valeur('App')), progression: null, imageId: null };
  return { etat: 'aucune', source: '', titre: '', sousTitre: '', progression: null, imageId: null };
}

// Imprimante 3D, LECTURE SEULE : statut, progression et temps restant de l'Atelier 3D ; aucun ordre n'est envoyé d'ici.
const STATUTS = {
  au_repos: 'Au repos', en_cours: 'Impression en cours', en_pause: 'En pause', hors_ligne: 'Hors ligne', erreur: 'Erreur signalée',
  telechargement: 'Téléchargement', verification: 'Vérification', preparation: 'En préparation', prechauffage: 'Préchauffage',
  nivellement: 'Nivellement', tranchage: 'Tranchage', pause_en_cours: 'Mise en pause', reprise_en_cours: 'Reprise en cours',
  arret_en_cours: 'Arrêt en cours', arretee: 'Impression arrêtée', terminee: 'Impression terminée',
};
const EN_COURS = new Set(['en_cours', 'en_pause', 'pause_en_cours', 'reprise_en_cours', 'telechargement', 'verification', 'preparation', 'prechauffage', 'nivellement', 'tranchage']);
const duree = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ' ' + String(min % 60).padStart(2, '0') : ''}` : `${min} min`);
export function resumeImpression(etat) {
  const machine = etat?.etat === 'disponible' || etat?.etat === 'detail_indisponible' ? etat.machine : null;
  if (!machine || typeof machine !== 'object') return { nom: 'Imprimante 3D', statut: 'Indisponible', enCours: false, progression: null, restant: '' };
  const code = machine.statut?.valeur;
  const nom = texteLu((Array.isArray(etat.imprimantes) ? etat.imprimantes : []).find((i) => i?.id === etat.imprimante)?.nom) || 'Imprimante 3D';
  const enCours = EN_COURS.has(code);
  const p = machine.progression_pct?.valeur, r = machine.temps_restant_min?.valeur;
  return { nom, statut: typeof code === 'string' && Object.hasOwn(STATUTS, code) ? STATUTS[code] : 'État inconnu', enCours,
    progression: enCours && Number.isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : null,
    restant: enCours && Number.isSafeInteger(r) && r >= 0 ? duree(r) : '' };
}

// Thème : bascule entre clair et sombre. « Automatique » passe à l'inverse de ce qui est affiché maintenant.
export function basculeTheme(apparence, sombreAffiche) {
  if (apparence === 'clair') return 'sombre';
  if (apparence === 'sombre') return 'clair';
  return sombreAffiche ? 'clair' : 'sombre';
}

// ---------- Panneau ----------
export function installerCentreControle({ lireDisposition, surDisposition, ouvrirReglages, autorise, moduleDisponible = () => true, verrouiller = null,
  sombreAffiche = () => document.body.classList.contains('sombre') }) {
  let dialogue = null, minuterie = null, session = false;
  const bouton = el('button', { id: 'bouton-centre-controle', type: 'button', hidden: true, 'aria-label': 'Centre de contrôle',
    'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, DESSINS.reglage.map((d) => svg('path', { d }))));
  document.getElementById('ecran').append(bouton);

  const fermer = () => { if (dialogue?.open) dialogue.close(); };
  const arreter = () => { clearInterval(minuterie); minuterie = null; };

  function ouvrir() {
    if (dialogue || !session || !autorise()) return false;
    const etat = { vpn: undefined, freebox: undefined, lumieres: undefined, plex: undefined, appletv: undefined, atelier: undefined, maj: null };
    const versionsRecues = new Map();
    let versionChargement = 0;
    let occupe = 0;   // commandes Maison ou curseur en cours : on ne redessine pas sous le doigt
    let pieceEnCours = null;
    let confirmerMaison = null;
    const libre = () => !occupe && !edition?.active() && !zone.querySelector('.cc-bascule:disabled');
    const zone = el('div', { classe: 'cc-grille' });
    const panneau = el('div', { classe: 'cc-panneau', tabindex: '-1', autofocus: true },
      zone, el('p', { classe: 'cc-maj', role: 'status' }), el('p', { classe: 'cc-message', role: 'status' }));
    let edition = null;
    dialogue = el('dialog', { id: 'centre-controle', 'aria-label': 'Centre de contrôle', closedby: 'any' }, panneau);
    const instance = dialogue;
    instance.addEventListener('close', () => {
      confirmerMaison?.(false);
      arreter(); bouton.setAttribute('aria-expanded', 'false');
      if (dialogue === instance) dialogue = null;
      instance.remove();
      bouton.focus({ preventScroll: true });
    }, { once: true });
    // En plein écran, la marge autour du panneau est dans le dialogue. Ce repli couvre aussi Safari sans closedby.
    const horsPanneau = ({ clientX, clientY }) => {
      const { left, right, top, bottom } = panneau.getBoundingClientRect();
      return clientX < left || clientX > right || clientY < top || clientY > bottom;
    };
    let appuiExterieur = null;
    // La feuille d'ajout est un dialogue dans le Centre : un appui dedans (ou sur son voile) ne ferme qu'elle.
    instance.addEventListener('pointerdown', (e) => {
      appuiExterieur = e.isPrimary && e.button === 0 && horsPanneau(e) && !e.target.closest?.('.cc-feuille') ? e.pointerId : null;
    });
    instance.addEventListener('pointercancel', () => { appuiExterieur = null; });
    instance.addEventListener('pointerup', (e) => {
      const fermerPanneau = e.pointerId === appuiExterieur && horsPanneau(e);
      appuiExterieur = null;
      if (fermerPanneau) fermer();
    });

    const message = (texte) => { instance.querySelector('.cc-message').textContent = texte; };
    const textes = (titre, sousTitre) => el('span', { classe: 'cc-textes' }, el('strong', { texte: titre }), el('small', { texte: sousTitre }));
    // Tuiles à bascule : même gabarit, état dans aria-pressed et écrit en toutes lettres.
    const tuileBascule = ({ cle, taille, titre, sousTitre, dessin, actif, action, etiquette }) => {
      const b = el('button', { type: 'button', classe: `cc-tuile cc-${taille} cc-bascule`, 'data-tuile': cle, 'aria-pressed': String(actif),
        'aria-label': etiquette ?? `${titre}, ${sousTitre.toLowerCase()}`,
        onclick: async () => {
          if (b.disabled) return;
          b.disabled = true; b.querySelector('small').textContent = 'Envoi…'; message('');
          try { await action(); } catch { message('Action impossible pour le moment. Réessayez.'); }
          b.disabled = false;
          dessiner();
        } },
      el('span', { classe: 'cc-pastille' }, icone(dessin)), textes(titre, sousTitre));
      return b;
    };
    const tuileLien = ({ cle, taille, titre, sousTitre, dessin, etiquette, action }) => el('button', { type: 'button',
      classe: `cc-tuile cc-${taille}`, 'data-tuile': cle, 'aria-label': etiquette ?? titre, onclick: () => { fermer(); action(); } },
    el('span', { classe: 'cc-pastille' }, icone(dessin)), textes(titre, sousTitre));

    const ouvrirApp = (id) => () => dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id } }));
    function rond({ cle, app, nom, texte, ton, dessin }) {
      return el('button', { type: 'button', classe: 'cc-rond-cellule', 'data-rond': cle, 'data-ton': ton,
        'aria-label': `${nom}, ${texte.toLowerCase()}. Ouvrir ${app === 'airvpn' ? 'AirVPN' : 'Freebox'}`, onclick: () => { fermer(); ouvrirApp(app)(); } },
      el('span', { classe: 'cc-rond' }, icone(dessin)), el('strong', { texte: nom }), el('small', { texte }));
    }
    function tuileReseau(ronds) {
      const attente = (v) => (v === undefined ? 'Chargement…' : v === null ? 'Injoignable' : null);
      const v = resumeVpn(etat.vpn), f = resumeFreebox(etat.freebox);
      const cellules = {
        vpn: () => rond({ cle: 'vpn', app: 'airvpn', nom: 'AirVPN', dessin: 'vpn',
          texte: attente(etat.vpn) ?? (v.etat === 'securise' ? 'Sécurisé' : 'Coupé'),
          ton: etat.vpn ? (v.etat === 'securise' ? 'ok' : 'alerte') : 'neutre' }),
        freebox: () => rond({ cle: 'freebox', app: 'freebox', nom: 'Freebox', dessin: 'box',
          texte: attente(etat.freebox) ?? (f.libelle || 'État inconnu'),
          ton: etat.freebox ? ({ 'en-ligne': 'ok', 'hors-ligne': 'alerte' }[f.etat] ?? 'neutre') : 'neutre' }),
        wifi: () => rond({ cle: 'wifi', app: 'freebox', nom: 'Wi-Fi', dessin: 'wifi',
          texte: attente(etat.freebox) ?? (f.appareilsWifi === null ? '—' : f.appareilsWifi + ' appareil' + (f.appareilsWifi > 1 ? 's' : '')),
          ton: etat.freebox && f.appareilsWifi !== null ? 'ok' : 'neutre' }),
        internet: () => rond({ cle: 'internet', app: 'freebox', nom: 'Internet', dessin: 'internet',
          texte: attente(etat.freebox) ?? debitOctets(f.debit), ton: 'neutre' }),
      };
      return el('section', { classe: 'cc-tuile cc-2x2 cc-reseau', 'data-tuile': 'reseau', 'aria-label': 'Réseau' },
        ...ronds.map((cle) => cellules[cle]()));
    }

    // Toucher prolongé (ou clic droit) : ouvre l'app du module, là où vivent les réglages détaillés.
    function appuiLong(element, action) {
      let minuteur = null, depart = null;
      const annuler = () => { clearTimeout(minuteur); minuteur = null; };
      element.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') return;
        depart = { x: e.clientX, y: e.clientY };
        minuteur = setTimeout(() => { minuteur = null; element.dataset.appuiLong = '1'; action(); }, APPUI_LONG);
      });
      element.addEventListener('pointermove', (e) => { if (depart && Math.hypot(e.clientX - depart.x, e.clientY - depart.y) > 10) annuler(); });
      for (const nom of ['pointerup', 'pointercancel', 'pointerleave']) element.addEventListener(nom, annuler);
      element.addEventListener('contextmenu', (e) => { e.preventDefault(); annuler(); action(); });
      // Le clic qui suit un appui long ne doit pas basculer une pièce.
      element.addEventListener('click', (e) => { if (element.dataset.appuiLong) { e.stopPropagation(); e.preventDefault(); delete element.dataset.appuiLong; } }, true);
    }
    const ouvrirMaison = () => { fermer(); ouvrirApp('maison')(); };

    // Envoie un plan de commandes Maison par la file commune aux widgets et à l'app (une requête à la fois par lampe).
    // Tant qu'une commande Maison est en cours (ou un réglage du curseur en attente), les pièces et les scènes sont
    // désactivées : leur plan serait calculé sur un état périmé. Le redessin qui suit la relecture les réactive.
    function occuper() {
      occupe++;
      for (const b of zone.querySelectorAll('.cc-piece, .cc-scene')) b.disabled = true;
    }
    async function commanderLampes(plan, quoi, depuisPiece = false) {
      if (!plan.length) { message(`${quoi} : rien à changer.`); return; }
      pieceEnCours = depuisPiece ? quoi : null;
      occuper(); message('');
      try {
        const resultats = await Promise.all(plan.map(({ lampe, action, valeur }) => envoyerCommandeLampe(lampe.id, action, valeur).catch(() => false)));
        const echecs = resultats.filter((r) => !r).length;
        if (echecs) message(`${quoi} : ${echecs} lumière${echecs > 1 ? 's' : ''} n’a pas répondu. Réessayez.`);
        if (instance.open) {
          // Une lecture lancée avant la fin des commandes ne peut pas confirmer leur nouvel état.
          versionsRecues.set('lumieres', versionChargement + 1);
          let minuteur;
          try {
            const relue = await new Promise((confirmer) => {
              confirmerMaison = confirmer;
              minuteur = setTimeout(() => confirmer(false), DELAI_RELECTURE_MAISON);
              charger();
            });
            if (!relue) etat.lumieres = null;
          } finally {
            clearTimeout(minuteur);
            confirmerMaison = null;
          }
        }
      } finally { occupe--; pieceEnCours = null; }
      if (instance.open && libre()) dessiner();
    }
    const lampesMaison = (lumieres = etat.lumieres) => (!lumieres?.demo && Array.isArray(lumieres?.elements) ? lumieres.elements : null);
    const etatMaison = () => (etat.lumieres === undefined ? 'Chargement…' : etat.lumieres === null ? 'Injoignable'
      : etat.lumieres.demo ? 'Aucune lumière reliée' : null);

    function tuileMaison() {
      const lampes = lampesMaison(), pieces = piecesMaison(lampes);
      const allumees = pieces.filter((p) => p.etat === 'on').length;
      // Visible : court (« 2 allumées ») pour tenir dans l'en-tête ; lu par VoiceOver : la phrase complète.
      const resume = etatMaison() ?? (pieces.length ? (allumees ? `${allumees} allumée${allumees > 1 ? 's' : ''}` : 'Tout est éteint') : 'Aucune lumière');
      const resumeLu = allumees && !etatMaison() ? `${allumees} pièce${allumees > 1 ? 's' : ''} allumée${allumees > 1 ? 's' : ''}` : resume;
      const section = el('section', { classe: 'cc-tuile cc-2x2 cc-maison', 'data-tuile': 'maison', 'aria-label': 'Maison, lumières par pièce' },
        el('button', { type: 'button', classe: 'cc-maison-tete', 'data-tete': 'maison', 'aria-label': `Ouvrir Maison, ${resumeLu.toLowerCase()}`, onclick: ouvrirMaison },
          el('strong', {}, icone('maison'), 'Maison'), el('small', { texte: resume })),
        el('div', { classe: 'cc-pieces' }, ...pieces.map((piece) => {
          const plan = planPiece(piece);
          const b = el('button', { type: 'button', classe: 'cc-piece' + (piece.nom.length > 10 ? ' cc-piece-longue' : ''), 'data-piece': piece.nom, 'data-etat': piece.etat, 'aria-pressed': String(piece.etat === 'on'),
            disabled: occupe > 0 || !plan.length, 'aria-label': `${piece.nom}, ${piece.texte.toLowerCase()}`,
            onclick: async () => {
              if (b.disabled || occupe) return;
              b.querySelector('small').textContent = 'Envoi…';
              await commanderLampes(planPiece(piece), piece.nom, true);
            } },
          // Nom long : deux lignes, puis le nom complet en infobulle (le lecteur d'écran lit l'étiquette entière).
          el('span', { classe: 'cc-piece-icone' }, icone('ampoule')), el('strong', { texte: piece.nom, title: piece.nom }),
          el('small', { texte: piece.nom === pieceEnCours ? 'Envoi…' : piece.texte }));
          return b;
        })));
      appuiLong(section, ouvrirMaison);
      return section;
    }

    // Scènes favorites de l'app Maison (aucune nouvelle capacité côté serveur) : une tuile par scène.
    function tuileScene(id, nom, dessin, taille) {
      const lampes = lampesMaison();
      return el('button', { type: 'button', classe: `cc-tuile cc-${taille} cc-scene`, 'data-tuile': id, disabled: occupe > 0 || !lampes,
        'aria-label': lampes ? `Scène ${nom}` : `Scène ${nom}, indisponible`,
        onclick: () => !occupe && commanderLampes(planScene(id, lampes.filter((l) => !l.groupe && !l.sansCommande)).map(({ lampe, action, valeur }) =>
          ({ lampe, action: action === 'basculer' ? (lampe.etat === 'on' ? 'eteindre' : 'allumer') : action, valeur })), nom) },
      el('span', { classe: 'cc-pastille' }, icone(dessin)), textes(nom, 'Scène'));
    }

    // Sélecteur stable d'une commande du panneau : sa tuile, puis la pièce, la scène ou le rond qu'elle porte.
    function cleFocus(element) {
      const tuile = element.closest('[data-tuile]')?.dataset.tuile;
      if (!tuile || !/^[a-z]+$/.test(tuile)) return null;
      const interne = [['piece', element.dataset.piece], ['rond', element.dataset.rond], ['tete', element.dataset.tete]].find(([, v]) => v);
      return `[data-tuile="${tuile}"]` + (interne ? ` [data-${interne[0]}="${CSS.escape(interne[1])}"]` : '');
    }

    // Lecture en cours : affichage seul, sans bouton (décision du propriétaire).
    function tuileLecture(taille) {
      const indispo = etat.plex === null && (etat.appletv === null || !moduleDisponible('appletv'));
      const l = resumeLecture(etat.plex, etat.appletv);
      const charge = etat.plex === undefined || (l.etat === 'aucune' && etat.appletv === undefined && moduleDisponible('appletv'));
      const attente = charge ? 'Chargement…' : indispo && l.etat === 'aucune' ? 'Indisponible' : null;
      const libelle = attente ?? (l.etat === 'aucune' ? 'Rien en lecture' : l.etat === 'pause' ? 'En pause' : 'Lecture');
      const section = el('section', { classe: `cc-tuile cc-${taille} cc-lecture`, 'data-tuile': 'lecture', 'data-etat': attente ? 'attente' : l.etat,
        'aria-label': l.etat === 'aucune' || attente ? `Lecture en cours : ${libelle.toLowerCase()}`
          : `Lecture en cours : ${l.titre}${l.sousTitre ? ', ' + l.sousTitre : ''}, sur ${l.source}, ${libelle.toLowerCase()}${l.progression === null ? '' : ', ' + l.progression + ' %'}` });
      if (l.etat === 'aucune' || attente) {
        section.append(el('span', { classe: 'cc-pastille' }, icone('lecture')), textes('Lecture en cours', libelle));
        return section;
      }
      const image = l.imageId ? el('img', { classe: 'cc-affiche', src: '/admin/api/prive/widget-image/' + l.imageId, alt: '', loading: 'lazy', decoding: 'async' })
        : el('span', { classe: 'cc-affiche cc-affiche-vide' }, icone('lecture'));
      image.addEventListener?.('error', () => image.replaceWith(el('span', { classe: 'cc-affiche cc-affiche-vide' }, icone('lecture'))), { once: true });
      section.append(
        el('div', { classe: 'cc-lecture-haut' }, image, el('div', { classe: 'cc-textes' }, el('strong', { texte: l.titre }),
          el('small', { texte: [l.source, l.sousTitre].filter(Boolean).join(' · ') }))),
        l.progression === null ? null : el('progress', { classe: 'cc-progression', max: '100', value: String(l.progression), 'aria-hidden': 'true' }),
        el('small', { classe: 'cc-lecture-etat', texte: libelle + (l.progression === null ? '' : ' · ' + l.progression + ' %') }));
      return section;
    }

    // Imprimante 3D : lecture seule ; le toucher ouvre l'Atelier 3D (aucun ordre n'est envoyé d'ici).
    function tuileImprimante(taille) {
      const i = etat.atelier === undefined ? { nom: 'Imprimante 3D', statut: 'Chargement…', enCours: false, progression: null, restant: '' } : resumeImpression(etat.atelier);
      const detail = i.enCours && i.progression !== null ? `${i.progression} %${i.restant ? ' · reste ' + i.restant : ''}` : i.statut;
      return el('button', { type: 'button', classe: `cc-tuile cc-${taille} cc-imprimante`, 'data-tuile': 'imprimante', 'data-etat': i.enCours ? 'en-cours' : 'repos',
        'aria-label': `${i.nom}, ${i.statut.toLowerCase()}${i.enCours && i.progression !== null ? `, ${i.progression} %` : ''}${i.restant ? ', reste ' + i.restant : ''}. Ouvrir l’Atelier 3D`,
        onclick: () => { fermer(); ouvrirApp('atelier3d')(); } },
      el('span', { classe: 'cc-pastille' }, icone('imprimante')),
      el('span', { classe: 'cc-textes' }, el('strong', { texte: i.nom }), el('small', { texte: detail }),
        i.progression === null ? null : el('progress', { classe: 'cc-progression', max: '100', value: String(i.progression), 'aria-hidden': 'true' })));
    }

    // Tuiles réellement présentes (Verrouiller et Ne pas déranger peuvent manquer).
    const presentes = () => {
      const lecture = resumeLecture(etat.plex, etat.appletv).etat !== 'aucune';
      return tuilesActives(moduleDisponible, { lecture }).filter(({ cle }) => (cle !== 'verrou' || verrouiller) && (cle !== 'silence' || etatSilence(lireDisposition())));
    };
    const large = () => matchMedia('(pointer: coarse) and (min-width: 1100px)').matches;
    const grilleParDefaut = () => grilleCentre(presentes(), large());
    // Disposition de cet appareil si elle existe, sinon la grille par défaut équilibrée sans trou.
    function grilleAffichee() {
      const enregistree = chargerDispositionCentre();
      return enregistree ? grilleCentre(appliquerDispositionCentre(enregistree, presentes()), large(), { equilibrer: false }) : grilleParDefaut();
    }

    function rendreTuile({ cle, taille, ronds }) {
      const d = lireDisposition();
      if (cle === 'reseau') return tuileReseau(ronds);
      if (cle === 'maison') return tuileMaison();
      if (cle === 'soiree') return tuileScene('soiree', 'Soirée', 'scene', taille);
      if (cle === 'eteindre') return tuileScene('eteindre', 'Tout éteindre', 'eteindre', taille);
      if (cle === 'lecture') return tuileLecture(taille);
      if (cle === 'imprimante') return tuileImprimante(taille);
      if (cle === 'theme') {
        const sombre = sombreAffiche();
        const auto = !['clair', 'sombre'].includes(d?.reglages?.apparence);
        return tuileBascule({ cle, taille, titre: 'Thème', dessin: 'theme', actif: sombre,
          sousTitre: (sombre ? 'Sombre' : 'Clair') + (auto ? ' · auto' : ''),
          etiquette: `Thème ${sombre ? 'sombre' : 'clair'}${auto ? ', automatique' : ''}. Passer en ${sombre ? 'clair' : 'sombre'}`,
          action: () => ecrireReglages((r) => ({ ...r, apparence: basculeTheme(r.apparence, sombreAffiche()) }), 'le thème') });
      }
      if (cle === 'silence') {
        const s = etatSilence(d);
        if (!s) return null;
        return tuileBascule({ cle, taille, titre: 'Ne pas déranger', dessin: 'lune', actif: s.actif,
          sousTitre: s.actif ? (s.enCours ? 'Jusqu’à ' + s.fin : 'Programmé ' + s.debut + ' – ' + s.fin) : 'Désactivé',
          action: () => ecrireReglages((r) => {
            const silence = r?.alertesPortail?.silence;
            if (!silence) throw new Error('lecture');
            return { ...r, alertesPortail: { ...r.alertesPortail, silence: { ...silence, actif: !silence.actif } } };
          }, '« Ne pas déranger »') });
      }
      // Verrouiller : le panneau se ferme d'abord, puis l'écran verrouillé recouvre tout le portail.
      if (cle === 'verrou') return verrouiller ? tuileLien({ cle, taille, titre: 'Verrouiller', sousTitre: 'Le portail', dessin: 'cadenas',
        etiquette: 'Verrouiller le portail', action: verrouiller }) : null;
      // Télécommande : la feuille vérifie elle-même la session ; le serveur contrôle chaque commande.
      if (cle === 'telecommande') return tuileLien({ cle, taille, titre: 'Apple TV', sousTitre: 'Ouvrir', dessin: 'telecommande',
        etiquette: 'Ouvrir la télécommande Apple TV', action: () => ouvrirTelecommande('appletv') });
      return tuileLien({ cle, taille, titre: 'Réglages', sousTitre: 'Ouvrir', dessin: 'reglage', etiquette: 'Ouvrir Réglages', action: ouvrirReglages });
    }

    function dessiner() {
      if (!instance.isConnected) return;
      if (edition?.active()) { edition.dessiner(); return; }
      const grille = grilleAffichee();
      zone.dataset.colonnes = String(grille.colonnes);
      const tuiles = grille.tuiles.map(rendreTuile);
      // Un redessin remplace les tuiles : la commande qui avait le focus (clavier, VoiceOver) le retrouve ensuite.
      const actif = zone.contains(document.activeElement) ? document.activeElement : null;
      const retrouver = actif && cleFocus(actif);
      zone.replaceChildren(...tuiles.filter(Boolean));
      if (retrouver) (zone.querySelector(retrouver) ?? zone.querySelector(retrouver.split(' ')[0]))?.focus({ preventScroll: true });
      instance.querySelector('.cc-maj').textContent = etat.maj ? 'Mis à jour à ' + formaterHeure(etat.maj) : '';
    }

    // Relecture de la disposition (révision à jour), puis écriture : le serveur valide tout (session, origine, CSRF).
    async function ecrireReglages(modifier, nom) {
      const lecture = await api('disposition');
      if (!lecture.ok || !lecture.donnees?.reglages) throw new Error('lecture');
      const d = lecture.donnees;
      const ecriture = await api('disposition', { method: 'PUT', corps: { ...d, reglages: modifier(d.reglages) } });
      if (!ecriture.ok) { message(ecriture.statut === 409 ? 'La disposition a changé. Réessayez.' : `Impossible de modifier ${nom}.`); return; }
      surDisposition(ecriture.donnees);
    }

    function charger() {
      const version = ++versionChargement;
      const reseau = tuilesActives(moduleDisponible).find((t) => t.cle === 'reseau')?.ronds ?? [];
      async function actualiser(cle, lecture) {
        const reponse = await lecture;
        // Chaque source se dessine dès sa réponse. Un cycle lancé entre-temps ne la périme que s'il a répondu.
        if (!instance.open || !instance.isConnected || version < (versionsRecues.get(cle) ?? 0)) return;
        const donnees = reponse?.ok ? reponse.donnees : null;
        if (cle === 'lumieres' && confirmerMaison) {
          // Un échec ne doit pas écarter une relecture exploitable d’un autre cycle.
          if (!lampesMaison(donnees)) return;
          confirmerMaison(true);
        }
        versionsRecues.set(cle, version);
        const precedent = etat[cle];
        etat[cle] = donnees;
        if (lecture) etat.maj = new Date();
        // Pendant une commande ou une modification, le redessin attend la fin de l'interaction.
        if ((lecture || precedent != null) && libre()) dessiner();
      }
      // Lectures seulement : aucune de ces routes ne commande l'Apple TV ni l'imprimante.
      void actualiser('vpn', reseau.includes('vpn') ? api('prive/service/gluetun') : null);
      void actualiser('freebox', reseau.includes('freebox') ? api('prive/serveur/freebox') : null);
      void actualiser('lumieres', moduleDisponible('maison') ? api('prive/lumieres') : null);
      // Même lecture que les widgets de l'accueil : une seule requête par cycle pour tous (#827).
      void actualiser('plex', lireSource('/admin/api/prive/lecture').then((donnees) => ({ ok: true, donnees }), () => null));
      void actualiser('appletv', moduleDisponible('appletv') ? api('prive/service/appletv') : null);
      void actualiser('atelier', moduleDisponible('atelier3d') ? api('prive/atelier3d/etat') : null);
    }

    edition = installerEdition({ instance, panneau, zone, rendre: rendreTuile, disponibles: presentes, affichees: () => grilleAffichee().tuiles,
      defaut: () => grilleParDefaut().tuiles, colonnes: () => Number(zone.dataset.colonnes) || 4, pictogramme: (cle) => icone(PICTOS[cle]),
      enregistrer: (liste) => { if (!enregistrerDispositionCentre(liste)) message('Disposition non enregistrée : le stockage du navigateur est indisponible.'); },
      apres: dessiner });
    panneau.prepend(edition.barre);
    instance.append(edition.feuille);
    instance.addEventListener('cc-redessiner', () => { if (libre()) dessiner(); });
    document.body.append(instance);
    bouton.setAttribute('aria-expanded', 'true');
    dessiner();
    instance.showModal();
    charger();
    minuterie = setInterval(() => { if (!document.hidden) charger(); }, INTERVALLE);
    return true;
  }

  // Glissement vers le bas depuis le coin supérieur droit (tactile), comme le Centre de contrôle d'iPadOS.
  const evenements = new AbortController();
  let depart = null;
  const ecran = document.getElementById('ecran');
  ecran.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    // Tiers droit du bandeau du haut ; les deux tiers gauches ouvrent le Centre de notifications (gestes-centres.js).
    depart = session && e.touches.length === 1 && zoneBordHaut(t.clientX, t.clientY, innerWidth) === 'controle'
      ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true, signal: evenements.signal });
  ecran.addEventListener('touchend', (e) => {
    if (depart) {
      const t = e.changedTouches[0];
      if (t.clientY - depart.y > SEUIL_GLISSE && Math.abs(t.clientX - depart.x) < 80) ouvrir();
    }
    depart = null;
  }, { passive: true, signal: evenements.signal });
  ecran.addEventListener('touchcancel', () => { depart = null; }, { passive: true, signal: evenements.signal });
  bouton.addEventListener('click', () => { if (!ouvrir()) fermer(); });

  return {
    ouvrir, fermer,
    // Un changement de thème ou de disposition venu d'ailleurs se reflète dans le panneau ouvert.
    redessiner() { if (dialogue?.open) dialogue.dispatchEvent(new Event('cc-redessiner')); },
    actualiser(active) {
      session = active;
      bouton.hidden = !active;
      if (!active) { fermer(); depart = null; }
    },
    supprimer() { fermer(); evenements.abort(); bouton.remove(); },
  };
}
