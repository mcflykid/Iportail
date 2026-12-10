import { vueDhcp } from './dhcp.js';
import { vueRedirections } from './redirections.js';
import { chargerFeuilleModule, creerHistorique, equiperFenetre, restaurerFenetre, actionBarre, equiperBarreApp, iconeBarre, el, svg, jsonGet } from '/app/socle.js';
import { creerVueSwitch } from './switch.js';
import { creerRubriqueReseau } from './reseau.js';
import { debit, etatSource, joignabilite } from './freebox-resume.js';
import { vueApercu } from './apercu.js';
import { creerVueWifi } from './wifi.js';
import { creerSuiviOccupation } from './occupation.js';
import { vueAutorisation } from './autorisation.js';

export const SECTIONS = ['Aperçu', 'Appareils', 'Wi-Fi', 'Appels', 'Avancé'];
const AVANCE = ['DHCP', 'Redirections', 'Switch'];
// Anciens noms (raccourcis, recherche des Réglages, placements enregistrés) : chacun garde une destination.
const ANCIENNES = { Réseau: ['Appareils'], Maison: ['Aperçu', 'Maison'], ...Object.fromEntries(AVANCE.map((nom) => [nom, ['Avancé', nom]])) };
export const destination = (nom) => SECTIONS.includes(nom) ? [nom] : Object.hasOwn(ANCIENNES, nom) ? ANCIENNES[nom] : null;
const SYMBOLES = {
  'Aperçu': 'M3 5h8v6H3zM14 5h7v6h-7zM3 14h8v5H3zM14 14h7v5h-7z',
  'Appareils': 'M9 3h6v5H9zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z',
  'Wi-Fi': 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 20h.01',
  'Appels': 'M6 3l3 4-2 3c2 3 4 5 7 7l3-2 4 3c-1 3-3 4-5 3C10 19 5 14 3 8c-.6-2 0-4 3-5z',
  'Avancé': 'M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6',
};
const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const dateFrancaise = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const texte = (v, repli = '—') => typeof v === 'string' && v.trim() ? v
  : typeof v === 'boolean' ? (v ? 'Oui' : 'Non')
    : typeof v === 'number' && Number.isFinite(v) ? nombreFrancais.format(v) : repli;
const valeur = (v, unite = '') => v == null || typeof v === 'object' ? '—' : `${v}${unite}`;
const temps = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  ? dateFrancaise.format(new Date(v * 1000)) : '—';
const cellule = (cle, v) => cle === 'date' ? temps(v)
  : texte(v);

function icone() {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: 'M12 4.5c.9 0 1.7.5 2.3 1.4l4.5 6.5c.7 1 .1 2.4-1.1 2.4H6.3c-1.2 0-1.8-1.4-1.1-2.4l4.5-6.5c.6-.9 1.4-1.4 2.3-1.4zM4.5 17.5h15M9 20h.01M12 20h.01M15 20h.01' }));
}

function tableau(titre, elements, colonnes, vide) {
  return { titre, elements: elements ?? [], colonnes, vide };
}

// Les trois listes paginées : le détail de la box, le journal des appels et les capteurs de la maison.
export function rubriques(nom, { resume = {}, details = {}, appareil = {} }) {
  if (nom === 'Appels') return [tableau('Journal des appels', details.appels?.map((a) => ({ ...a, nom: a.nom || 'Inconnu' })),
    [['type', 'Type'], ['nom', 'Contact'], ['numero', 'Numéro'], ['date', 'Date']], 'Aucun appel accessible.')];
  if (nom === 'Maison') {
    const capteurs = details.maison?.capteurs?.flatMap(c => (c.mesures ?? []).map(x => ({ nom: c.nom, mesure: x.libelle, valeur: valeur(x.valeur) })));
    return [{ ...tableau('Capteurs', capteurs, [['nom', 'Capteur'], ['mesure', 'Mesure'], ['valeur', 'Valeur']], 'Aucun capteur accessible.'),
      note: details.droits?.includes('home') ? 'La Freebox n’a pas accordé le droit de lecture Maison.' : '' }];
  }
  const systeme = resume.systeme ?? details.systeme ?? {};
  const fibre = resume.fibre ?? details.fibre ?? {};
  const lire = (libelle) => resume.mesures?.find(m => m.libelle === libelle)?.valeur;
  const sondes = (resume.sections ?? []).flatMap(s => s.mesures ?? []).filter(m => /temp|cpu|disque/i.test(m.libelle ?? ''));
  return [tableau('État et connexion', [
    ['État', etatSource({ resume }) ?? joignabilite(appareil) ?? 'Indisponible'],   // mêmes sources que la signature de l’Aperçu
    ['Débit descendant', debit(lire('Débit ↓'))], ['Débit montant', debit(lire('Débit ↑'))],
    ['Fibre', fibre.signal === true ? 'Signal présent' : fibre.signal === false ? 'Signal coupé' : '—'],
    ['Fabricant / modèle', [systeme.fabricant, systeme.modele].filter(Boolean).join(' · ') || texte(appareil.nom)],
    ['Micrologiciel', texte(systeme.firmware)],
    ['Durée de fonctionnement', typeof systeme.duree === 'number' ? Math.floor(systeme.duree / 86400) + ' j' : '—'],
    ...sondes.map(m => [m.libelle === 'Temp. HDD' ? 'Disque Freebox' : m.libelle, valeur(m.valeur, m.unite ? ' ' + m.unite : '')]),
  ].map(([libelle, valeur]) => ({ libelle, valeur })), [['libelle', 'Information'], ['valeur', 'Valeur']], 'Aucune mesure disponible.')];
}

// La hauteur d’une ligne dépend de son contenu et de la largeur réelle de la fenêtre.
function paginer(vue, zone, pied) {
  if (!vue.elements.length) {
    zone.replaceChildren(el('p', { classe: 'freebox-vide', role: 'status', texte: vue.vide }));
    pied.replaceChildren();
    return () => {};
  }
  const entete = el('thead', {}, el('tr', {}, ...vue.colonnes.map(([, libelle]) => el('th', { scope: 'col', texte: libelle }))));
  const lignes = vue.elements.map(item => el('tr', {}, ...vue.colonnes.map(([cle]) => el('td', { texte: cellule(cle, item?.[cle]) }))));
  const table = el('table', { 'aria-label': vue.titre, classe: vue.colonnes[0]?.[0] === 'libelle' ? 'freebox-fiche' : undefined }, entete, el('tbody', {}, ...lignes));
  zone.replaceChildren(table);
  const precedent = el('button', { type: 'button', 'aria-label': 'Page précédente', texte: '‹' });
  const suivant = el('button', { type: 'button', 'aria-label': 'Page suivante', texte: '›' });
  const compteur = el('span', { 'aria-live': 'polite' });
  pied.replaceChildren(precedent, compteur, suivant);
  let page = 0, debuts = [0];
  function afficher() {
    const debut = debuts[page], fin = debuts[page + 1] ?? lignes.length;
    lignes.forEach((ligne, i) => { ligne.hidden = i < debut || i >= fin; });
    precedent.disabled = page === 0;
    suivant.disabled = fin === lignes.length;
    precedent.hidden = suivant.hidden = debuts.length === 1;
    compteur.textContent = debuts.length === 1 ? '' : (debut + 1) + '–' + fin + ' sur ' + lignes.length;
  }
  function mesurer() {
    if (!zone.clientHeight) return;
    const ancre = debuts[page];
    lignes.forEach(ligne => { ligne.hidden = false; });
    const hauteur = zone.clientHeight - entete.offsetHeight - 2;
    debuts = [0];
    let occupe = 0;
    lignes.forEach((ligne, i) => {
      const h = ligne.offsetHeight;
      if (occupe && occupe + h > hauteur) { debuts.push(i); occupe = 0; }
      occupe += h;
    });
    page = debuts.findLastIndex(debut => debut <= ancre);
    afficher();
  }
  precedent.onclick = () => { if (page > 0) { page--; afficher(); } };
  suivant.onclick = () => { if (page + 1 < debuts.length) { page++; afficher(); } };
  const observateur = new ResizeObserver(mesurer);
  observateur.observe(zone);
  mesurer();
  return () => observateur.disconnect();
}

// `rubrique` ouvre directement une rubrique (« Réseau » pour les anciens raccourcis, placements et recherches de l’app Réseau).
export async function ouvrirFreebox({ autorise = () => document.body.classList.contains('session-ouverte'), rubrique, source } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('freebox')) {
    const ouverte = document.querySelector('.freebox-fenetre[open]');
    if (destination(rubrique)) ouverte?.dispatchEvent(new CustomEvent('freebox-rubrique', { detail: rubrique }));
    return ouverte;
  }
  void chargerFeuilleModule('freebox').catch(() => {});

  const dialogue = el('dialog', { classe: 'freebox-fenetre', 'aria-label': 'Freebox', closedby: 'any' });
  // Le pictogramme de la box fait partie du titre (masqué aux lecteurs d’écran) : l’ensemble reste centré.
  const titre = el('h1', { texte: 'Freebox', autofocus: true, tabindex: '-1' });
  titre.prepend(el('span', { classe: 'freebox-icone' }, icone()));
  // Freebox OS et l’actualisation : actions en icônes de la barre d’app commune (comme « Ouvrir DSM » pour Synology).
  const lienInterface = el('a', { classe: 'freebox-interface', href: '/admin/api/prive/freebox/interface',
    target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Ouvrir Freebox OS dans un nouvel onglet', title: 'Ouvrir Freebox OS dans un nouvel onglet' },
    iconeBarre('externe'));
  const barre = equiperBarreApp(el('header', { classe: 'freebox-entete' }), { titre,
    debut: [el('button', { type: 'button', classe: 'freebox-fermer', 'aria-label': 'Fermer Freebox', onclick: () => dialogue.close() }, '×')],
    fin: [lienInterface, actionBarre('Actualiser Freebox', 'actualiser', () => void actualiser(true), 'freebox-actualiser')] });
  const navigation = el('nav', { classe: 'freebox-onglets', role: 'tablist', 'aria-label': 'Sections Freebox' });
  const contenu = el('main', { classe: 'freebox-app-contenu', id: 'freebox-app-contenu', role: 'tabpanel', tabindex: '0', 'aria-live': 'polite', 'aria-busy': 'true' },
    el('p', { classe: 'freebox-vide', role: 'status', texte: 'Lecture des informations de la Freebox…' }));
  const statut = el('p', { classe: 'freebox-app-statut', role: 'status', 'aria-live': 'polite', hidden: true });
  const menuCompact = el('select', { classe: 'freebox-menu-compact', 'aria-label': 'Rubrique Freebox' },
    ...SECTIONS.map(nom => el('option', { value: nom, texte: nom })));
  menuCompact.onchange = () => onglet(menuCompact.value);
  barre.append(menuCompact);
  const corps = el('div', { classe: 'freebox-corps' }, navigation, contenu);
  const vueSwitch = creerVueSwitch();
  const historique = creerHistorique('freebox');
  dialogue.append(barre, corps, statut); document.body.append(dialogue);
  let liberer = () => {};
  const reseau = creerRubriqueReseau();
  const vueWifi = creerVueWifi();
  const suiviOccupation = creerSuiviOccupation({
    lire: () => jsonGet('/admin/api/prive/freebox/wifi/occupation'),
    visible: () => dialogue.open && !document.hidden && autorise(),
    publier: cartes => vueWifi.actualiserOccupation(cartes),
  });
  function liste(nom) {
    const [vue] = rubriques(nom, donnees);
    const zone = el('div', { classe: 'freebox-tableau' });
    const pied = el('div', { classe: 'freebox-pages' });
    const panneau = el('section', { classe: 'freebox-sous-panneau' }, el('div', { classe: 'freebox-sous-vue' },
      selection === 'Aperçu' ? el('button', { type: 'button', classe: 'freebox-retour', 'aria-label': 'Retour à l’Aperçu', texte: '‹',
        onclick: () => { const origine = sous; sous = null; rendre(); contenu.querySelector(`[data-ouvrir="${origine}"]`)?.focus(); } }) : null,
      el('h3', { texte: vue.titre }), vue.note ? el('span', { texte: vue.note }) : null), zone, pied);
    return [panneau, () => paginer(vue, zone, pied)];
  }
  function ouvrir(cle) {
    if (cle === 'Avancé') { onglet('Avancé'); boutons.get('Avancé').focus(); return; }
    sous = cle; rendre(); contenu.querySelector('.freebox-retour')?.focus();
  }
  function avance() {
    const choix = el('div', { classe: 'freebox-segments', role: 'group', 'aria-label': 'Réglages réseau' }, AVANCE.map((nom) =>
      el('button', { type: 'button', 'aria-pressed': String(nom === sous), texte: nom,
        onclick: () => { sous = nom; rendre(); contenu.querySelector('.freebox-segments [aria-pressed=true]')?.focus(); } })));
    const vue = sous === 'DHCP' ? vueDhcp(donnees.details?.dhcp)
      : sous === 'Redirections' ? vueRedirections(donnees.details) : vueSwitch.noeud;
    contenu.replaceChildren(el('h2', { texte: selection }), choix, vue);
    if (sous === 'Switch') void vueSwitch.actualiser();
  }
  function rendre() {
    liberer();
    liberer = () => {};
    const titre = el('h2', { texte: selection });
    if (selection === 'Avancé') { avance(); return; }
    if (selection === 'Appareils') {
      contenu.replaceChildren(titre, el('div', { classe: 'freebox-reseau-zone', tabindex: '0', 'aria-label': 'Appareils' }, reseau.noeud));
      reseau.afficher();
      liberer = () => reseau.masquer();
      return;
    }
    if (selection === 'Wi-Fi') {
      const focusStation = document.activeElement?.id === 'freebox-wifi-station';
      const message = wifi === undefined ? 'Lecture des cartes Wi-Fi…' : wifi === null ? 'Relevés Wi-Fi détaillés indisponibles.' : '';
      contenu.replaceChildren(titre, vueWifi.afficher(wifi?.cartes ?? donnees.resume?.bornes ?? [], message));
      if (focusStation) contenu.querySelector('#freebox-wifi-station')?.focus();
      return;
    }
    // Aucune lecture possible : la Freebox n’est probablement pas (ou plus) autorisée, on propose de la relier.
    if (selection === 'Aperçu' && indisponible) {
      contenu.replaceChildren(titre, vueAutorisation({ apres: () => void actualiser() }));
      return;
    }
    if (selection === 'Aperçu' && !sous) {
      const origine = document.activeElement?.dataset?.ouvrir;
      const points = historique.lire('debits').map(({ date, valeur }) => ({ date, valeurs: valeur }));
      contenu.replaceChildren(titre, vueApercu(donnees, points, ouvrir));
      if (origine) contenu.querySelector(`[data-ouvrir="${origine}"]`)?.focus();
      return;
    }
    const [panneau, mesurer] = liste(selection === 'Appels' ? 'Appels' : sous);
    contenu.replaceChildren(titre, panneau);
    liberer = mesurer();
  }
  let donnees = {}, indisponible = false, selection = 'Aperçu', sous = null, revision = 0, wifi, wifiEnCours = false;
  const boutons = new Map();
  function onglet(nom) {
    const [section, detail] = destination(nom);
    // Un clic ou un nouveau rendu : le détail ouvert reste tant que l’on reste dans le même onglet.
    if (selection !== section || detail) sous = detail ?? (section === 'Avancé' ? AVANCE[0] : null);
    selection = section; menuCompact.value = section;
    contenu.setAttribute('aria-labelledby', `freebox-tab-${SECTIONS.indexOf(section)}`);
    for (const [libelle, bouton] of boutons) {
      const actif = libelle === section;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    rendre(); contenu.setAttribute('aria-busy', 'false');
    if (section === 'Wi-Fi' && wifi === undefined) void actualiserWifi();
  }
  async function actualiserWifi() {
    if (wifiEnCours) return;
    wifiEnCours = true;
    try { wifi = await jsonGet('/admin/api/prive/freebox/wifi'); }
    catch { wifi = null; }
    finally { wifiEnCours = false; }
    if (selection === 'Wi-Fi' && dialogue.open) rendre();
  }
  for (const [index, nom] of SECTIONS.entries()) {
    const bouton = el('button', { type: 'button', role: 'tab', id: `freebox-tab-${index}`, 'aria-controls': 'freebox-app-contenu', 'aria-selected': 'false', tabindex: '-1', texte: nom });
    bouton.prepend(svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: SYMBOLES[nom] })));
    // Toucher l’onglet, même déjà choisi, ramène à sa première page, comme sur iPadOS.
    bouton.addEventListener('click', () => { if (nom === 'Aperçu') sous = null; onglet(nom); });
    bouton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const i = SECTIONS.indexOf(nom);
      const prochain = event.key === 'Home' ? SECTIONS[0] : event.key === 'End' ? SECTIONS.at(-1)
        : SECTIONS[(i + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : SECTIONS.length - 1)) % SECTIONS.length];
      boutons.get(prochain).focus(); onglet(prochain);
    });
    boutons.set(nom, bouton); navigation.append(bouton);
  }
  async function actualiser(annonce = false) {
    if (annonce && selection === 'Wi-Fi') void actualiserWifi();
    const generation = ++revision;
    contenu.setAttribute('aria-busy', 'true');
    const routes = [
      ['resume', '/admin/api/prive/serveur/freebox'],
      ['details', '/admin/api/prive/freebox/details'],
      ['appareil', '/admin/api/prive/appareil/freebox'],
    ];
    // L’historique des débits est celui du widget : lu à part, son absence retire seulement la courbe.
    void jsonGet('/admin/api/prive/service/freebox').then((d) => {
      if (!dialogue.isConnected || generation !== revision || !autorise()) return;
      const points = d?.valeurs?.find((m) => m.libelle === 'Historique des débits')?.valeur;
      historique.remplacer('debits', (Array.isArray(points) ? points : []).flatMap((p) =>
        Array.isArray(p?.valeurs) ? [{ date: p.date, valeur: p.valeurs }] : []));
      if (selection === 'Aperçu' && !sous && donnees.resume) rendre();
    }).catch(() => {});
    const [resultats] = await Promise.all([Promise.allSettled(routes.map(([, route]) => jsonGet(route))), reseau.actualiser()]);
    if (!dialogue.isConnected || generation !== revision) return;
    donnees = Object.fromEntries(resultats.flatMap((resultat, i) => resultat.status === 'fulfilled'
      ? [[routes[i][0], routes[i][0] === 'resume' ? { ...resultat.value, ...resultat.value.complements } : resultat.value]] : []));
    const erreurs = resultats.filter((r) => r.status === 'rejected').length;
    indisponible = erreurs === routes.length;
    statut.hidden = !erreurs;
    statut.textContent = erreurs === routes.length ? 'La Freebox est indisponible. Vérifiez sa connexion et les droits accordés.'
      : erreurs ? 'Certaines informations ne sont pas disponibles avec les droits actuels.' : '';
    onglet(selection);
    if (annonce && !erreurs) { statut.hidden = false; statut.textContent = 'Informations actualisées.'; }
  }
  dialogue.addEventListener('freebox-rubrique', (e) => { if (destination(e.detail)) onglet(e.detail); });
  equiperFenetre(dialogue, barre, { id: 'freebox', titre: 'Freebox', privee: true, source: source ?? document.activeElement,
    surVisibilite: suiviOccupation.synchroniser });
  document.addEventListener('visibilitychange', suiviOccupation.synchroniser);
  dialogue.addEventListener('close', () => {
    document.removeEventListener('visibilitychange', suiviOccupation.synchroniser);
    suiviOccupation.fermer();
    revision++; liberer(); dialogue.remove();
  }, { once: true });
  if (destination(rubrique)) { [selection, sous = selection === 'Avancé' ? AVANCE[0] : null] = destination(rubrique); menuCompact.value = selection; }
  dialogue.showModal();
  if (selection === 'Aperçu' && !sous && historique.lire('debits').length) onglet(selection);
  suiviOccupation.synchroniser();
  void actualiser();
  return dialogue;
}
