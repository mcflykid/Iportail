import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, fermerAuClicExterieur, jsonGet, svg } from '/app/dom.js';
import { debutPage, etatBaie, resumeBaies } from './synology-facade.js';

const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
// Sous cette hauteur, la façade montre quatre baies par page au lieu de huit.
const ECRAN_BAS = '(max-height: 700px)';
const ONGlets = ['Aperçu', 'Système', 'Services', 'Réseau', 'Disques', 'Volumes'];
const nomMesure = (mesure) => typeof mesure?.libelle === 'string' ? mesure.libelle : '';
const texte = (valeur, repli = '—') => typeof valeur === 'string' && valeur.trim() ? valeur : repli;
const nombre = (valeur, unite = '') => Number.isFinite(valeur)
  ? `${nombreFrancais.format(valeur)}${unite}` : '—';

// Pastille d'état : la teinte accompagne toujours le texte (jamais la couleur seule). Seuls les états connus sont teintés.
const TONS = [[/^(normal|ok|bon|à jour|actif|healthy|sain)$/i, 'ok'], [/^(dégradé|degrade|attention|avertissement|warning|reconstruction|à surveiller)$/i, 'alerte'],
  [/^(critique|crashed|erreur|échec|defaillant|défaillant|panne|en défaut)$/i, 'erreur']];
const ton = (valeur) => TONS.find(([motif]) => motif.test(String(valeur).trim()))?.[1] ?? null;

function ligne(libelle, valeur) {
  return el('div', { classe: 'synology-ligne' }, el('dt', { texte: libelle }), el('dd', { texte: valeur, 'data-ton': ton(valeur) }));
}

// Pictogrammes de la barre latérale : traits monochromes propres à iPortail.
const PICTOS = { 'Aperçu': 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z', 'Système': 'M6 6h12v12H6zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4',
  'Services': 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5', 'Réseau': 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16',
  'Disques': 'M4 7h16v10H4zM8 12h.01M12 12h4', 'Volumes': 'M5 6c0-1.7 3-3 7-3s7 1.3 7 3-3 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3 3 7 3s7-1.3 7-3' };
const picto = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: PICTOS[nom] }));

function listeMesures(mesures) {
  const lignes = Array.isArray(mesures) ? mesures.filter((m) => m && typeof m === 'object') : [];
  if (!lignes.length) return el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucune mesure disponible.' });
  return el('dl', { classe: 'synology-mesures' }, ...lignes.map((mesure) => {
    const valeur = mesure.valeur == null ? '—' : mesure.unite === 'date' && Number.isFinite(mesure.valeur)
      ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(mesure.valeur))
      : `${typeof mesure.valeur === 'number' ? nombre(mesure.valeur) : texte(String(mesure.valeur))}${mesure.unite ? ` ${mesure.unite}` : ''}`;
    return ligne(nomMesure(mesure), valeur);
  }));
}

function sectionMesures(section) {
  return el('section', { classe: 'synology-section' }, el('h2', { texte: texte(section.titre, 'Autres mesures') }), listeMesures(section.mesures));
}

function controlePage(titre, total, debut, taille, changer) {
  if (total <= taille) return null;
  const fin = Math.min(total, debut + taille);
  return el('nav', { classe: 'synology-pages', 'aria-label': `Navigation des ${titre}` },
    el('button', { type: 'button', texte: 'Précédent', disabled: debut === 0,
      'aria-label': 'Précédent', onclick: () => changer(Math.max(0, debut - taille), 'Précédent') }),
    el('span', { 'aria-live': 'polite', texte: `${debut + 1} à ${fin} sur ${total}` }),
    el('button', { type: 'button', texte: 'Suivant', disabled: fin >= total,
      'aria-label': 'Suivant', onclick: () => changer(debut + taille, 'Suivant') }));
}

function ouvrirDetailDisque(bouton, titre, informations) {
  const parent = bouton.closest('.synology-fenetre');
  const fermer = el('button', { type: 'submit', classe: 'synology-action', texte: 'Fermer' });
  const detail = el('dialog', { classe: 'synology-detail-disque', 'aria-labelledby': 'synology-detail-titre' },
    el('header', {}, el('h2', { id: 'synology-detail-titre', texte: titre }),
      el('form', { method: 'dialog' }, fermer)),
    el('dl', { classe: 'synology-mesures' }, informations));
  fermerAuClicExterieur(detail);
  detail.addEventListener('close', () => {
    detail.remove();
    if (parent.open) (bouton.isConnected ? bouton : parent.querySelector('[aria-selected="true"]'))?.focus({ preventScroll: true });
  }, { once: true });
  parent.append(detail);
  detail.showModal();
}

function vueDisques(donnees, debut, changer) {
  const disques = Array.isArray(donnees?.disques) ? donnees.disques.filter((d) => d && typeof d === 'object') : [];
  const baies = disques.map((disque) => ({ position: disque.position, disque }));
  // Un inventaire disponible peut omettre les tiroirs vides du DS1813+.
  if (donnees?.disquesDisponibles === true && /^(?:Synology +)?DS1813\+$/i.test(texte(donnees.nom).trim())) {
    const occupees = new Set(baies.map(({ position }) => position));
    for (let position = 1; position <= 8; position++) if (!occupees.has(position)) baies.push({ position });
    baies.sort((a, b) => a.position - b.position);
  }
  const taille = 8;
  const page = debutPage(debut, baies.length, taille);
  const disponibilite = donnees?.disquesDisponibles === true ? 'Inventaire disponible'
    : donnees?.disquesDisponibles === false ? 'Inventaire indisponible' : 'Disponibilité inconnue';
  const titre = el('div', { classe: 'synology-section-titre' }, el('h2', { texte: 'Disques internes' }),
    el('span', { texte: disponibilite }));
  if (!baies.length) return el('section', { classe: 'synology-section', 'aria-label': 'Disques internes' }, titre,
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de disque disponible.' }));
  const items = baies.slice(page, page + taille).map(({ position, disque }) => {
    const nom = Number.isInteger(position) && position > 0 ? 'Baie ' + position : 'Baie inconnue';
    if (!disque) return el('div', { classe: 'synology-disque' }, el('strong', { texte: nom }), el('span', { texte: 'Vide' }));
    const etat = etatBaie(disque.etat);
    const modele = texte(disque.modele, 'Non communiqué');
    const temperature = nombre(disque.temperature, ' °C');
    const bouton = el('button', { type: 'button', classe: 'synology-disque', 'aria-haspopup': 'dialog' },
      el('strong', { texte: nom }), el('span', { classe: 'synology-disque-modele', texte: modele }),
      el('span', { classe: 'synology-disque-ligne' },
        el('span', { classe: 'synology-disque-etat', 'data-ton': etat.ton, texte: etat.libelle }),
        el('span', { texte: temperature, 'aria-label': temperature === '—' ? 'Température inconnue' : null })));
    bouton.addEventListener('click', () => ouvrirDetailDisque(bouton, nom, [
      ligne('État', etat.libelle), ligne('Modèle', modele), ligne('Température', temperature),
      ...(disque.smart ? [ligne('SMART', etatBaie(disque.smart.etat).libelle), ligne('Heures', nombre(disque.smart.heures, ' h')),
        ligne('Secteurs réalloués', nombre(disque.smart.secteursRealloues)), ligne('Vie restante', nombre(disque.smart.vieRestante, ' %'))] : []),
    ]));
    return bouton;
  });
  return el('section', { classe: 'synology-section', 'aria-label': 'Disques internes' }, titre,
    controlePage('disques internes', baies.length, page, taille, changer), el('div', { classe: 'synology-disques' }, items));
}

function vueVolumes(volumes, sections, debut = 0, taille = 2, changer = () => {}) {
  if (!Array.isArray(volumes) || !volumes.length) return el('section', { classe: 'synology-section' },
    el('h2', { texte: 'Volumes' }), el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de volume disponible.' }));
  const page = debutPage(debut, volumes.length, taille);
  return el('section', { classe: 'synology-section' }, el('h2', { texte: 'Volumes' }),
    controlePage('volumes', volumes.length, page, taille, changer),
    el('div', { classe: 'synology-volumes' }, ...volumes.slice(page, page + taille).map((volume, index) => {
      const titre = `Volume ${texte(String(volume.position ?? index + 1))}`;
      const total = Number.isFinite(volume.total) && volume.total > 0 ? volume.total : null;
      const utilise = Number.isFinite(volume.utilise) && volume.utilise >= 0 ? volume.utilise : null;
      const pct = total && utilise !== null ? Math.max(0, Math.min(100, utilise / total * 100)) : null;
      const acces = pct === null ? null : el('progress', { max: '100', value: String(pct), 'aria-label': `${titre} occupé à ${Math.round(pct)} %` });
      const complement = sections.find((section) => section.titre === titre)?.mesures ?? [];
      const details = complement.filter((mesure) => !['État', 'Utilisé', 'Libre', 'Capacité', 'Occupation'].includes(nomMesure(mesure)));
      return el('article', { classe: 'synology-volume' }, el('h3', { texte: titre }),
        el('dl', { classe: 'synology-mesures' }, ligne('État', texte(volume.etat)),
          ligne('Utilisé', utilise === null ? '—' : formaterOctets(utilise)),
          ligne('Libre', Number.isFinite(volume.libre) ? formaterOctets(volume.libre) : '—'),
          ligne('Capacité', total === null ? '—' : formaterOctets(total)), ...details.map((mesure) => {
            const valeur = mesure.valeur == null ? '—' : `${typeof mesure.valeur === 'number' ? nombre(mesure.valeur) : texte(String(mesure.valeur))}${mesure.unite ? ` ${mesure.unite}` : ''}`;
            return ligne(nomMesure(mesure), valeur);
          })), acces);
    })));
}

function formaterOctets(valeur) {
  if (!Number.isFinite(valeur) || valeur < 0) return '—';
  const unites = ['o', 'Kio', 'Mio', 'Gio', 'Tio', 'Pio'];
  let taille = valeur, unite = 0;
  while (taille >= 1024 && unite < unites.length - 1) { taille /= 1024; unite++; }
  return `${nombre(taille)} ${unites[unite]}`;
}

function resumeApercu(donnees, mesures) {
  const volumes = Array.isArray(donnees?.volumes) ? donnees.volumes : null;
  const disques = Array.isArray(donnees?.disques) ? donnees.disques : null;
  const raid = mesures.find((mesure) => nomMesure(mesure) === 'RAID');
  const inventaireDisques = donnees?.disquesDisponibles === false ? 'Indisponible'
    : donnees?.disquesDisponibles === true && disques ? `${disques.length} détecté${disques.length > 1 ? 's' : ''}`
      : 'Non communiqué';
  return el('section', { classe: 'synology-section synology-resume', 'aria-labelledby': 'synology-resume-titre' },
    el('h2', { id: 'synology-resume-titre', texte: 'Vue d’ensemble' }),
    donnees?.demo === true ? el('p', { classe: 'synology-demo', role: 'status', texte: 'Données de démonstration' }) : null,
    el('dl', { classe: 'synology-resume-faits' },
      ligne('État du RAID', texte(raid?.valeur)),
      ligne('Volumes suivis', volumes ? String(volumes.length) : 'Non communiqué'),
      ligne('Disques internes', inventaireDisques)));
}

// Signature de l'Aperçu : la façade du NAS, l'état des disques d'abord, puis chaque baie dans l'ordre physique.
// La phrase compte toutes les baies ; les tiroirs se paginent pour rester visibles sans défilement.
function facade(donnees, debut = 0, taille = 8, changer = () => {}) {
  const { titre, ton: tonFacade, baies: toutes } = resumeBaies(donnees);
  const page = debutPage(debut, toutes.length, taille);
  const baies = toutes.slice(page, page + taille);
  return el('section', { classe: 'synology-section synology-facade', 'aria-labelledby': 'synology-facade-titre' },
    el('h2', { id: 'synology-facade-titre', texte: 'État des disques' }),
    el('p', { classe: 'synology-facade-etat', 'data-ton': tonFacade, texte: titre }),
    controlePage('baies', toutes.length, page, taille, changer),
    baies.length ? el('ol', { classe: 'synology-chassis', 'aria-label': 'Baies du NAS' }, ...baies.map((baie) =>
      el('li', { classe: 'synology-tiroir', 'data-ton': baie.ton }, el('strong', { texte: baie.nom }),
        el('span', { texte: baie.etat }), el('span', { texte: baie.temperature, 'aria-label': baie.temperature === '—' ? 'Température inconnue' : null }))))
      : null);
}

function vue(donnees, onglet, pages, changerPage, taillePage) {
  const mesures = Array.isArray(donnees?.mesures) ? donnees.mesures : [];
  const sections = Array.isArray(donnees?.sections) ? donnees.sections.filter((section) => section && typeof section === 'object') : [];
  const stockage = sections.filter((section) => section?.titre === 'Espace disque' || /^Volume \d+$/.test(section?.titre ?? ''));
  const horsStockage = sections.filter((section) => !stockage.includes(section));
  const deTitre = (section, termes) => termes.some((terme) => terme.test(section?.titre ?? ''));
  const services = horsStockage.filter((section) => deTitre(section, [/service/i, /paquet/i, /package/i, /application/i]));
  const reseau = horsStockage.filter((section) => deTitre(section, [/réseau/i, /reseau/i, /interface/i, /connexion/i]));
  const systeme = horsStockage.filter((section) => !services.includes(section) && !reseau.includes(section));
  const paginerSections = (titre, elements, cle) => {
    if (!elements.length) return el('section', { classe: 'synology-section' },
      el('h2', { texte: titre }), el('p', { classe: 'synology-vide', role: 'status', texte: `Aucune donnée ${titre.toLowerCase()} disponible.` }));
    // Une seule section DSM peut être plus longue que l'écran.
    const tailleGroupe = 8;
    const groupes = elements.flatMap((section) => {
      const lignes = Array.isArray(section.mesures) ? section.mesures : [];
      if (lignes.length <= tailleGroupe) return [section];
      return Array.from({ length: Math.ceil(lignes.length / tailleGroupe) }, (_, i) => ({
        titre: section.titre, mesures: lignes.slice(i * tailleGroupe, (i + 1) * tailleGroupe),
      }));
    });
    const debut = debutPage(pages[cle] ?? 0, groupes.length, taillePage);
    return el('div', { classe: 'synology-grille' },
      controlePage(titre.toLowerCase(), groupes.length, debut, taillePage, (page, direction) => changerPage(cle, page, direction)),
      ...groupes.slice(debut, debut + taillePage).map(sectionMesures));
  };
  if (onglet === 'Aperçu') return el('div', { classe: 'synology-grille' },
    facade(donnees, pages.baies ?? 0, matchMedia(ECRAN_BAS).matches ? 4 : 8,
      (debut, direction) => changerPage('baies', debut, direction)), resumeApercu(donnees, mesures),
    el('section', { classe: 'synology-section synology-reperes', 'aria-labelledby': 'synology-reperes-titre' },
      el('h2', { id: 'synology-reperes-titre', texte: 'Repères système' }),
      listeMesures(mesures.filter((mesure) => nomMesure(mesure) !== 'RAID').slice(0, 3))));
  if (onglet === 'Système') return paginerSections('Système', [
    ...(mesures.length ? [{ titre: 'Mesures du NAS', mesures }] : []), ...systeme,
  ], 'systeme');
  if (onglet === 'Services') return paginerSections('Services', services, 'services');
  if (onglet === 'Réseau') return paginerSections('Réseau', reseau, 'reseau');
  if (onglet === 'Disques') return el('div', { classe: 'synology-grille' },
    vueDisques(donnees, pages.disques ?? 0, (debut, direction) => changerPage('disques', debut, direction)));
  if (onglet === 'Volumes') return el('div', { classe: 'synology-grille' },
    vueVolumes(donnees?.volumes, stockage, pages.volumes ?? 0, taillePage, (debut, direction) => changerPage('volumes', debut, direction)),
    ...stockage.filter((section) => section.titre === 'Espace disque').map(sectionMesures));
  return el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucune information disponible.' });
}

export async function ouvrirSynology({ source, nom, autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('synology')) return document.querySelector('.synology-fenetre[open]');
  if (!document.querySelector('link[href="/app/modules/synology/synology.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/synology/synology.css' }));

  const libelle = nom || 'Synology';
  const dialogue = el('dialog', { classe: 'synology-fenetre', 'aria-label': libelle, closedby: 'any' });
  const titre = el('h1', { id: 'synology-titre', texte: libelle });
  const identite = el('div', { classe: 'synology-identite' }, titre,
    el('p', { texte: 'Surveillance et stockage' }));
  const navigation = el('nav', { classe: 'synology-onglets', role: 'tablist', 'aria-label': 'Sections Synology' });
  const contenu = el('main', { id: 'synology-contenu', classe: 'synology-contenu', role: 'tabpanel', tabindex: '0', 'aria-live': 'polite', 'aria-busy': 'true' },
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Lecture des informations du NAS…' }));
  const statut = el('p', { classe: 'synology-statut', role: 'status', 'aria-live': 'polite', hidden: true });
  const boutonActualiser = el('button', { type: 'button', classe: 'synology-action', texte: 'Actualiser' });
  // Le lien passe par une route privée, qui n'accepte que la cible DSM validée depuis la configuration.
  const lienDsm = el('a', { classe: 'synology-action synology-dsm', href: '/admin/api/prive/synology/dsm',
    target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Ouvrir DSM dans un nouvel onglet', texte: 'Ouvrir DSM ↗' });
  const commandes = el('div', { classe: 'synology-commandes' }, lienDsm, boutonActualiser);
  const barre = el('header', { classe: 'synology-entete' }, el('button', { type: 'button', classe: 'synology-fermer',
    'aria-label': 'Fermer Synology', onclick: () => dialogue.close() }, '×'), identite, commandes);
  dialogue.append(barre, el('div', { classe: 'synology-corps' }, navigation, contenu), statut); document.body.append(dialogue);

  let donnees = null, selection = 'Aperçu', revision = 0;
  const pagesStockage = { baies: 0, volumes: 0, disques: 0, systeme: 0, services: 0, reseau: 0 };
  const taillePage = () => matchMedia('(max-width: 1100px), (max-height: 900px)').matches ? 1 : 2;
  const boutons = new Map();
  const dispositionEtroite = matchMedia('(max-width: 760px)');
  const orienterOnglets = () => navigation.setAttribute('aria-orientation', dispositionEtroite.matches ? 'horizontal' : 'vertical');
  orienterOnglets();
  dispositionEtroite.addEventListener('change', orienterOnglets);
  // Les tailles de page dépendent de l'écran : au franchissement d'un seuil, la vue se redessine et ses pages se réalignent.
  const seuilsPages = ['(max-width: 1100px), (max-height: 900px)', ECRAN_BAS].map((requete) => matchMedia(requete));
  // Le redessin remplace les commandes : la commande de page qui avait le focus le retrouve (ou l'autre, ou l'onglet actif).
  const repaginer = () => {
    if (!donnees || selection === 'Disques') return;
    const commande = contenu.contains(document.activeElement) ? document.activeElement.closest('.synology-pages button')?.getAttribute('aria-label') : null;
    afficher(selection);
    if (!commande) return;
    (contenu.querySelector(`.synology-pages button[aria-label="${commande}"]:not(:disabled)`)
      ?? contenu.querySelector('.synology-pages button:not(:disabled)') ?? boutons.get(selection))?.focus();
  };
  for (const seuil of seuilsPages) seuil.addEventListener('change', repaginer);
  function afficher(nom) {
    selection = nom;
    for (const [libelle, bouton] of boutons) {
      const actif = nom === libelle;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    contenu.setAttribute('aria-labelledby', `synology-tab-${nom.toLowerCase().replaceAll(' ', '-')}`);
    if (donnees) { contenu.replaceChildren(vue(donnees, nom, pagesStockage, (type, debut, direction) => {
      pagesStockage[type] = debut; afficher(selection);
      requestAnimationFrame(() => (dialogue.querySelector(`.synology-pages button[aria-label="${direction}"]:not(:disabled)`) ??
        dialogue.querySelector('.synology-pages button:not(:disabled)'))?.focus());
    }, taillePage())); contenu.setAttribute('aria-busy', 'false'); }
  }
  ONGlets.forEach((nom, index) => {
    const id = `synology-tab-${nom.toLowerCase().replaceAll(' ', '-')}`;
    const bouton = el('button', { id, type: 'button', role: 'tab',
      'aria-selected': String(index === 0), tabindex: index ? '-1' : '0' }, picto(nom), nom);
    bouton.addEventListener('click', () => afficher(nom));
    bouton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const i = ONGlets.indexOf(nom);
      const suivant = event.key === 'Home' ? ONGlets[0] : event.key === 'End' ? ONGlets.at(-1)
        : ONGlets[(i + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ONGlets.length - 1)) % ONGlets.length];
      boutons.get(suivant).focus(); afficher(suivant);
    });
    boutons.set(nom, bouton); navigation.append(bouton);
  });

  async function actualiser(annonce = false) {
    const generation = ++revision;
    contenu.setAttribute('aria-busy', 'true');
    try {
      donnees = await jsonGet('/admin/api/prive/serveur/synology');
      if (!dialogue.isConnected || generation !== revision) return;
      // Reprise réussie depuis « Réessayer » : ce bouton disparaît, le focus passe à l'onglet actif (contrôle stable).
      const depuisErreur = document.activeElement?.closest?.('.synology-erreur') != null;
      statut.hidden = true; statut.textContent = '';
      afficher(selection);
      if (depuisErreur) boutons.get(selection)?.focus();
      if (annonce) { statut.hidden = false; statut.textContent = 'Informations actualisées.'; }
    } catch {
      if (!dialogue.isConnected || generation !== revision) return;
      donnees = null;
      // Un échec répété remplace le bouton : le focus clavier doit rester sur « Réessayer ».
      const refocaliser = document.activeElement?.closest?.('.synology-erreur') && contenu.contains(document.activeElement);
      // Erreur : message + commande de reprise au même endroit que l'échec (plus de texte seul en bas de fenêtre).
      contenu.replaceChildren(el('div', { classe: 'synology-erreur', role: 'alert' },
        el('p', { texte: 'Les informations du NAS sont indisponibles. Réessayez dans un instant.' }),
        el('button', { type: 'button', classe: 'synology-action', texte: 'Réessayer', onclick: () => void actualiser(true) })));
      if (refocaliser) contenu.querySelector('.synology-erreur button')?.focus();
      contenu.setAttribute('aria-busy', 'false');
      statut.hidden = true;
    }
  }
  boutonActualiser.addEventListener('click', () => void actualiser(true));
  equiperFenetre(dialogue, barre, { id: 'synology', titre: libelle, systeme: 'synology', privee: true,
    autorise, source: source ?? document.activeElement });
  dialogue.addEventListener('close', () => {
    dispositionEtroite.removeEventListener('change', orienterOnglets);
    for (const seuil of seuilsPages) seuil.removeEventListener('change', repaginer);
    revision++;
    dialogue.remove();
  }, { once: true });
  lienDsm.addEventListener('click', (event) => {
    if (!autorise() || document.body.classList.contains('edition')) { event.preventDefault(); return; }
    // Le nouveau contexte reçoit une annonce native via le libellé « dans un nouvel onglet ».
  });
  dialogue.showModal();
  void actualiser();
  return dialogue;
}
