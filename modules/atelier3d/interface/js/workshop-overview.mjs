import { circulationPercent } from './workshop-current-controls.mjs';
import {
  $,
  fmt,
  formatText,
  locale,
  measurement,
  measurementBrief,
  node,
  set,
  taskTimeRows,
  taskTimes,
  timeZone,
  tr,
  unchangedFor,
} from './workshop-ui.mjs';
import { fillNotes } from './workshop-release-notes.mjs';
import { workshopState } from './workshop-state.mjs';

export let previewJob = null;

/** Remplit une liste descriptive par textContent pour que les valeurs cloud restent du texte. */
export function definition(target, values) {
  const dl = $(target);
  dl.replaceChildren(
    ...values.map(([label, value]) => {
      const div = node('div');
      const title = node('dt', tr(label));
      if (['temperatures', 'details', 'ace-stats', 'task-file', 'task-parameters'].includes(target))
        decorateMetric(title, metricIcons[label]);
      div.append(title, node('dd', value));
      return div;
    }),
  );
}
const metricPaths = {
  nozzle: 'M6 3h12v6l-6 5-6-5zM12 14v4m-6 3h12',
  bed: 'M3 13h18v4H3zM6 17v4m12-4v4M8 9V5m4 4V3m4 6V5',
  ace: 'M3 6h18v12H3zM6 10h12m-12 4h2m2 0h2m2 0h2m2 0h2',
  light: 'M8 18h8m-6 3h4M9 15c0-3-3-3-3-7a6 6 0 0 1 12 0c0 4-3 4-3 7z',
  fan: 'M12 12c-3-2-7-1-7 2 0 2 4 3 7-2 3 2 7 1 7-2 0-2-4-3-7 2 1 3 0 6-2 6',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 15l3-4',
  model: 'M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4m-8 4v10',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l4 2',
  settings: 'M4 7h16M4 17h16M8 5v4m8 6v4',
  layers: 'M3 8l9-4 9 4-9 4zM3 12l9 4 9-4m-18 4 9 4 9-4',
  thermometer: 'M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0zM12 9v8',
  drop: 'M12 3c-3 4-6 7-6 11a6 6 0 1 0 12 0c0-4-3-7-6-11z',
  relay: 'M6 8h12a4 4 0 0 1 0 8H6a4 4 0 0 1 0-8zm1 2v4',
};
const metricIcons = {
  Dimensions: 'model',
  Couches: 'layers',
  'Temps estimé': 'clock',
  'Filament estimé': 'ace',
  'Hauteur de couche': 'layers',
  Remplissage: 'settings',
  Supports: 'layers',
  'Adhérence au plateau': 'bed',
  Buse: 'nozzle',
  Plateau: 'bed',
  'Ventilation maximale': 'fan',
  Rétraction: 'relay',
  Parois: 'model',
  'Largeur de paroi': 'model',
  'Vitesse de paroi externe': 'gauge',
  Déplacements: 'gauge',
  'Buse actuelle / cible': 'nozzle',
  'Plateau actuel / cible': 'bed',
  'Ventilation pièce': 'fan',
  'Ventilation auxiliaire': 'fan',
  Circulation: 'fan',
  Modèle: 'model',
  Micrologiciel: 'settings',
  'Temps total': 'clock',
  'Nombre d’impressions': 'layers',
  'Filament utilisé': 'ace',
  'Fin estimée': 'clock',
  'Épaisseur de couche': 'layers',
  'Mode de vitesse': 'gauge',
  Vitesse: 'gauge',
  Température: 'thermometer',
  Humidité: 'drop',
  'Relais automatique': 'relay',
};
/** Les pictogrammes décorent les libellés et gardent les mesures textuelles. */
function decorateMetric(label, icon) {
  if (!icon) return;
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg'),
    path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'metric-icon');
  path.setAttribute('d', metricPaths[icon]);
  svg.append(path);
  label.prepend(svg);
}
for (const title of document.querySelectorAll('[data-metric-icon]'))
  decorateMetric(title, title.dataset.metricIcon);
/** Garde le texte de statut et la couleur synchronisés avec la dernière mesure. */
export function statusBadge(id, text, active) {
  const badge = $(id);
  if (badge.textContent !== text) badge.textContent = text;
  badge.classList.toggle('inactive', active === false);
  badge.classList.toggle('offline', active == null);
}
const hardwareIcons = '/imprimante-api/ui/icons/';
const printerIllustrations = new Map([
  ['kobra 1', 'kobra-1.svg'],
  ['kobra 1 plus', 'kobra-1-plus.svg'],
  ['kobra 1 max', 'kobra-1-max.svg'],
  ['kobra 2', 'kobra-2.svg'],
  ['kobra 2 neo', 'kobra-2-neo.svg'],
  ['kobra 2 pro', 'kobra-2-pro.svg'],
  ['kobra 2 plus', 'kobra-2-plus.svg'],
  ['kobra 2 max', 'kobra-2-max.svg'],
  ['kobra 3 v2', 'kobra-3-v2.svg'],
  ['kobra 3 max', 'kobra-3-max.svg'],
  ['kobra 3 max v2', 'kobra-3-max-v2.svg'],
  ['kobra 4', 'kobra-4.svg'],
  ['kobra s1 max', 'kobra-s1-max.svg'],
  ['kobra s1', 'kobra-s1.svg'],
  ['kobra s1 combo', 'kobra-s1.svg'],
  ['kobra 3', 'kobra-3.svg'],
  ['kobra 3 combo', 'kobra-3.svg'],
  ['kobra x', 'kobra-x.svg'],
  ['kobra x combo', 'kobra-x.svg'],
]);
/** Les illustrations suivent le modèle constructeur et la génération explicitement rapportée. */
function renderHardware(printer) {
  const model = printer.machine_name || printer.name || tr('Imprimante');
  const box = printer.boxes?.[0];
  const generation = box?.model;
  const aceName = box ? generation || tr('Module ACE') : tr('Aucun module ACE');
  const setImage = (id, source, fallback) => {
    const image = $(id);
    if (image.dataset.illustration === source) return;
    image.dataset.illustration = source;
    image.onerror = fallback ? () => {
      image.onerror = null;
      image.src = hardwareIcons + fallback;
    } : null;
    image.src = hardwareIcons + source;
  };
  const printerName = printer.name || model;
  const accessories = [printerName !== model ? model : '', box ? aceName : ''].filter(Boolean);
  set('printer-model', printerName);
  set('printer-accessory', accessories.join(' · '));
  $('printer-accessory').hidden = accessories.length === 0;
  const modelKey = String(printer.machine_name || '')
    .trim()
    .toLowerCase()
    .replace(/^anycubic\s+/, '')
    .replace(/\s+/g, ' ');
  const illustration = printerIllustrations.get(modelKey);
  const s1Combo = illustration === 'kobra-s1.svg' && generation === 'ACE 2 Pro';
  const printerImage = s1Combo ? 'kobra-s1-ace2pro.png' : illustration || 'printer.svg';
  const printerFallback = s1Combo ? illustration : illustration ? 'printer.svg' : null;
  setImage('printer-illustration', printerImage, printerFallback);
  $('controls-s1-diagram').toggleAttribute('hidden', illustration !== 'kobra-s1.svg');
  $('controls-illustration').hidden = illustration === 'kobra-s1.svg';
  if (illustration !== 'kobra-s1.svg') setImage('controls-illustration', printerImage, printerFallback);
  set('ace-model', aceName);
  set('firmware-printer-model', model);
  set('firmware-ace-model', aceName);

}

/** Affiche l’état courant et charge l’aperçu du projet actif. */
export function createOverview(request) {
  /** Réessaie un aperçu indisponible avec un délai borné et ignore les réponses d’un ancien projet. */
  function renderJobPreview(printer) {
    const key = printer.job_name && JSON.stringify([workshopState.selectedPrinter, printer.command_project, printer.job_name]);
    const image = $('job-preview'), status = $('job-preview-state');
    const showStatus = (state, text) => {
      status.dataset.previewState = state;
      status.textContent = tr(text);
      status.hidden = false;
      if (state === 'loading') status.setAttribute('aria-busy', 'true');
      else status.removeAttribute('aria-busy');
    };
    if (!key || previewJob?.key !== key) {
      image.hidden = true;
      image.onerror = image.onload = null;
      status.hidden = true;
      status.removeAttribute('aria-busy');
      delete status.dataset.previewState;
      previewJob = key ? { key, attempts: 0, next: 0, pending: false, done: false } : null;
    }
    const current = previewJob;
    if (!current) return;
    if (current.done) return;
    if (current.attempts >= 6) {
      if (image.hidden) showStatus('unavailable', 'Aperçu indisponible');
      return;
    }
    if (current.pending || Date.now() < current.next) return;
    current.attempts++;
    current.pending = true;
    showStatus('loading', 'Chargement de l’aperçu…');
    request('/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'active', project_key: printer.command_project }),
    })
      .then((result) => {
        if (previewJob === current && result.image) {
          image.onerror = () => {
            if (previewJob !== current) return;
            showStatus('unavailable', 'Aperçu indisponible');
          };
          image.onload = () => {
            if (previewJob !== current) return;
            image.hidden = false;
            status.hidden = true;
            status.removeAttribute('aria-busy');
          };
          // La réponse Cloud fournit une URL. Le navigateur doit encore charger l’image.
          current.done = true;
          image.src = result.image;
        }
      })
      .catch(() => {})
      .finally(() => {
        current.pending = false;
        current.next = Date.now() + Math.min(30000, current.attempts * 5000);
        if (previewJob === current && !current.done) {
          if (current.attempts >= 6) showStatus('unavailable', 'Aperçu indisponible');
          else showStatus('waiting', 'Aperçu en attente');
        }
      });
  }
  /** Affiche l’état courant et autorise les commandes selon le projet, sans assimiler l’absence de données à un succès. */
  function renderOverview(p) {
    renderHardware(p);
    renderJobPreview(p);
    const active = p.printer_online && (p.job_in_progress || p.job_is_paused || p.stored_print_preparing);
    $('job-name').closest('.printer-task-body').classList.toggle('has-active-job', Boolean(active));
    const state = !p.printer_online
      ? tr('Hors ligne')
      : p.job_is_paused
        ? tr('En pause')
        : p.stored_print_preparing
          ? tr('Vérification…')
          : p.job_in_progress
          ? tr('Impression en cours')
          : p.is_busy ? tr('Imprimante occupée') : tr('Disponible');
    set('printer-status', state);
    $('printer-status').classList.toggle('offline', !p.printer_online);
    $('printer-status').dataset.state = p.job_is_paused ? 'paused' : p.is_busy ? 'running' : '';
    $('job-name').dataset.tooltip = p.job_name || tr('Imprimante prête');
    set(
      'job-name',
      p.job_name ||
        (!p.printer_online
          ? tr('L’imprimante est hors ligne.')
          : p.is_busy
            ? state
            : tr('Prête pour la prochaine création.')),
    );
    set(
      'job-state',
      p.job_name
        ? {
            printing: tr('Impression en cours'),
            checking: tr('Vérification…'),
            leveling: tr('Mise à niveau du plateau'),
            preheating: tr('Préchauffage'),
            paused: tr('Impression en pause'),
            finished: tr('Impression terminée'),
            failed: tr('Impression arrêtée'),
            completed: tr('Impression terminée'),
          }[p.job_state] || fmt(p.job_state)
        : p.is_busy
          ? tr('Le cloud n’a pas encore fourni le projet.')
          : tr('Aucune impression en cours.'),
    );
    $('job-state').hidden = !active && $('job-state').textContent === state;
    const layers = p.job_current_layer == null ? '—' : `${p.job_current_layer} / ${p.job_total_layers ?? '—'}`;
    $('job-layer').hidden = !active || !Number.isInteger(p.job_current_layer) || p.job_current_layer < 1;
    set('job-layer', formatText('Couche {0}', layers));
    $('job-progress-wrap').hidden = p.job_progress == null;
    if (p.job_progress != null) {
      $('job-progress').value = p.job_progress;
      set('job-progress-text', fmt(p.job_progress, ' %'));
    }
    // Après la tâche, l’ancien restant disparaît : seul l’écoulé reste, avec les couches.
    const times = taskTimeRows(taskTimes({ printer: p }));
    definition('job-stats', active ? times : [...times, ['Couches', layers]]);
    const connected = workshopState.snapshot?.mqtt_connected;
    for (const [id, key] of [
      ['printer-nozzle-current', 'curr_nozzle_temp'], ['printer-nozzle-target', 'target_nozzle_temp'],
      ['printer-bed-current', 'curr_hotbed_temp'], ['printer-bed-target', 'target_hotbed_temp'],
    ]) {
      const value = p[key];
      const el = $(id);
      const reading = p.measurement_freshness?.[key], unchanged = unchangedFor(p, key, connected);
      const summary = measurement(value, ' °C', reading, unchanged);
      set(id, measurementBrief(value, ' °C', reading, unchanged));
      el.dataset.stale = String(reading?.state === 'stale' && unchanged === null);
      el.title = summary;
      el.setAttribute('aria-label', summary);
    }
    for (const [id, key, value] of [
      ['printer-part-fan-current', 'fan_speed_pct', p.fan_speed_pct],
      ['printer-aux-fan-current', 'aux_fan_speed_pct', p.aux_fan_speed_pct],
      ['printer-circulation-current', 'box_fan_level', circulationPercent(p.box_fan_level)],
    ]) set(id, measurement(value, ' %', p.measurement_freshness?.[key], unchangedFor(p, key, connected)));
    renderCounters(p);
    for (const action of ['pause', 'resume', 'cancel'])
      document.querySelector(`[data-command="${action}"]`).disabled =
        !(p.job_in_progress || (action === 'cancel' && p.stored_print_preparing)) ||
        !p.command_project ||
        (action === 'pause' && p.job_is_paused) ||
        (action === 'resume' && !p.job_is_paused);
    renderFirmware(p);
    if (!$('rename-form').dataset.loaded) {
      $('rename-form').elements.name.value = p.name || '';
      $('rename-form').elements.name.dataset.tooltip = p.name || '';
      $('rename-form').dataset.loaded = 'yes';
    }

  }
  /** Distingue une valeur inconnue d’une valeur nulle et dit d’où vient le nombre d’impressions (#490). */
  function renderCounters(p) {
    const stats = p.statistics;
    const known = (value, text) => stats ? (value == null ? tr('Inconnu') : text) : '—';
    const material = typeof stats?.material_kg === 'number'
      ? stats.material_kg.toLocaleString(locale, { maximumFractionDigits: 2 }) + ' kg'
      : known(stats?.material, String(stats?.material).replace(
        /([0-9.]+)\s*(kg|g)$/,
        (_, n, u) => Number(n).toLocaleString(locale, { maximumFractionDigits: 2 }) + ' ' + u,
      ));
    definition('details', [
      ['Modèle', p.machine_name || '—'],
      ['Micrologiciel', fmt(p.firmware)],
      ['Temps total', known(stats?.hours, fmt(stats?.hours, ' h'))],
      ['Filament utilisé', material],
      ['Impressions', known(stats?.print_count, fmt(stats?.print_count))],
    ]);
    const source = {
      device_detail: 'D’après le détail de l’imprimante',
      cloud_summary: 'D’après le résumé du Cloud',
    }[stats?.print_count_source];
    const count = $('details').lastElementChild.querySelector('dd');
    if (source && stats.print_count != null) count.title = tr(source);
  }
  /** Affiche les versions et leurs notes, et prépare le texte de confirmation. */
  function renderFirmware(p) {
    const printerButton = document.querySelector('[data-command=firmware]'),
      aceButton = document.querySelector('[data-command=ace-firmware]'),
      ace = p.ace_updates?.[0];
    for (const [id, current, target, available, currentNotes] of [
      ['printer', p.firmware, p.firmware_available, p.firmware_update_available, p.firmware_current_notes],
      ['ace', ace?.current ?? p.multi_color_box_fw_version, ace?.target, ace?.available, ace?.current_notes],
    ]) {
      // Le numéro de la version installée ouvre ses notes ; « Mettre à jour » montre celles de la version proposée.
      const open = $(`firmware-${id}-version-open`);
      const hasVersion = current != null && current !== '';
      open.disabled = !hasVersion;
      set(`firmware-${id}-version-open`, fmt(current));
      set(`firmware-${id}-version-label`, available === true ? '' : tr('Version'));
      set(`firmware-${id}-version-target`, available === true ? '→ ' + fmt(target) : '');
      open.onclick = () => {
        const model = id === 'printer' ? p.machine_name : p.boxes?.[0]?.model;
        set('firmware-notes-title', model ? formatText('Nouveautés · {0}', model) : tr('Nouveautés'));
        set('firmware-notes-version', fmt(current));
        fillNotes('firmware-notes', currentNotes, locale, timeZone);
        $('firmware-notes-dialog').showModal();
      };
    }
    printerButton.dataset.confirm = formatText(
      tr(
        'Installer la version {0} sur l’imprimante ? Ne coupez pas son alimentation pendant la mise à jour.',
      ),
      p.firmware_available || '—',
    );
    aceButton.dataset.confirm = formatText(
      tr(
        'Installer la version {0} sur le module ACE ? Ne coupez pas son alimentation pendant la mise à jour.',
      ),
      ace?.target || '—',
    );
  }

  return { renderOverview };
}
