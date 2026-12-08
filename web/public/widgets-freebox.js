import { surveillerSource } from './rafraichissement.js';
import { el, svg, iconeMono } from './dom.js';

const NOMS_DEBITS = ['Descendant', 'Montant'];
const SERIES = NOMS_DEBITS.map((nom) => ({ nom, unite: 'o/s' }));
const ETATS = { 'En ligne': 'actif', 'Hors ligne': 'coupe', Connexion: 'transition', Déconnexion: 'transition' };

function duree(secondes) {
  const minutes = Math.floor(secondes / 60);
  if (minutes < 1) return 'Moins d’une min';
  if (minutes < 60) return minutes + ' min';
  const heures = Math.floor(minutes / 60);
  if (heures < 24) return heures + ' h ' + String(minutes % 60).padStart(2, '0');
  return Math.floor(heures / 24) + ' j ' + (heures % 24) + ' h';
}

function exempleGalerie() {
  const fin = Date.now();
  return {
    demo: true,
    valeurs: [
      { libelle: 'État', valeur: 'En ligne' },
      { libelle: 'Débit ↓', valeur: 3_700_000, unite: 'o/s' },
      { libelle: 'Débit ↑', valeur: 420_000, unite: 'o/s' },
      { libelle: 'Appareils', valeur: 3 },
      { libelle: 'Wi-Fi', valeur: 'Allumé' },
      { libelle: 'Depuis', valeur: 282_600, unite: 's' },
      { libelle: 'Processeur', valeur: 64, unite: '°C' },
      { libelle: 'Manqués', valeur: 1 },
      { libelle: 'Appareils actifs', valeur: [{ nom: 'Tablette', descendant: 900_000 }, { nom: 'Téléviseur' }, { nom: 'Portable' }] },
    ],
    historique: { series: SERIES, points: Array.from({ length: 61 }, (_, i) => ({
      date: fin - (60 - i) * 60_000,
      valeurs: [2_800_000 + 1_100_000 * Math.sin(i * .8), 450_000 + 180_000 * Math.cos(i * .7)],
    })) },
  };
}

function courbe(historique, grand, formater) {
  const fin = Date.now(), dureeMs = grand ? 3_600_000 : 300_000;
  const points = historique?.points?.filter((p) => p.date >= fin - dureeMs && p.date <= fin) ?? [];
  const series = historique?.series ?? [];
  const max = Math.max(1, ...points.flatMap(({ valeurs }) => valeurs.filter(Number.isFinite)));
  const traces = series.flatMap((s, i) => {
    let ouvert = false;
    const morceaux = [], pointsIsoles = [];
    const marque = s.nom === 'Montant' ? { class: 'freebox-montant' } : { class: 'freebox-descendant' };
    for (const [j, p] of points.entries()) {
      const v = p.valeurs[i];
      if (!Number.isFinite(v)) { ouvert = false; continue; }
      const x = 2 + 236 * (p.date - fin + dureeMs) / dureeMs;
      const y = 47 - 42 * v / max;
      morceaux.push((ouvert ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1));
      if (!ouvert && !Number.isFinite(points[j + 1]?.valeurs[i])) pointsIsoles.push(svg('circle', { cx: x, cy: y, r: 2, ...marque }));
      ouvert = true;
    }
    const dernier = points.findLast(({ valeurs }) => Number.isFinite(valeurs[i]));
    return dernier ? [{
      nom: s.nom, marque, valeur: formater(dernier.valeurs[i], s.unite),
      dessin: [svg('path', { d: morceaux.join(' '), ...marque, fill: 'none', 'vector-effect': 'non-scaling-stroke' }), ...pointsIsoles],
    }] : [];
  });
  if (!traces.length) return null;
  const titre = 'Débits · ' + (grand ? '1 h' : '5 min');
  return el('section', { classe: 'freebox-courbe' }, el('h4', { texte: titre }),
    svg('svg', { viewBox: '0 0 240 50', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      ...[16, 32, 48].map((y) => svg('line', { x1: 0, x2: 240, y1: y, y2: y })),
      ...traces.flatMap(({ dessin }) => dessin)),
    el('ul', { classe: 'freebox-legende' }, traces.map(({ nom, marque, valeur }) =>
      el('li', marque, el('span', { texte: nom }), el('b', { texte: valeur })))));
}

export function carteFreebox(titre, format, { lire, formater }, exemple) {
  const petit = format.w < 4, grand = format.h >= 4;
  const etat = el('span', { classe: 'freebox-statut', role: 'status', texte: 'Chargement…' });
  const badge = el('small', { classe: 'freebox-demo', texte: 'Démo', hidden: true });
  const corps = el('div', { classe: 'freebox-contenu' });
  const marque = iconeMono('freebox');   // silhouette de la Freebox Delta (plus le « F » rouge), même famille que les autres icônes d'en-tête
  const carte = el('article', { classe: 'carte verre-reflet widget-freebox', 'data-format': petit ? 'petit' : grand ? 'grand' : 'moyen' },
    el('header', {}, el('h3', {}, marque, el('span', { texte: titre, title: titre })), badge, petit ? null : etat),
    corps, petit ? etat : null);

  function afficher(d, historique) {
    const m = new Map(d.valeurs.map((mesure) => [mesure.libelle, mesure]));
    const statut = m.get('État')?.valeur || 'État inconnu';
    if (etat.textContent !== statut) etat.textContent = statut;
    etat.dataset.etat = Object.hasOwn(ETATS, statut) ? ETATS[statut] : 'inconnu';
    badge.hidden = !d.demo;
    function mesurer(cle, titre = cle) {
      const mesure = m.get(cle);
      if (!mesure || mesure.valeur == null || ['—', ''].includes(mesure.valeur)) return null;
      const valeur = cle === 'Depuis' ? duree(mesure.valeur) : formater(mesure.valeur, mesure.unite);
      return el('div', { classe: 'freebox-mesure' }, el('span', { texte: titre }), el('b', { texte: valeur, title: valeur }));
    }
    const debits = [mesurer('Débit ↓', grand ? '↓ Descendant' : '↓ Reçu'),
      mesurer('Débit ↑', grand ? '↑ Montant' : '↑ Envoyé')].filter(Boolean);
    const details = petit ? [] : [mesurer('Appareils'), mesurer('Wi-Fi'), mesurer('Depuis'),
      ...(grand ? [mesurer('Processeur', 'Température CPU'), mesurer('Manqués', 'Appels manqués')] : [])].filter(Boolean);
    const hotes = grand && m.get('Appareils actifs')?.valeur;
    const precedente = corps.querySelector('.freebox-hotes ul');
    const defilement = precedente?.scrollTop ?? 0;
    const focus = precedente && document.activeElement === precedente;
    const liste = Array.isArray(hotes) && hotes.length ? el('ul', { tabindex: 0, 'aria-label': 'Appareils actifs',
      onclick: (e) => e.stopPropagation() }, hotes.map((h) =>
        el('li', {}, el('span', { texte: h.nom, title: h.nom }),
          Number.isFinite(h.descendant) ? el('b', { texte: '↓ ' + formater(h.descendant, 'o/s') }) : null,
          Number.isFinite(h.montant) ? el('b', { texte: '↑ ' + formater(h.montant, 'o/s') }) : null))) : null;
    corps.replaceChildren(...[
      debits.length ? el('div', { classe: 'freebox-debits' }, debits) : null,
      petit ? null : courbe(historique, grand, formater),
      details.length ? el('div', { classe: 'freebox-infos' }, details) : null,
      liste ? el('section', { classe: 'freebox-hotes' }, el('h4', { texte: 'Appareils actifs' }), liste) : null,
    ].filter(Boolean));
    if (liste) {
      liste.scrollTop = defilement;
      if (focus) liste.focus({ preventScroll: true });
    }
  }

  if (exemple || format.apercu) {
    const d = exemple ?? exempleGalerie();
    afficher(d, d.historique);
  } else {
    const maj = async (lirePrincipale) => {
      try {
        const d = await lirePrincipale();
        const natif = d.valeurs.find(({ libelle }) => libelle === 'Historique des débits')?.valeur;
        let historique = Array.isArray(natif) ? { series: SERIES, points: natif } : d.historique;
        if (!petit && !historique && !d.demo && grand) {
          const releves = await lire('/admin/api/prive/supervision/freebox?fenetre=24h').catch(() => null);
          if (!releves?.demo) historique = releves;
        }
        afficher(d, historique);
      } catch { afficher({ valeurs: [{ libelle: 'État', valeur: 'Indisponible' }] }); }
    };
    surveillerSource(carte, '/admin/api/prive/service/freebox', maj);
  }
  return carte;
}
