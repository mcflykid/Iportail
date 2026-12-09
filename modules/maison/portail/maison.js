import { equiperFenetre, fermerFenetreReduite, lireOuvertureApps, restaurerFenetre } from '/app/fenetres.js';
import { equiperBarreApp } from '/app/barre-app.js';
import { contexteApp } from '/app/contexte-app.js';
// Fenêtre Maison : lumières, aperçu protégé de la caméra et appareils du foyer.
import { el, iconeMono, svg, jsonGet } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';
import { moduleDisponible } from '/app/modules-apps.js';
import { FILTRES_ACTIVITE, jourActiviteMaison, ouvrirHistoriqueMaison, rendreActiviteMaison } from './maison-activite.js';
import { chargerFeuilleMaison, creerFeuilleLampe } from '/app/maison-lampe.js';
import { formatDuree, DEMO_ENERGIE } from '/app/maison-energie.js';
import { NAVIGATION_ENERGIE, vueEnergie } from './maison-energie.js';
import { ouvrirReglagesMaison } from './maison-reglages.js';
import { ouvrirFeuilleMaison } from './maison-feuille.js';
import { lireHomekit, ouvrirFeuilleHomekit } from './maison-homekit.js';
import { creerResume } from './maison-accueil.js';
import { creerTuileLampe } from './maison-tuiles.js';
import { cameraWidget, fermerDirectCamera } from '/app/widgets.js';
import { resumeAppleTv } from '/app/widgets-appareils.js';
import { boutonTelecommande, etatTelecommande, messageFreebox } from '/app/telecommande.js';
import { grouperLumieresParPiece, iconePiece, SCENES, planScene, dispositionCameras, ordonnerCameras } from '/app/maison-modele.js';

import { creerCommandesLampe, envoyerCommandeLampe } from '/app/maison-commandes.js';

const ICONES_PIECES = {
  lit: ['M3 12V6h18v12', 'M3 10h18v8', 'M7 10V7h4v3', 'M13 10V7h4v3'],
  eau: ['M12 3C9 7 6 10 6 14a6 6 0 0012 0c0-4-3-7-6-11z'],
  cuisine: ['M4 3v8a3 3 0 006 0V3', 'M7 3v18', 'M17 3v18', 'M17 3c3 2 3 6 0 8'],
  salon: ['M4 11V8a2 2 0 012-2h12a2 2 0 012 2v3', 'M3 11h18v8H3z', 'M5 19v2', 'M19 19v2'],
  bureau: ['M3 5h18v12H3z', 'M8 21h8', 'M12 17v4', 'M8 9h8'],
  maison: ['M3 11l9-8 9 8', 'M5 10v11h14V10', 'M9 21v-7h6v7'],
};
// Anciens noms d’onglets : menus, widgets et raccourcis enregistrés les emploient encore.
const ANCIENNES_VUES = { Accueil: 'Maison', 'Lumières': 'Maison', Appareils: 'Maison', 'Activité': 'Maison', 'Énergie': 'Électricité' };
const heureFrise = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const dessinerIcone = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, (ICONES_PIECES[iconePiece(nom)] || ICONES_PIECES.maison).map((d) => svg('path', { d })));


function fabriquerFenetre({ onglet, pieceInitiale, exemple, autorise, surDisposition }) {
  const dialogue = el('dialog', { classe: 'maison-fenetre', 'aria-label': 'Maison', closedby: 'any' });
  const feuilles = el('div', { classe: 'maison-feuilles' });
  const titre = el('h1', { texte: 'Maison', autofocus: true, tabindex: -1 });
  const barre = el('header', { classe: 'maison-entete' });
  if (!exemple) {
    const icone = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      svg('circle', { cx: 12, cy: 12, r: 3 }),
      svg('path', { d: 'M10 2h4l.6 2.7 1.6.9 2.7-.8 2 3.4-2 2v1.9l2 2-2 3.4-2.8-.8-1.5.9L14 21h-4l-.6-2.7-1.6-.9-2.7.8-2-3.4 2-2v-1.9l-2-2 2-3.4 2.7.8 1.6-.9z' }));
    barre.append(el('button', { type: 'button', classe: 'maison-ouvrir-reglages', 'aria-label': 'Réglages de Maison',
      'aria-haspopup': 'dialog', title: 'Réglages de Maison', onclick: (e) => afficherReglages(e.currentTarget) }, icone));
  }
  // Barre d’app commune : titre centré de 17 px, réglages en icône à droite.
  equiperBarreApp(barre, { titre, fin: [...barre.children] });
  const onglets = el('div', { classe: 'maison-onglets', role: 'tablist', 'aria-label': 'Sections Maison' });
  const contenu = el('div', { classe: 'maison-contenu' });
  const statut = el('p', { classe: 'maison-statut', role: 'status', 'aria-live': 'polite', hidden: true });
  dialogue.append(barre, contenu, statut, onglets);
  const vues = ['Maison', 'Caméras', 'Électricité'];
  const contexte = contexteApp({
    id: 'maison', prive: true, mode: lireOuvertureApps(), choix: vues, accueil: vues[0],
    autorise: () => !exemple && autorise(),
  });
  let piece = pieceInitiale, donneesEnergie = exemple ? DEMO_ENERGIE : null,
    donneesEnedis = exemple ? { ...DEMO_ENERGIE.maison, demo: true } : null, periode = 'jour', appareil = '';
  const navigationEnergie = { ...NAVIGATION_ENERGIE };
  const lectures = new Map();
  const controle = new AbortController();
  const panneaux = new Map();
  const files = new Map();
  const cartes = new Map();
  const vuesEnergie = new Map();
  let actif, enScene = false, scenesNatives = [], lampes = [], demo = false, historique;
  let boucle, relecture, revision = 0, inventaire, sections = [];
  let scenesChargees, energieAffichee = false, energieParLampe = new Map(), frises = new Map();
  const vide = (texte) => el('p', { classe: 'maison-vide', role: 'status', texte });
  const boutons = new Map();
  for (const nom of vues) {
    const index = panneaux.size;
    const id = 'maison-onglet-' + index;
    const panneau = el('div', { classe: 'maison-panneau', id: 'maison-panneau-' + index, role: 'tabpanel',
      'aria-labelledby': id, inert: true, tabindex: '0' });
    panneaux.set(nom, panneau);
    contenu.append(panneau);
    const b = el('button', { type: 'button', role: 'tab', id, 'aria-controls': panneau.id, 'aria-selected': 'false', tabindex: '-1', texte: nom });
    b.addEventListener('click', () => selectionnerVue(nom));
    b.addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const i = vues.indexOf(nom);
      const prochain = e.key === 'Home' ? vues[0] : e.key === 'End' ? vues.at(-1)
        : vues[(i + (e.key === 'ArrowRight' ? 1 : vues.length - 1)) % vues.length];
      boutons.get(prochain).focus(); selectionnerVue(prochain);
    });
    boutons.set(nom, b); onglets.append(b);
  }

  const panneauMaison = panneaux.get('Maison');
  panneauMaison.classList.add('maison-panneau-maison');
  const scenes = el('div', { classe: 'maison-scenes', role: 'group', 'aria-label': 'Scènes' });
  const salles = el('div', { classe: 'maison-salles' });
  const tele = el('section', { classe: 'maison-piece', 'aria-label': 'Télé', hidden: true });
  const aucuneLampe = vide('Chargement des lumières…');
  // Cause d'un problème de source (pont Hue injoignable, compte AiDot bloqué…), sans adresse ni secret.
  const alerteLampes = el('p', { classe: 'maison-feuille-note', role: 'status', hidden: true });
  let lampesLues = false, lampesEnEchec = false, activiteEnEchec = false, appareilsTelecommande, freeboxTelecommande, signatureTele;
  const resume = exemple ? null : creerResume({
    voirInjoignable: () => {
      const cible = salles.querySelector('.maison-tuile.etat-indisponible');
      cible?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      cible?.focus();
    },
    ouvrirElectricite: () => { selectionnerVue('Électricité'); boutons.get('Électricité').focus({ preventScroll: true }); },
    ouvrirActivite: (source) => ouvrirActivite(source),
  });
  panneauMaison.append(...[resume?.noeud, alerteLampes, scenes, aucuneLampe, salles].filter(Boolean));
  salles.append(tele);

  function afficherResume() {
    if (!resume || controle.signal.aborted) return;
    resume.actualiser({
      lampes: lampesLues ? etatsLampes() : lampesEnEchec ? null : undefined,
      enedis: donneesEnedis ?? undefined, evenements: evenements ?? (activiteEnEchec ? null : undefined),
    });
  }

  function message(texte) {
    if (controle.signal.aborted) return;
    statut.textContent = texte;
    statut.hidden = !texte;
  }

  function relireApresCommande() {
    if (controle.signal.aborted) return;
    clearTimeout(relecture);
    relecture = setTimeout(() => { void actualiserLampes(true); }, 400);
  }

  function fileLampe(lampe) {
    if (!files.has(lampe.id)) {
      const file = creerCommandesLampe(lampe, (action, valeur) => envoyerCommandeLampe(lampe.id, action, valeur), () => {
        if (controle.signal.aborted) return;
        cartes.get(lampe.id)?.actualiser();
        afficherResume();
        if (!file.enCours()) relireApresCommande();
      });
      files.set(lampe.id, { file, revision: 0 });
    }
    return files.get(lampe.id);
  }

  function commander(lampe, action, valeur, pause) {
    const entree = fileLampe(lampe);
    entree.revision = ++revision;
    return entree.file.ajouter(action, valeur, pause);
  }

  function reafficherTrait() {
    if (!dialogue.open || controle.signal.aborted) return;
    // L'ouverture d'un dialogue enfant masque le popover système du parent.
    const trait = dialogue.querySelector('.trait-accueil[popover]');
    if (trait && !trait.matches(':popover-open')) trait.showPopover();
  }

  const historiqueAutorise = () => !exemple && lireCsrf() !== 'essai' && !controle.signal.aborted && dialogue.open && autorise();
  const ouvrirHistorique = (id, nom, source) => ouvrirHistoriqueMaison(feuilles, {
    id, nom, source, fin: controle.signal, autorise: historiqueAutorise, surFermeture: reafficherTrait,
  });

  let feuilleLampe, ancreLampe, lampeOuverte, actualiserFeuille;
  function carteLumiere(lampe) {
    const { file } = fileLampe(lampe);
    const bloquee = () => Boolean(lampe.sansCommande || demo);
    return creerTuileLampe({
      lampe, file, bloquee,
      basculer: async () => {
        message('');
        if (await commander(lampe, file.etat().etat === 'on' ? 'eteindre' : 'allumer') === false) message('La commande a échoué.');
      },
      ouvrir: (source) => ouvrirLampe(lampe, source),
      surActualisation: () => { if (lampeOuverte === lampe.id) actualiserFeuille(); },
    });
  }

  function ouvrirLampe(lampe, source) {
    if (feuilleLampe?.open || lampe.sansCommande || demo || controle.signal.aborted || !dialogue.open) return;
    const feuille = creerFeuilleLampe({ file: fileLampe(lampe).file, source, signal: controle.signal,
      commander: (action, valeur, pause) => commander(lampe, action, valeur, pause),
      autorise: () => !demo && !controle.signal.aborted && dialogue.open });
    feuilleLampe = feuille.dialogue;
    ancreLampe = source;
    lampeOuverte = lampe.id;
    actualiserFeuille = feuille.actualiser;
    // Suivi du jour et historique, propres à l’app (la feuille est partagée avec le widget).
    const minutes = energieParLampe.get(lampe.id);
    const periodes = frises.get(lampe.id);
    const suivi = [
      Number.isFinite(minutes) ? el('p', { classe: 'maison-lumiere-duree', texte: `${formatDuree(minutes)} aujourd’hui` }) : null,
      periodes ? creerFrise(lampe, periodes) : null,
      !exemple && !lampe.groupe && /^[a-f0-9]{24}$/.test(lampe.id) && lireCsrf() !== 'essai'
        ? el('button', { type: 'button', classe: 'maison-pastille', texte: 'Historique', 'aria-haspopup': 'dialog',
          onclick: () => { feuilleLampe.close(); ouvrirHistorique(lampe.id, lampe.nom || 'la lumière', source); } }) : null,
    ].filter(Boolean);
    if (suivi.length) feuilleLampe.append(el('div', { classe: 'maison-detail-suivi' }, suivi));
    feuilleLampe.addEventListener('close', () => {
      lampeOuverte = null;
      reafficherTrait();
    }, { once: true });
    ouvrirFeuilleMaison(feuilles, feuilleLampe);
  }

  function creerFrise(lampe, periodes) {
    const piste = svg('svg', { viewBox: '0 0 100 8', preserveAspectRatio: 'none', class: 'maison-frise', role: 'img', 'aria-label': 'Historique des dernières 24 heures pour ' + (lampe.nom || 'la lumière') });
    for (const periode of periodes) {
      const debut = Number(periode.debut) * 1000, fin = Number(periode.fin) * 1000;
      if (!Number.isFinite(debut) || !Number.isFinite(fin)) continue;
      const gauche = Math.max(0, Math.min(100, 100 * (debut - historique.debut) / (historique.fin - historique.debut)));
      const largeur = Math.max(0, Math.min(100 - gauche, 100 * (fin - debut) / (historique.fin - historique.debut)));
      const nom = periode.etat === 'on' ? 'Allumée' : periode.etat === 'off' ? 'Éteinte' : 'Indisponible';
      piste.append(svg('rect', { x: gauche, width: largeur, height: 8, y: 0, class: 'maison-frise-segment ' + periode.etat },
        [svg('title', { texte: `${nom} · ${heureFrise.format(debut)} → ${heureFrise.format(fin)}` })]));
    }
    return el('div', { classe: 'maison-frise-bloc' }, el('span', { texte: '24 h' }), piste);
  }

  function etatsLampes() { return lampes.map((l) => fileLampe(l).file.etat()); }

  function afficherScenes() {
    scenes.replaceChildren(...[...scenesNatives.map((sc) => [sc, true]), ...SCENES.map((sc) => [sc, false])]
      .map(([sc, native]) => el('button', { type: 'button', classe: 'maison-scene verre-reflet' + (native ? ' maison-scene-native' : ''),
        onclick: () => lancerScene(sc, native), texte: sc.nom })));
    actualiserBoutonsScenes();
  }

  function actualiserBoutonsScenes() {
    for (const bouton of scenes.children) bouton.disabled = enScene || demo;
  }

  async function lancerScene(scene, native) {
    if (enScene || demo) return;
    const commandes = native ? [] : planScene(scene.id, etatsLampes().filter((l) => !l.groupe && !l.sansCommande));
    if (!native && !commandes.length) { message('Rien à changer : les lumières sont déjà dans cet état.'); return; }
    enScene = true;
    actualiserBoutonsScenes();
    message(`${scene.nom} : en cours…`);
    try {
      if (native) {
        const rep = await api('prive/scenes/activer', { method: 'POST', corps: { id: scene.id } });
        message(rep.ok ? `${scene.nom} : terminé.` : rep.statut === 409
          ? 'Une scène est déjà en cours.' : `${scene.nom} : impossible (lampe indisponible ?).`);
      } else {
        const resultats = await Promise.all(commandes.map(({ lampe, action, valeur }) =>
          commander(lampe, action === 'basculer' ? (lampe.etat === 'on' ? 'eteindre' : 'allumer') : action, valeur)));
        const echecs = resultats.filter((ok) => ok === false).length;
        message(echecs ? `${scene.nom} : ${echecs} commande(s) ont échoué.` : `${scene.nom} : terminé.`);
      }
    } catch { message(`${scene.nom} : impossible.`); }
    finally {
      enScene = false;
      actualiserBoutonsScenes();
      relireApresCommande();
    }
  }

  function navigation(zone, liste, choix, selectionner) {
    const boutons = liste.map(([id, nom]) => {
      const bouton = el('button', { type: 'button', classe: 'maison-pastille', texte: nom,
        'aria-pressed': String(choix === id), onclick: () => {
          for (const [cle, b] of boutons) b.setAttribute('aria-pressed', String(cle === id));
          selectionner(id);
        } });
      return [id, bouton];
    });
    zone.replaceChildren(...boutons.map(([, bouton]) => bouton));
  }

  const signatureLampe = (l) => JSON.stringify([l.nom, l.groupe, l.sansCommande]);
  function afficherInventaire(prochaines) {
    const groupes = grouperLumieresParPiece(prochaines);
    const description = JSON.stringify(groupes.map(({ nom, lampes }) => [nom, lampes.map((l) =>
      [l.id, signatureLampe(l)])]));
    if (inventaire === description) return;
    inventaire = description;
    if (!scenes.childElementCount) afficherScenes();
    const anciennesCartes = new Map(cartes);
    cartes.clear();
    for (const noeud of sections) noeud.remove();
    sections = groupes.map(({ nom, lampes }) => {
      const noeuds = lampes.map((l) => {
        const ancienne = anciennesCartes.get(l.id);
        const signature = signatureLampe(l);
        const carte = ancienne?.signature === signature ? ancienne : { ...carteLumiere(l), signature };
        cartes.set(l.id, carte);
        return carte.noeud;
      });
      const titre = nom === 'Autres' ? 'Sans pièce' : nom;
      const noeud = el('section', { classe: 'maison-piece', 'aria-label': titre },
        el('h2', { tabindex: -1 }, dessinerIcone(nom), el('span', { texte: titre })),
        el('div', { classe: 'maison-grille-lumieres' }, noeuds));
      tele.before(noeud);
      // Ouverture depuis une pièce précise : la montrer et y placer le focus, une seule fois.
      if (piece === nom) {
        piece = null;
        queueMicrotask(() => noeud.querySelector('h2').focus());
      }
      return noeud;
    });
    if (feuilleLampe?.open && !ancreLampe?.isConnected) feuilleLampe.close();
  }

  // Une lecture à la fois par source. Les données déjà affichées restent visibles si le rafraîchissement échoue.
  function lire(nom, url, age, succes, echec, force = false) {
    if (controle.signal.aborted) return;
    if (!lectures.has(nom)) lectures.set(nom, { date: -Infinity });
    const lecture = lectures.get(nom);
    if (lecture.promesse) return lecture.promesse;
    if (!force && performance.now() - lecture.date < age) return;
    lecture.promesse = jsonGet('/admin/api/prive/' + url, { signal: controle.signal }).then((donnees) => {
      if (controle.signal.aborted) return;
      lecture.date = performance.now();
      succes(donnees);
    }).catch(() => {
      if (!controle.signal.aborted) echec?.();
    }).finally(() => { lecture.promesse = null; });
    return lecture.promesse;
  }

  function actualiserLampes(force = false) {
    const enCours = lectures.get('lampes')?.promesse;
    if (force && enCours) return enCours.then(relireApresCommande);
    const avant = revision;
    const occupees = new Set([...files].filter(([, { file }]) => file.enCours()).map(([id]) => id));
    return lire('lampes', 'lumieres', 15_000, (d) => {
      const prochaines = Array.isArray(d.elements) ? d.elements : [];
      // Les entrées de démonstration peuvent ne pas avoir d'identifiant de commande.
      lampes = prochaines.map((l, i) => l.id ? l : { ...l, id: 'demo-' + i, sansCommande: true });
      demo = Boolean(d.demo);
      lampesLues = true;
      lampesEnEchec = false;
      const problemes = Array.isArray(d.problemes) ? d.problemes.filter((p) => typeof p === 'string') : [];
      alerteLampes.textContent = problemes.join(' · ');
      alerteLampes.hidden = !problemes.length;
      for (const lampe of lampes) {
        const entree = fileLampe(lampe);
        if (entree.revision <= avant && !occupees.has(lampe.id)) entree.file.synchroniser(lampe);
      }
      const ids = new Set(lampes.map((l) => l.id));
      for (const [id, { file }] of files) if (!ids.has(id) && !file.enCours()) files.delete(id);
      afficherInventaire(lampes);
      aucuneLampe.hidden = Boolean(lampes.length);
      aucuneLampe.textContent = 'Aucune lumière trouvée.';
      actualiserBoutonsScenes();
      for (const carte of cartes.values()) carte.actualiser();
      afficherResume();
      if ([...files.values()].some(({ file }) => file.enAttenteConfirmation())) relireApresCommande();
    }, () => {
      if (!lampes.length) aucuneLampe.textContent = 'Lumières indisponibles.';
      lampesEnEchec = !lampes.length;
      for (const { file } of files.values()) file.indisponible();
      for (const carte of cartes.values()) carte.actualiser();
      afficherResume();
      if ([...files.values()].some(({ file }) => file.enAttenteConfirmation())) relireApresCommande();
    }, force);
  }

  function actualiserHistorique() {
    return lire('historique', 'lumieres/historique', 60_000, (d) => {
      historique = d;
      frises = new Map(d.fin > d.debut ? (d.lampes ?? []).filter((l) => Array.isArray(l.periodes)).map((l) => [l.id, l.periodes]) : []);
    });
  }

  function afficherReglages(retour, focusTarif = false) {
    ouvrirReglagesMaison(feuilles, {
      scenes: scenesChargees, retour, focusTarif,
      apresTarif: (disposition) => {
        surDisposition(disposition);
        if (dialogue.open) void actualiserEnergie(true);
      },
      apresLumieres: () => { if (dialogue.open) void actualiserLampes(true); },
    });
  }

  async function reessayerEnergie(bouton, actualiser) {
    if (bouton.getAttribute('aria-disabled') === 'true') return;
    bouton.setAttribute('aria-disabled', 'true');
    bouton.textContent = 'Chargement…';
    await actualiser();
    bouton.removeAttribute('aria-disabled');
    bouton.textContent = 'Réessayer';
  }

  function afficherEnergie(focus) {
    const panneau = panneaux.get('Électricité');
    const element = document.activeElement;
    const ancienPanneau = panneau.querySelector('.energie-panneau');
    const memeVue = ancienPanneau?.dataset.vue === navigationEnergie.vue;
    const position = memeVue ? ancienPanneau.scrollTop : 0;
    const releve = memeVue && panneau.contains(element) && element.dataset.energieChamp?.startsWith('releve-')
      ? element.selectedOptions[0]?.textContent : null;
    if (!focus && panneau.contains(element)) {
      const { vueEnergie: vue, energieChamp: champ, periodeLinky, periodeBilan, periode: periodeAppareil } = element.dataset;
      if (vue) focus = `[data-vue-energie="${vue}"]`;
      else if (champ) focus = `[data-energie-champ="${champ}"]`;
      else if (periodeLinky) focus = `[data-periode-linky="${periodeLinky}"]`;
      else if (periodeBilan) focus = `[data-periode-bilan="${periodeBilan}"]`;
      else if (periodeAppareil) focus = `[data-periode="${periodeAppareil}"]`;
    }
    const cle = JSON.stringify([periode, appareil, navigationEnergie]);
    if (!vuesEnergie.has(cle)) {
      if (vuesEnergie.size >= 8) vuesEnergie.delete(vuesEnergie.keys().next().value);
      vuesEnergie.set(cle, vueEnergie(donneesEnergie, periode,
        (id) => { periode = id; afficherEnergie(`[data-periode="${id}"]`); },
        appareil, (id) => { appareil = id; afficherEnergie('[data-energie-champ="appareil"]'); }, donneesEnedis,
        { ...navigationEnergie }, (champ, valeur) => {
          navigationEnergie[champ === 'analyse' ? 'periodeLinky' : champ] = valeur;
          afficherEnergie(champ === 'vue' ? (valeur === 'bilan' ? '[data-energie-champ="avance"]' : `[data-vue-energie="${valeur}"]`)
            : champ === 'periodeBilan' ? `[data-periode-bilan="${valeur}"]` : champ === 'periodeLinky' ? `[data-periode-linky="${valeur}"]` : `[data-energie-champ="${champ}"]`);
        }, exemple ? {} : {
          ouvrirTarif: (e) => afficherReglages(e.currentTarget, true),
          reessayerLinky: (e) => void reessayerEnergie(e.currentTarget, () => actualiserEnedis(true)),
          reessayerAppareils: (e) => void reessayerEnergie(e.currentTarget, () => actualiserEnergie(true, false)),
        }));
    }
    const vue = vuesEnergie.get(cle);
    if (panneau.firstChild === vue) return;
    panneau.replaceChildren(vue);
    const nouveauPanneau = vue.querySelector('.energie-panneau');
    nouveauPanneau.scrollTop = position;
    if (focus) {
      // L’élément d’origine a pu disparaître (« Réessayer » réussi) : onglet actif, sinon « Avancé ».
      const cible = vue.querySelector(focus) ?? vue.querySelector('[aria-selected="true"], [data-energie-champ="avance"]');
      const option = releve && [...(cible?.options ?? [])].find((o) => o.textContent === releve);
      if (option) cible.value = option.value;
      cible?.focus({ preventScroll: true });
    }
  }

  function actualiserEnergie(force = false, avecLinky = true) {
    if (exemple) return;
    const enCours = lectures.get('energie')?.promesse;
    if (force && enCours) return enCours.then(() => actualiserEnergie(true, avecLinky));
    const lampes = lire('energie', 'maison/energie', 60_000, (d) => {
      donneesEnergie = d;
      vuesEnergie.clear();
      energieParLampe = new Map((d.lampes ?? []).map((l) => [l.id, l.jours.find((j) => j.date === d.aujourdhui)?.minutes]));
      if (energieAffichee) afficherEnergie();
    }, () => {
      if (donneesEnergie && !donneesEnergie.erreur) return;
      donneesEnergie = { erreur: true };
      vuesEnergie.clear();
      if (energieAffichee) afficherEnergie();
    }, force);
    return avecLinky ? Promise.all([lampes, actualiserEnedis(force)]) : lampes;
  }

  function actualiserEnedis(force = false) {
    return lire('enedis', 'enedis', 60_000, (d) => {
      donneesEnedis = d;
      vuesEnergie.clear();
      if (energieAffichee) afficherEnergie();
      afficherResume();
    }, () => {
      // Panne déjà signalée : la courbe affichée reste en place au lieu d’être redessinée à chaque relecture.
      if (donneesEnedis?.alerte === 'indisponible') return;
      donneesEnedis = { ...donneesEnedis, alerte: 'indisponible' };
      vuesEnergie.clear();
      if (energieAffichee) afficherEnergie();
      afficherResume();
    }, force);
  }

  const panneauCameras = panneaux.get('Caméras');
  const filtresCameras = el('nav', { classe: 'maison-pastilles maison-filtres-cameras', 'aria-label': 'Pièces des caméras' });
  const grilleCameras = el('section', { classe: 'maison-camera', 'aria-label': 'Caméras' });
  const statutCameras = vide('Chargement…');
  const cameras = new Map();
  const cleImprimante = Symbol('caméra de l’imprimante');
  // biome-ignore lint/correctness/noUnusedVariables: chargementCameraImprimante sert de verrou (`??=`), que Biome ne compte pas comme une lecture.
  let filtreCamera = null, cameraImprimante, chargementCameraImprimante, imprimanteCamera, chargerEtatImprimante, listeCameras = [], signatureGrilleCameras;
  const atelierAccessible = () => !exemple && autorise() && moduleDisponible('atelier3d') &&
    Boolean(lireCsrf() && lireCsrf() !== 'essai');

  // Grille des caméras (#510) : les tuiles 16:9 prennent la plus grande taille qui tient dans la place restante,
  // selon le nombre de caméras affichées. Sous 200 px, la grille reprend son placement libre (le téléphone peut défiler).
  function ajusterGrilleCameras() {
    const nombre = [...grilleCameras.children].filter((tuile) => !tuile.hidden).length;
    // Page réduite à l’échelle (iPad) : les positions mesurées sont ramenées en pixels CSS avant le calcul.
    const cadre = contenu.getBoundingClientRect(), echelle = cadre.height / contenu.offsetHeight || 1;
    const zone = contenu.clientHeight - (grilleCameras.getBoundingClientRect().top - cadre.top) / echelle
      - parseFloat(getComputedStyle(contenu).paddingBottom || '0');
    const { colonnes, largeur, hauteur } = dispositionCameras({ nombre, largeur: grilleCameras.clientWidth, hauteur: zone });
    const ajustee = largeur >= 200;
    const valeurs = ajustee ? { '--camera-colonnes': String(colonnes), '--camera-largeur': Math.floor(largeur) + 'px',
      '--camera-hauteur': Math.floor(hauteur) + 'px', '--camera-zone': Math.floor(zone) + 'px' } : {};
    // L'observateur suit aussi la grille : on ne réécrit rien si la mesure ne change pas, pour ne jamais relancer de cycle.
    const signature = JSON.stringify(valeurs);
    if (signature === signatureGrilleCameras) return;
    signatureGrilleCameras = signature;
    grilleCameras.classList.toggle('maison-camera-ajustee', ajustee);
    for (const [propriete, valeur] of Object.entries(valeurs)) grilleCameras.style.setProperty(propriete, valeur);
  }
  const mesureCameras = new ResizeObserver(() => { if (actif === 'Caméras') ajusterGrilleCameras(); });
  mesureCameras.observe(contenu);
  mesureCameras.observe(grilleCameras);
  controle.signal.addEventListener('abort', () => mesureCameras.disconnect(), { once: true });

  function rafraichirFiltresCameras() {
    if (filtreCamera !== null && !cameras.has(filtreCamera)) filtreCamera = null;
    // Un seul ordre pour les tuiles et les filtres, indépendant de l'ordre d'arrivée des réponses.
    const ordre = ordonnerCameras(listeCameras.filter((id) => cameras.has(id)), cameras.has(cleImprimante) ? cleImprimante : null);
    const tuiles = ordre.map((cle) => cameras.get(cle).tuile);
    if (tuiles.length !== grilleCameras.childElementCount || tuiles.some((tuile, i) => grilleCameras.children[i] !== tuile)) {
      grilleCameras.append(...tuiles);
    }
    function filtrer(id) {
      filtreCamera = id;
      for (const [cle, { tuile }] of cameras) tuile.hidden = id !== null && id !== cle;
      ajusterGrilleCameras();
    }
    navigation(filtresCameras, [[null, 'Toutes les caméras'], ...ordre.map((cle) => [cle, cameras.get(cle).nom])],
      filtreCamera, filtrer);
    filtresCameras.hidden = !cameras.size;
    statutCameras.hidden = Boolean(cameras.size);
    filtrer(filtreCamera);
  }

  function actualiserCameraImprimante() {
    if (!atelierAccessible()) {
      if (!cameraImprimante) return;
      cameraImprimante.detruire();
      cameraImprimante = null;
      imprimanteCamera = null;
      chargerEtatImprimante = null;
      lectures.delete('camera-imprimante');
      cameras.get(cleImprimante).tuile.remove();
      cameras.delete(cleImprimante);
      rafraichirFiltresCameras();
      return;
    }
    if (actif !== 'Caméras') return;
    if (!cameraImprimante) {
      chargementCameraImprimante ??= import('/app/modules/atelier3d/visionneuse-camera.js').then(({ creerVisionneuseCamera }) => {
        if (controle.signal.aborted || !atelierAccessible()) return;
        const nom = 'Imprimante 3D';
        const etat = el('strong', { texte: 'Vérification de l’état…' });
        const aide = el('small', { texte: 'Ouvrir le direct' });
        // Pas d'aperçu : la caméra de l'imprimante ne démarre que sur geste. La tuile montre un état clair à la place.
        const bouton = el('button', { type: 'button', classe: 'camera-voile', disabled: true,
          'aria-label': nom + ' : ouvrir le direct', 'aria-haspopup': 'dialog',
          onclick: () => cameraImprimante.ouvrir(imprimanteCamera, bouton) },
        el('span', { classe: 'maison-camera-pictogramme', 'aria-hidden': 'true' }, iconeMono('camera')), etat, aide);
        const tuile = el('article', { classe: 'carte prive-carte camera maison-camera-imprimante' },
          el('header', {}, el('h3', {}, iconeMono('camera'), el('span', { texte: nom }))),
          el('div', { classe: 'camera-cadre' }, bouton));
        // Même lecteur plein écran que les autres caméras ; seules les commandes utiles à l'imprimante y figurent (#875).
        const camera = cameraImprimante = creerVisionneuseCamera({ fenetre: true, surFermeture: reafficherTrait,
          autorise: (id) => Boolean(id && id === imprimanteCamera && actif === 'Caméras' && dialogue.open &&
            !controle.signal.aborted && atelierAccessible()),
        });
        cameras.set(cleImprimante, { nom, tuile });
        rafraichirFiltresCameras();
        function afficherEtat(d) {
          if (cameraImprimante !== camera) return;
          imprimanteCamera = d?.camera_disponible === true && typeof d.imprimante === 'string' &&
            /^[a-f0-9]{32}$/.test(d.imprimante) ? d.imprimante : null;
          etat.textContent = imprimanteCamera ? 'Caméra disponible' : 'Caméra indisponible';
          aide.hidden = !imprimanteCamera;
          bouton.disabled = !imprimanteCamera;
          camera.actualiser(imprimanteCamera);
        }
        chargerEtatImprimante = () => lire('camera-imprimante', 'atelier3d/etat', 15_000, afficherEtat, () => afficherEtat(null));
        actualiserCameraImprimante();
      }).catch(() => {}).finally(() => { chargementCameraImprimante = null; });
      return;
    }
    chargerEtatImprimante?.();
  }

  addEventListener('modules-actifs', actualiserCameraImprimante, { signal: controle.signal });
  controle.signal.addEventListener('abort', () => cameraImprimante?.detruire(), { once: true });

  // Apple Maison (HomeKit) : le bouton n'apparaît que si l'installation a réservé une adresse LAN au pont.
  const boutonHomekit = el('button', { type: 'button', classe: 'maison-pastille maison-ouvrir-homekit', hidden: true,
    'aria-haspopup': 'dialog', texte: 'Apple Maison', onclick: async (e) => {
      const bouton = e.currentTarget;
      const r = await lireHomekit();
      if (r.ok && r.donnees?.disponible) ouvrirFeuilleHomekit(feuilles, { etat: r.donnees, retour: bouton });
    } });
  const barreCameras = el('div', { classe: 'maison-cameras-barre' }, filtresCameras, boutonHomekit);
  function afficherCameras() {
    if (!panneauCameras.childElementCount) {
      panneauCameras.append(barreCameras, grilleCameras, statutCameras);
      if (!exemple) void lireHomekit().then((r) => { boutonHomekit.hidden = !(r.ok && r.donnees?.disponible); });
    }
    rafraichirFiltresCameras();
    lire('cameras', 'camera/liste', Infinity, (d) => {
      listeCameras = [...d.cameras];
      for (const id of d.cameras) {
        const nom = id.slice(0, 1).toUpperCase() + id.slice(1).replaceAll('_', ' ');
        const tuile = cameraWidget({ config: { camera: id }, label: nom }, { rafraichir: false, signal: controle.signal,
          texteVoile: 'Aperçu flouté · Ouvrir le direct',
          surFermeture() {
            reafficherTrait();
            const releve = lectures.get('activite');
            if (releve) releve.date = -Infinity;
          } });
        cameras.set(id, { nom, tuile });
      }
      statutCameras.textContent = 'Aucune caméra disponible.';
      rafraichirFiltresCameras();
    }, () => { statutCameras.textContent = 'Caméras indisponibles.'; });
  }

  const filtresActivite = el('nav', { classe: 'maison-pastilles', 'aria-label': 'Filtrer l’activité' });
  const journalActivite = el('div', { classe: 'maison-activite-journal' });
  let evenements, signatureActivite, filtreActivite = 'tout', pageActivite = 0, appleTvPresente = false;
  const plusRecent = el('button', { type: 'button', texte: 'Plus récent', onclick: () => afficherPageActivite(pageActivite - 1) });
  const plusAncien = el('button', { type: 'button', texte: 'Plus ancien', onclick: () => afficherPageActivite(pageActivite + 1) });
  const numeroPageActivite = el('span', { role: 'status' });
  const paginationActivite = el('nav', { classe: 'maison-pagination-activite', 'aria-label': 'Pages de l’activité', hidden: true },
    plusRecent, numeroPageActivite, plusAncien);
  const resumeTv = el('p', { classe: 'maison-appletv-etat' });
  const sectionTv = el('section', { classe: 'maison-appletv', hidden: true },
    el('h2', { texte: 'Apple TV' }), resumeTv);
  let feuilleActivite;

  function ouvrirActivite(source) {
    if (exemple || feuilleActivite?.open || controle.signal.aborted) return;
    const titre = el('h1', { id: 'maison-journal-titre', texte: 'Activité' });
    const historiqueTv = historiqueAutorise() ? el('button', { type: 'button', classe: 'maison-pastille', texte: 'Historique de l’Apple TV',
      'aria-haspopup': 'dialog', onclick: () => { feuilleActivite.close(); ouvrirHistorique('appletv', 'Apple TV', source); } }) : null;
    const feuille = feuilleActivite = el('dialog', { classe: 'maison-feuille maison-journal', 'aria-labelledby': titre.id },
      el('header', { classe: 'maison-feuille-entete' }, titre,
        el('form', { method: 'dialog' }, el('button', { type: 'submit', classe: 'maison-action', autofocus: true, texte: 'Terminé' }))),
      el('div', { classe: 'maison-feuille-corps' }, ...[filtresActivite, sectionTv, historiqueTv, journalActivite, paginationActivite].filter(Boolean)));
    if (!filtresActivite.childElementCount) navigation(filtresActivite, FILTRES_ACTIVITE, filtreActivite, (id) => {
      filtreActivite = id;
      void actualiserAppleTv();
      if (evenements) afficherPageActivite(0);
    });
    if (evenements) afficherPageActivite(0);
    else journalActivite.replaceChildren(vide(activiteEnEchec ? 'Activité indisponible.' : 'Chargement de l’activité…'));
    feuille.addEventListener('close', () => {
      feuille.remove();
      reafficherTrait();
      if (source?.isConnected && !controle.signal.aborted) source.focus({ preventScroll: true });
    }, { once: true });
    ouvrirFeuilleMaison(feuilles, feuille);
    void actualiserAppleTv();
    void lireActivite();
  }

  const afficheAppareils = () => filtreActivite === 'tout' || filtreActivite === 'appareils';
  function actualiserAppleTv() {
    sectionTv.hidden = !appleTvPresente || !afficheAppareils();
    if (!afficheAppareils()) return;
    return lire('appletv', 'service/appletv', 15_000, (d) => {
      appleTvPresente = d.demo !== true;
      sectionTv.hidden = !appleTvPresente || !afficheAppareils();
      const { titre, app, etat } = resumeAppleTv(d);
      const description = [etat, titre, app].filter((v) => typeof v === 'string' && v && v !== '—').join(' · ');
      resumeTv.textContent = description || 'État indisponible';
      resumeTv.title = resumeTv.textContent;
    }, () => {
      resumeTv.textContent = 'Apple TV indisponible';
      resumeTv.title = resumeTv.textContent;
    });
  }

  function afficherPageActivite(index = pageActivite) {
    const focus = document.activeElement;
    const { page, pages } = rendreActiviteMaison(journalActivite, evenements, filtreActivite, { page: index });
    pageActivite = page;
    paginationActivite.hidden = pages < 2;
    numeroPageActivite.textContent = pages > 1 ? `Page ${page + 1} sur ${pages}` : '';
    plusRecent.disabled = page === 0;
    plusAncien.disabled = page + 1 >= pages;
    if (paginationActivite.contains(focus)) {
      if (paginationActivite.hidden) filtresActivite.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      else if (focus === plusRecent && plusRecent.disabled) plusAncien.focus({ preventScroll: true });
      else if (focus === plusAncien && plusAncien.disabled) plusRecent.focus({ preventScroll: true });
    }
  }

  function lireActivite() {
    return lire('activite', 'maison/activite', 15_000, (d) => {
      const signature = JSON.stringify([jourActiviteMaison(), d.evenements]);
      if (signature === signatureActivite) return;
      signatureActivite = signature;
      evenements = d.evenements ?? [];
      activiteEnEchec = false;
      afficherPageActivite();
      afficherResume();
    }, () => {
      if (evenements) return;
      activiteEnEchec = true;
      journalActivite.replaceChildren(vide('Activité indisponible.'));
      afficherResume();
    });
  }

  // Télécommandes en tuiles. La section n’est pas reconstruite sous une feuille ouverte.
  function afficherTele() {
    const note = messageFreebox(freeboxTelecommande);
    const signature = JSON.stringify([appareilsTelecommande, note]);
    if (signature === signatureTele || document.querySelector('.telecommande-feuille[open]')) return;
    signatureTele = signature;
    const focalise = tele.contains(document.activeElement) ? document.activeElement.dataset.appareil : null;
    const tuiles = (appareilsTelecommande ?? []).map((a) => {
      const nom = a.id === 'appletv' ? 'Apple TV' : 'Freebox Player';
      const bouton = boutonTelecommande(a.id, { surFermeture: reafficherTrait });
      if (!bouton) return null;
      bouton.className = 'maison-tuile verre-reflet';
      bouton.dataset.appareil = a.id;
      bouton.setAttribute('aria-label', `Télécommande ${nom} : ${etatTelecommande(a)}`);
      bouton.firstElementChild.classList.add('maison-tuile-picto');
      bouton.lastChild.replaceWith(el('span', { classe: 'maison-tuile-texte' }, el('strong', { texte: nom }),
        el('small', { classe: 'maison-tuile-etat', texte: etatTelecommande(a) })));
      return bouton;
    }).filter(Boolean);
    const message = appareilsTelecommande === null ? 'Télécommandes indisponibles.' : note;
    tele.replaceChildren(el('h2', {}, dessinerIcone('salon'), el('span', { texte: 'Télé' })),
      el('div', { classe: 'maison-grille-lumieres' }, tuiles), ...(message ? [vide(message)] : []));
    tele.hidden = !tuiles.length && !message;
    if (focalise) tele.querySelector(`[data-appareil="${focalise}"]`)?.focus({ preventScroll: true });
  }

  function lireAppareils() {
    return lire('telecommande', 'telecommande', 15_000, ({ appareils, freebox }) => {
      appareilsTelecommande = Array.isArray(appareils) ? appareils : [];
      freeboxTelecommande = freebox;
      afficherTele();
    }, () => {
      appareilsTelecommande = null;
      afficherTele();
    });
  }

  function rafraichirVue() {
    if (exemple) { if (actif === 'Maison') void actualiserLampes(); return; }
    if (actif === 'Maison') {
      void actualiserLampes();
      void actualiserHistorique();
      void actualiserEnergie();
      void lireActivite();
      void lireAppareils();
    } else if (actif === 'Électricité') void actualiserEnergie();
    else if (actif === 'Caméras') actualiserCameraImprimante();
    if (feuilleActivite?.open) { void lireActivite(); void actualiserAppleTv(); }
  }

  function selectionnerVue(nom) {
    contexte.retenir(nom);
    afficherVue(nom);
  }

  function afficherVue(nom) {
    if (actif === nom) return;
    if (actif === 'Caméras') cameraImprimante?.fermer();
    // Remettre le défilement à zéro avant le changement évite de forcer le calcul de la nouvelle vue.
    if (actif) { contenu.scrollTop = 0; message(''); }
    actif = nom;
    for (const [libelle, bouton] of boutons) {
      const selectionne = libelle === nom;
      bouton.setAttribute('aria-selected', String(selectionne));
      bouton.tabIndex = selectionne ? 0 : -1;
      panneaux.get(libelle).toggleAttribute('inert', !selectionne);
    }
    const panneau = panneaux.get(nom);
    if (nom === 'Électricité' && !panneau.childElementCount) {
      panneau.append(vide('Chargement de l’énergie…'));
      // L'onglet s'affiche avant le premier calcul des graphiques.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (controle.signal.aborted) return;
        energieAffichee = true;
        afficherEnergie();
      }));
    }
    if (nom === 'Caméras') afficherCameras();
    rafraichirVue();
  }

  function fermerFenetre() {
    if (!dialogue.open) return;
    if (dialogue.requestClose) dialogue.requestClose();
    else dialogue.dispatchEvent(new Event('cancel', { cancelable: true }));
  }
  if (!('closedBy' in dialogue)) dialogue.addEventListener('click', (e) => {
    if (e.target !== dialogue) return;
    const { left, right, top, bottom } = dialogue.getBoundingClientRect();
    if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) fermerFenetre();
  });
  let dernierY = 0;
  contenu.addEventListener('scroll', () => {
    const y = contenu.scrollTop;
    onglets.classList.toggle('reduite', y > dernierY && y > 80);   // barre d'onglets réduite en descendant, rouverte en remontant
    dernierY = y;
  }, { passive: true });
  let gesteY = 0;
  barre.addEventListener('pointerdown', (e) => { gesteY = e.clientY; });
  barre.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch' && innerWidth < 760 && e.clientY - gesteY > 100) fermerFenetre(); });
  dialogue.addEventListener('close', () => {
    controle.abort();
    clearInterval(boucle);
    clearTimeout(relecture);
    fermerDirectCamera();
    feuilles.remove();
    dialogue.remove();
    document.body.classList.remove('maison-ouverte');
  }, { once: true });
  afficherVue(contexte.ouvrir(onglet === undefined && pieceInitiale !== null ? 'Maison' : ANCIENNES_VUES[onglet] ?? onglet));
  if (!exemple) {
    scenesChargees = lire('scenes', 'scenes', Infinity, (d) => {
      scenesNatives = Array.isArray(d.elements) ? d.elements.slice(0, 70) : [];
      afficherScenes();
    });
    // Les réglages attendent la même liste que le panneau de scènes.
    scenesChargees = scenesChargees.then(() => [...scenesNatives, ...SCENES]);
    boucle = setInterval(() => {
      if (!document.hidden && dialogue.open) rafraichirVue();
    }, 5000);
  }
  return { dialogue, feuilles, ouvrirActivite: onglet === 'Activité' ? ouvrirActivite : null };
}

export async function ouvrirMaison({ onglet, piece = null, exemple = false, source = document.activeElement, surDisposition = () => {},
  autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  const id = exemple ? 'maison-exemple' : 'maison';
  // Une destination explicite repart de ses propres paramètres, même si une fenêtre est réduite.
  if (onglet !== undefined || piece !== null) fermerFenetreReduite(id);
  else if (restaurerFenetre(id)) return document.querySelector('.maison-fenetre[open]');
  if (document.querySelector('.maison-fenetre')) return null;
  // La fenêtre et ses images de caméra attendent le chargement de la règle de flou.
  await chargerFeuilleMaison();
  if (!autorise() || document.body.classList.contains('edition') || document.querySelector('.maison-fenetre')) return null;
  const { dialogue, feuilles, ouvrirActivite } = fabriquerFenetre({ onglet, pieceInitiale: piece, exemple, autorise,
    surDisposition: (disposition) => { if (autorise()) surDisposition(disposition); } });
  // Les feuilles sont des dialogues autonomes, empilés au-dessus de Maison.
  document.body.append(dialogue, feuilles);
  // Le dialogue natif rend le focus à l’élément actif lors de l’ouverture, même quand un toucher ne focalise pas le lanceur.
  if (source?.isConnected && source !== document.body) source.focus({ preventScroll: true });
  equiperFenetre(dialogue, dialogue.querySelector('.maison-entete'), {
    id, titre: 'Maison', systeme: 'maison', privee: true, autorise, source,
    surVisibilite(visible) {
      document.body.classList.toggle('maison-ouverte', visible);
      if (!visible) {
        for (const feuille of feuilles.querySelectorAll('dialog[open]')) feuille.close();
        fermerDirectCamera();
      }
    },
  });
  ouvrirActivite?.(dialogue.querySelector('[data-puce="activite"]'));
  return dialogue;
}
