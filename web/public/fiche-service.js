import { el } from './dom.js';
import { equiperFenetre } from './fenetres.js';
import { surveillerSource } from './rafraichissement.js';
import { SERVICES_SUIVIS } from './services-cartes.js';

const ETATS = {
  ok: 'Disponible', 'non-configure': 'Non configuré', injoignable: 'Injoignable', refuse: 'Refusé', perime: 'Périmé',
};
const dateHeure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' });

function dateFiche(date, repli) {
  return Number.isFinite(date) ? el('time', { datetime: new Date(date).toISOString(), texte: dateHeure.format(date) }) : repli;
}

function ligne(libelle, valeur) {
  return el('div', {}, el('dt', { texte: libelle }), el('dd', {}, valeur));
}

export function ouvrirFicheService(id, { source, autorise, nomCarte = () => null, incident, surFermeture }) {
  if (!autorise() || !Object.hasOwn(SERVICES_SUIVIS, id) || document.querySelector('.fiche-etat-service[open]')) return;
  const titre = el('h2', { id: 'etat-service-titre', texte: 'État du service', tabindex: '-1' });
  const barre = el('header', { classe: 'suivi-services-barre' }, titre);
  const statut = el('p', { role: 'status', texte: 'Chargement de la fiche…' });
  const contenu = el('div');
  const corps = el('section', { classe: 'suivi-services-panneau', 'aria-label': SERVICES_SUIVIS[id] }, statut, contenu);
  const fenetre = el('dialog', { classe: 'suivi-services-detail fiche-etat-service', 'aria-labelledby': titre.id }, barre, corps);
  document.body.append(fenetre);
  equiperFenetre(fenetre, barre, { id: 'etat-service', titre: 'État du service', privee: true, conserver: false, autorise, source });
  titre.focus({ preventScroll: true });

  const chemin = '/admin/api/prive/services-supervises/' + id + (incident ? '?incident=' + incident : '');
  const arreter = surveillerSource(corps, chemin, async (lire) => {
    try {
      const { etat, date, dernierSucces, cartes, incident: historique } = await lire();
      if (!autorise() || !fenetre.open) return;
      const noms = cartes.map((idCarte) => nomCarte(idCarte) ?? idCarte);
      statut.textContent = '';
      contenu.replaceChildren(
        el('article', { classe: 'suivi-services-fiche' },
          el('header', {}, el('h3', { texte: SERVICES_SUIVIS[id] }),
            el('span', { classe: 'suivi-services-etat', 'data-etat': etat === 'ok' ? 'ok' : etat === 'perime' ? 'mixte' : 'panne',
              texte: ETATS[etat] })),
          el('dl', {}, ligne('Dernière mesure réussie', dateFiche(dernierSucces, 'Aucune mesure réussie')),
            ligne('Dernier contrôle', dateFiche(date, 'Aucun contrôle')))),
        historique && el('section', { classe: 'suivi-services-fiche fiche-etat-cartes' }, el('h3', { texte: 'Incident' }),
          el('dl', {}, ligne('Début', dateFiche(historique.debut)), ligne('Dernière mesure de l’incident', dateFiche(historique.date)),
            ligne('Résolution', dateFiche(historique.resolution, 'Non confirmée')))),
        el('section', { classe: 'fiche-etat-cartes' }, el('h3', { texte: 'Cartes liées' }),
          noms.length ? el('ul', {}, noms.map((nom) => el('li', { texte: nom }))) : el('p', { texte: 'Aucune carte liée.' })));
    } catch {
      if (!autorise() || !fenetre.open) return;
      contenu.replaceChildren();
      statut.textContent = 'État du service indisponible.';
    }
  }, { gererCycle: false });
  fenetre.addEventListener('close', () => { arreter(); fenetre.remove(); surFermeture?.(); }, { once: true });
}
