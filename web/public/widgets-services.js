import { surveillerSource } from './rafraichissement.js';
import { el, iconeMono } from './dom.js';
import { mesurePresente } from './mesures-widget.js';

const ETATS = {
  ok: ['vert', 'En service'], attention: ['orange', 'À surveiller'],
  erreur: ['rouge', 'Incident'], perime: ['gris', 'Relevé périmé'], inconnu: ['gris', 'État inconnu'],
};
const dateCourte = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateAffichee = (date) => date ? dateCourte.format(new Date(date)) : '–';
const texteLigne = (balise, texte, classe) => el(balise, { classe: 'riche-texte ' + (classe ?? ''), texte, title: texte });
const message = (texte) => el('p', { classe: 'riche-message', role: 'status' }, texteLigne('span', texte));
const INDISPONIBLE = 'Service indisponible';
const COMPTEURS_SONARR = ['Recherché', 'Manquant', 'En attente', 'Séries'];

function dureeCourte(secondes) {
  if (!Number.isFinite(secondes)) return '–';
  if (secondes >= 86400) return Math.floor(secondes / 86400) + ' j ' + Math.floor(secondes % 86400 / 3600) + ' h';
  if (secondes >= 3600) return Math.floor(secondes / 3600) + ' h ' + Math.floor(secondes % 3600 / 60) + ' min';
  if (secondes >= 60) return Math.ceil(secondes / 60) + ' min';
  return secondes + ' s';
}

function carteRiche(w, { w: largeur, h }, classe, icone, docker) {
  const resume = el('span', { classe: 'resume' });
  const corps = el('div', { classe: 'riche-corps' }, message('Chargement…'));
  const dimensions = (largeur >= 4 ? ' large' : ' petit') + (h >= 4 ? ' haut' : '') + (h >= 6 ? ' enorme' : '');
  const noeud = el('article', { classe: 'carte verre-reflet prive-carte conteneur carte-riche ' + classe + dimensions
    + (docker ? ' avec-mesures-conteneur' : '') },
    el('header', {}, el('h3', {}, icone, texteLigne('span', w.label)), resume, docker?.pastille), docker?.grille, corps);   // CPU, RAM, RX, TX sur la première ligne, puis les valeurs du service
  docker?.suivre(noeud);
  const remplir = (donnees, contenu) => {
    resume.textContent = donnees.demo ? 'démonstration' : '';
    corps.replaceChildren(contenu);
  };
  return { noeud, corps, remplir };
}

function ligne(titre, detail) {
  return el('li', { classe: 'riche-ligne' }, texteLigne('strong', titre), el('span', { classe: 'riche-texte riche-detail', texte: detail, title: detail }));
}

function liste(titre, elements, parPage, vide, creer, pages = true) {
  const contenu = el('ul', { classe: 'riche-liste', 'aria-label': titre || 'Demandes à valider' });
  const section = el('section', { classe: 'riche-section' }, titre ? texteLigne('h4', titre) : null, contenu);
  if (!elements?.length) {
    contenu.remove();
    section.append(message(elements ? vide : INDISPONIBLE));
    return section;
  }
  let page = 0;
  const total = Math.ceil(elements.length / parPage);
  let precedent, suivant, position;
  function afficher() {
    contenu.replaceChildren(...elements.slice(page * parPage, (page + 1) * parPage).map(creer));
    if (precedent) {
      precedent.disabled = page === 0;
      suivant.disabled = page + 1 === total;
      position.textContent = (page + 1) + ' / ' + total;
    }
  }
  if (pages && total > 1) {
    const bouton = (delta, texte, libelle) => el('button', { type: 'button', texte, 'aria-label': libelle + ' · ' + titre,
      onclick: () => { page += delta; afficher(); } });
    precedent = bouton(-1, '‹', 'Page précédente');
    suivant = bouton(1, '›', 'Page suivante');
    position = el('span', { 'aria-live': 'polite' });
    section.append(el('div', { classe: 'riche-pages' }, precedent, position, suivant));
  }
  afficher();
  return section;
}

const tuiles = (mesures, outils, grille) => el('div', { classe: 'metriques metriques-service riche-mesures', 'data-grille': grille },
  mesures.filter(([, valeur]) => grille === 'machine' || mesurePresente(valeur)).map(([libelle, valeur, unite]) => outils.cellule(libelle, outils.formater(valeur, unite), outils.docker ? 12 : undefined)));

function contenuArr(donnees, nom, h, petit, outils, afficherCompteurs) {
  const { sante, file, sorties, compteurs } = donnees;
  const prowlarr = nom === 'prowlarr';
  const mesures = prowlarr ? [['Alertes', sante?.alertes], ['Indexeurs bloqués', sante?.indexeurs]] : compteurs ?? [];
  if (prowlarr) {
    const valeurs = compteurs ?? [['Captures', null], ['Requêtes', null], ['Captures échouées', null], ['Demandes échouées', null]];
    mesures.push(...(petit ? valeurs.slice(2) : valeurs));
  }
  const disponible = mesures.some(([, valeur]) => mesurePresente(valeur));
  const grand = h >= 4 && !prowlarr;
  const grille = prowlarr && !petit ? 'six' : '';
  const resume = afficherCompteurs ? (disponible ? tuiles(mesures, outils, grille) : message(INDISPONIBLE)) : null;
  if (!grand) return resume ?? message(sante?.alertes > 0 ? ETATS.attention[1]
    : disponible || sante?.alertes === 0 ? ETATS.ok[1] : INDISPONIBLE);
  if (!disponible && file == null && sorties == null) return resume ?? message(INDISPONIBLE);
  const parPage = h >= 6 ? 7 : 4;
  const transferer = (e) => ligne(e.titre, [outils.formater(e.progression, '%'), outils.formater(e.debit, 'o/s'), dureeCourte(e.restant)].join(' · '));
  const annoncer = (e) => ligne(e.titre, [dateAffichee(e.date), e.heure, e.detail].filter(Boolean).join(' · '));
  return el('div', { classe: 'riche-empile' }, resume,
    el('div', { classe: 'riche-duo' },
      liste('File en cours', file, parPage, 'Aucun téléchargement', transferer),
      liste('Sorties sur 7 jours', sorties, parPage, 'Aucune sortie cette semaine', annoncer)));
}

// Grand format : seules les demandes qui tiennent entièrement sont montrées, sans pagination ni défilement (#565, règle de la DA) ;
// le compteur « À valider » donne le total. Le calcul est refait quand la carte change de taille.
function garderLignesEntieres(liste) {
  const ajuster = () => {
    if (!liste.isConnected) return;
    const lignes = [...liste.children];
    for (const l of lignes) l.hidden = false;
    const bas = liste.getBoundingClientRect().bottom + 1;
    for (const l of lignes.slice(1)) if (l.getBoundingClientRect().bottom > bas) l.hidden = true;
  };
  const planifier = () => requestAnimationFrame(ajuster);
  if (typeof ResizeObserver === 'function') new ResizeObserver(planifier).observe(liste);
  planifier();
}

function contenuSeerr({ compteurs, demandes }, h, petit, outils) {
  if (!compteurs || (Object.values(compteurs).every((v) => v == null) && demandes == null)) return message(INDISPONIBLE);
  if (petit) return tuiles([['À valider', compteurs.attente]], outils, 'compteur');
  const compte = tuiles([['À valider', compteurs.attente], ['En cours', compteurs.cours],
    ['Disponibles', compteurs.disponibles], ['Problèmes', compteurs.problemes]], outils);
  // Format moyen : les quatre compteurs seulement. Sous les mesures du conteneur, les demandes y étaient écrasées et débordaient
  // de la carte (#564) ; elles restent au grand format. (Le message « Aucune demande à valider » avait déjà été retiré du moyen
  // à la demande du propriétaire, 25 novembre 2026.)
  if (h < 4) return el('div', { classe: 'riche-empile riche-seerr' }, compte);
  const creer = ({ titre, demandeur, date }) => ligne(titre, [demandeur || 'Demandeur inconnu', dateAffichee(date)].join(' · '));
  const section = liste('Demandes à valider', demandes, 20, 'Aucune demande à valider', creer, false);
  const lignes = section.querySelector('.riche-liste');
  if (lignes) garderLignesEntieres(lignes);
  return el('div', { classe: 'riche-empile riche-seerr' }, compte, section);
}

export function carteServiceRiche(w, it, outils, exemple) {
  const nom = w.config.service, petit = it.w < 4;
  const sonarr = nom === 'sonarr';
  const compteursSonarr = sonarr && !petit;
  const carte = carteRiche(w, it, 'carte-service-riche' + (sonarr ? ' carte-sonarr' : ''), outils.icone, outils.docker);
  const afficherCompteurs = nom === 'prowlarr' || it.w === 4 && it.h === 2;
  const afficher = (donnees) => {
    if (compteursSonarr) {
      const mesures = new Map(donnees.compteurs ?? []);
      carte.remplir(donnees, mesures.size ? tuiles(COMPTEURS_SONARR.map((libelle) => [libelle, mesures.get(libelle)]), outils)
        : message(INDISPONIBLE));
    } else {
      carte.remplir(donnees, nom === 'seerr' ? contenuSeerr(donnees, it.h, petit, outils)
        : contenuArr(donnees, nom, it.h, petit, outils, afficherCompteurs));
    }
  };
  if (exemple) { afficher(exemple); return carte.noeud; }
  const format = (sonarr || (nom === 'seerr' ? petit : it.h < 4)) ? 'compact' : 'complet';
  async function maj(lire) {
    if (carte.corps.matches(':focus-within')) return;
    try { afficher(await lire()); }
    catch {
      if (compteursSonarr) afficher({});
      else carte.remplir({}, message(INDISPONIBLE));
    }
  }
  surveillerSource(carte.noeud, '/admin/api/prive/service-riche/' + nom + '?format=' + format, maj);
  return carte.noeud;
}

// Statut d'un tunnel Cloudflare, renvoyé en anglais par le service (#569) ; une valeur inconnue reste affichée telle quelle.
const STATUTS = { healthy: 'Sain', degraded: 'Dégradé', down: 'Hors service', inactive: 'Inactif' };
export const statutEnFrancais = (valeur) => (typeof valeur === 'string' && STATUTS[valeur.trim().toLowerCase()]) || valeur;

export function carteServiceMoyen(w, it, outils, exemple) {
  const service = w.config.service;
  const carte = carteRiche(w, it, 'carte-service-moyen', outils.icone, outils.docker);
  // Une tuile qui ne tient pas en entier dans la carte est masquée plutôt que coupée (Gluetun en 4 × 2 : « Pays » et « Port ouvert »
  // sortaient du widget, signalé le 25 novembre 2026).
  let grille = null;
  const ajuster = () => {
    if (!grille?.isConnected) return;
    const r = carte.noeud.getBoundingClientRect();
    const zoom = carte.noeud.offsetHeight ? r.height / carte.noeud.offsetHeight : 1;   // la page peut être réduite
    const bas = r.bottom - parseFloat(getComputedStyle(carte.noeud).paddingBottom) * zoom + 1;
    const tuilesDeLaGrille = [...grille.children];
    for (const t of tuilesDeLaGrille) t.hidden = false;
    for (const t of tuilesDeLaGrille.slice(1)) if (t.getBoundingClientRect().bottom > bas) t.hidden = true;
  };
  const planifierAjustement = () => requestAnimationFrame(ajuster);
  if (typeof ResizeObserver === 'function') new ResizeObserver(planifierAjustement).observe(carte.noeud);
  const afficher = (donnees) => {
    if (service === 'cloudflared' && donnees.demo && !exemple) {
      grille = null;
      carte.remplir({}, message('API Cloudflare à configurer'));
      return;
    }
    // Gluetun : « Port ouvert » n'est plus affiché (demande du propriétaire, 25 novembre 2026) ; le serveur continue de le fournir.
    // Cloudflare : « Connexions » n'est plus affiché non plus (demande du propriétaire, 25 novembre 2026).
    const vpnMoyen = service === 'gluetun' && it.h <= 2;
    const mesures = vpnMoyen ? ['Pays', 'IP publique'].flatMap(libelle => donnees.valeurs.filter(mesure => mesure.libelle === libelle))
      : donnees.valeurs;
    const valeurs = mesures.filter(({ libelle }) => !(service === 'gluetun' && libelle === 'Port ouvert')
      && !(/^cloudflared?$/.test(service) && libelle === 'Connexions'))
      .map(({ libelle, valeur, unite }) => [libelle, libelle === 'Statut' ? statutEnFrancais(valeur) : valeur, unite]);
    if (service === 'qbittorrent') {
      const { ratio, restant } = donnees.transfert ?? {};
      valeurs.push(['Ratio', !mesurePresente(ratio) ? null : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(ratio)],
        ['Temps restant', dureeCourte(restant)]);
    }
    grille = tuiles(valeurs, outils, service === 'qbittorrent' ? 'six' : 'vpn');
    carte.remplir(donnees, grille);
    planifierAjustement();
  };
  if (exemple) { afficher(exemple); return carte.noeud; }
  async function maj(lire) {
    try { afficher(await lire()); }
    catch { carte.remplir({}, message(INDISPONIBLE)); }
  }
  surveillerSource(carte.noeud, '/admin/api/prive/service/' + service, maj);
  return carte.noeud;
}

function contenuMachine(machine, courbe, h, outils) {
  const { nom, etat, cpu, memoire, disque, temperature, duree } = machine;
  const [couleur, libelle] = ETATS[etat] ?? ETATS.inconnu;
  const enTete = el('h4', {}, el('i', { classe: 'pastille ' + couleur, role: 'img', title: libelle, 'aria-label': libelle }), texteLigne('span', nom));
  const mesures = tuiles([['CPU', cpu, '%'], ['RAM', memoire, '%'], ['Disque', disque, '%'], ['Temp.', temperature, '°C'],
    ['Actif', dureeCourte(duree)]], outils, 'machine');
  const section = el('section', { classe: 'riche-machine' }, el('div', { classe: 'riche-machine-ligne' }, enTete, mesures));
  if (h < 4) return section;
  if (!courbe?.points.some(({ valeurs }) => valeurs.some(Number.isFinite))) {
    section.append(message('Collecte en cours'));
    return section;
  }
  const legende = el('div', { classe: 'machines-legende' }, courbe.series.map(({ nom: serie, unite }, index) => {
    const valeurs = courbe.points.map((p) => p.valeurs[index]).filter(Number.isFinite);
    const min = Math.min(...valeurs), max = Math.max(...valeurs);
    const moyenne = valeurs.reduce((a, b) => a + b, 0) / valeurs.length;
    const texte = h >= 6 && valeurs.length
      ? serie + ' · ' + [min, moyenne, max].map((v) => outils.formater(v, unite)).join(' / ') : serie;
    return texteLigne('span', texte, 'stats-ligne-bulle ' + outils.couleur(index));
  }));
  section.append(outils.graphe({ ...courbe, ratio: h >= 6 ? 3.5 : 5 }, nom + ' · 24 h'), legende);
  return section;
}

export function carteMachines(w, it, outils, exemple) {
  const carte = carteRiche(w, it, '', iconeMono('activite'));
  carte.noeud.classList.add('carte-machines');
  const afficher = (donnees) => carte.remplir(donnees, el('div', { classe: 'riches-machines' },
    donnees.machines.map((machine) => contenuMachine(machine, donnees.courbes?.[machine.id], it.h, outils))));
  if (exemple) { afficher(exemple); return carte.noeud; }
  async function maj(lire) {
    try { afficher(await lire()); }
    catch { carte.remplir({}, message(INDISPONIBLE)); }
  }
  surveillerSource(carte.noeud, '/admin/api/prive/machines?format=' + (it.h >= 4 ? 'complet' : 'compact'), maj);
  return carte.noeud;
}
