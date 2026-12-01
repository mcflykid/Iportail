import { el, fermerAuClicExterieur, jsonGet } from '/app/dom.js';
import { lireCsrf } from '/app/connexion.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { duree, octets } from './airvpn-modele.js';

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
    el('dd', { 'data-ton': ton, texte: valeur ?? indisponible }));
}

function groupe(titre, contenu) {
  return el('section', { classe: 'airvpn-groupe' },
    el('h2', { texte: titre }), el('div', { classe: 'airvpn-liste' }, contenu));
}

function connexion(vpn) {
  const [etat, ton] = ETATS[vpn.etat] ?? ETATS.inconnu;
  return groupe('Connexion Gluetun', el('dl', {},
    rangee('État', etat, ton),
    rangee('IP publique', vpn.ip),
    rangee('Serveur', vpn.serveur),
    rangee('Pays', vpn.pays ? pays.of(vpn.pays) : null),
    rangee('Durée', duree(vpn.depuis)),
    rangee('Port redirigé', vpn.port ?? 'Non renseigné'),
  ));
}

function compte(airvpn) {
  if (airvpn.etat === 'non-configure') return groupe('Compte AirVPN', el('p', {
    texte: 'Enregistrez la clé dans Réglages → Code et sécurité → AirVPN.',
  }));
  if (airvpn.etat !== 'disponible') return groupe('Compte AirVPN', el('p', { texte: 'Compte AirVPN indisponible.' }));
  return groupe('Compte AirVPN', el('dl', {},
    rangee('Abonnement', airvpn.actif === true ? 'Actif' : airvpn.actif === false ? 'Inactif' : null,
      airvpn.actif === true ? 'ok' : undefined),
    rangee('Expiration', airvpn.expiration ? date.format(airvpn.expiration * 1000) : null),
  ));
}

function detailSession(session, serveurs) {
  const serveur = serveurs.get(session.serveur);
  const charge = serveur?.charge == null ? indisponible : serveur.charge + ' %';
  const sante = serveur?.etat && SANTE[serveur.etat];
  return el('article', { classe: 'airvpn-session' },
    el('h3', { texte: session.serveur ?? 'Serveur inconnu' }),
    el('dl', {},
      rangee('Durée', duree(session.depuis)),
      rangee('Envoyés', octets(session.envoyes)),
      rangee('Reçus', octets(session.recus)),
      rangee('Charge du serveur', sante ? charge + ' · ' + sante : charge, serveur?.etat),
    ));
}

function sessionsActives(sessions, serveurs, selection) {
  if (!sessions.length) return groupe('Sessions actives', el('p', { texte: 'Aucune session active.' }));
  const parNom = new Map(serveurs.map(serveur => [serveur.nom, serveur]));
  const dernieres = sessions.slice(4);
  const cartes = sessions.slice(0, sessions.length > 5 ? 4 : 5).map(session => detailSession(session, parNom));
  if (sessions.length > 5) {
    const panneau = el('div', { classe: 'airvpn-session-detail' });
    const choisir = el('select', { 'aria-label': 'Autres sessions actives', onchange: () => {
      selection(Number(choisir.value));
      panneau.replaceChildren(detailSession(dernieres[Number(choisir.value)], parNom));
    } }, dernieres.map((session, index) => el('option', {
      value: index, texte: (index + 5) + ' · ' + (session.serveur ?? 'Serveur inconnu'),
    })));
    choisir.value = String(Math.min(selection(), dernieres.length - 1));
    panneau.append(detailSession(dernieres[Number(choisir.value)], parNom));
    cartes.push(el('div', { classe: 'airvpn-session-choix' }, choisir, panneau));
  }
  return groupe('Sessions actives · ' + sessions.length, el('div', { classe: 'airvpn-sessions' }, cartes));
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

  let requete, choix = 0, minuteur;
  function selection(index) {
    if (index !== undefined) choix = index;
    return choix;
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
      const sections = [connexion(donnees.gluetun), compte(donnees.compte)];
      if (donnees.compte.etat === 'disponible') sections.push(sessionsActives(donnees.sessions, donnees.serveurs, selection));
      contenu.replaceChildren(...sections);
      releve.textContent = donnees.releve ? 'Dernier relevé à ' + heure.format(donnees.releve) : '';
    } catch {
      if (controle.signal.aborted || !fenetre.open || !accessible()) return;
      contenu.replaceChildren(el('p', { role: 'alert', texte: 'Les données VPN sont indisponibles. Utilisez Actualiser pour réessayer.' }));
      releve.textContent = '';
    } finally {
      if (requete === controle) requete = undefined;
      if (!requete) contenu.setAttribute('aria-busy', 'false');
    }
  }
  const commandes = equiperFenetre(fenetre, barre, {
    id: 'airvpn', titre: 'AirVPN', systeme: 'airvpn', privee: true, autorise: accessible, source,
    surVisibilite(visible) {
      clearInterval(minuteur);
      if (visible) {
        void charger();
        minuteur = setInterval(charger, 30_000);
      } else {
        requete?.abort();
        requete = undefined;
      }
    },
  });
  fermer.addEventListener('click', () => void commandes.fermer());
  fenetre.addEventListener('close', () => {
    clearInterval(minuteur);
    requete?.abort();
    fenetre.remove();
  }, { once: true });
  return fenetre;
}
