export function etatInitialCameraAtelier(disponible) {
  return disponible
    ? { texte: 'Vérification de l’état…', aideVisible: true }
    : { texte: 'Visionneuse de caméra indisponible.', aideVisible: false };
}
