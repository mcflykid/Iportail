import {
  $,
  fmt,
  formatText,
  locale,
  node,
  set,
  timeZone,
  tr,
} from './workshop-ui.mjs';
import { spoolColors } from './workshop-ace.mjs';

/** Crée un élément SVG avec attributs ; son texte reste littéral pour ne pas interpréter de balisage cloud. */
function chartElement(tag, attributes, text) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes || {})) e.setAttribute(key, String(value));
  if (text != null) e.textContent = text;
  return e;
}
/** Graduation haute minimale de chaque courbe de température. */
const temperatures = { nozzle: 250, bed: 100, ace: 80 };

const hour = (t) =>
  new Date(t * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone });

/** Découpe une série aux lacunes (et aux changements de bobine), en allégeant les longues périodes. */
function traceSegments(rows, field, hours) {
  const segments = [],
    stride = Math.max(1, Math.floor(rows.length / 600)),
    lastPoint = rows.findLast((r) => Number.isFinite(r[field]));
  let previous = null;
  rows.forEach((r, i) => {
    if (!Number.isFinite(r[field])) {
      previous = null;
      return;
    }
    const connected = previous && r.time - previous.time <= (hours > 24 ? 7200 : 120) && previous.material === r.material;
    const point = { time: r.time, value: r[field] };
    if (!connected) segments.push([point]);
    else if (i % stride === 0 || r === lastPoint) segments.at(-1).push(point);
    previous = r;
  });
  return segments;
}

/** Plus haute graduation : un multiple de 25 qui contient mesures et cibles. */
function chartTop(rows, valid, key, minimumTop) {
  return Math.max(
    minimumTop,
    Math.ceil(Math.max(...valid.map((r) => r[key]), ...rows.map((r) => r[key + '_target'] || 0)) / 25) * 25,
  );
}

/** Source lisible d’un relevé, pour la bulle de lecture. */
function readingSource(row) {
  return row.source === 'mqtt' ? tr('Source : MQTT') : row.source === 'cloud' ? tr('Source : Cloud') : row.source === 'mixed' ? tr('Sources : Cloud et MQTT') : '';
}

/**
 * Courbe des statistiques : graduations en texte HTML (taille constante), tracé étiré sans déformer les traits,
 * bulle de lecture à la souris, au toucher et au clavier. La cible s’affiche à côté de la valeur.
 */
function renderTrend(host, current, title, rows, hours, key, unit, minimumTop, { ticks = 2, target = null, filament = false, focusedPlot } = {}) {
  const valid = rows.filter((r) => Number.isFinite(r[key])),
    last = valid.at(-1),
    end = Date.now() / 1000,
    start = end - hours * 3600;
  host.replaceChildren();
  current.textContent = last ? fmt(last[key], unit) : '—';
  current.title = last ? hour(last.time) : '';
  if (target) {
    const goal = last?.[key + '_target'];
    target.textContent = Number.isFinite(goal) && goal > 0 ? formatText('cible {0}', fmt(goal, unit)) : '';
    target.parentElement.title = target.textContent;
  }
  if (!valid.length) {
    host.append(node('p', tr('En attente des premiers relevés.'), 'muted statistics-waiting'));
    return;
  }
  const top = chartTop(rows, valid, key, minimumTop),
    x = (t) => Math.min(100, Math.max(0, ((t - start) / (end - start)) * 100)),
    y = (v) => (1 - v / top) * 100,
    trace = node('div', null, 'statistics-trace'),
    axisY = node('div', null, 'statistics-axis-y'),
    zone = node('div', null, 'statistics-zone'),
    axisX = node('div', null, 'statistics-axis-x'),
    svg = chartElement('svg', {
      viewBox: '0 0 100 100',
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': `${title} · ${current.textContent}`,
    });
  axisY.setAttribute('aria-hidden', 'true');
  axisX.setAttribute('aria-hidden', 'true');
  for (const value of [top, top / 2, 0]) {
    axisY.append(node('span', String(Math.round(value))));
    svg.append(chartElement('line', { x1: 0, x2: 100, y1: y(value), y2: y(value), class: 'statistics-grid', 'vector-effect': 'non-scaling-stroke' }));
  }
  for (let i = 0; i < ticks; i += 1) axisX.append(node('span', hour(start + (i / (ticks - 1)) * (end - start))));
  for (const isTarget of [false, true]) {
    const d = traceSegments(rows, key + (isTarget ? '_target' : ''), hours)
      .map((segment) => segment.map((r, i) => `${i ? 'L' : 'M'}${x(r.time).toFixed(2)} ${y(r.value).toFixed(2)}`).join(' '))
      .join(' ');
    // La cible est tracée par-dessus : elle reste visible quand la mesure la suit de près.
    if (d) svg.append(chartElement('path', {
      d,
      class: isTarget ? 'statistics-target' : filament ? 'statistics-line statistics-line-filament' : 'statistics-line',
      'vector-effect': 'non-scaling-stroke',
    }));
  }
  const dot = node('span', null, 'statistics-last'),
    marker = node('span', null, 'statistics-marker'),
    tip = node('div', null, 'chart-tooltip'),
    announcement = node('span', null, 'sr-only');
  dot.style.left = `${x(last.time)}%`;
  dot.style.top = `${y(last[key])}%`;
  marker.hidden = true;
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  announcement.setAttribute('role', 'status');
  zone.tabIndex = 0;
  zone.setAttribute('role', 'group');
  zone.setAttribute('aria-label', title);
  zone.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Escape');
  zone.append(svg, dot, marker, tip, announcement);
  trace.append(axisY, zone, axisX);
  host.append(trace);
  let selected = valid.length - 1;
  const showReading = (index, announce = false) => {
    selected = index;
    const row = valid[index];
    const source = readingSource(row), left = x(row.time);
    tip.textContent = `${hour(row.time)} · ${fmt(row[key], unit)}${source ? ' · ' + source : ''}`;
    if (announce) announcement.textContent = tip.textContent;
    marker.style.left = `${left}%`;
    tip.style.top = `${y(row[key])}%`;
    tip.hidden = marker.hidden = false;
    // Bulle centrée sur le relevé, retenue dans la courbe près des bords.
    const boxWidth = zone.clientWidth, at = (left / 100) * boxWidth, width = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(boxWidth - width, at - width / 2))}px`;
  };
  const showAtPointer = (event, announce) => {
    const box = zone.getBoundingClientRect(),
      stamp = start + ((event.clientX - box.left) / box.width) * (end - start);
    const index = valid.reduce(
      (best, row, i) => Math.abs(row.time - stamp) < Math.abs(valid[best].time - stamp) ? i : best,
      0,
    );
    showReading(index, announce);
  };
  const hideReading = () => {
    tip.hidden = marker.hidden = true;
    announcement.textContent = '';
  };
  zone.onpointermove = (event) => {
    if (event.pointerType !== 'touch') showAtPointer(event, false);
  };
  zone.onpointerleave = () => {
    if (document.activeElement !== zone) hideReading();
  };
  zone.onclick = (event) => {
    zone.focus({preventScroll: true});
    showAtPointer(event, true);
  };
  // Un relevé arrivé après Échap rend le clavier à la courbe sans rouvrir sa bulle.
  if (focusedPlot === host.id) zone.focus({preventScroll: true});
  zone.onfocus = () => showReading(valid.length - 1, true);
  zone.onblur = hideReading;
  zone.onkeydown = (event) => {
    if (event.key === 'Escape') {
      hideReading();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const step = event.key === 'ArrowLeft' ? -1 : 1;
      showReading(Math.max(0, Math.min(valid.length - 1, selected + step)), true);
    }
  };
}

/** Trace les mesures et les consignes éventuelles en interrompant les séries aux lacunes. */
function renderChart(host, current, title, rows, hours, key, unit, minimumTop, color, end = Date.now() / 1000) {
  const valid = rows.filter((r) => Number.isFinite(r[key])),
    last = valid.at(-1);
  host.replaceChildren();
  current.textContent = last ? fmt(last[key], unit) : '—';
  current.title = last ? hour(last.time) : '';
  if (!valid.length) {
    host.append(node('p', tr('En attente des premiers relevés.'), 'muted'));
    return;
  }
  const W = 360,
    H = 126,
    L = 38,
    R = 12,
    T = 12,
    B = 28,
    start = end - hours * 3600,
    top = chartTop(rows, valid, key, minimumTop),
    x = (t) => L + ((t - start) / (end - start)) * (W - L - R),
    y = (v) => T + (1 - v / top) * (H - T - B),
    svg = chartElement('svg', {
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': `${title} · ${current.textContent}`,
    });
  for (const value of [0, top / 2, top]) {
    svg.append(
      chartElement('line', {
        x1: L,
        x2: W - R,
        y1: y(value),
        y2: y(value),
        stroke: 'var(--line)',
        'stroke-width': 1,
      }),
      chartElement(
        'text',
        { x: L - 7, y: y(value) + 4, 'text-anchor': 'end', class: 'chart-axis' },
        String(Math.round(value)),
      ),
    );
  }
  svg.append(
    chartElement('text', { x: L, y: H - 6, class: 'chart-axis' }, hour(start)),
    chartElement(
      'text',
      { x: W - R, y: H - 6, 'text-anchor': 'end', class: 'chart-axis' },
      hour(end),
    ),
  );
  for (const target of [true, false]) {
    const path = traceSegments(rows, key + (target ? '_target' : ''), hours)
      .map((segment) => segment.map((r, i) => `${i ? 'L' : 'M'}${x(r.time).toFixed(2)} ${y(r.value).toFixed(2)}`).join(' '))
      .join(' ');
    if (path)
      svg.append(
        chartElement('path', {
          d: path,
          fill: 'none',
          stroke: target ? '#8f98a5' : color,
          'stroke-width': target ? 1.5 : 2,
          'stroke-dasharray': target ? '5 4' : 'none',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );
  }
  svg.append(chartElement('circle', { cx: x(last.time), cy: y(last[key]), r: 3, fill: color }));
  host.append(svg);
  const tip = node('div', null, 'chart-tooltip');
  tip.hidden = true;
  host.append(tip);
  svg.onpointermove = (e) => {
    const box = svg.getBoundingClientRect(),
      stamp =
        start + ((((e.clientX - box.left) / box.width) * W - L) / (W - L - R)) * (end - start);
    const row = valid.reduce(
      (best, r) => (Math.abs(r.time - stamp) < Math.abs(best.time - stamp) ? r : best),
      valid[0],
    );
    const source = readingSource(row);
    tip.textContent = `${hour(row.time)} · ${fmt(row[key], unit)}${source ? ' · ' + source : ''}`;
    tip.hidden = false;
  };
  svg.onpointerleave = () => {
    tip.hidden = true;
  };
  const legend = node('p', null, 'chart-legend');
  legend.append(node('span', tr('━ Mesurée')));
  if (rows.some((r) => r[key + '_target'] != null)) legend.append(node('span', '┄ Cible'));
  host.append(legend);
}

/** Réutilise l’échelle et les lacunes des statistiques pour le relevé joint à l’alerte. */
export function renderHeatChart(host, alert) {
  if (!alert.readings?.length) return;
  const label = tr('Températures des dix dernières minutes');
  renderChart(host, node('span'), label, alert.readings, 1 / 6, alert.part, ' °C',
    alert.part === 'bed' ? 75 : 225, 'var(--atelier-warning)', alert.observed_at);
}

/** Garde l’identité du boîtier au-dessus de ses courbes, y compris pour les anciens relevés. */
function aceChartName(boxes, box) {
  const model = boxes.find((entry) => String(entry.box_id) === box)?.model;
  const number = Number(box) + 1;
  if (!model) return `ACE ${number}`;
  return boxes.filter((entry) => entry.model === model).length > 1 ? `${model} · ${number}` : model;
}

/** Résume les boîtiers d’une carte : le modèle s’il est seul, sinon leur nombre. */
function aceCardKind(boxes, ids) {
  if (!ids.length) return '';
  return ids.length > 1 ? formatText('{0} modules', ids.length) : aceChartName(boxes, ids[0]);
}

/** Bobine actuellement annoncée pour un emplacement (couleur et matière ne sont pas conservées dans l’historique). */
function currentSpool(boxes, box, slot) {
  const spools = boxes.find((entry) => String(entry.box_id) === box)?.spools || [];
  return spools.find((spool) => String(spool.local_slot ?? spool.slot) === slot);
}

/** Regroupe humidité et emplacements par identifiant pour éviter de mélanger les séries de deux ACE. */
function renderAceCharts(rows, hours, boxes, focusedPlot) {
  const humidity = $('chart-humidity'), other = $('statistics-other-ace'), filament = $('chart-filament');
  const primary = String(boxes[0]?.box_id ?? 0);
  const slots = new Map(), humidBoxes = new Set();
  for (const row of rows) {
    for (const [box, reading] of Object.entries(row.ace_boxes)) {
      if (Number.isFinite(reading.humidity)) humidBoxes.add(box);
      for (const [slot, spool] of Object.entries(reading.slots)) {
        if (!Number.isFinite(spool.remaining)) continue;
        if (!slots.has(box)) slots.set(box, new Set());
        slots.get(box).add(slot);
      }
    }
  }
  for (const host of [humidity, other, filament]) host.replaceChildren();
  const empty = () => node('p', tr('En attente des premiers relevés.'), 'muted statistics-waiting');
  const ordered = (values) => [...values].sort((a, b) => Number(a) - Number(b));

  function group(host, box) {
    const section = node('section', null, 'statistics-ace-row'), charts = node('div', null, 'temperature-charts');
    if (host !== filament || slots.size !== 1)
      section.append(node('h4', aceChartName(boxes, box), 'ace-chart-group-name'));
    section.append(charts);
    host.append(section);
    return charts;
  }

  function chart(host, box, slot) {
    const isHumidity = slot === undefined;
    const title = isHumidity ? tr('Humidité') : formatText('Emplacement {0}', slot);
    const card = node('article', null, 'temperature-card'),
      heading = node('div', null, 'temperature-card-title'),
      current = node('strong'),
      plot = node('div', null, 'temperature-plot');
    plot.id = isHumidity ? `chart-humidity-${box}` : `chart-filament-${box}-${slot}`;
    if (isHumidity) heading.append(node('h4', title), current);
    else {
      // Pastille et matière de la bobine en place, comme sur la page ACE.
      const spool = currentSpool(boxes, box, slot), name = node('span', null, 'statistics-slot'),
        swatch = node('i', null, 'statistics-swatch'), color = spoolColors(spool?.color)[0];
      swatch.setAttribute('aria-hidden', 'true');
      if (color && spool?.spool_loaded !== false) swatch.style.backgroundColor = color;
      else swatch.dataset.empty = 'true';
      const material = spool?.spool_loaded === false ? tr('Vide') : spool?.material_type || '';
      name.append(swatch, node('h4', title));
      if (material) name.append(node('span', material, 'statistics-material'));
      heading.append(name, current);
    }
    card.append(heading, plot);
    host.append(card);
    const points = rows.map(({time, ace_boxes}) => {
      const reading = ace_boxes[box], spool = reading?.slots[slot];
      return { time, value: isHumidity ? reading?.humidity : spool?.remaining, material: spool?.material };
    });
    renderTrend(plot, current, title, points, hours, 'value', ' %', 100, { ticks: isHumidity ? 3 : 2, filament: !isHumidity, focusedPlot });
  }

  // Le boîtier principal garde sa courbe d’humidité (« — » et cadre d’attente tant qu’aucun relevé n’est reçu).
  humidBoxes.delete(primary);
  chart(humidity, primary);
  for (const box of ordered(humidBoxes)) chart(group(other, box), box);
  other.hidden = !humidBoxes.size;
  const primaryName = $('statistics-ace-primary-name');
  primaryName.textContent = aceChartName(boxes, primary);
  primaryName.hidden = other.hidden;
  // Avant le premier relevé, les emplacements annoncés par l’ACE gardent leur place, en attente.
  if (!slots.size) {
    const announced = (boxes[0]?.spools || []).map((spool) => String(spool.local_slot ?? spool.slot)).filter((slot) => slot !== 'undefined');
    if (announced.length) slots.set(primary, new Set(announced));
  }
  for (const box of ordered(slots.keys())) {
    const charts = group(filament, box);
    for (const slot of ordered(slots.get(box))) chart(charts, box, slot);
  }
  if (!slots.size) filament.append(empty());
  set('statistics-filament-name', aceCardKind(boxes, ordered(slots.keys())));
  const aceIds = ordered(new Set([...(boxes.length ? [primary] : []), ...humidBoxes]));
  set('statistics-ace-name', aceCardKind(boxes, aceIds) || tr('ACE'));
}

/** Lie courbes, modèles de boîtiers et export à la cible et à la période des requêtes. */
export function createTemperatureLoader(request, getPrinter = () => '', getHardware = () => null) {
  let sequence = 0;
  const exportButton = $('temperature-export');
  if (exportButton) exportButton.onclick = async () => {
    // Le bouton indique uniquement l’attente de l’export en cours.
    exportButton.disabled = true;
    exportButton.setAttribute('aria-busy', 'true');
    const hours = Number($('temperature-hours').value), printer = getPrinter();
    const sameContext = () => !!printer && printer === getPrinter()
      && hours === Number($('temperature-hours').value)
      && $('printer-selector').value === printer;
    const cancelled = () => set('temperature-export-state', tr('Export annulé : la période ou l’imprimante a changé.'));
    try {
      if (!sameContext()) { cancelled(); return; }
      const data = await request(`/temperatures?hours=${hours}&format=csv`);
      if (!sameContext()) { cancelled(); return; }
      const blob = new Blob([data.csv], { type: 'text/csv;charset=utf-8' }), url = URL.createObjectURL(blob),
        link = document.createElement('a');
      link.href = url;
      link.download = 'historique-temperatures.csv';
      link.click();
      URL.revokeObjectURL(url);
      set('temperature-export-state', tr('Export CSV téléchargé pour la période affichée.'));
    } catch (e) {
      if (sameContext()) set('temperature-export-state', e.message);
      else cancelled();
    } finally {
      exportButton.disabled = false;
      exportButton.removeAttribute('aria-busy');
    }
  };
  return async function loadTemperatures({automatic = false} = {}) {
    // Recréer une courbe pendant sa lecture ferait disparaître le relevé et le focus.
    const readingInProgress = () => automatic &&
      !!document.querySelector('.statistics-zone .chart-tooltip:not([hidden])');
    if (readingInProgress()) return;
    const current = ++sequence;
    try {
      const hours = Number($('temperature-hours').value),
        data = await request(`/temperatures?hours=${hours}`);
      if (current !== sequence || readingInProgress()) return;
      const focusedPlot = automatic && document.activeElement?.matches('.statistics-zone')
        ? document.activeElement.closest('.temperature-plot')?.id : undefined;
      for (const [key, top] of Object.entries(temperatures)) {
        const plot = $(`chart-${key}`),
          title = plot.previousElementSibling.querySelector('h4').textContent;
        renderTrend(plot, $(`temperature-${key}-current`), title, data.readings, hours, key, ' °C', top,
          { ticks: key === 'ace' ? 3 : 5, target: $(`temperature-${key}-target`), focusedPlot });
      }
      const hardware = getHardware();
      const boxes = hardware?.boxes || [];
      set('statistics-printer-name', hardware?.name || hardware?.machine_name || tr('Imprimante'));
      renderAceCharts(data.readings.filter((row) => row.ace_boxes), hours, boxes, focusedPlot);
      set(
        'temperature-note',
        tr(
        hours > 24
          ? 'Relevés reçus depuis l’activation, points sur 24 heures et moyennes horaires sur 30 jours. Touchez ou survolez une courbe, ou utilisez les flèches après Tab.'
          : 'Relevés reçus depuis l’activation, conservés 24 heures. Touchez ou survolez une courbe, ou utilisez les flèches après Tab.',
        ),
      );
    } catch (e) {
      if (current === sequence) set('temperature-note', e.message);
    }
  };
}
