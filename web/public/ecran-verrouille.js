// Écran de confidentialité avec widgets publics configurables sur cet appareil.
import { api } from './connexion.js';
import { el, svg } from './dom.js';
import { formaterHeure, fuseauReglages, jourCivil, localeReglages, temperature } from './region.js';

const CLE_WIDGETS = 'iportail-verrou-widgets';
const WIDGETS = new Map([
  ['meteo', 'Météo'], ['calendrier', 'Calendrier'], ['horloge', 'Horloge'], ['actualites', 'Actualités'],
]);
const WIDGETS_PAR_DEFAUT = ['meteo', 'meteo', 'calendrier', '', ''];

function normaliserWidgets(choix) {
  if (!Array.isArray(choix)) return [...WIDGETS_PAR_DEFAUT];
  return WIDGETS_PAR_DEFAUT.map((_, i) => WIDGETS.has(choix[i]) ? choix[i] : '');
}

export function lireWidgetsVerrou(memoire) {
  try {
    return normaliserWidgets(JSON.parse((memoire ?? globalThis.localStorage)?.getItem(CLE_WIDGETS) ?? 'null'));
  } catch { return [...WIDGETS_PAR_DEFAUT]; }
}

export function memoriserWidgetsVerrou(memoire, choix) {
  const widgets = normaliserWidgets(choix);
  try { (memoire ?? globalThis.localStorage)?.setItem(CLE_WIDGETS, JSON.stringify(widgets)); }
  catch { /* Le choix reste disponible jusqu'au rechargement. */ }
  return widgets;
}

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
  ouvrir: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 7.5-2'],
  reglages: ['M4 7h10M18 7h2M4 17h2M10 17h10', 'M16 5v4M8 15v4'],
  meteo: ['M7 18h10a4 4 0 0 0 .5-8A5.5 5.5 0 0 0 7 9.5 4.3 4.3 0 0 0 7 18z'],
  calendrier: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  horloge: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
  actualites: ['M4 4h16v16H4z', 'M8 8h8M8 12h8M8 16h5'],
  cloche: ['M10 5a2 2 0 1 1 4 0c2.4.8 4 3.1 4 6v3c0 1.3.7 2.4 2 3H4c1.3-.6 2-1.7 2-3v-3c0-2.9 1.6-5.2 4-6m-1 12v1a3 3 0 0 0 6 0v-1'],
};
const icone = (cle) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'ev-icone' }, DESSINS[cle].map((d) => svg('path', { d })));

async function lirePublic(chemin) {
  try {
    const r = await fetch(chemin, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

export function installerEcranVerrouille({ deverrouiller, expirer, moduleDisponible = () => true }) {
  let dialogue = null, minuteurs = [], origineFocus = null, depart = null;
  let choix = lireWidgetsVerrou(), requete = 0;
  const disponible = (id) => id === 'horloge' || moduleDisponible(id);
  // Toujours au premier plan : si un autre dialogue s'ouvre pendant le verrou (feuille « Depuis votre dernière visite »,
  // annonce…), l'écran verrouillé repasse au-dessus. L'autre dialogue attend dessous, inerte et caché, jusqu'à l'ouverture.
  const garde = new MutationObserver((mutations) => {
    if (!dialogue?.open) return;
    const autre = mutations.some((m) => m.target !== dialogue && m.target.localName === 'dialog' && m.target.open);
    if (!autre) return;
    const focus = dialogue.contains(document.activeElement) ? document.activeElement : null;
    dialogue.close(); dialogue.showModal();
    (focus ?? vue?.edition?.querySelector('select') ?? vue?.ouvrirBouton)?.focus();
  });

  function construire() {
    const heure = el('p', { classe: 'ev-heure' });
    const date = el('span', { classe: 'ev-date' });
    const widgetLigne = el('span', { classe: 'ev-inline', hidden: true });
    const widgets = el('ul', { classe: 'ev-widgets', 'aria-label': 'Widgets publics' });
    // Pile façon iPadOS, aperçus masqués : seul le nombre est connu ici. La toucher revient à « Ouvrir ».
    const nombre = el('b');
    const pile = el('button', { type: 'button', classe: 'ev-pile verre-reflet', onclick: () => ouvrir() },
      el('span', { classe: 'ev-pastille' }, icone('cloche')),
      el('span', {}, nombre, el('small', { texte: 'Contenu masqué · ouvrez pour lire' })));
    const notifs = el('div', { classe: 'ev-notifs', role: 'status', hidden: true }, pile);
    const erreur = el('p', { role: 'alert' });
    // Les deux boutons ronds des coins, comme la lampe et l'appareil photo d'iPadOS, avec leur nom.
    const rond = (dessin, texte, action) => el('button', { type: 'button', classe: 'ev-rond', onclick: action },
      el('span', { classe: 'verre-reflet' }, icone(dessin)), texte);
    const ouvrirBouton = rond('ouvrir', 'Ouvrir', () => ouvrir());
    const centre = el('div', { classe: 'ev-centre' }, el('p', { classe: 'ev-ligne' }, date, widgetLigne), heure, widgets);
    const personnaliser = rond('reglages', 'Personnaliser', () => afficherEdition());
    const zoneOuverture = el('p', { classe: 'ev-aide-toucher', texte: 'Glisser vers le haut' });
    const bas = el('div', { classe: 'ev-bas' },
      personnaliser,
      el('div', { classe: 'ev-aide' }, erreur, zoneOuverture,
        el('p', { classe: 'ev-aide-clavier', texte: 'ou appuyez sur Entrée' }),
        el('span', { classe: 'ev-trait', 'aria-hidden': 'true' })),
      ouvrirBouton);
    const d = el('dialog', { id: 'ecran-verrouille', 'aria-label': 'Portail verrouillé', closedby: 'none' },
      el('p', { classe: 'ev-etat' }, icone('cadenas'), 'Verrouillé'),
      centre, notifs, bas);
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (vue?.edition) fermerEdition();
    });
    d.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const controles = vue?.edition ? [...vue.edition.querySelectorAll('select, button:not([hidden])')] : [...(notifs.hidden ? [] : [pile]), personnaliser, ouvrirBouton];
      const index = controles.indexOf(document.activeElement);
      const suivant = index < 0 ? (e.shiftKey ? controles.length - 1 : 0)
        : (index + (e.shiftKey ? -1 : 1) + controles.length) % controles.length;
      e.preventDefault();
      controles[suivant].focus();
    });
    let appui = null, departX = 0, gesteOuverture = false;
    const annulerAppui = () => { clearTimeout(appui); appui = null; };
    d.addEventListener('touchstart', (e) => {
      annulerAppui();
      depart = !vue?.edition && e.touches.length === 1 ? e.touches[0].clientY : null;
      gesteOuverture = depart !== null && zoneOuverture.contains(e.target);
      if (depart !== null && centre.contains(e.target)) {
        departX = e.touches[0].clientX;
        appui = setTimeout(() => { depart = null; afficherEdition(); }, 550);
      }
    }, { passive: true });
    d.addEventListener('touchmove', (e) => {
      if (appui !== null && (e.touches.length !== 1 ||
        Math.hypot(e.touches[0].clientX - departX, e.touches[0].clientY - depart) > 10)) annulerAppui();
    }, { passive: true });
    d.addEventListener('touchend', (e) => {
      annulerAppui();
      if (gesteOuverture && depart !== null && !vue?.edition && depart - e.changedTouches[0].clientY > SEUIL_GLISSE) ouvrir();
      depart = null;
    }, { passive: true });
    d.addEventListener('touchcancel', () => { annulerAppui(); depart = null; }, { passive: true });
    // Fond d'écran public de l'accueil (déjà affiché à tous) ; le fond privé n'est jamais repris ici.
    const fond = getComputedStyle(document.getElementById('fond') ?? document.body).backgroundImage;
    if (fond && fond !== 'none') d.style.setProperty('--ev-fond', fond);
    return { d, heure, date, widgetLigne, widgets, notifs, nombre, ouvrirBouton, personnaliser, centre, bas, annulerAppui, erreur };
  }

  let vue = null;
  function majHeure() {
    if (!vue) return;
    const n = new Date(), locale = localeReglages();
    vue.heure.textContent = formaterHeure(n);
    for (const horloge of vue.d.querySelectorAll('.ev-widget-heure')) horloge.textContent = vue.heure.textContent;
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
    vue.notifs.classList.toggle('ev-plusieurs', total > 1);
    const libelle = `${total} notification${total > 1 ? 's' : ''}`;
    if (vue.nombre.textContent !== libelle) vue.nombre.textContent = libelle;   // pas de nouvelle annonce à chaque relevé
  }

  function fermerEdition() {
    vue.edition.remove();
    vue.edition = null;
    vue.d.classList.remove('ev-modification');
    vue.centre.hidden = vue.bas.hidden = false;
    vue.personnaliser.focus();
  }

  function afficherEdition() {
    if (!vue || vue.edition) return;
    const noms = ['Au-dessus de l’heure', 'Emplacement 1', 'Emplacement 2', 'Emplacement 3', 'Emplacement 4'];
    // Chaque emplacement se choisit sur place : une liste native, invisible, recouvre sa carte.
    const cases = noms.map((nom, i) => {
      const options = [el('option', { value: '', texte: 'Aucun' })];
      for (const [id, libelle] of WIDGETS) {
        if (disponible(id) || id === choix[i]) options.push(el('option', { value: id, texte: libelle }));
      }
      const champ = el('select', { 'aria-label': nom }, options);
      champ.value = choix[i];
      const apercu = el('span', { classe: 'ev-case-apercu', 'aria-hidden': 'true' });
      const retirer = i ? el('button', { type: 'button', classe: 'ev-retirer', 'aria-label': `Retirer le widget, ${nom}`, onclick: () => {
        champ.value = '';
        peindre();
        champ.focus();
      } }, el('span', { texte: '−' })) : null;
      function peindre() {
        const id = champ.value;
        apercu.replaceChildren(...(id ? [icone(id), WIDGETS.get(id)] : ['＋ Ajouter']));
        if (retirer) retirer.hidden = !id;
      }
      champ.addEventListener('change', peindre);
      peindre();
      return { champ, boite: el(i ? 'li' : 'span', { classe: 'ev-case' }, apercu, champ, retirer) };
    });
    const [dessus, ...rangee] = cases;
    const formulaire = el('form', { classe: 'ev-edition', 'aria-label': 'Widgets publics sur cet appareil', onsubmit: (e) => {
      e.preventDefault();
      choix = memoriserWidgetsVerrou(undefined, cases.map(({ champ }) => champ.value));
      fermerEdition();
      void majWidgets();
    } },
    el('div', { classe: 'ev-edition-barre' },
      el('button', { type: 'button', classe: 'ev-ouvrir verre-reflet', texte: 'Annuler', onclick: fermerEdition }),
      el('button', { type: 'submit', classe: 'ev-ouvrir ev-termine', texte: 'Terminé' })),
    el('p', { classe: 'ev-ligne' }, el('span', { texte: vue.date.textContent }), dessus.boite),
    el('p', { classe: 'ev-heure', 'aria-hidden': 'true', texte: vue.heure.textContent }),
    el('ul', { classe: 'ev-cases' }, rangee.map(({ boite }) => boite)),
    el('p', { classe: 'ev-astuce', texte: 'Touchez un emplacement pour choisir son widget. Widgets publics uniquement, sur cet appareil.' }));
    vue.edition = formulaire;
    vue.centre.hidden = vue.bas.hidden = true;
    vue.d.classList.add('ev-modification');
    vue.centre.after(formulaire);
    cases[0].champ.focus();
  }

  async function majWidgets() {
    const cible = vue;
    const numero = ++requete;
    const utilise = (id) => choix.includes(id) && disponible(id);
    const [meteo, sorties, actualites] = await Promise.all([
      utilise('meteo') ? lirePublic('/api/meteo') : null,
      utilise('calendrier') ? lirePublic('/api/widget/sorties') : null,
      utilise('actualites') ? lirePublic('/api/actualites') : null,
    ]);
    if (!cible || vue !== cible || numero !== requete) return;
    const m = resumeMeteoVerrou(meteo), s = prochaineSortie(sorties, jourCivil(new Date()));
    const titre = !actualites?.demo && actualites?.elements?.[0]?.titre;
    const donnees = {
      meteo: m && [m.temperature, [m.ciel, m.minMax].filter(Boolean).join(' · ')],
      calendrier: s && [s.heure || s.quand, (s.heure ? s.quand + ' · ' : '') + s.titre],
      actualites: typeof titre === 'string' && titre.trim() ? ['Actualités', titre.trim().slice(0, 120)] : null,
      horloge: [vue.heure.textContent, fuseauReglages()],
    };
    function contenu(id) {
      return [icone(id), el('span', { classe: id === 'horloge' ? 'ev-widget-heure' : null, texte: donnees[id][0] })];
    }
    const [ligne, ...cartes] = choix;
    const resumeLigne = { meteo: m?.temperature, calendrier: s?.titre, horloge: vue.heure.textContent, actualites: donnees.actualites?.[1] }[ligne];
    vue.widgetLigne.hidden = !resumeLigne;
    vue.widgetLigne.replaceChildren(...(resumeLigne ? [
      icone(ligne), el('span', { classe: ligne === 'horloge' ? 'ev-widget-heure' : null, texte: resumeLigne,
        title: ligne === 'calendrier' || ligne === 'actualites' ? resumeLigne : null }),
    ] : []));
    // Seuls les widgets remplis occupent une place : la rangée reste centrée sous l'heure.
    vue.widgets.replaceChildren(...cartes.filter((id) => donnees[id]).map((id) => {
      return el('li', { classe: 'ev-widget verre-reflet', 'aria-label': WIDGETS.get(id) },
        el('span', { classe: id === 'actualites' ? 'ev-widget-titre ev-widget-libelle' : 'ev-widget-titre' }, contenu(id)),
        el('small', { texte: donnees[id][1], title: donnees[id][1] }));
    }));
    vue.widgets.hidden = !vue.widgets.childElementCount;
  }

  function fermerVue() {
    garde.disconnect();
    vue?.annulerAppui();
    depart = null;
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
