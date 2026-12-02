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

function ligne(libelle, valeur) {
  return el('div', {}, el('dt', { texte: libelle }), el('dd', {}, valeur));
}

export function ouvrirFicheService(id, { source, autorise, nomCarte = () => null, carteAvecAcces = () => false, ouvrirAcces, incident, surFermeture }) {
  if (!autorise() || !Object.hasOwn(SERVICES_SUIVIS, id) || document.querySelector('.fiche-etat-service[open]')) return;
  const titre = el('h2', { id: 'etat-service-titre', texte: 'État du service', tabindex: '-1' });
  const barre = el('header', { classe: 'suivi-services-barre' }, titre);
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
  const corps = el('section', { classe: 'suivi-services-panneau', 'aria-label': SERVICES_SUIVIS[id] }, statut, conseil, contenu);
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
      const indication = conseilFicheService(etat);
      const etatConnu = typeof etat === 'string' && Object.hasOwn(ETATS, etat);
      carteAcces = indication?.reglages && ouvrirAcces ? cartes.find(carteAvecAcces) : null;
      if (!carteAcces && document.activeElement === acces) titre.focus({ preventScroll: true });
      acces.hidden = !carteAcces;
      conseil.hidden = !indication;
      texteConseil.textContent = indication?.texte ?? '';
      contenu.replaceChildren(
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
          noms.length ? el('ul', {}, noms.map((nom) => el('li', { texte: nom }))) : el('p', { texte: 'Aucune carte liée.' })));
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
