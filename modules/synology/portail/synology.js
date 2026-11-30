import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, jsonGet } from '/app/dom.js';

const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const ONGlets = ['Aperçu', 'Système', 'Services', 'Réseau', 'Disques', 'Volumes'];
const nomMesure = (mesure) => typeof mesure?.libelle === 'string' ? mesure.libelle : '';
const texte = (valeur, repli = '—') => typeof valeur === 'string' && valeur.trim() ? valeur : repli;
const nombre = (valeur, unite = '') => Number.isFinite(valeur)
  ? `${nombreFrancais.format(valeur)}${unite}` : '—';

function ligne(libelle, valeur) {
  return el('div', { classe: 'synology-ligne' }, el('dt', { texte: libelle }), el('dd', { texte: valeur }));
}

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

function vueDisques(donnees, debut = 0, taille = 2, changer = () => {}) {
  const disques = Array.isArray(donnees?.disques) ? donnees.disques : [];
  const page = Math.min(debut, Math.max(0, Math.floor((disques.length - 1) / taille) * taille));
  const visibles = disques.slice(page, page + taille);
  const disponibilite = donnees?.disquesDisponibles === true ? 'Inventaire disponible'
    : donnees?.disquesDisponibles === false ? 'Inventaire indisponible' : 'Disponibilité inconnue';
  const titre = el('div', { classe: 'synology-section-titre' }, el('h2', { texte: 'Disques internes' }),
    el('span', { texte: disponibilite }));
  if (!disques.length) return el('section', { classe: 'synology-section', 'aria-label': 'Disques internes' }, titre,
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de disque disponible.' }));
  const items = visibles.map((disque) => {
    const infos = [
      ligne('État', texte(disque.etat)),
      ligne('Modèle', texte(disque.modele, 'Non communiqué')),
      ligne('Température', disque.temperature == null ? '—' : nombre(disque.temperature, ' °C')),
      ...(disque.smart ? [ligne('SMART', texte(disque.smart.etat)), ligne('Heures', nombre(disque.smart.heures, ' h')),
        ligne('Secteurs réalloués', nombre(disque.smart.secteursRealloues)), ligne('Vie restante', nombre(disque.smart.vieRestante, ' %'))] : []),
    ];
    return el('article', { classe: 'synology-disque', 'aria-label': `Baie ${texte(String(disque.position))}` },
      el('h3', { texte: `Baie ${texte(String(disque.position))}` }), el('dl', { classe: 'synology-mesures' }, ...infos));
  });
  return el('section', { classe: 'synology-section', 'aria-label': 'Disques internes' }, titre,
    controlePage('disques internes', disques.length, page, taille, changer), el('div', { classe: 'synology-disques' }, ...items));
}

function vueVolumes(volumes, sections, debut = 0, taille = 2, changer = () => {}) {
  if (!Array.isArray(volumes) || !volumes.length) return el('section', { classe: 'synology-section' },
    el('h2', { texte: 'Volumes' }), el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de volume disponible.' }));
  const page = Math.min(debut, Math.max(0, Math.floor((volumes.length - 1) / taille) * taille));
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

function vue(donnees, onglet, pages, changerPage, taillePage) {
  const mesures = Array.isArray(donnees?.mesures) ? donnees.mesures : [];
  const sections = Array.isArray(donnees?.sections) ? donnees.sections : [];
  const stockage = sections.filter((section) => section?.titre === 'Espace disque' || /^Volume \d+$/.test(section?.titre ?? ''));
  const horsStockage = sections.filter((section) => !stockage.includes(section));
  const deTitre = (section, termes) => termes.some((terme) => terme.test(section?.titre ?? ''));
  const services = horsStockage.filter((section) => deTitre(section, [/service/i, /paquet/i, /package/i, /application/i]));
  const reseau = horsStockage.filter((section) => deTitre(section, [/réseau/i, /reseau/i, /interface/i, /connexion/i]));
  const systeme = horsStockage.filter((section) => !services.includes(section) && !reseau.includes(section));
  const paginerSections = (titre, elements, cle) => {
    if (!elements.length) return el('section', { classe: 'synology-section' },
      el('h2', { texte: titre }), el('p', { classe: 'synology-vide', role: 'status', texte: `Aucune donnée ${titre.toLowerCase()} disponible.` }));
    const debut = Math.min(pages[cle] ?? 0, Math.max(0, Math.floor((elements.length - 1) / taillePage) * taillePage));
    return el('div', { classe: 'synology-grille' },
      controlePage(titre.toLowerCase(), elements.length, debut, taillePage, (page, direction) => changerPage(cle, page, direction)),
      ...elements.slice(debut, debut + taillePage).map(sectionMesures));
  };
  if (onglet === 'Aperçu') return el('div', { classe: 'synology-grille' },
    resumeApercu(donnees, mesures),
    el('section', { classe: 'synology-section synology-reperes', 'aria-labelledby': 'synology-reperes-titre' },
      el('h2', { id: 'synology-reperes-titre', texte: 'Repères système' }),
      listeMesures(mesures.filter((mesure) => nomMesure(mesure) !== 'RAID').slice(0, 3))));
  if (onglet === 'Système') return paginerSections('Système', [
    ...(mesures.length ? [{ titre: 'Mesures du NAS', mesures }] : []), ...systeme,
  ], 'systeme');
  if (onglet === 'Services') return paginerSections('Services', services, 'services');
  if (onglet === 'Réseau') return paginerSections('Réseau', reseau, 'reseau');
  if (onglet === 'Disques') return el('div', { classe: 'synology-grille' },
    vueDisques(donnees, pages.disques ?? 0, taillePage, (debut, direction) => changerPage('disques', debut, direction)));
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
  const pagesStockage = { volumes: 0, disques: 0, systeme: 0, services: 0, reseau: 0 };
  const taillePage = () => matchMedia('(max-width: 1100px), (max-height: 740px)').matches ? 1 : 2;
  const boutons = new Map();
  const dispositionEtroite = matchMedia('(max-width: 760px)');
  const orienterOnglets = () => navigation.setAttribute('aria-orientation', dispositionEtroite.matches ? 'horizontal' : 'vertical');
  orienterOnglets();
  dispositionEtroite.addEventListener('change', orienterOnglets);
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
      'aria-selected': String(index === 0), tabindex: index ? '-1' : '0', texte: nom });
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
      statut.hidden = true; statut.textContent = '';
      afficher(selection);
      if (annonce) { statut.hidden = false; statut.textContent = 'Informations actualisées.'; }
    } catch {
      if (!dialogue.isConnected || generation !== revision) return;
      donnees = null;
      contenu.replaceChildren(el('p', { classe: 'synology-erreur', role: 'alert', texte: 'Les informations du NAS sont indisponibles. Réessayez dans un instant.' }));
      contenu.setAttribute('aria-busy', 'false');
      statut.hidden = true;
    }
  }
  boutonActualiser.addEventListener('click', () => void actualiser(true));
  equiperFenetre(dialogue, barre, { id: 'synology', titre: libelle, systeme: 'synology', privee: true,
    autorise, source: source ?? document.activeElement });
  dialogue.addEventListener('close', () => {
    dispositionEtroite.removeEventListener('change', orienterOnglets);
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
