import { chargerFeuilleModule, el, svg, fuseauReglages, localeReglages, formaterHeure, villeDuFuseau, equiperFenetre, restaurerFenetre, actionBarre, equiperBarreApp } from '/app/socle.js';
import { anglesAiguilles, decalageMinutes, ecartJours, libelleDecalage, estNuit, lireVilles, VILLES_MAX,
  formaterDuree, creerChrono, creerMinuteur, fuseauAffichable } from './horloge-modele.js';

import { activerAlarmes, ecranAlarmes } from './horloge-ecran-alarmes.js';
import { cadran } from './horloge-cadran.js';
import { autoriserSon, sonner } from './horloge-son.js';

const CLE_CADRANS = 'iportail-horloge-cadrans';
const CADRANS = [
  ['auto', 'Automatique'], ['numerique', 'Numérique'], ['clair', 'Cadran clair'], ['sombre', 'Cadran sombre'],
];
const CLE_VILLES = 'iportail-horloge-villes';
const VILLES_DEFAUT = ['America/New_York', 'Asia/Tokyo', 'America/Los_Angeles', 'Europe/London',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Australia/Sydney', 'Europe/Paris'];
const DUREES = [1, 3, 5, 10, 15, 30];
const VILLES_PAR_PAGE = 8;
const pictogramme = (d) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'barre-app-icone' }, svg('path', { d }));
const CROIX = 'M6 6l12 12M18 6L6 18';
const PLUS = 'M12 5v14M5 12h14';

// Hors de la fenêtre : le chronomètre et le minuteur continuent quand l'app est fermée, tant que le portail reste ouvert.
const chrono = creerChrono();
const minuteur = creerMinuteur();
let veille;

function expirerMinuteur() {
  if (minuteur.expirer()) sonner();
}

function programmerSonnerie() {
  clearTimeout(veille);
  if (minuteur.enMarche()) veille = setTimeout(() => {
    expirerMinuteur();
    programmerSonnerie();
  }, minuteur.restant());
}

function chargerStyleCommun(href, marqueur) {
  if (document.querySelector(`link[${marqueur}]`)) return;
  document.head.append(el('link', { rel: 'stylesheet', href, [marqueur]: '' }));
}

function villesEnregistrees() {
  let texte = null;
  try { texte = localStorage.getItem(CLE_VILLES); } catch { /* stockage bloqué */ }
  return lireVilles(texte, fuseauAffichable, VILLES_DEFAUT);
}

export function ouvrirApp({ source, autorise = () => true, maintenant = () => new Date() } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('horloge')) return document.querySelector('[data-app-horloge]');
  chargerStyleCommun('/app/app-source.css', 'data-app-source-style');
  void chargerFeuilleModule('horloge').catch(() => {});
  const reference = fuseauReglages();
  const jourRelatif = new Intl.RelativeTimeFormat(localeReglages(), { numeric: 'auto' });
  let villes = villesEnregistrees();
  const cadrans = new Map();
  try {
    const choix = JSON.parse(localStorage.getItem(CLE_CADRANS) ?? '{}');
    for (const fuseau of [reference, ...villes]) {
      const style = choix?.[fuseau];
      if (CADRANS.some(([id]) => id === style)) cadrans.set(fuseau, style);
    }
  } catch { /* Stockage facultatif. */ }
  let edition = false, vue = 'monde', horloges = [], seconde = -1, pageVilles = 0, vueAlarmes;
  const alarmes = activerAlarmes();

  const panneau = el('div', { classe: 'horloge-panneau', role: 'tabpanel', id: 'horloge-panneau', tabindex: 0 });
  const alertes = el('p', { classe: 'horloge-sr', role: 'status', id: 'horloge-alertes' });
  const annonceVilles = el('p', { classe: 'horloge-sr', role: 'status' });
  const bouton = (classe, texte, onclick, attributs = {}) => el('button', { type: 'button', classe, texte, onclick, ...attributs });

  function enregistrer(liste) {
    villes = liste;
    for (const fuseau of cadrans.keys()) if (fuseau !== reference && !villes.includes(fuseau)) cadrans.delete(fuseau);
    try { localStorage.setItem(CLE_VILLES, JSON.stringify(villes)); } catch { /* stockage bloqué : choix gardé jusqu'à la fermeture */ }
  }

  // ---------- Horloges du monde ----------
  const villesDuMonde = () => villes.filter((f) => f !== reference);

  function pageDe(fuseau) {
    return Math.max(0, Math.floor(villesDuMonde().indexOf(fuseau) / VILLES_PAR_PAGE));
  }

  function deplacer(fuseau, delta, commande) {
    const liste = villesDuMonde();
    const rang = liste.indexOf(fuseau), cible = rang + delta;
    if (rang < 0 || !liste[cible]) return;
    [liste[rang], liste[cible]] = [liste[cible], liste[rang]];
    let i = 0;
    enregistrer(villes.map((f) => f === reference ? f : liste[i++]));
    pageVilles = pageDe(fuseau);
    dessiner();
    const carte = panneau.querySelector(`[data-fuseau="${fuseau}"]`);
    const action = carte.querySelector('.' + commande);
    (action.disabled ? carte.querySelector(delta < 0 ? '.horloge-descendre' : '.horloge-monter') : action).focus();
    annonceVilles.textContent = `${villeDuFuseau(fuseau)}, position ${cible + 1} sur ${liste.length}.`;
  }

  function monde() {
    const grille = el('ul', { classe: 'horloge-grille', 'aria-label': 'Horloges du monde' });
    const liste = villesDuMonde();
    const pages = Math.max(1, Math.ceil(liste.length / VILLES_PAR_PAGE));
    pageVilles = Math.min(pageVilles, pages - 1);
    const debut = pageVilles * VILLES_PAR_PAGE;
    horloges = [reference, ...liste.slice(debut, debut + VILLES_PAR_PAGE)].map((fuseau, rang) => {
      const ville = villeDuFuseau(fuseau);
      const aiguilles = cadran();
      const relatif = el('small', { texte: '' });
      const heure = el('time', { texte: '—' });
      const position = debut + rang - 1;
      const mouvement = (nom, delta, classe, trace, disabled) => {
        const action = actionBarre(nom + ' ' + ville, pictogramme(trace), () => deplacer(fuseau, delta, classe), classe);
        action.disabled = disabled;
        return action;
      };
      const choisirCadran = edition ? el('select', {
        classe: 'horloge-style', 'aria-label': 'Cadran de ' + ville,
        onchange: (e) => {
          cadrans.set(fuseau, e.currentTarget.value);
          try { localStorage.setItem(CLE_CADRANS, JSON.stringify(Object.fromEntries(cadrans))); }
          catch { /* Le choix reste disponible dans cette fenêtre. */ }
          reglerHorloges();
        },
      }, CADRANS.map(([id, texte]) => el('option', { value: id, selected: id === (cadrans.get(fuseau) ?? 'auto'), texte }))) : null;
      const commandes = edition && rang ? el('div', { classe: 'horloge-ordre' },
        mouvement('Monter', -1, 'horloge-monter', 'M6 14l6-6 6 6', position === 0),
        mouvement('Descendre', 1, 'horloge-descendre', 'M6 10l6 6 6-6', position === liste.length - 1),
        actionBarre('Retirer ' + ville, pictogramme(CROIX), () => {
          enregistrer(villes.filter((f) => f !== fuseau));
          dessiner();
          (panneau.querySelector('.horloge-retirer') ?? modifier).focus();
        }, 'horloge-retirer')) : null;
      grille.append(el('li', { classe: rang ? 'horloge-ville-ligne' : 'horloge-local', 'data-fuseau': fuseau },
        aiguilles.noeud, el('div', { classe: 'horloge-texte' }, relatif, el('span', { classe: 'horloge-ville', texte: ville }), heure),
        choisirCadran, commandes));
      return { fuseau, local: !rang, aiguilles, relatif, heure };
    });
    function paginer(delta, classe) {
      pageVilles += delta;
      dessiner();
      const action = panneau.querySelector('.' + classe);
      (action.disabled ? panneau.querySelector(delta < 0 ? '.horloge-page-suivante' : '.horloge-page-precedente') : action).focus();
      annonceVilles.textContent = `Page ${pageVilles + 1} sur ${pages}.`;
    }
    const pagination = pages > 1 ? el('nav', { classe: 'horloge-pagination', 'aria-label': 'Pages des horloges' },
      bouton('horloge-capsule horloge-page-precedente', 'Précédente', () => paginer(-1, 'horloge-page-precedente'), { disabled: pageVilles === 0 }),
      el('span', { role: 'status', texte: `Page ${pageVilles + 1} sur ${pages}` }),
      bouton('horloge-capsule horloge-page-suivante', 'Suivante', () => paginer(1, 'horloge-page-suivante'), { disabled: pageVilles === pages - 1 })) : null;
    return el('div', { classe: 'horloge-monde' + (edition ? ' horloge-monde-edition' : '') },
      bouton('horloge-capsule horloge-ouvrir-carte', 'Carte jour et nuit', async (e) => {
        const source = e.currentTarget;
        try {
          const { ouvrirCarte } = await import('./horloge-carte.js');
          if (panneau.contains(source) && dialogue.open && !dialogue.querySelector('.horloge-carte')) {
            ouvrirCarte(dialogue, [reference, ...villesDuMonde()], source, maintenant);
          }
        } catch { annonceVilles.textContent = 'Carte indisponible. Réessayez.'; }
      }), grille, pagination,
      liste.length ? null : el('p', { classe: 'horloge-note', texte: 'Ajoutez une ville pour comparer son heure à l’heure locale.' }),
      villes.length >= VILLES_MAX ? el('p', { classe: 'horloge-note', role: 'status', texte: `Limite de ${VILLES_MAX} villes atteinte.` }) : null);
  }

  function reglerHorloges() {
    const t = maintenant();
    for (const h of horloges) {
      const style = cadrans.get(h.fuseau) ?? 'auto';
      h.aiguilles.noeud.classList.toggle('cadran-masque', style === 'numerique');
      if (style !== 'numerique') h.aiguilles.regler(anglesAiguilles(t, h.fuseau));
      h.aiguilles.noeud.classList.toggle('nuit', style === 'sombre' || style === 'auto' && estNuit(t, h.fuseau));
      h.heure.textContent = formaterHeure(t, { fuseau: h.fuseau });
      h.heure.dateTime = t.toISOString();
      h.relatif.textContent = h.local ? 'Heure locale' : `${jourRelatif.format(ecartJours(t, h.fuseau, reference), 'day').replace(/^./, (c) => c.toLocaleUpperCase())}, ${libelleDecalage(decalageMinutes(t, h.fuseau, reference)).toLocaleLowerCase()}`;
    }
  }

  // ---------- Ajout d'une ville ----------
  function choisirVille() {
    if (villes.length >= VILLES_MAX) return;
    const etat = el('p', { classe: 'horloge-note', role: 'status' });
    const resultats = el('ul', { classe: 'horloge-resultats' });
    const recherche = el('input', { type: 'search', 'aria-label': 'Chercher une ville', placeholder: 'Chercher une ville', autocomplete: 'off' });
    const feuille = el('dialog', { classe: 'horloge-feuille', 'aria-label': 'Ajouter une ville' },
      el('div', { classe: 'horloge-feuille-tete' }, recherche, bouton('horloge-capsule', 'Annuler', () => feuille.close())), etat, resultats);
    const simple = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const fuseaux = Intl.supportedValuesOf('timeZone').filter((f) => fuseauAffichable(f) && f !== reference && !villes.includes(f));
    const filtrer = () => {
      const q = simple(recherche.value.trim());
      const trouvees = fuseaux.filter((f) => simple(villeDuFuseau(f)).includes(q)).slice(0, 40);
      etat.textContent = trouvees.length ? '' : 'Aucune ville trouvée.';
      resultats.replaceChildren(...trouvees.map((f) => el('li', {},
        bouton('horloge-resultat', villeDuFuseau(f), () => {
          enregistrer([...villes, f]);
          pageVilles = pageDe(f);
          dessiner();
          feuille.close();
        }))));
    };
    recherche.addEventListener('input', filtrer);
    feuille.addEventListener('close', () => { feuille.remove(); (ajouter.disabled ? modifier : ajouter).focus(); }, { once: true });
    dialogue.append(feuille);
    filtrer();
    feuille.showModal();
    recherche.focus();
  }

  // ---------- Chronomètre et minuteur ----------
  let rafraichir = () => {};

  function chronometre() {
    const temps = el('p', { classe: 'horloge-chiffres', role: 'timer', 'aria-label': 'Temps écoulé' });
    const tours = el('tbody');
    const tableau = el('table', { classe: 'horloge-tours', 'aria-label': 'Tours du chronomètre' },
      el('thead', {}, el('tr', {}, ...['Tour', 'Temps au tour', 'Total'].map((texte) => el('th', { scope: 'col', texte })))), tours);
    const gauche = bouton('horloge-rond', '', () => { chrono.tour(); rafraichir(true); if (gauche.disabled) droite.focus(); });
    const droite = bouton('horloge-rond', '', () => { chrono.basculer(); rafraichir(true); });
    rafraichir = (liste) => {
      temps.textContent = formaterDuree(chrono.ecoule(), true);
      if (!liste) return;
      const marche = chrono.enMarche();
      gauche.textContent = marche || !chrono.ecoule() ? 'Tour' : 'Effacer';
      gauche.disabled = !marche && !chrono.ecoule();
      droite.textContent = marche ? 'Arrêter' : 'Démarrer';
      droite.dataset.ton = marche ? 'arret' : 'depart';
      tours.replaceChildren(...chrono.releves().slice().reverse().map(({ numero, duree, cumul }) => el('tr', {},
        el('th', { scope: 'row', texte: numero }), el('td', { texte: formaterDuree(duree, true) }), el('td', { texte: formaterDuree(cumul, true) }))));
    };
    rafraichir(true);
    return el('div', { classe: 'horloge-centre' }, temps, el('div', { classe: 'horloge-commandes' }, gauche, droite),
      el('div', { classe: 'horloge-historique', tabindex: 0, role: 'region', 'aria-label': 'Historique des tours' }, tableau));
  }

  function compteARebours() {
    const temps = el('p', { classe: 'horloge-chiffres', role: 'timer', 'aria-label': 'Temps restant' });
    const annonce = el('p', { classe: 'horloge-note', role: 'status' });
    const arc = svg('circle', { class: 'horloge-arc', cx: 50, cy: 50, r: 47, pathLength: 100 });
    const anneau = el('div', { classe: 'horloge-anneau' }, svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
      svg('circle', { class: 'horloge-piste', cx: 50, cy: 50, r: 47 }), arc), temps);
    const limites = [99, 59, 59], unites = [3600, 60, 1];
    const champs = unites.map((_, i) => el('input', { type: 'number', min: 0, max: limites[i], step: 1, inputmode: 'numeric' }));
    function afficherDuree(secondes) {
      champs.forEach((champ, i) => { champ.value = Math.floor(secondes / unites[i]) % (limites[i] + 1); });
    }
    function dureeSaisie() {
      const valeurs = champs.map((c) => Number(c.value));
      if (valeurs.some((n, i) => champs[i].validity?.badInput || !/^\d{0,2}$/.test(champs[i].value) || n > limites[i])) return 0;
      return valeurs.reduce((s, n, i) => s + n * unites[i], 0) * 1000;
    }
    const choix = DUREES.map((n) => bouton('horloge-duree', n + ' min', () => {
      afficherDuree(n * 60);
      preparer();
    }));
    const reglages = el('fieldset', { classe: 'horloge-reglage-duree' }, el('legend', { texte: 'Durée du minuteur' }),
      el('div', { classe: 'horloge-champs-duree' }, ...['Heures', 'Minutes', 'Secondes'].map((texte, i) =>
        el('label', { classe: 'horloge-champ' }, el('span', { texte }), champs[i]))),
      el('div', { classe: 'horloge-durees', role: 'group', 'aria-label': 'Durées prédéfinies' }, ...choix));
    function preparer() {
      minuteur.choisir(dureeSaisie());
      rafraichir(true);
    }
    champs.forEach((champ) => champ.addEventListener('input', preparer));
    afficherDuree(minuteur.total() / 1000);
    const annuler = bouton('horloge-rond', 'Annuler', () => {
      expirerMinuteur();
      if (minuteur.etat() !== 'fini') minuteur.annuler();
      programmerSonnerie();
      rafraichir(true);
      droite.focus();
    });
    const droite = el('button', { type: 'submit', classe: 'horloge-rond', 'data-ton': 'minuteur' });
    function agir(e) {
      e.preventDefault();
      const avant = minuteur.etat();
      expirerMinuteur();
      if (avant === 'fini') minuteur.annuler();
      else if (minuteur.etat() !== 'fini') {
        if (avant === 'pret') minuteur.choisir(dureeSaisie());
        if (avant !== 'marche' && minuteur.total()) autoriserSon();
        minuteur.basculer();
      }
      programmerSonnerie();
      rafraichir(true);
    }
    let dernierEtat;
    rafraichir = (tout) => {
      expirerMinuteur();
      const etat = minuteur.etat(), reste = minuteur.restant();
      if (etat !== 'pret') {
        const texte = formaterDuree(reste);
        if (temps.textContent !== texte) temps.textContent = texte;
        arc.setAttribute('stroke-dashoffset', String(100 - 100 * reste / minuteur.total()));
      }
      if (!tout && etat === dernierEtat) return;
      dernierEtat = etat;
      reglages.hidden = etat !== 'pret';
      anneau.hidden = etat === 'pret';
      annuler.hidden = etat === 'pret' || etat === 'fini';
      droite.textContent = { pret: 'Démarrer', marche: 'Pause', pause: 'Reprendre', fini: 'Nouveau décompte' }[etat];
      droite.disabled = etat === 'pret' && !dureeSaisie();
      const message = etat === 'fini' ? 'Minuteur terminé.' : '';
      if (annonce.textContent !== message) annonce.textContent = message;
      choix.forEach((b, i) => b.setAttribute('aria-pressed', String(minuteur.total() === DUREES[i] * 60_000)));
    };
    rafraichir(true);
    return el('form', { classe: 'horloge-centre', onsubmit: agir }, reglages, anneau, annonce,
      el('div', { classe: 'horloge-commandes' }, annuler, droite),
      el('p', { classe: 'horloge-note', texte: 'Gardez la page ouverte pour être averti à la fin du minuteur.' }));
  }

  // ---------- Coque ----------
  const VUES = [['monde', 'Horloges', monde], ['alarmes', 'Alarmes', () => {
    vueAlarmes = ecranAlarmes(ajouterAlarme);
    return vueAlarmes.noeud;
  }], ['chrono', 'Chronomètre', chronometre], ['minuteur', 'Minuteurs', compteARebours]];
  const onglets = VUES.map(([id, nom]) => bouton('horloge-onglet', nom, () => choisir(id), { role: 'tab', id: 'horloge-onglet-' + id, 'aria-controls': 'horloge-panneau', 'aria-describedby': id === 'alarmes' ? alertes.id : null }));
  const barreOnglets = el('div', { classe: 'horloge-onglets verre-reflet', role: 'tablist', 'aria-label': 'Rubriques' }, ...onglets);
  barreOnglets.addEventListener('keydown', (e) => {
    const rang = onglets.indexOf(e.target);
    const touche = e.key;
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(touche)) return;
    const cible = { ArrowRight: rang + 1, ArrowLeft: rang - 1, Home: 0, End: onglets.length - 1 }[touche];
    if (rang < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const i = (cible + onglets.length) % onglets.length;
    choisir(VUES[i][0]);
    onglets[i].focus();
  });
  const retour = el('button', { type: 'button', classe: 'horloge-retour verre-reflet', 'aria-label': 'Fermer l’horloge', onclick: () => dialogue.close() },
    svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M15 5l-7 7 7 7' })));
  // Barre commune : actions en pictogrammes à l'accent de l'app, libellé et infobulle identiques.
  const modifier = actionBarre('Modifier les villes', pictogramme(''), () => { edition = !edition; dessiner(); }, 'verre-reflet');
  const ajouter = actionBarre('Ajouter une ville', pictogramme(PLUS), choisirVille, 'verre-reflet');
  const ajouterAlarme = actionBarre('Ajouter une alarme', pictogramme(PLUS), () => vueAlarmes?.ajouter(), 'verre-reflet');
  const barre = el('header', { classe: 'app-source-barre' }, el('h1', { classe: 'horloge-sr', texte: 'Horloge' }));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-horloge': '', 'aria-label': 'Horloge' },
    barre, el('main', { classe: 'app-source-contenu horloge-contenu' }, panneau, alertes, annonceVilles));

  function dessiner() {
    horloges = [];
    vueAlarmes = undefined;
    rafraichir = () => {};
    onglets.forEach((o, i) => { const actif = VUES[i][0] === vue; o.setAttribute('aria-selected', String(actif)); o.tabIndex = actif ? 0 : -1; });
    panneau.setAttribute('aria-labelledby', 'horloge-onglet-' + vue);
    modifier.hidden = ajouter.hidden = vue !== 'monde';
    ajouterAlarme.hidden = vue !== 'alarmes';
    const nomModifier = edition ? 'Terminer' : 'Modifier les villes';
    modifier.setAttribute('aria-label', nomModifier);
    modifier.title = nomModifier;
    modifier.replaceChildren(pictogramme(edition ? 'M5 12.5l4.5 4.5L19 7.5' : 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4'));
    ajouter.disabled = villes.length >= VILLES_MAX;
    panneau.replaceChildren(VUES.find(([id]) => id === vue)[2]());
    reglerHorloges();
  }
  function choisir(id) {
    if (id === 'alarmes') autoriserSon();
    if (vue === id) return;
    vue = id;
    edition = false;
    dessiner();
  }

  equiperBarreApp(barre, { centre: barreOnglets, debut: [retour], fin: [modifier, ajouter, ajouterAlarme] });
  document.body.append(dialogue);
  dessiner();
  equiperFenetre(dialogue, barre, { id: 'horloge', titre: 'Horloge', systeme: 'horloge', source, autorise });
  const battement = setInterval(() => {
    rafraichir();
    const s = Math.floor(maintenant().getTime() / 1000);
    if (s !== seconde && horloges.length) { seconde = s; reglerHorloges(); }
  }, 50);
  function signalerAlarmes() {
    const signalees = alarmes.lire().filter((a) => a.signal);
    const onglet = dialogue.querySelector('#horloge-onglet-alarmes');
    if (signalees.length) onglet.setAttribute('data-alerte', '');
    else onglet.removeAttribute('data-alerte');
    const derniere = signalees.reduce((precedente, a) => !precedente || a.signal.date > precedente.signal.date ? a : precedente, null);
    const nombre = signalees.length > 1 ? `${signalees.length} alarmes à consulter. ` : '';
    const texte = derniere ? nombre + (derniere.signal.etat === 'sonnee' ? 'Alarme déclenchée' : 'Alarme manquée') + ' à ' + derniere.heure : '';
    if (alertes.textContent !== texte) alertes.textContent = texte;
  }
  signalerAlarmes();
  const desabonner = alarmes.ecouter(() => { signalerAlarmes(); vueAlarmes?.rafraichir(); });
  dialogue.addEventListener('close', () => {
    clearInterval(battement);
    desabonner();
    dialogue.remove();
  }, { once: true });
  return dialogue;
}
