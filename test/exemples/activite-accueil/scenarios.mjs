const film = { titre: 'Une nuit à l’observatoire', progression: 42, restant: 51, resolution: '1080p', mode: 'direct' };

export const scenarios = {
  absence: { lectures: [], annonce: 'Aucune activité Plex' },
  lecture: { lectures: [{ ...film, etat: 'lecture' }], annonce: 'En cours de lecture' },
  pause: { lectures: [{ ...film, etat: 'pause' }], annonce: 'En pause' },
  fin: { lectures: [], annonce: 'Lecture terminée' },
};
