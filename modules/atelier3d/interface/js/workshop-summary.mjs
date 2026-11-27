import { circulationPercent } from './workshop-current-controls.mjs';
import { spoolCatalogueColor } from './workshop-filament-profiles.mjs';
import {
  $, FROZEN_REMAINING, fmt, formatText, measurement, measurementBrief, mins, node, remainingFrozen, set, tr,
  unchangedFor,
} from './workshop-ui.mjs';

let lastSnapshot = null;
let queueCount = null;

/** Réunit la caméra, les mesures, les ACE et les points à surveiller à partir du relevé déjà chargé. */
export function renderSummary(snapshot) {
  lastSnapshot = snapshot;
  const printer = snapshot.printer;
  const online = !!(snapshot.ok && printer?.printer_online);
  renderMeasures(printer, snapshot.mqtt_connected);

  const boxes = printer?.boxes || [];
  set('summary-ace-status', tr(!boxes.length ? 'Aucun module ACE'
    : !online ? 'Hors ligne' : boxes.some(box => box.drying?.is_drying) ? 'Séchage en cours' : 'Disponible'));
  $('summary-ace-status').classList.toggle('offline', !online || !boxes.length);
  $('summary-ace-status').dataset.state = boxes.some(box => box.drying?.is_drying) ? 'running' : '';
  $('summary-ace-boxes').replaceChildren(...boxes.map(box => summaryAce(box, printer?.filament_shortfalls)));
  renderWatch();
}

/** La file d’attente est lue à part : son nombre rejoint la liste « À surveiller » sans attendre le relevé suivant. */
export function setQueueCount(count) {
  queueCount = Number.isInteger(count) && count >= 0 ? count : null;
  if (lastSnapshot) renderWatch();
}

/** Même lecture que l’onglet Imprimante : valeur visible, provenance et âge dans l’infobulle. */
function renderMeasures(printer, connected) {
  const freshness = printer?.measurement_freshness || {};
  for (const [id, key, value, suffix] of [
    ['summary-nozzle-current', 'curr_nozzle_temp', printer?.curr_nozzle_temp, ' °C'],
    ['summary-nozzle-target', 'target_nozzle_temp', printer?.target_nozzle_temp, ' °C'],
    ['summary-bed-current', 'curr_hotbed_temp', printer?.curr_hotbed_temp, ' °C'],
    ['summary-bed-target', 'target_hotbed_temp', printer?.target_hotbed_temp, ' °C'],
    ['summary-part-fan-current', 'fan_speed_pct', printer?.fan_speed_pct, ' %'],
    ['summary-aux-fan-current', 'aux_fan_speed_pct', printer?.aux_fan_speed_pct, ' %'],
    ['summary-circulation-current', 'box_fan_level', circulationPercent(printer?.box_fan_level), ' %'],
  ]) measureCell(id, value, suffix, freshness[key], unchangedFor(printer, key, connected));
  // L’en-tête rappelle l’âge du relevé de la buse, la mesure la plus suivie pendant une impression.
  const reading = freshness.curr_nozzle_temp;
  const age = $('summary-measures-age');
  age.hidden = !reading || reading.state === 'missing' || !Number.isFinite(reading.age_s);
  age.textContent = age.hidden ? '' : [reading.source === 'mqtt' ? 'MQTT' : 'Cloud', formatText('{0} s', reading.age_s),
    reading.state === 'stale' ? tr('Périmé') : null].filter(Boolean).join(' · ');
}

function measureCell(id, value, suffix, reading, unchanged) {
  const cell = $(id);
  const summary = measurement(value, suffix, reading, unchanged);
  set(id, measurementBrief(value, suffix, reading, unchanged));
  cell.dataset.stale = String(reading?.state === 'stale' && unchanged === null);
  if (summary === cell.textContent) {
    cell.removeAttribute('title');
    cell.removeAttribute('aria-label');
  } else {
    cell.title = summary;
    cell.setAttribute('aria-label', summary);
  }
}

/** Un libellé et sa valeur restent associés quand la grille se replie sur téléphone. */
function summaryValue(label, value) {
  const pair = node('div');
  pair.append(node('dt', tr(label)), node('dd', value));
  return pair;
}

/** Affiche un bloc compact par ACE : pastilles de couleur, reste, séchage et climat du module. */
function summaryAce(box, shortfalls = []) {
  const group = node('section', null, 'summary-ace-device');
  const heading = node('div', null, 'summary-ace-heading');
  const loaded = (box.spools || []).filter(spool => spool.spool_loaded === true).length;
  heading.append(node('h4', box.model || tr('Module ACE')),
    node('p', formatText(loaded === 1 ? '{0} bobine chargée' : '{0} bobines chargées', loaded), 'muted'));
  group.append(heading);
  const spools = node('ul', null, 'summary-spools');
  spools.setAttribute('aria-label', tr('Bobines'));
  for (const spool of box.spools || []) {
    const item = node('li');
    const swatch = spoolCatalogueColor(spool, 'summary-spool-color')?.swatch;
    const color = swatch ?? node('span', null, 'summary-spool-color');
    const reportedColor = Array.isArray(spool.color) && spool.color.length >= 3
      && spool.color.slice(0, 3).every(value => Number.isInteger(value) && value >= 0 && value <= 255);
    const known = Boolean(swatch) || reportedColor;
    const empty = spool.spool_loaded === false;
    if (!swatch) {
      color.setAttribute('aria-hidden', 'true');
      // Le Cloud peut conserver la couleur de la dernière bobine dans un emplacement vide.
      if (reportedColor && !empty) color.style.backgroundColor = `rgb(${spool.color.slice(0, 3).join(',')})`;
      color.dataset.color = empty ? 'empty' : known ? 'known' : 'unknown';
    }
    // L’emplacement reporté permet de retrouver la même bobine dans l’onglet ACE.
    const slot = spool.display_slot ?? spool.slot;
    const material = empty ? tr('Vide') : spool.material_type || tr('Non renseigné');
    const label = Number.isInteger(slot) && slot > 0 ? `${slot} · ${material}` : material;
    const engaged = Number.isInteger(box.loaded_slot) && box.loaded_slot >= 0
      && box.loaded_slot === (spool.local_slot ?? spool.slot) - 1;
    const text = node('span', label);
    if (engaged) {
      item.dataset.engaged = 'true';
      text.append(node('span', ' · ' + tr('Bobine engagée'), 'sr-only'));
    }
    if (!empty && !known) text.append(node('span', ' · ' + tr('Couleur inconnue'), 'sr-only'));
    item.title = [label, engaged ? tr('Bobine engagée') : '', !empty && !known ? tr('Couleur inconnue') : '']
      .filter(Boolean).join(' · ');
    item.append(color, text, node('strong', empty ? '—' : fmt(spool.remaining_percent, ' %')));
    spools.append(item);
  }
  if (spools.childElementCount) group.append(spools);
  if (remainingFrozen(box.spools)) group.append(node('p', tr(FROZEN_REMAINING), 'summary-remaining-note'));
  // Le manque de filament reste sous les pastilles, comme dans l’onglet ACE, pour désigner la bobine concernée.
  for (const shortfall of shortfalls.filter(entry => (box.spools || []).some(spool => (spool.display_slot ?? spool.slot) === entry.slot)))
    group.append(node('p', formatText('Emplacement {0} : environ {1} g restants pour {2} g estimés.',
      shortfall.slot, fmt(shortfall.grams), fmt(shortfall.needed)), 'filament-shortfall'));
  const dry = box.drying || {};
  const timed = dry.is_drying === true && Number.isFinite(dry.total_duration) && dry.total_duration > 0
    && Number.isFinite(dry.remaining_time);
  const climate = node('div', null, 'summary-ace-climate');
  const metrics = node('dl', null, 'atelier-measures');
  metrics.append(summaryValue('Humidité', fmt(box.humidity, ' %')), summaryValue('Température', fmt(box.temperature, ' °C')));
  climate.append(metrics);
  // Le séchage tient sur une ligne de texte pour garder la colonne visible en 1366 × 768.
  const state = timed
    ? [dry.target_temperature == null ? tr('Séchage en cours') : formatText('Séchage à {0}', fmt(dry.target_temperature, ' °C')),
      formatText('{0} restantes', mins(dry.remaining_time))].join(' · ')
    : tr(dry.is_drying === true ? 'Séchage en cours' : dry.is_drying === false ? 'Séchage inactif' : 'État du séchage inconnu');
  const drying = node('p', state, 'summary-ace-drying');
  if (timed) drying.dataset.state = 'running';
  climate.append(drying);
  group.append(climate);
  return group;
}

/** Liste courte des points qui demandent une action, chacun avec un bouton vers la bonne page. */
function renderWatch() {
  const printer = lastSnapshot?.printer;
  const items = [];
  if (printer?.maintenance_due)
    items.push({label: tr('Entretien'), detail: formatText('{0} à faire', printer.maintenance_due), action: 'maintenance', id: 'summary-maintenance-due'});
  if (queueCount)
    items.push({label: tr('File d’attente'), detail: formatText(queueCount === 1 ? '{0} fichier' : '{0} fichiers', queueCount), action: 'queue'});
  const list = $('summary-watch-list');
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.watch : null;
  list.replaceChildren(...items.map(item => {
    const row = node('li');
    const view = node('button', tr('Voir'), 'atelier-control');
    view.type = 'button';
    if (item.id) view.id = item.id;
    if (item.action) view.dataset.summaryAction = item.action;
    view.dataset.watch = item.action || item.label;
    view.setAttribute('aria-label', `${tr('Voir')} · ${item.label}`);
    row.append(node('span', item.label), node('span', item.detail, 'muted'), view);
    return row;
  }));
  list.hidden = !items.length;
  $('summary-watch-empty').hidden = items.length > 0;
  $('summary-watch-count').hidden = !items.length;
  set('summary-watch-count', items.length || '');
  if (focused) [...list.querySelectorAll('button')].find(button => button.dataset.watch === focused)?.focus();
}
