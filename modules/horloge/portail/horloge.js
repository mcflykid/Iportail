import { el } from '/app/dom.js';
import { fuseauReglages, localeReglages, formaterHeure } from '/app/region.js';
import { VILLES_DEFAUT, villeDuFuseau } from '/app/widgets-variantes.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { fuseauxHorloge } from './horloge-modele.js';

function chargerStyle() {
  if (document.querySelector('link[data-app-source-style]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: '/app/app-source.css', 'data-app-source-style': '' }));
}

function chargerStyleHorloge() {
  if (document.querySelector('link[data-horloge-style]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/horloge/horloge.css', 'data-horloge-style': '' }));
}

export function ouvrirApp({ source, autorise = () => true } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('horloge')) return document.querySelector('[data-app-horloge]');
  chargerStyle();
  chargerStyleHorloge();
  const fuseaux = fuseauxHorloge(fuseauReglages(), VILLES_DEFAUT);
  const lignes = fuseaux.map((fuseau) => {
    const ville = villeDuFuseau(fuseau);
    const heure = el('time', { dateTime: '', texte: '—' });
    const date = el('small', { texte: '' });
    const formatDate = new Intl.DateTimeFormat(localeReglages(), {
      weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseau,
    });
    const ligne = el('div', {}, el('dt', { texte: ville }), el('dd', {}, heure, date));
    return { fuseau, heure, date, formatDate, ligne };
  });
  const contenu = el('main', { classe: 'app-source-contenu' },
    el('h2', { texte: 'Heure locale et internationale' }),
    el('dl', { classe: 'app-source-lignes', 'aria-label': 'Heure dans les villes configurées' }, ...lignes.map((l) => l.ligne)));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-horloge': '', 'aria-label': 'Horloge' },
    el('header', { classe: 'app-source-barre' }, el('h1', { texte: 'Horloge' })), contenu,
    el('p', { classe: 'app-source-statut', role: 'status', texte: 'Les heures suivent les fuseaux configurés.' }));
  function actualiser() {
    const maintenant = new Date();
    for (const l of lignes) {
      l.heure.textContent = formaterHeure(maintenant, { fuseau: l.fuseau, secondes: true });
      l.heure.dateTime = maintenant.toISOString();
      l.date.textContent = l.formatDate.format(maintenant);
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
