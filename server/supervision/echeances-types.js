// Libellés fixes utilisés par le registre et par le Centre de notifications.
export const ACCES_SUIVIS = {
  'dsm-certificat': { nom: 'Certificat DSM', seuil: 30, action: 'Renouveler dans DSM et confirmer la nouvelle empreinte.' },
  playstation: { nom: 'PlayStation', seuil: 10, action: 'Renouveler le NPSSO dans Réglages, puis les accès PlayStation.' },
  xbox: { nom: 'Xbox', action: 'Relancer Autoriser dans les accès Xbox.' },
  freebox: { nom: 'Freebox', action: 'Choisir Autoriser dans Réglages, puis valider sur la box.' },
  aidot: { nom: 'AiDot' },
  hue: { nom: 'Hue' },
  plex: { nom: 'Plex' },
  tautulli: { nom: 'Tautulli' },
  synology: { nom: 'Compte Synology' },
  dockhand: { nom: 'Dockhand' },
  camera: { nom: 'Caméra' },
};

export const EMPREINTE_DSM = 'Le certificat DSM a été renouvelé, confirmer la nouvelle empreinte.';
export const VARIANTES_ECHEANCE = {
  echeance30: 'L’accès arrive à échéance dans 30 jours ou moins.',
  echeance10: 'L’accès arrive à échéance dans 10 jours ou moins.',
  echeance3: 'L’accès arrive à échéance dans 3 jours ou moins.',
  echeance0: 'L’accès a expiré.',
  empreinte: EMPREINTE_DSM,
};
