// Rubrique « Santé des disques » de l'app Serveur (#753) : un disque par élément <details>, ouvert d'office s'il est à
// surveiller. Rendu par nœuds texte uniquement. L'état ouvert ou fermé est conservé d'une actualisation à l'autre.
import { el } from '/app/dom.js';
import { ETAT_SMART, MOTIFS_SMART, RAISONS_SMART, TON_SMART, dureeFonctionnement, phraseSmart, resume, valeurRaison } from './smart-modele.js';

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const CAPACITE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const capacite = (o) => {
  if (o === null || o <= 0) return null;
  return o >= 1e12 ? CAPACITE.format(o / 1e12) + ' To' : CAPACITE.format(o / 1e9) + ' Go';
};
const degres = (v) => (v === null ? null : NOMBRE.format(v) + ' °C');
const nombre = (v) => (v === null ? '—' : NOMBRE.format(v));

export function age(releve, maintenant = Date.now()) {
  if (releve === null || releve > maintenant) return null;
  const minutes = Math.floor((maintenant - releve) / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return 'il y a ' + minutes + ' min';
  return 'il y a ' + Math.floor(minutes / 60) + ' h';
}

// outils : fonctions de présentation de l'app (groupe, pastille, ligneInfo, indisponible, icone).
export function creerPageSante({ groupe, pastille, ligneInfo, indisponible, icone }) {
  const ouverts = new Map();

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

  function fiche(d) {
    const infos = [
      ligneInfo('Température', degres(d.temperature)),
      ligneInfo('En fonctionnement', dureeFonctionnement(d.heures), d.heures === null ? null : NOMBRE.format(d.heures) + ' h au total'),
      ligneInfo('Capacité', capacite(d.capacite)),
      d.autoTest ? ligneInfo('Dernier auto-test', d.autoTest.reussi ? 'Réussi' : 'En échec', d.autoTest.libelle) : null,
      ...(d.nvme ? [
        ligneInfo('Usure annoncée', d.nvme.usure === null ? null : NOMBRE.format(d.nvme.usure) + ' %'),
        ligneInfo('Réserve de cellules', d.nvme.reserve === null ? null : NOMBRE.format(d.nvme.reserve) + ' %',
          d.nvme.seuilReserve === null ? null : 'Seuil : ' + NOMBRE.format(d.nvme.seuilReserve) + ' %'),
        ligneInfo('Erreurs de support', d.nvme.erreursMedia === null ? null : NOMBRE.format(d.nvme.erreursMedia)),
        ligneInfo('Arrêts brutaux', d.nvme.arretsBrutaux === null ? null : NOMBRE.format(d.nvme.arretsBrutaux)),
      ] : []),
    ].filter(Boolean);
    return [
      d.motif && d.motif !== 'veille' ? el('p', { classe: 'srv-aide', texte: MOTIFS_SMART[d.motif] }) : null,
      d.veille ? el('p', { classe: 'srv-aide', texte: MOTIFS_SMART.veille + ' Dernier relevé conservé.' }) : null,
      d.raisons.length ? el('ul', { classe: 'srv-smart-raisons', 'aria-label': 'Raisons' }, d.raisons.map((r) => el('li', { 'data-ton': TON_SMART[r.niveau] },
        el('span', { texte: RAISONS_SMART[r.code] + (r.id !== null ? ' (attribut ' + r.id + ')' : '') }),
        valeurRaison(r) ? el('strong', { texte: valeurRaison(r) }) : null))) : null,
      d.etat === 'inconnu' && !d.modele ? null : el('dl', { classe: 'srv-infos' }, infos),
      d.attributs.length ? tableAttributs(d) : null,
    ];
  }

  function element(d) {
    const ouvert = ouverts.get(d.nom) ?? ['attention', 'critique'].includes(d.etat);
    const precision = [d.modele, capacite(d.capacite)].filter(Boolean).join(' · ') || MOTIFS_SMART[d.motif] || 'Modèle non remonté';
    const details = el('details', { classe: 'srv-smart-disque', 'data-ton': TON_SMART[d.etat], ...(ouvert ? { open: '' } : {}) },
      el('summary', { 'data-cle': 'smart-' + d.nom },
        icone('stockage'),
        el('span', { classe: 'srv-smart-nom' }, el('strong', { texte: d.nom }), el('small', { texte: precision })),
        el('span', { classe: 'srv-disque-temp', texte: degres(d.temperature) ?? '' }),
        pastille(TON_SMART[d.etat], ETAT_SMART[d.etat] + (d.veille ? ' · en veille' : ''))),
      el('div', { classe: 'srv-smart-fiche' }, fiche(d).filter(Boolean)));
    details.addEventListener('toggle', () => ouverts.set(d.nom, details.open));
    return details;
  }

  return function pageSante(smart, maintenant = Date.now()) {
    const n = resume(smart);
    const quand = age(smart.releve, maintenant);
    const synthese = el('p', { classe: 'srv-smart-synthese', 'data-ton': TON_SMART[n.pire] }, el('strong', { texte: phraseSmart(smart) }),
      el('small', { texte: (quand ? 'Relevé ' + quand + ' · ' : '') + 'nouvelle lecture toutes les 30 min, sans réveiller un disque en veille.' }));
    const liste = smart.disques.length
      ? el('div', { classe: 'srv-smart-liste' }, smart.disques.map(element))
      : indisponible(smart.releve === null ? 'Premier relevé en cours : revenez dans une minute.' : 'Aucun disque partagé avec le conteneur.');
    return [
      groupe('Santé des disques', 'smart', el('div', { classe: 'srv-smart' }, synthese, liste),
        'Lecture seule par smartctl. Seuils inspirés de Scrutiny et des statistiques de pannes de Backblaze.'),
    ];
  };
}
