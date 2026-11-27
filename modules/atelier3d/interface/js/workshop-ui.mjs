const preference = 'cloud-page-language';
const locales = { fr: 'fr-FR', en: 'en', es: 'es', de: 'de-DE', it: 'it-IT' };
const catalogueURL = new URL('./workshop-translations.json', import.meta.url);
const catalogueIntegrity = '__CATALOGUE_INTEGRITY__';
let language = 'fr',
  catalogue = {};
const serverFormats = [
  [/^Valeur attendue entre (-?\d+) et (-?\d+)$/, 'Valeur attendue entre {0} et {1}'],
  [
    /^Connexion Anycubic indisponible \(([A-Za-z0-9_]+)\)\.$/,
    'Connexion Anycubic indisponible ({0}).',
  ],
  [
    /^(\d+) fiche\(s\) retirée\(s\) sur (\d+)\. Résultat suivant non confirmé : opération arrêtée\. Actualisez et vérifiez l’historique avant tout nouvel essai\.$/,
    '{0} fiche(s) retirée(s) sur {1}. Résultat suivant non confirmé : opération arrêtée. Actualisez et vérifiez l’historique avant tout nouvel essai.',
  ],
  [
    /^(\d+) fiche\(s\) retirée\(s\) de l’historique Anycubic\. La liste est relue depuis le cloud\.$/,
    '{0} fiche(s) retirée(s) de l’historique Anycubic. La liste est relue depuis le cloud.',
  ],
];

/** Préserve le texte français si une traduction est absente ou si le catalogue n’a pas chargé. */
export function tr(text) {
  if (language === 'fr' || typeof text !== 'string' || !Object.hasOwn(catalogue, text)) return text;
  return catalogue[text][language] || text;
}

/** Garde les codes et libellés techniques côté serveur, avec un retour localisé pour les erreurs non cataloguées. */
export function serverText(text, fallback) {
  if (language === 'fr' || !text) return text || tr(fallback);
  if (Object.hasOwn(catalogue, text)) return tr(text);
  for (const [pattern, template] of serverFormats) {
    const match = pattern.exec(text);
    if (match) return formatText(template, ...match.slice(1));
  }
  return tr(fallback);
}

function translatePage() {
  if (language === 'fr') return;
  document.documentElement.lang = language;
  document.title = tr(document.title);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const item = walker.currentNode;
    if (item.parentElement.closest('script,style,textarea,[data-language-options]')) continue;
    const label = item.textContent.trim();
    const localized = tr(label);
    if (label && localized !== label) item.textContent = item.textContent.replace(label, localized);
  }
  for (const element of document.querySelectorAll(
    '[title],[aria-label],[placeholder],[alt],[data-confirm]',
  )) {
    for (const attr of ['title', 'aria-label', 'placeholder', 'alt', 'data-confirm']) {
      if (element.hasAttribute(attr)) element.setAttribute(attr, tr(element.getAttribute(attr)));
    }
  }
}

async function initializeLanguage() {
  let requested = 'fr';
  try {
    requested = localStorage.getItem(preference) || 'fr';
  } catch {}
  if (requested !== 'fr' && Object.hasOwn(locales, requested)) {
    try {
      const response = await fetch(catalogueURL, {
        integrity: catalogueIntegrity,
        signal: AbortSignal.timeout(1400),
      });
      if (!response.ok) throw new Error('Catalogue indisponible');
      const translations = await response.json();
      if (
        !translations ||
        Array.isArray(translations) ||
        typeof translations !== 'object' ||
        !Object.values(translations).every(
          (entry) =>
            entry && !Array.isArray(entry) && typeof entry === 'object' &&
            ['en', 'es', 'de', 'it'].every(code => typeof entry[code] === 'string'),
        )
      ) {
        throw new Error('Catalogue invalide');
      }
      catalogue = translations;
      language = requested;
    } catch {
      // Garder l’interface en français si le catalogue est indisponible ou invalide.
    }
  }
  translatePage();
  const choice = document.getElementById('interface-language');
  if (!choice) return;
  choice.value = language;
  choice.addEventListener('change', () => {
    try {
      localStorage.setItem(preference, choice.value);
    } catch {
      choice.value = language;
      return;
    }
    location.reload();
  });
  choice.disabled = false;
}
function initializeTheme() {
  const storageKey = 'cloud-page-theme',
    root = document.documentElement,
    choice = document.getElementById('interface-theme'),
    toggle = document.getElementById('interface-mode-toggle');
  let theme = 'system';
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch {}
  root.dataset.theme = theme;
  if (!choice) return;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const updateModeToggle = () => {
    const dark = root.dataset.theme === 'dark' || (root.dataset.theme === 'system' && system.matches);
    toggle.dataset.mode = dark ? 'dark' : 'light';
    toggle.setAttribute('aria-label', tr(dark ? 'Activer le mode clair' : 'Activer le mode sombre'));
  };
  if (toggle) {
    updateModeToggle();
    system.addEventListener('change', updateModeToggle);
    toggle.disabled = false;
    toggle.onclick = () => {
      choice.value = toggle.dataset.mode === 'dark' ? 'light' : 'dark';
      choice.dispatchEvent(new Event('change'));
    };
  }
  let transition;
  choice.value = theme;
  choice.addEventListener('change', () => {
    const nextTheme = choice.value;
    transition?.skipTransition();
    const applyTheme = () => {
      // Le navigateur peut différer le rendu jusqu’après un deuxième changement.
      if (choice.value === nextTheme) {
        root.dataset.theme = nextTheme;
        if (toggle) updateModeToggle();
      }
    };
    // WebKit peut conserver l’état précédent d’un objet MediaQueryList déjà créé.
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reducedMotion && typeof document.startViewTransition === 'function') {
      const current = document.startViewTransition(applyTheme);
      transition = current;
      current.ready.catch(() => {});
      current.finished.finally(() => {
        if (transition === current) transition = undefined;
      });
    } else {
      applyTheme();
    }
    try {
      localStorage.setItem(storageKey, nextTheme);
    } catch {}
  });
}
initializeTheme();

/** Applique le contraste au-dessus du style, y compris sur les pages sans sélecteur. */
function initializeContrast() {
  const key = 'cloud-page-contrast';
  const root = document.documentElement;
  const choice = document.getElementById('interface-contrast');
  const media = matchMedia('(prefers-contrast: more)');
  let mode = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'high' || saved === 'standard') mode = saved;
  } catch {}
  const apply = () => {
    root.dataset.contrast = mode === 'high' || (mode === 'system' && media.matches) ? 'high' : 'standard';
  };
  media.addEventListener('change', apply);
  apply();
  if (!choice) return;
  choice.value = mode;
  choice.onchange = () => {
    mode = choice.value;
    apply();
    try { localStorage.setItem(key, mode); } catch {}
  };
}
initializeContrast();

/** Un seul style visuel (décision du propriétaire) ; on efface l’ancien choix mémorisé. */
function initializeStyle() {
  document.documentElement.dataset.style = 'standard';
  try {
    localStorage.removeItem('cloud-page-style');
  } catch {}
}
initializeStyle();
await initializeLanguage();

/** Fournit la locale réellement chargée pour les nombres, les dates et la recherche. */
export const locale = locales[language];
/** Réarme le mouvement sur un changement réel, même si le précédent est encore en cours. */
export function signalChange(element) {
  element.dataset.motionChange = element.dataset.motionChange === 'a' ? 'b' : 'a';
}

const pendingLists = new WeakMap();

/** Diffère le squelette et réserve l’état occupé à la dernière lecture de la liste. */
export function beginListLoading(list, skeleton, announce) {
  pendingLists.get(list)?.();
  list.setAttribute('aria-busy', 'true');
  const pieces = [...skeleton.querySelectorAll('.skeleton-piece')];
  // Adapté d’Esqueleto · Moxen (https://moxen.cl/recursos/esqueleto/) : les décalages synchronisent le reflet après chaque changement de grille.
  const alignSweep = () => {
    const {left, width} = skeleton.getBoundingClientRect();
    skeleton.style.setProperty('--skeleton-width', `${width}px`);
    for (const piece of pieces) {
      const offset = piece.getBoundingClientRect().left - left;
      piece.style.setProperty('--skeleton-offset', `${offset}px`);
    }
  };
  const observer = new ResizeObserver(alignSweep);
  const timer = setTimeout(() => {
    if (announce() === false || list.childElementCount !== 0) return;
    skeleton.hidden = false;
    alignSweep();
    observer.observe(skeleton);
  }, 240);
  const stop = () => {
    if (pendingLists.get(list) !== stop) return;
    clearTimeout(timer);
    observer.disconnect();
    skeleton.hidden = true;
    list.removeAttribute('aria-busy');
    pendingLists.delete(list);
  };
  pendingLists.set(list, stop);
  return stop;
}

/** Insère des valeurs littérales dans les confirmations, sans interpréter leur contenu. */
export const formatText = (label, ...values) =>
  tr(label).replace(/\{(\d+)\}/g, (_, index) => String(values[index] ?? ''));
export const timeZone = document.documentElement.dataset.timeZone || 'Europe/Paris';

// Au-delà d’un an, une durée est une valeur aberrante : l’afficher déborderait et la date de fin sortirait des bornes de Date.
const TASK_MINUTES_LIMIT = 366 * 24 * 60;
/** Minutes mesurées par l’imprimante : 0 est valable ; absent, négatif (-1 du Cloud), non fini ou aberrant reste inconnu. */
function taskMinutes(value) {
  if (value == null || value === '') return null;
  const minutes = Number(value);
  return Number.isFinite(minutes) && minutes >= 0 && minutes <= TASK_MINUTES_LIMIT ? minutes : null;
}

/**
 * Durées de la tâche courante, calculées comme dans Slicer Next : total courant = écoulé + restant.
 * L’estimation du fichier n’entre jamais dans ce total ; un compteur absent laisse le total inconnu.
 * La fin part de l’heure du relevé, pas de l’heure d’affichage : un rafraîchissement sans nouveau compteur ne la décale pas.
 * Pas de fin en pause (la reprise n’est pas connue), hors ligne ou après la tâche ; après la tâche, seul l’écoulé reste.
 */
export function taskTimes(snapshot) {
  const printer = snapshot?.printer;
  const online = snapshot?.ok !== false && printer?.printer_online === true;
  const active = online && !!(printer.job_in_progress || printer.job_is_paused || printer.stored_print_preparing);
  const remaining = active ? taskMinutes(printer.job_time_remaining) : null;
  const elapsed = taskMinutes(printer?.job_time_elapsed);
  const total = remaining == null || elapsed == null ? null : taskMinutes(elapsed + remaining);
  const observedAt = [snapshot?.updated_at, snapshot?.mqtt_updated_at].filter(Boolean).sort().at(-1);
  const reportedAt = Date.parse(observedAt ?? '');
  const running = active && printer.job_state === 'printing' && !printer.job_is_paused;
  const finishAt = running && remaining != null && Number.isFinite(reportedAt) ? reportedAt + remaining * 60_000 : null;
  return { active, remaining, elapsed, total, finishAt, observedAt };
}

/** Lignes de durée communes à l’Accueil, à l’onglet Imprimante et au détail de tâche. */
export function taskTimeRows(times) {
  if (!times.active) return [['Temps écoulé', mins(times.elapsed)]];
  return [times.total == null ? ['Temps restant', mins(times.remaining)]
    : ['Restant / total', `${mins(times.remaining)} / ${mins(times.total)}`]];
}

/**
 * Heure de fin dans le fuseau de l’atelier, avec le jour quand elle ne tombe pas le jour du relevé.
 * Au-delà de six jours, le jour de la semaine serait ambigu : la date le remplace.
 */
export function finishClock(times) {
  if (times.finishAt == null) return '';
  return dayClock(times.finishAt, Date.parse(times.observedAt));
}

/** Heure d’un instant (millisecondes) par rapport à un jour de référence, selon la règle de `finishClock`. */
export function dayClock(stamp, reference) {
  const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone });
  const clock = { hour: '2-digit', minute: '2-digit', timeZone };
  const options = day.format(stamp) === day.format(reference) ? { timeStyle: 'short', timeZone }
    : Math.abs(stamp - reference) < 6 * 86_400_000 ? { weekday: 'short', ...clock }
      : { day: 'numeric', month: 'short', ...clock };
  return new Intl.DateTimeFormat(locale, options).format(stamp);
}

/** Affiche « Fin prévue » à partir des durées communes, ou masque la ligne quand aucune fin n’est prévisible. */
export function finishEstimate(id, times) {
  const element = $(id);
  const clock = finishClock(times);
  element.hidden = !clock;
  element.textContent = clock ? formatText('Fin prévue {0}', clock) : '';
}

const timelineIcons = {
  now: 'M12 12h.01m9 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  downloading: 'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4',
  checking: 'M9 12l2 2 4-4M5 4h14v16H5z',
  preheating: 'M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0zM12 10v7',
  leveling: 'M3 17h18M4 13l16-3M7 7h10',
  printing: 'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  paused: 'M9 5v14m6-14v14',
  resumed: 'M8 5l11 7-11 7z',
  finished: 'M4 12l5 5L20 6',
  failed: 'M6 6h12v12H6z',
  spool: 'M20 11a8 8 0 1 0-2 6m2-12v6h-6M12 10v4',
  filament_low: 'M12 4l9 16H3zM12 9v4m0 3v.2',
};

/** Le bouton et le texte de l’événement portent déjà le libellé du pictogramme. */
function timelineIcon(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  icon.setAttribute('class', 'ui-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('d', timelineIcons[kind]);
  icon.append(path);
  return icon;
}

const timelineLabels = {
  downloading: 'Téléchargement en cours', checking: 'Vérification…',
  preheating: 'Préchauffage', leveling: 'Mise à niveau du plateau',
  printing: 'Impression en cours', paused: 'En pause', resumed: 'Impression reprise',
  finished: 'Impression terminée', failed: 'Impression arrêtée', spool: 'Changement de bobine',
  filament_low: 'Filament bientôt épuisé',
};
const timelinePhases = {
  // Le nivellement a sa propre phase : regroupé avec le préchauffage, il disparaissait après lui.
  downloading: 'Préparation', checking: 'Préparation', preheating: 'Préchauffage', leveling: 'Mise à niveau du plateau',
  printing: 'Impression', resumed: 'Impression', paused: 'Pause',
};
const timelineEnds = new Set(['finished', 'failed']);

/** Nettoie les relevés : le micrologiciel annonce parfois « impression » une seconde avant le préchauffage. */
export function tidyTimeline(events = []) {
  const entries = events.filter(event => Object.hasOwn(timelineLabels, event.kind));
  const kept = entries.filter((event, index) => {
    const next = entries[index + 1];
    return !(event.kind === 'printing' && next && ['preheating', 'leveling'].includes(next.kind)
      && next.time - event.time <= 60);
  });
  // Après ce retrait, deux phases identiques peuvent se suivre : seule la première compte.
  return kept.filter((event, index) => {
    const previous = kept[index - 1];
    return !(previous && timelinePhases[event.kind] && timelinePhases[previous.kind] === timelinePhases[event.kind]
      && event.kind !== 'resumed');
  });
}

/** Découpe la chronologie en phases bornées par la phase suivante ou par la fin de l’impression. */
function timelineSegments(entries, now) {
  const bounds = entries.filter(event => timelinePhases[event.kind] || timelineEnds.has(event.kind));
  const open = bounds.length && !timelineEnds.has(bounds.at(-1).kind);
  return bounds.flatMap((event, index) => {
    if (!timelinePhases[event.kind]) return [];
    const end = bounds[index + 1]?.time ?? (open ? Math.max(event.time, now) : event.time);
    return [{event, phase: timelinePhases[event.kind], start: event.time, end}];
  });
}

/** Partage le libellé des relevés entre la carte et la chronologie détaillée. */
function timelineDetail(event) {
  if (event.kind === 'spool') return (event.slots || []).map(([box, slot]) =>
    formatText('ACE {0} · emplacement {1}', Number(box) + 1, slot)).join(', ');
  if (event.kind === 'filament_low') return (event.shortages || []).map(slot =>
    formatText('Emplacement {0}', slot)).join(', ');
  return '';
}

/** Pose les mêmes repères sur les deux frises ; seule leur configuration (clic) diffère. */
function timelineMarkers(markers, entries, clock, configure) {
  return entries.map((event, index) => {
    const marker = node('button');
    marker.type = 'button';
    marker.append(timelineIcon(event.kind));
    marker.dataset.kind = event.kind;
    marker.title = [clock.format(event.time * 1000), tr(timelineLabels[event.kind]), timelineDetail(event)].filter(Boolean).join(' · ');
    marker.setAttribute('aria-label', marker.title);
    configure(marker, index);
    marker.onkeydown = keyEvent => {
      const offset = {ArrowLeft:-1, ArrowRight:1}[keyEvent.key];
      const target = offset && markers.children[index + offset];
      if (target) {
        keyEvent.preventDefault();
        target.focus();
      }
    };
    return marker;
  });
}
/** Trace la frise de l’impression (carte Impression et accueil) ; chaque repère se lit dans son infobulle. */
export function printerChronology(printer, observedAt) {
  const entries = tidyTimeline(printer?.print_timeline ?? []).filter(event => Number.isFinite(event.time));
  const active = printer?.printer_online && (printer.job_in_progress || printer.job_is_paused || printer.stored_print_preparing);
  const markers = $('printer-task-markers');
  const rail = $('printer-task-timeline');
  const first = entries[0]?.time;
  const last = entries.at(-1)?.time;
  const now = active ? Date.parse(observedAt) / 1000 : NaN;
  const end = Number.isFinite(now) ? Math.max(last, now) : last;
  const span = end - first;
  const segments = timelineSegments(entries, end);
  // Sans aucune phase reçue (fin seule), la frise n’aurait rien à tracer.
  rail.hidden = !segments.length || (!active && !timelineEnds.has(entries.at(-1).kind));
  const clock = new Intl.DateTimeFormat(locale, {timeStyle:'short', timeZone});
  const position = time => span > 0 ? 100 * (time - first) / span : 0;
  const markersSignature = JSON.stringify(rail.hidden ? [] : entries);
  if (markers.dataset.events !== markersSignature) {
    markers.dataset.events = markersSignature;
    markers.replaceChildren(...(rail.hidden ? [] : timelineMarkers(markers, entries, clock, () => {})));
  }
  // L’accueil reprend la frise sous la caméra ; un repère y ouvre l’onglet Imprimante.
  const summaryRail = $('summary-timeline');
  const summaryMarkers = $('summary-timeline-markers');
  summaryRail.hidden = rail.hidden;
  $('summary-timeline-empty').hidden = !rail.hidden;
  if (summaryMarkers.dataset.events !== markersSignature) {
    summaryMarkers.dataset.events = markersSignature;
    summaryMarkers.replaceChildren(...(rail.hidden ? [] : timelineMarkers(summaryMarkers, entries, clock, marker => {
      marker.dataset.summaryOpen = 'overview';
    })));
  }
  if (!rail.hidden) {
    const signature = JSON.stringify([markersSignature, end]);
    for (const [band, bandMarkers] of [[rail, markers], [summaryRail, summaryMarkers]]) {
      if (band.dataset.events === signature) continue;
      band.dataset.events = signature;
      renderTimelineBand(band, segments, first, span, position, clock);
      placeTimelineMarkers(bandMarkers, entries.map(event => position(event.time)));
    }
  }
}

/**
 * Écarte les repères trop proches pour qu’aucun n’en cache un autre (#503) : des étapes à quelques secondes
 * d’intervalle tombaient sur le même pixel. L’ordre est gardé, la frise colorée reste à l’échelle.
 */
function spreadTimelineMarkers(markers) {
  const buttons = [...markers.children];
  const size = buttons[0]?.offsetWidth ?? 0;
  const track = markers.clientWidth - size;
  if (!buttons.length || track <= 0) return;
  const step = size + (parseFloat(getComputedStyle(markers).getPropertyValue('--atelier-hairline-gap')) || 0);
  const x = buttons.map(button => track * Number(button.dataset.position) / 100);
  for (let i = 1; i < x.length; i += 1) x[i] = Math.max(x[i], x[i - 1] + step);
  for (let i = x.length - 1; i >= 0; i -= 1) x[i] = Math.max(0, Math.min(x[i], i === x.length - 1 ? track : x[i + 1] - step));
  // Le style place le repère à « position × (largeur − repère) » : la position se donne donc sur cette piste.
  buttons.forEach((button, i) => button.style.setProperty('--timeline-position', 100 * x[i] / track + '%'));
}
const timelineMarkerSpacing = new ResizeObserver(records => records.forEach(record => spreadTimelineMarkers(record.target)));

/** Place les repères à l’heure de leur événement, puis les écarte s’ils se chevauchent. */
function placeTimelineMarkers(markers, positions) {
  [...markers.children].forEach((marker, index) => {
    marker.dataset.position = positions[index];
    marker.style.setProperty('--timeline-position', positions[index] + '%');
  });
  timelineMarkerSpacing.observe(markers);
  spreadTimelineMarkers(markers);
}

/** Partage les couleurs et les graduations entre l’impression et son historique. */
function renderTimelineBand(section, segments, first, span, position, clock) {
  const phases = section.querySelector('.timeline-phases');
  phases?.replaceChildren(...segments.map(segment => {
    const bar = node('span');
    bar.dataset.phase = segment.event.kind === 'resumed' ? 'printing' : segment.event.kind;
    bar.title = [tr(segment.phase), clock.format(segment.start * 1000), mins((segment.end - segment.start) / 60)].join(' · ');
    bar.style.setProperty('--timeline-start', position(segment.start) + '%');
    bar.style.setProperty('--timeline-width', Math.max(0, position(segment.end) - position(segment.start)) + '%');
    return bar;
  }));
  const axis = section.querySelector('.timeline-axis');
  axis?.replaceChildren(...(span > 0 ? [0, .25, .5, .75, 1] : [0]).map(ratio => {
    const tick = node('time', clock.format((first + ratio * span) * 1000));
    tick.style.setProperty('--timeline-position', ratio * 100 + '%');
    return tick;
  }));
  const legend = section.querySelector('.timeline-legend');
  legend?.replaceChildren(...[...new Set(segments.map(segment => segment.phase))].map(phase => {
    const item = node('span', tr(phase));
    item.dataset.phase = segments.find(segment => segment.phase === phase).event.kind.replace('resumed', 'printing');
    return item;
  }));
}

/** Regroupe les relevés par journée locale, avec une frise à l’échelle et des repères clavier sans débordement. */
export function printTimeline(id, events = []) {
  const section = $(id);
  const days = section.querySelector('.timeline-days');
  const entries = tidyTimeline(events);
  section.hidden = !entries.length;
  if (!entries.length) {
    section.classList.remove('single-day');
    const heading = $(id + '-date');
    if (heading) heading.textContent = '';
  }
  const summary = $(id + '-summary');
  if (summary) summary.hidden = section.hidden;
  const signature = JSON.stringify(entries);
  if (section.dataset.events === signature) return;
  section.dataset.events = signature;
  if (!entries.length) {
    for (const part of section.querySelectorAll('.timeline-phases, .timeline-axis, .timeline-legend, .timeline-markers, .timeline-days'))
      part.replaceChildren();
    return;
  }
  const segments = timelineSegments(entries, Date.now() / 1000);
  const first = entries[0]?.time;
  const last = Math.max(entries.at(-1)?.time ?? 0, segments.at(-1)?.end ?? 0);
  const span = last - first;
  const position = time => (span > 0 ? 100 * (time - first) / span : 50);
  const day = new Intl.DateTimeFormat(locale, {dateStyle:'full', timeZone});
  const clock = new Intl.DateTimeFormat(locale, {timeStyle:'short', timeZone});
  const full = new Intl.DateTimeFormat(locale, {dateStyle:'short', timeStyle:'short', timeZone});
  const durations = new Map(segments.map(segment => [segment.event, segment.end - segment.start]));
  if (summary) {
    const pauses = entries.filter(event => event.kind === 'paused').length;
    summary.textContent = [formatText('Durée {0}', mins(span / 60)), formatText('Pauses {0}', pauses)].join(' · ');
  }
  renderTimelineBand(section, segments, first, span, position, clock);
  const markers = section.querySelector('.timeline-markers');
  markers?.replaceChildren();
  days.replaceChildren();
  let previousDay, list;
  entries.forEach((event, index) => {
    const timestamp = event.time * 1000;
    const currentDay = day.format(timestamp);
    if (currentDay !== previousDay) {
      list = node('ol');
      days.append(node('p', currentDay, 'timeline-day'), list);
      previousDay = currentDay;
    }
    const label = tr(timelineLabels[event.kind]);
    const detail = timelineDetail(event);
    const time = node('time', clock.format(timestamp));
    time.dateTime = new Date(timestamp).toISOString();
    const pill = node('span', null, 'timeline-icon');
    pill.append(timelineIcon(event.kind));
    const text = node('span', null, 'timeline-text');
    text.append(node('b', label));
    if (detail) text.append(node('span', detail, 'muted'));
    const when = node('span', null, 'timeline-when');
    when.append(time);
    const duration = durations.get(event);
    if (duration >= 60) when.append(node('span', mins(duration / 60), 'muted'));
    const item = node('li');
    item.dataset.kind = event.kind;
    item.append(pill, text, when);
    list.append(item);
    if (markers) {
      item.tabIndex = -1;
      const marker = node('button');
      marker.append(timelineIcon(event.kind));
      marker.type = 'button';
      marker.dataset.kind = event.kind;
      marker.title = [full.format(timestamp), label, detail].filter(Boolean).join(' · ');
      marker.setAttribute('aria-label', marker.title);
      marker.onclick = () => item.focus();
      marker.onkeydown = event => {
        const offset = {ArrowLeft:-1, ArrowRight:1}[event.key];
        if (offset && markers.children[index + offset]) {
          event.preventDefault();
          markers.children[index + offset].focus();
        }
      };
      markers.append(marker);
    }
  });
  if (markers) placeTimelineMarkers(markers, entries.map(event => position(event.time)));
  // Un seul jour : sa date rejoint le titre de la bande (refonte B) ; plusieurs jours gardent leurs intertitres.
  const headingDate = $(id + '-date');
  const dayLabels = days.querySelectorAll('.timeline-day');
  section.classList.toggle('single-day', !!headingDate && dayLabels.length === 1);
  if (headingDate) headingDate.textContent = dayLabels.length === 1 ? dayLabels[0].textContent : '';
}
/** Renvoie l’élément HTML par identifiant ; les contrôles de cette page partagent ce point d’accès. */
export const $ = (id) => document.getElementById(id);
/** Écrit du texte littéral et représente une valeur absente par un tiret. */
/** #502 : le Cloud ne met le reste des bobines à jour qu’en fin d’impression (remaining_percent_frozen). */
export const FROZEN_REMAINING = 'Reste mis à jour en fin d’impression';
/** Vrai si une bobine chargée du module montre un reste figé depuis le début de l’impression. */
export const remainingFrozen = (spools) => (spools || []).some(spool =>
  spool.spool_loaded !== false && spool.remaining_percent_frozen === true && Number.isFinite(spool.remaining_percent));
export const set = (id, value) => {
  $(id).textContent = value ?? '—';
};
/** Formate une valeur en français avec suffixe, en distinguant zéro d’une donnée absente. */
export const fmt = (v, suffix = '') =>
  v == null
    ? '—'
    : `${typeof v === 'number' ? v.toLocaleString(locale, { maximumFractionDigits: 1 }) : v}${tr(suffix)}`;
/** Garde les anciennes valeurs lisibles en indiquant leur provenance et leur âge.
 * Une valeur que le serveur ne sait pas dater s’affiche seule : le diagnostic Développeur garde
 * la distinction entre absence, zéro, âge inconnu et dernière valeur ancienne (#464). */
export function measurement(value, suffix, reading, unchanged = null) {
  const formatted = fmt(value, suffix);
  if (!reading) return formatted;
  if (reading.state === 'missing') return formatted === '—' ? tr('Non relevé') : formatted;
  const source = reading.source === 'mqtt' ? 'MQTT' : 'Cloud';
  if (reading.state === 'stale' && Number.isFinite(unchanged))
    return [formatted, source, formatText('inchangé depuis {0}', elapsed(unchanged))].join(' · ');
  const age = formatText('{0} s', reading.age_s);
  return [formatted, source + ' · ' + age, reading.state === 'stale' ? tr('Périmé') : null].filter(Boolean).join(' · ');
}
/**
 * Texte visible d’une cellule étroite : la valeur seule, sauf alerte « Périmé ». Une valeur ancienne
 * mais inchangée n’est pas une alerte : sa durée reste dans l’infobulle (`measurement`).
 */
export function measurementBrief(value, suffix, reading, unchanged = null) {
  if (reading?.state === 'missing') return measurement(value, suffix, reading);
  if (reading?.state === 'stale' && !Number.isFinite(unchanged)) return fmt(value, suffix) + ' · ' + tr('Périmé');
  return fmt(value, suffix);
}
/**
 * Durée sans changement de la valeur affichée, seulement quand le silence est normal : imprimante
 * en ligne, MQTT connecté et dernier relevé venu de MQTT, qui n’émet qu’aux changements (#464).
 * Une source Cloud en retard ou une déconnexion garde l’alerte « Périmé ».
 */
export function unchangedFor(printer, key, mqttConnected) {
  const reading = printer?.measurement_freshness?.[key];
  const seconds = printer?.measurement_unchanged_s?.[key];
  return reading?.state === 'stale' && reading.source === 'mqtt' && printer.printer_online === true
    && mqttConnected === true && Number.isFinite(seconds) ? seconds : null;
}
/** Durée écoulée lisible : secondes sous la minute, puis minutes et heures. */
export const elapsed = (seconds) => seconds < 60 ? formatText('{0} s', Math.max(0, Math.round(seconds))) : mins(seconds / 60);
/** Formate des minutes arrondies en durée lisible ; une valeur absente, négative ou illisible reste inconnue. */
export const mins = (v) => {
  // Anycubic envoie -1 pour « non communiqué » : l’afficher en « 0 min » ferait croire à une fin imminente.
  if (v == null || !(Number.isFinite(Number(v)) && Number(v) >= 0)) return '—';
  const n = Math.max(0, Math.round(v)),
    h = Math.floor(n / 60),
    m = n % 60;
  return h ? `${fmt(h)} h${m ? ' ' + fmt(m) + ' min' : ''}` : `${fmt(m)} min`;
};
/** Affiche le fuseau configuré pour garder historique et graphiques cohérents ; accepte les horodatages ISO et les secondes Unix du cloud. */
export const date = (v) =>
  v
    ? new Date(typeof v === 'number' && v > 1e9 && v < 1e11 ? v * 1000 : v).toLocaleString(locale, {
        timeZone,
      })
    : '—';
/** Crée un élément avec texte littéral afin de ne pas interpréter les noms cloud comme du HTML. */
export const node = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
/** Affiche un retour horodaté ; error distingue une erreur sans exposer de détails internes. */
export function message(text, error = false, success = false) {
  set(
    'message-text',
    text
      ? `${new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone })} — ${text}`
      : '',
  );
  const help = $('message-error-help');
  if (help) {
    help.hidden = true;
    help.onclick = null;
  }
  $('message').hidden = !text;
  $('message').classList.toggle('error', error);
  $('message').classList.toggle('success', success);
}
/** Renvoie une promesse booléenne ; un libellé destructif donne la priorité à l’annulation. */
export function confirmAction(question, destructiveLabel = '') {
  const {text, title, label, items = [], note} = typeof question === 'string' ? {text:question} : question;
  return new Promise((resolve) => {
    const d = $('confirm-dialog');
    const yes = $('confirm-yes'), no = $('confirm-no');
    set('confirm-title', title || tr('Confirmer'));
    set('confirm-text', text);
    set('confirm-yes', label || destructiveLabel || tr('Confirmer'));
    set('confirm-severity', tr(destructiveLabel ? 'Destructive' : 'Ordinaire'));
    const list = $('confirm-items');
    list.replaceChildren(...items.map(name => node('li', name)));
    list.hidden = !items.length;
    $('confirm-note').hidden = !note;
    set('confirm-note', note || '');
    d.dataset.severity = destructiveLabel ? 'destructive' : 'ordinary';
    yes.classList.toggle('primary', !destructiveLabel);
    yes.classList.toggle('danger', !!destructiveLabel);
    d.showModal();
    if (destructiveLabel) no.focus();
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const finish = (value) => {
      settle(value);
      d.close();
    };
    no.onclick = () => finish(false);
    yes.onclick = () => finish(true);
    d.oncancel = () => settle(false);
    d.onclose = () => settle(false);
  });
}

/** Renvoie le premier élément d’une liste ou la valeur scalaire, pour les paramètres de tranche multimatériaux. */
export function single(v) {
  return Array.isArray(v) ? v[0] : v;
}
/** Formate un paramètre scalaire ou son premier matériau, sans doubler une unité déjà présente. */
export function valueUnit(v, unit = '') {
  v = single(v);
  return v == null
    ? '—'
    : typeof v === 'number'
      ? v.toLocaleString(locale, { maximumFractionDigits: 3 }) + unit
      : String(v) + (unit && !String(v).includes(unit.trim()) ? unit : '');
}

/** Formate le quota en unités binaires, en préservant la distinction entre zéro et une donnée absente. */
export const bytes = (v) =>
  v == null
    ? '—'
    : Number(v) >= 1073741824
      ? (Number(v) / 1073741824).toLocaleString(locale, { maximumFractionDigits: 2 }) + tr(' Go')
      : Number(v) >= 1048576
        ? (Number(v) / 1048576).toLocaleString(locale, { maximumFractionDigits: 1 }) + tr(' Mo')
        : Number(v).toLocaleString(locale) + tr(' octets');
