import { fmt, mins, node, tr } from './workshop-ui.mjs';

/** Ouvre les détails disponibles sans déclencher une nouvelle requête à l’imprimante. */
export function openFilePreview(file, src) {
  const dialog = node('dialog', null, 'file-preview-dialog atelier-panel-dialog'),
    title = node('h2', file.name),
    close = node('button', tr('Fermer'), 'atelier-control');
  close.type = 'button';
  close.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  const header = node('header', null, 'atelier-card-header');
  title.id = 'file-preview-title';
  dialog.setAttribute('aria-labelledby', title.id);
  header.append(title, close);
  const body = node('div', null, 'atelier-card-body file-preview-body');
  const picture = node('span', null, 'file-preview-picture');
  if (src) {
    const img = node('img');
    img.src = src;
    img.alt = tr('Aperçu de ') + file.name;
    picture.append(img);
  } else {
    picture.title = tr('Aperçu indisponible');
    picture.innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9"/></svg>';
  }
  body.append(picture);
  const details = file.details || {};
  const metrics = node('dl', null, 'detail-list file-preview-facts');
  for (const [label, value] of [
    ['Taille du fichier', Number.isFinite(file.size_mb) ? fmt(file.size_mb, ' Mo') : null],
    ['Durée estimée', details.seconds ? mins(details.seconds / 60) : null],
    ['Matériau', details.material],
    ['Épaisseur de couche', details.layer_mm ? fmt(details.layer_mm, ' mm') : null],
    ['Dimensions', [details.x, details.y, details.z].every(Number.isFinite)
      ? [details.x, details.y, details.z].map((side) => fmt(side)).join(' × ') + ' mm'
      : null],
  ]) {
    if (value == null) continue;
    const metric = node('div');
    metric.append(node('dt', tr(label)), node('dd', value));
    metrics.append(metric);
  }
  if (metrics.childElementCount) body.append(metrics);
  dialog.append(header, body);
  document.body.append(dialog);
  dialog.showModal();
}
/** Isole le cache et limite la concurrence des miniatures sur le canal de l’imprimante. */
export function createFileThumbnails(request, isCurrent) {
  const cache = new Map(),
    queue = new Map(),
    jobs = new WeakMap();
  let loading = false;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        observer.unobserve(target);
        queue.set(target, jobs.get(target));
      }
      void load();
    },
    { rootMargin: '48px' },
  );

  /** Une seule miniature en cours évite de monopoliser le canal MQTT de la machine. */
  async function load() {
    if (loading) return;
    loading = true;
    try {
      while (queue.size) {
        const [host, job] = queue.entries().next().value;
        queue.delete(host);
        if (!host.isConnected || !isCurrent(job.context)) continue;
        let cached = cache.get(job.key);
        if (!cached || cached.expires <= Date.now()) {
          const { context, file } = job;
          let image = null;
          try {
            const result = await request('/preview', {
              method: 'POST',
              printerKey: context.printer,
              timeoutMs: 20000,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                source: context.source,
                handle: file.handle,
                name: file.name,
                path: context.path,
              }),
            });
            image = result.image || null;
          } catch {}
          cached = { image, expires: Date.now() + (image ? 300000 : 30000) };
          cache.delete(job.key);
          cache.set(job.key, cached);
          while (cache.size > 20) cache.delete(cache.keys().next().value);
        }
        if (host.isConnected && isCurrent(job.context)) show(host, job.file, cached.image);
      }
    } finally {
      loading = false;
    }
  }

  /** Le nom reste lisible si le fichier n’a pas d’image ou si son décodage échoue. */
  function show(host, file, src) {
    const unavailable = () => {
      host.removeAttribute('aria-busy');
      host.dataset.previewState = 'unavailable';
      host.setAttribute('role', 'group');
      host.setAttribute('aria-label', tr('Aperçu indisponible'));
      host.title = tr('Aperçu indisponible');
      host.replaceChildren();
      if (file.details && Object.keys(file.details).length) {
        const details = node('button', '⋯', 'file-thumbnail-open');
        details.type = 'button';
        details.setAttribute('aria-label', tr('Détails du fichier'));
        details.onclick = () => openFilePreview(file, null);
        host.replaceChildren(details);
      }
    };
    if (!src) {
      unavailable();
      return;
    }
    const image = node('img'),
      button = node('button', null, 'file-thumbnail-open');
    image.alt = '';
    button.type = 'button';
    button.setAttribute('aria-label', tr('Agrandir l’aperçu de ') + file.name);
    button.onclick = () => openFilePreview(file, src);
    button.append(image);
    image.onload = () => {
      host.removeAttribute('aria-busy');
      host.dataset.previewState = 'ready';
      host.removeAttribute('role');
      host.removeAttribute('aria-label');
      host.title = '';
      host.replaceChildren(button);
    };
    image.onerror = unavailable;
    image.src = src;
  }

  /** Prépare une vignette liée au dossier, à la source et à la cible de la ligne. */
  function create(file, context) {
    const host = node('span', null, 'file-thumbnail');
    host.setAttribute('aria-busy', 'true');
    host.dataset.previewState = 'loading';
    const key = JSON.stringify([
      context.printer,
      context.source,
      context.path,
      file.handle,
      file.name,
      file.size_mb,
    ]);
    jobs.set(host, { file, context, key });
    host.title = tr('Chargement de l’aperçu');
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) show(host, file, cached.image);
    else observer.observe(host);
    return host;
  }
  return {
    create,
    reset() {
      observer.disconnect();
      queue.clear();
    },
  };
}
