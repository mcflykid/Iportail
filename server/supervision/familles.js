import { baieSynologyValide, MAX_BAIES_SYNOLOGY } from '../sources/disques.js';
import { detailConteneurs, messageNotification } from './centre-notifications.js';
import { RETOUR_PROCESSEUR, SEUIL_PROCESSEUR } from './rapport-modele.js';

// Les noms Docker validés ne servent qu’au texte de l’alerte privée, sans être enregistrés comme mesures.
// Les textes viennent de la table des notifications précises (une seule table pour le Centre et Discord).
const NOMBRE = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null;

export function issuesDepuisMesures(mesures, estActif = () => false, conteneursEnDefaut = [], disquesAttendus) {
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
    1, 1, 'RAID du serveur dégradé.', 'RAID du serveur rétabli.');
  seuil('temperature', 'temperature', mesures.temperature, SEUIL_PROCESSEUR, RETOUR_PROCESSEUR, ['serveur-chaud', 'serveur-refroidi']);
  seuil('volume', 'espace', mesures.volume, 90, 88, ['volume-plein', 'volume-libere'], 'principal');
  simple('memoire', mesures.memoire, 80, 78, 'Mémoire Serveur au-dessus de 80 %.', 'Mémoire Serveur revenue sous 78 %.');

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
  for (let baie = 1; baie <= MAX_BAIES_SYNOLOGY; baie++) {
    seuil(`synology:baie:${baie}:temperature`, 'synology', mesures[`nas_t_${baie}`], 55, 52,
      ['baie-chaude', 'baie-refroidie'], String(baie));
    drapeau(`synology:baie:${baie}:disque`, 'synology', mesures[`nas_disk_${baie}`], ['disque-defaut', 'disque-retabli'], String(baie));
  }
  const nombreBaies = NOMBRE(mesures.nas_count);
  if (baieSynologyValide(disquesAttendus) && Number.isInteger(nombreBaies) && nombreBaies >= 0) {
    pousser('synology:inventaire', 'synology', nombreBaies < disquesAttendus, ['disques-manquants', 'disques-revenus'], String(nombreBaies));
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

const NOM_MAINTENANCE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const IMAGE_MAINTENANCE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,59})?$/;
const VERSION_MAINTENANCE = /^v?(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})(?:[-+][A-Za-z0-9.-]{1,24})?$/;

function listeMaintenance(liste) {
  if (!Array.isArray(liste) || liste.length > 100) return null;
  const resultat = new Map();
  for (const element of liste) {
    if (!NOM_MAINTENANCE.test(element?.nom ?? '') || /(?:^|[^0-9])\d{1,3}(?:\.\d{1,3}){3}(?![0-9])/.test(element.nom) ||
      !['running', 'exited', 'created', 'restarting', 'paused', 'dead', 'inconnu'].includes(element.etat)) continue;
    const image = typeof element.image === 'string' && IMAGE_MAINTENANCE.test(element.image) ? element.image : null;
    const version = typeof element.version === 'string' && VERSION_MAINTENANCE.test(element.version) ? element.version : null;
    const empreinteImage = typeof element.empreinteImage === 'string' && /^[a-f0-9]{16}$/.test(element.empreinteImage)
      ? element.empreinteImage : null;
    const empreinteConteneur = typeof element.empreinteConteneur === 'string' && /^[a-f0-9]{16}$/.test(element.empreinteConteneur)
      ? element.empreinteConteneur : null;
    resultat.set(element.nom, { nom: element.nom, etat: element.etat, image, version, empreinteImage, empreinteConteneur });
  }
  return resultat;
}

// La notification ne reçoit que des noms validés et des tags d’image débarrassés des hôtes et digests.
export function comparerInventairesMaintenance(avant, courant) {
  const ancien = listeMaintenance(avant), actuel = listeMaintenance(courant);
  if (!ancien || !actuel) return [];
  const resultats = [];
  const ajoutes = [...actuel.keys()].filter((nom) => !ancien.has(nom)).sort();
  const retires = [...ancien.keys()].filter((nom) => !actuel.has(nom)).sort();
  if (ajoutes.length) resultats.push({ variante: 'conteneurs-ajoutes', detail: detailConteneurs(ajoutes) });
  if (retires.length) resultats.push({ variante: 'conteneurs-retires', detail: detailConteneurs(retires) });
  for (const nom of [...actuel.keys()].filter((id) => ancien.has(id)).sort()) {
    const precedent = ancien.get(nom), present = actuel.get(nom);
    if ((precedent.empreinteImage || present.empreinteImage) && precedent.empreinteImage !== present.empreinteImage) {
      const ancienneValeur = precedent.version ?? precedent.image?.split(':').at(-1) ?? 'inconnue';
      const nouvelleValeur = present.version ?? present.image?.split(':').at(-1) ?? 'inconnue';
      const detail = `${nom}|${ancienneValeur}|${nouvelleValeur}`;
      if (detail.length <= 190) resultats.push({ variante: 'docker-image', detail });
    }
    if ((precedent.empreinteConteneur || present.empreinteConteneur) && precedent.empreinteConteneur !== present.empreinteConteneur)
      resultats.push({ variante: 'conteneurs-modifies', detail: nom });
    if (precedent.etat !== present.etat) resultats.push({ variante: 'conteneurs-etat', detail: nom });
  }
  return resultats;
}

export function normaliserInventaireMaintenance(liste) {
  const valide = listeMaintenance(liste);
  return valide ? [...valide.values()] : null;
}
