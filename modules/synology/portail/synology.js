import { equiperFenetre, fermerFenetreReduite, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp, iconeBarre } from '/app/barre-app.js';
import { el, jsonGet, svg } from '/app/dom.js';
import { duree } from '/app/durees.js';
import { SEUILS_VOLUME } from '/app/seuils.js';
import { capaciteVolumes, disquesDuChassis, etatBaie, formaterDebit, resumeBaies } from './synology-facade.js';

const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
// Chaque onglet tient sur un écran, sans pagination (demande du propriétaire, 1er décembre 2026, docs/DECISIONS.md).
// La façade montre toutes les baies d'un coup : DSM en renvoie au plus 32, la liste est bornée.
const ONGlets = ['Aperçu', 'Système', 'Services', 'Réseau', 'Disques', 'Stockage'];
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
  'Disques': 'M4 7h16v10H4zM8 12h.01M12 12h4', 'Stockage': 'M5 6c0-1.7 3-3 7-3s7 1.3 7 3-3 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3 3 7 3s7-1.3 7-3' };
const picto = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: PICTOS[nom] }));

function listeMesures(mesures) {
  const lignes = Array.isArray(mesures) ? mesures.filter((m) => m && typeof m === 'object') : [];
  if (!lignes.length) return el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucune mesure disponible.' });
  return el('dl', { classe: 'synology-mesures' }, ...lignes.map((mesure) => {
    const valeur = mesure.valeur == null ? '—' : mesure.unite === 's' ? duree(mesure.valeur) ?? '—' : mesure.unite === 'o/s' ? formaterDebit(mesure.valeur) : mesure.unite === 'date' && Number.isFinite(mesure.valeur)
      ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(mesure.valeur))
      : `${typeof mesure.valeur === 'number' ? nombre(mesure.valeur) : texte(String(mesure.valeur))}${mesure.unite ? ` ${mesure.unite}` : ''}`;
    return ligne(nomMesure(mesure), valeur);
  }));
}

function sectionMesures(section) {
  return el('section', { classe: 'synology-section' }, el('h2', { texte: texte(section.titre, 'Autres mesures') }), listeMesures(section.mesures));
}

function vueDisques(donnees) {
  const disques = disquesDuChassis(donnees);
  const disponibilite = donnees?.disquesDisponibles === true ? 'Inventaire disponible'
    : donnees?.disquesDisponibles === false ? 'Inventaire indisponible' : 'Disponibilité inconnue';
  const titre = el('div', { classe: 'synology-section-titre' }, el('h2', { texte: 'Disques internes' }),
    el('span', { texte: disponibilite }));
  if (!disques.length) return el('section', { classe: 'synology-section', 'aria-label': 'Disques internes' }, titre,
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de disque disponible.' }));
  const items = disques.map((disque) => {
    if (disque.nonDetecte) return el('article', { classe: 'synology-disque' },
      el('h3', { texte: `Baie ${disque.position}` }), el('p', { classe: 'synology-vide', texte: 'Disque non détecté' }));
    // Tuiles par paires (état et température, santé et usure), le modèle sur toute la largeur : la carte reste compacte.
    const infos = [
      ligne('État', etatBaie(disque.etat).libelle),
      ligne('Température', disque.temperature == null ? '—' : nombre(disque.temperature, ' °C')),
      ...(disque.smart ? [ligne('SMART', etatBaie(disque.smart.etat).libelle), ligne('Vie restante', nombre(disque.smart.vieRestante, ' %')),
        ligne('Heures', nombre(disque.smart.heures, ' h')), ligne('Secteurs réalloués', nombre(disque.smart.secteursRealloues))] : []),
      ligne('Modèle', texte(disque.modele, 'Non communiqué')),
    ];
    return el('article', { classe: 'synology-disque', 'aria-label': `Baie ${texte(String(disque.position))}` },
      el('h3', { texte: `Baie ${texte(String(disque.position))}` }), el('dl', { classe: 'synology-mesures' }, ...infos));
  });
  return el('section', { classe: 'synology-section synology-section-large', 'aria-label': 'Disques internes' }, titre,
    el('div', { classe: 'synology-disques' }, ...items));
}

function octetsConnus(valeur) {
  return Number.isFinite(valeur) && valeur >= 0;
}

// Volume au-delà d'un seuil de remplissage : le mot et le pourcentage accompagnent toujours la couleur.
function remplissage(volume) {
  if (!(volume?.total > 0) || !octetsConnus(volume.utilise)) return null;
  const part = Math.min(1, volume.utilise / volume.total);
  if (part < SEUILS_VOLUME.attention) return null;
  const critique = part >= SEUILS_VOLUME.critique;
  return { ton: critique ? 'erreur' : 'alerte', texte: `${critique ? 'Presque plein' : 'Bientôt plein'} : ${Math.round(part * 100)} %` };
}
const alerteRemplissage = (alerte, nom) => alerte
  ? el('p', { classe: 'synology-alerte', 'data-ton': alerte.ton, texte: nom ? `${nom} · ${alerte.texte}` : alerte.texte }) : null;

function syntheseVolumes(volumes) {
  const { utilise, libre } = capaciteVolumes(volumes);
  return el('section', { classe: 'synology-section synology-capacite' },
    el('h2', { texte: 'Capacité des volumes' }),
    el('dl', { classe: 'synology-mesures' }, ligne('Utilisé', formaterOctets(utilise)), ligne('Disponible', formaterOctets(libre))));
}

function vueVolumes(volumes, sections) {
  const titre = el('h2', { texte: 'Volumes' });
  if (!volumes.length) return el('section', { classe: 'synology-section' }, titre,
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucun détail de volume disponible.' }));
  return el('section', { classe: 'synology-section' }, titre,
    el('div', { classe: 'synology-volumes' }, ...volumes.map((volume, index) => {
      const nom = `Volume ${texte(String(volume.position ?? index + 1))}`;
      const mesure = (champ) => formaterOctets(volume[champ]);
      const proportion = volume.total > 0 && octetsConnus(volume.total) && octetsConnus(volume.utilise)
        ? Math.min(100, 100 * volume.utilise / volume.total) : null;
      const mesures = (sections.find((section) => section.titre === nom)?.mesures ?? [])
        .filter((m) => !['État', 'Utilisé', 'Libre', 'Capacité', 'Occupation'].includes(nomMesure(m)));
      const etat = etatBaie(volume.etat);
      return el('article', { classe: 'synology-volume' },
        el('div', { classe: 'synology-volume-ligne' }, el('h3', { texte: nom }),
          el('span', { classe: 'synology-volume-etat', 'data-ton': etat.ton, texte: etat.ton ? etat.libelle : texte(volume.etat, etat.libelle) }),
          el('span', { texte: `${mesure('utilise')} utilisé · ${mesure('libre')} disponible` })),
        alerteRemplissage(remplissage(volume)),
        el('details', { classe: 'synology-volume-details', name: 'synology-volume-details' },
          el('summary', { 'aria-label': `Détails de ${nom}`, texte: 'Détails' }),
          el('dl', { classe: 'synology-mesures' }, ligne('Capacité', mesure('total')),
            ligne('Occupation', proportion === null ? '—' : nombre(proportion, ' %'))),
          mesures.length ? listeMesures(mesures) : null));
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
      ligne('Disques internes', inventaireDisques)),
    ...(volumes ?? []).map((v, i) => alerteRemplissage(remplissage(v), `Volume ${v?.position ?? i + 1}`)));
}

function ouvrirBaie(facade, bouton, baie, disque) {
  const fiche = el('dialog', { classe: 'synology-fiche-baie', 'aria-label': baie.nom });
  const fermer = el('button', { type: 'button', classe: 'synology-fermer', 'aria-label': 'Fermer la fiche de la baie',
    onclick: () => fiche.close(), autofocus: true }, '×');
  const volume = Number.isInteger(disque.volume) && disque.volume > 0 ? `Volume ${disque.volume}` : 'Non communiqué';
  const verification = texte(disque.verification?.etat, '');
  const date = disque.verification?.date;
  const age = Number.isFinite(date) && date > 0 && date <= Date.now()
    ? new Intl.RelativeTimeFormat('fr', { numeric: 'auto' }).format(-Math.floor((Date.now() - date) / 86_400_000), 'day') : null;
  fiche.append(el('header', {}, el('h3', { texte: baie.nom }), fermer),
    el('dl', { classe: 'synology-mesures' }, ligne('État', baie.etat),
      ligne('Température', baie.temperature), ligne('Volume associé', volume),
      verification ? ligne('Vérification', verification) : null,
      verification && age ? ligne('Dernière vérification', age) : null),
    el('details', { classe: 'synology-technique-baie' },
      el('summary', { texte: 'Détails techniques' }),
      el('dl', { classe: 'synology-mesures' }, ligne('Modèle', texte(disque.modele, 'Non communiqué')),
        disque.smart ? ligne('SMART', etatBaie(disque.smart.etat).libelle) : null,
        disque.smart ? ligne('Heures', nombre(disque.smart.heures, ' h')) : null,
        disque.smart ? ligne('Vie restante', nombre(disque.smart.vieRestante, ' %')) : null,
        disque.smart ? ligne('Secteurs réalloués', nombre(disque.smart.secteursRealloues)) : null)));
  facade.append(fiche);
  bouton.setAttribute('aria-expanded', 'true');
  fiche.addEventListener('close', () => {
    fiche.remove();
    bouton.setAttribute('aria-expanded', 'false');
    if (bouton.isConnected) bouton.focus();
  }, { once: true });
  fiche.showModal();
}

// La façade suit l’ordre physique. Une baie peut ouvrir la fiche du relevé correspondant.
function facade(donnees) {
  const { titre, ton: tonFacade, baies } = resumeBaies(donnees);
  const section = el('section', { classe: 'synology-section synology-facade', 'aria-labelledby': 'synology-facade-titre' },
    el('h2', { id: 'synology-facade-titre', texte: 'État des disques' }),
    el('p', { classe: 'synology-facade-etat', 'data-ton': tonFacade, texte: titre }));
  if (!baies.length) return section;
  const disques = new Map((donnees.disques ?? []).filter((d) => Number.isInteger(d?.position)).map((d) => [`Baie ${d.position}`, d]));
  section.append(el('ol', { classe: 'synology-chassis', 'aria-label': 'Baies du NAS' }, ...baies.map((baie) => {
    const infos = [el('strong', { texte: baie.nom }), el('span', { texte: baie.etat }),
      el('span', { texte: baie.temperature, 'aria-label': baie.temperature === '—' ? 'Température inconnue' : null })];
    const disque = disques.get(baie.nom);
    if (!disque) return el('li', { classe: 'synology-tiroir', 'data-ton': baie.ton }, ...infos);
    const bouton = el('button', { type: 'button', classe: 'synology-baie', 'aria-label': baie.nom,
      'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, ...infos);
    bouton.addEventListener('click', () => ouvrirBaie(section, bouton, baie, disque));
    return el('li', { classe: 'synology-tiroir synology-tiroir-interactif', 'data-ton': baie.ton }, bouton);
  })));
  return section;
}

const estService = (section) => /service|paquet|package|application/i.test(section?.titre ?? '');

function vue(donnees, onglet) {
  const mesures = Array.isArray(donnees?.mesures) ? donnees.mesures : [];
  const sections = Array.isArray(donnees?.sections) ? donnees.sections : [];
  const stockage = sections.filter((section) => section?.titre === 'Espace disque' || /^Volume \d+$/.test(section?.titre ?? ''));
  const horsStockage = sections.filter((section) => !stockage.includes(section));
  const deTitre = (section, termes) => termes.some((terme) => terme.test(section?.titre ?? ''));
  const services = horsStockage.filter(estService);
  const reseau = horsStockage.filter((section) => deTitre(section, [/réseau/i, /reseau/i, /interface/i, /connexion/i]));
  const systeme = horsStockage.filter((section) => !services.includes(section) && !reseau.includes(section));
  // Toutes les rubriques d'un onglet ensemble, en listes groupées compactes réparties en colonnes (façon Réglages d'iPadOS).
  const rubriques = (titre, elements) => {
    if (!elements.length) return el('section', { classe: 'synology-section' },
      el('h2', { texte: titre }), el('p', { classe: 'synology-vide', role: 'status', texte: `Aucune donnée ${titre.toLowerCase()} disponible.` }));
    return el('div', { classe: 'synology-grille synology-rubriques' }, ...elements.map(sectionMesures));
  };
  if (onglet === 'Aperçu') return el('div', { classe: 'synology-grille' },
    facade(donnees), resumeApercu(donnees, mesures),
    el('section', { classe: 'synology-section synology-reperes', 'aria-labelledby': 'synology-reperes-titre' },
      el('h2', { id: 'synology-reperes-titre', texte: 'Repères système' }),
      listeMesures(mesures.filter((mesure) => nomMesure(mesure) !== 'RAID').slice(0, 3))));
  if (onglet === 'Système') return rubriques('Système', [
    ...(mesures.length ? [{ titre: 'Mesures du NAS', mesures }] : []), ...systeme,
  ]);
  if (onglet === 'Services') return rubriques('Services', services);
  if (onglet === 'Réseau') return rubriques('Réseau', reseau);
  if (onglet === 'Disques') return el('div', { classe: 'synology-grille' }, vueDisques(donnees));
  if (onglet === 'Stockage') {
    const volumes = Array.isArray(donnees?.volumes) ? donnees.volumes.filter((volume) => volume && typeof volume === 'object') : [];
    return el('div', { classe: 'synology-stockage' },
      el('div', { classe: 'synology-stockage-resume' }, facade(donnees), syntheseVolumes(volumes)),
      vueVolumes(volumes, stockage),
      ...stockage.filter((section) => section.titre === 'Espace disque').map(sectionMesures));
  }
  return el('p', { classe: 'synology-vide', role: 'status', texte: 'Aucune information disponible.' });
}

export async function ouvrirSynology({ source, nom, rubrique, autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  const selectionInitiale = ONGlets.includes(rubrique) ? rubrique : null;
  const dejaOuverte = document.querySelector('.synology-fenetre[open]');
  if (dejaOuverte || restaurerFenetre('synology')) {
    const fenetre = dejaOuverte ?? document.querySelector('.synology-fenetre[open]');
    if (selectionInitiale) fenetre?.dispatchEvent(new CustomEvent('selection-synology', { detail: selectionInitiale }));
    return fenetre;
  }
  // Serveur peut garder son dialogue ouvert et empêcher la restauration de Synology.
  fermerFenetreReduite('synology');
  if (!document.querySelector('link[href="/app/modules/synology/synology.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/synology/synology.css' }));

  const libelle = nom || 'Synology';
  const dialogue = el('dialog', { classe: 'synology-fenetre', 'aria-label': libelle, closedby: 'any' });
  const titre = el('h1', { id: 'synology-titre', texte: libelle });
  const navigation = el('nav', { classe: 'synology-onglets', role: 'tablist', 'aria-label': 'Sections Synology' });
  const contenu = el('main', { id: 'synology-contenu', classe: 'synology-contenu', role: 'tabpanel', tabindex: '0', 'aria-live': 'polite', 'aria-busy': 'true' },
    el('p', { classe: 'synology-vide', role: 'status', texte: 'Lecture des informations du NAS…' }));
  const statut = el('p', { classe: 'synology-statut', role: 'status', 'aria-live': 'polite', hidden: true });
  const boutonActualiser = actionBarre('Actualiser Synology', 'actualiser', null, 'synology-action');
  // Le lien passe par une route privée, qui n'accepte que la cible DSM validée depuis la configuration.
  const lienDsm = el('a', { classe: 'synology-action synology-dsm', href: '/admin/api/prive/synology/dsm',
    target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Ouvrir DSM dans un nouvel onglet', title: 'Ouvrir DSM dans un nouvel onglet' },
    iconeBarre('externe'));
  // Barre d’app commune : croix (mode Fenêtres de bureau) à gauche, titre centré, DSM et actualisation en icônes.
  const barre = equiperBarreApp(el('header', { classe: 'synology-entete' }), { titre,
    debut: [el('button', { type: 'button', classe: 'synology-fermer', 'aria-label': 'Fermer Synology', onclick: () => dialogue.close() }, '×')],
    fin: [lienDsm, boutonActualiser] });
  dialogue.append(barre, el('div', { classe: 'synology-corps' }, navigation, contenu), statut); document.body.append(dialogue);

  let donnees = null, selection = 'Aperçu', revision = 0;
  const boutons = new Map();
  const dispositionEtroite = matchMedia('(max-width: 760px)');
  const orienterOnglets = () => navigation.setAttribute('aria-orientation', dispositionEtroite.matches ? 'horizontal' : 'vertical');
  orienterOnglets();
  dispositionEtroite.addEventListener('change', orienterOnglets);
  function afficher(nom) {
    // Un autre onglet s'ouvre en haut de son contenu ; une actualisation de l'onglet courant garde la position.
    const changement = nom !== selection;
    selection = nom;
    for (const [libelle, bouton] of boutons) {
      const actif = nom === libelle;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    contenu.setAttribute('aria-labelledby', `synology-tab-${nom.toLowerCase().replaceAll(' ', '-')}`);
    if (donnees) { contenu.replaceChildren(vue(donnees, nom)); contenu.setAttribute('aria-busy', 'false'); }
    if (changement) contenu.scrollTop = 0;
  }
  ONGlets.forEach((nom, index) => {
    const id = `synology-tab-${nom.toLowerCase().replaceAll(' ', '-')}`;
    const bouton = el('button', { id, type: 'button', role: 'tab',
      'aria-selected': String(index === 0), tabindex: index ? '-1' : '0' }, picto(nom), nom);
    bouton.addEventListener('click', () => afficher(nom));
    bouton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const proposes = ONGlets.filter((n) => !boutons.get(n).hidden);
      const i = proposes.indexOf(nom);
      const suivant = event.key === 'Home' ? proposes[0] : event.key === 'End' ? proposes.at(-1)
        : proposes[(i + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : proposes.length - 1)) % proposes.length];
      boutons.get(suivant).focus(); afficher(suivant);
    });
    // Le serveur ne relève pas toujours de services : l'onglet n'est proposé qu'avec un contenu (#822).
    bouton.hidden = nom === 'Services';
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
      boutons.get('Services').hidden = !(donnees?.sections ?? []).some(estService);
      if (boutons.get(selection).hidden) selection = 'Aperçu';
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
    revision++;
    dialogue.remove();
  }, { once: true });
  lienDsm.addEventListener('click', (event) => {
    if (!autorise() || document.body.classList.contains('edition')) { event.preventDefault(); return; }
    // Le nouveau contexte reçoit une annonce native via le libellé « dans un nouvel onglet ».
  });
  dialogue.addEventListener('selection-synology', ({ detail }) => {
    if (!autorise() || !boutons.has(detail)) return;
    afficher(detail);
    boutons.get(detail).focus();
  });
  dialogue.showModal();
  if (selectionInitiale) {
    afficher(selectionInitiale);
    boutons.get(selectionInitiale).focus();
  }
  void actualiser();
  return dialogue;
}
