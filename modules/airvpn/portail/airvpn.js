import { el, fermerAuClicExterieur, jsonGet } from '/app/dom.js';
import { imageIconeSysteme } from '/app/icones-apps.js';
import { lireCsrf } from '/app/connexion.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp, iconeBarre } from '/app/barre-app.js';
import { barreCapacite, etat, miniCourbe } from '/app/visualisation.js';
import { INTERVALLE_RELEVES, RELEVES_MAX, debit, drapeau, duree, memoriserDebits, octets } from './airvpn-modele.js';

const CSS = '/app/modules/airvpn/airvpn.css';
const API = '/admin/api/prive/airvpn/';
// Chaque état porte une forme, un mot et une couleur (socle de visualisation, #491) : la couleur ne suffit jamais.
const ETATS = {
  actif: ['ok', 'VPN actif'], coupe: ['critique', 'VPN arrêté'],
  'non-configure': ['neutre', 'Gluetun à configurer'], inconnu: ['neutre', 'État inconnu'], indisponible: ['critique', 'Gluetun indisponible'],
};
const SANTE = { ok: ['ok', 'Normal'], warning: ['attention', 'À surveiller'], error: ['critique', 'En défaut'] };
// Seuils de la barre de charge : la teinte d’état n’apparaît qu’au-delà, comme pour l’occupation d’un volume.
const SEUILS_CHARGE = { attention: 0.7, critique: 0.9 };
const pays = new Intl.DisplayNames('fr-FR', { type: 'region' });
const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' });
const heure = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit' });
const indisponible = 'Indisponible';

function rangee(titre, valeur) {
  return el('div', { classe: 'airvpn-rangee' }, el('dt', { texte: titre }), el('dd', {}, valeur ?? indisponible));
}

function groupe(titre, contenu, classe = '') {
  return el('section', { classe: ('airvpn-groupe ' + classe).trim() },
    el('h2', { texte: titre }), el('div', { classe: 'airvpn-liste' }, contenu));
}

// Charge d’un serveur AirVPN : barre de capacité, pourcentage et, quand AirVPN la donne, sa santé (forme + mot).
function charge(serveur, nom) {
  if (serveur?.charge == null) return indisponible;
  const sante = SANTE[serveur.etat];
  return el('span', { classe: 'airvpn-charge' },
    barreCapacite(serveur.charge / 100, { libelle: 'Charge du serveur ' + (nom ?? ''), texte: serveur.charge + ' %', seuils: SEUILS_CHARGE }),
    el('span', { classe: 'airvpn-chiffre', texte: serveur.charge + ' %' }), sante ? etat(...sante) : null);
}

function sortie(lireAdresses) {
  const contenu = el('span', { id: 'airvpn-ip-sortie', role: 'status', hidden: true });
  const bouton = el('button', { type: 'button', classe: 'airvpn-bouton', 'aria-controls': contenu.id,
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
  return el('span', { classe: 'airvpn-sortie' }, contenu, bouton);
}

// Les adresses VPN et IPv6 restent masquées, comme l’IP de sortie : un bouton les dévoile sous sa ligne.
function detailAdresses(lireAdresses) {
  const valeurs = el('dl', { id: 'airvpn-adresses-vpn', classe: 'airvpn-adresses' });
  const bouton = el('button', { type: 'button', classe: 'airvpn-bouton', 'aria-controls': valeurs.id,
    'aria-expanded': 'false', texte: 'Afficher' });
  const commande = rangee('Adresses VPN et IPv6', bouton);
  let visibles = false;
  const masquer = () => {
    visibles = false;
    bouton.textContent = 'Afficher';
    bouton.setAttribute('aria-label', 'Afficher les adresses');
    bouton.setAttribute('aria-expanded', 'false');
    valeurs.replaceChildren(commande);
  };
  bouton.addEventListener('click', async () => {
    if (visibles) { masquer(); return; }
    visibles = true;
    bouton.textContent = 'Masquer';
    bouton.setAttribute('aria-label', 'Masquer les adresses');
    bouton.setAttribute('aria-expanded', 'true');
    valeurs.replaceChildren(commande, rangee('VPN IPv4', 'Lecture…'));
    const donnees = await lireAdresses();
    if (!visibles || !valeurs.isConnected) return;
    const adresses = donnees?.sessionSuivie?.adresses;
    valeurs.replaceChildren(commande, rangee('VPN IPv4', adresses?.vpn4),
      rangee('VPN IPv6', adresses?.vpn6), rangee('Sortie IPv6', adresses?.sortie6));
  });
  masquer();
  return valeurs;
}

function connexion({ gluetun: vpn, sessionSuivie: session, appareilSuivi, compte: airvpn }, serveurs, lireAdresses) {
  const region = session?.pays;
  const paysServeur = region ? drapeau(region) + ' ' + pays.of(region) : null;
  const serveur = serveurs.get(session?.serveur?.toLowerCase());
  return groupe('Connexion Gluetun' + (appareilSuivi ? ' · ' + appareilSuivi : ''), [
    el('dl', {},
      rangee('État du tunnel', etat(...(ETATS[vpn.etat] ?? ETATS.inconnu))),
      rangee('Session AirVPN', session ? etat('ok', 'Connectée')
        : airvpn.etat === 'disponible' ? etat('neutre', 'Aucune session identifiée') : null),
      rangee('Serveur', session?.serveur),
      rangee('Lieu', [session?.ville, paysServeur].filter(Boolean).join(' · ') || null),
      rangee('Durée', duree(session?.depuis)),
      rangee('Port redirigé', vpn.port ?? 'Non renseigné'),
      rangee('IP de sortie', vpn.ipDisponible || session?.adressesDisponibles ? sortie(lireAdresses) : null),
      rangee('Capacité du serveur', session?.capacite == null ? null : session.capacite.toLocaleString('fr-FR') + ' Mbit/s'),
      rangee('Charge du serveur', charge(serveur, session?.serveur)),
    ),
    session?.adressesDisponibles ? detailAdresses(lireAdresses) : null,
  ]);
}

// Débits de la session suivie : chiffre actuel et volume, mini-courbe depuis l’ouverture de la fenêtre (base à zéro).
// L’axe couvre toujours une heure : le dernier relevé est au bord droit, l’heure encore vide reste à gauche.
const surUneHeure = serie => [...Array(Math.max(0, RELEVES_MAX - serie.length)).fill(null), ...serie];
function debits(session, historique) {
  if (!session) return groupe('Débits', el('p', { texte: 'Aucune session suivie.' }));
  const maximum = Math.max(1, ...historique.envoi, ...historique.reception);
  const sens = (titre, libelle, valeur, volume, serie) => el('div', { classe: 'airvpn-debit' },
    el('div', { classe: 'airvpn-debit-tete' }, el('span', { texte: titre }),
      el('span', { classe: 'airvpn-chiffre', texte: debit(valeur) + ' · ' + octets(volume) })),
    miniCourbe(surUneHeure(serie), { libelle, hauteur: 34, largeur: 420, min: 0, max: maximum, formater: debit }));
  return groupe('Débits depuis l’ouverture', [
    sens('Reçus', 'Débit reçu', session.debitReception, session.recus, historique.reception),
    sens('Envoyés', 'Débit envoyé', session.debitEnvoi, session.envoyes, historique.envoi),
  ], 'airvpn-debits');
}

function compte(airvpn) {
  if (airvpn.etat === 'non-configure') return groupe('Compte AirVPN', el('p', {
    texte: 'Enregistrez la clé dans Réglages → Compte et sécurité → AirVPN.',
  }));
  if (airvpn.etat !== 'disponible') return groupe('Compte AirVPN', el('p', { texte: 'Compte AirVPN indisponible.' }));
  return groupe('Compte AirVPN', el('dl', {},
    rangee('Abonnement', airvpn.actif === true ? etat('ok', 'Actif') : airvpn.actif === false ? etat('critique', 'Inactif') : null),
    rangee('Jours restants', airvpn.joursRestants == null ? null : String(Math.max(0, airvpn.joursRestants))),
    rangee('Expiration', airvpn.expiration ? date.format(airvpn.expiration * 1000) : null),
  ));
}

// Une ligne de liste par appareil : nom et charge du serveur, puis serveur, durée et volumes en texte secondaire.
function ligneSession(session, serveurs) {
  const serveur = serveurs.get(session.serveur?.toLowerCase());
  const details = [session.serveur ?? 'Serveur inconnu', duree(session.depuis),
    octets(session.envoyes) + ' envoyés', octets(session.recus) + ' reçus'].join(' · ');
  return el('li', { classe: 'airvpn-session' },
    el('span', { classe: 'airvpn-session-nom', texte: session.appareil ?? 'Appareil inconnu' }),
    el('span', { classe: 'airvpn-session-charge' }, charge(serveur, session.serveur)),
    el('span', { classe: 'airvpn-session-details', texte: details }));
}

function sessionsActives(sessions, serveurs) {
  if (!sessions.length) return groupe('Autres appareils', el('p', { texte: 'Aucune autre session active.' }));
  // Safari retire la sémantique de liste d’un ul mis en grille : role="list" la rétablit.
  return groupe('Autres appareils · ' + sessions.length,
    el('ul', { classe: 'airvpn-sessions', role: 'list' }, sessions.map(session => ligneSession(session, serveurs))));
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
  // Le logo officiel fait partie du titre (masqué aux lecteurs d’écran) : l’ensemble reste centré, comme Freebox.
  const titre = el('h1', { texte: 'AirVPN', autofocus: true, tabindex: '-1' });
  titre.prepend(imageIconeSysteme('airvpn', { classe: 'airvpn-logo', width: 28, height: 28 }));
  const fermer = el('button', { type: 'button', classe: 'airvpn-fermer', 'aria-label': 'Fermer AirVPN', texte: '×' });
  // L’espace client passe par la route privée, qui ne redirige que vers l’adresse fixe d’AirVPN.
  const lien = el('a', { classe: 'airvpn-client', href: API + 'client', target: '_blank', rel: 'noopener noreferrer',
    'aria-label': 'Ouvrir l’espace client AirVPN dans un nouvel onglet', title: 'Ouvrir l’espace client AirVPN dans un nouvel onglet',
    onclick: event => { if (!accessible()) event.preventDefault(); } }, iconeBarre('externe'));
  const actualiser = actionBarre('Actualiser AirVPN', 'actualiser', () => void charger({ manuel: true }), 'airvpn-actualiser');
  const barre = equiperBarreApp(el('header', { classe: 'airvpn-barre' }), { titre, debut: [fermer], fin: [lien, actualiser] });
  const contenu = el('div', { classe: 'airvpn-contenu', 'aria-busy': 'true' },
    el('p', { classe: 'airvpn-attente', role: 'status', texte: 'Lecture de l’état du VPN…' }));
  const releve = el('p', { classe: 'airvpn-releve' });
  fenetre.append(barre, contenu, el('footer', { classe: 'airvpn-pied' }, releve));
  document.body.append(fenetre);

  let requete, lectureAdresses, donneesCourantes, historique, minuteur;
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
    const autres = donnees.compte.etat === 'disponible' ? sessionsActives(donnees.sessions, serveurs) : null;
    contenu.replaceChildren(
      el('div', { classe: 'airvpn-colonne' }, connexion(donnees, serveurs, lireAdresses), compte(donnees.compte)),
      el('div', { classe: 'airvpn-colonne' }, debits(donnees.sessionSuivie, historique), autres));
  }
  function erreur() {
    const reessayer = el('button', { type: 'button', classe: 'airvpn-bouton', texte: 'Réessayer',
      onclick: () => void charger({ manuel: true }) });
    contenu.replaceChildren(el('div', { classe: 'airvpn-erreur', role: 'alert' },
      el('p', { texte: 'Les données VPN sont indisponibles.' }), reessayer));
    return reessayer;
  }
  async function charger({ manuel = false } = {}) {
    if (requete || !fenetre.open || document.hidden || !accessible()) return;
    // Un rafraîchissement périodique ne remplace jamais le contenu pendant son utilisation (adresse dévoilée, détail ouvert).
    if (!manuel && contenu.contains(document.activeElement)) return;
    const controle = new AbortController();
    requete = controle;
    contenu.setAttribute('aria-busy', 'true');
    try {
      const donnees = await jsonGet(API + 'etat', { signal: controle.signal });
      if (controle.signal.aborted || !fenetre.open || !accessible()) return;
      const actif = document.activeElement;
      const depuisContenu = contenu.contains(actif);
      if (!manuel && depuisContenu) return;
      const selecteurFocus = depuisContenu
        ? ['.airvpn-sortie button', '.airvpn-adresses button'].find(selecteur => actif.matches(selecteur))
        : undefined;
      donneesCourantes = donnees;
      historique = memoriserDebits(historique, donnees.sessionSuivie, donnees.appareilSuivi, donnees.sessionSuivie?.releve);
      afficher(donnees);
      releve.textContent = donnees.releve ? 'Dernier relevé à ' + heure.format(donnees.releve) : '';
      if (depuisContenu) {
        const equivalent = selecteurFocus && contenu.querySelector(selecteurFocus);
        (equivalent || actualiser).focus({ preventScroll: true });
      }
    } catch {
      if (controle.signal.aborted || !fenetre.open || !accessible()) return;
      const actif = document.activeElement;
      if (!manuel && contenu.contains(actif)) return;
      donneesCourantes = undefined;
      const restaurerFocus = contenu.contains(actif) || actif === actualiser;
      const reessayer = erreur();
      if (restaurerFocus) reessayer.focus({ preventScroll: true });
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
      minuteur = setInterval(charger, INTERVALLE_RELEVES);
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
