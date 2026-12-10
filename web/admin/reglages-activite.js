import { api } from '/app/connexion.js';
import { groupe, segmente } from './composants-ios.js';
import { el, svg } from '/app/dom.js';

const dureeActivite = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return '0 min';
  const minutes = Math.floor(ms / 60000), h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
};
const dateActivite = (ms, format = 'short') => Number.isFinite(ms)
  ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...(format === 'long' ? { dateStyle: 'full', timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' }) }).format(new Date(ms))
  : 'Aucun changement connu';
const couleurActivite = { lumieres: '#ff9f0a', appareils: '#0a84ff', atelier: '#30b0c7' };

function graphiqueActivite(tranches, series, legende, intitulé) {
  const max = Math.max(1, ...tranches.map((t, i) => series.reduce((n, s) => n + (t[s.id] ?? s.valeurs?.[i] ?? 0), 0)));
  const largeur = 720, haut = 150, plafond = 112, pas = largeur / Math.max(tranches.length, 1), marge = Math.max(3, Math.min(12, pas * .25));
  const svgGraph = svg('svg', { viewBox: `0 0 ${largeur} ${haut}`, role: 'img', 'aria-label': intitulé, classe: 'activite-graphique' });
  const lignes = [0, .5, 1].map((v) => svg('line', { x1: 0, x2: largeur, y1: 12 + plafond * v, y2: 12 + plafond * v, stroke: 'currentColor', opacity: '.1' }));
  svgGraph.append(...lignes);
  const bulle = el('div', { classe: 'stats-bulle activite-bulle', role: 'tooltip', hidden: true });
  const afficherBulle = (barre, t, i) => {
    bulle.replaceChildren(el('b', { texte: t.libelle || t.date || `Point ${i + 1}` }));
    for (const s of series) {
      const valeur = t[s.id] ?? s.valeurs?.[i] ?? 0;
      bulle.append(el('div', { classe: 'activite-ligne-bulle' }, el('i', { 'data-cat': s.id }), el('span', { texte: `${s.nom} · ${dureeActivite(valeur)}` })));
    }
    bulle.hidden = false;
    const r = barre.getBoundingClientRect(), x = Math.max(8, Math.min(innerWidth - 250, r.left + r.width / 2 - 120));
    const y = r.top > 140 ? r.top - 12 : r.bottom + 12;
    bulle.style.setProperty('--stats-x', `${x}px`); bulle.style.setProperty('--stats-y', `${y}px`);
    bulle.classList.toggle('dessous', r.top <= 140);
  };
  tranches.forEach((t, i) => {
    const x = i * pas + marge / 2, w = Math.max(2, pas - marge);
    const total = series.reduce((n, s) => n + (t[s.id] ?? s.valeurs?.[i] ?? 0), 0);
    let y = 12 + plafond;
    const rectangles = [];
    for (const s of series) {
      const valeur = t[s.id] ?? s.valeurs?.[i] ?? 0;
      if (!valeur) continue;
      const h = valeur / max * plafond; y -= h;
      rectangles.push(svg('rect', { x, y, width: w, height: Math.max(1, h), rx: Math.min(4, w / 2), fill: couleurActivite[s.id] || s.couleur || '#8e8e93' }));
    }
    if (!total) rectangles.push(svg('rect', { x, y: 12 + plafond - 2, width: w, height: 2, rx: 1, fill: '#8e8e93', opacity: '.4' }));
    const barre = svg('g', { tabindex: '0', role: 'img', 'aria-label': `${t.libelle || t.date}: ${series.map((s) => `${s.nom}, ${dureeActivite(t[s.id] ?? s.valeurs?.[i] ?? 0)}`).join(', ')}` }, rectangles);
    barre.addEventListener('pointerenter', () => afficherBulle(barre, t, i));
    barre.addEventListener('focus', () => afficherBulle(barre, t, i));
    barre.addEventListener('pointerleave', () => { bulle.hidden = true; });
    barre.addEventListener('blur', () => { bulle.hidden = true; });
    svgGraph.append(barre);
    if (tranches.length <= 14 || i % Math.ceil(tranches.length / 12) === 0) svgGraph.append(svg('text', { x: x + w / 2, y: haut - 4, 'text-anchor': 'middle', fill: 'currentColor', opacity: '.65', texte: (t.libelle || t.date || '').replace(' h', '') }));
  });
  const cle = el('div', { classe: 'activite-legende' }, ...legende.map((s) => el('span', { classe: 'activite-legende-item' }, el('i', { 'data-cat': s.id }), el('span', { texte: s.nom }))));
  return el('div', { classe: 'activite-graphique-zone' }, svgGraph, cle, bulle);
}

export function creerActivite({ ligne, afficher, majListe, afficherDetail, estVisible }) {
  let donneesActivite = null, chargementActivite = null, numeroActivite = 0, periodeActivite = 'jour', appareilActivite = null, erreurActivite = false;
  const detailActivite = new Map();

  function chargerActivite() {
    const numero = ++numeroActivite, periode = periodeActivite;
    const requete = api('prive/activite?periode=' + encodeURIComponent(periode));
    chargementActivite = requete;
    erreurActivite = false;
    requete.then((rep) => {
      if (numero !== numeroActivite) return;
      donneesActivite = rep.ok ? rep.donnees : null;
      erreurActivite = !rep.ok;
    }).catch(() => { if (numero === numeroActivite) { donneesActivite = null; erreurActivite = true; } })
      .finally(() => {
        if (numero !== numeroActivite) return;
        chargementActivite = null;
        if (estVisible()) afficherDetail();
        majListe();
      });
    return requete;
  }

  function contenu() {
    const attendre = () => [groupe(null, [el('p', { classe: 'ios-pied activite-message', role: erreurActivite ? 'alert' : 'status', texte: erreurActivite ? 'Activité indisponible pour le moment.' : 'Chargement de l’activité…' }),
      erreurActivite ? ligne({ titre: 'Réessayer', pict: 'activite', couleur: 'violet', onclick: () => { erreurActivite = false; chargerActivite(); afficher(); } }) : null].filter(Boolean))];
    if (appareilActivite) {
      let etatDetail = detailActivite.get(appareilActivite + ':' + periodeActivite);
      if (!etatDetail) {
        etatDetail = { chargement: true };
        detailActivite.set(appareilActivite + ':' + periodeActivite, etatDetail);
        const id = appareilActivite, periode = periodeActivite;
        api(`prive/activite/${encodeURIComponent(id)}?periode=${encodeURIComponent(periode)}`).then((rep) => {
          if (appareilActivite !== id || periodeActivite !== periode) return;
          detailActivite.set(id + ':' + periode, rep.ok ? { donnees: rep.donnees } : { erreur: true }); afficher();
        }).catch(() => { if (appareilActivite === id && periodeActivite === periode) { detailActivite.set(id + ':' + periode, { erreur: true }); afficher(); } });
      }
      if (etatDetail.chargement || etatDetail.erreur) return [
        groupe(null, [el('p', { classe: 'ios-pied activite-message', role: etatDetail.erreur ? 'alert' : 'status', texte: etatDetail.erreur ? 'Historique de cet appareil indisponible.' : 'Chargement de l’historique…' }),
          etatDetail.erreur ? ligne({ titre: 'Réessayer', pict: 'activite', couleur: 'violet', onclick: () => { detailActivite.delete(appareilActivite + ':' + periodeActivite); afficher(); } }) : null].filter(Boolean)),
      ];
      const a = etatDetail.donnees;
      const legende = [{ id: 'actif', nom: 'Actif', couleur: couleurActivite[a.categorie] }, { id: 'inconnu', nom: 'Inconnu', couleur: '#8e8e93' }];
      const serie = [{ ...legende[0], valeurs: a.tranches.map((t) => t.active) }, { ...legende[1], valeurs: a.tranches.map((t) => t.inconnu) }];
      const courbe = graphiqueActivite(a.tranches, serie, legende, `Activité de ${a.nom} sur ${periodeActivite === 'jour' ? '24 heures' : '7 jours'}`);
      const changements = a.changements.length ? a.changements.map((c) => ligne({ titre: c.etat, sousTitre: dateActivite(c.date, 'long') }))
        : [ligne({ titre: 'Aucun changement connu', sousTitre: 'sur cette période' })];
      return [
        groupe('État actuel', [ligne({ titre: a.etat, sousTitre: a.actif ? 'Actif' : 'Dernier état connu', avant: el('span', { classe: 'activite-pastille ' + (a.actif ? 'actif' : 'inactif'), 'aria-hidden': 'true' }) }),
          ligne({ titre: 'Durée active', valeur: dureeActivite(a.total) }), ligne({ titre: 'Dernier changement', sousTitre: dateActivite(a.dernierChangement, 'long') })]),
        groupe(periodeActivite === 'jour' ? 'Aujourd’hui' : '7 derniers jours', [courbe]),
        groupe('Changements d’état', changements, 'Les 50 changements les plus récents de la période.'),
      ];
    }
    if (!donneesActivite && !chargementActivite && !erreurActivite) chargerActivite();
    if (!donneesActivite) return attendre();
    // Les lumières n'apparaissent pas ici (elles sont dans l'app Maison) : comme sur iOS, Réglages ne montre pas ce qui s'allume chez soi.
    const d = { ...donneesActivite, categories: donneesActivite.categories.filter((c) => c.id !== 'lumieres'),
      appareils: donneesActivite.appareils.filter((a) => a.categorie !== 'lumieres') };
    d.total = d.appareils.reduce((somme, a) => somme + (a.duree || 0), 0);
    const segment = segmente('Période', [['jour', 'Aujourd’hui'], ['semaine', '7 derniers jours']], periodeActivite, (p) => {
      periodeActivite = p; donneesActivite = null; chargementActivite = null; erreurActivite = false; detailActivite.clear(); chargerActivite();
      afficherDetail();
    }, { classe: 'ios-segments', classeBouton: 'ios-segment' });
    const comparaison = d.comparaison.difference === 0 ? 'Comme la période précédente'
      : `${d.comparaison.difference > 0 ? '+' : '−'}${dureeActivite(Math.abs(d.comparaison.difference))} par rapport à la période précédente`;
    const resumer = el('div', { classe: 'activite-resume' }, el('span', { classe: 'activite-surtitre', texte: 'Temps actif cumulé' }),
      el('strong', { texte: `${dureeActivite(d.total)} d’activité` }), el('span', { classe: 'activite-comparaison', texte: comparaison }));
    const legende = d.categories.map((c) => ({ ...c, nom: c.nom }));
    const courbe = graphiqueActivite(d.tranches, legende, legende, periodeActivite === 'jour' ? 'Temps actif par heure aujourd’hui' : 'Temps actif par jour sur les sept derniers jours');
    const maximum = Math.max(1, ...d.appareils.map((a) => a.duree));
    const lignes = [];
    for (const cat of d.categories) {
      const appareils = d.appareils.filter((a) => a.categorie === cat.id);
      if (!appareils.length) continue;
      lignes.push(groupe(cat.nom, appareils.map((a) => el('button', { type: 'button', classe: 'ios-ligne activite-appareil', 'data-appareil': a.id,
        onclick: () => { appareilActivite = a.id; afficher(); } },
        el('i', { classe: 'activite-icone', 'data-cat': a.categorie, 'aria-hidden': 'true' }, a.categorie === 'lumieres' ? '●' : a.categorie === 'atelier' ? '⌁' : '◉'),
        el('span', { classe: 'activite-appareil-texte' }, el('span', { classe: 'ios-titre', texte: a.nom }),
          el('span', { classe: 'activite-etat' }, el('i', { classe: 'activite-pastille ' + (a.actif ? 'actif' : 'inactif'), 'aria-hidden': 'true' }), el('span', { texte: a.etat })),
          el('progress', { classe: 'activite-progression', max: maximum, value: a.duree, 'aria-label': `${a.nom}, ${dureeActivite(a.duree)}` })),
        el('span', { classe: 'activite-duree', texte: dureeActivite(a.duree) }), el('span', { classe: 'ios-chevron', 'aria-hidden': 'true' }))),
        appareils.length ? null : 'Aucun appareil configuré dans cette catégorie.'));
    }
    return [
      groupe(null, [resumer, segment]),
      groupe(periodeActivite === 'jour' ? 'Par heure' : 'Par jour', [courbe]),
      ...lignes,
      d.appareils.length ? null : groupe('Appareils', [el('p', { classe: 'ios-pied activite-message', texte: 'Aucun appareil n’est configuré pour le suivi.' })]),
    ].filter(Boolean);
  }
  return {
    contenu,
    get appareil() { return appareilActivite; },
    titreAppareil: () => detailActivite.get(appareilActivite + ':' + periodeActivite)?.donnees?.nom || 'Appareil',
    fermerAppareil() { appareilActivite = null; },
  };
}
