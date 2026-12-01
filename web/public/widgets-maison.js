import { lireSource, surveillerSource } from './rafraichissement.js';
import { montrerBulleDisque, masquerBulleDisque } from './infobulles-disques.js';
import { carteVarianteServeur } from './widgets-serveurs.js';
import { equiperFenetre, restaurerFenetre } from './fenetres.js';
import { moduleDisponible } from './modules-apps.js';
import { el, svg, jsonGet, tenirSurUneLigne, lienSur } from './dom.js';

const dates = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });   // court : « 22 nov. » tient dans une tuile
const datesCompletes = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', year: 'numeric' });
const jour = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const heure = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', timeStyle: 'medium', hourCycle: 'h23' });
const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const ETATS = { ok: 'Normal', attention: 'À surveiller', erreur: 'Anomalie', inconnu: 'Inconnu' };

function valeur(v, unite) {
  if (v == null || v === '—') return '—';
  if (unite === 'heure' || unite === 'date-heure') {
    const d = new Date(v);
    if (!Number.isFinite(+d)) return '—';
    return unite === 'heure' && jour.format(d) === jour.format(new Date()) ? heure.format(d)
      : `${datesCompletes.format(d)} · ${heure.format(d)}`;
  }
  if (unite === 'date' || (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v))) {
    const d = new Date(v);
    return Number.isFinite(+d) ? dates.format(d) : '—';
  }
  if (!Number.isFinite(v)) return String(v);
  if (unite === 's') {
    const jours = Math.floor(v / 86400), heures = Math.floor(v % 86400 / 3600);
    return jours ? `${jours} j ${heures} h` : heures ? `${heures} h ${Math.floor(v % 3600 / 60)} min`
      : v >= 60 ? `${Math.floor(v / 60)} min` : `${v} s`;
  }
  if (unite === 'o/s' && v >= 1_000_000) return nombres.format(v / 1_000_000) + ' Mo/s';
  // Même écriture que le reste du portail (« Ko/s ») ; sous 1 Ko/s on reste en o/s (« 70 o/s » et non « 0,07 ko/s »).
  if (unite === 'o/s') return v >= 1000 ? nombres.format(v / 1000) + ' Ko/s' : nombres.format(v) + ' o/s';
  if (unite === 'o') {
    const unites = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
    let rang = 0;
    while (v >= 1000 && rang < unites.length - 1) { v /= 1000; rang += 1; }
    return nombres.format(v) + ' ' + unites[rang];
  }
  return nombres.format(v) + (unite ? ' ' + unite : '');
}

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

function disques(liste) {
  if (!liste.length) return null;
  const aModeles = liste.some((d) => d.modele);
  return el('table', { classe: 'equipement-table' }, el('caption', { texte: 'Disques' }),
    el('thead', {}, el('tr', {}, ['Position', ...(aModeles ? ['Modèle'] : []), 'État', 'Température']
      .map((texte) => el('th', { scope: 'col', texte })))),
    el('tbody', {}, liste.map((d) => el('tr', {},
      el('th', { scope: 'row', texte: 'Disque ' + d.position }),
      aModeles ? el('td', { title: d.modele }, tenirSurUneLigne(el('span', { texte: d.modele || '—' }), 9)) : null,
      el('td', {}, pastille(d.etat), el('span', { classe: 'sr-only', texte: ETATS[d.etat] ?? 'Inconnu' })),
      el('td', { texte: valeur(d.temperature, '°C') })))));
}

function cadre(label, chemin, afficher, { titreRecu = false, diagnostic = null, messageErreur = null, lire = null } = {}) {
  const etat = el('p', { classe: 'equipement-message', role: 'status', texte: 'Chargement…' });
  const interieur = el('div', { classe: 'equipement-interieur', role: 'region', 'aria-label': label, tabindex: '0' });
  const titre = tenirSurUneLigne(el('span', { texte: label, title: label }), 9);
  const icone = svg('svg', { viewBox: '0 0 24 24', class: 'ctr-icone ctr-icone-defaut', 'aria-hidden': 'true' },
    svg('path', { d: 'M5 4h14v6H5zM5 14h14v6H5zM8 7h1M8 17h1' }));
  const noeud = el('article', { classe: 'carte prive-carte conteneur equipement-carte' },
    el('header', {}, el('h3', {}, icone, titre)), interieur, etat);
  async function actualiser(lireDonnees) {
    try {
      const donnees = await lireDonnees();
      if (titreRecu && donnees.nom) { titre.textContent = donnees.nom; titre.title = donnees.nom; }
      const ancienDetails = interieur.querySelector('details');
      const ouvert = ancienDetails?.open === true;
      interieur.replaceChildren(...afficher(donnees));
      const details = interieur.querySelector('details');
      if (details) details.open = ouvert;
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
  return noeud;
}

// Photos détourées des appareils, comme sur le tableau de bord de Home Assistant.
const PHOTOS_SERVEURS = { nexus: '/assets/appareils/serveur-tour.png', freebox: '/assets/appareils/routeur.png' };
function equipementSynology(w, it) {
  const petit = it.w === 2, compact = it.h <= 2;
  const noeud = cadre(w.label, '/admin/api/prive/serveur/synology', (d) => {
    const principales = ['RAID', 'Température interne', 'Temp. NAS', 'Processeur', 'RAM', 'En service', 'Démarrage']
      .flatMap((nom) => (d.mesures ?? []).filter((m) => m.libelle === nom && m.valeur != null));
    const maj = d.sections?.find((s) => s.titre === 'Mises à jour DSM')?.mesures.find((m) => m.libelle === 'État');
    if (!petit && maj) principales.push({ ...maj, libelle: 'DSM' });
    const courts = { Processeur: 'CPU', 'Temp. NAS': 'Temp.', 'En service': 'Depuis', Démarrage: 'Début' };
    const resume = mesures(principales.slice(0, petit ? 4 : 8).map((m) =>
      ({ ...m, libelle: courts[m.libelle] ?? m.libelle })));
    resume.classList.add('synology-resume');
    // Rangée des baies, comme sur le widget des disques du serveur (demande du propriétaire, 25 novembre 2026) : une case par baie,
    // numérotée, avec sa pastille d'état ; une baie sans disque est « vide ». Le DS1813+ en a huit.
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
      ...(principales.length ? [resume] : []),
      ...sections.map((s) => afficherSection(s.titre, s.mesures)),
      ...disques,
    ];
    return contenu.length ? contenu : [el('p', { texte: 'Aucun relevé disponible' })];
  }, { titreRecu: true });
  noeud.classList.add('equipement-synology');
  if (petit) noeud.classList.add('synology-petit');
  else noeud.classList.add('equipement-ligne');
  if (compact) noeud.classList.add('synology-compact');
  return noeud;
}

export function equipementServeur(w, it = { w: 4, h: 6 }) {
  if (w.config.variante) return carteVarianteServeur(w, it, valeur);
  if (w.config.machine === 'synology') return equipementSynology(w, it);
  const photo = PHOTOS_SERVEURS[w.config.machine];
  const petit = it.w === 2, moyen = it.h === 2, grand = it.h === 4;
  const noeud = cadre(w.label, '/admin/api/prive/serveur/' + w.config.machine, (d) => {
    const valeurs = (d.mesures ?? []).filter((m) => !['En service', 'Reconst.'].includes(m.libelle));
    if (petit) {
      const principales = valeurs.filter((m) => ['Processeur', 'RAM'].includes(m.libelle));
      return [mesures(principales.length ? principales : valeurs.slice(0, 2))];
    }
    if (moyen) return [mesures(valeurs.slice(0, 4))];
    if (grand) {
      return [mesures(valeurs.slice(0, 4)), disques(d.disques ?? [])].filter(Boolean);
    }
    return [
      photo ? el('div', { classe: 'serveur-tete' }, el('img', { classe: 'serveur-photo', src: photo, alt: '', draggable: 'false', loading: 'lazy', decoding: 'async' }), mesures(valeurs))
        : mesures(valeurs),
      ...(d.sections ?? []).filter((s) => s.mesures?.length &&
        (w.config.machine === 'nexus' ? s.titre === 'Espace disque' : ['Températures', 'Ventilation', 'Disque'].includes(s.titre)))
        .map((s) => el('section', {}, el('h4', { texte: s.titre }),
          mesures(s.mesures.filter((m) => !['Libre (o)', 'Temp. HDD'].includes(m.libelle))))),
      disques(d.disques ?? []),
    ].filter(Boolean);
  }, { titreRecu: true });
  if (moyen) noeud.classList.add('equipement-centre', petit ? 'equipement-deux' : 'equipement-ligne');
  if (grand) noeud.classList.add('equipement-serveur-grand', 'equipement-ligne');
  return noeud;
}

const activiteReseau = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });

function appareils(liste) {
  return el('ul', { classe: 'reseau-appareils' }, liste.map((a) => {
    const date = Date.parse(a.derniereActivite);
    const heure = Number.isFinite(date) ? activiteReseau.format(date) : null;
    const etat = a.enLigne ? 'Actif' : 'Inactif';
    const activite = heure ? 'Dernière activité le ' + heure : 'Dernière activité inconnue';
    return el('li', { title: [a.nom, etat, activite, a.adresse].filter(Boolean).join(' · ') },
      pastille(a.enLigne ? 'ok' : 'inconnu'), el('div', {},
        tenirSurUneLigne(el('strong', { texte: a.nom }), 8),
        tenirSurUneLigne(el('small', { texte: [etat, a.adresse].filter(Boolean).join(' · ') }), 8),
        heure ? tenirSurUneLigne(el('time', { datetime: a.derniereActivite, 'aria-label': activite, texte: heure }), 8)
          : el('small', { texte: activite })));
  }));
}

export function equipementReseau(w) {
  return cadre(w.label, '/admin/api/prive/reseau', (d) => {
    const autres = d.autres ?? [];
    return [
      el('div', { classe: 'reseau-tete' }, el('span', { texte: 'Internet' }),
        el('strong', { texte: 'Freebox Delta' }), el('span', { texte: d.adresseBox || '—' }),
        el('small', { texte: d.connectes + ' en ligne' })),
      el('div', { classe: 'reseau-branches' }, (d.groupes ?? []).map((g) =>
        el('section', { classe: 'reseau-branche', 'data-segment': g.id },
          el('h4', {}, g.id === 'netgear' ? pastille(g.appareils.length ? 'ok' : 'inconnu') : null, tenirSurUneLigne(el('span', { texte: g.titre }), 8)),
          appareils(g.appareils ?? [])))),
      el('details', { classe: 'reseau-autres' }, el('summary', { texte: 'Appareils découverts ou hors ligne (' + autres.length + ')' }), appareils(autres)),
    ];
  });
}

// ---------- Âge d'un évènement, en toutes lettres courtes ----------
function ageDe(iso, maintenant = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (maintenant - t) / 1000);
  if (s < 90) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}
const iconeSvg = (traces) => svg('svg', { viewBox: '0 0 24 24', class: 'ctr-icone ctr-icone-defaut', 'aria-hidden': 'true' }, traces.map((d) => svg('path', { d })));

// ---------- Actualités : titres des flux natifs ----------
// Petit 2×2 : un titre ; moyen 4×2 : trois titres ; grand 4×4 : six titres avec le flux et l'âge, sections Non lus / Favoris ; énorme 4×6 : dix titres.
export function equipementActualites(w, it) {
  const grand = it.h >= 4, enorme = it.h >= 6, petit = !(it.w >= 4);
  const nombre = enorme ? 10 : grand ? 6 : petit ? 1 : 3;
  let section = 'non-lus', donnees = null;
  const liste = el('ul', { classe: 'actu-liste' }), etat = el('p', { classe: 'actu-etat', role: 'status', texte: 'Chargement…' });
  const onglets = grand ? el('div', { classe: 'actu-onglets', role: 'group', 'aria-label': 'Section' }) : null;
  const libelle = w.label || 'Actualités';
  const titre = el('span', { texte: libelle });
  const boutonApp = el('button', { type: 'button', classe: 'actu-app', 'aria-label': 'Ouvrir l’app Actualités', texte: libelle, hidden: true });
  const noeud = el('article', { classe: 'carte actu' }, el('header', {}, el('h3', {},
    iconeSvg(['M5 4h12v16H7a2 2 0 01-2-2z', 'M17 8h2v10a2 2 0 01-2 2', 'M8 8h6M8 12h6M8 16h4']),
    titre, boutonApp), onglets), liste, etat);
  // La page privée est rendue uniquement pour une session ouverte.
  const prive = () => noeud.isConnected && noeud.closest('.page.privee') && document.body.classList.contains('session-ouverte');
  const autorise = () => Boolean(prive() && !document.body.classList.contains('edition'));
  boutonApp.hidden = !moduleDisponible('actualites');
  boutonApp.addEventListener('click', async () => {
    if (!autorise() || !moduleDisponible('actualites')) return;
    const { ouvrirActualites } = await import('/app/modules/actualites/actualites.js');
    if (autorise()) ouvrirActualites({ autorise, source: boutonApp });
  });
  if (petit) noeud.classList.add('actu-petit');
  else if (!grand) noeud.classList.add('actu-moyen');
  function dessiner() {
    const sections = donnees?.sections ?? [];
    if (onglets) {
      onglets.replaceChildren(...sections.map((s) => {
        const b = el('button', { type: 'button', texte: s.titre, 'aria-pressed': String(s.id === section) });
        b.addEventListener('click', () => { section = s.id; dessiner(); });
        return b;
      }));
    }
    const rubrique = !petit && !grand ? 'recents' : section;
    let courante = sections.find((s) => s.id === rubrique) ?? sections[0];
    // Rien de non lu : on montre les articles récents plutôt qu'un « Aucun article » trompeur (l'app en contient).
    if (courante?.id === 'non-lus' && !courante.elements?.length) courante = sections.find((s) => s.id === 'recents' && s.elements?.length) ?? courante;
    const elements = (courante?.elements ?? donnees?.elements ?? []).slice(0, nombre);
    liste.replaceChildren(...(elements.length ? elements.map((e) => {
      const lien = typeof e.lien === 'string' && (prive() || e.lien.startsWith('https://')) ? lienSur(e.lien) : null;
      // Le nom du flux peut être une liste « A | B | C » : on affiche le premier nom, la liste complète reste dans l'infobulle.
      const nomFlux = String(e.source || '').split(' | ')[0];
      const contenu = [el('span', { classe: 'actu-source', texte: nomFlux, title: e.source || '' }), el('span', { classe: 'actu-titre', texte: e.titre || '', title: e.titre || '' }),
        grand ? el('span', { classe: 'actu-age', texte: ageDe(e.date ?? e.quand) }) : null].filter(Boolean);
      const miniature = !prive() && typeof e.imageId === 'string' && /^[a-f0-9]{24}$/.test(e.imageId)
        ? el('img', { classe: 'actu-miniature', src: '/api/actualites/image/' + e.imageId, alt: '',
          width: 32, height: 32, decoding: 'async' }) : null;
      miniature?.addEventListener('error', () => miniature.remove(), { once: true });
      const article = lien ? el('a', { classe: 'actu-lien', href: lien, target: '_blank', rel: 'noopener noreferrer' }, ...contenu, miniature)
        : el('div', { classe: 'actu-lien' }, ...contenu, miniature);
      if (lien) article.addEventListener('click', (ev) => { if (document.body.classList.contains('edition')) ev.preventDefault(); });
      return el('li', {}, article);
    }) : [el('li', { classe: 'actu-vide', texte: 'Aucun article' })]));
    etat.textContent = donnees?.demo ? 'Données de démonstration' : '';
    etat.hidden = !donnees?.demo;
    ajusterListe();
  }
  // Un article qui ne tient pas en entier dans la carte est masqué plutôt que coupé à mi-hauteur (la liste complète est dans l'app).
  // Recalculé aussi à chaque changement de taille de la liste (mise en page tardive, rotation, taille de texte).
  function ajusterListe() {
    // Le format moyen réserve une rangée à chacun des trois articles récents.
    if (!liste.isConnected || (!petit && !grand)) return;
    const bas = liste.getBoundingClientRect().bottom;
    for (const li of liste.children) li.hidden = false;
    for (const li of liste.children) if (li.getBoundingClientRect().bottom > bas + 1 && li !== liste.firstElementChild) li.hidden = true;
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => requestAnimationFrame(ajusterListe)).observe(liste);
  const lecturePrivee = Boolean(it.pagePrivee && document.body.classList.contains('session-ouverte'));
  const chemin = lecturePrivee ? '/admin/api/prive/actualites' : '/api/actualites';
  async function actualiser(lireDonnees) {
    boutonApp.hidden = !lecturePrivee;
    titre.hidden = lecturePrivee;
    try {
      donnees = await lireDonnees();
      if (!lecturePrivee || prive()) dessiner();
    } catch {
      liste.replaceChildren();
      onglets?.replaceChildren();
      etat.hidden = false;
      etat.textContent = 'Actualités indisponibles';
    }
  }
  if (it.rafraichir !== false) surveillerSource(noeud, chemin, actualiser);
  else void actualiser(() => lireSource(chemin));
  return noeud;
}

// ---------- Activité des appareils : état et dernier changement (comme la vue « Activité » de Home Assistant) ----------
// Moyen 4×2 : les quatre changements les plus récents ; grand 4×4 : un tableau par groupe ; énorme 4×6 : tous les appareils + « Journal complet ».
export function equipementActivite(w, it, { dansMaison = false } = {}) {
  const grand = it.h >= 4, enorme = it.h >= 6;
  const corps = el('div', { classe: 'act-corps' }), etat = el('p', { classe: 'act-etat', role: 'status', texte: 'Chargement…' });
  const noeud = el('article', { classe: 'carte act' }, el('header', {}, el('h3', {}, iconeSvg(['M4 12h4l2-6 4 12 2-6h4']), tenirSurUneLigne(dansMaison ? el('span', { texte: w.label || 'Activité' }) :
    el('button', { type: 'button', classe: 'raccourci-maison', texte: w.label || 'Activité', 'data-onglet-maison': 'Activité' }), 9))), corps, etat);
  if (!grand) noeud.classList.add('act-moyen');
  const quand = (iso) => (iso ? ageDe(iso) : 'inconnu');
  const ligne = (a, groupe) => el('div', { classe: 'act-ligne' }, tenirSurUneLigne(el('span', { classe: 'act-nom', texte: a.nom, title: groupe ? `${groupe} · ${a.nom}` : a.nom }), 9),
    el('b', { classe: 'act-etat-appareil', texte: a.libelleEtat || '—' }), el('span', { classe: 'act-quand', texte: quand(a.dernierChangement) }));
  async function ouvrirJournal() {
    if (restaurerFenetre('journal-appareils')) return;
    const dlg = el('dialog', { classe: 'act-dialogue', 'aria-label': 'Journal complet' });
    const liste = el('ul', { classe: 'act-journal' });
    const barre = el('header', { classe: 'detail-entete' }, el('h2', { texte: 'Journal complet' }));
    dlg.addEventListener('close', () => dlg.remove(), { once: true });
    dlg.append(barre, liste);
    document.body.append(dlg);
    equiperFenetre(dlg, barre, { id: 'journal-appareils', titre: 'Journal complet', privee: true });
    try {
      const j = await jsonGet('/admin/api/prive/journal-activite');
      const heure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
      liste.replaceChildren(...((Array.isArray(j) ? j : []).slice(0, 200).map((c) => el('li', {}, el('span', { classe: 'act-j-quand', texte: Number.isFinite(Date.parse(c.quand)) ? heure.format(new Date(c.quand)) : 'date inconnue' }),
        el('b', { texte: c.appareil || '' }), el('span', { texte: `${c.avant || '—'} → ${c.apres || '—'}` })))));
      if (!liste.childElementCount) liste.append(el('li', { classe: 'actu-vide', texte: 'Aucun changement enregistré' }));
    } catch { liste.replaceChildren(el('li', { classe: 'actu-vide', texte: 'Journal indisponible' })); }
  }
  async function actualiser(lireDonnees) {
    try {
      const d = await lireDonnees();
      const groupes = Array.isArray(d.groupes) ? d.groupes : [];
      if (!grand) {
        const recents = groupes.flatMap((g) => (g.appareils ?? []).map((a) => ({ ...a, groupe: g.titre }))).sort((a, b) => (Date.parse(b.dernierChangement) || 0) - (Date.parse(a.dernierChangement) || 0)).slice(0, 4);
        corps.replaceChildren(...recents.map((a) => ligne(a, a.groupe)));
      } else {
        corps.replaceChildren(...groupes.map((g) => el('section', { classe: 'act-groupe' }, el('h4', { texte: g.titre }), ...(g.appareils ?? []).map((a) => ligne(a)))));
        if (enorme) { const b = el('button', { type: 'button', classe: 'act-journal-bouton', texte: 'Journal complet' }); b.addEventListener('click', ouvrirJournal); corps.append(b); }
      }
      const vide = !groupes.some((g) => g.appareils?.length);
      etat.textContent = vide ? 'Aucune activité enregistrée.' : d.demo ? 'Données de démonstration' : '';
      etat.hidden = !vide && !d.demo;
    } catch { etat.hidden = false; etat.textContent = 'Activité indisponible'; }
  }
  surveillerSource(noeud, '/admin/api/prive/activite-tableaux', actualiser);
  return noeud;
}
