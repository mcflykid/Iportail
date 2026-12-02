import { el, RELEVE } from './dom.js';

// Fraîcheur des relevés affichés par les widgets (#493, suite de #496).
// Le serveur sert le dernier relevé pendant le renouvellement : il en donne l'âge, son cycle et l'échec éventuel
// de la dernière collecte (en-têtes X-Releve-*). Le cycle retenu est le plus long entre celui de la source et le
// rythme d'actualisation du navigateur : un widget lu toutes les 60 s ne paraît pas périmé à 45 s.
// - jusqu'à 2 cycles : relevé frais, la donnée passe telle quelle ;
// - au-delà de 2 cycles : état « périmé » et mention « Périmé · relevé de il y a X » ;
// - au-delà de 3 cycles : état « inconnu » ;
// - dernière collecte en échec : signalé tout de suite, quel que soit l'âge (état « inconnu » pour le widget).
// Un `etat: 'ok'` n'est donc jamais transmis au widget au-delà de 2 cycles : jamais de pastille verte périmée.
export function etatReleve(info, cycleClient = 0) {
  if (!info) return 'frais';
  if (info.echec) return 'echec';
  const cycle = Math.max(info.cycle, Number.isFinite(cycleClient) ? cycleClient : 0);
  if (info.age > 3 * cycle) return 'inconnu';
  if (info.age > 2 * cycle) return 'perime';
  return 'frais';
}

export function qualifierReleve(valeur, cycleClient = 0) {
  const info = valeur && typeof valeur === 'object' ? valeur[RELEVE] : null;
  if (!info) return valeur;
  const etat = etatReleve(info, cycleClient);
  const qualifie = { ...info, etat };
  let resultat = valeur;
  if (etat !== 'frais' && !Array.isArray(valeur) && valeur.etat === 'ok') {
    resultat = { ...valeur, etat: etat === 'perime' ? 'perime' : 'inconnu' };
  }
  Object.defineProperty(resultat, RELEVE, { value: qualifie, configurable: true });
  return resultat;
}

export function dureeDepuis(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} j`;
}

// Texte complet (infobulle) et forme courte visible, qui tient dans un widget 2 × 2.
export function texteReleve(info, maintenant = Date.now(), { court = false } = {}) {
  if (!info || !info.etat || info.etat === 'frais') return '';
  if (!Number.isFinite(info.age)) return 'Collecte indisponible';
  const duree = dureeDepuis(info.age + Math.max(0, maintenant - (info.recu ?? maintenant)));
  const depuis = 'relevé de il y a ' + duree;
  if (info.etat === 'echec') return court ? 'Échec · il y a ' + duree : 'Échec de collecte · ' + depuis;
  if (info.etat === 'inconnu') return court ? 'Inconnu · il y a ' + duree : 'État inconnu · ' + depuis;
  return court ? 'Périmé · il y a ' + duree : 'Périmé · ' + depuis;
}

const priorites = { perime: 1, inconnu: 2, echec: 3 };
const libelles = { perime: 'Périmé', inconnu: 'Ancien', echec: 'Échec' };
const relevesAccueil = new WeakMap();
let numeroDescription = 0;

function marquerAccueil(carte, info, maintenant, source) {
  let releves = relevesAccueil.get(carte);
  if (!releves) relevesAccueil.set(carte, releves = new Map());
  if (priorites[info?.etat]) releves.set(source, info);
  else releves.delete(source);
  const releve = [...releves.values()].reduce((pire, courant) =>
    !pire || priorites[courant.etat] > priorites[pire.etat] ? courant : pire, null);
  let description = carte.querySelector(':scope > .description-releve-widget');
  let mention = carte.querySelector('.etat-releve-widget');
  if (!releve) {
    if (description) {
      const autres = (carte.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== description.id);
      if (autres.length) carte.setAttribute('aria-describedby', autres.join(' '));
      else carte.removeAttribute('aria-describedby');
      description.remove();
    }
    mention?.remove();
    delete carte.dataset.releve;
    return;
  }
  carte.dataset.releve = releve.etat;
  const texte = texteReleve(releve, maintenant);
  if (!description) {
    description = el('span', { classe: 'description-releve-widget sr-only', id: 'description-releve-' + ++numeroDescription });
    carte.append(description);
    carte.setAttribute('aria-describedby', [carte.getAttribute('aria-describedby'), description.id].filter(Boolean).join(' '));
  }
  description.textContent = texte;
  // Le titre garde sa ligne. Sans en-tête, seule la panne exige une mention dans le flux de la carte.
  const titre = carte.querySelector(':scope > header h3, :scope > h3');
  const parent = carte.classList.contains('sans-donnees') ? null : titre || (releve.etat === 'echec' ? carte : null);
  if (!parent) {
    mention?.remove();
    return;
  }
  if (!mention) mention = el('span', { classe: 'etat-releve-widget', 'aria-hidden': 'true' });
  if (mention.parentElement !== parent) parent.append(mention);
  mention.textContent = Number.isFinite(releve.age) ? libelles[releve.etat] : 'Indisponible';
  mention.title = texte;
}

// L’accueil qualifie la donnée dans la carte, sans superposer de pastille. Les panneaux gardent leur mention.
export function marquerReleve(noeud, info, maintenant = Date.now(), source) {
  if (!noeud?.querySelector || noeud === globalThis.document?.body || noeud === globalThis.document?.documentElement) return;
  if (noeud.matches?.('#pages .carte')) return marquerAccueil(noeud, info, maintenant, source);
  if (!Number.isFinite(info?.age)) info = null;
  const texte = texteReleve(info, maintenant);
  let mention = noeud.querySelector(':scope > .widget-releve');
  if (!texte) {
    mention?.remove();
    delete noeud.dataset.releve;
    return;
  }
  noeud.dataset.releve = info.etat;
  if (!mention) {
    mention = el('p', { classe: 'widget-releve' });
    noeud.append(mention);
  }
  mention.dataset.releve = info.etat;
  mention.textContent = texteReleve(info, maintenant, { court: true });
  mention.title = texte;
}
