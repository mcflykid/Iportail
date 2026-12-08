import { vueDhcp } from './dhcp.js';
import { vueRedirections } from './redirections.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp, iconeBarre } from '/app/barre-app.js';
import { creerVueSwitch } from './switch.js';
import { el, svg, jsonGet } from '/app/dom.js';
import { creerRubriqueReseau } from './reseau.js';
import { debit, etatSource, joignabilite, resumeConnexion } from './freebox-resume.js';
import { creerVueWifi } from './wifi.js';
import { creerSuiviOccupation } from './occupation.js';
import { vueAutorisation } from './autorisation.js';

// « Réseau » regroupe la topologie, les appareils et leurs fiches (ancienne app Réseau et page Réseau de Réglages).
export const SECTIONS = ['Aperçu', 'Réseau', 'Wi-Fi', 'Appels', 'DHCP', 'Redirections', 'Maison', 'Switch'];
const SYMBOLES = {
  'Aperçu': 'M3 5h8v6H3zM14 5h7v6h-7zM3 14h8v5H3zM14 14h7v5h-7z',
  'Réseau': 'M9 3h6v5H9zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z',
  'Wi-Fi': 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 20h.01',
  'Appels': 'M6 3l3 4-2 3c2 3 4 5 7 7l3-2 4 3c-1 3-3 4-5 3C10 19 5 14 3 8c-.6-2 0-4 3-5z',
  'DHCP': 'M9 3h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 8v4M5 16v-4h14v4',
  'Redirections': 'M3 7h16m-4-4 4 4-4 4M21 17H5m4-4-4 4 4 4',
  'Maison': 'm3 11 9-8 9 8M6 10v11h12V10M10 21v-6h4v6',
  'Switch': 'M3 8h18v8H3zM7 12h.01M11 12h.01M15 12h.01',
};
const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const dateFrancaise = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const texte = (v, repli = '—') => typeof v === 'string' && v.trim() ? v
  : typeof v === 'boolean' ? (v ? 'Oui' : 'Non')
    : typeof v === 'number' && Number.isFinite(v) ? nombreFrancais.format(v) : repli;
const valeur = (v, unite = '') => v == null || typeof v === 'object' ? '—' : `${v}${unite}`;
const nombre = (v, unite = '') => typeof v === 'number' && Number.isFinite(v) ? `${nombreFrancais.format(v)}${unite}` : '—';
const temps = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  ? dateFrancaise.format(new Date(v * 1000)) : '—';
const cellule = (cle, v) => cle === 'date' ? temps(v)
  : cle === 'descendant' || cle === 'montant' ? debit(v)
    : cle === 'vitesse' ? nombre(v, ' Mbit/s')
    : texte(v);

function icone() {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: 'M12 4.5c.9 0 1.7.5 2.3 1.4l4.5 6.5c.7 1 .1 2.4-1.1 2.4H6.3c-1.2 0-1.8-1.4-1.1-2.4l4.5-6.5c.6-.9 1.4-1.4 2.3-1.4zM4.5 17.5h15M9 20h.01M12 20h.01M15 20h.01' }));
}

function tableau(titre, elements, colonnes, vide) {
  return { titre, elements: elements ?? [], colonnes, vide };
}

export function rubriques(nom, { resume = {}, details = {}, appareil = {} }) {
  const bornes = resume.bornes ?? [];
  const appels = [['type', 'Type'], ['nom', 'Contact'], ['numero', 'Numéro'], ['date', 'Date']];
  const contacts = (liste) => liste?.map((a) => ({ ...a, nom: a.nom || 'Inconnu' }));
  const mesures = (titre, elements) => tableau(titre, elements.map(([libelle, valeur]) => ({ libelle, valeur })),
    [['libelle', 'Information'], ['valeur', 'Valeur']], 'Aucune mesure disponible.');
  if (nom === 'Aperçu') {
    const systeme = resume.systeme ?? details.systeme ?? {};
    const fibre = resume.fibre ?? details.fibre ?? {};
    const lire = (libelle) => resume.mesures?.find(m => m.libelle === libelle)?.valeur;
    const sondes = (resume.sections ?? []).flatMap(s => s.mesures ?? []).filter(m => /temp|cpu|disque/i.test(m.libelle ?? ''));
    return [
      mesures('État et connexion', [
        ['État', etatSource({ resume }) ?? joignabilite(appareil) ?? 'Indisponible'],   // mêmes sources que la signature de l’Aperçu
        ['Débit descendant', debit(lire('Débit ↓'))], ['Débit montant', debit(lire('Débit ↑'))],
        ['Fibre', fibre.signal === true ? 'Signal présent' : fibre.signal === false ? 'Signal coupé' : '—'],
        ['Fabricant / modèle', [systeme.fabricant, systeme.modele].filter(Boolean).join(' · ') || texte(appareil.nom)],
        ['Micrologiciel', texte(systeme.firmware)],
        ['Durée de fonctionnement', typeof systeme.duree === 'number' ? Math.floor(systeme.duree / 86400) + ' j' : '—'],
        ...sondes.map(m => [m.libelle === 'Temp. HDD' ? 'Disque Freebox' : m.libelle, valeur(m.valeur, m.unite ? ' ' + m.unite : '')]),
      ]),
      tableau('Points d’accès Wi-Fi', bornes, [['numero', 'Borne'], ['bande', 'Bande (GHz)'], ['total', 'Appareils']], 'Aucun point d’accès disponible.'),
      tableau('Ports Ethernet', resume.ports?.map(p => ({ ...p, lien: p.lien === true ? 'Connecté' : p.lien === false ? 'Déconnecté' : 'Non relevé' })),
        [['numero', 'Port'], ['lien', 'État'], ['vitesse', 'Vitesse']], 'Aucune information de port disponible.'),
      tableau('Appels récents', contacts(resume.appels ?? details.appels), appels, 'Aucun appel récent disponible.'),
    ];
  }
  if (nom === 'Appels') return [tableau('Journal des appels', contacts(details.appels), appels, 'Aucun appel accessible.')];
  const maison = details.maison ?? {};
  return [
    { ...mesures('Alarme', [['État', texte(maison.alarme, 'État non disponible')]]),
      note: details.droits?.includes('home') ? 'La Freebox n’a pas accordé le droit de lecture Maison.' : '' },
    tableau('Capteurs', maison.capteurs?.flatMap(c => (c.mesures ?? []).map(x => ({ nom: c.nom, mesure: x.libelle, valeur: valeur(x.valeur) }))),
      [['nom', 'Capteur'], ['mesure', 'Mesure'], ['valeur', 'Valeur']], 'Aucun capteur accessible.'),
  ];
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
    if (SECTIONS.includes(rubrique)) ouverte?.dispatchEvent(new CustomEvent('freebox-rubrique', { detail: rubrique }));
    return ouverte;
  }
  if (!document.querySelector('link[href="/app/modules/freebox/freebox.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/freebox/freebox.css' }));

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
  dialogue.append(barre, corps, statut); document.body.append(dialogue);
  let liberer = () => {}, indexVue = 0;
  const reseau = creerRubriqueReseau();
  const vueWifi = creerVueWifi();
  const suiviOccupation = creerSuiviOccupation({
    lire: () => jsonGet('/admin/api/prive/freebox/wifi/occupation'),
    visible: () => dialogue.open && !document.hidden && autorise(),
    publier: cartes => vueWifi.actualiserOccupation(cartes),
  });
  const idPanneauSousVue = 'freebox-sous-vue-contenu';
  const vuesParGroupe = () => contenu.clientWidth < 560 ? 2 : 4;
  function rendre() {
    liberer();
    if (selection === 'Switch') {
      contenu.replaceChildren(el('h2', { texte: selection }), vueSwitch.noeud);
      return;
    }
    if (selection === 'Redirections') {
      contenu.replaceChildren(el('h2', { texte: selection }), vueRedirections(donnees.details));
      return;
    }
    if (selection === 'Réseau') {
      contenu.replaceChildren(el('h2', { texte: selection }), el('div', { classe: 'freebox-reseau-zone', tabindex: '0', 'aria-label': 'Réseau' }, reseau.noeud));
      reseau.afficher();
      liberer = () => reseau.masquer();
      return;
    }
    if (selection === 'Wi-Fi') {
      const focusStation = document.activeElement?.id === 'freebox-wifi-station';
      const message = wifi === undefined ? 'Lecture des cartes Wi-Fi…' : wifi === null ? 'Relevés Wi-Fi détaillés indisponibles.' : '';
      contenu.replaceChildren(el('h2', { texte: selection }), vueWifi.afficher(wifi?.cartes ?? donnees.resume?.bornes ?? [], message));
      if (focusStation) contenu.querySelector('#freebox-wifi-station')?.focus();
      return;
    }
    if (selection === 'DHCP') {
      contenu.replaceChildren(el('h2', { texte: selection }), vueDhcp(donnees.details?.dhcp));
      return;
    }
    // Aucune lecture possible : la Freebox n’est probablement pas (ou plus) autorisée, on propose de la relier.
    if (selection === 'Aperçu' && indisponible) {
      contenu.replaceChildren(el('h2', { texte: selection }), vueAutorisation({ apres: () => void actualiser() }));
      return;
    }
    const vues = rubriques(selection, donnees);
    indexVue = Math.min(indexVue, vues.length - 1);
    const vue = vues[indexVue];
    const titreVue = el('h2', { texte: selection });
    const debutGroupe = Math.floor(indexVue / vuesParGroupe()) * vuesParGroupe();
    const barreSousVues = vues.length > 1 ? el('div', { classe: 'freebox-barre-sous-vues' }) : null;
    const ongletsSousVue = barreSousVues ? el('nav', {
      classe: 'freebox-sous-onglets', role: 'tablist', 'aria-label': 'Vues ' + selection,
    }) : null;
    const panneauSousVue = el('section', {
      classe: 'freebox-sous-panneau', id: idPanneauSousVue, role: 'tabpanel', tabindex: '0',
    });
    if (ongletsSousVue) {
      if (debutGroupe > 0) {
        const precedent = el('button', { type: 'button', classe: 'freebox-groupe', 'aria-label': 'Vues précédentes', texte: '‹' });
        precedent.onclick = () => { indexVue = Math.max(0, debutGroupe - 1); rendre(); contenu.querySelector(`#freebox-sous-vue-tab-${indexVue}`)?.focus(); };
        barreSousVues.append(precedent);
      }
      for (let i = debutGroupe; i < Math.min(vues.length, debutGroupe + vuesParGroupe()); i++) {
        const bouton = el('button', {
          type: 'button', role: 'tab', id: `freebox-sous-vue-tab-${i}`,
          'aria-selected': String(i === indexVue), tabindex: i === indexVue ? '0' : '-1', texte: vues[i].titre,
        });
        bouton.addEventListener('click', () => { indexVue = i; rendre(); });
        bouton.addEventListener('keydown', (event) => {
          if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const prochain = event.key === 'Home' ? 0 : event.key === 'End' ? vues.length - 1
            : Math.max(0, Math.min(vues.length - 1, i + (event.key === 'ArrowRight' ? 1 : -1)));
          indexVue = prochain; rendre();
          contenu.querySelector(`#freebox-sous-vue-tab-${prochain}`)?.focus();
        });
        ongletsSousVue.append(bouton);
      }
      if (debutGroupe + vuesParGroupe() < vues.length) {
        const suivant = el('button', { type: 'button', classe: 'freebox-groupe', 'aria-label': 'Vues suivantes', texte: '›' });
        suivant.onclick = () => { indexVue = debutGroupe + vuesParGroupe(); rendre(); contenu.querySelector(`#freebox-sous-vue-tab-${indexVue}`)?.focus(); };
        barreSousVues.append(suivant);
      }
      barreSousVues.append(el('span', {
        classe: 'freebox-groupe-compteur', 'aria-live': 'polite',
        texte: `${debutGroupe + 1}–${Math.min(vues.length, debutGroupe + vuesParGroupe())} sur ${vues.length}`,
      }));
      barreSousVues.insertBefore(ongletsSousVue, barreSousVues.children[debutGroupe > 0 ? 1 : 0] ?? null);
      panneauSousVue.setAttribute('aria-labelledby', `freebox-sous-vue-tab-${indexVue}`);
    }
    const zone = el('div', { classe: 'freebox-tableau' });
    const pied = el('div', { classe: 'freebox-pages' });
    panneauSousVue.append(el('div', { classe: 'freebox-sous-vue' },
      barreSousVues ?? el('h3', { texte: vue.titre }),
      vue.note ? el('span', { texte: vue.note }) : null), zone, pied);
    // Accès repérable à la carte du réseau depuis l’Aperçu (la rubrique Réseau est le second onglet).
    const accesCarte = selection === 'Aperçu' ? el('button', { type: 'button', classe: 'freebox-acces-carte', 'data-acces': 'reseau', onclick: () => onglet('Réseau') },
      svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: SYMBOLES['Réseau'] })),
      el('span', {}, el('strong', { texte: 'Carte du réseau' }), el('small', { texte: 'Box, switch, points d’accès Wi-Fi et appareils reliés' })), el('span', { 'aria-hidden': 'true', texte: '›' })) : null;
    // Signature de l’Aperçu : l’état écrit, puis la réception et l’émission en grand (étude iportail-7).
    const signature = selection === 'Aperçu' ? (() => {
      const r = resumeConnexion(donnees);
      const mesure = (libelle, valeurDebit, fleche) => el('div', { classe: 'freebox-debit' },
        el('small', {}, el('span', { 'aria-hidden': 'true', texte: fleche + ' ' }), libelle), el('strong', { texte: valeurDebit }));
      return el('section', { classe: 'freebox-signature', 'aria-label': 'Connexion' },
        el('p', { classe: 'freebox-etat', 'data-ton': r.ton }, el('i', { 'aria-hidden': 'true' }), r.etat),
        mesure('Réception', r.reception, '↓'), mesure('Émission', r.emission, '↑'));
    })() : null;
    contenu.replaceChildren(titreVue, ...(signature ? [signature] : []), ...(accesCarte ? [accesCarte] : []), panneauSousVue);
    liberer = paginer(vue, zone, pied);
  }
  let donnees = {}, indisponible = false, selection = 'Aperçu', revision = 0, wifi, wifiEnCours = false;
  const boutons = new Map();
  function onglet(nom) {
    if (selection !== nom) indexVue = 0;
    selection = nom; menuCompact.value = nom;
    contenu.setAttribute('aria-labelledby', `freebox-tab-${SECTIONS.indexOf(nom)}`);
    for (const [libelle, bouton] of boutons) {
      const actif = libelle === nom;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    if (navigation.scrollWidth > navigation.clientWidth) {
      boutons.get(nom)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    rendre(); contenu.setAttribute('aria-busy', 'false');
    if (nom === 'Switch') void vueSwitch.actualiser();
    if (nom === 'Wi-Fi' && wifi === undefined) void actualiserWifi();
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
    bouton.addEventListener('click', () => onglet(nom));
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
  dialogue.addEventListener('freebox-rubrique', (e) => { if (SECTIONS.includes(e.detail)) onglet(e.detail); });
  equiperFenetre(dialogue, barre, { id: 'freebox', titre: 'Freebox', privee: true, source: source ?? document.activeElement,
    surVisibilite: suiviOccupation.synchroniser });
  document.addEventListener('visibilitychange', suiviOccupation.synchroniser);
  dialogue.addEventListener('close', () => {
    document.removeEventListener('visibilitychange', suiviOccupation.synchroniser);
    suiviOccupation.fermer();
    revision++; liberer(); dialogue.remove();
  }, { once: true });
  if (SECTIONS.includes(rubrique)) { selection = rubrique; menuCompact.value = rubrique; }
  dialogue.showModal();
  suiviOccupation.synchroniser();
  void actualiser();
  return dialogue;
}
