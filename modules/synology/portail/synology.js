import { equiperFenetre, fermerFenetreReduite, restaurerFenetre, actionBarre, equiperBarreApp, iconeBarre, el, jsonGet, svg, duree, SEUILS_VOLUME, bandeau, carte, creerHistoriqueMachine, creerOnglets, creerPeriodesActivite, disques, etatAppareil, feuilleMachine, ligne, lignes, ouvrirFiche, point, tuileCourbe, vide, volume } from '/app/socle.js';
import { capaciteVolumes, disquesDuChassis, etatBaie, formaterDebit, resumeBaies } from './synology-facade.js';

const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Paris' });
const JOUR = 24 * 60 * 60_000;
const PAS_HISTORIQUE = 5 * 60_000;
const SERIES_ACTIVITE = ['cpu', 'ram', 'reception', 'emission', 'temperature'];
const nomMesure = (mesure) => typeof mesure?.libelle === 'string' ? mesure.libelle : '';
const texte = (valeur, repli = '—') => typeof valeur === 'string' && valeur.trim() ? valeur : repli;
const nombre = (valeur, unite = '') => Number.isFinite(valeur)
  ? `${nombreFrancais.format(valeur)}${unite}` : '—';

// Pastille d'état : la teinte accompagne toujours le texte (jamais la couleur seule). Seuls les états connus sont teintés.
const TONS = [[/^(normal|ok|bon|à jour|actif|healthy|sain)$/i, 'ok'], [/^(dégradé|degrade|attention|avertissement|warning|reconstruction|à surveiller)$/i, 'alerte'],
  [/^(critique|crashed|erreur|échec|defaillant|défaillant|panne|en défaut)$/i, 'erreur']];
const ton = (valeur) => TONS.find(([motif]) => motif.test(String(valeur).trim()))?.[1] ?? null;


// Pictogrammes des onglets (visibles sur téléphone) : traits propres à Iportail.
const RUBRIQUES = [
  ['apercu', 'Aperçu', 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z'],
  ['activite', 'Activité', 'M3 12h4l2-5 4 10 2-5h6'],
  ['stockage', 'Stockage', 'M5 6c0-1.7 3-3 7-3s7 1.3 7 3-3 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3 3 7 3s7-1.3 7-3'],
  ['systeme', 'Système', 'M6 6h12v12H6zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4'],
];
const picto = (d) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d }));

function valeurMesure(mesure) {
  const { valeur, unite } = mesure;
  if (valeur == null) return '—';
  if (unite === 's') return duree(valeur) ?? '—';
  if (unite === 'o/s') return formaterDebit(valeur);
  if (unite === 'date' && Number.isFinite(valeur)) return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(valeur));
  return `${typeof valeur === 'number' ? nombre(valeur) : texte(String(valeur))}${unite ? ` ${unite}` : ''}`;
}
// La teinte accompagne toujours le mot : seuls les états connus portent un point.
const valeurTeintee = (v) => ton(v) ? point(ton(v), v) : v;
const lignesMesures = (mesures) => {
  const liste = (Array.isArray(mesures) ? mesures : []).filter((m) => m && typeof m === 'object');
  return liste.length ? lignes(...liste.map((m) => ligne(nomMesure(m), valeurTeintee(valeurMesure(m))))) : vide('Aucune mesure disponible.');
};

function formaterOctets(valeur) {
  if (!Number.isFinite(valeur) || valeur < 0) return '—';
  const unites = ['o', 'Kio', 'Mio', 'Gio', 'Tio', 'Pio'];
  let taille = valeur, unite = 0;
  while (taille >= 1024 && unite < unites.length - 1) { taille /= 1024; unite++; }
  return `${nombre(taille)} ${unites[unite]}`;
}
const partVolume = (v) => v?.total > 0 && Number.isFinite(v.utilise) && v.utilise >= 0 ? Math.min(1, v.utilise / v.total) : null;
// Volume au-delà d'un seuil de remplissage : le mot et le pourcentage accompagnent toujours la couleur.
function remplissage(v) {
  const part = partVolume(v);
  if (part === null || part < SEUILS_VOLUME.attention) return null;
  const critique = part >= SEUILS_VOLUME.critique;
  return { ton: critique ? 'erreur' : 'attention', texte: `${critique ? 'Presque plein' : 'Bientôt plein'} : ${Math.round(part * 100)} %` };
}

// Ce que la réponse du NAS contient, rangé une fois pour les quatre rubriques.
function lireNas(donnees) {
  const mesures = (Array.isArray(donnees?.mesures) ? donnees.mesures : []).filter(Boolean);
  const sections = (Array.isArray(donnees?.sections) ? donnees.sections : []).filter(Boolean);
  const stockage = sections.filter((s) => s.titre === 'Espace disque' || /^Volume \d+$/.test(s.titre ?? ''));
  const reseau = sections.filter((s) => /réseau|reseau|interface|connexion/i.test(s.titre ?? ''));
  const services = sections.filter((s) => /service|paquet|package|application|sécurité|mises à jour/i.test(s.titre ?? ''));
  const mesure = (nom) => [...mesures, ...sections.filter((s) => !reseau.includes(s)).flatMap((s) => s.mesures ?? [])].find((m) => nomMesure(m) === nom)?.valeur;
  const fini = (v) => Number.isFinite(v) ? v : null;
  // Le « bond » additionne déjà ses ports : le compter avec eux doublerait le débit.
  const bond = reseau.filter((s) => /bond/i.test(s.titre));
  const debit = (nom) => {
    const valeurs = (bond.length ? bond : reseau).map((s) => s.mesures?.find((m) => nomMesure(m) === nom)?.valeur).filter(Number.isFinite);
    return valeurs.length ? valeurs.reduce((a, b) => a + b, 0) : null;
  };
  const volumes = (Array.isArray(donnees?.volumes) ? donnees.volumes : []).filter((v) => v && typeof v === 'object')
    .map((v, i) => ({ ...v, nom: `Volume ${texte(String(v.position ?? i + 1))}` }));
  return {
    mesures, sections, stockage, reseau, services, volumes,
    raid: texte(mesures.find((m) => nomMesure(m) === 'RAID')?.valeur, ''),
    cpu: fini(mesure('Processeur')), ram: fini(mesure('RAM')), temperature: fini(mesure('Temp. NAS') ?? mesure('Temp. CPU')),
    reception: debit('Réception'), emission: debit('Émission'),
  };
}

function etatGlobal(donnees, nas) {
  const facade = resumeBaies(donnees);
  const causes = [];
  if (['erreur', 'alerte'].includes(facade.ton)) causes.push({ id: 'disques', ton: facade.ton, texte: facade.titre, rubrique: 'stockage' });
  const tonRaid = ton(nas.raid);
  const occupation = /reconstruction/i.test(nas.raid) ? 'Protection des données en cours de reconstruction' : null;
  if (!occupation && ['erreur', 'alerte'].includes(tonRaid)) {
    causes.push({ id: 'raid', ton: tonRaid, texte: 'Protection des données à vérifier', rubrique: 'stockage' });
  }
  for (const v of nas.volumes) {
    const alerte = remplissage(v);
    if (alerte) causes.push({ id: v.nom, ton: alerte.ton, texte: `${v.nom} · ${alerte.texte}`, rubrique: 'stockage' });
  }
  return etatAppareil({ repond: true, causes, occupation });
}

function ficheBaie(dialogue, baie, disque) {
  const attache = Number.isInteger(disque.volume) && disque.volume > 0 ? `Volume ${disque.volume}` : 'Non communiqué';
  const verification = texte(disque.verification?.etat, '');
  const date = disque.verification?.date;
  const age = Number.isFinite(date) && date > 0 && date <= Date.now()
    ? new Intl.RelativeTimeFormat('fr', { numeric: 'auto' }).format(-Math.floor((Date.now() - date) / 86_400_000), 'day') : null;
  ouvrirFiche(dialogue, baie.nom, [lignes(ligne('État', point(baie.ton, baie.etat)), ligne('Température', baie.temperature),
    ligne('Modèle', texte(disque.modele, 'Non communiqué')), ligne('Volume associé', attache),
    verification ? ligne('Vérification', verification) : null, verification && age ? ligne('Dernière vérification', age) : null,
    ...disque.smart ? [ligne('SMART', etatBaie(disque.smart.etat).libelle), ligne('Vie restante', nombre(disque.smart.vieRestante, ' %')),
      ligne('Heures', nombre(disque.smart.heures, ' h')), ligne('Secteurs réalloués', nombre(disque.smart.secteursRealloues))] : [])]);
}

function ficheVolume(dialogue, v, sections) {
  const autres = (sections.find((s) => s.titre === v.nom)?.mesures ?? [])
    .filter((m) => !['État', 'Utilisé', 'Libre', 'Capacité', 'Occupation'].includes(nomMesure(m)));
  const etat = etatBaie(v.etat), part = partVolume(v);
  ouvrirFiche(dialogue, v.nom, [lignes(ligne('État', point(etat.ton, etat.ton ? etat.libelle : texte(v.etat, etat.libelle))),
    ligne('Capacité', formaterOctets(v.total)), ligne('Utilisé', formaterOctets(v.utilise)), ligne('Disponible', formaterOctets(v.libre)),
    ligne('Occupation', part === null ? '—' : nombre(100 * part, ' %'))), autres.length ? lignesMesures(autres) : null]);
}

const carteVolumes = (dialogue, nas) => carte('vm-moitie', 'Volumes', nas.volumes.length
  ? el('div', { classe: 'vm-volumes' }, nas.volumes.map((v) => {
    const part = partVolume(v), alerte = remplissage(v);
    return volume({ nom: v.nom, part, seuils: SEUILS_VOLUME, occupation: part === null ? 'Occupation inconnue' : `${Math.round(100 * part)} %`,
      detail: alerte?.texte ?? `${formaterOctets(v.utilise)} utilisé · ${formaterOctets(v.libre)} disponible`, action: () => ficheVolume(dialogue, v, nas.stockage) });
  })) : vide('Aucun détail de volume disponible.'));

function tuilesActivite(nas, historique, aller, messageVide, periodes) {
  const tuile = (nom, cle, formater, max) => {
    const mesure = nas[cle];
    return tuileCourbe({ nom, valeur: mesure == null ? null : formater(mesure), max, messageVide,
      ...(periodes ? periodes.courbe(cle, historique, PAS_HISTORIQUE) : { points: historique.lire(cle), pas: PAS_HISTORIQUE }),
      action: aller && mesure != null ? () => aller('activite') : null, classe: aller ? '' : 'vm-grande vm-moitie' });
  };
  const pourcent = (v) => nombre(v, ' %');
  return [
    tuile('Processeur', 'cpu', pourcent, 100),
    tuile('Mémoire', 'ram', pourcent, 100),
    tuile('Réception', 'reception', formaterDebit),
    ...aller ? [] : [tuile('Émission', 'emission', formaterDebit)],
  ];
}

function tuileTemperature(temperature, historique, aller, messageVide) {
  return tuileCourbe({ nom: 'Température', valeur: temperature == null ? null : nombre(temperature, ' °C'),
    points: historique.lire('temperature'), pas: PAS_HISTORIQUE, messageVide, action: aller && temperature != null ? () => aller('systeme') : null });
}

function pages(dialogue, donnees, historique, aller, messageVide, periodes) {
  const nas = lireNas(donnees);
  return {
    apercu: () => [
      bandeau(etatGlobal(donnees, nas), aller),
      ...tuilesActivite(nas, historique, aller, messageVide),
      tuileTemperature(nas.temperature, historique, aller, messageVide),
      carteVolumes(dialogue, nas),
      carte('vm-moitie', 'Services', nas.services.length
        ? lignes(...nas.services.flatMap((s) => (s.mesures ?? []).map((m) => ligne(nomMesure(m) === 'État' ? s.titre : nomMesure(m), valeurTeintee(valeurMesure(m))))).slice(0, 6))
        : vide('Aucun service remonté par le NAS.')),
    ],
    activite: () => [
      ...tuilesActivite(nas, historique, null, messageVide, periodes),
      carte('', 'Interfaces réseau', nas.reseau.length ? lignes(...nas.reseau.map((s) => ligne(s.titre.replace(/^Réseau\s+/i, ''),
        (s.mesures ?? []).map((m) => `${nomMesure(m)} ${valeurMesure(m)}`).join(' · ')))) : vide('Aucune interface remontée.')),
    ],
    stockage: () => {
      const { titre, ton: tonBaies, baies } = resumeBaies(donnees);
      const releves = new Map(disquesDuChassis(donnees).map((d) => [`Baie ${d.position}`, d]));
      const { utilise, libre } = capaciteVolumes(nas.volumes);
      return [
        carteVolumes(dialogue, nas),
        carte('vm-moitie', 'Protection des données', lignes(ligne('État du RAID', nas.raid ? valeurTeintee(nas.raid) : null),
          ligne('Espace utilisé', formaterOctets(utilise)), ligne('Espace disponible', formaterOctets(libre))),
        ...nas.stockage.filter((s) => s.titre === 'Espace disque').map((s) => lignesMesures(s.mesures))),
        carte('synology-facade', 'Disques : touchez-en un pour son détail', el('p', { classe: 'vm-note' }, point(tonBaies, titre)),
          baies.length ? disques('Baies du NAS', baies.map((b) => ({ ...b, cle: b.nom, ouvrir: () => ficheBaie(dialogue, b, releves.get(b.nom) ?? {}) })))
            : null),
      ];
    },
    systeme: () => {
      const autres = nas.sections.filter((s) => !nas.stockage.includes(s) && !nas.reseau.includes(s));
      const groupes = [...nas.mesures.length ? [{ titre: 'Mesures du NAS', mesures: nas.mesures }] : [], ...autres];
      return [groupes.length ? el('div', { classe: 'synology-colonnes' }, groupes.map((s) => carte('', texte(s.titre, 'Autres mesures'), lignesMesures(s.mesures))))
        : vide('Aucune donnée système disponible.')];
    },
  };
}

export async function ouvrirSynology({ source, nom, autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  const dejaOuverte = document.querySelector('.synology-fenetre[open]');
  if (dejaOuverte || restaurerFenetre('synology')) return dejaOuverte ?? document.querySelector('.synology-fenetre[open]');
  // Une autre app restée ouverte peut empêcher la restauration de Synology.
  fermerFenetreReduite('synology');
  feuilleMachine();
  if (!document.querySelector('link[href="/app/modules/synology/synology.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/synology/synology.css' }));

  const libelle = nom || 'Synology';
  const dialogue = el('dialog', { classe: 'vm-fenetre synology-fenetre', 'aria-label': libelle, closedby: 'any' });
  const titre = el('h1', { id: 'synology-titre', texte: libelle });
  const lecture = el('p', { classe: 'vm-lecture' });
  const zone = el('div', { classe: 'vm-zone', role: 'tabpanel', 'aria-labelledby': 'synology-titre' }, vide('Lecture des informations du NAS…'));
  const periodes = creerPeriodesActivite('synology', (semaine) => amorcer('7j', semaine), () => {
    if (donnees && dialogue.isConnected && autorise()) rendre();
  });
  const contenu = el('main', { id: 'synology-contenu', classe: 'vm-corps', tabindex: '-1', 'aria-busy': 'true' }, el('div', { classe: 'vm-entete-contenu' }, lecture, periodes.noeud), zone);
  const statut = el('p', { classe: 'vm-invisible', role: 'status', 'aria-live': 'polite' });
  const boutonActualiser = actionBarre('Actualiser Synology', 'actualiser', null, 'synology-action verre-reflet');
  // Le lien passe par une route privée, qui n'accepte que la cible DSM validée depuis la configuration.
  const lienDsm = el('a', { classe: 'synology-action synology-dsm verre-reflet', href: '/admin/api/prive/synology/dsm',
    target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Ouvrir DSM dans un nouvel onglet', title: 'Ouvrir DSM dans un nouvel onglet' },
    iconeBarre('externe'));
  // Barre d’app commune : croix (mode Fenêtres de bureau) à gauche, DSM et actualisation en icônes à droite.
  const barre = equiperBarreApp(el('header', { classe: 'vm-barre synology-entete' }), { titre,
    debut: [el('button', { type: 'button', classe: 'synology-fermer verre-reflet', 'aria-label': 'Fermer Synology', onclick: () => dialogue.close() }, '×')],
    fin: [lienDsm, boutonActualiser] });

  let donnees = null, rubrique = 'apercu', revision = 0, lu = null;
  const historique = creerHistoriqueMachine('synology', JOUR, PAS_HISTORIQUE);
  let series = historique.courant();
  let lectureHistorique, messageVide = 'Lecture de l’historique…';
  periodes.suivre(false, historique.estDemo());
  const derniers = series.derniers();
  if (Object.keys(derniers).length) {
    if (historique.estDemo()) lecture.textContent = 'Données de démonstration';
    zone.replaceChildren(vide('Actualisation des derniers relevés…'), ...tuilesActivite(derniers, series, null, messageVide),
      ...(derniers.temperature == null ? [] : [tuileTemperature(derniers.temperature, series, null, messageVide)]));
  }
  const onglets = creerOnglets('Sections Synology', (id) => choisir(id));
  onglets.noeud.hidden = true;
  dialogue.append(barre, onglets.noeud, contenu, statut); document.body.append(dialogue);

  function rendre() {
    const actif = document.activeElement;
    const cle = zone.contains(actif) ? actif.dataset?.cle : null;
    const position = contenu.scrollTop;
    onglets.noeud.hidden = false;
    onglets.suivre(RUBRIQUES.map(([id, libelle_, trace]) => ({ id, libelle: libelle_, icone: picto(trace) })), rubrique);
    zone.dataset.rubrique = rubrique;
    periodes.suivre(rubrique === 'activite', historique.estDemo());
    zone.replaceChildren(...pages(dialogue, donnees, series, (id) => { choisir(id); onglets.noeud.querySelector('[aria-selected="true"]').focus(); }, messageVide, periodes)[rubrique]().filter(Boolean));
    lecture.textContent = [lu ? 'Lu à ' + HEURE.format(lu) : null, donnees.demo === true ? 'Données de démonstration' : null].filter(Boolean).join(' · ');
    contenu.setAttribute('aria-busy', 'false');
    // WebKit remonte en haut quand le contenu est remplacé : une relecture ne doit pas déplacer la lecture.
    contenu.scrollTop = position;
    if (cle) zone.querySelector(`[data-cle="${CSS.escape(cle)}"]`)?.focus({ preventScroll: true });
  }
  function choisir(id) {
    if (!donnees || id === rubrique) return;
    rubrique = id;
    rendre();
    contenu.scrollTop = 0;
    periodes.actualiser();
  }

  async function amorcer(fenetre, destination) {
    const archives = await jsonGet('/admin/api/prive/supervision/nas?fenetre=' + fenetre, { signal: AbortSignal.timeout(5000) });
    if (!dialogue.isConnected || !autorise() || archives?.demo || !Array.isArray(archives?.points)) return false;
    SERIES_ACTIVITE.forEach((cle, i) => destination.amorcer(cle, archives.points.map((p) => ({
      date: p?.date, valeur: p?.valeurs?.[i],
      ...(Number.isFinite(p?.dateReleve) && p.dateReleve !== p.date ? { dateReleve: p.dateReleve } : {}),
    }))));
    return true;
  }

  async function actualiser(annonce = false) {
    const generation = ++revision;
    contenu.setAttribute('aria-busy', 'true');
    try {
      lectureHistorique ??= amorcer('24h', historique.reel).catch(() => false).then((disponible) => {
        if (!disponible) lectureHistorique = undefined;
        return disponible;
      });
      const [reponse, historiqueDisponible] = await Promise.all([jsonGet('/admin/api/prive/serveur/synology'), lectureHistorique]);
      if (!dialogue.isConnected || generation !== revision || !autorise()) return;
      // Reprise réussie depuis « Réessayer » : ce bouton disparaît, le focus passe à l'onglet actif (contrôle stable).
      const depuisErreur = document.activeElement?.closest?.('.synology-erreur') != null;
      donnees = reponse; lu = new Date();
      series = historique.relever(donnees, lireNas(donnees), SERIES_ACTIVITE);
      messageVide = historique.estDemo() || historiqueDisponible ? undefined : 'Historique indisponible';
      rendre();
      periodes.actualiser();
      if (depuisErreur) onglets.noeud.querySelector('[aria-selected="true"]').focus();
      statut.textContent = annonce ? 'Informations actualisées.' : '';
    } catch (erreur) {
      if (!dialogue.isConnected || generation !== revision || !autorise()) return;
      donnees = null;
      onglets.noeud.hidden = true;
      lecture.textContent = '';
      periodes.suivre(false, false);
      // Un échec répété remplace le bouton : le focus clavier doit rester sur « Réessayer ».
      const refocaliser = document.activeElement?.closest?.('.synology-erreur') && zone.contains(document.activeElement);
      // Erreur : message + commande de reprise au même endroit que l'échec.
      zone.replaceChildren(el('div', { classe: 'vm-carte vm-central verre-reflet synology-erreur', role: 'alert' },
        bandeau(etatAppareil({ repond: false, horsLigne: erreur?.statut !== 401 && erreur?.statut !== 404,
          texte: 'Les informations du NAS sont indisponibles. Réessayez dans un instant.' })),
        el('button', { type: 'button', classe: 'vm-primaire', texte: 'Réessayer', onclick: () => void actualiser(true) })));
      if (refocaliser) zone.querySelector('.synology-erreur button')?.focus();
      contenu.setAttribute('aria-busy', 'false');
      statut.textContent = '';
    }
  }
  boutonActualiser.addEventListener('click', () => void actualiser(true));
  equiperFenetre(dialogue, barre, { id: 'synology', titre: libelle, systeme: 'synology', privee: true,
    autorise, source: source ?? document.activeElement });
  // Une relecture par minute tant que l’app est visible : c’est elle qui dessine les courbes.
  const minuterie = setInterval(() => { if (document.visibilityState === 'visible' && donnees) void actualiser(); }, 60_000);
  dialogue.addEventListener('close', () => {
    clearInterval(minuterie);
    revision++;
    dialogue.remove();
  }, { once: true });
  lienDsm.addEventListener('click', (event) => {
    if (!autorise() || document.body.classList.contains('edition')) event.preventDefault();
  });
  dialogue.showModal();
  void actualiser();
  return dialogue;
}
