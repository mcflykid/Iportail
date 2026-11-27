import { $, confirmAction, fmt, formatText, set, tr } from './workshop-ui.mjs';
import { openErrorSheet } from './workshop-error-catalogue.mjs';
import { workshopState } from './workshop-state.mjs';

const temperatureNames = ['target_nozzle_temp', 'target_hotbed_temp'];
const fanNames = ['fan_speed_pct', 'aux_fan_speed_pct', 'box_fan_level'];
// Les coordonnées du schéma S1 reprennent celles de la maquette dans son repère 320 × 368.
const organPoints = {nozzle: [115, 102], part: [115, 81], auxiliary: [200, 140], circulation: [78, 175], bed: [160, 228]};
const svgNamespace = 'http://www.w3.org/2000/svg';

/** Valide le pourcentage Cloud de circulation, y compris les petites valeurs de 1 à 3. */
export function circulationPercent(level) {
  return Number.isInteger(level) && level >= 0 && level <= 100 ? level : null;
}

/** Dessine des repères propres à l’illustration, jusqu’au centre de chaque libellé. */
function connectOrgans(dialog, diagram, connectors) {
  const rect = connectors.getBoundingClientRect();
  if (!dialog.open || !rect.width || diagram.hasAttribute('hidden')) {
    connectors.replaceChildren();
    return;
  }
  const artwork = diagram.getBoundingClientRect();
  const view = diagram.viewBox.baseVal;
  const bendX = artwork.x + artwork.width * 260 / view.width - rect.x;
  const shapes = [];
  for (const [name, [left, top]] of Object.entries(organPoints)) {
    // Les repères déjà tracés portent aussi data-organ et précèdent les lignes du formulaire.
    const row = dialog.querySelector(`.current-control-row[data-organ="${name}"]`);
    const label = row.querySelector('label').getBoundingClientRect();
    const x = artwork.x + artwork.width * left / view.width - rect.x;
    const y = artwork.y + artwork.height * top / view.height - rect.y;
    const endX = label.x - rect.x;
    const endY = label.y + label.height / 2 - rect.y;
    const line = document.createElementNS(svgNamespace, 'polyline');
    line.setAttribute('points', `${x},${y} ${bendX},${endY} ${endX},${endY}`);
    line.dataset.organ = name;
    const point = document.createElementNS(svgNamespace, 'circle');
    point.setAttribute('cx', x);
    point.setAttribute('cy', y);
    point.setAttribute('r', '5');
    point.dataset.organ = name;
    shapes.push(line, point);
  }
  connectors.replaceChildren(...shapes);
}

/** Réutilise les commandes et la confirmation habituelles avec une seule vue d’atelier. */
export function createCurrentControls(command) {
  const dialog = $('controls-dialog'), form = $('settings-form');
  const diagram = $('controls-s1-diagram'), connectors = $('controls-connectors');
  const status = $('controls-machine-state'), light = $('control-light-state'), speed = $('speed-mode');
  let sequence = false;

  const redraw = () => connectOrgans(dialog, diagram, connectors);
  const resize = new ResizeObserver(redraw);
  resize.observe(form);
  resize.observe(diagram);

  /** Écrit un retour et propose la fiche d’erreur quand le serveur en désigne une. */
  function say(textId, helpId) {
    return (message, errorSheet) => {
      set(textId, message);
      $(helpId).hidden = !errorSheet;
      $(helpId).onclick = errorSheet ? () => openErrorSheet(errorSheet) : null;
    };
  }
  const feedback = say('control-feedback', 'control-error-help');
  // Page Imprimante : les mêmes réglages, un par ligne, avec la même confirmation (#546).
  const inline = $('printer-setpoints'), inlineSpeed = $('printer-speed');
  const inlineSay = say('printer-setpoints-feedback', 'printer-setpoints-error-help');
  const speedSay = say('printer-commands-feedback', 'printer-commands-error-help');

  function disable() {
    form.querySelectorAll('input,select,button').forEach(control => { control.disabled = true; });
    status.dataset.state = 'unknown';
    status.textContent = tr('État inconnu');
    light.dataset.state = 'unknown';
    light.textContent = tr('État inconnu');
    for (const id of ['control-light-on', 'control-light-off', 'printer-light-on', 'printer-light-off']) $(id).hidden = false;
    for (const control of [...inline.querySelectorAll('input,button'), inlineSpeed, $('printer-speed-apply')])
      control.disabled = true;
    $('printer-light-state').textContent = tr('État inconnu');
  }

  function render(printer) {
    const active = !!printer.job_in_progress;
    const online = workshopState.snapshot?.ok && printer.printer_online === true;
    status.dataset.state = online ? 'ready' : 'unknown';
    const idle = printer.is_available && !printer.is_busy;
    status.textContent = tr(!online ? 'Hors ligne' : active ? 'Impression en cours' : idle ? 'Au repos' : 'Imprimante occupée');
    for (const control of form.querySelectorAll('input,select,button[type=submit]'))
      control.disabled = !online;
    for (const control of inline.querySelectorAll('input,button[type=submit]'))
      control.disabled = !online;
    for (const id of ['control-error-help', 'printer-setpoints-error-help']) $(id).disabled = false;
    const limits = (active ? printer.print_limits : printer.idle_limits) || {};
    for (const [organ, measure, unit] of [
      ['nozzle', printer.curr_nozzle_temp, ' °C'],
      ['part', printer.fan_speed_pct, ' %'],
      ['auxiliary', printer.aux_fan_speed_pct, ' %'],
      ['circulation', circulationPercent(printer.box_fan_level), ' %'],
      ['bed', printer.curr_hotbed_temp, ' °C'],
    ]) {
      const input = $(`current-${organ}`);
      const pair = limits[input.name];
      const value = fmt(measure, unit);
      if (temperatureNames.includes(input.name)) {
        if (pair) input.max = pair[1];
        else input.removeAttribute('max');
      } else {
        // Bornes natives : le navigateur refuse l’envoi hors limites ; sans limite annoncée, 0 à 100 % (#528).
        input.min = pair ? pair[0] : 0;
        input.max = pair ? pair[1] : 100;
      }
      const field = $(`printer-set-${organ}`);
      field.min = input.min;
      if (input.hasAttribute('max')) field.max = input.max;
      else field.removeAttribute('max');
      const bound = unit.trim();
      set(`printer-set-${organ}-limits`, pair ? formatText('{0} à {1} {2}', pair[0], pair[1], bound)
        : temperatureNames.includes(input.name) ? tr('Limites inconnues') : formatText('{0} à {1} {2}', 0, 100, bound));
      set(`current-${organ}-reading`, pair
        ? formatText('Actuelle {0} · max {1}', value, fmt(pair[1], unit))
        : formatText('Actuelle {0}', value));
    }
    const modes = printer.speed_modes || [];
    const modeKey = JSON.stringify(modes);
    if (modeKey !== speed.dataset.values) {
      const previous = speed.value;
      speed.replaceChildren(new Option(tr('Inchangé'), ''), ...modes.map(mode => {
        const name = mode.description ?? mode.name ?? mode.label;
        const value = mode.mode ?? mode.value ?? mode.code ?? mode.id;
        return new Option(name === 'Quiet' ? tr('Silencieux') : name || String(value), value);
      }));
      speed.value = Array.from(speed.options).some(option => option.value === previous) ? previous : '';
      speed.dataset.values = modeKey;
      const kept = inlineSpeed.value;
      inlineSpeed.replaceChildren(...Array.from(speed.options, option => new Option(option.text, option.value)));
      inlineSpeed.value = Array.from(inlineSpeed.options).some(option => option.value === kept) ? kept : '';
    }
    // Le mode de vitesse ne s’applique qu’à une impression active, comme dans la fenêtre.
    inlineSpeed.disabled = $('printer-speed-apply').disabled = !online || !active || !modes.length;
    set('printer-speed-note', tr(modes.length ? 'pendant une impression' : 'non proposée par cette imprimante'));

    const enabled = printer.camera_light;
    light.dataset.state = enabled === true ? 'ready' : 'unknown';
    light.textContent = tr(enabled === true ? 'Allumé' : enabled === false ? 'Éteint' : 'État inconnu');
    $('printer-light-state').textContent = light.textContent;
    for (const [id, value] of [['control-light-on', true], ['control-light-off', false],
      ['printer-light-on', true], ['printer-light-off', false]]) {
      $(id).hidden = enabled === value;
      $(id).disabled = !online;
    }
  }

  $('controls-open').onclick = () => {
    form.reset();
    feedback('');
    dialog.showModal();
    redraw();
  };
  for (const [id, enabled, sayTo] of [['control-light-on', true, feedback], ['control-light-off', false, feedback],
    ['printer-light-on', true, inlineSay], ['printer-light-off', false, inlineSay]]) {
    $(id).onclick = () => command('light', {enabled, light_type: 3},
      tr(enabled ? 'Allumer l’éclairage de l’imprimante ?' : 'Éteindre l’éclairage de l’imprimante ?'), sayTo);
  }

  /** Valide puis envoie chaque réglage dans sa propre demande, après une seule confirmation. */
  async function apply(values, {label, open, say, done, setting}) {
    if (sequence) return;
    if (!workshopState.snapshot?.ok) return say(tr('État inconnu'));
    const snapshot = workshopState.snapshot;
    const target = workshopState.selectedPrinter;
    const active = !!snapshot?.printer?.job_in_progress;
    const project = snapshot?.printer?.command_project;
    if (!Object.keys(values).length) return say(tr('Aucun réglage fourni'));
    const limits = (active ? snapshot.printer.print_limits : snapshot.printer.idle_limits) || {};
    for (const name of temperatureNames) {
      if (!(name in values)) continue;
      if (!limits[name]) return say(tr('Limites de température indisponibles ou valeur hors limites.'));
      // Pas d’exception pour 0 : le serveur refuse toute consigne hors des limites annoncées (#449).
      const [minimum, maximum] = limits[name];
      if (+values[name] < minimum || +values[name] > maximum)
        return say(formatText('{0} : choisissez entre {1} et {2} °C.', label(name), minimum, maximum));
    }
    if (!active && 'print_speed_mode' in values)
      return say(tr('Le mode de vitesse nécessite une impression active.'));

    // Un seul réglage par ordre, comme l’atelier officiel : le serveur refuse les demandes groupées (#483).
    // Les températures partent en premier, comme avant le découpage par réglage.
    const order = [...temperatureNames, ...fanNames];
    const rank = key => (order.indexOf(key) + order.length + 1) % (order.length + 1);
    const groups = Object.entries(values).sort(([a], [b]) => rank(a) - rank(b)).map(([key, value]) =>
      [label(key), {[key]: value}]);
    sequence = true;
    try {
      // Depuis une ligne de la page, la confirmation nomme la consigne : une erreur de ligne se voit avant l’envoi.
      const question = setting
        ? formatText(active
          ? '{0} : {1}. Appliquer ce réglage à l’impression active ?'
          : '{0} : {1}. Appliquer ce réglage à l’imprimante au repos ? Vérifiez le plateau et les matériaux présents.',
        ...setting)
        : tr(active
          ? 'Appliquer ces réglages à l’impression active ?'
          : 'Appliquer ces réglages à l’imprimante au repos ? Vérifiez le plateau et les matériaux présents.');
      if (!await confirmAction(question)) return;
      for (const [name, entries] of groups) {
        const current = workshopState.snapshot?.printer;
        if (!open() || target !== workshopState.selectedPrinter || active !== !!current?.job_in_progress ||
            (active && project !== current?.command_project))
          return say(tr('La cible a changé : commande annulée.'));
        const result = await command(active ? 'settings' : 'idle-settings',
          active ? entries : {...entries, confirmed: true}, null, (message, sheet) =>
            say(`${name} · ${message}`, sheet));
        if (!result) return;
        done(entries);
      }
    } finally {
      sequence = false;
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries(Array.from(new FormData(form)).filter(([, value]) => value !== ''));
    const submitted = {...values};
    return apply(values, {
      label: key => form.elements[key].labels?.[0]?.textContent.trim() || key,
      open: () => dialog.open,
      say: feedback,
      done: entries => {
        for (const key of Object.keys(entries))
          if (form.elements[key].value === submitted[key]) form.elements[key].value = '';
      },
    });
  };

  const pageOpen = () => !$('tab-overview').hidden;
  /** Nom de la ligne, sans les bornes affichées en dessous. */
  const rowName = input => input.closest('tr')?.querySelector('th')?.firstChild?.textContent.trim() || input.name;
  /** Envoie un seul champ de la page et le vide s’il n’a pas changé entre-temps. */
  function applyOne(input, sayTo) {
    if (!input.value) return sayTo(tr('Aucun réglage fourni'));
    if (!input.reportValidity()) return;
    const value = input.value;
    sayTo('');
    const name = input === inlineSpeed ? tr('Vitesse') : rowName(input);
    const shown = input === inlineSpeed ? input.selectedOptions[0]?.textContent.trim() || value
      : `${value} ${temperatureNames.includes(input.name) ? '°C' : '%'}`;
    return apply({[input.name]: value}, {
      label: () => name,
      setting: [name, shown],
      open: pageOpen,
      say: sayTo,
      done: () => { if (input.value === value) input.value = ''; },
    });
  }
  inline.noValidate = true;
  inline.onsubmit = event => {
    event.preventDefault();
    // Entrée dans un champ applique ce champ, pas le premier bouton du tableau.
    const focused = document.activeElement;
    const name = focused?.form === inline && focused.tagName === 'INPUT' ? focused.name : event.submitter?.value;
    if (inline.elements[name]) return applyOne(inline.elements[name], inlineSay);
  };
  $('printer-speed-apply').onclick = () => applyOne(inlineSpeed, speedSay);

  return {render, disable};
}
