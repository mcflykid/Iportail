import { api } from './connexion.js';
import { el, svg } from './dom.js';
import { formaterHeure, fuseauReglages, jourCivil, localeReglages, temperature } from './region.js';

const RAFRAICHIR_HEURE = 15_000;
const RAFRAICHIR_WIDGETS = 10 * 60_000;
const SEUIL_GLISSE = 80;                 // glissement vers le haut (px) pour ouvrir

// ---------- Fonctions pures (testées) ----------
// Même libellé du ciel que le widget Météo de l'accueil (codes WMO).
const libelleCiel = (c) => (c === 0 ? 'Dégagé' : c <= 2 ? 'Peu nuageux' : c === 3 ? 'Couvert' : c === 45 || c === 48 ? 'Brouillard'
  : c >= 51 && c <= 57 ? 'Bruine' : (c >= 61 && c <= 67) || (c >= 80 && c <= 82) ? 'Pluie'
    : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'Neige' : c >= 95 ? 'Orage' : 'Variable');
const degresArrondis = (v) => `${Math.round(v) || 0}°`;

export function resumeMeteoVerrou(m, degres = temperature) {
  if (!m || !Number.isFinite(m.temperature) || !Number.isFinite(m.code)) return null;
  const extremes = Number.isFinite(m.min) && Number.isFinite(m.max) ? `${degresArrondis(degres(m.min))} / ${degresArrondis(degres(m.max))}` : '';
  return { temperature: degresArrondis(degres(m.temperature)), ciel: libelleCiel(m.code), minMax: extremes };
}

const JOUR = /^\d{4}-\d{2}-\d{2}$/;
const lendemain = (iso) => new Date(Date.parse(iso + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
const jourCourt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
// Prochaine sortie publique (aujourd'hui ou après) ; la démonstration n'est jamais montrée sur l'écran verrouillé.
export function prochaineSortie(d, aujourdhui) {
  if (!d || d.demo || !Array.isArray(d.elements)) return null;
  const aVenir = d.elements.filter((e) => e && JOUR.test(e.date) && e.date >= aujourdhui && typeof e.titre === 'string' && e.titre.trim())
    .sort((x, y) => (x.date + (x.heure ?? '')).localeCompare(y.date + (y.heure ?? '')));
  const e = aVenir[0];
  if (!e) return null;
  const quand = e.date === aujourdhui ? 'Aujourd’hui' : e.date === lendemain(aujourdhui) ? 'Demain' : jourCourt.format(new Date(e.date + 'T12:00:00Z'));
  return { quand, heure: typeof e.heure === 'string' && /^\d{1,2}:\d{2}$/.test(e.heure) ? e.heure : '', titre: e.titre.trim().slice(0, 80) };
}

const DESSINS = {
  cadenas: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  meteo: ['M7 18h10a4 4 0 0 0 .5-8A5.5 5.5 0 0 0 7 9.5 4.3 4.3 0 0 0 7 18z'],
  calendrier: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  cloche: ['M10 5a2 2 0 1 1 4 0c2.4.8 4 3.1 4 6v3c0 1.3.7 2.4 2 3H4c1.3-.6 2-1.7 2-3v-3c0-2.9 1.6-5.2 4-6m-1 12v1a3 3 0 0 0 6 0v-1'],
};
const icone = (cle) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'ev-icone' }, DESSINS[cle].map((d) => svg('path', { d })));

async function lirePublic(chemin) {
  try {
    const r = await fetch(chemin, { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

export function installerEcranVerrouille({ deverrouiller, expirer, moduleDisponible = () => true }) {
  let dialogue = null, minuteurs = [], origineFocus = null, depart = null;
  // Toujours au premier plan : si un autre dialogue s'ouvre pendant le verrou (feuille « Depuis votre dernière visite »,
  // annonce…), l'écran verrouillé repasse au-dessus. L'autre dialogue attend dessous, inerte et caché, jusqu'à l'ouverture.
  const garde = new MutationObserver((mutations) => {
    if (!dialogue?.open) return;
    const autre = mutations.some((m) => m.target !== dialogue && m.target.localName === 'dialog' && m.target.open);
    if (!autre) return;
    dialogue.close(); dialogue.showModal();
    vue?.ouvrirBouton.focus();
  });

  function construire() {
    const heure = el('p', { classe: 'ev-heure' });
    const date = el('span', { classe: 'ev-date' });
    const meteoLigne = el('span', { classe: 'ev-inline', hidden: true });
    const widgets = el('ul', { classe: 'ev-widgets', 'aria-label': 'Widgets publics' });
    const notifs = el('p', { classe: 'ev-notifs', role: 'status', hidden: true });
    const erreur = el('p', { role: 'alert' });
    const ouvrirBouton = el('button', { type: 'button', classe: 'ev-ouvrir', texte: 'Ouvrir', onclick: () => ouvrir() });
    const d = el('dialog', { id: 'ecran-verrouille', 'aria-label': 'Portail verrouillé', closedby: 'none' },
      el('p', { classe: 'ev-etat' }, icone('cadenas'), 'Verrouillé'),
      el('div', { classe: 'ev-centre' }, el('p', { classe: 'ev-ligne' }, date, meteoLigne), heure, widgets),
      notifs,
      el('div', { classe: 'ev-bas' },
        el('p', { classe: 'ev-aide-toucher', texte: 'Glisser vers le haut pour ouvrir' }),
        ouvrirBouton, erreur,
        el('p', { classe: 'ev-aide-clavier', texte: 'ou appuyez sur Entrée' }),
        el('span', { classe: 'ev-trait', 'aria-hidden': 'true' })));
    // Échap ne lève pas le verrou : seule l'ouverture le fait.
    d.addEventListener('cancel', (e) => e.preventDefault());
    d.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      ouvrirBouton.focus();
    });
    d.addEventListener('touchstart', (e) => { depart = e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
    d.addEventListener('touchend', (e) => {
      if (depart !== null && depart - e.changedTouches[0].clientY > SEUIL_GLISSE) ouvrir();
      depart = null;
    }, { passive: true });
    // Fond d'écran public de l'accueil (déjà affiché à tous) ; le fond privé n'est jamais repris ici.
    const fond = getComputedStyle(document.getElementById('fond') ?? document.body).backgroundImage;
    if (fond && fond !== 'none') d.style.setProperty('--ev-fond', fond);
    return { d, heure, date, meteoLigne, widgets, notifs, ouvrirBouton, erreur };
  }

  let vue = null;
  function majHeure() {
    if (!vue) return;
    const n = new Date(), locale = localeReglages();
    vue.heure.textContent = formaterHeure(n);
    vue.date.textContent = n.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseauReglages() })
      .replace(/^./, (c) => c.toLocaleUpperCase(locale));
  }

  async function majNonLues() {
    const courante = vue;
    const r = await api('prive/notifications/non-lues', { signal: AbortSignal.timeout(5000) });
    if (!courante || vue !== courante) return;
    if (r.statut === 401) { expirer(); return; }
    if (!r.ok || !Number.isSafeInteger(r.donnees?.nonLues)) return;
    const total = Math.max(0, r.donnees.nonLues);
    vue.notifs.hidden = !total;
    vue.notifs.replaceChildren(icone('cloche'), `${total} notification${total > 1 ? 's' : ''}`);
    vue.notifs.setAttribute('aria-label', `${total} notification${total > 1 ? 's' : ''}, contenu masqué tant que le portail est verrouillé`);
  }

  async function majWidgets() {
    const courante = vue;
    if (!courante) return;
    const [meteo, sorties] = await Promise.all([
      moduleDisponible('meteo') ? lirePublic('/api/meteo') : null,
      moduleDisponible('calendrier') ? lirePublic('/api/widget/sorties') : null,
    ]);
    if (vue !== courante) return;
    const m = resumeMeteoVerrou(meteo), s = prochaineSortie(sorties, jourCivil(new Date()));
    vue.meteoLigne.hidden = !m;
    vue.meteoLigne.replaceChildren(...(m ? [icone('meteo'), m.temperature] : []));
    const cartes = [];
    if (m) cartes.push(el('li', { classe: 'ev-widget', 'aria-label': `Météo : ${m.temperature}, ${m.ciel.toLowerCase()}${m.minMax ? ', ' + m.minMax : ''}` },
      el('span', { classe: 'ev-widget-titre' }, icone('meteo'), m.temperature), el('small', { texte: [m.ciel, m.minMax].filter(Boolean).join(' · ') })));
    if (s) cartes.push(el('li', { classe: 'ev-widget', 'aria-label': `Calendrier : ${s.quand}${s.heure ? ' à ' + s.heure : ''}, ${s.titre}` },
      el('span', { classe: 'ev-widget-titre' }, icone('calendrier'), s.heure || s.quand), el('small', { texte: (s.heure ? s.quand + ' · ' : '') + s.titre })));
    vue.widgets.replaceChildren(...cartes);
    vue.widgets.hidden = !cartes.length;
  }

  function fermerVue() {
    garde.disconnect();
    for (const m of minuteurs) clearInterval(m);
    minuteurs = [];
    if (dialogue?.open) dialogue.close();
    dialogue?.remove();
    dialogue = null; vue = null;
    document.body.classList.remove('portail-verrouille');
  }

  function verrouiller() {
    if (dialogue?.open) return;
    // Un dialogue déjà ouvert (au rechargement, feuille de connexion…) n'empêche pas le verrou : il passe dessous.
    origineFocus = document.activeElement;
    vue = construire(); dialogue = vue.d;
    document.body.append(dialogue);
    document.body.classList.add('portail-verrouille');
    majHeure();
    dialogue.showModal();
    vue.ouvrirBouton.focus();
    garde.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    void majWidgets();
    void majNonLues();
    minuteurs = [setInterval(majHeure, RAFRAICHIR_HEURE),
      setInterval(() => { if (!document.hidden) void majNonLues(); }, RAFRAICHIR_HEURE),
      setInterval(() => void majWidgets(), RAFRAICHIR_WIDGETS)];
  }

  async function ouvrir() {
    const courante = vue;
    if (!courante || courante.ouvrirBouton.hasAttribute('aria-disabled')) return;
    courante.ouvrirBouton.setAttribute('aria-disabled', 'true');
    courante.erreur.textContent = '';
    try {
      if (!(await deverrouiller()) && vue === courante) {
        courante.erreur.textContent = 'Impossible d’ouvrir le portail. Réessayez.';
      }
    } finally { courante.ouvrirBouton.removeAttribute('aria-disabled'); }
  }

  return {
    verrouiller,
    fermer() {
      if (!vue) return;
      fermerVue();
      if (origineFocus?.isConnected) origineFocus.focus({ preventScroll: true });
      if (document.activeElement === document.body) document.getElementById('cadenas')?.focus({ preventScroll: true });
      origineFocus = null;
    },
  };
}
