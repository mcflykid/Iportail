import { $, formatText, locale, mins, node, set, timeZone, tr } from './workshop-ui.mjs';
import { workshopState } from './workshop-state.mjs';

/** Lignes affichées dans la page pour tenir en 1366 × 768 ; l’en-tête donne le total, la fenêtre la liste complète. */
const QUEUE_ROWS = 2, MAINTENANCE_ROWS = 3;

// Comme le diagnostic Cloud, le relevé expire après un cycle de 60 s et 30 s de marge.
const CLOUD_READING_MAX_AGE_MS = 90_000;

/** Partage l’échéance du relevé entre la carte et les confirmations de mise à jour. */
function firmwareFreshness(snapshot) {
  const stamp = snapshot?.updated_at;
  const reading = new Date(typeof stamp === 'number' ? stamp * 1000 : Date.parse(stamp));
  const readAt = reading.getTime();
  if (!Number.isFinite(readAt)) return {warning: tr('Information non actualisée'), recheckIn: null};
  if (snapshot.ok === true) {
    // La démonstration conserve la même heure fictive pendant toute sa session.
    if (snapshot.demo === true) return {warning: null, recheckIn: null};
    const recheckIn = readAt + CLOUD_READING_MAX_AGE_MS + 1 - Date.now();
    if (recheckIn > 0) return {warning: null, recheckIn};
  }
  const hour = reading.toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone});
  return {warning: formatText('Information non actualisée depuis {0}', hour), recheckIn: null};
}

/** Seule la dernière lecture Cloud peut confirmer les versions, même si MQTT répond. */
export function staleFirmwareLabel(snapshot) {
  return firmwareFreshness(snapshot).warning;
}

/** Une installation en cours prime sur la disponibilité d’une version. */
function firmwareState(updating, available) {
  if (updating === true) return 'running';
  if (available === true) return 'available';
  return available === false ? 'normal' : 'unknown';
}

/** L’installation exige un relevé actuel, une machine libre et une version proposée. */
function renderFirmwareActions(printer, ace, stale) {
  const printerButton = document.querySelector('[data-command=firmware]');
  const aceButton = document.querySelector('[data-command=ace-firmware]');
  const idle = !!printer?.printer_online && !!printer.is_available && !printer.job_in_progress &&
    printer.firmware_updating !== true && !printer.ace_updates?.some(entry => entry.updating === true);
  const blocked = stale ?? (idle ? null : tr('Imprimante occupée ou hors ligne.'));
  const printerUpdate = printer?.firmware_update_available === true;
  const aceUpdate = ace?.available === true;
  printerButton.disabled = blocked !== null || !printerUpdate;
  aceButton.disabled = blocked !== null || !aceUpdate;
  printerButton.title = blocked ?? (printerUpdate
    ? tr('Installer la version ') + printer.firmware_available
    : printer?.firmware_update_available === false
      ? tr('Aucune mise à jour proposée par Anycubic.')
      : tr('À vérifier'));
  aceButton.title = blocked ?? (aceUpdate
    ? tr('Installer la version ') + (ace.target || tr('proposée')) + ' sur le module ACE.'
    : ace
      ? ace.available === false
        ? tr('Aucune mise à jour proposée par Anycubic.')
        : tr('À vérifier')
      : tr('Version de l’ACE non reçue. Actualisez les informations.'));
}

/** Ligne compacte « libellé · explication · action » de la page Imprimante. */
function row(label, detail, note, action) {
  const item = node('li');
  const name = node('span');
  const title = node('span', label, 'printer-row-title');
  title.title = label;
  name.append(title);
  if (detail) name.append(node('small', detail, 'printer-limits'));
  item.append(name);
  if (note) item.append(note);
  if (action) item.append(action);
  return item;
}

/** Résumé des fichiers en file, des échéances d’entretien et de l’état des mises à jour (#546). */
export function createPrinterPanels({maintenance}) {
  let maintenanceTarget, maintenancePending = false;
  let firmwareExpiry;
  const firmwareNotice = node('span', null, 'atelier-status');
  firmwareNotice.dataset.state = 'warning';
  firmwareNotice.hidden = true;
  $('settings-updates-title').parentElement.append(firmwareNotice);

  /** Les premiers fichiers de la file, dans l’ordre de lancement. */
  function queue(items) {
    const rows = Array.isArray(items) ? items : [];
    set('printer-queue-summary', !rows.length ? '' : formatText(rows.length === 1 ? '{0} fichier' : '{0} fichiers', rows.length));
    $('printer-queue-empty').hidden = rows.length > 0;
    $('printer-queue-list').hidden = !rows.length;
    $('printer-queue-list').replaceChildren(...rows.slice(0, QUEUE_ROWS).map((entry, index) => {
      const materials = (entry.details?.filaments || []).map(filament => filament.material).filter(Boolean);
      const seconds = entry.details?.seconds;
      const detail = [[...new Set(materials)].join(', '), Number.isFinite(seconds) ? mins(seconds / 60) : '']
        .filter(Boolean).join(' · ');
      return row(entry.name, detail, null, index === 0 ? node('span', tr('Suivante'), 'atelier-count') : null);
    }));
  }

  /** Échéance lisible : dépassée, proche ou lointaine, dans l’unité de l’opération. */
  function due(item) {
    const [label, tone] = maintenance.state(item);
    if (!item.enabled || item.elapsed == null) return [tr(label), tone];
    const left = item.interval - item.elapsed;
    if (left < 0) return [formatText('Dépassé de {0}', maintenance.amount(-left, item.unit)), 'late'];
    if (left === 0) return [tr('À faire'), tone];
    return [formatText('Dans {0}', maintenance.amount(left, item.unit)), tone];
  }

  /** Les opérations les plus proches de leur échéance, avec « Fait » qui ouvre la saisie habituelle. */
  function renderMaintenance({items, hours, kg}) {
    const active = items.filter(item => item.enabled)
      .sort((a, b) => (b.elapsed ?? -1) / b.interval - (a.elapsed ?? -1) / a.interval);
    $('printer-maintenance-list').hidden = !active.length;
    $('printer-maintenance-state').hidden = active.length > 0;
    set('printer-maintenance-state', tr('Aucune opération suivie.'));
    $('printer-maintenance-list').replaceChildren(...active.slice(0, MAINTENANCE_ROWS).map(item => {
      const [text, tone] = due(item);
      const note = node('small', text, 'printer-limits printer-due');
      note.dataset.state = tone;
      const finish = node('button', tr('Fait'), 'atelier-control');
      finish.type = 'button';
      finish.disabled = item.unit === 'hours' ? hours == null : item.unit === 'kg' ? kg == null : false;
      finish.setAttribute('aria-label', formatText('Marquer « {0} » comme fait', tr(item.name)));
      finish.onclick = () => void maintenance.finish(item.id);
      // L’échéance passe sous le nom pour garder une ligne de 48 px dans une colonne étroite.
      const line = row(tr(item.name), '', null, finish);
      line.firstChild.append(note);
      return line;
    }));
  }

  /** Relit le registre local ; une erreur reste dans la carte sans bandeau. */
  async function refreshMaintenance() {
    const target = workshopState.selectedPrinter;
    if (maintenancePending || !target) return;
    maintenancePending = true;
    try {
      const result = await maintenance.peek(target);
      if (target !== workshopState.selectedPrinter) return;
      maintenanceTarget = target;
      renderMaintenance(result);
    } catch (error) {
      if (maintenanceTarget !== target) {
        $('printer-maintenance-list').hidden = true;
        $('printer-maintenance-state').hidden = false;
        set('printer-maintenance-state', error.message);
      }
    } finally {
      maintenancePending = false;
    }
  }

  /** Actualise la carte à chaque relevé et à son expiration, même si le serveur ne répond plus. */
  function hardware() {
    const snapshot = workshopState.snapshot;
    const printer = snapshot?.printer;
    const {warning: stale, recheckIn} = firmwareFreshness(snapshot);
    clearTimeout(firmwareExpiry);
    if (recheckIn !== null) firmwareExpiry = setTimeout(hardware, Math.min(recheckIn, 2 ** 31 - 1));
    const ace = printer?.ace_updates?.[0];
    const printerState = firmwareState(printer?.firmware_updating, printer?.firmware_update_available);
    const aceState = firmwareState(ace?.updating, ace?.available);
    const states = [printerState, aceState];
    const summary = states.includes('running') ? 'running'
      : states.includes('available') ? 'available' : printerState;
    renderFirmwareActions(printer, ace, stale);
    const labels = {
      running: 'Mise à jour en cours', available: 'Mise à jour disponible',
      normal: 'À jour', unknown: 'À vérifier',
    };
    const overviewStatus = $('printer-firmware-state');
    overviewStatus.dataset.state = stale ? 'warning' : summary;
    overviewStatus.textContent = stale ?? tr(labels[summary]);
    // Les deux lignes reposent sur la même lecture : l’heure tient dans l’en-tête commun.
    firmwareNotice.hidden = stale === null;
    firmwareNotice.textContent = stale ?? '';
    for (const [id, reportedState] of [
      ['firmware-printer-status', printerState],
      ['firmware-ace-status', aceState],
    ]) {
      const status = $(id);
      const state = stale ? 'unknown' : reportedState;
      const label = tr(labels[state]);
      status.dataset.state = state;
      status.title = label;
      status.querySelector('.firmware-status-label').textContent = label;
    }
  }

  return {queue, refreshMaintenance, hardware};
}
