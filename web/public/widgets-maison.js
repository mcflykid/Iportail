import { surveillerSource } from './rafraichissement.js';
import { equiperFenetre, restaurerFenetre } from './fenetres.js';
import { el, jsonGet, tenirSurUneLigne } from './dom.js';
import { iconeWidget } from './visualisation.js';
import { ageEvenement } from './durees.js';

// ---------- Activité des appareils : état et dernier changement (comme la vue « Activité » de Home Assistant) ----------
// Moyen 4×2 : les quatre changements les plus récents ; grand 4×4 : un tableau par groupe ; énorme 4×6 : tous les appareils + « Journal complet ».
export function equipementActivite(w, it, { dansMaison = false } = {}) {
  const grand = it.h >= 4, enorme = it.h >= 6;
  const corps = el('div', { classe: 'act-corps' }), etat = el('p', { classe: 'act-etat', role: 'status', texte: 'Chargement…' });
  const noeud = el('article', { classe: 'carte verre-reflet act' }, el('header', {}, el('h3', {}, iconeWidget(['M4 12h4l2-6 4 12 2-6h4']), tenirSurUneLigne(dansMaison ? el('span', { texte: w.label || 'Activité' }) :
    el('button', { type: 'button', classe: 'raccourci-maison', texte: w.label || 'Activité', 'data-onglet-maison': 'Activité' }), 9))), corps, etat);
  if (!grand) noeud.classList.add('act-moyen');
  const quand = (iso) => (iso ? ageEvenement(iso) : 'inconnu');
  const ligne = (a, groupe) => el('div', { classe: 'act-ligne' }, tenirSurUneLigne(el('span', { classe: 'act-nom', texte: a.nom, title: groupe ? `${groupe} · ${a.nom}` : a.nom }), 9),
    el('b', { classe: 'act-etat-appareil', texte: a.libelleEtat || '—' }), el('span', { classe: 'act-quand', texte: quand(a.dernierChangement) }));
  async function ouvrirJournal() {
    if (restaurerFenetre('journal-appareils')) return;
    const dlg = el('dialog', { classe: 'act-dialogue', 'aria-label': 'Journal complet' });
    const liste = el('ul', { classe: 'act-journal' });
    const barre = el('header', { classe: 'detail-entete' }, el('h2', { texte: 'Journal complet' }));
    dlg.addEventListener('close', () => dlg.remove(), { once: true });
    dlg.append(barre, liste);
    document.body.append(dlg);
    equiperFenetre(dlg, barre, { id: 'journal-appareils', titre: 'Journal complet', privee: true });
    try {
      const j = await jsonGet('/admin/api/prive/journal-activite');
      const heure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
      liste.replaceChildren(...((Array.isArray(j) ? j : []).slice(0, 200).map((c) => el('li', {}, el('span', { classe: 'act-j-quand', texte: Number.isFinite(Date.parse(c.quand)) ? heure.format(new Date(c.quand)) : 'date inconnue' }),
        el('b', { texte: c.appareil || '' }), el('span', { texte: `${c.avant || '—'} → ${c.apres || '—'}` })))));
      if (!liste.childElementCount) liste.append(el('li', { classe: 'actu-vide', texte: 'Aucun changement enregistré' }));
    } catch { liste.replaceChildren(el('li', { classe: 'actu-vide', texte: 'Journal indisponible' })); }
  }
  async function actualiser(lireDonnees) {
    try {
      const d = await lireDonnees();
      const groupes = Array.isArray(d.groupes) ? d.groupes : [];
      if (!grand) {
        const recents = groupes.flatMap((g) => (g.appareils ?? []).map((a) => ({ ...a, groupe: g.titre }))).sort((a, b) => (Date.parse(b.dernierChangement) || 0) - (Date.parse(a.dernierChangement) || 0)).slice(0, 4);
        corps.replaceChildren(...recents.map((a) => ligne(a, a.groupe)));
      } else {
        corps.replaceChildren(...groupes.map((g) => el('section', { classe: 'act-groupe' }, el('h4', { texte: g.titre }), ...(g.appareils ?? []).map((a) => ligne(a)))));
        if (enorme) { const b = el('button', { type: 'button', classe: 'act-journal-bouton', texte: 'Journal complet' }); b.addEventListener('click', ouvrirJournal); corps.append(b); }
      }
      const vide = !groupes.some((g) => g.appareils?.length);
      etat.textContent = vide ? 'Aucune activité enregistrée.' : d.demo ? 'Données de démonstration' : '';
      etat.hidden = !vide && !d.demo;
    } catch { etat.hidden = false; etat.textContent = 'Activité indisponible'; }
  }
  surveillerSource(noeud, '/admin/api/prive/activite-tableaux', actualiser);
  return noeud;
}
