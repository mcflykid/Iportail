import { lireSource, surveillerSource } from './rafraichissement.js';
import { el, iconeMono } from './dom.js';
import { etat as etatVisuel } from './visualisation.js';

const CHEMIN = '/admin/api/prive/services-supervises';
const TITRE = 'Services surveillés';
const nombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const ETAT = { ok: 'Disponible', panne: 'Indisponible' };
const etat = (service) => service.disponible ? 'ok' : 'panne';
const pourcent = (valeur) => nombre.format(valeur) + ' %';

export function widgetSupervisionServices(widget, emplacement) {
  const { w, h } = emplacement;
  const liste = el('ul', { classe: 'suivi-services-liste' });
  const bilan = el('p', { classe: 'suivi-services-bilan', texte: 'Collecte en cours' });
  const carte = el('article', { classe: 'carte prive-carte suivi-services-widget' },
    el('header', {}, el('h3', {}, iconeMono('activite'), el('span', { texte: widget.label || TITRE }))), bilan, liste);
  // Idée 7 (choix du propriétaire, 1er décembre 2026) : chaque état en forme + mot. Si tout va bien, un seul résumé ;
  // sinon, seulement les sauvegardes anciennes et les services en panne (le grand format liste tous les services).
  async function charger(lire) {
    try {
      const { services, sauvegardes } = await lire();
      const actifs = services.filter((s) => s.disponible).length;
      const anciennes = sauvegardes.filter((s) => s.ancienne);
      const niveau = actifs < services.length ? 'critique' : anciennes.length ? 'attention' : 'ok';
      const total = services.length + ' service' + (services.length > 1 ? 's' : '');
      bilan.replaceChildren(services.length
        ? etatVisuel(niveau, niveau === 'ok' ? (w >= 4 ? 'Tout est disponible · ' + total : 'Aucune panne')
          : niveau === 'attention' ? anciennes.length + (anciennes.length > 1 ? ' sauvegardes anciennes' : ' sauvegarde ancienne')
            : `${actifs} / ${services.length} disponibles`)
        : sauvegardes.length ? etatVisuel(anciennes.length ? 'attention' : 'ok', `${sauvegardes.length} sauvegarde${sauvegardes.length > 1 ? 's' : ''}`)
          : 'Aucun relevé');
      const place = h >= 4 ? 6 : w >= 4 ? 2 : 0;
      const montres = (h >= 4 ? services.toSorted((a, b) => Number(a.disponible) - Number(b.disponible)) : services.filter((s) => !s.disponible));
      const lignes = [
        ...anciennes.map((s) => el('li', {}, etatVisuel('attention', s.nom + ' · sauvegarde ancienne'))),
        ...montres.map((service) => el('li', {},
          etatVisuel(service.disponible ? 'ok' : 'critique', service.nom + ' · ' + ETAT[etat(service)]),
          h >= 4 && Number.isFinite(service.disponibilite24h) ? el('span', { texte: pourcent(service.disponibilite24h), title: 'Disponibilité 24 h' }) : null)),
      ].slice(0, place);
      liste.replaceChildren(...lignes);
    } catch { bilan.textContent = 'Supervision indisponible'; liste.replaceChildren(); }
  }
  if (!emplacement.apercu) surveillerSource(carte, CHEMIN, charger);
  else void charger(() => lireSource(CHEMIN));
  return carte;
}
