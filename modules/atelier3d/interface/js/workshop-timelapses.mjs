import { $, bytes, date, fmt, node, set, tr } from './workshop-ui.mjs';

/** Même tableau que les autres pages : vidéo, date, taille et durée alignées. */
function videoTable(items) {
  const table = node('table', null, 'camera-timelapse-table');
  const head = node('tr');
  for (const [label, numeric] of [['Vidéo', false], ['Créée le', false], ['Taille', true], ['Durée', true]]) {
    const cell = node('th', tr(label));
    cell.scope = 'col';
    if (numeric) cell.className = 'numeric';
    head.append(cell);
  }
  const thead = node('thead');
  thead.append(head);
  const tbody = node('tbody');
  for (const v of items) {
    const row = node('tr');
    row.append(
      node('td', v.name),
      node('td', date(v.created)),
      node('td', bytes(v.size), 'numeric'),
      node('td', fmt(v.duration, ' s'), 'numeric'),
    );
    tbody.append(row);
  }
  table.append(thead, tbody);
  return table;
}

/** Prépare la consultation des timelapses lorsque le panneau est activé. */
export function createTimelapses(request) {
  let timelapsePage = 1,
    timelapseKeyword = '',
    timelapseGeneration = 0;
  /** L’imprimante sélectionnée est la seule interrogée et la dernière recherche prévaut. */
  async function loadTimelapse(page = 1) {
    if (document.querySelector('.timelapse-panel').hidden) return;
    const generation = ++timelapseGeneration;
    const previous = $('timelapse-previous'),
      next = $('timelapse-next');
    previous.disabled = true;
    next.disabled = true;
    $('timelapse-list').replaceChildren();
    set('timelapse-state', tr('Lecture des vidéos…'));
    set('timelapse-status', tr('Lecture des vidéos…'));
    try {
      const d = await request(
        '/extras/videos?' + new URLSearchParams({ page, keyword: timelapseKeyword }),
      );
      if (generation !== timelapseGeneration) return;
      timelapsePage = page;
      const empty = !d.items?.length;
      set('timelapse-state', d.message || (empty ? tr('Les timelapses enregistrés par l’imprimante apparaîtront ici.') : ''));
      set('timelapse-status', d.message ? tr('Indisponible') : empty ? tr('Aucune vidéo signalée') : tr('Vidéos disponibles'));
      $('timelapse-status').dataset.visualState = d.message ? 'error' : 'ready';
      set('timelapse-page', page);
      previous.disabled = !d.available || page <= 1;
      next.disabled = !d.available || !d.has_more;
      $('timelapse-list').replaceChildren(...(empty ? [] : [videoTable(d.items)]));
    } catch (e) {
      if (generation !== timelapseGeneration) return;
      set('timelapse-state', e.message);
      set('timelapse-status', tr('Indisponible'));
      $('timelapse-status').dataset.visualState = 'error';
    }
  }
  $('timelapse-load').onclick = () => void loadTimelapse();
  $('timelapse-previous').onclick = () => void loadTimelapse(timelapsePage - 1);
  $('timelapse-next').onclick = () => void loadTimelapse(timelapsePage + 1);
  $('timelapse-search').onsubmit = (e) => {
    e.preventDefault();
    timelapseKeyword = e.target.elements.keyword.value.trim();
    void loadTimelapse();
  };

  return { loadTimelapse };
}
