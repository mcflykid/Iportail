// Santé SMART d’un disque (#753), montrée dans sa fiche. Rendu par nœuds texte uniquement.
import { el } from '/app/dom.js';
import { ligne, lignes } from '/app/vues-machine.js';
import { MOTIFS_SMART, RAISONS_SMART, TON_SMART, dureeFonctionnement, valeurRaison } from './smart-modele.js';

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const CAPACITE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const capacite = (o) => {
  if (o === null || o <= 0) return null;
  return o >= 1e12 ? CAPACITE.format(o / 1e12) + ' To' : CAPACITE.format(o / 1e9) + ' Go';
};
const degres = (v) => (v === null ? null : NOMBRE.format(v) + ' °C');
const nombre = (v) => (v === null ? '—' : NOMBRE.format(v));

function tableAttributs(d) {
  const id = 'srv-smart-attributs-' + d.nom;
  const enTete = ['ID', 'Attribut', 'Valeur', 'Pire', 'Seuil', 'Brut'].map((t) => el('th', { scope: 'col', texte: t }));
  return el('div', { classe: 'srv-smart-table', role: 'region', 'aria-labelledby': id, tabindex: '0', 'data-cle': 'smart-table-' + d.nom },
    el('table', {}, el('caption', { id, texte: 'Attributs SMART de ' + d.nom }),
      el('thead', {}, el('tr', {}, enTete)),
      el('tbody', {}, d.attributs.map((a) => el('tr', { 'data-ton': TON_SMART[a.niveau] },
        el('td', { texte: String(a.id) }), el('th', { scope: 'row', texte: a.nom }),
        el('td', { texte: nombre(a.valeur) }), el('td', { texte: nombre(a.pire) }), el('td', { texte: nombre(a.seuil) }),
        el('td', { texte: nombre(a.brut) }))))));
}

export function ficheSmart(d) {
  const infos = [
    ligne('Température', degres(d.temperature)),
    ligne('En fonctionnement', dureeFonctionnement(d.heures), d.heures === null ? null : NOMBRE.format(d.heures) + ' h au total'),
    ligne('Capacité', capacite(d.capacite)),
    d.autoTest ? ligne('Dernier auto-test', d.autoTest.reussi ? 'Réussi' : 'En échec', d.autoTest.libelle) : null,
    ...(d.nvme ? [
      ligne('Usure annoncée', d.nvme.usure === null ? null : NOMBRE.format(d.nvme.usure) + ' %'),
      ligne('Réserve de cellules', d.nvme.reserve === null ? null : NOMBRE.format(d.nvme.reserve) + ' %',
        d.nvme.seuilReserve === null ? null : 'Seuil : ' + NOMBRE.format(d.nvme.seuilReserve) + ' %'),
      ligne('Erreurs de support', d.nvme.erreursMedia === null ? null : NOMBRE.format(d.nvme.erreursMedia)),
      ligne('Arrêts brutaux', d.nvme.arretsBrutaux === null ? null : NOMBRE.format(d.nvme.arretsBrutaux)),
    ] : []),
  ].filter(Boolean);
  return [
    d.motif && d.motif !== 'veille' ? el('p', { classe: 'vm-note', texte: MOTIFS_SMART[d.motif] }) : null,
    d.veille ? el('p', { classe: 'vm-note', texte: MOTIFS_SMART.veille + ' Dernier relevé conservé.' }) : null,
    d.raisons.length ? el('ul', { classe: 'srv-smart-raisons', 'aria-label': 'Raisons' }, d.raisons.map((r) => el('li', { 'data-ton': TON_SMART[r.niveau] },
      el('span', { texte: RAISONS_SMART[r.code] + (r.id !== null ? ' (attribut ' + r.id + ')' : '') }),
      valeurRaison(r) ? el('strong', { texte: valeurRaison(r) }) : null))) : null,
    d.etat === 'inconnu' && !d.modele ? null : lignes(...infos),
    d.attributs.length ? tableAttributs(d) : null,
  ].filter(Boolean);
}
