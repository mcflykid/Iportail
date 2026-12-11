let son;

export function autoriserSon() {
  // Le contexte audio doit être créé pendant un geste. Son échec laisse les états visuels disponibles.
  try { son ??= new AudioContext(); void son.resume().catch(() => {}); } catch { /* Audio indisponible. */ }
}

export function sonner() {
  if (son?.state !== 'running') return () => {};
  const notes = new Set();
  try {
    const debut = son.currentTime;
    for (let i = 0; i < 6; i++) {
      const note = son.createOscillator(), volume = son.createGain();
      note.frequency.value = i % 2 ? 660 : 880;
      volume.gain.value = .2;
      note.connect(volume).connect(son.destination);
      note.addEventListener('ended', () => {
        notes.delete(note);
        note.disconnect();
        volume.disconnect();
      }, { once: true });
      note.start(debut + i * .3);
      notes.add(note);
      note.stop(debut + i * .3 + .2);
    }
  } catch { /* Le contexte a pu être suspendu entre-temps. */ }
  return () => { for (const note of notes) note.stop(); };
}
