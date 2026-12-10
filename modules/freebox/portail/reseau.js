// Rubrique « Réseau » de l’app Freebox : topologie, filtres, fiches d’appareils et actions locales.
// Elle reprend le parcours qui vivait dans Réglages (page Réseau) et l’app Réseau séparée.
// Données : GET/POST /admin/api/prive/reseau (session obligatoire). Les actions (renommer, ignorer, réafficher,
// marquer comme connu) ne modifient que l’inventaire local du portail, jamais la box ni un équipement.
import { el, svg, jsonGet, lienSur, api, etatSession, lireCsrf, setCsrf } from '/app/socle.js';

const ETATS = { 'en-ligne': 'En ligne', 'hors-ligne': 'Hors ligne', decouvert: 'Découvert', indisponible: 'Indisponible' };
const TYPES = {
  appletv: 'Apple TV', iphone: 'iPhone', ipad: 'iPad', montre: 'Montre', mac: 'Mac', console: 'Console',
  imprimante: 'Imprimante', nas: 'NAS', lampe: 'Lampe', camera: 'Caméra', domotique: 'Domotique', tv: 'Téléviseur',
  switch: 'Commutateur', routeur: 'Routeur', ordinateur: 'Ordinateur', appareil: 'Autre appareil',
};
const COLONNES = [['ethernet', 'Ethernet Freebox', 'M9 3h6v5H9zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z'],
  ['netgear', 'Ethernet · Commutateur', 'M3 8h18v8H3zM7 12h.01M11 12h.01M15 12h.01'],
  ['wifi', 'Wi-Fi Freebox', 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 20h.01']];
const dateFr = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const nombreFr = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const volume = (v, suffixe = '') => {
  if (!Number.isFinite(v)) return null;
  const [diviseur, unite] = v >= 1e9 ? [1e9, 'Go'] : v >= 1e6 ? [1e6, 'Mo'] : v >= 1000 ? [1000, 'ko'] : [1, 'o'];
  return nombreFr.format(v / diviseur) + ' ' + unite + suffixe;
};
const debit = (v) => volume(v, '/s');
const cle = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const correspond = (filtre, ...champs) => { const mots = cle(filtre).split(/\s+/).filter(Boolean);
  const texte = cle(champs.join(' ')); return mots.every((m) => texte.includes(m)); };
const nombreAppareils = (n) => n + (n === 1 ? ' appareil' : ' appareils');
// Mesure du lien affichée sous le nom : signal Wi-Fi, sinon vitesse Ethernet.
const mesureLien = (x) => Number.isFinite(x.signal) ? x.signal + ' dBm' : Number.isFinite(x.vitesse) ? x.vitesse + ' Mbit/s' : null;
const segmentDe = (a) => a.lien === 'wifi' ? 'wifi' : (a.lien === 'netgear' || a.portSwitch != null) ? 'netgear' : 'ethernet';

function pictogramme(chemin) {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'fbr-picto' }, svg('path', { d: chemin }));
}

// Élagage de l’arbre du serveur selon les filtres : un appareil reste s’il correspond ou si l’un de ses descendants correspond.
export function elaguer(noeud, retenusIds, parId, actifs) {
  const enfants = (noeud.enfants ?? []).map((n) => elaguer(n, retenusIds, parId, actifs)).filter(Boolean);
  const appareil = parId.get(noeud.appareil ?? noeud.id);
  if (appareil) {
    const garde = retenusIds.has(appareil.id) || (!actifs && appareil.infrastructure && !appareil.ignore);
    return garde || enfants.length ? { ...noeud, enfants } : null;
  }
  return actifs && !enfants.length ? null : { ...noeud, enfants };
}

// Regroupe les ports libres consécutifs : renvoie des nœuds ou { libres: [ports] }.
export function regrouperPortsLibres(enfants) {
  const estLibre = (n) => n.type === 'port' && n.etat !== 'en-ligne' && !(n.enfants ?? []).length;
  const sortie = [];
  for (const n of enfants) {
    if (!estLibre(n)) sortie.push(n);
    else if (sortie.at(-1)?.libres) sortie.at(-1).libres.push(n);
    else sortie.push({ libres: [n] });
  }
  return sortie;
}

// `surFiche` prévient la fenêtre Freebox (titre et bouton retour) quand on entre ou sort d’une fiche.
export function creerRubriqueReseau({ surFiche = () => {} } = {}) {
  const racine = el('div', { classe: 'fbr' });
  const vue = { donnees: null, erreur: false, chargement: false, appareil: null, recherche: '', etat: 'tout',
    type: 'tout', tri: 'nom', mode: 'liste', horsOuvert: false, statut: '', sauvegarde: false, actif: false };
  let generation = 0;

  async function charger() {
    const ma = ++generation;
    vue.chargement = true;
    try { vue.donnees = await jsonGet('/admin/api/prive/reseau'); vue.erreur = false; }
    catch { vue.erreur = true; vue.donnees = null; }
    if (ma !== generation) return;
    vue.chargement = false;
    if (vue.actif) rendre();
  }

  const bouton = (texte, onclick, classe = 'fbr-action') => el('button', { classe, type: 'button', texte, onclick });
  const pastille = (a) => el('span', { classe: 'fbr-etat', 'data-etat': a.etat, role: 'img',
    'aria-label': ETATS[a.etat] ?? 'État inconnu', title: ETATS[a.etat] ?? 'État inconnu' });

  function ouvrirFiche(id) { vue.appareil = id; vue.statut = ''; surFiche(true); rendre(); racine.querySelector('.fbr-retour')?.focus(); }
  function fermerFiche() {
    const id = vue.appareil;
    vue.appareil = null; surFiche(false); rendre();
    // Le bouton d’origine est retrouvé dans la carte, la liste ou le volet replié (ouvert au besoin pour que le focus s’y pose).
    const cible = racine.querySelector(`[data-appareil-reseau="${CSS.escape(id ?? '')}"]`);
    const volet = cible?.closest('details:not([open])');
    if (volet) { volet.open = true; vue.horsOuvert = true; }
    (cible ?? racine.querySelector('.fbr-outils input, .fbr-resume button'))?.focus();
  }

  function ligne(a) {
    const mesure = mesureLien(a);
    return el('button', { classe: 'fbr-appareil', type: 'button', 'data-appareil-reseau': a.id, onclick: () => ouvrirFiche(a.id) },
      el('span', { classe: 'fbr-identite' }, el('strong', { texte: a.nom }),
        el('small', { texte: [a.ip, mesure].filter(Boolean).join(' · ') || TYPES[a.type] || 'Appareil' })),
      pastille(a), a.nouveau ? el('span', { classe: 'fbr-nouveau', texte: 'Nouveau' }) : null);
  }

  function fiche(a) {
    const statut = el('p', { classe: 'fbr-statut', role: 'status', texte: vue.statut });
    vue.statut = '';
    const champNom = el('input', { type: 'text', maxlength: 80, autocomplete: 'off', value: a.nom, placeholder: 'Nom détecté', 'aria-label': 'Nom de l’appareil' });
    const interfaceTexte = [a.interfaceNas,
      a.lien === 'wifi' ? (a.bande ? 'Wi-Fi ' + a.bande + ' GHz' : 'Wi-Fi') : a.lien === 'netgear' ? 'Commutateur' : a.lien === 'ethernet' ? 'Ethernet' : null,
      a.portsBox?.length > 1 ? 'Ports ' + a.portsBox.join(' + ') + ' (agrégation)'
        : Number.isInteger(a.portBox) && (a.lien !== 'netgear' || a.type === 'switch') ? 'Port Freebox ' + a.portBox : null,
      Number.isInteger(a.portSwitch) ? 'Port Netgear ' + a.portSwitch : null].filter(Boolean).join(' · ');
    const champs = [
      ['État', ETATS[a.etat]], ['Type', TYPES[a.type]], ['Adresse IP', a.ip], ['Adresse MAC', a.mac],
      ['Constructeur', a.constructeur], ...(a.modele ? [['Modèle', a.modele]] : []), ['Interface', interfaceTexte],
      ['Signal Wi-Fi', Number.isFinite(a.signal) ? a.signal + ' dBm' : null],
      ['Vitesse du lien', Number.isFinite(a.vitesse) ? a.vitesse + ' Mbit/s' : null],
      ['Débit descendant', debit(a.descendant)], ['Débit montant', debit(a.montant)],
      ['Première vue', a.premiereVue ? dateFr.format(a.premiereVue) : null],
      ['Dernière vue', a.derniereVue ? dateFr.format(a.derniereVue) : null],
      ['Dernière activité', a.derniereActivite ? dateFr.format(a.derniereActivite) : null],
    ];
    const actions = [];
    async function envoyer(action, nom) {
      if (vue.sauvegarde) return;
      vue.sauvegarde = true;
      for (const b of actions) b.disabled = true;
      // Ce module peut tenir sa propre copie de connexion.js : le jeton anti-CSRF est redemandé s’il manque.
      if (!lireCsrf()) setCsrf((await etatSession())?.csrf ?? null);
      const rep = await api('prive/reseau', { method: 'POST', corps: { id: a.id, action, ...(nom === undefined ? {} : { nom }) } });
      vue.sauvegarde = false;
      if (rep.statut === 401) { dispatchEvent(new CustomEvent('session-expiree')); return; }
      if (!racine.isConnected || vue.appareil !== a.id) return;
      for (const b of actions) b.disabled = false;
      if (!rep.ok) {
        statut.textContent = rep.statut === 400 ? 'Saisissez un nom sans adresse IP ni adresse MAC.' : 'Impossible d’enregistrer. Réessayez.';
        return;
      }
      vue.donnees = rep.donnees;
      vue.statut = action === 'renommer' ? 'Nom enregistré.' : action === 'ignorer' ? 'Appareil ignoré.'
        : action === 'reactiver' ? 'Appareil réaffiché.' : 'Appareil marqué comme connu.';
      rendre();
    }
    const enregistrer = el('button', { classe: 'fbr-action', type: 'submit', texte: 'Enregistrer' });
    actions.push(enregistrer);
    const secondaires = [];
    if (!a.infrastructure) secondaires.push(bouton(a.ignore ? 'Réafficher cet appareil' : 'Ignorer cet appareil', () => envoyer(a.ignore ? 'reactiver' : 'ignorer')));
    if (a.nouveau) secondaires.push(bouton('Marquer comme connu', () => envoyer('connaitre')));
    actions.push(...secondaires);
    const url = lienSur(a.url);
    return el('section', { classe: 'fbr-fiche-page' },
      el('button', { type: 'button', classe: 'fbr-retour', 'aria-label': 'Retour aux appareils', texte: '‹', onclick: fermerFiche }),
      el('h3', { texte: a.nom }),
      el('div', { classe: 'fbr-fiche' },
        el('form', { classe: 'fbr-nom', onsubmit: (e) => { e.preventDefault(); void envoyer('renommer', champNom.value); } },
          el('label', {}, el('span', { texte: 'Nom de l’appareil' }), champNom), enregistrer), statut,
        el('dl', { classe: 'fbr-champs' }, champs.map(([nom, valeur]) => el('div', {}, el('dt', { texte: nom }), el('dd', { texte: valeur || '—' }))))),
      el('div', { classe: 'fbr-actions' },
        url ? el('a', { classe: 'fbr-action', href: url, target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir l’interface' }) : null,
        ...secondaires));
  }

  function noeudCarte(n, parId) {
    const appareil = parId.get(n.appareil ?? n.id);
    const nom = n.nom ?? appareil?.nom;
    const modele = n.modele ?? appareil?.modele;
    const titre = modele && !nom?.toLowerCase().includes(modele.toLowerCase()) ? nom + ' · ' + modele : nom;
    const enfants = (n.enfants ?? []).filter(e => n.portsDisponibles !== false || e.type !== 'port' || e.enfants?.length);
    const sousArbre = enfants.length ? liensCarte(enfants, parId) : null;
    let corps;
    if (appareil) {
      corps = el('button', { classe: 'fbr-appareil fbr-noeud' + (n.type === 'switch' ? ' fbr-switch' : ''), type: 'button',
        'data-appareil-reseau': appareil.id, 'data-type': n.type, onclick: () => ouvrirFiche(appareil.id) },
      el('span', { classe: 'fbr-identite' }, el('strong', { texte: titre }),
        el('small', { texte: [n.ip ?? appareil.ip,
          mesureLien(n)].filter(Boolean).join(' · ') || TYPES[n.type] || 'Appareil' })),
      pastille(appareil), appareil.nouveau ? el('span', { classe: 'fbr-nouveau', texte: 'Nouveau' }) : null);
    } else if (n.type === 'port') {
      const libre = n.etat !== 'en-ligne' && !(n.enfants ?? []).length;
      corps = el('span', { classe: 'fbr-port' + (libre ? ' fbr-port-libre' : ''), 'data-etat': n.etat },
        el('strong', { texte: n.nom }), el('small', { texte: libre ? 'Libre' : Number.isFinite(n.vitesse) ? n.vitesse + ' Mbit/s' : 'Actif' }));
    } else {
      corps = el('span', { classe: n.type === 'agregation' ? 'fbr-port fbr-agregation' : 'fbr-groupe' },
        el('strong', { texte: titre }));
    }
    return el('li', { 'data-noeud': n.type }, corps, sousArbre);
  }

  // Les ports libres consécutifs sont regroupés en une seule ligne (« Ports 5 à 8 · libres ») pour garder la carte lisible.
  function liensCarte(enfants, parId) {
    const numero = (n) => /\d+/.exec(n.nom)?.[0];
    return el('ul', { classe: 'fbr-arbre' }, regrouperPortsLibres(enfants).map((n) => {
      if (!n.libres) return noeudCarte(n, parId);
      const [premier, dernier] = [numero(n.libres[0]), numero(n.libres.at(-1))];
      const texte = n.libres.length === 1 ? n.libres[0].nom + ' · libre'
        : premier && dernier ? 'Ports ' + premier + ' à ' + dernier + ' · libres' : n.libres.length + ' ports libres';
      return el('li', { 'data-noeud': 'port-libre' }, el('span', { classe: 'fbr-port fbr-port-libre' }, el('small', { texte })));
    }));
  }

  // Carte du réseau : Internet → Freebox → (Ethernet, bornes Wi-Fi) → ports, switch → appareils, avec des traits qui relient chaque niveau.
  function carte(d, tuileBox, retenusIds, parId, actifs) {
    const racineBox = d.arbre?.enfants?.[0];
    const box = racineBox ? elaguer(racineBox, retenusIds, parId, actifs) : null;
    if (!box) return null;
    const compter = (n) => (n.enfants ?? []).reduce((t, e) => t + compter(e), (parId.has(n.appareil ?? n.id) && !parId.get(n.appareil ?? n.id).infrastructure && n.type !== 'switch') ? 1 : 0);
    const branches = el('ul', { classe: 'fbr-branches' }, box.enfants.map((b) => {
      const total = compter(b);
      const segment = b.type === 'wifi' ? 'wifi' : 'ethernet';
      return el('li', { classe: 'fbr-branche', 'data-segment': segment },
        el('header', { classe: 'fbr-branche-tete' }, pictogramme(COLONNES.find(([id]) => id === segment)[2]),
          el('span', {}, el('strong', { texte: b.nom }), el('small', { texte: nombreAppareils(total) }))),
        (b.enfants ?? []).length ? liensCarte(b.enfants, parId) : null);
    }));
    return el('div', { classe: 'fbr-carte', role: 'group', 'aria-label': 'Carte du réseau' },
      el('span', { classe: 'fbr-internet', texte: 'Internet' }), tuileBox, branches.children.length ? branches : null);
  }

  function liste(d) {
    const box = d.arbre?.enfants?.[0] ?? {};
    const boxDev = d.appareils.find((a) => a.id === (box.appareil ?? '')) ?? null;
    const zone = el('div', { classe: 'fbr-resultats' });
    const annonce = el('span', { classe: 'fbr-cache', role: 'status' });
    const trier = (a, b) => {
      if (vue.tri === 'signal' && (a.signal ?? -Infinity) !== (b.signal ?? -Infinity)) return (b.signal ?? -Infinity) - (a.signal ?? -Infinity);
      if (vue.tri === 'recent' && a.derniereVue !== b.derniereVue) return (b.derniereVue ?? 0) - (a.derniereVue ?? 0);
      return a.nom.localeCompare(b.nom, 'fr', { numeric: true });
    };
    function presenter() {
      const filtre = vue.recherche.trim();
      const actifs = Boolean(filtre) || vue.etat !== 'tout' || vue.type !== 'tout';
      const retenus = d.appareils.filter((a) => (!a.infrastructure || actifs) && (vue.etat === 'ignores' ? a.ignore : !a.ignore)
        && (['tout', 'ignores'].includes(vue.etat) || (vue.etat === 'nouveaux' ? a.nouveau : a.etat === vue.etat))
        && (vue.type === 'tout' || a.type === vue.type) && correspond(filtre, a.nom, a.ip, a.constructeur, a.modele));
      const enLigne = retenus.filter((a) => !a.infrastructure && a.etat === 'en-ligne');
      const tuileBox = boxDev ? el('button', { classe: 'fbr-box', type: 'button', 'data-appareil-reseau': boxDev.id, 'aria-label': 'Fiche ' + boxDev.nom, onclick: () => ouvrirFiche(boxDev.id) },
        pastille(boxDev), el('span', { classe: 'fbr-identite' }, el('strong', { texte: boxDev.nom }), el('small', { texte: boxDev.ip || 'Freebox' }))) : null;
      const retenusIds = new Set(retenus.map((a) => a.id));
      const parId = new Map(d.appareils.map((a) => [a.id, a]));
      const colonnes = el('div', { classe: 'fbr-colonnes' }, COLONNES.map(([id, titre, chemin]) => {
        const membres = enLigne.filter((a) => segmentDe(a) === id).sort(trier);
        return el('section', { classe: 'fbr-colonne', 'data-segment': id },
          el('header', { classe: 'fbr-colonne-tete' }, pictogramme(chemin),
            el('span', {}, el('strong', { texte: titre }), el('small', { texte: nombreAppareils(membres.length) }))),
          el('div', { classe: 'fbr-colonne-liste' }, membres.length ? membres.map(ligne) : el('p', { classe: 'fbr-vide', texte: 'Aucun appareil.' })));
      }));
      const horsArbre = retenus.filter((a) => a.etat !== 'en-ligne' || a.ignore).sort(trier);
      const arbre = vue.etat === 'ignores' ? null : vue.mode === 'liste'
        ? el('div', { classe: 'fbr-carte fbr-carte-liste' }, tuileBox ? el('span', { classe: 'fbr-internet', texte: 'Internet' }) : null, tuileBox, colonnes)
        : carte(d, tuileBox, retenusIds, parId, actifs);
      const volet = horsArbre.length ? el('details', { classe: 'fbr-hors', open: actifs || vue.horsOuvert },
        el('summary', { texte: (vue.etat === 'ignores' ? 'Appareils ignorés' : 'Appareils découverts ou hors ligne') + ' (' + horsArbre.length + ')',
          onclick: (e) => { vue.horsOuvert = !e.currentTarget.parentElement.open; } }),
        el('div', { classe: 'fbr-hors-liste' }, horsArbre.map(ligne))) : null;
      zone.replaceChildren(...[arbre, volet, retenus.length ? null : el('p', { classe: 'fbr-vide',
        texte: actifs ? 'Aucun appareil ne correspond aux filtres.' : 'Aucun appareil détecté.' })].filter(Boolean));
      annonce.textContent = nombreAppareils(retenus.length);
    }
    const champ = el('input', { type: 'search', classe: 'fbr-recherche', 'aria-label': 'Rechercher un appareil',
      placeholder: 'Nom, IP, constructeur ou modèle', value: vue.recherche, oninput(e) { vue.recherche = e.target.value; presenter(); } });
    const actualiser = bouton('Actualiser', async () => {
      actualiser.disabled = true;
      await charger();
      if (actualiser.isConnected) actualiser.disabled = false;
    });
    const filtres = [['tout', 'Tout'], ['en-ligne', 'En ligne'], ['hors-ligne', 'Hors ligne'], ['nouveaux', 'Nouveaux'],
      ...(d.appareils.some((a) => a.ignore) ? [['ignores', 'Ignorés']] : [])];
    // Groupe de boutons à bascule : un seul pressé à la fois, qui fixe `vue[nom]`.
    const bascules = (nom, classe, libelle, options) => {
      const groupe = el('div', { classe, role: 'group', 'aria-label': libelle },
        options.map(([id, texte]) => el('button', { type: 'button', texte, 'aria-pressed': String(vue[nom] === id), onclick(e) {
          vue[nom] = id;
          for (const b of groupe.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          presenter();
        } })));
      return groupe;
    };
    const etats = bascules('etat', 'fbr-filtres', 'État des appareils', filtres);
    const choix = (libelle, nom, options) => el('label', {}, el('span', { texte: libelle }),
      el('select', { onchange(e) { vue[nom] = e.target.value; presenter(); } },
        options.map(([value, texte]) => el('option', { value, texte, selected: value === vue[nom] }))));
    const modes = bascules('mode', 'fbr-filtres fbr-modes', 'Présentation du réseau', [['liste', 'Liste'], ['carte', 'Carte']]);
    const types = Object.entries(TYPES).filter(([id]) => d.appareils.some((a) => a.type === id));
    presenter();
    const compteurs = d.compteurs ?? {};
    return el('div', { classe: 'fbr-liste' },
      el('div', { classe: 'fbr-resume' },
        ...[[compteurs.enLigne, 'En ligne'], [compteurs.horsLigne, 'Hors ligne'], [compteurs.nouveaux, 'Nouveaux']].map(([v, nom]) =>
          el('div', {}, el('strong', { texte: String(v ?? 0) }), el('span', { texte: nom }))),
        el('div', { classe: 'fbr-wan' }, el('span', { texte: 'Débit de la Freebox' }),
          el('strong', { texte: '↓ ' + (debit(d.arbre?.descendant) ?? '—') + '  ↑ ' + (debit(d.arbre?.montant) ?? '—') }),
          box.appareil ? el('button', { classe: 'fbr-action', type: 'button', 'data-appareil-reseau': box.appareil, texte: 'Fiche Freebox', onclick: () => ouvrirFiche(box.appareil) }) : null)),
      el('div', { classe: 'fbr-outils' },
        el('div', { classe: 'fbr-barre-recherche' }, champ, actualiser),
        el('div', { classe: 'fbr-barre-filtres' }, modes, etats,
          el('div', { classe: 'fbr-tris' }, choix('Type', 'type', [['tout', 'Tous les types'], ...types]),
            choix('Trier par', 'tri', [['nom', 'Nom'], ['signal', 'Signal'], ['recent', 'Dernière vue']])))),
      annonce, zone);
  }

  function rendre() {
    if (!vue.donnees && !vue.erreur) {
      racine.replaceChildren(el('p', { classe: 'fbr-statut', role: 'status', texte: 'Lecture du réseau…' }));
      return;
    }
    if (vue.erreur || !vue.donnees?.configure) {
      racine.replaceChildren(el('p', { classe: 'fbr-statut', role: 'status',
        texte: vue.erreur ? 'Les relevés réseau sont momentanément indisponibles.' : 'Configurez l’accès Freebox pour afficher le réseau.' }),
      bouton('Actualiser', () => void charger()));
      return;
    }
    const a = vue.donnees.appareils.find((x) => x.id === vue.appareil);
    if (vue.appareil && !a) { vue.appareil = null; surFiche(false); }
    racine.replaceChildren(a ? fiche(a) : liste(vue.donnees));
  }

  return {
    noeud: racine,
    // La fenêtre appelle `afficher()` quand la rubrique devient visible ; les données sont lues une fois puis à la demande.
    afficher() { vue.actif = true; rendre(); if (!vue.donnees && !vue.erreur && !vue.chargement) void charger(); },
    masquer() { vue.actif = false; },
    actualiser: charger,
    // Revient de la fiche à la liste ; renvoie false quand la liste est déjà affichée.
    retour() { if (!vue.appareil) return false; fermerFiche(); return true; },
  };
}
