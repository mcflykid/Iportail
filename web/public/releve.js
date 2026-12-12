import { CADENCES } from './cadences-sources.js';
import { el, RELEVE } from './dom.js';

// Fraîcheur des relevés affichés par les widgets (#493, suite de #496).
// Le serveur sert le dernier relevé pendant le renouvellement : il en donne l'âge, son cycle et l'échec éventuel
// de la dernière collecte (en-têtes X-Releve-*). Le cycle retenu est le plus long entre celui de la source et le
// rythme d'actualisation du navigateur : un widget lu toutes les 60 s ne paraît pas périmé à 45 s.
// - jusqu'à 2 cycles : relevé frais, la donnée passe telle quelle ;
// - au-delà de 2 cycles : état « périmé », durée visible seule et état accessible explicite ;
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

// Certaines routes n'ont pas d'en-tête de cache : leur JSON fournit la date réelle du dernier relevé.
export function infoReleveDepuisDate(date, cycle, maintenant = Date.now(), source) {
  const mesure = typeof date === 'number' ? date : typeof date === 'string' ? Date.parse(date) : NaN;
  if (!Number.isFinite(mesure) || !Number.isFinite(cycle) || cycle <= 0) return source ?? { etat: 'inconnu' };
  const age = Math.max(0, maintenant - mesure);
  const info = { age, recu: maintenant, cycle, etat: etatReleve({ age, cycle }) };
  const etatSource = source?.etat ?? (source ? etatReleve(source) : null);
  if ((priorites[etatSource] ?? 0) > (priorites[info.etat] ?? 0)) info.etat = etatSource;
  if (source?.actualisation) info.actualisation = true;
  return info;
}

// Nom accessible du relevé, avec son état et son âge relatifs.
export function texteReleve(info, maintenant = Date.now()) {
  if (!info || !info.etat) return '';
  if (!Number.isFinite(info.age)) return 'Indisponible';
  const duree = dureeDepuis(info.age + Math.max(0, maintenant - (info.recu ?? maintenant)));
  const age = 'Dernier relevé il y a ' + duree;
  if (info.etat === 'frais') return age;
  if (info.etat === 'echec') return 'Échec de collecte · ' + age;
  if (info.etat === 'inconnu') return 'État inconnu · ' + age;
  return 'Relevé périmé · ' + age;
}

const priorites = { perime: 1, inconnu: 2, echec: 3 };
const relevesWidgets = new WeakMap();
const widgetsAvecReleve = new Set();
let minuteurReleves;
let numeroDescription = 0;
function ajusterMargesReleves(entrees) {
  for (const { target } of entrees) {
    if (!target.isConnected) { observerMargeReleve?.unobserve(target); continue; }
    const pied = target.querySelector(':scope > .widget-releve');
    if (!pied) continue;
    const bas = parseFloat(getComputedStyle(target).paddingBlockEnd) || 0;
    // La durée seule tient sur une ligne ; la marge récupérée reste bornée et garde deux pixels de retrait.
    const reprise = Math.min(6, Math.max(0, bas - 2));
    pied.style.setProperty('--reprise-pied-widget', reprise + 'px');
  }
}
// Le pied reprend une partie de la marge de la carte, ce qui redimensionne aussi les listes qu’elle contient.
const observerMargeReleve = typeof ResizeObserver === 'function'
  ? new ResizeObserver(entrees => requestAnimationFrame(() => ajusterMargesReleves(entrees))) : null;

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
  description.textContent = Number.isFinite(date?.getTime()) ? texteReleve(releve, maintenant) : 'Indisponible';
}

function afficherMention(mention, texte, texteAccessible, date) {
  mention.setAttribute('aria-label', texteAccessible);
  mention.textContent = texte;
  if (date) mention.setAttribute('datetime', date.toISOString());
  else mention.removeAttribute('datetime');
}

// Une date par widget : sur une carte alimentée par plusieurs sources, la mesure la plus ancienne l'emporte.
function afficherAgeCollecte(carte, info, maintenant) {
  const date = new Date(info?.recu - info?.age);
  const dateConnue = info?.age >= 0 && Number.isFinite(date.getTime());
  const balise = dateConnue ? 'time' : 'span';
  let pied = carte.querySelector(':scope > .widget-releve');
  if (pied?.localName !== balise) {
    const suivant = el(balise, { classe: 'widget-releve' });
    if (pied) pied.replaceWith(suivant);
    else carte.append(suivant);
    pied = suivant;
  }
  if (dateConnue) {
    pied.dataset.releve = info.etat || etatReleve(info);
    const age = dureeDepuis(info.age + Math.max(0, maintenant - info.recu));
    pied.textContent = age;
    pied.setAttribute('datetime', date.toISOString());
    pied.setAttribute('aria-label', 'Collecte il y a ' + age);
  } else {
    pied.textContent = 'Indisponible';
  }
}


export function marquerReleve(noeud, info, maintenant = Date.now(), source) {
  if (!noeud?.querySelector || noeud === globalThis.document?.body || noeud === globalThis.document?.documentElement) return;
  if (noeud.matches?.('.avec-age-collecte')) return afficherAgeCollecte(noeud, info, maintenant);
  // Les cartes de courbes gardent leurs dates de points dans leurs détails; le pied commun porte l'âge de collecte.
  let releves = relevesWidgets.get(noeud);
  if (!releves) relevesWidgets.set(noeud, releves = new Map());
  const cle = source ?? noeud;
  if (Number.isFinite(info?.age) && Number.isFinite(info?.recu)) releves.set(cle, info);
  else if (info?.etat === 'echec' && releves.has(cle)) releves.set(cle, { ...releves.get(cle), etat: 'echec' });
  else if (info?.etat) releves.set(cle, { etat: info.etat });
  else releves.delete(cle);
  const releve = choisirReleve(releves, maintenant);
  let mention = noeud.querySelector(':scope > .widget-releve');
  if (!releve || !Number.isFinite(releve.age) && noeud.classList?.contains('sans-donnees')) {
    mention?.remove();
    observerMargeReleve?.unobserve(noeud);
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
  const texteAccessible = texteReleve(releve, maintenant);
  const valeurVisible = dateConnue ? dureeDepuis(releve.age + Math.max(0, maintenant - releve.recu)) : 'Indisponible';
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
  afficherMention(mention, valeurVisible, dateConnue ? texteAccessible : 'Indisponible', dateConnue ? date : null);
  ajouterDescription(noeud, releve, maintenant, date);
  observerMargeReleve?.observe(noeud);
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
        if (!Number.isFinite(dernier.age) || !Number.isFinite(dernier.recu)) continue;
        const date = new Date(dernier.recu - dernier.age);
        const valeurVisible = dureeDepuis(age);
        afficherMention(temps, valeurVisible, texteReleve(dernier, t), date);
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
