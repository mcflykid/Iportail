import { signalChange, $, fmt, formatText, locale, node, tr } from './workshop-ui.mjs';

const NS = 'http://www.w3.org/2000/svg';
/** Décrit les unités et la provenance des neuf séries rendues dans le panneau local. */
const SERIES = {
  requests: {
    label: 'Requêtes par seconde',
    unit: 'req/s',
    description: 'Débit moyen en requêtes par seconde calculé sur la fenêtre HTTP, raccourcie pendant les premières minutes.',
    value: (data) => {
      const uptime = number(data.system?.uptime_seconds),
        window = number(data.http?.window_seconds),
        requests = number(data.http?.requests_window),
        divisor = uptime == null || window == null ? null : Math.min(uptime, window);
      return divisor > 0 && requests != null ? requests / divisor : null;
    },
    /** Calcule le débit entre deux compteurs cumulatifs plutôt que de tracer leur total. */
    history: (rows) => {
      let previous = null;
      return rows.map((row) => {
        const current = { uptime: number(row.uptime_seconds), total: number(row.requests_total) };
        let value = null;
        if (
          previous && current.uptime != null && previous.uptime != null &&
          current.total != null && previous.total != null &&
          current.uptime > previous.uptime && current.total >= previous.total
        ) value = (current.total - previous.total) / (current.uptime - previous.uptime);
        previous = current;
        return { at: row.at, value };
      });
    },
  },
  latency: {
    label: 'Temps de réponse', unit: 'ms',
    description: 'Latence HTTP moyenne en millisecondes (ms) sur la période observée.',
    value: (data) => number(data.http?.average_latency_ms),
    history: (rows) => rows.map((row) => ({ at: row.at, value: number(row.average_latency_ms) })),
  },
  errors: {
    label: 'Erreurs de réponse', unit: '',
    description: 'Nombre cumulé de réponses HTTP en erreur depuis le démarrage du serveur.',
    value: (data) => number(data.http?.errors_total),
    history: (rows) => rows.map((row) => ({ at: row.at, value: number(row.errors_total) })),
  },
  cpu: {
    label: 'Utilisation du processeur', unit: '%',
    description: 'Temps CPU du processus entre deux relevés; peut dépasser 100 % sur plusieurs cœurs.',
    value: (data) => number(data.system?.cpu_percent),
    history: (rows) => rows.map((row) => ({ at: row.at, value: number(row.cpu_percent) })),
  },
  memory: {
    label: 'Mémoire locale', unit: 'Mio',
    description: 'Usage courant du conteneur en mébioctets (Mio). Si cette mesure manque, la valeur correspond à la mémoire résidente (RSS) du processus mesurée au moment du relevé. Le maximum historique est exclu.',
    value: (data) => toMiB(data.system?.memory_bytes),
    history: (rows) => rows.map((row) => ({ at: row.at, value: toMiB(row.memory_bytes) })),
  },
  disk: {
    label: 'Espace libre des données', unit: 'Gio',
    description: 'Espace libre en gibioctets (Gio) sur le volume de données de l’application.',
    value: (data) => toGiB(data.system?.data_free_bytes),
    history: (rows) => rows.map((row) => ({ at: row.at, value: toGiB(row.data_free_bytes) })),
  },
  uptime: {
    label: 'Durée de fonctionnement', unit: '',
    description: 'Temps écoulé depuis le démarrage de ce processus serveur.',
    value: (data) => number(data.system?.uptime_seconds),
    history: (rows) => rows.map((row) => ({ at: row.at, value: number(row.uptime_seconds) })),
  },
  cloud: {
    label: 'Cloud Anycubic', unit: '',
    description: 'État de session déjà connu du moteur; cette vue ne déclenche aucune requête Cloud.',
    value: (data) => stateLabel(data.services?.cloud),
    history: () => [],
  },
  mqtt: {
    label: 'Suivi en direct', unit: '',
    description: 'État MQTT déjà connu du moteur; cette vue ne démarre aucune connexion.',
    value: (data) => stateLabel(data.services?.mqtt),
    history: () => [],
  },
};

/** Accepte seulement une mesure numérique finie et non négative. */
function number(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Convertit des octets en mébioctets, ou garde la mesure absente. */
function toMiB(value) {
  const bytes = number(value);
  return bytes == null ? null : bytes / (1024 ** 2);
}

/** Convertit des octets en gibioctets, ou garde la mesure absente. */
function toGiB(value) {
  const bytes = number(value);
  return bytes == null ? null : bytes / (1024 ** 3);
}

/** Traduit un état de service connu sans inventer d’état lorsqu’il manque. */
function stateLabel(value) {
  return ({
    connected: 'Connecté',
    disconnected: 'Déconnecté',
    unavailable: 'Indisponible',
    unknown: 'Inconnu',
  })[value] || tr('Inconnu');
}

/** Formate une durée en jours, heures et minutes à partir de secondes valides. */
function duration(value) {
  const seconds = number(value);
  if (seconds == null) return '—';
  const days = Math.floor(seconds / 86400),
    hours = Math.floor((seconds % 86400) / 3600),
    minutes = Math.floor((seconds % 3600) / 60),
    parts = [];
  if (days) parts.push(formatText('{0} j', fmt(days)));
  if (hours || days) parts.push(formatText('{0} h', fmt(hours)));
  parts.push(formatText('{0} min', fmt(minutes)));
  return parts.join(' ');
}

/** Formate une valeur numérique, un état, une durée ou une mesure absente. */
function displayValue(key, value) {
  if (key === 'uptime') return duration(value);
  if (typeof value === 'string') return tr(value);
  return value == null ? '—' : SERIES[key].unit ? `${fmt(value)} ${tr(SERIES[key].unit)}` : fmt(value);
}

/** Crée un nœud SVG avec attributs et texte, sans interpréter de HTML. */
function svgElement(tag, attributes = {}, text = null) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text != null) element.textContent = text;
  return element;
}

/** Utilise l’horodatage d’un point et retombe sur son index si celui-ci est invalide. */
function pointTime(point, index) {
  const parsed = typeof point.at === 'string' ? Date.parse(point.at) : NaN;
  return Number.isFinite(parsed) ? parsed : index;
}

/** Formate l’heure locale d’un point ou signale un horaire inconnu. */
function pointTimeLabel(point) {
  const parsed = typeof point.at === 'string' ? Date.parse(point.at) : NaN;
  return Number.isFinite(parsed)
    ? new Date(parsed).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : tr('heure inconnue');
}

/** Transforme uniquement l’historique fourni en points de la métrique choisie. */
function chartPoints(key, data) {
  const rows = Array.isArray(data.history) ? data.history.slice(-120) : [];
  return SERIES[key].history(rows)
    .map((point, index) => ({ ...point, x: pointTime(point, index) }))
}

/** Dessine les échantillons présents; une mesure absente coupe la courbe en segments. */
function makeChart(points, key, large, sampleCount) {
  const valid = points.filter((point) => point.value != null);
  if (!valid.length) return null;
  const width = large ? 640 : 220,
    height = large ? 220 : 52,
    padding = large ? { left: 52, right: 16, top: 18, bottom: 32 } : { left: 3, right: 3, top: 4, bottom: 4 },
    values = valid.map((point) => point.value),
    min = Math.min(...values),
    max = Math.max(...values),
    spread = max - min || Math.max(Math.abs(max) * 0.1, 1),
    low = min - (max === min ? spread / 2 : spread * 0.08),
    high = max + (max === min ? spread / 2 : spread * 0.08),
    innerWidth = width - padding.left - padding.right,
    innerHeight = height - padding.top - padding.bottom,
    x = (index) => padding.left + (points.length < 2 ? innerWidth / 2 : index / (points.length - 1) * innerWidth),
    y = (value) => padding.top + (1 - (value - low) / (high - low)) * innerHeight,
    svg = svgElement('svg', {
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': `${tr(SERIES[key].label)} · ${formatText('minimum {0}, maximum {1} {2}', fmt(min), fmt(max), SERIES[key].unit)}`,
      'data-monitor-chart': '',
      'data-sample-count': sampleCount,
      class: large ? 'monitor-chart monitor-chart-large' : 'monitor-sparkline',
    });
  if (large) {
    for (const value of [low, (low + high) / 2, high]) {
      const py = y(value);
      svg.append(
        svgElement('line', { x1: padding.left, x2: width - padding.right, y1: py, y2: py, class: 'monitor-chart-gridline' }),
        svgElement('text', { x: padding.left - 7, y: py + 4, 'text-anchor': 'end', class: 'monitor-chart-axis' }, fmt(value)),
      );
    }
    svg.append(
      svgElement('text', { x: padding.left, y: height - 7, class: 'monitor-chart-axis' }, pointTimeLabel(points[0])),
      svgElement('text', { x: width - padding.right, y: height - 7, 'text-anchor': 'end', class: 'monitor-chart-axis' }, pointTimeLabel(points.at(-1))),
    );
  }
  let path = '', segmentOpen = false, lastIndex = -1;
  points.forEach((point, index) => {
    if (point.value == null) {
      segmentOpen = false;
      return;
    }
    path += `${segmentOpen ? 'L' : 'M'}${x(index).toFixed(1)} ${y(point.value).toFixed(1)} `;
    segmentOpen = true;
    lastIndex = index;
  });
  svg.append(svgElement('path', { d: path, class: 'monitor-chart-line' }));
  svg.append(svgElement('circle', { cx: x(lastIndex), cy: y(points[lastIndex].value), r: large ? 4 : 2.5, class: 'monitor-chart-point' }));
  return { svg, min, max };
}

/** Réutilise la carte existante afin de préserver son nœud, son focus et ses événements. */
function ensureCard(host, key, onOpen) {
  let button = host.querySelector(`[data-monitor-key="${key}"]`);
  if (button) return button;
  button = node('button');
  button.type = 'button';
  button.className = 'monitor-card';
  button.dataset.monitorKey = key;
  button.append(
    node('span', tr(SERIES[key].label), 'monitor-card-label'),
    node('strong', '—', 'monitor-card-value'),
    node('span', '', 'monitor-card-context'),
  );
  const graph = node('span', null, 'monitor-card-graph');
  button.append(graph);
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = () => onOpen(key, button);
  host.append(button);
  return button;
}

/** Met à jour une carte et son graphique à partir des seules valeurs reçues. */
function updateCard(button, key, data) {
  const value = SERIES[key].value(data);
  const current = button.querySelector('.monitor-card-value');
  const label = displayValue(key, value);
  if (current.textContent !== label) {
    const hasPreviousMeasure = current.textContent !== '—';
    current.textContent = label;
    if (hasPreviousMeasure && label !== '—') signalChange(current);
  }
  const context = button.querySelector('.monitor-card-context');
  // Le singulier suit une seule requête ou une seule erreur (« 1 erreur », pas « 1 erreurs »).
  const count = (value, one, many, ...rest) => formatText(number(value) === 1 ? one : many, fmt(value), ...rest);
  context.textContent = key === 'requests'
    ? count(data.http?.requests_window, '{0} requête sur {1} s', '{0} requêtes sur {1} s', fmt(Math.min(number(data.http?.window_seconds) ?? 0, number(data.system?.uptime_seconds) ?? 0)))
    : key === 'latency'
      ? count(data.http?.requests_window, '{0} requête dans la fenêtre', '{0} requêtes dans la fenêtre')
      : key === 'errors'
        ? count(data.http?.errors_window, '{0} erreur sur {1} s', '{0} erreurs sur {1} s', fmt(data.http?.window_seconds))
        : ['cloud', 'mqtt'].includes(key)
          ? formatText('Imprimantes : {0} / {1} en ligne', fmt(data.services?.printers?.online), fmt(data.services?.printers?.monitored))
          : tr('Mesure locale');
  // Un service déconnecté ou indisponible est un état à surveiller : la tuile passe en couleur d’attention.
  const service = key === 'cloud' || key === 'mqtt' ? data.services?.[key] : null;
  button.toggleAttribute('data-connected', service === 'connected');
  button.toggleAttribute('data-attention', ['disconnected', 'unavailable'].includes(service));
  const host = button.querySelector('.monitor-card-graph'), points = chartPoints(key, data).slice(-24), chart = makeChart(points, key, false, points.length);
  host.replaceChildren(...(chart ? [chart.svg] : []));
  button.setAttribute('aria-label', formatText('{0} : {1}. Ouvrir le détail.', tr(SERIES[key].label), displayValue(key, value)));
}

/** Prépare une seule fois la boîte de dialogue accessible et ses contrôles de fenêtre. */
function setupDialog(dialog, select, onWindow) {
  if (!dialog.dataset.monitorReady) {
    dialog.classList.add('monitor-detail');
    const top = node('div', null, 'monitor-detail-top'), heading = node('h2'), close = node('button', tr('Fermer'), 'dialog-close');
    heading.id = 'monitor-detail-title';
    close.type = 'button';
    close.setAttribute('aria-label', tr('Fermer le détail de la métrique'));
    close.onclick = () => dialog.close();
    top.append(heading, close);
    const current = node('p', null, 'monitor-detail-value'), description = node('p', null, 'monitor-detail-description');
    const printers = node('p', null, 'monitor-detail-printers'), windowButtons = node('div', null, 'monitor-detail-windows');
    for (const count of [120, 30]) {
      const button = node('button', formatText('Derniers {0} relevés', fmt(count)));
      button.type = 'button';
      button.dataset.monitorSamples = String(count);
      button.onclick = () => onWindow(count);
      windowButtons.append(button);
    }
    const chartHost = node('div', null, 'monitor-detail-chart'), range = node('p', null, 'monitor-detail-range');
    const summary = node('dl', null, 'monitor-detail-summary');
    summary.dataset.monitorSummary = '';
    // Carte de détail : en-tête (titre, Fermer), puis valeur et choix de la fenêtre sur une ligne.
    const headline = node('div', null, 'monitor-detail-headline'), body = node('div', null, 'monitor-detail-body');
    headline.append(current, windowButtons);
    body.append(headline, description, printers, summary, chartHost, range);
    dialog.replaceChildren(top, body);
    dialog.dataset.monitorReady = 'true';
    dialog._monitorNodes = { heading, current, description, printers, windowButtons, summary, chartHost, range };
  }
  if (select && !select.dataset.monitorReady) {
    select.onchange = () => onWindow(Number(select.value));
    select.dataset.monitorReady = 'true';
  }
  return dialog._monitorNodes;
}

/** Construit le masque depuis la carte sans modifier la position finale du dialogue. */
function revealFrames(origin, target) {
  // Adapté d’Instrumental · Moxen (https://moxen.cl/recursos/instrumental/) : ressort d’ouverture et découpe interpolée.
  const x = origin.left + origin.width / 2 - target.left - target.width / 2;
  const y = origin.top + origin.height / 2 - target.top - target.height / 2;
  const vertical = Math.max(0, (target.height - origin.height) / 2);
  const horizontal = Math.max(0, (target.width - origin.width) / 2);
  const spring = { x: 0, v: 0, k: 150, c: 17.6 };
  const step = 1 / 120;
  const frames = [];
  for (let tick = 0; tick < 78; tick++) {
    const fraction = 1 - spring.x;
    const radius = 18 + Math.max(0, Math.min(spring.x, 1)) * 6;
    frames.push({
      clipPath: `inset(${vertical * fraction}px ${horizontal * fraction}px round ${radius}px)`,
      transform: `translate(${x * fraction}px, ${y * fraction}px)`,
    });
    spring.v += (spring.k * (1 - spring.x) - spring.c * spring.v) * step;
    spring.x += spring.v * step;
  }
  frames.push({ clipPath: 'inset(0 round 24px)', transform: 'none' });
  return frames;
}

/** Produit le roulement du témoin uniquement après un changement local de suspension. */
function pauseFrames(start, travel, direction, radius) {
  // Adapté de Canica · Moxen (https://moxen.cl/recursos/canica/) : impulsion, frottement et rebond au bout du rail.
  const step = 1 / 240;
  const gravity = 800 + 20 * travel;
  const rest = Math.sqrt(2 * gravity * travel) * .02;
  const transform = x => ({ transform: `translateX(${x}px) rotate(${x / radius}rad)` });
  let x = Math.max(0, Math.min(travel, start));
  let speed = direction * 1.2 * travel;
  const end = direction > 0 ? travel : 0;
  const frames = [transform(x)];
  for (let tick = 0; tick < 240; tick++) {
    speed += (gravity * direction - 1.4 * speed) * step;
    x += speed * step;
    if ((x >= travel && speed > 0) || (x <= 0 && speed < 0)) {
      x = speed > 0 ? travel : 0;
      speed *= -.38;
      if (x === end && Math.abs(speed) < rest) {
        frames.push(transform(end));
        return { frames, duration: (tick + 1) * step * 1000 };
      }
    }
    frames.push(transform(x));
  }
  frames.push(transform(end));
  return { frames, duration: 1000 };
}

/** Lie les cartes locales au point de lecture protégé; l’appelant décide quand le panneau est visible. */
export function createMonitoring(request) {
  let pending = false, paused = false, selected = null, samples = 120, lastData = null;
  const grid = $('monitor-grid'), state = $('monitor-state'), dialog = $('monitor-detail'), windowSelect = $('monitor-window'), pauseButton = $('monitor-pause');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let reveal, roll;
  const pauseLabel = $('monitor-pause-label');
  const knob = pauseButton?.querySelector('.monitor-switch-knob');
  const cancelVisualEffects = () => {
    reveal?.cancel();
    roll?.cancel();
  };
  dialog.addEventListener('close', () => {
    if (!dialog.open) reveal?.cancel();
  });
  reduced.addEventListener('change', () => {
    if (reduced.matches) cancelVisualEffects();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelVisualEffects();
  });
  const detail = setupDialog(dialog, windowSelect, (count) => {
    samples = count === 30 ? 30 : 120;
    if (windowSelect) windowSelect.value = String(samples);
    if (detailData()) updateDetail();
  });

  /** Renvoie les données du détail seulement après un choix et un relevé. */
  function detailData() { return selected && lastData; }

  /** La fenêtre s’ouvre depuis la carte activée et garde le focus natif du dialogue. */
  function selectCard(key, button) {
    selected = key;
    updateDetail();
    if (dialog.open) return;
    const origin = button.getBoundingClientRect();
    reveal?.cancel();
    dialog.showModal();
    if (reduced.matches || document.hidden) return;
    reveal = dialog.animate(revealFrames(origin, dialog.getBoundingClientRect()), { duration: 650 });
  }

  /** Rafraîchit le détail, ses états accessibles et un graphique basé sur l’historique réel. */
  function updateDetail() {
    if (!selected || !lastData) return;
    const metric = SERIES[selected], value = metric.value(lastData), points = chartPoints(selected, lastData).slice(-samples), chart = makeChart(points, selected, true, points.length);
    detail.heading.textContent = tr(metric.label);
    detail.current.textContent = formatText('Valeur actuelle : {0}', displayValue(selected, value));
    const demo = lastData.data_mode === 'demo';
    const showDescription = !demo || ['requests', 'latency', 'errors', 'cpu', 'memory', 'disk', 'mqtt'].includes(selected);
    detail.description.textContent = [
      demo && tr('Valeurs fictives pour démonstration; elles ne décrivent pas le Mac, le serveur ou une imprimante.'),
      showDescription && tr(metric.description),
    ].filter(Boolean).join(' ');
    const printers = lastData.services?.printers || {};
    detail.printers.textContent = formatText('Imprimantes suivies : {0} · en ligne : {1} · hors ligne : {2} · inconnues : {3}', fmt(printers.monitored), fmt(printers.online), fmt(printers.offline), fmt(printers.unknown));
    detail.printers.hidden = !['cloud', 'mqtt'].includes(selected);
    detail.windowButtons.querySelectorAll('[data-monitor-samples]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.monitorSamples) === samples));
    });
    if (windowSelect) windowSelect.value = String(samples);
    detail.chartHost.replaceChildren();
    detail.summary.replaceChildren();
    detail.summary.hidden = !chart;
    if (chart) {
      detail.chartHost.append(chart.svg);
      // Le centile de rang le plus proche exclut les lacunes, comme la courbe.
      const values = points.flatMap(point => point.value == null ? [] : [point.value]).sort((a, b) => a - b);
      const average = values.reduce((total, item) => total + item, 0) / values.length;
      const p95 = values[Math.ceil(values.length * .95) - 1];
      for (const [label, reading] of [
        ['Moyenne des relevés', displayValue(selected, average)],
        ['95e centile', displayValue(selected, p95)],
        ['Relevés valides', fmt(values.length)],
      ]) {
        const stat = node('div');
        stat.append(node('dt', tr(label)), node('dd', reading));
        detail.summary.append(stat);
      }
      detail.range.textContent = formatText('Minimum : {0} · maximum : {1} · unité : {2} · source : {3}', displayValue(selected, chart.min), displayValue(selected, chart.max), metric.unit || tr('état'), tr(lastData.data_mode === 'demo' ? 'démonstration' : 'métrique locale'));
    } else {
      detail.chartHost.append(node('p', tr('Aucun historique disponible.'), 'muted'));
      detail.range.textContent = tr('Cette métrique est un état courant et son historique n’est pas fourni.');
    }
  }

  /** Suspend les chargements demandés par le minuteur parent ou les relance à la reprise. */
  function setPaused(value) {
    if (paused === value) return;
    const start = knob ? new DOMMatrixReadOnly(getComputedStyle(knob).transform).m41 : 0;
    roll?.cancel();
    paused = value;
    if (pauseButton) {
      pauseButton.setAttribute('aria-pressed', String(paused));
      pauseLabel.textContent = tr(paused ? 'Reprendre les mesures' : 'Suspendre les mesures');
    }
    if (knob && !reduced.matches && !document.hidden) {
      const travel = parseFloat(getComputedStyle(knob).getPropertyValue('--monitor-switch-travel'));
      const { frames, duration } = pauseFrames(start, travel, paused ? 1 : -1, knob.offsetWidth / 2);
      roll = knob.animate(frames, { duration });
    }
    if (!paused) void loadMonitoring();
  }

  if (pauseButton && !pauseButton.dataset.monitorReady) {
    pauseButton.onclick = () => setPaused(!paused);
    pauseButton.dataset.monitorReady = 'true';
  }

  /** Charge un relevé local sur demande, sans créer de minuteur ni de connexion MQTT. */
  async function loadMonitoring() {
    if (paused || pending) return;
    pending = true;
    try {
      const data = await request('/monitoring');
      if (!data || !data.system || !data.http || !['live_local', 'demo'].includes(data.data_mode)) throw new Error('local-metrics-unavailable');
      lastData = data;
      for (const key of Object.keys(SERIES)) updateCard(ensureCard(grid, key, selectCard), key, data);
      state.textContent = data.data_mode === 'demo'
        ? tr('Données fictives de démonstration.')
        : formatText('Données locales · relevé à {0}', data.collected_at ? new Date(data.collected_at).toLocaleTimeString(locale) : tr('heure inconnue'));
      if (dialog.open) updateDetail();
    } catch {
      state.textContent = tr('La supervision locale est temporairement indisponible.');
    } finally {
      pending = false;
    }
  }

  return loadMonitoring;
}
