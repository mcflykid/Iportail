import { CADENCES } from './cadences-sources.js';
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

// Texte du relevé et libellé court pour un état dégradé.
export function texteReleve(info, maintenant = Date.now(), { court = false } = {}) {
  if (!info || !info.etat) return '';
  if (!Number.isFinite(info.age)) return 'Collecte indisponible';
  const duree = dureeDepuis(info.age + Math.max(0, maintenant - (info.recu ?? maintenant)));
  if (info.etat === 'frais') return court ? 'Relevé · ' + duree : 'Dernier relevé il y a ' + duree;
  const depuis = 'relevé de il y a ' + duree;
  if (info.etat === 'echec') return court ? 'Échec · il y a ' + duree : 'Échec de collecte · ' + depuis;
  if (info.etat === 'inconnu') return court ? 'Inconnu · il y a ' + duree : 'État inconnu · ' + depuis;
  return court ? 'Périmé · il y a ' + duree : 'Périmé · ' + depuis;
}

const priorites = { perime: 1, inconnu: 2, echec: 3 };
const relevesWidgets = new WeakMap();
const widgetsAvecReleve = new Set();
let minuteurReleves;
let numeroDescription = 0;
const dateReleve = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'medium' });

function ajouterDescription(carte, releve, maintenant, date) {
  if (!carte.matches?.('#pages .carte')) return;
  let description = carte.querySelector(':scope > .description-releve-widget');
  if (releve.etat === 'frais') {
    if (!description) return;
    const autres = (carte.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== description.id);
    if (autres.length) carte.setAttribute('aria-describedby', autres.join(' '));
    else carte.removeAttribute('aria-describedby');
    description.remove();
    return;
  }
  if (!description) {
    description = el('span', { classe: 'description-releve-widget sr-only', id: 'description-releve-' + ++numeroDescription });
    carte.append(description);
    carte.setAttribute('aria-describedby', [carte.getAttribute('aria-describedby'), description.id].filter(Boolean).join(' '));
  }
  description.textContent = Number.isFinite(date?.getTime())
    ? `${texteReleve(releve, maintenant)} · dernier relevé le ${dateReleve.format(date)}`
    : texteReleve(releve, maintenant);
}

// Une date par widget : sur une carte alimentée par plusieurs sources, la mesure la plus ancienne l'emporte.
export function marquerReleve(noeud, info, maintenant = Date.now(), source) {
  if (!noeud?.querySelector || noeud === globalThis.document?.body || noeud === globalThis.document?.documentElement) return;
  // Les cartes de courbes montrent déjà la date du relevé dans leur contenu.
  if (noeud.matches?.('.prive-stats')) return;
  let releves = relevesWidgets.get(noeud);
  if (!releves) relevesWidgets.set(noeud, releves = new Map());
  const cle = source ?? noeud;
  if (Number.isFinite(info?.age) && Number.isFinite(info?.recu)) releves.set(cle, info);
  else if (info?.etat === 'echec' && releves.has(cle)) releves.set(cle, { ...releves.get(cle), etat: 'echec' });
  else if (info?.etat === 'echec') releves.set(cle, { etat: 'echec' });
  else releves.delete(cle);
  const releve = choisirReleve(releves, maintenant);
  let mention = noeud.querySelector(':scope > .widget-releve');
  if (!releve || !Number.isFinite(releve.age) && noeud.classList?.contains('sans-donnees')) {
    mention?.remove();
    const description = noeud.querySelector(':scope > .description-releve-widget');
    if (description) {
      const autres = (noeud.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== description.id);
      if (autres.length) noeud.setAttribute('aria-describedby', autres.join(' '));
      else noeud.removeAttribute('aria-describedby');
      description.remove();
    }
    delete noeud.dataset.releve;
    widgetsAvecReleve.delete(noeud);
    if (!widgetsAvecReleve.size && minuteurReleves) { clearInterval(minuteurReleves); minuteurReleves = undefined; }
    return;
  }
  if (releve.etat !== 'frais') noeud.dataset.releve = releve.etat;
  else delete noeud.dataset.releve;
  const dateConnue = Number.isFinite(releve.age) && Number.isFinite(releve.recu);
  const date = dateConnue ? new Date(releve.recu - releve.age) : null;
  const texte = texteReleve(releve, maintenant);
  const valeurVisible = dateConnue
    ? texteReleve(releve, maintenant, { court: releve.etat !== 'frais' }) || `Dernier relevé il y a ${dureeDepuis(releve.age + Math.max(0, maintenant - releve.recu))}`
    : texte || 'Collecte indisponible';
  const dateLisible = dateConnue ? dateReleve.format(date) : '';
  const balise = dateConnue ? 'time' : 'span';
  if (!mention || mention.localName !== balise) {
    const remplace = el(balise, { classe: 'widget-releve' });
    mention?.replaceWith(remplace);
    mention = remplace;
  }
  if (!mention.parentElement) {
    noeud.append(mention);
  }
  mention.dataset.releve = releve.etat;
  if (dateConnue) mention.setAttribute('datetime', date.toISOString());
  else mention.removeAttribute('datetime');
  mention.textContent = valeurVisible;
  mention.title = dateConnue ? `${texte || 'Dernier relevé'} · ${dateLisible}` : valeurVisible;
  mention.setAttribute('aria-label', dateConnue ? `${texte || `Dernier relevé il y a ${dureeDepuis(releve.age + Math.max(0, maintenant - releve.recu))}`} · ${dateLisible}` : valeurVisible);
  ajouterDescription(noeud, releve, maintenant, date);
  if (dateConnue) widgetsAvecReleve.add(noeud);
  else widgetsAvecReleve.delete(noeud);
  if (!widgetsAvecReleve.size && minuteurReleves) { clearInterval(minuteurReleves); minuteurReleves = undefined; }
  if (dateConnue && !minuteurReleves) {
    minuteurReleves = setInterval(() => {
      for (const carte of widgetsAvecReleve) {
        if (carte.isConnected === false) { widgetsAvecReleve.delete(carte); continue; }
        const dernier = choisirReleve(relevesWidgets.get(carte), Date.now());
        const temps = carte.querySelector(':scope > .widget-releve');
        if (!dernier || !temps) continue;
        const t = Date.now(), age = dernier.age + Math.max(0, t - dernier.recu);
        const texte = texteReleve(dernier, t);
        if (!Number.isFinite(dernier.age) || !Number.isFinite(dernier.recu)) continue;
        const date = new Date(dernier.recu - dernier.age);
        temps.textContent = texteReleve(dernier, t, { court: dernier.etat !== 'frais' }) || `Dernier relevé il y a ${dureeDepuis(age)}`;
        temps.title = `${texte || 'Dernier relevé'} · ${dateReleve.format(date)}`;
        temps.setAttribute('aria-label', `${texte || `Dernier relevé il y a ${dureeDepuis(age)}`} · ${dateReleve.format(date)}`);
        ajouterDescription(carte, dernier, t, date);
      }
      if (!widgetsAvecReleve.size && minuteurReleves) { clearInterval(minuteurReleves); minuteurReleves = undefined; }
    }, CADENCES.rapide);
    minuteurReleves?.unref?.();
  }
}

function choisirReleve(releves, maintenant) {
  return [...(releves?.values() ?? [])].reduce((pire, courant) => {
    if (!pire || (priorites[courant.etat] ?? 0) > (priorites[pire.etat] ?? 0)) return courant;
    if ((priorites[courant.etat] ?? 0) < (priorites[pire.etat] ?? 0)) return pire;
    return courant.age + Math.max(0, maintenant - courant.recu) > pire.age + Math.max(0, maintenant - pire.recu) ? courant : pire;
  }, null);
}
