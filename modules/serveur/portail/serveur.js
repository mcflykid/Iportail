import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { equiperBarreApp } from '/app/barre-app.js';
import { api } from '/app/connexion.js';
import { el, svg } from '/app/dom.js';
import { duree } from '/app/durees.js';
import { creerVueCapteurs } from './serveur-capteurs.js';
import { creerPageSante } from './serveur-smart.js';
import { TON_SMART, causesSmart, lireSmart, phraseSmart, resume } from './smart-modele.js';
import { AIDE_VOLUMES, SEUILS_JAUGE, activite, debit, degres, lireServeur, octets, pct, rubriques, sante, tonJauge } from './serveur-modele.js';

const HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Paris' });
const JOUR = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

// Pictogrammes propres à iPortail.
const ICONES = {
  serveur: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h4M12 17h4',
  processeur: 'M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  memoire: 'M3 8h18v8H3zM7 8v8M11 8v8M15 8v8M19 8v8M5 16v3M9 16v3M13 16v3M17 16v3',
  temperature: 'M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0zM12 9v7',
  stockage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  reseau: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  reception: 'M12 4v14M6 12l6 6 6-6M5 21h14',
  emission: 'M12 20V6M6 12l6-6 6 6M5 3h14',
  ventilateur: 'M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 10.5C12 6 13.5 3.5 16 4.5c2 .8 1 4-3 5.5M13.5 12c4.5 0 7 2 6 4.5-.8 2-4 1-5.5-3M12 13.5c0 4.5-1.5 7-4 6-2-.8-1-4 3-5.5M10.5 12C6 12 3.5 10 4.5 7.5c.8-2 4-1 5.5 3',
  actualiser: 'M20 11a8 8 0 1 0-2.3 6.1M20 4v7h-7',
  retour: 'M15 5l-7 7 7 7',
  suite: 'M9 5l7 7-7 7',
  alerte: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  ok: 'M5 12.500l4.500 4.500L19 7.500',
  horloge: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  sante: 'M3 12h4l2-5 4 10 2-5h6',
};
const icone = (nom, classe = '') => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: 'srv-icone ' + classe },
  svg('path', { d: ICONES[nom] }));

// La CSP interdit l’attribut style : la largeur d’une jauge passe par une variable CSS posée via le CSSOM.
function niveau(noeud, valeur) {
  if (valeur !== null) noeud.style.setProperty('--niveau', Math.min(100, Math.max(0, valeur)) + '%');
  return noeud;
}

const TONS = { ok: 'En bon état', attention: 'À surveiller', erreur: 'En défaut', inconnu: 'État inconnu' };
const pastille = (ton, libelle = TONS[ton]) => el('span', { classe: 'srv-pastille', 'data-ton': ton }, el('i', { 'aria-hidden': 'true' }), el('span', { texte: libelle }));

// Jauge en pourcentage : valeur, barre colorée par le seuil, légende de l’unité.
function jauge(valeur) {
  return niveau(el('div', { classe: 'srv-jauge', 'data-ton': tonJauge(valeur), role: 'img',
    'aria-label': valeur === null ? 'Non disponible' : pct(valeur) }, el('i')), valeur);
}

function groupe(titre, id, contenu, aide) {
  return el('section', { classe: 'srv-groupe', 'aria-labelledby': 'srv-' + id },
    el('h2', { id: 'srv-' + id, texte: titre }), aide ? el('p', { classe: 'srv-aide', texte: aide }) : null, contenu);
}
const indisponible = (texte) => el('p', { classe: 'srv-indisponible', texte });
// Un modèle abrégé se déplie au toucher ou au clavier ; l’état survit à l’actualisation (#819).
const modelesDeplies = new Set();
function modele(cle, texte) {
  const bouton = el('button', { type: 'button', classe: 'srv-modele', texte, title: texte, 'data-cle': cle,
    'aria-expanded': String(modelesDeplies.has(cle)) });
  bouton.addEventListener('click', () => {
    const deplie = !modelesDeplies.delete(cle);
    if (deplie) modelesDeplies.add(cle);
    bouton.setAttribute('aria-expanded', String(deplie));
  });
  return el('small', {}, bouton);
}
const ligneInfo = (nom, valeur, aide, precision) => el('div', { classe: 'srv-info' },
  el('dt', {}, nom, precision || null),
  el('dd', {}, valeur === null || valeur === undefined ? el('span', { classe: 'srv-nd', texte: 'Non disponible' }) : valeur, aide ? el('small', { texte: aide }) : null));

function listeMesures(nom, balise, classe, lignes) {
  const liste = el(balise, { classe }, lignes);
  // Les inventaires de taille courante s'affichent entièrement. Seuls les inventaires longs ont leur propre défilement.
  return lignes.length < 16 ? liste : el('div', { classe: 'srv-inventaire-long', role: 'region',
    'aria-label': nom, 'data-cle': 'inventaire-' + nom, tabindex: '0' }, liste);
}

export async function ouvrirApp({ autorise = () => document.body.classList.contains('session-ouverte'), source } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('serveur')) return document.querySelector('dialog.serveur-fenetre[open]');
  if (!document.querySelector('link[href="/app/modules/serveur/serveur.css"]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/serveur/serveur.css' }));
  }

  // Pas de croix : on quitte par la barre d’accueil du portail. ‹ ne sert qu’à revenir à l’Aperçu après un détail.
  const retourBouton = el('button', { type: 'button', classe: 'srv-retour', hidden: true, 'aria-label': 'Retour à l’aperçu du serveur' },
    icone('retour'), el('span', { texte: 'Aperçu' }));
  const titre = el('h1', { classe: 'srv-titre', texte: 'Serveur', tabindex: '-1' });
  const actualiser = el('button', { type: 'button', classe: 'srv-actualiser', 'aria-label': 'Actualiser le serveur' }, icone('actualiser'));
  const barre = equiperBarreApp(el('header', { classe: 'srv-barre' }), { debut: [retourBouton], titre, fin: [actualiser] });
  const onglets = el('div', { classe: 'srv-onglets', role: 'tablist', 'aria-label': 'Rubriques du serveur' });
  const lecture = el('p', { classe: 'srv-lecture' });
  const zone = el('div', { classe: 'srv-zone' });
  const corps = el('main', { classe: 'srv-corps', tabindex: '-1', 'aria-busy': 'true' }, onglets, lecture, zone);
  const annonce = el('p', { classe: 'srv-invisible', role: 'status', 'aria-live': 'polite' });
  const dialogue = el('dialog', { classe: 'serveur-fenetre', 'aria-label': 'Serveur', 'data-vue': 'chargement' }, barre, corps, annonce);

  let smart = lireSmart(null);
  let vue = 'chargement', donnees = null, rubrique = 'apercu', origineDetail = false, declencheur = null, lu = null, generation = 0, minuterie;
  const boutons = new Map();
  const capteurs = creerVueCapteurs(dialogue);

  function synchroniserOnglets(liste) {
    boutons.clear();
    onglets.replaceChildren(...liste.map(({ id, libelle }) => {
      const b = el('button', { type: 'button', role: 'tab', classe: 'srv-onglet', 'data-rubrique': id,
        'aria-selected': String(id === rubrique), tabindex: id === rubrique ? '0' : '-1' }, icone({ apercu: 'serveur', systeme: 'processeur', stockage: 'stockage', reseau: 'reseau', materiel: 'ventilateur', sante: 'sante' }[id]),
      el('span', { texte: libelle }));
      b.addEventListener('click', () => choisir(id));
      b.addEventListener('keydown', (e) => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const i = liste.findIndex((r) => r.id === id);
        const n = e.key === 'Home' ? 0 : e.key === 'End' ? liste.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : liste.length - 1)) % liste.length;
        choisir(liste[n].id, true);
      });
      boutons.set(id, b);
      return b;
    }));
  }

  // ----- Rubriques -----
  const tuile = ({ nom, symbole, valeur, aide, jaugeValeur, cible, ton }) => {
    const contenu = [
      el('span', { classe: 'srv-tuile-tete' }, icone(symbole), el('span', { texte: nom })),
      el('strong', { texte: valeur ?? 'Non disponible', 'data-nd': String(valeur === null || valeur === undefined) }),
      jaugeValeur !== undefined ? jauge(jaugeValeur) : null,
      aide ? el('small', { texte: aide }) : null,
    ];
    if (!cible) return el('div', { classe: 'srv-tuile', 'data-ton': ton ?? 'inconnu' }, contenu);
    const b = el('button', { type: 'button', classe: 'srv-tuile srv-tuile-lien', 'data-ton': ton ?? 'inconnu', 'data-cle': 'tuile-' + nom,
      'aria-label': nom + ' : ' + (valeur ?? 'non disponible') + '. Voir le détail.' }, contenu, icone('suite', 'srv-chevron'));
    b.addEventListener('click', () => { origineDetail = true; declencheur = b.dataset.cle; choisir(cible, false, b.dataset.cle); });
    return b;
  };

  // Rubriques du relevé serveur, plus la santé SMART quand l'option est active (#753).
  const listeRubriques = (s) => [...rubriques(s), ...(smart.disponible ? [{ id: 'sante', libelle: 'Santé des disques' }] : [])];
  // Les disques à surveiller selon SMART s'ajoutent aux causes de l'aperçu.
  function etatGlobal(s) {
    const etat = sante(s), causes = [...etat.causes, ...causesSmart(smart)];
    if (causes.length === etat.causes.length) return etat;
    const ton = causes.some((c) => c.ton === 'erreur') ? 'erreur' : 'attention';
    return { ton, titre: ton === 'erreur' ? 'Anomalie détectée' : 'À surveiller', causes };
  }

  function pageApercu(s) {
    const etat = etatGlobal(s);
    const plein = s.volumes.filter((v) => v.occupation !== null).sort((a, b) => b.occupation - a.occupation)[0];
    const synthese = el('section', { classe: 'srv-synthese', 'data-ton': etat.ton, 'aria-label': 'État du serveur' },
      el('span', { classe: 'srv-synthese-icone', 'aria-hidden': 'true' }, icone(etat.ton === 'ok' ? 'ok' : 'alerte')),
      el('div', {}, el('h2', { texte: etat.titre, tabindex: '-1' }),
        etat.causes.length
          ? el('ul', { classe: 'srv-causes' }, etat.causes.slice(0, 4).map((c) => el('li', {},
            c.rubrique && listeRubriques(s).some((r) => r.id === c.rubrique)
              ? el('button', { type: 'button', classe: 'srv-cause', 'data-cle': 'cause-' + c.id,
                onclick: () => { origineDetail = true; declencheur = 'cause-' + c.id; choisir(c.rubrique, false, declencheur); }, texte: c.texte })
              : c.texte)))
          : el('p', { texte: etat.ton === 'inconnu' ? 'Le serveur ne remonte aucune mesure exploitable pour le moment.' : 'Aucune anomalie signalée par les relevés disponibles.' })),
      s.demo ? el('span', { classe: 'srv-demo', texte: 'Démonstration' }) : null);
    // Ce qui tourne d'abord, en quatre mesures alignées ; température et stockage ensuite.
    const enCours = el('div', { classe: 'srv-tuiles srv-activite', role: 'group', 'aria-label': 'Ce qui tourne' }, activite(s).map(tuile));
    const tuiles = el('div', { classe: 'srv-tuiles srv-annexe' },
      tuile({ nom: 'Température', symbole: 'temperature', valeur: degres(s.temperature.valeur), ton: s.temperature.etat, cible: 'systeme',
        aide: s.temperature.valeur === null ? 'Sonde processeur non remontée' : TONS[s.temperature.etat] }),
      tuile({ nom: 'Stockage', symbole: 'stockage', valeur: plein ? pct(plein.occupation) : s.raid?.libelle ?? null,
        jaugeValeur: plein?.occupation, cible: s.volumes.length || s.raid ? 'stockage' : undefined,
        aide: plein ? plein.nom + ' · le plus rempli' : s.raid?.libelle ? 'RAID' : s.volumesManquent ? 'Volumes non montés : voir Stockage' : null,
        ton: s.raid?.etat }),
      smart.disponible ? tuile({ nom: 'Santé des disques', symbole: 'sante', ton: TON_SMART[resume(smart).pire], cible: 'sante',
        valeur: smart.disques.length ? resume(smart).ok + ' / ' + smart.disques.length : null, aide: phraseSmart(smart) }) : null);
    const depuis = s.enService !== null ? 'En service depuis ' + duree(s.enService) + (s.demarrage ? ' · démarré le ' + JOUR.format(new Date(s.demarrage)) : '')
      : null;
    return [synthese, enCours, tuiles, depuis ? el('p', { classe: 'srv-depuis' }, icone('horloge'), depuis) : null,
      el('p', { classe: 'srv-aide srv-legende', texte: 'Jauges : orange à partir de ' + SEUILS_JAUGE.attention + ' %, rouge à partir de ' + SEUILS_JAUGE.critique + ' %. Valeurs instantanées, sans historique.' })];
  }

  function pageSysteme(s) {
    return [
      groupe('Processeur et mémoire', 'sys-charge', el('div', { classe: 'srv-tuiles' },
        tuile({ nom: 'Processeur', symbole: 'processeur', valeur: pct(s.cpu), jaugeValeur: s.cpu, aide: 'Occupation actuelle' }),
        tuile({ nom: 'Mémoire', symbole: 'memoire', valeur: pct(s.ram), jaugeValeur: s.ram, aide: 'Part de la RAM utilisée' })),
      'Pourcentages du temps de calcul et de la mémoire vive. Orange dès ' + SEUILS_JAUGE.attention + ' %, rouge dès ' + SEUILS_JAUGE.critique + ' %.'),
      groupe('Température et charge', 'sys-temp', el('dl', { classe: 'srv-infos' },
        ligneInfo('Température du processeur', degres(s.temperature.valeur), s.temperature.valeur === null ? 'Sonde non remontée' : TONS[s.temperature.etat]),
        ligneInfo('Charge moyenne sur 5 min', s.charge === null ? null : NOMBRE.format(s.charge), 'Nombre moyen de tâches en attente de calcul')), null),
      groupe('Disponibilité', 'sys-dispo', el('dl', { classe: 'srv-infos' },
        ligneInfo('En service depuis', duree(s.enService)),
        ligneInfo('Dernier démarrage', s.demarrage ? JOUR.format(new Date(s.demarrage)) : null)), null),
    ];
  }

  function pageStockage(s) {
    const volumes = s.volumes.length ? listeMesures('Volumes', 'ul', 'srv-liste', s.volumes.map((v) => el('li', { classe: 'srv-volume', 'data-ton': tonJauge(v.occupation) },
      el('div', { classe: 'srv-volume-tete' }, el('strong', { texte: v.nom }), el('span', { texte: pct(v.occupation) ?? 'Occupation inconnue' })),
      jauge(v.occupation),
      el('small', { texte: v.total !== null ? (octets(v.utilise) ?? '—') + ' utilisés sur ' + octets(v.total) + (v.libre !== null ? ' · ' + octets(v.libre) + ' libres' : '') : 'Capacité non remontée' }))))
      : indisponible(s.volumesManquent ? AIDE_VOLUMES : 'Aucun volume remonté par le serveur.');
    const raid = s.raidManque ? indisponible(s.raidManque) : s.raid ? el('dl', { classe: 'srv-infos' }, el('div', { classe: 'srv-info' }, el('dt', { texte: 'Grappe RAID' }),
      el('dd', {}, pastille(s.raid.etat, s.raid.libelle ?? TONS[s.raid.etat]),
        s.reconstruction !== null ? el('small', { texte: 'Reconstruction : ' + pct(s.reconstruction) }) : null))) : indisponible('État RAID non remonté.');
    const disques = s.disques.length ? listeMesures('Disques', 'ul', 'srv-liste', s.disques.map((d) => el('li', { classe: 'srv-disque', 'data-ton': d.etat },
      icone('stockage'), el('div', {}, el('strong', { texte: 'Disque ' + d.position }), d.modele ? modele('modele-' + d.position, d.modele) : el('small', { texte: 'Modèle non remonté' })),
      el('span', { classe: 'srv-disque-temp', texte: degres(d.temperature) ?? 'Température inconnue' }),
      pastille(d.etat)))) : indisponible('Aucun disque remonté par le serveur.');
    return [
      groupe('RAID', 'sto-raid', raid),
      groupe('Volumes', 'sto-vol', volumes, 'Occupation en pourcentage de la capacité (1 Go = 1 000 Mo).'),
      groupe('Disques', 'sto-dis', disques, 'L’état d’un disque vient de sa température et de ses seuils.'),
    ];
  }

  function pageReseau(s) {
    return [groupe('Débit de l’interface', 'res', el('div', { classe: 'srv-tuiles' },
      tuile({ nom: 'Réception', symbole: 'reseau', valeur: debit(s.reception), aide: 'Octets reçus par seconde' }),
      tuile({ nom: 'Émission', symbole: 'reseau', valeur: debit(s.emission), aide: 'Octets émis par seconde' })),
    'Débit instantané de l’interface du serveur (1 Mo/s = 8 Mbit/s).')];
  }

  function pageMateriel(s) {
    const temperatures = s.disques.filter((d) => d.temperature !== null);
    return [
      !s.demo && groupe('Températures par capteur', 'mat-capteurs', capteurs.noeud),
      groupe('Températures des disques', 'mat-temp', temperatures.length ? listeMesures('Températures des disques', 'dl', 'srv-infos',
        temperatures.map((d) => ligneInfo('Disque ' + d.position, degres(d.temperature), TONS[d.etat], d.modele && modele('sonde-' + d.position, d.modele)))) : indisponible('Aucune sonde de disque remontée.')),
      groupe('Ventilation', 'mat-vent', s.ventilation.length ? listeMesures('Ventilation', 'dl', 'srv-infos',
        s.ventilation.map((v) => ligneInfo(v.nom, v.rpm + ' tr/min'))) : indisponible('Aucun ventilateur lisible sur ce serveur.')),
    ];
  }

  const pageSante = creerPageSante({ groupe, pastille, ligneInfo, indisponible, icone });
  const PAGES = { apercu: pageApercu, systeme: pageSysteme, stockage: pageStockage, reseau: pageReseau, materiel: pageMateriel,
    sante: () => pageSante(smart) };

  // ----- États sans données -----
  function carte({ symbole, titre: t, texte: contenu, bouton }) {
    return el('section', { classe: 'srv-etat', 'aria-labelledby': 'srv-etat-titre' }, icone(symbole),
      el('h2', { id: 'srv-etat-titre', texte: t, tabindex: '-1' }), el('p', { texte: contenu }), bouton ?? null);
  }
  function pageErreur() {
    const reessayer = el('button', { type: 'button', classe: 'srv-primaire', onclick: () => void charger(), texte: 'Réessayer' });
    if (vue === 'expiree') return carte({ symbole: 'alerte', titre: 'Session expirée', texte: 'Reconnectez-vous au portail pour relire l’état du serveur.' });
    if (vue === 'non-configure') return carte({ symbole: 'serveur', titre: 'Supervision non configurée',
      texte: 'La lecture du serveur n’est pas activée sur cette installation. Les valeurs affichées ailleurs sont des données de démonstration.' });
    return carte({ symbole: 'alerte', titre: 'Serveur injoignable', texte: 'La lecture a échoué. Vérifiez le serveur puis réessayez.', bouton: reessayer });
  }

  function rendre(focus) {
    const actif = document.activeElement;
    const dedans = zone.contains(actif) || onglets.contains(actif);
    const cle = zone.contains(actif) ? actif.dataset?.cle : null;
    const defilement = corps.scrollTop;
    const positions = new Map();
    if (!focus) for (const inventaire of zone.querySelectorAll('.srv-inventaire-long')) {
      positions.set(inventaire.dataset.cle, inventaire.scrollTop);
    }
    const s = donnees ? lireServeur(donnees) : null;
    dialogue.dataset.vue = vue;
    corps.setAttribute('aria-busy', String(vue === 'chargement'));
    if (!s) {
      capteurs.suivre(false);
      onglets.hidden = true; lecture.hidden = true; retourBouton.hidden = true;
      zone.replaceChildren(vue === 'chargement' ? el('p', { classe: 'srv-indisponible', texte: 'Lecture du serveur…' }) : pageErreur());
      if (focus === 'titre' || dedans) (zone.querySelector('h2') ?? titre).focus({ preventScroll: true });
      return;
    }
    const liste = listeRubriques(s);
    if (!liste.some((r) => r.id === rubrique)) rubrique = 'apercu';
    onglets.hidden = false; lecture.hidden = false;
    synchroniserOnglets(liste);
    retourBouton.hidden = !(origineDetail && rubrique !== 'apercu');
    titre.textContent = s.nom;
    zone.dataset.rubrique = rubrique;
    zone.replaceChildren(...[].concat(PAGES[rubrique](s)).filter(Boolean));
    capteurs.suivre(rubrique === 'materiel' && !s.demo);
    lecture.textContent = [lu ? 'Lu à ' + HEURE.format(lu) : null,
      vue === 'perime' ? 'Dernière lecture conservée : le serveur ne répond plus' : null, s.demo ? 'Données de démonstration' : null].filter(Boolean).join(' · ');
    lecture.dataset.ton = vue === 'perime' ? 'attention' : 'info';
    // Sur téléphone la rangée défile : la rubrique active doit rester visible.
    boutons.get(rubrique)?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
    if (focus === 'onglet') boutons.get(rubrique)?.focus({ preventScroll: true });
    else if (focus === 'titre') titre.focus({ preventScroll: true });
    else if (focus === 'declencheur') (zone.querySelector('[data-cle="' + declencheur + '"]') ?? titre).focus({ preventScroll: true });
    else if (focus === 'detail') (zone.querySelector('h2[tabindex]') ?? titre).focus({ preventScroll: true });
    else if (dedans) {
      const cible = cle && zone.querySelector('[data-cle="' + cle + '"]:not(:disabled)');
      (cible || onglets.contains(actif) && boutons.get(actif.dataset.rubrique) || zone.querySelector('h2[tabindex]') || titre).focus({ preventScroll: true });
    }
    corps.scrollTop = focus ? 0 : defilement;
    if (positions.size) for (const inventaire of zone.querySelectorAll('.srv-inventaire-long')) {
      inventaire.scrollTop = positions.get(inventaire.dataset.cle) ?? 0;
    }
    // Retour d'un détail : la tuile qui l'avait ouvert reprend le focus et revient dans la zone visible.
    if (focus === 'declencheur' && zone.contains(document.activeElement)) document.activeElement.scrollIntoView?.({ block: 'nearest' });
  }

  function choisir(id, deplacerFocus = false, depuisCle = null) {
    if (id === rubrique && !depuisCle) return;
    if (!depuisCle) origineDetail = false;
    rubrique = id;
    rendre(deplacerFocus ? 'onglet' : depuisCle ? 'detail' : 'onglet');
  }
  // Le retour rend le focus à la tuile qui avait ouvert le détail.
  retourBouton.addEventListener('click', () => { origineDetail = false; rubrique = 'apercu'; rendre(declencheur ? 'declencheur' : 'titre'); });
  dialogue.addEventListener('keydown', (e) => {
    if (e.altKey && e.key === 'ArrowLeft' && !retourBouton.hidden) { e.preventDefault(); retourBouton.click(); }
  });

  // ----- Chargement : la dernière lecture réussie est conservée si une actualisation échoue -----
  async function charger({ silencieux = false } = {}) {
    const revision = ++generation;
    if (!silencieux) { actualiser.disabled = true; annonce.textContent = 'Actualisation…'; }
    // La santé SMART est lue à part : son absence ou son échec ne bloque jamais le relevé du serveur.
    const [r, rs] = await Promise.all([api('prive/serveur/nexus'), api('prive/smart')]);
    if (revision !== generation || !dialogue.isConnected) return;
    if (rs.ok) smart = lireSmart(rs.donnees);
    if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
    actualiser.disabled = false;
    if (r.ok && r.donnees && typeof r.donnees === 'object') {
      donnees = r.donnees; lu = new Date(); vue = 'ok'; annonce.textContent = silencieux ? '' : 'Serveur actualisé.';
    } else if (donnees) {
      vue = 'perime'; annonce.textContent = 'Actualisation impossible. La dernière lecture est conservée.';
    } else {
      vue = r.statut === 401 ? 'expiree' : r.statut === 404 ? 'non-configure' : 'erreur'; annonce.textContent = '';
    }
    rendre();
  }
  actualiser.addEventListener('click', () => void charger());

  document.body.append(dialogue);
  dialogue.addEventListener('close', () => { generation++; clearInterval(minuterie); capteurs.suivre(false); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id: 'serveur', titre: 'Serveur', systeme: 'serveur', privee: true, autorise, source });
  dialogue.showModal();
  rendre('titre');
  void charger();
  // Le serveur met ses relevés en cache 15 s : une relecture discrète par minute suffit tant que l’app est visible.
  minuterie = setInterval(() => { if (document.visibilityState === 'visible' && vue === 'ok') void charger({ silencieux: true }); }, 60_000);
  return dialogue;
}
