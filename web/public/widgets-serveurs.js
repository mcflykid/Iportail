import { lireSource, surveillerSource } from './rafraichissement.js';
import { el, svg } from './dom.js';
import { chiffreHeros, etat, listeBarres, miniCourbe } from './visualisation.js';
import { NOMS_SERVEURS, varianteWidget } from './widgets-variantes.js';
import { SEUILS_VOLUME } from './seuils.js';
import { chargerFeuille } from './feuilles.js';
import { widgetDuModule } from './modules-apps.js';

const ETATS = { ok: 'Normal', attention: 'À surveiller', erreur: 'En défaut', vide: 'Vide' };
const PICTOS = {
  synology: 'M3 5h18v14H3z M7 8v8m3-8v8m4-8v8m3-8v8',
  freebox: 'M4 17 12 5l8 12H4z M10 14h4',
};
const mesure = (libelle, valeur, unite) => ({ libelle, valeur, unite });
const connue = ({ valeur }) => typeof valeur === 'number' ? Number.isFinite(valeur)
  : typeof valeur === 'string' && valeur !== '' && valeur !== '—';
const choix = (data, ...noms) => noms.flatMap((nom) => (data.mesures ?? []).filter((m) => m.libelle === nom));
const section = (data, titre) => data.sections?.find((s) => s.titre === titre)?.mesures ?? [];
const etatConnu = (etat) => Object.hasOwn(ETATS, etat) ? ETATS[etat] : null;
const formatDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

function mesures(lignes, formater, titre) {
  const lignesConnues = lignes.filter((m) => connue(m) && (m.unite !== 'date' || Number.isFinite(+new Date(m.valeur))));
  if (!lignesConnues.length) return null;
  return el('section', { classe: 'serveur-bloc' },
    titre ? el('h4', { texte: titre }) : null,
    el('dl', { classe: 'serveur-mesures' }, lignesConnues.map(({ libelle, valeur, unite, etat }) => {
      const texte = unite === 'date' ? formatDate.format(new Date(valeur)) : formater(valeur, unite);
      // Info-bulle courte : une ligne de station Wi-Fi dépassait 60 caractères et sortait du widget (audit du 25/11/2026).
      const infobulle = (libelle + ' · ' + texte).length > 48 ? (libelle + ' · ' + texte).slice(0, 47) + '…' : libelle + ' · ' + texte;
      return el('div', { title: infobulle, 'data-statut': etat },
        el('dt', { texte: libelle }), el('dd', { texte }));
    })));
}

// Idées 2 et 3 de la planche (choix du propriétaire, 1er décembre 2026) : une barre de capacité par volume, toutes alignées,
// le pourcentage écrit, et la couleur d’état avec son mot à partir de 80 % (à surveiller) puis 90 % (critique).
// Le grand format ajoute les valeurs exactes, l’état, le RAID et la reconstruction de chaque volume.
// Niveau du socle tiré de l’état d’un volume (forme + mot) : sert quand sa taille est inconnue.
const NIVEAUX_VOLUME = { ok: 'ok', attention: 'attention', erreur: 'critique' };
function occupation(volumes, formater, compact) {
  // Tous les volumes restent affichés : un volume en panne dont DSM ne donne plus les tailles est justement celui à signaler.
  const lignes = (volumes ?? []).filter(Boolean).map((v) => {
    const connu = Number.isFinite(v.utilise) && v.total > 0;
    const ratio = connu ? Math.min(1, Math.max(0, v.utilise / v.total)) : null;
    return { v, nom: v.nom ?? 'Volume ' + v.position, ratio, texte: connu ? Math.round(ratio * 100) + ' %' : null };
  });
  if (!lignes.length) return null;
  const sansTaille = ({ v, nom }) => etat(NIVEAUX_VOLUME[v.etat] ?? 'neutre', [nom, etatConnu(v.etat) ?? 'État inconnu', 'taille inconnue'].join(' · '));
  const mesurees = lignes.filter((l) => l.ratio !== null);
  if (compact) {
    return el('section', { classe: 'serveur-bloc serveur-volumes' },
      mesurees.length ? listeBarres(mesurees, { seuils: SEUILS_VOLUME }) : null,
      ...lignes.filter((l) => l.ratio === null).map(sansTaille));
  }
  return el('section', { classe: 'serveur-bloc serveur-volumes' }, lignes.map(({ v, ...ligne }) => {
    const reconstruction = v.reconstruction === true ? 'En cours'
      : Number.isFinite(v.reconstruction) ? formater(v.reconstruction, '%') : null;
    const details = mesures([mesure('État', etatConnu(v.etat)), mesure('RAID', v.raid), mesure('Reconstruction', reconstruction)], formater);
    if (ligne.ratio === null) return el('div', { classe: 'serveur-volume', 'data-statut': v.etat }, sansTaille({ v, nom: ligne.nom }), details);
    const espace = [formater(v.utilise, 'o') + ' utilisés sur ' + formater(v.total, 'o'),
      Number.isFinite(v.libre) ? formater(v.libre, 'o') + ' libres' : null].filter(Boolean).join(' · ');
    return el('div', { classe: 'serveur-volume', 'data-statut': v.etat },
      listeBarres([ligne], { seuils: SEUILS_VOLUME }), el('p', { classe: 'viz-texte', texte: espace, title: espace }), details);
  }));
}

// RAID en forme + mot (idée 7, 1er décembre 2026) : « ✓ RAID normal », « ! RAID en reconstruction », « × RAID dégradé ».
const RAID = { ok: ['ok', 'RAID normal'], attention: ['attention', 'RAID en reconstruction'], erreur: ['critique', 'RAID dégradé'] };
function etatRaid(data) {
  const raid = choix(data, 'RAID').find(connue);
  if (!raid) return null;
  const [niveau, mot] = RAID[raid.etat] ?? ['neutre', 'RAID : ' + raid.valeur];
  return etat(niveau, mot);
}

function chassis(disques, formater, selection) {
  if (!disques?.some((d) => d.position >= 1 && d.position <= 8)) return null;
  disques = disques.filter((d) => d.position >= 1 && d.position <= 8);
  const contenu = el('div', { classe: 'serveur-baie-detail', role: 'region', 'aria-label': 'Détail de la baie' });
  const grille = el('div', { classe: 'serveur-baies', role: 'group', 'aria-label': 'Huit baies du Synology' });
  function selectionner(d) {
    selection.baie = d.position;
    for (const b of grille.querySelectorAll('button')) b.setAttribute('aria-pressed', String(Number(b.dataset.baie) === d.position));
    const smart = d.smart;
    const bloc = mesures([
      mesure('État', etatConnu(d.etat)), mesure('Température', d.temperature, '°C'),
      mesure('SMART', etatConnu(smart?.etat)), mesure('Vie restante', smart?.vieRestante, '%'),
      mesure('Heures', smart?.heures, 'h'), mesure('Secteurs réalloués', smart?.secteursRealloues),
    ], formater);
    contenu.replaceChildren(el('h4', { texte: 'Baie ' + d.position, title: d.modele || null }),
      d.modele ? el('p', { texte: d.modele, title: d.modele }) : null,
      bloc ?? el('p', { texte: 'Aucun relevé pour cette baie' }));
  }
  const baies = new Map(disques.map((d) => [d.position, d]));
  for (let position = 1; position <= 8; position++) {
    const d = baies.get(position);
    const etat = etatConnu(d?.etat);
    const temp = Number.isFinite(d?.temperature) ? formater(d.temperature, '°C') : null;
    const titre = ['Baie ' + position, d && (d.modele || 'Modèle non communiqué'), etat, temp].filter(Boolean).join(' · ');
    grille.append(d ? el('button', { type: 'button', 'data-baie': position, 'data-statut': d.etat, 'aria-label': titre,
      title: titre, onclick: () => selectionner(d) }, el('span', { texte: position }), temp ? el('b', { texte: temp }) : null,
      etat ? el('small', { texte: etat }) : null)
      : el('span', { 'aria-label': titre + ' · Aucun relevé', title: titre + ' · Aucun relevé', texte: position }));
  }
  selectionner(baies.get(selection.baie) ?? disques[0]);
  return el('section', { classe: 'serveur-chassis' }, grille, contenu);
}

function courbe(historique, titre, fin, dureeMs, formater) {
  const debut = fin - dureeMs;
  const points = historique?.points?.filter((p) => p.date >= debut && p.date <= fin).slice(-360) ?? [];
  const traces = (historique?.series ?? []).flatMap(({ nom, unite }, i) => {
    const valeurs = points.map((p) => p.valeurs[i]).filter(Number.isFinite);
    return valeurs.length ? [{ nom, unite, i, valeurs }] : [];
  });
  if (!traces.length) return null;
  const valeurs = traces.flatMap((s) => s.valeurs);
  const min = traces[0].unite === '°C' || traces[0].unite === 'tr/min' ? Math.min(...valeurs) : Math.min(0, ...valeurs);
  const amplitude = Math.max(1, Math.max(...valeurs) - min);
  const liste = traces.map(({ nom, unite, valeurs, i }) => {
    const dernier = formater(valeurs.at(-1), unite);
    const minimum = formater(Math.min(...valeurs), unite), maximum = formater(Math.max(...valeurs), unite);
    const moyenne = formater(valeurs.reduce((a, b) => a + b, 0) / valeurs.length, unite);
    const detail = `${nom} · dernier relevé ${dernier} · min. ${minimum} · moy. ${moyenne} · max. ${maximum}`;
    let suite = false;
    const segments = [], isoles = [];
    for (const [j, { date, valeurs: ligne }] of points.entries()) {
      if (!Number.isFinite(ligne[i])) { suite = false; continue; }
      const x = 2 + 236 * (date - debut) / dureeMs;
      const y = 46 - 42 * (ligne[i] - min) / amplitude;
      segments.push((suite ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1));
      if (!suite && !Number.isFinite(points[j + 1]?.valeurs[i])) isoles.push(svg('circle', { cx: x, cy: y, r: 1.8 }));
      suite = true;
    }
    const couleur = i % 4;
    return { dessin: svg('g', { 'data-trace': couleur }, svg('path', { d: segments.join(' '), 'vector-effect': 'non-scaling-stroke' }), ...isoles),
      // Pas d'info-bulle du navigateur (title) : elle répétait toutes les valeurs, débordait du widget et masquait la courbe
      // (retour du propriétaire, 25/11/2026). Le détail reste lu par les lecteurs d'écran (sr-only) ; la valeur utile est déjà affichée.
      legende: el('li', { 'data-trace': couleur }, el('span', { texte: nom }), el('b', { texte: dernier }),
        el('span', { classe: 'sr-only', texte: detail })) };
  });
  return el('section', { classe: 'serveur-courbe' }, el('h4', { texte: titre }),
    svg('svg', { viewBox: '0 0 240 50', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      ...[16, 32, 48].map((y) => svg('line', { x1: 0, x2: 240, y1: y, y2: y })),
      ...liste.map((s) => s.dessin)),
    el('ul', {}, liste.map((s) => s.legende)));
}

const DEBITS_FREEBOX = ['Descendant', 'Montant'];

async function lireHistorique(variante) {
  if (variante !== 'freebox-debits') return null;
  const d = await lireSource('/admin/api/prive/service/freebox').catch(() => null);
  if (d && !d.demo) {
    const natif = d.valeurs?.find((m) => m.libelle === 'Historique des débits')?.valeur;
    if (Array.isArray(natif) && natif.length) return { series: DEBITS_FREEBOX.map((nom) => ({ nom, unite: 'o/s' })), points: natif };
    if (d.historique?.points?.length) return d.historique;
  }
  const secours = await lireSource('/admin/api/prive/supervision/freebox?fenetre=24h').catch(() => null);
  if (!secours || secours.demo) return null;
  return { series: secours.series.map(({ nom }) => ({ nom, unite: 'o/s' })), points: secours.points.map(({ date, valeurs }) =>
    ({ date, valeurs: valeurs.map((v, i) => Number.isFinite(v) && secours.series[i]?.unite === 'kB/s' ? v * 1000 : v) })) };
}

function apercu(machine) {
  const maintenant = Date.now();
  const freebox = machine === 'freebox';
  const temperatures = freebox ? ['CP maître', 'CPU AP', 'CP esclave', 'Sonde 1', 'Sonde 2', 'Sonde 3']
    .map((nom, i) => mesure(nom, [58, 49, 55, 41, 38, 43][i], '°C')) : [];
  const volumes = [{ position: 1, total: 21e12, utilise: 19.37e12, libre: 1.63e12, etat: 'attention', raid: 'RAID 6', reconstruction: 36 }];
  return {
    mesures: freebox ? [mesure('Débit ↓', 3_700_000, 'o/s'), mesure('Débit ↑', 420_000, 'o/s'),
      mesure('Manqués', 2), mesure('Démarrage', maintenant - 3 * 86_400_000, 'date')]
      : [mesure('Processeur', 25, '%'), mesure('RAM', 48, '%'), mesure('Temp. NAS', 43, '°C'),
        mesure('Charge 5m', 0.34), mesure('En service', 180_000, 's'), mesure('Démarrage', maintenant - 180_000_000, 'date'),
        mesure('RAID', 'Dégradé')],
    sections: [
      { titre: 'Températures', mesures: temperatures },
      { titre: 'Ventilation', mesures: [mesure('Ventilo 1', 980, 'tr/min'), mesure('Ventilo 2', 1120, 'tr/min')] },
      { titre: 'Réseau', mesures: [mesure('Réception', 3_700_000, 'o/s'), mesure('Émission', 420_000, 'o/s')] },
      { titre: 'Disque', mesures: [mesure('Espace libre', 720e9, 'o'), mesure('Libre', 36, '%'), mesure('Temp. HDD', 38, '°C')] },
      { titre: 'Appareils', mesures: [mesure('En ligne', 11), mesure('Wi-Fi', 7), mesure('Ethernet', 4)] },
      { titre: 'Conseiller de sécurité', mesures: [mesure('État', 'À surveiller'), mesure('Alertes', 2), mesure('Score', 70, '%')] },
      { titre: 'Mises à jour DSM', mesures: [mesure('État', 'Disponible'), mesure('Version', 'DSM 7.1.1')] },
    ],
    volumes,
    disques: Array.from({ length: freebox ? 1 : 8 }, (_, i) => ({
      position: i + 1, modele: freebox ? '' : 'Disque SATA', etat: i === 2 ? 'attention' : 'ok',
      temperature: 33 + i, ...(!freebox && i === 0 ? { smart: { etat: 'ok', vieRestante: 95 } } : {}),
    })),
  };
}

function historiqueApercu(variante, fin) {
  if (variante !== 'freebox-debits') return null;
  return { series: DEBITS_FREEBOX.map((nom) => ({ nom, unite: 'o/s' })),
    points: Array.from({ length: 73 }, (_, i) => ({ date: fin - (72 - i) * 50_000,
      valeurs: [3_500_000 + 1_200_000 * Math.sin(i), 550_000 + 290_000 * Math.cos(i / 2)] })) };
}

// Petits formats : une section qui ne tient pas en entier dans la carte est masquée plutôt que coupée à mi-hauteur
// (un bout de titre dépassait en bas de la carte, signalé le 25 novembre 2026 ; le détail complet est dans le grand format).
export function masquerDebordement(corps) {
  const ajuster = () => {
    if (!corps.isConnected) return;
    const bas = corps.getBoundingClientRect().bottom + 1;
    const sections = [...corps.children];
    for (const s of sections) s.hidden = false;
    for (const s of sections.slice(1)) if (s.getBoundingClientRect().bottom > bas) s.hidden = true;
  };
  const planifier = () => requestAnimationFrame(ajuster);
  if (typeof ResizeObserver === 'function') new ResizeObserver(planifier).observe(corps);
  if (typeof MutationObserver === 'function') new MutationObserver(planifier).observe(corps, { childList: true });
  planifier();
}

// Le disque de la Freebox se confondrait avec ceux du serveur ou du NAS : son libellé nomme toujours sa source.
export function stockageFreebox(d) {
  const libelles = { 'Libre (o)': 'Espace libre', 'Temp. HDD': 'Disque Freebox', État: 'Disque Freebox' };
  const stockage = section(d, 'Disque').filter(connue).map((m) => ({ ...m, libelle: libelles[m.libelle] ?? m.libelle }));
  const thermometres = stockage.some((m) => m.unite === '°C') ? []
    : (d.disques ?? []).map((disque) => mesure(d.disques.length === 1 ? 'Disque Freebox' : 'Disque Freebox ' + disque.position, disque.temperature, '°C'));
  return { stockage, thermometres };
}

export function carteVarianteServeur(w, it, formater) {
  const { machine, variante } = w.config;
  const modele = varianteWidget(w.type, variante);
  const compact = it.w === 2, grand = it.h >= 4;
  if (compact && variante === 'freebox-appareils') {
    const feuille = widgetDuModule(machine)?.feuille;
    if (feuille) void chargerFeuille(feuille).catch(() => {});
  }
  const format = compact ? 'petit' : it.w >= 6 ? 'large' : grand ? 'grand' : 'moyen';
  const libelle = w.label === modele.nom
    // En 2×2 seul le nom de la variante s’affiche ; l’infobulle et le nom accessible gardent la machine.
    ? (compact ? [w.label, NOMS_SERVEURS[machine]] : [NOMS_SERVEURS[machine], w.label]).join(' · ')
    : w.label;
  const message = el('p', { classe: 'serveur-message', role: 'status', texte: 'Chargement…' });
  const corps = el('div', { classe: 'serveur-corps', tabindex: 0, role: 'region', 'aria-label': libelle,
    onclick: (e) => e.stopPropagation() });
  if (format === 'petit' || format === 'moyen') masquerDebordement(corps);
  const carte = el('article', { classe: 'carte verre-reflet prive-carte conteneur serveur-variante', 'data-machine': machine,
    'data-variante': variante, 'data-format': format },
  el('header', {}, el('h3', {},
    svg('svg', { class: 'ctr-icone', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'aria-hidden': 'true' },
      svg('path', { d: PICTOS[machine], 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
    el('span', { texte: compact && libelle !== w.label ? w.label : libelle, title: libelle }))), corps, message);
  const selection = {};
  let precedent;

  function afficher(d, historique, maintenant) {
    const bloc = (lignes, titre) => mesures(lignes, formater, titre);
    const groupe = (titre) => bloc(section(d, titre), titre);
    const fenetre = variante === 'freebox-debits' && !grand ? 5 : 60;
    const courbes = (titre) => courbe(historique, titre + (fenetre === 5 ? ' · 5 min' : ' · 1 h'), maintenant, fenetre * 60_000, formater);
    const systeme = (temp) => choix(d, 'Processeur', 'RAM', temp, 'RAID', 'En service', 'Démarrage')
      .map((m) => ({ ...m, libelle: ({ Processeur: 'CPU', 'Temp. CPU': 'Temp. CPU', 'Temp. NAS': 'Temp. NAS', 'En service': 'Depuis' })[m.libelle] ?? m.libelle }));
    const fbx = d.complements ?? {};
    const fibre = fbx.fibre ?? {};
    const firmware = fbx.systeme ?? {};
    const player = (p, i) => bloc([
      mesure('État', p.etat), mesure('Source', p.source), mesure('Volume', p.volume, '%'),
    ], fbx.players.length === 1 ? 'Player' : 'Player ' + (i + 1));
    const radios = (fbx.bornes ?? []).map((borne, i) => {
      const radio = bloc([
        mesure('Appareils', borne.total),
        ...(!grand ? [] : (borne.stations ?? []).map((s, index) => mesure(s.nom ?? 'Appareil ' + (index + 1), [
          Number.isFinite(s.signal) ? s.signal + ' dBm' : null,
          Number.isFinite(s.descendant) ? '↓ ' + formater(s.descendant, 'o/s') : null,
          Number.isFinite(s.montant) ? '↑ ' + formater(s.montant, 'o/s') : null,
        ].filter(Boolean).join(' · ')))),
      ], 'Wi-Fi ' + borne.bande + ' GHz · borne ' + (i + 1));
      radio?.classList.add('serveur-radio-freebox');
      return radio;
    });
    const ports = (fbx.ports ?? []).map((p) => mesure('Port ' + p.numero,
      p.lien === false ? 'Inactif' : Number.isFinite(p.vitesse) ? p.vitesse + ' Mbit/s' : p.lien === true ? 'Actif' : null));
    let contenu;
    switch (variante) {
      case 'synology-resume': {
        const lignes = systeme('Temp. NAS').filter((m) => m.libelle !== 'RAID');
        contenu = grand ? [etatRaid(d), bloc(lignes.slice(0, 4), 'Système'), bloc(lignes.slice(4), 'Fonctionnement')] : [etatRaid(d), bloc(lignes)];
        break;
      }
      case 'synology-volumes':
        contenu = [etatRaid(d), occupation(d.volumes, formater, !grand)];
        break;
      case 'synology-disques':
        contenu = [chassis(d.disques, formater, selection)];
        break;
      case 'synology-sante':
        contenu = [groupe('Conseiller de sécurité'), groupe('Mises à jour DSM')];
        break;
      case 'freebox-debits': {
        if (!grand) {
          // Idée 1 (choix du propriétaire, 1er décembre 2026) : les deux débits en grand, chacun avec sa courbe (même échelle),
          // et l’état de la fibre en forme + mot. Le grand format garde le détail ci-dessous.
          // La courbe couvre les 5 dernières minutes de l’historique (fenêtre du petit et du moyen format) et le grand chiffre
          // en est le dernier relevé : une seule source pour les deux. Sans historique, le relevé instantané du serveur.
          const debits = choix(d, 'Débit ↓', 'Débit ↑');
          const tous = Array.isArray(historique?.points) ? historique.points.filter((p) => Number.isFinite(p?.date)) : [];
          const fin = tous.length ? Math.max(...tous.map((p) => p.date)) : 0;
          const points = tous.filter((p) => p.date >= fin - fenetre * 60_000);
          const valeursDe = (i) => points.map((p) => p.valeurs?.[i]);
          const toutes = [0, 1].flatMap(valeursDe).filter(Number.isFinite);
          const bas = Math.min(0, ...toutes), haut = Math.max(1, ...toutes);
          const dernier = (i) => valeursDe(i).filter(Number.isFinite).at(-1);
          const valeur = (i) => Number.isFinite(dernier(i)) ? formater(dernier(i), 'o/s')
            : debits[i] ? formater(debits[i].valeur, debits[i].unite) : '—';
          contenu = [el('div', { classe: 'viz-duo' }, ['↓ Descendant', '↑ Montant'].map((nom, i) => el('div', { classe: 'viz-chiffre' },
            chiffreHeros(valeur(i), nom, compact ? { court: nom.slice(0, 1) } : {}),
            points.length ? miniCourbe(valeursDe(i), { libelle: nom.slice(2) + ' · ' + fenetre + ' min', unite: 'o/s', formater, min: bas, max: haut, largeur: 160, hauteur: compact ? 16 : 30 }) : null))),   // 2 × 2 : courbes basses, l’état de la fibre reste visible
          fibre.signal === true ? etat('ok', 'Fibre : signal présent') : fibre.signal === false ? etat('critique', 'Fibre : signal coupé') : null];
          break;
        }
        contenu = [bloc([...choix(d, 'Débit ↓', 'Débit ↑'),
          mesure('Fibre', fibre.signal === true ? 'Présent' : fibre.signal === false ? 'Coupé' : null)]),
        courbes('Trafic')];   // plus de « Puissance optique » : elle chevauchait la courbe (demande du propriétaire, 25 novembre 2026)
        break;
      }
      case 'freebox-thermique': {
        const systeme = bloc([
          mesure('Freebox OS', firmware.firmware), mesure('Depuis', firmware.duree, 's'),
          mesure('Mise à jour', firmware.miseAJour === true ? 'Disponible' : firmware.miseAJour === false ? 'À jour' : null),
        ], 'Système');
        systeme?.classList.add('serveur-systeme-freebox');
        contenu = [groupe('Températures'), groupe('Ventilation'), grand ? systeme : null];
        break;
      }
      case 'freebox-stockage': {
        const { stockage, thermometres } = stockageFreebox(d);
        const appels = choix(d, 'Manqués', 'Démarrage').map((m) => m.libelle === 'Manqués' ? { ...m, libelle: 'Appels manqués' } : m);
        const recents = (fbx.appels ?? []).map((a) => mesure(
          Number.isFinite(a.date) ? formatDate.format(a.date * 1000) : 'Appel', [a.type, a.nom, a.numero].filter(Boolean).join(' · ')));
        // Idée 2 (1er décembre 2026) : l’occupation du disque en barre de capacité, l’espace libre écrit à côté.
        const libre = stockage.find((m) => m.libelle === 'Libre' && m.unite === '%' && Number.isFinite(m.valeur));
        const espaceLibre = stockage.find((m) => m.libelle === 'Espace libre');
        const occupe = libre ? Math.min(1, Math.max(0, 1 - libre.valeur / 100)) : null;
        const disque = libre ? el('section', { classe: 'serveur-bloc serveur-disque' }, grand ? el('h4', { texte: 'Disque Freebox' }) : null,
          listeBarres([{ nom: 'Disque Freebox', ratio: occupe, texte: Math.round(occupe * 100) + ' %' }], { seuils: SEUILS_VOLUME }),
          el('p', { classe: 'viz-texte', texte: [Math.round(libre.valeur) + ' % libres', espaceLibre ? formater(espaceLibre.valeur, 'o') : null].filter(Boolean).join(' · ') })) : null;
        const autres = stockage.filter((m) => m !== libre && m !== espaceLibre);
        contenu = [disque, bloc([...autres, ...thermometres], grand && !disque ? 'Disque Freebox' : null), bloc(appels, grand ? 'Téléphonie et système' : null),
          bloc(recents, 'Appels récents')];
        break;
      }
      case 'freebox-appareils': {
        const lignes = section(d, 'Appareils').map((m) => ({ ...m, libelle: m.libelle === 'Non classé' ? 'Accès inconnu' : m.libelle }));
        // Petit et Moyen : l'essentiel seulement (nombre d'appareils, une ligne par borne Wi-Fi). Le détail des stations, des players et des ports
        // est réservé au Grand : avec les vraies données, il faisait défiler la carte (audit du 25/11/2026).
        if (!grand) {
          contenu = [bloc(lignes), compact ? null : bloc((fbx.bornes ?? []).map((borne, i) => mesure(borne.bande + ' GHz · borne ' + (i + 1), borne.total)), 'Wi-Fi')];
          break;
        }
        const enLigne = lignes.find((m) => m.libelle === 'En ligne');
        const repartition = lignes.filter((m) => m !== enLigne && connue(m));
        contenu = [bloc(enLigne ? [enLigne] : []), repartition.length ? el('section', { classe: 'serveur-bloc' },
          el('h4', { texte: 'Types de connexion' }),
          el('ul', { classe: 'serveur-repartition' }, repartition.map(({ libelle, valeur }) =>
            el('li', {}, el('span', { texte: libelle }), el('b', { texte: formater(valeur) }),
              enLigne?.valeur > 0 ? el('meter', { min: 0, max: enLigne.valeur, value: valeur, 'aria-label': libelle }) : null)))) : null,
          ...radios, ...(fbx.players ?? []).map(player), bloc(ports, 'Ports Ethernet')];
        break;
      }
    }
    const visible = contenu.filter((bloc) => bloc?.childElementCount);
    const baieActive = corps.contains(document.activeElement) ? document.activeElement.dataset.baie : null;
    const scroll = corps.scrollTop;
    corps.replaceChildren(...visible);
    corps.scrollTop = scroll;
    if (baieActive) corps.querySelector(`button[data-baie="${baieActive}"]`)?.focus({ preventScroll: true });
    message.hidden = visible.length > 0;
    message.textContent = visible.length ? '' : compact ? 'Aucun relevé' : 'Aucun relevé disponible';
  }

  if (it.apercu) {
    const maintenant = Date.now();
    afficher(apercu(machine), historiqueApercu(variante, maintenant), maintenant);
  } else {
    const chemin = '/admin/api/prive/serveur/' + machine;
    const maj = async (lire) => {
      try {
        const [d, historique] = await Promise.all([lire(), lireHistorique(variante)]);
        const maintenant = Date.now();
        const donnees = d.demo ? {} : d;
        const signature = JSON.stringify([donnees, historique]);
        if (signature !== precedent) afficher(donnees, d.demo ? null : historique, maintenant);
        precedent = signature;
      } catch {
        precedent = undefined;
        corps.replaceChildren();
        message.hidden = false;
        message.textContent = 'Indisponible';
      }
    };
    if (it.rafraichir !== false) surveillerSource(carte, chemin, maj);
    else void maj(() => lireSource(chemin));
  }
  return carte;
}
