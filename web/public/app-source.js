import { el, jsonGet } from './dom.js';
import { equiperFenetre, restaurerFenetre } from './fenetres.js';
import { actionBarre, equiperBarreApp } from './barre-app.js';

const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
function texte(valeur) {
  if (valeur === null || valeur === undefined) return '—';
  if (typeof valeur === 'number') return Number.isFinite(valeur) ? nombres.format(valeur) : '—';
  if (typeof valeur === 'boolean') return valeur ? 'Oui' : 'Non';
  return typeof valeur === 'string' ? valeur : '—';
}
function mesures(liste) {
  return (liste ?? []).map(m => {
    // Une date ISO complète évite de convertir un nom de fichier commençant par une date.
    const dateISO = typeof m.valeur === 'string'
      && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)$/.test(m.valeur);
    if (m.unite === 'date' || dateISO) {
      const date = m.valeur == null ? null : new Date(m.valeur);
      return [m.libelle, date && Number.isFinite(+date) ? dates.format(date) : '—'];
    }
    if (Number.isFinite(m.valeur) && m.valeur >= 0) {
      if (['o', 'o/s', 'kB/s'].includes(m.unite)) {
        let valeur = m.valeur * (m.unite === 'kB/s' ? 1000 : 1), rang = 0;
        const unites = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
        while (valeur >= 1000 && rang < unites.length - 1) { valeur /= 1000; rang++; }
        return [m.libelle, texte(valeur) + ' ' + unites[rang] + (m.unite === 'o' ? '' : '/s')];
      }
      if (m.unite === 's' && m.valeur >= 60) {
        const duree = [[Math.floor(m.valeur / 86400), 'j'], [Math.floor(m.valeur % 86400 / 3600), 'h'],
          [Math.floor(m.valeur % 3600 / 60), 'min'], [m.valeur % 60, 's']];
        return [m.libelle, duree.filter(([valeur]) => valeur > 0).map(([valeur, unite]) => texte(valeur) + ' ' + unite).join(' ')];
      }
    }
    return [m.libelle, texte(m.valeur) + (m.valeur != null && m.unite ? ' ' + m.unite : '')];
  });
}

const ligneAppareil = (a) => [a.nom || 'Appareil', [a.enLigne ? 'En ligne' : 'Hors ligne', a.adresse].filter(Boolean).join(' · ')];

function sectionsSource(d) {
  const sections = [];
  const principales = mesures(d.mesures ?? d.valeurs);
  if (principales.length) sections.push({ titre: 'Aperçu', lignes: principales });
  for (const s of d.sections ?? []) if (s.mesures?.length) sections.push({ titre: s.titre, lignes: mesures(s.mesures) });
  if (d.disques?.length) sections.push({ titre: 'Disques', lignes: d.disques.map(disque => [
    disque.modele || disque.nom || 'Disque',
    [disque.etat === 'ok' ? 'Bon état' : disque.etat || 'État inconnu', disque.temperature == null ? '—' : texte(disque.temperature) + ' °C'].join(' · '),
  ]) });
  for (const groupe of d.groupes ?? []) sections.push({ titre: groupe.titre, lignes: (groupe.appareils ?? []).map(ligneAppareil) });
  if (d.autres?.length) sections.push({ titre: 'Autres appareils', lignes: d.autres.map(ligneAppareil) });
  if (d.limites?.length) sections.push({ titre: 'Informations', lignes: d.limites.map(message => ['Information', texte(message)]) });
  return sections.length ? sections : [{ titre: 'Aperçu', lignes: [['État', texte(d.etat)]] }];
}

// Les modules donnent une route constante. Les valeurs reçues sont traitées comme du texte.
export async function ouvrirSource({ id, titre, route, autorise = () => document.body.classList.contains('session-ouverte'), source }) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre(id)) return document.querySelector('dialog[data-app-source="' + id + '"]');
  if (!document.querySelector('link[data-app-source-style]')) document.head.append(
    el('link', { rel: 'stylesheet', href: '/app/app-source.css', 'data-app-source-style': '' }));
  const statut = el('p', { classe: 'app-source-statut', role: 'status', texte: 'Chargement…' });
  const nav = el('nav', { classe: 'app-source-navigation', 'aria-label': 'Rubriques' });
  const zone = el('main', { classe: 'app-source-contenu', tabindex: '-1' });
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-source': id, 'aria-label': titre },
    equiperBarreApp(el('header', { classe: 'app-source-barre' }), { titre: el('h1', { texte: titre }),
      fin: [actionBarre('Actualiser ' + titre, 'actualiser', () => void actualiser())] }),
    el('div', { classe: 'app-source-corps' }, nav, zone), statut);
  let sections = [], selection = 0, page = 0, generation = 0;
  function afficher() {
    const rubrique = sections[selection];
    if (!rubrique) return;
    // Le rendu remplace les boutons : on mémorise la commande active pour le clavier.
    const actif = document.activeElement;
    const rubriqueActive = [...nav.children].indexOf(actif);
    const paginationActive = actif?.closest('.app-source-pagination') ? actif.getAttribute('aria-label') : null;
    const capacite = Math.max(1, Math.floor((zone.clientHeight - 115) / 64));
    const pages = Math.max(1, Math.ceil(rubrique.lignes.length / capacite));
    page = Math.min(page, pages - 1);
    const groupes = sections.map((s, i) => el('button', { type: 'button', texte: s.titre,
      'aria-current': i === selection ? 'page' : undefined,
      onclick: () => { selection = i; page = 0; afficher(); } }));
    nav.replaceChildren(...groupes);
    const lignes = rubrique.lignes.slice(page * capacite, (page + 1) * capacite);
    zone.replaceChildren(el('h2', { texte: rubrique.titre }), el('dl', { classe: 'app-source-lignes' },
      ...lignes.map(([cle, valeur]) => el('div', {}, el('dt', { texte: cle }), el('dd', { texte: valeur })))),
      el('div', { classe: 'app-source-pagination', hidden: pages === 1 },
        el('button', { type: 'button', disabled: page === 0, 'aria-label': 'Page précédente', texte: '‹',
          onclick: () => { page--; afficher(); } }),
        el('span', { texte: (page + 1) + ' / ' + pages }),
        el('button', { type: 'button', disabled: page === pages - 1, 'aria-label': 'Page suivante', texte: '›',
          onclick: () => { page++; afficher(); } })));
    if (rubriqueActive >= 0) nav.children[rubriqueActive]?.focus({ preventScroll: true });
    else if (paginationActive) {
      const boutons = [...zone.querySelectorAll('.app-source-pagination button')];
      const cible = boutons.find(b => b.getAttribute('aria-label') === paginationActive && !b.disabled)
        || boutons.find(b => !b.disabled);
      (cible || zone).focus({ preventScroll: true });
    }
  }
  async function actualiser() {
    const revision = ++generation;
    statut.textContent = 'Actualisation…';
    try {
      const d = await jsonGet(route);
      if (!dialogue.open || !autorise() || revision !== generation) return;
      sections = sectionsSource(d); selection = Math.min(selection, sections.length - 1);
      statut.textContent = d.demo ? 'Données de démonstration' : '';
      afficher();
    } catch { if (dialogue.open && revision === generation) statut.textContent = 'Lecture indisponible. Réessayez avec Actualiser.'; }
  }
  document.body.append(dialogue);
  equiperFenetre(dialogue, dialogue.querySelector('header'), { id, titre, systeme: id, privee: true, source, autorise });
  dialogue.showModal();
  const taille = new ResizeObserver(() => afficher()); taille.observe(zone);
  dialogue.addEventListener('close', () => { generation++; taille.disconnect(); dialogue.remove(); }, { once: true });
  void actualiser();
  return dialogue;
}
