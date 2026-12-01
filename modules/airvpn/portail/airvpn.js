import { el, fermerAuClicExterieur, jsonGet } from '/app/dom.js';
import { lireCsrf } from '/app/connexion.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { debit, drapeau, duree, octets } from './airvpn-modele.js';

const CSS = '/app/modules/airvpn/airvpn.css';
const API = '/admin/api/prive/airvpn/';
const LOGO = '/app/modules/airvpn/airvpn-logo.png';
const ETATS = {
  actif: ['VPN actif', 'ok'], coupe: ['VPN arrêté', 'erreur'],
  'non-configure': ['Gluetun à configurer'], inconnu: ['État inconnu'], indisponible: ['Gluetun indisponible', 'erreur'],
};
const SANTE = { ok: 'Normal', warning: 'À surveiller', error: 'En défaut' };
const pays = new Intl.DisplayNames('fr-FR', { type: 'region' });
const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' });
const heure = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit' });
const indisponible = 'Indisponible';

function rangee(titre, valeur, ton) {
  return el('div', { classe: 'airvpn-rangee' }, el('dt', { texte: titre }),
    el('dd', { 'data-ton': ton }, valeur ?? indisponible));
}

function groupe(titre, contenu) {
  return el('section', { classe: 'airvpn-groupe' },
    el('h2', { texte: titre }), el('div', { classe: 'airvpn-liste' }, contenu));
}

function sortie(lireAdresses) {
  const contenu = el('span', { id: 'airvpn-ip-sortie', role: 'status', hidden: true });
  const bouton = el('button', { type: 'button', classe: 'airvpn-action', 'aria-controls': contenu.id,
    'aria-expanded': 'false', texte: 'Afficher l’adresse' });
  bouton.addEventListener('click', async () => {
    const afficher = contenu.hidden;
    contenu.hidden = !afficher;
    contenu.textContent = afficher ? 'Lecture…' : '';
    bouton.textContent = afficher ? 'Masquer l’adresse' : 'Afficher l’adresse';
    bouton.setAttribute('aria-expanded', String(afficher));
    if (!afficher) return;
    const donnees = await lireAdresses();
    if (contenu.isConnected && !contenu.hidden) {
      contenu.textContent = donnees?.sessionSuivie?.adresses?.sortie ?? donnees?.sessionSuivie?.adresses?.sortie6
        ?? donnees?.gluetun?.ip ?? indisponible;
    }
  });
  return el('span', { classe: 'airvpn-sortie' }, bouton, contenu);
}

function detailAdresses(lireAdresses) {
  const valeurs = el('dl');
  const detail = el('details', { classe: 'airvpn-adresses' },
    el('summary', { texte: 'Adresses VPN et IPv6' }), valeurs);
  detail.addEventListener('toggle', async () => {
    if (!detail.open) { valeurs.replaceChildren(); return; }
    valeurs.replaceChildren(rangee('Adresses', 'Lecture…'));
    const donnees = await lireAdresses();
    if (!detail.open || !detail.isConnected) return;
    const adresses = donnees?.sessionSuivie?.adresses;
    valeurs.replaceChildren(rangee('VPN IPv4', adresses?.vpn4),
      rangee('VPN IPv6', adresses?.vpn6), rangee('Sortie IPv6', adresses?.sortie6));
  });
  return detail;
}

function connexion({ gluetun: vpn, sessionSuivie: session, appareilSuivi, compte: airvpn }, serveurs, lireAdresses) {
  const [etat, ton] = ETATS[vpn.etat] ?? ETATS.inconnu;
  const region = session?.pays;
  const paysServeur = region ? drapeau(region) + ' ' + pays.of(region) : null;
  const serveur = serveurs.get(session?.serveur?.toLowerCase());
  return groupe('Connexion Gluetun' + (appareilSuivi ? ' · ' + appareilSuivi : ''), [
    el('dl', {},
      rangee('État du tunnel', etat, ton),
      rangee('Session AirVPN', session ? 'Connectée' : airvpn.etat === 'disponible' ? 'Aucune session identifiée' : null,
        session ? 'ok' : undefined),
      rangee('Serveur', session?.serveur),
      rangee('Lieu', [session?.ville, paysServeur].filter(Boolean).join(' · ') || null),
      rangee('Durée', duree(session?.depuis)),
      rangee('Port redirigé', vpn.port ?? 'Non renseigné'),
      rangee('IP de sortie', vpn.ipDisponible || session?.adressesDisponibles ? sortie(lireAdresses) : null),
      rangee('Débit et volume envoyés', session ? debit(session.debitEnvoi) + ' · ' + octets(session.envoyes) : null),
      rangee('Débit et volume reçus', session ? debit(session.debitReception) + ' · ' + octets(session.recus) : null),
      rangee('Capacité du serveur', session?.capacite == null ? null : session.capacite.toLocaleString('fr-FR') + ' Mbit/s'),
      rangee('Charge du serveur', serveur?.charge == null ? null : serveur.charge + ' %', serveur?.etat),
    ),
    session?.adressesDisponibles ? detailAdresses(lireAdresses) : null,
  ]);
}

function compte(airvpn) {
  if (airvpn.etat === 'non-configure') return groupe('Compte AirVPN', el('p', {
    texte: 'Enregistrez la clé dans Réglages → Compte et sécurité → AirVPN.',
  }));
  if (airvpn.etat !== 'disponible') return groupe('Compte AirVPN', el('p', { texte: 'Compte AirVPN indisponible.' }));
  return groupe('Compte AirVPN', el('dl', {},
    rangee('Abonnement', airvpn.actif === true ? 'Actif' : airvpn.actif === false ? 'Inactif' : null,
      airvpn.actif === true ? 'ok' : undefined),
    rangee('Jours restants', airvpn.joursRestants == null ? null : Math.max(0, airvpn.joursRestants)),
    rangee('Expiration', airvpn.expiration ? date.format(airvpn.expiration * 1000) : null),
  ));
}

function detailSession(session, serveurs) {
  const serveur = serveurs.get(session.serveur?.toLowerCase());
  const charge = serveur?.charge == null ? indisponible : serveur.charge + ' %';
  const sante = serveur?.etat && SANTE[serveur.etat];
  return el('article', { classe: 'airvpn-session' },
    el('h3', { texte: session.appareil ?? 'Appareil inconnu' }),
    el('dl', {},
      rangee('Serveur', session.serveur),
      rangee('Durée', duree(session.depuis)),
      rangee('Envoyés', octets(session.envoyes)),
      rangee('Reçus', octets(session.recus)),
      rangee('Charge du serveur', sante ? charge + ' · ' + sante : charge, serveur?.etat),
    ));
}

function sessionsActives(sessions, serveurs, selection) {
  if (!sessions.length) return groupe('Autres appareils', el('p', { texte: 'Aucune autre session active.' }));
  const dernieres = sessions.slice(2);
  const cartes = sessions.slice(0, sessions.length > 3 ? 2 : 3).map(session => detailSession(session, serveurs));
  if (sessions.length > 3) {
    const panneau = el('div', { classe: 'airvpn-session-detail' });
    const afficher = i => panneau.replaceChildren(detailSession(dernieres[i], serveurs));
    const choisir = el('select', { 'aria-label': 'Autres sessions actives', onchange: () => {
      selection(Number(choisir.value));
      afficher(Number(choisir.value));
    } }, dernieres.map((session, index) => el('option', {
      value: index, texte: session.appareil ?? session.serveur ?? 'Appareil inconnu',
    })));
    choisir.value = String(Math.min(selection(), dernieres.length - 1));
    afficher(Number(choisir.value));
    cartes.push(el('div', { classe: 'airvpn-session-choix' }, choisir, panneau));
  }
  return groupe('Autres appareils · ' + sessions.length, el('div', { classe: 'airvpn-sessions' }, cartes));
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
  const fermer = el('button', { type: 'button', classe: 'airvpn-action airvpn-fermer', 'aria-label': 'Fermer AirVPN', autofocus: true, texte: '×' });
  const lien = el('a', { classe: 'airvpn-action', href: API + 'client', target: '_blank', rel: 'noopener noreferrer',
    'aria-label': 'Espace client AirVPN, nouvel onglet', texte: 'Espace client ↗', onclick: event => {
      if (!accessible()) event.preventDefault();
    } });
  const barre = el('header', { classe: 'airvpn-barre' }, fermer,
    el('div', { classe: 'airvpn-identite' }, el('img', { src: LOGO, alt: '', width: 32, height: 32 }),
      el('h1', { texte: 'AirVPN' })), lien);
  const contenu = el('div', { classe: 'airvpn-contenu', 'aria-busy': 'true' },
    el('p', { role: 'status', texte: 'Lecture de l’état du VPN…' }));
  const releve = el('p', { classe: 'airvpn-releve' });
  const actualiser = el('button', { type: 'button', classe: 'airvpn-action', texte: 'Actualiser', onclick: event => {
    event.currentTarget.focus({ preventScroll: true });
    void charger();
  } });
  fenetre.append(barre, contenu, el('footer', { classe: 'airvpn-pied' }, releve, actualiser));
  document.body.append(fenetre);

  let requete, lectureAdresses, donneesCourantes, choix = 0, minuteur;
  function selection(index) {
    if (index !== undefined) choix = index;
    return choix;
  }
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
  function afficher(donnees) {
    const serveurs = new Map(donnees.serveurs.map(serveur => [serveur.nom.toLowerCase(), serveur]));
    const autre = donnees.compte.etat === 'disponible' ? sessionsActives(donnees.sessions, serveurs, selection) : null;
    contenu.replaceChildren(connexion(donnees, serveurs, lireAdresses),
      el('div', { classe: 'airvpn-colonne' }, compte(donnees.compte), autre));
  }
  async function charger() {
    if (requete || !fenetre.open || document.hidden || !accessible()) return;
    // Un rafraîchissement périodique ne remplace jamais le sélecteur pendant son utilisation.
    if (contenu.contains(document.activeElement)) return;
    const controle = new AbortController();
    requete = controle;
    contenu.setAttribute('aria-busy', 'true');
    try {
      const donnees = await jsonGet(API + 'etat', { signal: controle.signal });
      if (controle.signal.aborted || !fenetre.open || !accessible() || contenu.contains(document.activeElement)) return;
      donneesCourantes = donnees;
      afficher(donnees);
      releve.textContent = donnees.releve ? 'Dernier relevé à ' + heure.format(donnees.releve) : '';
    } catch {
      if (controle.signal.aborted || !fenetre.open || !accessible()) return;
      donneesCourantes = undefined;
      contenu.replaceChildren(el('p', { role: 'alert', texte: 'Les données VPN sont indisponibles. Utilisez Actualiser pour réessayer.' }));
      releve.textContent = '';
    } finally {
      if (requete === controle) requete = undefined;
      if (!requete) contenu.setAttribute('aria-busy', 'false');
    }
  }
  function suivreVisibilite(visible) {
    clearInterval(minuteur);
    if (visible && !document.hidden) {
      void charger();
      minuteur = setInterval(charger, 30_000);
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
