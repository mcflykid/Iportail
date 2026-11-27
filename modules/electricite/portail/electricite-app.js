import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, svg, jsonGet } from '/app/dom.js';
import { anneeTempo, courbesTempo, moisElectricite } from '/app/electricite-modele.js';

const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const kwh = (wh) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format((wh ?? 0) / 1000) + ' kWh';
const nomMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const css = () => {
  if (!document.querySelector('link[href="/app/modules/electricite/electricite.css"]')) document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/electricite/electricite.css' }));
};
const ligneSvg = (points, cle, couleur, maxCommun) => {
  const max = maxCommun ?? Math.max(1, ...points.map((p) => p[cle]));
  return svg('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, points.length - 1) * 100).toFixed(2)} ${(38 - p[cle] / max * 36).toFixed(2)}`).join(' '), stroke: couleur, fill: 'none' });
};

export function vueElectricite(d, periode = 'mois') {
  const mois = moisElectricite(d), annees = courbesTempo(d?.jours);
  const titre = el('h2', { texte: 'Consommation par ' + (periode === 'jour' ? 'jour' : periode === 'annee' ? 'année Tempo' : 'mois') });
  const options = el('div', { classe: 'electricite-periodes', role: 'group', 'aria-label': 'Période' },
    ...[['jour','Jour'], ['mois','Mois'], ['annee','Année Tempo']].map(([id, nom]) => el('button', { type: 'button', 'aria-pressed': String(periode === id), texte: nom, onclick: () => { const p = vueElectricite(d, id); document.querySelector('.electricite-contenu')?.replaceChildren(p); } })));
  const serie = periode === 'jour' ? (d?.jours ?? []).slice(-30).map((j) => ({ nom: j.date, wh: j.wh }))
    : periode === 'annee' ? annees.map((a) => ({ nom: a.annee, wh: a.points.reduce((s,p) => s+p.wh, 0) }))
      : mois.map((m) => ({ nom: m.mois, wh: m.wh }));
  const max = Math.max(1, ...serie.map((x) => x.wh));
  const graphe = el('div', { classe: 'electricite-graphique' }, svg('svg', { viewBox: '0 0 100 44', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Consommation, ' + serie.map((x) => `${x.nom} ${kwh(x.wh)}`).join(', ') },
    ...serie.map((x, i) => svg('rect', { x: i * 100 / Math.max(1,serie.length) + 1, y: 40 - x.wh / max * 38, width: Math.max(1, 90 / Math.max(1,serie.length)), height: Math.max(0.5,x.wh / max * 38), rx: .6 }, svg('title', { texte: x.nom + ' · ' + kwh(x.wh) })) )));
  const demiHeure = d?.courbe?.points ?? [];
  const maxDemiHeure = Math.max(1, ...demiHeure.map((p) => p.w));
  const traceDemiHeure = demiHeure.map((p, i) => `${i ? 'L' : 'M'}${(i / Math.max(1,demiHeure.length - 1) * 100).toFixed(2)} ${(38 - p.w / maxDemiHeure * 36).toFixed(2)}`).join(' ');
  const repartitionJour = Object.entries(d?.repartition ?? {}).sort(([a], [b]) => a.localeCompare(b)).at(-1)?.[1];
  const lignes = mois.slice(-36).map((m) => el('tr', {}, el('th', { scope: 'row', texte: nomMois.format(new Date(m.mois + '-15T12:00:00Z')) }), el('td', { texte: kwh(m.wh) }), el('td', { texte: m.hcWh === null ? '—' : kwh(m.hcWh) }), el('td', { texte: m.hpWh === null ? '—' : kwh(m.hpWh) }), el('td', { texte: m.energieTtc == null ? '—' : eur.format(m.energieTtc) }), el('td', { texte: m.abonnementTtc == null ? '—' : eur.format(m.abonnementTtc) }), el('td', { texte: m.totalTtc == null ? '—' : eur.format(m.totalTtc) })));
  const table = el('div', { classe: 'electricite-table-defilement', tabindex: '0' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Mois','Total','Creuses','Pleines','Énergie','Abonnement','Total TTC'].map((x) => el('th', { scope: 'col', texte: x })))), el('tbody', {}, ...lignes)));
  const details = el('section', { classe: 'electricite-contrat' }, el('h2', { texte: 'Contrat et compteur' }),
    el('p', { texte: `Puissance apparente maximale · ${Number.isFinite(d?.puissanceMax?.va) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(d.puissanceMax.va / 1000) + ' kVA' : Number.isFinite(d?.puissanceMax?.w) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(d.puissanceMax.w) + ' W' : '—'}` }),
    el('p', { texte: `Offre · ${d?.contrat?.offre ?? d?.contrat?.nom ?? 'Non renseignée'}` }),
    el('p', { texte: `Heures creuses · ${d?.contrat?.creuses ?? 'Non renseignées'}` }));
  const maxTempo = Math.max(1, ...annees.flatMap((a) => a.points.map((p) => p.wh)));
  const courbesSuperposees = el('section', { classe: 'electricite-contrat' }, el('h2', { texte: 'Années Tempo superposées' }),
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Courbes journalières par année Tempo : ' + annees.map((a) => a.annee).join(', ') },
      ...annees.map((a, i) => ligneSvg(a.points, 'wh', `hsl(${220 + i * 25} 65% 52%)`, maxTempo))),
    el('div', { classe: 'electricite-legende' }, ...annees.map((a, i) => el('span', { texte: a.annee, style: `--courbe:hsl(${220 + i * 25} 65% 52%)` }))));
  const cadence = d?.courbe?.intervalleMinutes === 30 ? 'demi-heure' : Number.isFinite(d?.courbe?.intervalleMinutes) ? `${d.courbe.intervalleMinutes} minutes` : 'pas non documenté';
  return el('div', { classe: 'electricite-app-vue' }, options, titre, graphe,
    el('section', { classe: 'electricite-contrat' }, el('h2', { texte: `Courbe de charge, pas de ${cadence} · ${d?.courbe?.date ?? 'indisponible'}` }), demiHeure.length
      ? svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': `Puissance, pas de ${cadence}, ` + demiHeure.map((p) => `${p.heure} ${p.w} W`).join(', ') }, svg('path', { d: traceDemiHeure, fill: 'none', stroke: '#4388dc', 'stroke-width': 1.5 }))
      : el('p', { texte: 'La courbe n’est pas disponible.' }),
      el('p', { texte: `Répartition du dernier jour · creuses ${repartitionJour ? kwh(repartitionJour.hcWh) : '—'} · pleines ${repartitionJour ? kwh(repartitionJour.hpWh) : '—'}` })),
    courbesSuperposees,
    el('section', {}, el('h2', { texte: 'Historique mensuel' }), table), details);
}

export async function ouvrirElectricite({ autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('electricite')) return document.querySelector('.electricite-fenetre[open]');
  css();
  const dialogue = el('dialog', { classe: 'electricite-fenetre', 'aria-label': 'Électricité', closedby: 'any' });
  const titre = el('h1', { texte: 'Électricité', autofocus: true, tabindex: -1 });
  const entete = el('header', { classe: 'electricite-entete' }, el('button', { type: 'button', 'aria-label': 'Fermer Électricité', onclick: () => dialogue.close() }, '✕'), titre);
  const contenu = el('main', { classe: 'electricite-contenu', role: 'status', texte: 'Chargement des données Linky…' });
  dialogue.append(entete, contenu); document.body.append(dialogue);
  equiperFenetre(dialogue, entete, { id: 'electricite', titre: 'Électricité', systeme: 'electricite', privee: true, autorise });
  try { contenu.replaceChildren(vueElectricite(await jsonGet('/admin/api/prive/enedis'))); }
  catch { contenu.textContent = 'Données électriques indisponibles.'; }
  return dialogue;
}
