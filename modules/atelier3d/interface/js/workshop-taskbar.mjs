import { $, date, dayClock, elapsed, fmt, formatText, mins, taskTimeRows, taskTimes, tr } from './workshop-ui.mjs';

/**
 * Barre de l’impression en cours, commune à toutes les sections (#544).
 * Ses boutons relaient ceux de la carte Imprimante : même confirmation, même
 * contrôle du projet et mêmes règles de disponibilité, sans second chemin d’envoi.
 */
const relays = [
  ['taskbar-details', 'task-details-open'],
  ['taskbar-pause', '[data-command="pause"]'],
  ['taskbar-resume', '[data-command="resume"]'],
  ['taskbar-cancel', '[data-command="cancel"]'],
];

const source = (selector) =>
  selector.startsWith('[') ? document.querySelector(selector) : $(selector);

/** Relie les boutons de la barre à leurs équivalents ; « Envoyer » ouvre seulement la section. */
export function bindTaskbar() {
  for (const [id, selector] of relays)
    $(id).onclick = () => source(selector)?.click();
  $('taskbar-upload').onclick = () =>
    document.querySelector('#atelier-tabs [data-tab="upload"]')?.click();
}

/** Déduit l’état affiché ; une tâche terminée reste visible tant que le cloud la décrit. */
function phase(p) {
  if (!p?.printer_online) return 'offline';
  if (p.job_is_paused) return 'paused';
  if (p.job_in_progress || p.stored_print_preparing) return 'running';
  if (p.job_name && ['finished', 'completed', 'failed'].includes(p.job_state)) return 'finished';
  return p.is_busy ? 'busy' : 'idle';
}

/** Étapes de la chronologie locale qui changent l’état de la tâche (#572). */
const timelineSteps = new Set(['downloading', 'checking', 'preheating', 'leveling', 'printing', 'resumed', 'paused', 'finished', 'failed']);

/** Dernière étape de la chronologie de la tâche en cours, relevée par l’atelier. */
function lastStep(p) {
  return (p?.print_timeline ?? [])
    .filter(event => timelineSteps.has(event.kind) && Number.isFinite(event.time))
    .sort((a, b) => a.time - b.time).at(-1);
}

/** Début de la pause en cours (millisecondes), si la chronologie l’a vue commencer. */
function pausedSince(p) {
  const step = lastStep(p);
  return step?.kind === 'paused' ? step.time * 1000 : null;
}

/**
 * Fin de la tâche (millisecondes) : d’abord la fin vue par l’atelier, sinon l’heure du Cloud.
 * Une heure du Cloud encore à venir est une estimation, pas une fin : elle est ignorée.
 */
function endedAt(p) {
  const step = lastStep(p);
  if (step && ['finished', 'failed'].includes(step.kind)) return step.time * 1000;
  const value = Number(p?.job_finished_at);
  const stamp = value > 1e9 && value < 1e11 ? value * 1000 : value >= 1e11 && value < 1e14 ? value : null;
  return stamp != null && stamp <= Date.now() + 60_000 ? stamp : null;
}

/** Âge de la dernière donnée reçue de l’imprimante (MQTT) ; le relevé Cloud continue même hors ligne. */
function lastData(snapshot) {
  const stamp = Date.parse(snapshot?.mqtt_updated_at ?? '');
  if (!Number.isFinite(stamp)) return '';
  const age = (Date.now() - stamp) / 1000;
  return age < 86_400 ? formatText('dernière donnée il y a {0}', elapsed(age))
    : formatText('dernière donnée le {0}', date(snapshot.mqtt_updated_at));
}

/** Affiche un couple libellé / valeur dans la liste des mesures. */
function measure(label, value) {
  const item = document.createElement('div');
  const term = document.createElement('dt');
  const data = document.createElement('dd');
  term.textContent = tr(label);
  data.textContent = value;
  item.append(term, data);
  return item;
}

/**
 * Met à jour la barre depuis le relevé ; une imprimante absente vaut hors ligne.
 * Les durées viennent du calcul commun (restant / total courant), comme à l’Accueil et dans l’onglet Imprimante.
 */
export function renderTaskbar(snapshot) {
  const p = snapshot?.printer;
  const bar = $('taskbar');
  const state = phase(p);
  bar.dataset.state = state;
  const active = state === 'running' || state === 'paused';
  const named = active || state === 'finished';

  const label = {
    offline: tr('Hors ligne'),
    paused: tr('En pause'),
    running: p?.stored_print_preparing && !p.job_in_progress ? tr('Vérification…') : tr('Impression en cours'),
    finished: p?.job_state === 'failed' ? tr('Impression arrêtée') : tr('Impression terminée'),
    busy: tr('Imprimante occupée'),
    idle: tr('Disponible'),
  }[state];
  const status = $('taskbar-state');
  status.textContent = label;
  status.dataset.state = state;
  status.classList.toggle('offline', state === 'offline');

  $('taskbar-name').textContent = named
    ? p.job_name || tr('Impression en cours')
    : state === 'offline' ? tr('L’imprimante est hors ligne.') : tr('Aucune impression en cours');
  const layer = Number.isInteger(p?.job_current_layer) && p.job_current_layer > 0
    ? formatText('Couche {0}', `${p.job_current_layer} / ${p.job_total_layers ?? '—'}`)
    : '';
  const detail = state === 'offline' ? lastData(snapshot) : named ? layer : '';
  $('taskbar-detail').textContent = detail ? ' · ' + detail : '';

  const progress = named && p.job_progress != null;
  $('taskbar-bar').hidden = !progress;
  $('taskbar-percent').hidden = !progress;
  if (progress) {
    $('taskbar-bar').value = state === 'finished' && p.job_state !== 'failed' ? 100 : p.job_progress;
    $('taskbar-percent').textContent = fmt($('taskbar-bar').value, ' %');
  }

  const preview = $('job-preview');
  const thumbnail = $('taskbar-preview');
  const showPreview = named && preview && !preview.hidden && preview.src;
  thumbnail.hidden = !showPreview;
  if (showPreview && thumbnail.src !== preview.src) thumbnail.src = preview.src;

  // Hors ligne, une valeur ancienne serait lue comme actuelle : on affiche un tiret.
  const temperature = (key) => (state === 'offline' ? '—' : fmt(p?.[key], ' °C'));
  const rows = [];
  const paused = state === 'paused' ? pausedSince(p) : null;
  if (paused != null) rows.push(measure('En pause depuis', dayClock(paused, Date.now())));
  else if (active) rows.push(...taskTimeRows(taskTimes(snapshot)).map(([label, value]) => measure(label, value)));
  if (state === 'finished') {
    const end = endedAt(p);
    if (end != null) rows.push(measure(p.job_state === 'failed' ? 'Arrêtée à' : 'Terminée à', dayClock(end, Date.now())));
    // Le Cloud envoie 0 ou -1 quand il ne connaît pas la durée : rien plutôt qu’une durée fausse.
    if (Number(p.job_time_elapsed) > 0) rows.push(measure('Durée', mins(p.job_time_elapsed)));
  }
  rows.push(measure('Buse', temperature('curr_nozzle_temp')), measure('Plateau', temperature('curr_hotbed_temp')));
  $('taskbar-measures').replaceChildren(...rows);
  if (!active) $('taskbar-finish').hidden = true;

  for (const [id, selector] of relays) {
    const button = $(id);
    const origin = source(selector);
    const shown = {
      'taskbar-details': named,
      'taskbar-pause': state === 'running',
      'taskbar-resume': state === 'paused',
      'taskbar-cancel': active,
    }[id];
    button.hidden = !shown;
    button.disabled = !origin || origin.disabled;
  }
  $('taskbar-upload').hidden = state !== 'idle';
}
