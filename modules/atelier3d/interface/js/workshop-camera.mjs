import { $, message, serverText, set, tr } from './workshop-ui.mjs';

const CAMERA_PRESENCE_INTERVAL_MS = 45000;

/** Possède le lecteur et ses générations sans partager ses identifiants avec les autres panneaux. */
export function createCamera(request, getPrinter) {
  let client = null,
    track = null,
    viewer = null,
    sdkPromise = null;
  let generation = 0,
    releasePending = Promise.resolve(),
    zoom = 1,
    wanted = false;
  let presenceTimer = null,
    presencePending = false;

  /**
   * Affiche l’état dans l’en-tête de la carte et du Résumé, et le dit dans le cadre de la vidéo.
   * `view.label` : mot court de l’en-tête de la page Caméra (le Résumé garde `text`) ;
   * `view.icon` et `view.detail` : pictogramme et phrase écrits dans le cadre, lisibles sans survol.
   */
  function cameraState(text, state, view = {}) {
    set('summary-camera-state', text);
    set('camera-state', view.label ?? text);
    for (const id of ['camera-state', 'summary-camera-state']) $(id).dataset.visualState = state;
    const placeholder = $('camera-wrapper').querySelector('.camera-placeholder');
    placeholder.dataset.icon = view.icon ?? (state === 'error' ? 'error' : state === 'idle' ? 'off' : 'wait');
    set('camera-message-title', view.title ?? view.label ?? text);
    set('camera-message-text', view.detail ?? '');
  }

  /** Dit dans le cadre pourquoi il n’y a pas d’image, avec la suite à donner. */
  const OFF = () => ({
    icon: 'off',
    title: tr('Caméra non connectée'),
    detail: tr('La caméra ne s’allume que sur votre demande.'),
  });
  const detail = (text) => () => ({ detail: tr(text) });
  const OPENING = detail('La session vidéo s’ouvre.');
  const WAITING = detail('La caméra est connectée, l’image n’est pas encore arrivée.');
  const STOPPED = detail('La vidéo s’est arrêtée. Allumez la caméra pour la reprendre.');
  const INTERRUPTED = detail('La vidéo s’est arrêtée de façon inattendue. Allumez la caméra pour la relancer.');
  const EXPIRED = detail('Le Cloud a fermé la session. Allumez la caméra pour en ouvrir une nouvelle.');
  const CAPTURE_BUTTONS = ['summary-camera-capture', 'camera-capture'];
  /** La capture n’a de sens que lorsqu’une image est affichée. */
  function captureReady(ready) {
    for (const id of CAPTURE_BUTTONS) $(id).disabled = !ready;
  }

  /** L’accueil montre le lecteur seulement quand l’utilisateur a allumé la caméra. */
  function showWanted(on) {
    for (const element of document.querySelectorAll('[data-camera-when]'))
      element.hidden = (element.dataset.cameraWhen === 'on') !== on;
    captureReady(!!track);
  }

  // La vue mur peut réutiliser les images d’un lecteur ouvert sans créer de session Cloud.
  const wall = typeof BroadcastChannel === 'function' ? new BroadcastChannel('cloud-page-wall-camera') : null;
  let frameAt = 0;
  if (wall) wall.onmessage = ({data}) => {
    if (data?.kind !== 'request' || !viewer || data.printer !== viewer.printer ||
        typeof data.request !== 'string' || Date.now() - frameAt < 750) return;
    const video = $('camera-video').querySelector('video');
    if (!track || !video?.videoWidth || video.readyState < 2) return;
    frameAt = Date.now();
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(960, video.videoWidth);
    canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
    try {
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      wall.postMessage({kind:'frame', request:data.request, printer:viewer.printer, image:canvas.toDataURL('image/jpeg', .75)});
    } catch {
      // L’aperçu de tâche reste disponible si le navigateur interdit la capture du flux.
    }
  };

  function stopPresence() {
    if (presenceTimer !== null) clearInterval(presenceTimer);
    presenceTimer = null;
  }

  async function signalPresence(target) {
    if (
      presencePending ||
      document.visibilityState !== 'visible' ||
      viewer !== target ||
      !client
    )
      return;
    presencePending = true;
    try {
      // Ce battement local évite de redemander une session Cloud pour garder un spectateur actif.
      await request('/camera-presence', {
        method: 'POST',
        printerKey: target.printer,
        headers: { 'X-Camera-Viewer': target.id },
        timeoutMs: 5000,
      });
    } catch (error) {
      // Une panne réseau attend le prochain battement ; ce signal local n’a aucun ordre à rejouer.
      if (error.cameraPresenceExpired && viewer === target) {
        const closing = await close();
        if (closing === generation) cameraState(tr('Session caméra expirée'), 'error', EXPIRED());
      }
    } finally {
      presencePending = false;
    }
  }

  function startPresence(target) {
    stopPresence();
    presenceTimer = setInterval(() => void signalPresence(target), CAMERA_PRESENCE_INTERVAL_MS);
  }

  function refreshVisiblePresence() {
    if (document.visibilityState === 'visible' && viewer && client)
      void signalPresence(viewer);
  }

  function loadSdk() {
    if (!sdkPromise)
      sdkPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/imprimante-api/ui/js/agora-rtc.js';
        script.onload = () => resolve(window.AgoraRTC);
        script.onerror = () => reject(new Error(tr('Le lecteur vidéo n’a pas pu être chargé.')));
        document.head.append(script);
      });
    return sdkPromise;
  }

  /** Garde la fermeture réseau awaitable et borne l’attente pour laisser le navigateur terminer. */
  function releaseViewer(options) {
    releasePending = request('/camera-close', { ...options, timeoutMs: 7000, keepalive: true }).catch(() => {});
    return releasePending;
  }

  async function close() {
    const previous = viewer;
    viewer = null;
    stopPresence();
    const released = previous
      ? releaseViewer({
          method: 'POST',
          printerKey: previous.printer,
          headers: { 'X-Camera-Viewer': previous.id },
        })
      : releasePending;
    wanted = false;
    const closing = ++generation;
    $('camera-start').disabled = $('camera-start').hidden = false;
    $('camera-stop').disabled = $('camera-stop').hidden = true;
    track?.stop();
    track = null;
    showWanted(false);
    $('camera-video').replaceChildren();
    cameraState(tr('Caméra éteinte'), 'idle', OFF());
    const old = client;
    client = null;
    const left = old ? Promise.resolve().then(() => old.leave()).catch(() => {}) : Promise.resolve();
    await Promise.all([released, left]);
    return closing;
  }

  async function open() {
    let opening;
    try {
      const closing = await close();
      if (closing !== generation) return;
      opening = ++generation;
      wanted = true;
      $('camera-start').disabled = $('camera-start').hidden = true;
      $('camera-stop').disabled = $('camera-stop').hidden = false;
      showWanted(true);
      cameraState(tr('Connexion en cours…'), 'loading', OPENING());
      delete $('camera-state').dataset.tooltip;
      const sdk = await loadSdk();
      if (opening !== generation) return;
      sdk.setLogLevel(3);
      viewer = { id: crypto.randomUUID(), printer: getPrinter() };
      const options = {
        method: 'POST',
        printerKey: viewer.printer,
        headers: { 'X-Camera-Viewer': viewer.id },
      };
      const session = await request('/camera-session', options);
      if (opening !== generation) {
        releaseViewer(options);
        return;
      }
      const mine = sdk.createClient({ mode: 'live', codec: 'h264', role: 'host' });
      client = mine;
      const current = () => opening === generation && client === mine;
      const subscribe = async (user) => {
        if (!current()) return;
        await mine.subscribe(user, 'video');
        if (!current()) return;
        track = user.videoTrack;
        track.play('camera-video');
        captureReady(true);
        cameraState(tr('Caméra connectée'), 'ready');
      };
      mine.on('user-published', (user, type) => {
        if (type === 'video')
          subscribe(user).catch(() => {
            if (current()) cameraState(tr('Flux vidéo indisponible'), 'error');
          });
      });
      mine.on('user-unpublished', () => {
        if (current()) cameraState(tr('Flux vidéo interrompu'), 'error', INTERRUPTED());
      });
      mine.on('user-left', () => {
        if (current()) cameraState(tr('Caméra déconnectée'), 'idle', { icon: 'off', ...STOPPED() });
      });
      let renewing = false;
      mine.on('token-privilege-will-expire', async () => {
        if (!current() || renewing) return;
        renewing = true;
        try {
          const updated = await request('/camera-session', options);
          if (!current()) {
            releaseViewer(options);
            return;
          }
          // Un jeton Agora d’une autre session ne peut pas prolonger le canal déjà rejoint.
          const sameSession = ['appid', 'channel', 'client_uid', 'encryption_mode', 'encryption_key', 'encryption_kdf_salt']
            .every((field) => updated[field] === session[field]);
          if (!sameSession || typeof updated.rtc_token !== 'string' || !updated.rtc_token) {
            cameraState(tr('Session caméra expirée'), 'error', EXPIRED());
            return;
          }
          await mine.renewToken(updated.rtc_token);
        } catch {
          if (current()) cameraState(tr('Session caméra expirée'), 'error', EXPIRED());
        } finally {
          renewing = false;
        }
      });
      const salt = Uint8Array.from(atob(session.encryption_kdf_salt), (character) =>
        character.charCodeAt(0),
      );
      mine.setEncryptionConfig(
        String(session.encryption_mode).toLowerCase().replaceAll('_', '-'),
        session.encryption_key,
        salt,
      );
      await mine.setClientRole('host');
      await mine.join(
        session.appid,
        session.channel,
        session.rtc_token || null,
        session.client_uid || null,
      );
      if (opening !== generation) {
        await mine.leave();
        return;
      }
      startPresence(viewer);
      await Promise.all(mine.remoteUsers.filter((user) => user.hasVideo).map(subscribe));
      if (current())
        cameraState(
          track ? tr('Caméra connectée') : tr('En attente de la vidéo'),
          track ? 'ready' : 'waiting',
          track ? {} : WAITING(),
        );
    } catch (error) {
      if (opening !== generation) return;
      const closing = await close();
      if (closing !== generation) return;
      const known = ['missing_credentials', 'invalid_format', 'unsupported_transport'].includes(
        error.cameraReason,
      );
      const reason = known ? error.message : tr('La session vidéo ne peut pas être ouverte pour le moment.');
      // L’en-tête de la page garde le mot court ; la raison est écrite dans le cadre, plus seulement au survol.
      cameraState(known ? error.message : tr('Caméra indisponible'), 'error', {
        label: tr('Caméra indisponible'),
        detail: reason,
      });
      $('camera-state').dataset.tooltip = reason;
    }
  }

  function renderZoom() {
    $('camera-video').style.transform = `scale(${zoom})`;
    set('zoom-label', `${Math.round(zoom * 100)} %`);
  }

  /** Enregistre l’image affichée sur l’ordinateur ; rien n’est envoyé à l’imprimante ni au Cloud. */
  function capture() {
    const video = $('camera-video').querySelector('video');
    if (!track || !video?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    try {
      canvas.getContext('2d').drawImage(video, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) return message(tr('La capture n’a pas pu être enregistrée.'), true);
        const link = document.createElement('a');
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
        link.href = URL.createObjectURL(blob);
        link.download = `camera-${stamp}.jpg`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }, 'image/jpeg', 0.92);
    } catch {
      message(tr('La capture n’a pas pu être enregistrée.'), true);
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('camera-wrapper').requestFullscreen();
  }

  $('camera-start').onclick = open;
  $('camera-stop').onclick = close;
  $('summary-camera-start').onclick = open;
  $('summary-camera-stop').onclick = close;
  for (const id of CAPTURE_BUTTONS) $(id).onclick = capture;
  $('summary-camera-fullscreen').onclick = toggleFullscreen;
  document.addEventListener('visibilitychange', refreshVisiblePresence);
  for (const [id, change] of [
    ['zoom-in', 0.25],
    ['zoom-out', -0.25],
  ]) {
    $(id).onclick = () => {
      zoom = Math.min(4, Math.max(1, zoom + change));
      renderZoom();
    };
  }
  $('zoom-reset').onclick = () => {
    zoom = 1;
    renderZoom();
  };
  $('fullscreen').onclick = toggleFullscreen;

  return {
    open,
    close,
    /** Un seul lecteur sert l’accueil et l’onglet Caméra : il suit l’onglet affiché sans rouvrir de session. */
    attach(tab) {
      const wrapper = $('camera-wrapper');
      const target = tab === 'summary' ? $('summary-camera-slot') : $('tab-camera').querySelector('.camera-picture');
      if (!target || wrapper.parentElement === target) return;
      target.append(wrapper);
      const video = wrapper.querySelector('video');
      // Un lecteur déplacé reste normalement en lecture ; on le relance au cas où le navigateur l’aurait suspendu.
      if (video?.paused) video.play().catch(() => {});
    },
    get hasVideo() {
      return !!track;
    },
    updateDiagnostic(diagnostic) {
      if (wanted && !track && diagnostic)
        cameraState(serverText(diagnostic.message, 'Pas de diagnostic traduit pour cet événement.'), 'error');
    },
  };
}
