import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, jsonGet } from '/app/dom.js';

const ONGlets = ['Aperçu', 'Stockage', 'Système'];
const nomMesure = (mesure) => typeof mesure?.libelle === 'string' ? mesure.libelle : '';
const texte = (valeur, repli = '—') => typeof valeur === 'string' && valeur.trim() ? valeur : repli;
const nombre = (valeur, unite = '') => Number.isFinite(valeur)
  ? `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(valeur)}${unite}` : '—';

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

function vueDisques(donnees) {
  const disques = Array.isArray(donnees?.disques) ? donnees.disques : [];
  const disponibilite = donnees?.disquesDisponibles === true ? 'Inventaire disponible'
    : donnees?.disquesDisponibles === false ? 'Inventaire indisponible' : 'Disponibilité inconnue';
  const titre = el('div', { classe: 'synology-section-titre' }, el('h2', { texte: 'Disques internes' }),
    el('span', { texte: disponibilite }));
  if (!disques.length) return el('section', { classe: 'synology-section' }, titre,
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de disque disponible.' }));
  const items = disques.map((disque) => {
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
  return el('section', { classe: 'synology-section' }, titre, el('div', { classe: 'synology-disques' }, ...items));
}

function vueVolumes(volumes) {
  if (!Array.isArray(volumes) || !volumes.length) return el('section', { classe: 'synology-section' },
    el('h2', { texte: 'Volumes' }), el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de volume disponible.' }));
  return el('section', { classe: 'synology-section' }, el('h2', { texte: 'Volumes' }),
    el('div', { classe: 'synology-volumes' }, ...volumes.map((volume, index) => {
      const titre = `Volume ${texte(String(volume.position ?? index + 1))}`;
      const total = Number.isFinite(volume.total) && volume.total > 0 ? volume.total : null;
      const utilise = Number.isFinite(volume.utilise) && volume.utilise >= 0 ? volume.utilise : null;
      const pct = total && utilise !== null ? Math.max(0, Math.min(100, utilise / total * 100)) : null;
      const acces = pct === null ? null : el('progress', { max: '100', value: String(pct), 'aria-label': `${titre} occupé à ${Math.round(pct)} %` });
      return el('article', { classe: 'synology-volume' }, el('h3', { texte: titre }),
        el('dl', { classe: 'synology-mesures' }, ligne('État', texte(volume.etat)),
          ligne('Utilisé', utilise === null ? '—' : formaterOctets(utilise)),
          ligne('Libre', Number.isFinite(volume.libre) ? formaterOctets(volume.libre) : '—'),
          ligne('Capacité', total === null ? '—' : formaterOctets(total))), acces);
    })));
}

function formaterOctets(valeur) {
  if (!Number.isFinite(valeur) || valeur < 0) return '—';
  const unites = ['o', 'Kio', 'Mio', 'Gio', 'Tio', 'Pio'];
  let taille = valeur, unite = 0;
  while (taille >= 1024 && unite < unites.length - 1) { taille /= 1024; unite++; }
  return `${nombre(taille)} ${unites[unite]}`;
}

function vue(donnees, onglet) {
  const mesures = Array.isArray(donnees?.mesures) ? donnees.mesures : [];
  const sections = Array.isArray(donnees?.sections) ? donnees.sections : [];
  if (onglet === 'Aperçu') return el('div', { classe: 'synology-grille' },
    el('section', { classe: 'synology-section synology-apercu' },
      el('h2', { texte: 'État du NAS' }),
      donnees?.demo === true ? el('p', { classe: 'synology-demo', role: 'status', texte: 'Données de démonstration' }) : null,
      listeMesures(mesures)), vueVolumes(donnees?.volumes), vueDisques(donnees));
  if (onglet === 'Stockage') {
    const detailsVolumes = sections.filter((section) => section?.titre === 'Espace disque' || /^Volume \d+$/.test(section?.titre ?? ''));
    return el('div', { classe: 'synology-grille' }, vueVolumes(donnees?.volumes), vueDisques(donnees),
      ...detailsVolumes.map(sectionMesures));
  }
  const autres = sections.filter((section) => section?.titre !== 'Espace disque' && !/^Volume \d+$/.test(section?.titre ?? ''));
  return el('div', { classe: 'synology-grille' },
    ... (autres.length ? autres.map(sectionMesures) : [el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucune autre information système disponible.' })]));
}

export async function ouvrirSynology({ source, autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('synology')) return document.querySelector('.synology-fenetre[open]');
  if (!document.querySelector('link[href="/app/modules/synology/synology.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/synology/synology.css' }));

  const dialogue = el('dialog', { classe: 'synology-fenetre', 'aria-label': 'Synology DS1813+', closedby: 'any' });
  const titre = el('h1', { texte: 'Synology DS1813+', autofocus: true, tabindex: '-1' });
  const navigation = el('nav', { classe: 'synology-onglets', role: 'tablist', 'aria-label': 'Sections Synology' });
  const contenu = el('main', { classe: 'synology-contenu', role: 'tabpanel', tabindex: '0', 'aria-live': 'polite', 'aria-busy': 'true' },
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Lecture des informations du NAS…' }));
  const statut = el('p', { classe: 'synology-statut', role: 'status', 'aria-live': 'polite', hidden: true });
  const boutonActualiser = el('button', { type: 'button', classe: 'synology-action', texte: 'Actualiser' });
  // Le lien passe par une route privée, qui n'accepte que la cible DSM validée depuis la configuration.
  const lienDsm = el('a', { classe: 'synology-action synology-dsm', href: '/admin/api/prive/synology/dsm',
    target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Ouvrir DSM dans un nouvel onglet', texte: 'Ouvrir DSM ↗' });
  const barre = el('header', { classe: 'synology-entete' }, el('button', { type: 'button', classe: 'synology-fermer',
    'aria-label': 'Fermer Synology', onclick: () => dialogue.close() }, '×'), titre, boutonActualiser, lienDsm);
  dialogue.append(barre, navigation, contenu, statut); document.body.append(dialogue);

  let donnees = null, selection = 'Aperçu', revision = 0;
  const boutons = new Map();
  function afficher(nom) {
    selection = nom;
    for (const [libelle, bouton] of boutons) {
      const actif = nom === libelle;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    contenu.setAttribute('aria-labelledby', `synology-tab-${nom.toLowerCase().replaceAll(' ', '-')}`);
    if (donnees) { contenu.replaceChildren(vue(donnees, nom)); contenu.setAttribute('aria-busy', 'false'); }
  }
  ONGlets.forEach((nom, index) => {
    const id = `synology-tab-${nom.toLowerCase().replaceAll(' ', '-')}`;
    const bouton = el('button', { id, type: 'button', role: 'tab', 'aria-selected': String(index === 0), tabindex: index ? '-1' : '0', texte: nom });
    bouton.addEventListener('click', () => afficher(nom));
    bouton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const i = ONGlets.indexOf(nom);
      const suivant = event.key === 'Home' ? ONGlets[0] : event.key === 'End' ? ONGlets.at(-1)
        : ONGlets[(i + (event.key === 'ArrowRight' ? 1 : ONGlets.length - 1)) % ONGlets.length];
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
  equiperFenetre(dialogue, barre, { id: 'synology', titre: 'Synology DS1813+', systeme: 'synology', privee: true,
    autorise, source: source ?? document.activeElement });
  dialogue.addEventListener('close', () => { revision++; dialogue.remove(); }, { once: true });
  lienDsm.addEventListener('click', (event) => {
    if (!autorise() || document.body.classList.contains('edition')) { event.preventDefault(); return; }
    // Le nouveau contexte reçoit une annonce native via le libellé « dans un nouvel onglet ».
  });
  dialogue.showModal();
  void actualiser();
  return dialogue;
}
