export function reglerZoom(actuel, sens) {
  return sens === 0 ? 100 : Math.min(200, Math.max(100, actuel + Math.sign(sens) * 25));
}

export async function capturerImage(video) {
  if (!video || video.hidden || video.readyState < 2) return null;
  const { videoWidth: largeur, videoHeight: hauteur } = video;
  if (![largeur, hauteur].every(n => Number.isSafeInteger(n) && n > 0) || largeur * hauteur > 8_294_400) return null;
  try {
    const toile = document.createElement('canvas');
    toile.width = largeur;
    toile.height = hauteur;
    toile.getContext('2d').drawImage(video, 0, 0);
    return await new Promise(resolve => toile.toBlob(resolve, 'image/png'));
  } catch { return null; }
}
