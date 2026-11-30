import { el } from '/app/dom.js';
import { fuseauReglages, localeReglages, formaterHeure } from '/app/region.js';
import { VILLES_DEFAUT, villeDuFuseau } from '/app/widgets-variantes.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { fuseauxHorloge, decalageMinutes, ecartJours, libelleDecalage, frise } from './horloge-modele.js';

function chargerStyle() {
  if (document.querySelector('link[data-app-source-style]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: '/app/app-source.css', 'data-app-source-style': '' }));
}

function chargerStyleHorloge() {
  if (document.querySelector('link[data-horloge-style]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/horloge/horloge.css', 'data-horloge-style': '' }));
}

// Précise les heures sautées ou répétées par un changement d'heure de la référence, pour ne pas laisser croire à une case manquante.
function notesBascule(cases, ville) {
  const heures = (liste) => liste.map((c) => `${cases.indexOf(c)} h`).join(', ');
  const sautees = cases.filter((c) => c.inexistante);
  const repetees = cases.filter((c) => c.repetee);
  return [sautees.length && `${heures(sautees)} n’existe pas aujourd’hui à ${ville} (case hachurée).`,
    repetees.length && `${heures(repetees)} a lieu deux fois aujourd’hui à ${ville} (première occurrence affichée).`].filter(Boolean).join(' ');
}

const majuscule = (texte) => texte.replace(/^./, (c) => c.toLocaleUpperCase());

export function ouvrirApp({ source, autorise = () => true, maintenant = () => new Date() } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('horloge')) return document.querySelector('[data-app-horloge]');
  chargerStyle();
  chargerStyleHorloge();
  const fuseaux = fuseauxHorloge(fuseauReglages(), VILLES_DEFAUT);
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
  const contenu = el('main', { classe: 'app-source-contenu horloge-contenu' },
    el('h2', { classe: 'horloge-titre', texte: 'Heure locale et internationale' }),
    el('ul', { classe: 'horloge-liste', 'aria-label': 'Heure dans les villes configurées' }, local.ligne, ...autres.map((l) => l.ligne)),
    note,
    el('p', { classe: 'horloge-legende', texte: `Frises : les 24 heures de ${villeReference}, clair pour le jour (6 h–20 h) dans chaque ville ; le repère marque l’heure actuelle.` }));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-horloge': '', 'aria-label': 'Horloge' },
    el('header', { classe: 'app-source-barre' }, el('h1', { texte: 'Horloge' })), contenu,
    el('p', { classe: 'app-source-statut', role: 'status', texte: 'Les heures suivent les fuseaux configurés.' }));
  function actualiser() {
    const t = maintenant();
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
  equiperFenetre(dialogue, dialogue.querySelector('.app-source-barre'), {
    id: 'horloge', titre: 'Horloge', systeme: 'horloge', source, autorise,
  });
  actualiser();
  const minuteur = setInterval(actualiser, 1000);
  dialogue.addEventListener('close', () => { clearInterval(minuteur); dialogue.remove(); }, { once: true });
  return dialogue;
}
