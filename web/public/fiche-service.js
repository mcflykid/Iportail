import { equiperBarreApp } from './barre-app.js';
import { api } from './connexion.js';
import { el } from './dom.js';
import { equiperFenetre } from './fenetres.js';
import { surveillerSource } from './rafraichissement.js';
import { SERVICES_SUIVIS } from './services-cartes.js';

const ETATS = {
  ok: 'Disponible', 'non-configure': 'Non configuré', injoignable: 'Injoignable', refuse: 'Refusé', perime: 'Périmé',
};
const CONSEILS = {
  'non-configure': { texte: 'Vérifiez que l’accès au service est configuré.', reglages: true },
  injoignable: { texte: 'Vérifiez que le service est démarré et accessible depuis Iportail.', reglages: false },
  refuse: { texte: 'Vérifiez que les accès du service sont encore valides.', reglages: true },
  perime: { texte: 'Vérifiez si la dernière collecte du service a abouti.', reglages: false },
};
export function conseilFicheService(etat) {
  return typeof etat === 'string' && Object.hasOwn(CONSEILS, etat) ? CONSEILS[etat] : null;
}

const dateHeure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' });

function dateFiche(date, repli) {
  return Number.isFinite(date) ? el('time', { datetime: new Date(date).toISOString(), texte: dateHeure.format(date) }) : repli;
}

const DUREES_MAINTENANCE = [[15, '15 min', '15 minutes'], [60, '1 h', '1 heure'], [240, '4 h', '4 heures'], [1440, '24 h', '24 heures']];

// Durée lisible d'un incident : « 12 min », « 3 h 05 », « 2 j 4 h ».
export function dureeIncident(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return minutes + ' min';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' h ' + String(minutes % 60).padStart(2, '0');
  return Math.floor(minutes / 1440) + ' j ' + Math.floor(minutes % 1440 / 60) + ' h';
}

function ligne(libelle, valeur) {
  return el('div', {}, el('dt', { texte: libelle }), el('dd', {}, valeur));
}

export function ouvrirFicheService(id, { source, autorise, nomCarte = () => null, carteAvecAcces = () => false, ouvrirAcces, incident, surFermeture }) {
  if (!autorise() || !Object.hasOwn(SERVICES_SUIVIS, id) || document.querySelector('.fiche-etat-service[open]')) return;
  const titre = el('h2', { id: 'etat-service-titre', texte: 'État du service', tabindex: '-1' });
  // Feuille iOS : « Fermer » nommé à gauche, titre centré (docs/direction-artistique.md, « Barre d’app »).
  const fermer = el('button', { type: 'button', classe: 'fiche-service-fermer', texte: 'Fermer', 'aria-label': 'Fermer l’état du service',
    onclick: () => fenetre.querySelector('[data-commande="fermer"]')?.click() });
  const barre = equiperBarreApp(el('header', { classe: 'suivi-services-barre' }), { titre, debut: [fermer] });
  const statut = el('p', { role: 'status', texte: 'Chargement de la fiche…' });
  const contenu = el('div');
  const texteConseil = el('p');
  let carteAcces, ouvrirApresFermeture;
  const acces = el('button', { type: 'button', classe: 'fiche-service-acces', hidden: true, texte: 'Ouvrir les réglages du service',
    onclick: () => {
      if (!autorise() || !fenetre.open || acces.hidden) return;
      ouvrirApresFermeture = carteAcces;
      fenetre.close();
    } });
  const conseil = el('section', { classe: 'fiche-service-conseil', hidden: true },
    el('h3', { texte: 'Première vérification' }), texteConseil, acces);
  // Maintenance : posée ou levée par l'administrateur (session, origine et jeton CSRF vérifiés par le serveur) ; elle expire seule.
  const etatMaintenance = el('p', { role: 'status' });
  // Durée en segments (boutons radio natifs : flèches du clavier et lecteurs d’écran sans code), à la place d’un menu natif.
  const duree = el('fieldset', { classe: 'fiche-service-durees' }, el('legend', { texte: 'Durée de la maintenance' }),
    DUREES_MAINTENANCE.map(([minutes, court, long], i) => el('label', { title: long },
      el('input', { type: 'radio', name: 'duree-maintenance', value: minutes, 'aria-label': long, checked: i === 0 }), el('span', { texte: court }))));
  const basculer = el('button', { type: 'button', classe: 'fiche-service-acces' });
  const maintenance = el('section', { classe: 'fiche-etat-cartes fiche-service-maintenance', hidden: true },
    el('h3', { texte: 'Maintenance' }), etatMaintenance, el('div', { classe: 'fiche-service-actions' }, duree, basculer));
  let jusqua = null, occupe = false;
  function afficherMaintenance(fin) {
    jusqua = Number.isFinite(fin) ? fin : null;
    maintenance.hidden = false;
    // Un tableau passé tel quel serait converti en texte (« [object HTMLTimeElement] ») : les nœuds sont étalés.
    etatMaintenance.replaceChildren(...(jusqua === null ? ['Aucune maintenance : les alertes de ce service sont actives.']
      : ['Alertes suspendues jusqu’à ', dateFiche(jusqua), '.']));
    duree.hidden = jusqua !== null;
    basculer.textContent = jusqua === null ? 'Mettre en maintenance' : 'Lever la maintenance';
  }
  basculer.addEventListener('click', async () => {
    if (occupe || !autorise()) return;
    occupe = true;
    basculer.disabled = true;
    const pose = jusqua === null;
    const chemin = 'prive/services-supervises/' + id + '/maintenance';
    const reponse = await api(chemin, pose ? { method: 'POST', corps: { minutes: Number(duree.querySelector('input:checked')?.value ?? DUREES_MAINTENANCE[0][0]) } } : { method: 'DELETE' });
    occupe = false;
    basculer.disabled = false;
    if (!fenetre.open) return;
    if (reponse.ok) afficherMaintenance(pose ? reponse.donnees?.jusqua : null);
    else etatMaintenance.textContent = 'Action impossible : ' + (reponse.statut === 403 || reponse.statut === 401 ? 'reconnectez-vous.' : 'réessayez.');
    basculer.focus({ preventScroll: true });
  });
  const incidents = el('section', { classe: 'fiche-etat-cartes fiche-service-incidents', hidden: true });
  const corps = el('section', { classe: 'suivi-services-panneau', 'aria-label': SERVICES_SUIVIS[id] }, statut, conseil, contenu, maintenance, incidents);
  const fenetre = el('dialog', { classe: 'suivi-services-detail fiche-etat-service', 'aria-labelledby': titre.id }, barre, corps);
  document.body.append(fenetre);
  equiperFenetre(fenetre, barre, { id: 'etat-service', titre: 'État du service', privee: true, conserver: false, autorise, source });
  titre.focus({ preventScroll: true });

  const chemin = '/admin/api/prive/services-supervises/' + id + (incident ? '?incident=' + incident : '');
  const arreter = surveillerSource(corps, chemin, async (lire) => {
    try {
      const { etat, date, dernierSucces, cartes, incident: historique, incidents: recents, maintenance: pose } = await lire();
      if (!autorise() || !fenetre.open) return;
      const noms = cartes.map((idCarte) => nomCarte(idCarte) ?? idCarte);
      statut.textContent = '';
      const indication = conseilFicheService(etat);
      const etatConnu = typeof etat === 'string' && Object.hasOwn(ETATS, etat);
      carteAcces = indication?.reglages && ouvrirAcces ? cartes.find(carteAvecAcces) : null;
      if (!carteAcces && document.activeElement === acces) titre.focus({ preventScroll: true });
      acces.hidden = !carteAcces;
      conseil.hidden = !indication;
      texteConseil.textContent = indication?.texte ?? '';
      if (!occupe) afficherMaintenance(pose?.jusqua);
      maintenance.hidden = pose === undefined;   // service non configuré : rien à suspendre
      incidents.hidden = !Array.isArray(recents);
      incidents.replaceChildren(el('h3', { texte: 'Incidents récents' }), recents?.length
        ? el('ul', {}, recents.map((i) => el('li', {}, dateFiche(i.debut), i.resolution
          ? ' · résolu, durée ' + dureeIncident(i.resolution - i.debut) : ' · en cours depuis ' + dureeIncident(Date.now() - i.debut))))
        : el('p', { texte: 'Aucun incident récent.' }));
      contenu.replaceChildren(...[
        el('article', { classe: 'suivi-services-fiche' },
          el('header', {}, el('h3', { texte: SERVICES_SUIVIS[id] }),
            el('span', { classe: 'suivi-services-etat', 'data-etat': etat === 'ok' ? 'ok' : !etatConnu || etat === 'perime' ? 'mixte' : 'panne',
              texte: etatConnu ? ETATS[etat] : 'État inconnu' })),
          el('dl', {}, ligne('Dernière mesure réussie', dateFiche(dernierSucces, 'Aucune mesure réussie')),
            ligne('Dernier contrôle', dateFiche(date, 'Aucun contrôle')))),
        historique && el('section', { classe: 'suivi-services-fiche fiche-etat-cartes' }, el('h3', { texte: 'Incident' }),
          el('dl', {}, ligne('Début', dateFiche(historique.debut)), ligne('Dernière mesure de l’incident', dateFiche(historique.date)),
            ligne('Résolution', dateFiche(historique.resolution, 'Non confirmée')))),
        el('section', { classe: 'fiche-etat-cartes' }, el('h3', { texte: 'Cartes liées' }),
          noms.length ? el('ul', {}, noms.map((nom) => el('li', { texte: nom }))) : el('p', { texte: 'Aucune carte liée.' })),
      ].filter(Boolean));   // sans incident, rien à la place de la section (et non le texte « undefined »)
    } catch {
      if (!autorise() || !fenetre.open) return;
      if (document.activeElement === acces) titre.focus({ preventScroll: true });
      conseil.hidden = true;
      contenu.replaceChildren();
      statut.textContent = 'État du service indisponible.';
    }
  }, { gererCycle: false });
  fenetre.addEventListener('close', () => {
    arreter();
    fenetre.remove();
    surFermeture?.();
    if (ouvrirApresFermeture && autorise()) ouvrirAcces(ouvrirApresFermeture);
  }, { once: true });
}
