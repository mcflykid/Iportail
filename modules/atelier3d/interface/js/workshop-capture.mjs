import { $, formatText, message, serverText, tr } from './workshop-ui.mjs';
import { workshopState } from './workshop-state.mjs';

const CAPTURE_URL = '/imprimante-api/diagnostic/capture';
const FILE_NAME = 'capture-imprimante.json';
// Durées annoncées par le serveur ; ces valeurs ne servent que si une réponse ne les donne pas.
const DEFAULT_WINDOW = 300;
const DEFAULT_DOWNLOAD = 1800;

/**
 * Capture de diagnostic par imprimante (#491) : cinq minutes d’écoute des rapports déjà reçus, puis un fichier
 * qui ne contient que les noms et les types des champs. Aucun ordre n’est envoyé à l’imprimante ni au cloud.
 * Le serveur ne garde qu’une capture par compte ; l’état affiché se déduit de son âge, relu à l’ouverture des réglages.
 */
export function createCapture() {
  let printer = null;
  let startedAt = 0;
  let windowSeconds = DEFAULT_WINDOW;
  let downloadSeconds = DEFAULT_DOWNLOAD;
  let timer = 0;
  let kind = 'idle';
  let busy = false;
  // Une capture déjà finie à l’ouverture de la page n’a plus d’âge connu : seul le serveur dit si elle a expiré.
  let expiryKnown = true;

  const headers = (key) => (key ? { 'X-Printer-Key': key } : {});
  const elapsed = () => (performance.now() - startedAt) / 1000;
  const minutes = (seconds) => Math.max(1, Math.ceil(seconds / 60));

  /** Appel de l’interface vers le serveur de l’atelier, avec l’imprimante choisie dans l’en-tête. */
  async function call(method, key, etatSeul = false) {
    const response = await fetch(CAPTURE_URL, {
      method,
      cache: 'no-store',
      headers: { ...headers(key), ...(etatSeul && { 'X-Capture-State': '1' }) },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) {
      window.location.assign('/login');
      throw new Error(tr('Session expirée. Reconnectez-vous avant toute nouvelle action.'));
    }
    return response;
  }

  async function failure(response, fallback) {
    const text = (await response.text().catch(() => '')).trim();
    return new Error(text && !text.startsWith('{') && !text.startsWith('<') ? serverText(text, fallback) : tr(fallback));
  }

  function render() {
    const left = elapsed();
    if (kind === 'recording' && left >= windowSeconds) kind = 'ready';
    if (kind === 'ready' && expiryKnown && left >= downloadSeconds) kind = 'expired';
    const recording = kind === 'recording';
    const ready = kind === 'ready';
    const text = {
      idle: tr('Cinq minutes d’écoute : noms et types des champs reçus, sans leurs valeurs. Rien n’est envoyé à l’imprimante.'),
      expired: tr('La dernière capture n’est plus disponible. Lancez-en une nouvelle.'),
      recording: formatText(
        'Capture en cours, encore {0} min. Rien n’est envoyé au cloud ni à l’imprimante.',
        minutes(windowSeconds - left),
      ),
      ready: tr('Capture prête, à télécharger pendant trente minutes après son lancement. Relisez le fichier avant de le partager.'),
    }[kind];
    $('capture-state').textContent = text;
    $('capture-row').dataset.state = kind;
    const start = $('capture-start');
    start.textContent = tr(recording ? 'Capture en cours' : ready ? 'Nouvelle capture' : 'Lancer une capture');
    start.disabled = recording || busy;
    $('capture-download').hidden = !ready;
    $('capture-download').disabled = busy;
    clearTimeout(timer);
    // Le texte ne change qu’une fois par minute : le lecteur d’écran n’annonce pas un décompte à la seconde.
    if (recording || (ready && expiryKnown)) {
      const next = (recording ? windowSeconds : downloadSeconds) - left;
      timer = setTimeout(render, Math.min(30000, Math.max(250, next * 1000 + 50)));
    }
  }

  function track(key, elapsedSeconds, windowLength, downloadLength, known = true) {
    printer = key;
    expiryKnown = known;
    startedAt = performance.now() - elapsedSeconds * 1000;
    windowSeconds = windowLength || DEFAULT_WINDOW;
    downloadSeconds = downloadLength || DEFAULT_DOWNLOAD;
    kind = elapsedSeconds < windowSeconds ? 'recording' : 'ready';
    render();
  }

  function forget(key, next = 'idle') {
    printer = key;
    kind = next;
    render();
  }

  $('capture-start').onclick = async () => {
    if (busy) return;
    const key = workshopState.selectedPrinter;
    busy = true;
    render();
    try {
      const response = await call('POST', key);
      if (!response.ok) throw await failure(response, 'La capture n’a pas pu démarrer.');
      const data = await response.json();
      if (key === workshopState.selectedPrinter) track(key, 0, data.window_seconds, data.download_seconds);
    } catch (error) {
      message(error.message, true);
    } finally {
      busy = false;
      render();
    }
  };

  $('capture-download').onclick = async () => {
    if (busy) return;
    const key = workshopState.selectedPrinter;
    busy = true;
    render();
    try {
      const response = await call('GET', key);
      if (response.status === 404) {
        forget(key, 'expired');
        throw new Error(tr('La dernière capture n’est plus disponible. Lancez-en une nouvelle.'));
      }
      if (!response.ok) throw await failure(response, 'Le téléchargement de la capture a échoué.');
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement('a'), { href: url, download: FILE_NAME });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (error) {
      message(error.message, true);
    } finally {
      busy = false;
      render();
    }
  };

  /** À l’ouverture des réglages : relit l’état de la capture de l’imprimante choisie (le fichier lui-même n’est pas gardé). */
  async function enter() {
    const key = workshopState.selectedPrinter;
    if (printer === key && kind !== 'idle' && kind !== 'expired') return;
    if (printer !== key) forget(key);
    try {
      const response = await call('GET', key, true);
      if (key !== workshopState.selectedPrinter || busy) return;
      if (response.status === 404) return forget(key);
      if (!response.ok) return;
      const { capture } = await response.json();
      if (key !== workshopState.selectedPrinter || busy) return;
      if (capture && Number.isFinite(capture.elapsed_seconds) && capture.elapsed_seconds < DEFAULT_DOWNLOAD)
        track(key, capture.elapsed_seconds, capture.window_seconds, DEFAULT_DOWNLOAD, capture.recording === true);
    } catch {
      // Sans réponse, le bouton « Lancer une capture » reste disponible.
    }
  }

  render();
  return { enter };
}
