import { el, svg, tenirSurUneLigne, valeurEquipement as valeur, etat as etatVisuel, montrerBulleDisque, masquerBulleDisque, surveillerSource } from '/app/socle.js';

const ETATS = { ok: 'Normal', attention: 'À surveiller', erreur: 'Anomalie', inconnu: 'Inconnu' };

function pastille(etat) {
  const statut = Object.hasOwn(ETATS, etat) ? etat : 'inconnu';
  return el('i', { classe: 'equipement-etat', 'data-statut': statut, 'aria-label': ETATS[statut] });
}

// Libellés trop longs pour une tuile de deux colonnes : l'infobulle garde le nom complet (audit du 25/11/2026 : « PROCESSE… »).
const LIBELLES_COURTS = Object.freeze({ Processeur: 'CPU', 'Température actuelle': 'Température', 'Temps restant': 'Restant', 'Dernier relevé': 'Relevé' });

function mesures(lignes) {
  return el('div', { classe: 'equipement-mesures' }, lignes.map((entree) => {
    const m = Array.isArray(entree) ? { libelle: entree[0], valeur: entree[1], unite: entree[2] } : entree;
    const texte = valeur(m.valeur, m.unite);
    return el('div', { classe: 'metrique', title: m.libelle + ' · ' + texte },
      tenirSurUneLigne(el('span', { classe: 'lib', texte: m.libelleCourt ?? LIBELLES_COURTS[m.libelle] ?? m.libelle,
        title: m.libelle, 'aria-label': m.libelle }), 8),
      el('b', {}, m.etat ? pastille(m.etat) : null, tenirSurUneLigne(el('span', { texte, 'aria-label': m.ariaLabel }), 9)));
  }));
}

function remplirCadre(noeud, label, chemin, afficher, {
  diagnostic = null, messageErreur = null, lire = null, conserverRendu = false, centrerEtatVide = false,
} = {}) {
  const etat = el('p', { classe: 'equipement-message', role: 'status', texte: 'Chargement…' });
  const interieur = el('div', { classe: 'equipement-interieur', role: 'region', 'aria-label': label, tabindex: '0' });
  const titre = tenirSurUneLigne(el('span', { texte: label, title: label }), 9);
  const icone = svg('svg', { viewBox: '0 0 24 24', class: 'ctr-icone ctr-icone-defaut', 'aria-hidden': 'true' },
    svg('path', { d: 'M5 4h14v6H5zM5 14h14v6H5zM8 7h1M8 17h1' }));
  noeud.classList.add('prive-carte', 'conteneur', 'equipement-carte');
  noeud.append(
    el('header', {}, el('h3', {}, icone, titre)), interieur, etat);
  function positionnerEtatVide() {
    if (!centrerEtatVide) return;
    const vide = !interieur.childElementCount;
    noeud.classList.toggle('sans-donnees', vide);
    etat.classList.toggle('widget-indisponible', vide);
  }
  positionnerEtatVide();
  let dernierReleve;
  async function actualiser(lireDonnees) {
    try {
      const donnees = await lireDonnees();
      const releve = conserverRendu ? JSON.stringify(donnees) : null;
      if (!conserverRendu || releve !== dernierReleve) {
        const ouvert = interieur.querySelector('details')?.open === true;
        interieur.replaceChildren(...afficher(donnees));
        const details = interieur.querySelector('details');
        if (details) details.open = ouvert;
        dernierReleve = releve;
        positionnerEtatVide();
      }
      etat.textContent = donnees.demo ? 'Démonstration' : '';
      etat.hidden = !donnees.demo;
      if (diagnostic) {
        const message = diagnostic(donnees);
        if (message) { etat.textContent = message; etat.hidden = false; }
      }
    } catch (erreur) {
      etat.hidden = false;
      etat.textContent = messageErreur?.(erreur) ?? 'Indisponible';
    }
  }
  surveillerSource(noeud, chemin, actualiser, { charger: lire ?? undefined });
}

// Photos détourées des appareils, comme sur le tableau de bord de Home Assistant.
export function monter(noeud, w, it) {
  const petit = it.w === 2, compact = it.h <= 2;
  const source = '/admin/api/prive/serveur/synology' + (compact ? '/baies' : '');
  remplirCadre(noeud, w.label || 'Synology', source, (d) => {
    // RAID en forme + mot (idée 7, 1er décembre 2026), hors de la grille des mesures.
    const raid = (d.mesures ?? []).find((m) => m.libelle === 'RAID' && typeof m.valeur === 'string' && m.valeur);
    const [niveauRaid, motRaid] = { ok: ['ok', 'RAID normal'], attention: ['attention', 'RAID en reconstruction'],
      erreur: ['critique', 'RAID dégradé'] }[raid?.etat] ?? ['neutre', 'RAID : ' + raid?.valeur];
    const etatRaid = raid ? etatVisuel(niveauRaid, motRaid) : null;
    const principales = ['Température interne', 'Temp. NAS', 'Processeur', 'RAM', 'En service', 'Démarrage']
      .flatMap((nom) => (d.mesures ?? []).filter((m) => m.libelle === nom && m.valeur != null));
    const maj = d.sections?.find((s) => s.titre === 'Mises à jour DSM')?.mesures.find((m) => m.libelle === 'État');
    if (!petit && maj) principales.push({ ...maj, libelle: 'DSM' });
    const courts = { Processeur: 'CPU', 'Temp. NAS': 'Temp.', 'En service': 'Depuis', Démarrage: 'Début' };
    const resume = mesures(principales.slice(0, petit ? 4 : 8).map((m) =>
      ({ ...m, libelle: courts[m.libelle] ?? m.libelle })));
    resume.classList.add('synology-resume');
    // Rangée des baies, comme sur le widget des disques du serveur (demande du propriétaire, 25 novembre 2026) : une case par baie,
    // numérotée, avec sa pastille d'état ; une baie sans disque est « vide ».
    const parPosition = new Map((d.disques ?? []).map((x) => [Number(x.position), x]));
    const nombre = Math.max(8, ...parPosition.keys());
    const baies = el('div', { classe: 'baies synology-baies', role: 'group', 'aria-label': 'Baies du Synology' },
      Array.from({ length: nombre }, (_, i) => {
        const x = parPosition.get(i + 1), etat = x ? (['ok', 'attention', 'erreur'].includes(x.etat) ? x.etat : 'inconnu') : 'vide';
        const etatTexte = { ok: 'Bon état', attention: 'Attention', erreur: 'Erreur', inconnu: 'État inconnu' }[etat];
        const titre = x ? x.modele?.trim() || 'Modèle non communiqué' : 'Vide';
        const temperature = x?.temperature != null ? `${x.temperature} °C` : 'température inconnue';
        const detail = x ? `${etatTexte} · ${temperature}` : '';
        const titreBaie = ['Baie ' + (i + 1), titre, detail].filter(Boolean).join(' · ');
        const c = el('div', { classe: 'baie ' + etat, tabindex: '0', role: 'img', 'aria-label': titreBaie }, el('i', { classe: 'led' }), el('span', { texte: etat === 'erreur' ? '!' : String(i + 1) }));
        c.dataset.titre = titre; c.dataset.detail = detail;
        return c;
      }));
    baies.style.setProperty('--n', String(nombre));
    // Infobulle immédiate au survol ou au toucher, comme les baies du serveur (signalé le 26/11/2026 : l'infobulle native tardait).
    const bulle = el('div', { classe: 'chaleur-bulle dessous', role: 'tooltip', hidden: true });
    const montrer = (b) => {
      bulle.replaceChildren(el('strong', { texte: b.dataset.titre }));
      if (b.dataset.detail) bulle.append(el('span', { classe: 'bulle-total', texte: b.dataset.detail }));
      montrerBulleDisque(bulle, b);
    };
    baies.addEventListener('pointerover', (e) => { const b = e.target.closest?.('.baie'); if (b && baies.contains(b)) montrer(b); });
    baies.addEventListener('focusin', (e) => { const b = e.target.closest?.('.baie'); if (b) montrer(b); });
    baies.addEventListener('pointerdown', e => {
      const baie = e.target.closest?.('.baie');
      if (e.pointerType === 'touch' && baie) { baie.focus({preventScroll:true}); montrer(baie); }
    });
    baies.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') masquerBulleDisque(bulle); });
    baies.addEventListener('focusout', e => { if (!baies.contains(e.relatedTarget)) masquerBulleDisque(bulle); });
    baies.append(bulle);
    // En 4 × 2 : seulement les baies, comme le widget des disques du serveur (le propriétaire ne veut plus les mesures ici).
    if (compact) return parPosition.size ? [baies] : principales.length ? [resume] : [el('p', { texte: 'Aucun relevé disponible' })];
    const afficherSection = (titre, contenu) => {
      const bloc = el('section', {}, el('h4', { texte: titre }), mesures(contenu));
      if (titre === 'Mises à jour DSM') bloc.classList.add('synology-section-dsm');
      return bloc;
    };
    const disques = (d.disques ?? []).flatMap(({ position, etat, temperature, smart }) => {
      const contenu = [
        { libelle: 'État', valeur: etat === 'inconnu' ? null : ETATS[etat], etat },
        { libelle: 'Température', valeur: temperature, unite: '°C' },
        { libelle: 'SMART', valeur: ETATS[smart?.etat], etat: smart?.etat },
        { libelle: 'Heures', valeur: smart?.heures, unite: 'h' },
        { libelle: 'Secteurs réalloués', valeur: smart?.secteursRealloues },
        { libelle: 'Vie restante', valeur: smart?.vieRestante, unite: '%' },
      ].filter((m) => m.valeur != null);
      return contenu.length ? [afficherSection('Baie ' + position, contenu)] : [];
    });
    const sections = (d.sections ?? []).filter((s) => s.mesures?.length);
    const contenu = [
      ...(etatRaid ? [etatRaid] : []),
      ...(principales.length ? [resume] : []),
      ...sections.map((s) => afficherSection(s.titre, s.mesures)),
      ...disques,
    ];
    return contenu.length ? contenu : [el('p', { texte: 'Aucun relevé disponible' })];
  }, { conserverRendu: compact, centrerEtatVide: true });   // le titre reste celui du widget : il ne change plus au chargement (8/12/2026)
  noeud.classList.add('equipement-synology');
  if (petit) noeud.classList.add('synology-petit');
  else noeud.classList.add('equipement-ligne');
  if (compact) noeud.classList.add('synology-compact');
}
