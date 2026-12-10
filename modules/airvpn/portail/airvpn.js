import { el, fermerAuClicExterieur, jsonGet, imageIconeSysteme, lireCsrf, equiperFenetre, restaurerFenetre, actionBarre, equiperBarreApp, iconeBarre, barreCapacite, etat, miniCourbe } from '/app/socle.js';
import { bornes, debit, drapeau, duree, dureeCourte, octets } from './airvpn-modele.js';

const CSS = '/app/modules/airvpn/airvpn.css';
const API = '/admin/api/prive/airvpn/';
const INTERVALLE = 30_000;
const ONGLETS = [['connexion', 'Connexion'], ['appareils', 'Appareils'], ['avance', 'Avancé']];
// Chaque état porte une forme, un mot et une couleur (socle de visualisation, #491) : la couleur ne suffit jamais.
const ETATS = {
  actif: ['ok', 'En marche'], coupe: ['critique', 'Arrêté'],
  'non-configure': ['neutre', 'À configurer'], inconnu: ['neutre', 'État inconnu'], indisponible: ['critique', 'Ne répond pas'],
};
const SANTE = { ok: ['ok', 'Normal'], warning: ['attention', 'À surveiller'], error: ['critique', 'En défaut'] };
// Seuils de la barre de charge : la teinte d’état n’apparaît qu’au-delà, comme pour l’occupation d’un volume.
const SEUILS_CHARGE = { attention: 0.7, critique: 0.9 };
const CHOIX = { epingle: 'appareil choisi dans les réglages', sortie: 'même IP de sortie que Gluetun', premiere: 'seule session connue' };
const MASQUE = '••••••••';
const pays = new Intl.DisplayNames('fr-FR', { type: 'region' });
const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' });
const heure = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit' });
const indisponible = 'Indisponible';
const pourcent = valeur => Number.isSafeInteger(valeur) ? valeur + ' %' : indisponible;

function rangee(titre, valeur) {
  return el('div', { classe: 'airvpn-rangee' }, el('dt', { texte: titre }), el('dd', {}, valeur ?? indisponible));
}

// Carte groupée : titre gris, puis ses lignes (dl) ou un texte. action : bouton aligné sur le titre.
function carte(titre, contenu, { action, classe = '' } = {}) {
  return el('section', { classe: ('airvpn-carte ' + classe).trim() },
    el('div', { classe: 'airvpn-carte-tete' }, el('h2', { texte: titre }), action ?? null), contenu);
}
const lignes = (...contenu) => el('dl', { classe: 'airvpn-lignes' }, contenu);
const message = texte => el('p', { classe: 'airvpn-message', texte });

function charge(serveur, nom) {
  if (serveur?.charge == null) return indisponible;
  return el('span', { classe: 'airvpn-charge' },
    barreCapacite(serveur.charge / 100, { libelle: 'Charge du serveur ' + (nom ?? ''), texte: serveur.charge + ' %', seuils: SEUILS_CHARGE }),
    el('span', { classe: 'airvpn-chiffre', texte: 'Charge ' + serveur.charge + ' %' }));
}

// Ligne d’état : ce que le propriétaire veut savoir d’un coup d’œil. Forme (rond, carré, losange) + phrase.
function ligneEtat({ gluetun: vpn, sessionSuivie: session }) {
  const lieu = [session?.pays && pays.of(session.pays), session?.serveur].filter(Boolean);
  const depuis = session?.depuis ? 'Depuis ' + dureeCourte(session.depuis) : null;
  const port = vpn.port ? 'port redirigé ' + vpn.port : null;
  const [niveau, titre, detail] = vpn.etat === 'actif'
    ? ['ok', ['VPN actif', ...lieu].join(' · '), [depuis, port, 'le trafic du serveur passe par AirVPN'].filter(Boolean).join(' · ')]
    : vpn.etat === 'coupe' ? ['critique', 'Coupé', 'Le tunnel Gluetun est arrêté : le trafic ne passe plus par AirVPN.']
    : session ? ['neutre', ['Session AirVPN connectée', ...lieu].join(' · '), vpn.etat === 'non-configure'
      ? 'Gluetun n’est pas configuré : l’état du tunnel du serveur est inconnu.' : 'Gluetun ne répond pas : l’état du tunnel du serveur est inconnu.']
    : vpn.etat === 'non-configure' ? ['neutre', 'Gluetun à configurer', 'Renseignez l’adresse de Gluetun dans Réglages pour suivre le tunnel.']
    : ['critique', 'État inconnu', 'Gluetun ne répond pas et aucune session AirVPN n’est identifiée.'];
  return el('div', { classe: 'airvpn-etat', 'data-niveau': niveau, role: 'status' },
    el('span', { classe: 'airvpn-etat-signe', 'aria-hidden': 'true', texte: { ok: '✓', critique: '×', neutre: '?' }[niveau] }),
    el('div', { classe: 'airvpn-etat-texte' }, el('p', { classe: 'airvpn-etat-titre', texte: titre }),
      el('p', { classe: 'airvpn-etat-detail', texte: detail })));
}

// Carte de courbe : valeur actuelle en grand, une heure de relevés (60, un par minute, gardés par le serveur), min et max.
function courbe(nom, libelle, valeur, serie, { formater, max, classe = '' }) {
  const limites = bornes(serie);
  return el('section', { classe: ('airvpn-carte airvpn-courbe ' + classe).trim() },
    el('div', { classe: 'airvpn-carte-tete' }, el('h2', { texte: nom }), el('span', { classe: 'airvpn-note', texte: 'Dernière heure' })),
    el('p', { classe: 'airvpn-courbe-valeur', texte: formater(valeur) }),
    miniCourbe(serie ?? [], { libelle, hauteur: 64, largeur: 300, min: 0, max: max ?? Math.max(1, limites?.max ?? 0), formater }),
    el('p', { classe: 'airvpn-courbe-bornes' }, el('span', { texte: 'min ' + (limites ? formater(limites.min) : '—') }),
      el('span', { texte: 'max ' + (limites ? formater(limites.max) : '—') })));
}

function vueConnexion(donnees, serveurs) {
  const { sessionSuivie: session, compte, releves } = donnees;
  const serveur = serveurs.get(session?.serveur?.toLowerCase());
  const sante = SANTE[serveur?.etat];
  const lieu = [session?.pays && drapeau(session.pays) + ' ' + pays.of(session.pays), session?.ville].filter(Boolean).join(' · ');
  const courbes = session ? el('div', { classe: 'airvpn-courbes' },
    courbe('Reçu', 'Débit reçu sur une heure', session.debitReception, releves?.reception, { formater: debit }),
    courbe('Envoyé', 'Débit envoyé sur une heure', session.debitEnvoi, releves?.envoi, { formater: debit }),
    courbe('Charge du serveur', 'Charge du serveur sur une heure', serveur?.charge, releves?.charge,
      { formater: pourcent, max: 100, classe: 'airvpn-courbe-charge' }))
    : message(compte.etat === 'disponible' ? 'Aucune session AirVPN suivie : les courbes apparaîtront avec la connexion.'
      : 'Les courbes de débit et de charge demandent la clé d’API AirVPN.');
  const abonnement = compte.actif === true ? etat('ok', 'Actif') : compte.actif === false ? etat('critique', 'Inactif') : null;
  const jours = compte.joursRestants == null ? null : Math.max(0, compte.joursRestants) + ' jours restants';
  const carteCompte = compte.etat === 'non-configure'
    ? carte('Compte', message('Enregistrez la clé dans Réglages → Compte et sécurité → AirVPN.'))
    : compte.etat !== 'disponible' ? carte('Compte', message('Compte AirVPN indisponible.'))
    : carte('Compte', lignes(
      rangee('Abonnement', abonnement || jours ? el('span', { classe: 'airvpn-valeurs' }, abonnement, jours && el('span', { texte: jours })) : null),
      rangee('Volume depuis la connexion', session ? '↓ ' + octets(session.recus) + ' · ↑ ' + octets(session.envoyes) : null)));
  return [ligneEtat(donnees), courbes, el('div', { classe: 'airvpn-duo' },
    carte('Serveur', session ? lignes(
      rangee(session.serveur ?? 'Serveur inconnu', lieu || null),
      rangee('Capacité · santé', el('span', { classe: 'airvpn-valeurs' },
        el('span', { texte: session.capacite == null ? indisponible : session.capacite.toLocaleString('fr-FR') + ' Mbit/s' }),
        sante ? etat(...sante) : null))) : message('Aucun serveur suivi.')),
    carteCompte)];
}

export function vueAppareils({ sessions, sessionSuivie, compte }, serveurs) {
  if (compte?.etat === 'non-configure') return [message('Enregistrez la clé d’API AirVPN dans Réglages pour voir les sessions actives.')];
  if (compte?.etat !== 'disponible' || !Array.isArray(sessions)) {
    return [message('Impossible de lire les sessions AirVPN. Actualisez pour réessayer.')];
  }
  const actives = sessionSuivie ? [sessionSuivie, ...sessions] : sessions;
  if (!actives.length) return [message('Aucune session active sur ce compte AirVPN.')];
  // Safari retire la sémantique de liste d’un ul mis en grille : role="list" la rétablit.
  return [message('Sessions actives de votre compte AirVPN.'),
    el('ul', { classe: 'airvpn-carte airvpn-sessions', role: 'list' }, actives.map(session => {
      const details = [session.serveur ?? 'Serveur inconnu', session.pays && pays.of(session.pays),
        'depuis ' + dureeCourte(session.depuis), '↓ ' + octets(session.recus) + ' ↑ ' + octets(session.envoyes)].filter(Boolean).join(' · ');
      return el('li', { classe: 'airvpn-session' },
        el('div', { classe: 'airvpn-session-texte' }, el('strong', { texte: session.appareil ?? 'Appareil inconnu' }),
          el('span', { texte: details })),
        charge(serveurs.get(session.serveur?.toLowerCase()), session.serveur));
    }))];
}

// Adresses : masquées jusqu’au geste « Afficher », lues seulement à ce moment par une route distincte (?adresses=1).
function carteAdresses(lireAdresses, disponibles) {
  if (!disponibles) return carte('Adresses', message('Aucune adresse connue.'));
  const noms = [['sortie', 'IP de sortie'], ['sortie6', 'Sortie IPv6'], ['vpn4', 'VPN IPv4'], ['vpn6', 'VPN IPv6']];
  const valeurs = lignes();
  const bouton = el('button', { type: 'button', classe: 'airvpn-bouton airvpn-adresses-bouton', 'aria-controls': 'airvpn-adresses' });
  valeurs.id = 'airvpn-adresses';
  let visibles = false;
  const remplir = (texte) => valeurs.replaceChildren(...noms.map(([cle, nom]) => rangee(nom, texte(cle))));
  const basculer = (afficher) => {
    visibles = afficher;
    bouton.textContent = afficher ? 'Masquer' : 'Afficher';
    bouton.setAttribute('aria-label', afficher ? 'Masquer les adresses' : 'Afficher les adresses');
    bouton.setAttribute('aria-expanded', String(afficher));
  };
  bouton.addEventListener('click', async () => {
    if (visibles) { basculer(false); remplir(() => MASQUE); return; }
    basculer(true);
    remplir(() => 'Lecture…');
    const donnees = await lireAdresses();
    if (!visibles || !valeurs.isConnected) return;
    const adresses = { ...donnees?.sessionSuivie?.adresses };
    adresses.sortie ??= donnees?.gluetun?.ip ?? null;
    remplir(cle => adresses[cle] ?? indisponible);
  });
  basculer(false);
  remplir(() => MASQUE);
  return carte('Adresses', valeurs, { action: bouton, classe: 'airvpn-adresses' });
}

function vueAvance(donnees, lireAdresses, lienClient) {
  const { gluetun: vpn, sessionSuivie: session, compte } = donnees;
  return [el('div', { classe: 'airvpn-grille' },
    carteAdresses(lireAdresses, vpn.ipDisponible || session?.adressesDisponibles),
    carte('Gluetun', lignes(
      rangee('Tunnel', etat(...(ETATS[vpn.etat] ?? ETATS.inconnu))),
      rangee('Port redirigé', vpn.port ? String(vpn.port) : 'Non renseigné'),
      rangee('Serveur de contrôle', vpn.etat === 'non-configure' ? 'À configurer' : 'Adresse approuvée'),
      rangee('Lecture', 'Seule : rien n’est piloté'))),
    carte('API AirVPN', lignes(
      rangee('Clé d’API', compte.etat === 'non-configure' ? 'Absente' : 'Dans le coffre'),
      rangee('Relevés', '1 par minute · 12 au plus en 10 min'),
      rangee('Abonnement jusqu’au', compte.expiration ? date.format(compte.expiration * 1000) : null),
      rangee('Espace client', lienClient))),
    carte('Appareil suivi', lignes(
      rangee('Session', donnees.appareilSuivi ?? 'Aucune'),
      rangee('Choisie par', CHOIX[donnees.choixAppareil] ?? '—'),
      rangee('Connectée depuis', session ? duree(session.depuis) : null))))];
}

export function ouvrirApp({ source, autorise = () => true } = {}) {
  const accessible = () => autorise() && Boolean(lireCsrf() && lireCsrf() !== 'essai');
  if (!accessible()) return null;
  if (restaurerFenetre('airvpn')) return document.querySelector('.airvpn-fenetre[open]');
  if (!document.querySelector('link[data-airvpn-style]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: CSS, 'data-airvpn-style': true }));
  }
  const fenetre = el('dialog', { classe: 'airvpn-fenetre', 'aria-label': 'AirVPN' });
  fermerAuClicExterieur(fenetre);
  // Le logo officiel accompagne le titre (masqué aux lecteurs d’écran).
  const titre = el('h1', { classe: 'airvpn-titre', texte: 'AirVPN', tabindex: '-1' });
  titre.prepend(imageIconeSysteme('airvpn', { classe: 'airvpn-logo', width: 28, height: 28 }));
  const fermer = el('button', { type: 'button', classe: 'airvpn-rond airvpn-fermer verre-reflet', 'aria-label': 'Fermer AirVPN', title: 'Fermer AirVPN' },
    el('span', { 'aria-hidden': 'true', texte: '‹' }));
  const actualiser = actionBarre('Actualiser AirVPN', 'actualiser', () => void charger({ manuel: true }), 'airvpn-rond airvpn-actualiser verre-reflet');
  const releve = el('span', { classe: 'airvpn-releve' });
  // Onglets flottants (iPadOS 26), verre et reflet communs (verre-reflets.css) : flèches, Début et Fin déplacent la sélection, qui suit le focus.
  const onglets = el('div', { classe: 'airvpn-onglets verre-reflet', role: 'tablist', 'aria-label': 'Rubriques AirVPN' });
  const panneau = el('div', { id: 'airvpn-panneau', classe: 'airvpn-panneau', role: 'tabpanel', tabindex: '0', 'aria-busy': 'true' },
    el('p', { classe: 'airvpn-message', role: 'status', texte: 'Lecture de l’état du VPN…' }));
  // Le focus d’ouverture va au premier onglet : les flèches servent tout de suite.
  const boutons = new Map(ONGLETS.map(([cle, nom], i) => [cle, el('button', { type: 'button', role: 'tab', id: 'airvpn-onglet-' + cle,
    'aria-selected': 'false', tabindex: '-1', autofocus: i === 0, texte: nom })]));
  onglets.append(...boutons.values());
  const barre = equiperBarreApp(el('header', { classe: 'airvpn-barre' }), { centre: onglets, debut: [fermer, titre], fin: [releve, actualiser] });
  fenetre.append(barre, panneau);
  document.body.append(fenetre);

  // Le panneau lui-même peut avoir le focus (lecteur d’écran) : seul un contrôle à l’intérieur bloque le rafraîchissement.
  const dansPanneau = noeud => panneau.contains(noeud) && noeud !== panneau;
  let selection = 'connexion', requete, lectureAdresses, donneesCourantes, minuteur;
  function lireAdresses() {
    if (!fenetre.open || document.hidden || !accessible()) return Promise.resolve(null);
    if (lectureAdresses) return lectureAdresses.promesse;
    const controle = new AbortController();
    const appareil = donneesCourantes?.appareilSuivi;
    const lecture = { controle, promesse: jsonGet(API + 'etat?adresses=1', { signal: controle.signal })
      .then(donnees => donnees.appareilSuivi === appareil ? donnees : null)
      .catch(() => null).finally(() => { if (lectureAdresses === lecture) lectureAdresses = undefined; }) };
    lectureAdresses = lecture;
    return lecture.promesse;
  }
  // L’espace client passe par la route privée, qui ne redirige que vers l’adresse fixe d’AirVPN.
  const lienClient = () => el('a', { classe: 'airvpn-lien', href: API + 'client', target: '_blank', rel: 'noopener noreferrer',
    onclick: event => { if (!accessible()) event.preventDefault(); } }, 'Ouvrir', iconeBarre('externe'),
    el('span', { classe: 'sr-only', texte: ' (nouvel onglet)' }));
  function afficher(donnees) {
    const serveurs = new Map(donnees.serveurs.map(serveur => [serveur.nom.toLowerCase(), serveur]));
    const vues = { connexion: () => vueConnexion(donnees, serveurs), appareils: () => vueAppareils(donnees, serveurs),
      avance: () => vueAvance(donnees, lireAdresses, lienClient()) };
    panneau.replaceChildren(...vues[selection]());
  }
  function choisir(cle, { focus = false } = {}) {
    const changement = cle !== selection;
    selection = cle;
    for (const [nom, bouton] of boutons) {
      bouton.setAttribute('aria-selected', String(nom === cle));
      bouton.tabIndex = nom === cle ? 0 : -1;
    }
    panneau.setAttribute('aria-labelledby', 'airvpn-onglet-' + cle);
    if (focus) boutons.get(cle).focus();
    if (changement && donneesCourantes) afficher(donneesCourantes);
  }
  for (const [cle, bouton] of boutons) {
    bouton.addEventListener('click', () => choisir(cle));
    bouton.addEventListener('keydown', event => {
      const cles = [...boutons.keys()], i = cles.indexOf(cle);
      const suivant = { ArrowRight: cles[(i + 1) % cles.length], ArrowLeft: cles[(i + cles.length - 1) % cles.length],
        Home: cles[0], End: cles.at(-1) }[event.key];
      if (!suivant) return;
      event.preventDefault();
      choisir(suivant, { focus: true });
    });
  }
  choisir('connexion');

  function erreur() {
    const reessayer = el('button', { type: 'button', classe: 'airvpn-bouton', texte: 'Réessayer',
      onclick: () => void charger({ manuel: true }) });
    panneau.replaceChildren(el('div', { classe: 'airvpn-erreur', role: 'alert' },
      el('p', { texte: 'Les données VPN sont indisponibles.' }), reessayer));
    return reessayer;
  }
  async function charger({ manuel = false } = {}) {
    if (requete || !fenetre.open || document.hidden || !accessible()) return;
    // Un rafraîchissement périodique ne remplace jamais le contenu pendant son utilisation (adresses dévoilées, lien).
    if (!manuel && dansPanneau(document.activeElement)) return;
    const controle = new AbortController();
    requete = controle;
    panneau.setAttribute('aria-busy', 'true');
    try {
      const donnees = await jsonGet(API + 'etat', { signal: controle.signal });
      if (controle.signal.aborted || !fenetre.open || !accessible()) return;
      const actif = document.activeElement;
      const depuisPanneau = dansPanneau(actif);
      if (!manuel && depuisPanneau) return;
      const selecteurFocus = depuisPanneau && actif.matches('.airvpn-adresses-bouton') ? '.airvpn-adresses-bouton' : undefined;
      donneesCourantes = donnees;
      afficher(donnees);
      releve.textContent = donnees.releve ? 'Relevé ' + heure.format(donnees.releve) : '';
      if (depuisPanneau) (selecteurFocus && panneau.querySelector(selecteurFocus) || actualiser).focus({ preventScroll: true });
    } catch {
      if (controle.signal.aborted || !fenetre.open || !accessible()) return;
      const actif = document.activeElement;
      if (!manuel && dansPanneau(actif)) return;
      donneesCourantes = undefined;
      const restaurerFocus = dansPanneau(actif) || actif === actualiser;
      const reessayer = erreur();
      if (restaurerFocus) reessayer.focus({ preventScroll: true });
      releve.textContent = '';
    } finally {
      if (requete === controle) requete = undefined;
      if (!requete) panneau.setAttribute('aria-busy', 'false');
    }
  }
  function suivreVisibilite(visible) {
    clearInterval(minuteur);
    if (visible && !document.hidden) {
      void charger();
      minuteur = setInterval(charger, INTERVALLE);
    } else {
      requete?.abort();
      requete = undefined;
      lectureAdresses?.controle.abort();
      lectureAdresses = undefined;
      if (donneesCourantes) afficher(donneesCourantes);
    }
  }
  const visibiliteDocument = () => suivreVisibilite(fenetre.open);
  document.addEventListener('visibilitychange', visibiliteDocument);
  const commandes = equiperFenetre(fenetre, barre, {
    id: 'airvpn', titre: 'AirVPN', systeme: 'airvpn', privee: true, autorise: accessible, source,
    surVisibilite: suivreVisibilite,
  });
  fermer.addEventListener('click', () => void commandes.fermer());
  fenetre.addEventListener('close', () => {
    suivreVisibilite(false);
    document.removeEventListener('visibilitychange', visibiliteDocument);
    fenetre.remove();
  }, { once: true });
  return fenetre;
}
