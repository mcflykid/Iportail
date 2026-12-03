import { el, svg } from '/app/dom.js';
import { fuseauReglages, localeReglages, formaterHeure } from '/app/region.js';
import { villeDuFuseau } from '/app/widgets-variantes.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { equiperBarreApp } from '/app/barre-app.js';
import { anglesAiguilles, fuseauxHorloge, decalageMinutes, ecartJours, libelleDecalage, frise } from './horloge-modele.js';

// Chaque feuille porte un attribut marqueur : elle n’est ajoutée qu’une fois, même si l’app est rouverte.
function chargerFeuille(href, marqueur) {
  if (document.querySelector(`link[${marqueur}]`)) return;
  document.head.append(el('link', { rel: 'stylesheet', href, [marqueur]: '' }));
}

// Précise les heures sautées ou répétées par un changement d'heure de la référence, pour ne pas laisser croire à une case manquante.
function notesBascule(cases, ville) {
  const heures = (liste) => liste.map((c) => `${cases.indexOf(c)} h`).join(', ');
  const sautees = cases.filter((c) => c.inexistante);
  const repetees = cases.filter((c) => c.repetee);
  return [sautees.length && `${heures(sautees)} n’existe pas aujourd’hui à ${ville} (case hachurée).`,
    repetees.length && `${heures(repetees)} a lieu deux fois aujourd’hui à ${ville} (première occurrence affichée).`].filter(Boolean).join(' ');
}

const VILLES_HORLOGE = [
  'America/New_York', 'Asia/Tokyo', 'America/Los_Angeles', 'Europe/London',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Australia/Sydney', 'Europe/Paris',
];

const majuscule = (texte) => texte.replace(/^./, (c) => c.toLocaleUpperCase());

// Grand cadran de l'heure locale, dessiné pour iPortail : douze graduations dont quatre repères marqués, aiguilles larges,
// trotteuse ambre. Purement décoratif : l'heure reste écrite en texte juste à côté.
function cadran() {
  const graduations = Array.from({ length: 12 }, (_, i) => svg('line', { class: i % 3 ? 'graduation' : 'graduation repere',
    x1: 100, y1: i % 3 ? 16 : 12, x2: 100, y2: i % 3 ? 26 : 34, transform: `rotate(${i * 30} 100 100)` }));
  const aiguille = (classe, longueur) => svg('line', { class: 'aiguille ' + classe, x1: 100, y1: 112, x2: 100, y2: 100 - longueur, transform: 'rotate(0 100 100)' });
  const aiguilles = { heures: aiguille('aiguille-heures', 48), minutes: aiguille('aiguille-minutes', 72), secondes: aiguille('aiguille-secondes', 80) };
  const noeud = svg('svg', { class: 'horloge-cadran', viewBox: '0 0 200 200', 'aria-hidden': 'true' },
    svg('circle', { class: 'cadran-fond', cx: 100, cy: 100, r: 96 }), ...graduations,
    aiguilles.heures, aiguilles.minutes, aiguilles.secondes, svg('circle', { class: 'cadran-centre', cx: 100, cy: 100, r: 5 }));
  return { noeud, regler(angles) {
    if (!angles) return;
    for (const [nom, angle] of Object.entries(angles)) aiguilles[nom].setAttribute('transform', `rotate(${angle} 100 100)`);
  } };
}

export function ouvrirApp({ source, autorise = () => true, maintenant = () => new Date() } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('horloge')) return document.querySelector('[data-app-horloge]');
  chargerFeuille('/app/app-source.css', 'data-app-source-style');
  chargerFeuille('/app/modules/horloge/horloge.css', 'data-horloge-style');
  const fuseaux = fuseauxHorloge(fuseauReglages(), VILLES_HORLOGE).slice(0, 9);
  const reference = fuseaux[0];
  const locale = localeReglages();
  const jourRelatif = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const villeReference = villeDuFuseau(reference);
  const note = el('p', { classe: 'horloge-legende horloge-bascule', texte: '' });
  const lignes = fuseaux.map((fuseau, rang) => {
    const ville = villeDuFuseau(fuseau);
    const local = rang === 0;
    const heure = el('time', { dateTime: '', texte: '—' });
    const date = el('small', { texte: '' });
    const relatif = el('span', { classe: 'horloge-relatif', texte: '' });
    const bande = el('div', { classe: 'horloge-frise', 'aria-hidden': 'true' });
    const formatDate = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseau });
    const nom = el('span', { classe: 'horloge-ville', texte: ville });
    const entete = el('span', { classe: 'horloge-entete' }, nom,
      ...(local ? [el('span', { classe: 'horloge-pastille', texte: 'Heure locale' })] : []), relatif);
    const ligne = el('li', { classe: local ? 'horloge-local' : 'horloge-ville-ligne', 'data-fuseau': fuseau },
      el('div', { classe: 'horloge-texte' }, entete, date), heure, bande);
    return { fuseau, local, heure, date, relatif, bande, formatDate, ligne, cle: '' };
  });
  const [local, ...autres] = lignes;
  const aiguilles = cadran();
  // Tablette et bureau : cadran et heure locale d'un côté, villes de l'autre ; téléphone : tout suit le même axe vertical.
  const contenu = el('main', { classe: 'app-source-contenu horloge-contenu' },
    el('div', { classe: 'horloge-disposition' },
      el('section', { classe: 'horloge-principale', 'aria-label': 'Heure locale' }, aiguilles.noeud,
        el('ul', { classe: 'horloge-liste' }, local.ligne)),
      autres.length ? el('ul', { classe: 'horloge-liste horloge-autres', 'aria-label': 'Heures dans les autres villes' }, ...autres.map((l) => l.ligne)) : null),
    note,
    el('p', { classe: 'horloge-legende', texte: `Frises : les 24 heures de ${villeReference}, clair pour le jour (6 h–20 h) dans chaque ville ; le repère marque l’heure actuelle.` }));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-horloge': '', 'aria-label': 'Horloge' },
    el('header', { classe: 'app-source-barre' }, el('h1', { texte: 'Horloge' })), contenu,
    el('p', { classe: 'app-source-statut', role: 'status', texte: 'Les heures sont affichées dans le fuseau de chaque ville.' }));
  function actualiser() {
    const t = maintenant();
    aiguilles.regler(anglesAiguilles(t, reference));
    for (const l of lignes) {
      l.heure.textContent = formaterHeure(t, { fuseau: l.fuseau, secondes: true });
      l.heure.dateTime = t.toISOString();
      l.date.textContent = majuscule(l.formatDate.format(t));
      const minutes = decalageMinutes(t, l.fuseau, reference);
      const jours = ecartJours(t, l.fuseau, reference);
      const cases = frise(t, l.fuseau, reference);
      // La frise et les libellés ne changent qu'à la minute (ou au changement d'heure) : inutile de les redessiner chaque seconde.
      const cle = `${minutes}|${jours}|${cases.findIndex((c) => c.actuelle)}`;
      if (cle === l.cle) continue;
      l.cle = cle;
      if (l.local) {
        l.relatif.textContent = '';
      } else {
        const jour = majuscule(jourRelatif.format(jours, 'day'));
        l.relatif.replaceChildren(`${jour}, ${libelleDecalage(minutes)}`,
          el('span', { classe: 'horloge-sr', texte: ` par rapport à ${villeReference}` }));
      }
      if (l.local) note.textContent = notesBascule(cases, villeReference);
      l.bande.replaceChildren(...cases.map((c) => el('i', { 'data-jour': c.inexistante ? 'absente' : c.jour ? 'jour' : 'nuit', ...(c.actuelle ? { 'data-actuelle': '' } : {}) })));
    }
  }
  document.body.append(dialogue);
  // Un seul titre, celui de la barre d’app commune.
  const barre = equiperBarreApp(dialogue.querySelector('.app-source-barre'), { titre: dialogue.querySelector('.app-source-barre > h1') });
  equiperFenetre(dialogue, barre, {
    id: 'horloge', titre: 'Horloge', systeme: 'horloge', source, autorise,
  });
  actualiser();
  const minuteur = setInterval(actualiser, 1000);
  dialogue.addEventListener('close', () => { clearInterval(minuteur); dialogue.remove(); }, { once: true });
  return dialogue;
}
