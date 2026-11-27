// Mise en forme d’un bilan à partir des relevés privés. Seuls des compteurs en sortent.
import { clientConfigure, decalerJour, jourParis, nombre } from '../sources/commun.js';
import { rapportPngDonnees } from './rapport-png.js';

const JOUR = 86_400_000;
const VOLUMES = [['volume_systeme', 'Système'], ['volume_data', 'Data'], ['volume_home', 'Home']];
const NAS_VOLUME = ['nas_volume', 'Volume'];
const PAGE_TAUTULLI = 250;
const MAX_LIGNES_TAUTULLI = 2000;

export function creerLecteurActiviteBilan(env) {
  const ouvrir = clientConfigure(env.TAUTULLI_URL, env.TAUTULLI_API_KEY_FILE, env.TAUTULLI_API_KEY);
  if (!ouvrir) return null;
  return async (date) => {
    const client = await ouvrir();
    const signal = AbortSignal.timeout(4000);
    const joueurs = new Set();
    let lectures = 0, secondes = 0, filmsSemaine = 0, episodesSemaine = 0, position = 0, totalAttendu;
    do {
      const parametres = new URLSearchParams({
        cmd: 'get_history', grouping: '0', after: decalerJour(jourParis(date - 7 * JOUR), -1),
        order_column: 'date', order_dir: 'desc', start: String(position), length: String(PAGE_TAUTULLI),
      });
      const { response } = await client.json('/api/v2?' + parametres, { headers: { 'X-Api-Key': client.secret } }, signal);
      const page = response?.data;
      const lignes = page?.data, total = nombre(page?.recordsFiltered);
      if (response?.result !== 'success' || !Array.isArray(lignes) || lignes.length > PAGE_TAUTULLI
          || !Number.isSafeInteger(total) || total > MAX_LIGNES_TAUTULLI || total < position + lignes.length
          || (!lignes.length && position < total) || (totalAttendu !== undefined && totalAttendu !== total)) {
        throw new Error('Activité Plex indisponible');
      }
      for (const ligne of lignes) {
        const debut = 1000 * (nombre(ligne.started) || nombre(ligne.date));
        if (!(debut >= date - 7 * JOUR && debut <= date)) continue;
        if (ligne.media_type === 'movie') filmsSemaine++;
        if (ligne.media_type === 'episode') episodesSemaine++;
        if (debut < date - JOUR) continue;
        lectures++;
        const duree = nombre(ligne.duration);
        if (duree > 0 && duree <= JOUR / 1000) secondes += duree;
        const utilisateur = nombre(ligne.user_id);
        if (Number.isSafeInteger(utilisateur) && utilisateur > 0) joueurs.add(utilisateur);
      }
      totalAttendu = total;
      position += lignes.length;
    } while (position < totalAttendu);
    return { lectures, minutes: Math.floor(secondes / 60), spectateurs: joueurs.size, filmsSemaine, episodesSemaine };
  };
}

function dernier(historique, cle) {
  return historique.findLast((releve) => Number.isFinite(releve?.[cle]))?.[cle];
}

const forme = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
function afficher(valeur, unite) {
  return Number.isFinite(valeur) ? forme.format(valeur) + ' ' + unite : 'indisponible';
}

const HEURE_TEXTE = /^Bilan Iportail · \d{4}-\d{2}-\d{2} (\d{2}):(\d{2}) /;

// Baies du NAS connues d’après l’historique (jusqu’à 8).
function baiesNas(historique) {
  const nombre = Math.max(0, Math.min(8, Math.floor(dernier(historique, 'nas_count') ?? 0)));
  const indices = nombre ? Array.from({ length: nombre }, (_, i) => i + 1)
    : Array.from({ length: 8 }, (_, i) => i + 1).filter((i) =>
      historique.some((releve) => Number.isFinite(releve?.['nas_t_' + i])));
  return indices.map((i) => ({ nom: 'Baie ' + i, cle: 'nas_t_' + i, temperature: dernier(historique, 'nas_t_' + i), seuil: 55 }));
}

// Image du bilan d’un équipement (NAS ou imprimante 3D), même gabarit et même cadence que le bilan Serveur.
export function imageBilanEquipement(groupe, { texte, moment, historique, journal = {}, collecte = {} }) {
  const [, hh = '21', mm = '00'] = HEURE_TEXTE.exec(texte) ?? [];
  const dernierReleve = historique.findLast((releve) => Number.isFinite(releve?.date));
  const commun = { date: dernierReleve?.date ?? null, heure: hh + ':' + mm, heureBilan: Number(hh), moment, historique };
  if (groupe === 'synology') {
    return rapportPngDonnees({
      ...commun, nasDisques: baiesNas(historique), nasRaid: dernier(historique, 'nas_raid'),
      smb: dernier(historique, 'nas_smb') === undefined ? undefined : dernier(historique, 'nas_smb') === 1,
      dsmDisponible: dernier(historique, 'nas_maj') === 1,
    }, 'synology');
  }
  return rapportPngDonnees({
    ...commun, etat: collecte.kobra, avancement: collecte.avancement, restant: collecte.restant,
    impressions: (journal.impressions ?? []).map(({ date, type, minutes }) => ({ date, etat: type === 'impression-terminee' ? 'terminee' : 'arretee', minutes })),
    ace: { humidite: dernier(historique, 'ace_humidite'), temperature: dernier(historique, 'ace_temperature'), sechage: collecte.sechage },
  }, 'anycubic');
}

export function completerBilan(texte, historique, { disques = [], plex, alertes, docker, moment } = {}) {
  // Le moteur donne au plus les 288 emplacements d’une journée, lacunes comprises.
  const temperatures = disques.slice(0, 11).map(({ dev }, i) => ['t_' + dev, 'Disque ' + (i + 1)]);
  const baies = Array.from({ length: 8 }, (_, i) => ['nas_t_' + (i + 1), 'Baie ' + (i + 1)]);
  const actifs = (colonnes) => colonnes.filter(([cle]) => dernier(historique, cle) !== undefined);
  const volume = actifs(VOLUMES).length ? VOLUMES : [['volume', 'Volume']];
  const dernierReleve = historique.findLast((releve) => Number.isFinite(releve?.date));
  const compteursDocker = docker ?? { actifs: dernier(historique, 'dockerActifs'), enDefaut: dernier(historique, 'dockerEnDefaut') };
  const capacites = VOLUMES.flatMap(([cle, nom]) => {
    const valeur = dernier(historique, cle);
    if (valeur === undefined) return [];
    const debut = historique.find((releve) => Number.isFinite(releve?.date) && Number.isFinite(releve?.[cle]));
    const fin = dernierReleve?.date;
    const avant = debut && Number.isFinite(fin) && fin - debut.date >= 20 * 60 * 60 * 1000 ? debut[cle] : undefined;
    return [{ nom, pourcentage: valeur, ...(avant === undefined ? {} : { avant }) }];
  });
  const nasDisques = baiesNas(historique);
  const [, hh = '21', mm = '00'] = HEURE_TEXTE.exec(texte) ?? [];
  const heureBilan = Number(hh);
  const image = rapportPngDonnees({
    date: dernierReleve?.date ?? null, heureBilan, heure: hh + ':' + mm, moment, historique, disques, volumes: capacites,
    nasDisques, nasRaid: dernier(historique, 'nas_raid'), plex, alertes,
    raidDegrades: dernier(historique, 'raidDegrades'), docker: compteursDocker,
  });
  const valeurs = (colonnes, unite) => actifs(colonnes).map(([cle, nom]) => nom + ' ' + afficher(dernier(historique, cle), unite)).join(' · ');
  const lignes = [
    texte,
    'Santé · RAID : ' + afficher(dernier(historique, 'raidDegrades'), 'membre(s) manquant(s)'),
    Number.isSafeInteger(alertes) ? 'Alertes actives · ' + alertes : '',
    Number.isSafeInteger(compteursDocker.actifs) && Number.isSafeInteger(compteursDocker.enDefaut)
      ? 'Docker · ' + compteursDocker.actifs + ' actif(s), ' + compteursDocker.enDefaut + ' en défaut' : '',
    'Volumes Serveur · ' + (valeurs(volume, '%') || 'mesures indisponibles'),
    'Températures du serveur · ' + (valeurs([['temperature', 'Processeur'], ...temperatures], '°C') || 'mesures indisponibles'),
    'DS1813+ · ' + (valeurs([NAS_VOLUME], '%') || 'volume indisponible')
      + (valeurs(baies, '°C') ? ' · ' + valeurs(baies, '°C') : ''),
    plex ? 'Plex · ' + plex.lectures + ' lecture(s), ' + plex.minutes + ' min, ' + plex.spectateurs
      + ' spectateur(s) sur 24 h · ' + plex.filmsSemaine + ' film(s), ' + plex.episodesSemaine + ' épisode(s) sur 7 j' : '',
  ].filter(Boolean);
  return { texte: lignes.join('\n').slice(0, 1800), image };
}
