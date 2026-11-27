import { detailConteneurs, messageNotification } from './centre-notifications.js';

// Les noms Docker validés ne servent qu’au texte de l’alerte privée, sans être enregistrés comme mesures.
// Les textes viennent de la table des notifications précises (une seule table pour le Centre et Discord).
const NOMBRE = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null;

export function issuesDepuisMesures(mesures, estActif = () => false, conteneursEnDefaut = []) {
  const issues = [];
  // Ajoute l’issue avec ses deux variantes (incident, retour) et le détail validé qui dit « où ».
  const pousser = (nom, famille, presente, [debut, fin], detail = null) => {
    const variante = presente ? debut : fin;
    issues.push({ nom, famille, presente, variante, detail,
      incident: messageNotification(famille, debut, detail, true), retabli: messageNotification(famille, fin, detail, true) });
  };
  const seuil = (nom, famille, valeur, normal, retour, variantes, detail) => {
    const brut = NOMBRE(valeur);
    if (brut === null) return;
    const actif = Boolean(estActif(nom));
    pousser(nom, famille, brut >= (actif ? retour : normal), variantes, detail);
  };
  const drapeau = (nom, famille, valeur, variantes, detail) => {
    const brut = NOMBRE(valeur);
    if (brut !== 0 && brut !== 1) return;
    pousser(nom, famille, brut === 1, variantes, detail);
  };

  // RAID et mémoire gardent leurs variantes génériques (incident, retabli) : leur texte dit déjà quoi et où.
  const simple = (nom, valeur, normal, retour, incident, retabli) => {
    const brut = NOMBRE(valeur);
    if (brut === null) return;
    issues.push({ nom, famille: nom, presente: brut >= (estActif(nom) ? retour : normal), incident, retabli });
  };
  simple('raid', mesures.raidAnomalie ?? (NOMBRE(mesures.raidDegrades) === null ? null : Number(mesures.raidDegrades > 0)),
    1, 1, 'RAID Nexus dégradé.', 'RAID Nexus rétabli.');
  seuil('temperature', 'temperature', mesures.temperature, 55, 52, ['serveur-chaud', 'serveur-refroidi']);
  seuil('volume', 'espace', mesures.volume, 90, 88, ['volume-plein', 'volume-libere'], 'principal');
  simple('memoire', mesures.memoire, 80, 78, 'Mémoire Nexus au-dessus de 80 %.', 'Mémoire Nexus revenue sous 78 %.');

  for (const volume of ['systeme', 'data', 'home']) {
    seuil('volume_' + volume, 'espace', mesures['volume_' + volume], 80, 78, ['volume-plein', 'volume-libere'], volume);
  }
  const detailDocker = detailConteneurs(conteneursEnDefaut);
  seuil('docker', 'conteneurs', mesures.dockerEnDefaut, 1, 1, ['conteneur-arrete', 'conteneurs-sains'], detailDocker);
  seuil('systemd', 'systemd', mesures.systemdEchecs, 1, 1, ['service-echec', 'services-sains']);

  // Les disques physiques ont leur propre seuil : HDD 55 °C, SSD SATA 60 °C, NVMe 70 °C.
  for (const [cle, valeur] of Object.entries(mesures)) {
    const match = /^t_(sd[a-z]{1,24}|nvme[0-9]{1,24}n1)$/.exec(cle);
    if (!match) continue;
    const dev = match[1];
    const limite = NOMBRE(mesures['seuil_' + dev]);
    if (limite === null || limite < 40 || limite > 100) continue;
    seuil('temperature:' + dev, 'temperature', valeur, limite, limite - 3, ['disque-chaud', 'disque-refroidi'], dev);
  }

  drapeau('synology:indisponible', 'synology', mesures.nas_indisponible, ['mesures-absentes', 'mesures-revenues']);
  for (let baie = 1; baie <= 8; baie++) {
    seuil(`synology:baie:${baie}:temperature`, 'synology', mesures[`nas_t_${baie}`], 55, 52,
      ['baie-chaude', 'baie-refroidie'], String(baie));
    drapeau(`synology:baie:${baie}:disque`, 'synology', mesures[`nas_disk_${baie}`], ['disque-defaut', 'disque-retabli'], String(baie));
  }
  const nombreBaies = NOMBRE(mesures.nas_count);
  if (Number.isInteger(nombreBaies) && nombreBaies >= 0 && nombreBaies <= 8) {
    pousser('synology:inventaire', 'synology', nombreBaies < 8, ['disques-manquants', 'disques-revenus'], String(nombreBaies));
  }
  drapeau('synology:raid', 'synology', mesures.nas_raid, ['stockage-degrade', 'stockage-retabli']);
  drapeau('synology:maj', 'synology', mesures.nas_maj, ['dsm-disponible', 'dsm-a-jour']);
  drapeau('synology:scrub', 'synology', mesures.nas_scrub, ['nettoyage-en-cours', 'nettoyage-termine']);
  seuil('synology:volume', 'synology', mesures.nas_volume, 90, 88, ['volume-nas-plein', 'volume-nas-libere']);
  drapeau('synology:smb', 'synology', mesures.nas_smb, ['smb-muet', 'smb-retabli']);
  for (const [cle, valeur] of Object.entries(mesures)) {
    const match = /^cifs_([1-8])$/.exec(cle);
    if (!match) continue;
    drapeau('synology:partage:' + match[1], 'montages', valeur, ['partage-absent', 'partage-remonte'], match[1]);
  }

  return issues;
}

export function changementMisesAJour(avant, courant) {
  if (!Number.isSafeInteger(courant) || courant < 0 || avant === courant) return null;
  if (courant > 0) return messageNotification('misesajour', 'en-attente', String(courant));
  return avant > 0 ? messageNotification('misesajour', 'terminees') : null;
}

const MESSAGES_MAINTENANCE = {
  apt: 'Mise à jour de paquets du serveur (APT).',
  kernel: 'Le noyau Linux du serveur a été mis à jour.',
  docker: 'Une application (image Docker) a été mise à jour.',
  conteneurs: 'La liste des conteneurs Docker a changé.',
};

export function changementsMaintenance(avant, courant) {
  if (!avant || !courant || typeof avant !== 'object' || typeof courant !== 'object') return [];
  return Object.entries(MESSAGES_MAINTENANCE).flatMap(([cle, message]) =>
    Number.isSafeInteger(avant[cle]) && Number.isSafeInteger(courant[cle]) && avant[cle] !== courant[cle]
      ? [[cle, message]] : []);
}
