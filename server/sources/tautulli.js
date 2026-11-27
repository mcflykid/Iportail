import { clientConfigure, decalerJour, jourParis, nombre, textePublic } from './commun.js';
import { cheminPlex } from './plex.js';

const MOIS_PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', month: 'long', year: 'numeric' });
const TAILLE_PAGE = 250;
const LIMITE_LIGNES = 12_000;

export function periodeClassement(arg, jour) {
  const courant = Number(jour.slice(5, 7));
  const mois = arg === undefined ? courant : arg;
  if ((typeof mois !== 'string' && typeof mois !== 'number') || !/^(?:[1-9]|1[0-2])$/.test(mois) || Number(mois) > courant) {
    throw Object.assign(new Error('Mois de classement inconnu'), { statut: 404 });
  }
  const repere = jour.slice(0, 4) + '-' + String(mois).padStart(2, '0') + '-01T12:00:00Z';
  return { mois: MOIS_PARIS.format(new Date(repere)), numero: Number(mois) };
}

function dureeAffichee(secondes) {
  const minutes = Math.floor(secondes / 60);
  const heures = Math.floor(minutes / 60);
  return heures ? heures + ' h ' + (minutes % 60) + ' min' : minutes + ' min';
}

function cheminClassement(ligne, film) {
  const id = String(film ? ligne.rating_key : ligne.grandparent_rating_key);
  if (/^\d{1,16}$/.test(id)) return '/library/metadata/' + id + '/thumb';
  return cheminPlex(film ? ligne.thumb : ligne.grandparent_thumb ?? ligne.thumb);
}

function integrer(ligne, secret, jours, groupesParMois, debutAnnee, aujourdHui) {
  const film = ligne?.media_type === 'movie';
  if (!film && ligne?.media_type !== 'episode') return;
  const date = nombre(ligne.date) || nombre(ligne.started);
  const duree = nombre(ligne.duration);
  if (!(date > 0 && date < 4_102_444_800 && duree > 0)) return;
  const jour = jourParis(date * 1000);
  const activite = jours.get(jour);
  if (activite) {
    activite.secondes += duree;
    activite.lectures++;
    // Détail du jour (infobulle) : une ligne par film ou par série, sans utilisateur ni appareil.
    const nomJour = textePublic(film ? ligne.title : ligne.grandparent_title, secret);
    if (nomJour) {
      const cle = (film ? 'F|' : 'S|') + nomJour;
      const ligneJour = activite.titres.get(cle) ?? { titre: nomJour, genre: film ? 'Film' : 'Série', secondes: 0, episodes: 0 };
      ligneJour.secondes += duree; ligneJour.episodes++;
      activite.titres.set(cle, ligneJour);
    }
  }
  if (jour < debutAnnee || jour > aujourdHui) return;

  const titre = textePublic(film ? ligne.title : ligne.grandparent_title, secret);
  if (!titre) return;
  const genre = film ? 'Film' : 'Série';
  const identifiant = JSON.stringify([genre, titre, film ? nombre(ligne.year) : null]);
  const groupes = groupesParMois[Number(jour.slice(5, 7)) - 1];
  const groupe = groupes.get(identifiant) ?? { titre, genre, secondes: 0, chemin: null };
  groupe.secondes += duree;
  groupe.chemin = cheminClassement(ligne, film) ?? groupe.chemin;
  groupes.set(identifiant, groupe);
}

export function creerTautulli(env, referencerImage) {
  const ouvrir = clientConfigure(env.TAUTULLI_URL, env.TAUTULLI_API_KEY_FILE, env.TAUTULLI_API_KEY);
  if (!ouvrir) return null;

  return async (aujourdHui) => {
    const debutHistorique = decalerJour(aujourdHui, -363);
    const debutAnnee = aujourdHui.slice(0, 4) + '-01-01';
    const debut = debutHistorique < debutAnnee ? debutHistorique : debutAnnee;
    const jours = new Map(Array.from({ length: 364 }, (_, i) => [
      decalerJour(debutHistorique, i), { secondes: 0, lectures: 0, titres: new Map() },
    ]));
    const groupesParMois = Array.from({ length: 12 }, () => new Map());
    const client = await ouvrir();
    const signal = AbortSignal.timeout(4000);
    let position = 0;
    let totalAttendu;

    do {
      const params = new URLSearchParams({
        cmd: 'get_history', grouping: '0',
        after: decalerJour(debut, -1), order_column: 'date', order_dir: 'asc',
        start: String(position), length: String(TAILLE_PAGE),
      });
      const { response } = await client.json('/api/v2?' + params, {
        headers: { 'X-Api-Key': client.secret },
      }, signal);
      const page = response?.data;
      const lignes = page?.data;
      const total = nombre(page?.recordsFiltered);
      if (response?.result !== 'success' || !Array.isArray(lignes) || lignes.length > TAILLE_PAGE
          || !Number.isInteger(total) || total < position + lignes.length || total > LIMITE_LIGNES
          || (!lignes.length && position < total) || (totalAttendu !== undefined && totalAttendu !== total)) {
        throw new Error('Historique Tautulli incomplet');
      }

      for (const ligne of lignes) integrer(ligne, client.secret, jours, groupesParMois, debutAnnee, aujourdHui);
      position += lignes.length;
      totalAttendu = total;
    } while (position < totalAttendu);

    const premiersParMois = groupesParMois.map((groupes) => [...groupes.values()]
      .sort((a, b) => b.secondes - a.secondes || a.titre.localeCompare(b.titre, 'fr'))
      .slice(0, 6));   // classement : les 6 plus vus du mois
    return {
      classement(numero) {
        return premiersParMois[numero - 1].map(({ titre, genre, secondes, chemin }, index) => ({
          rang: index + 1, titre, detail: genre + ' · ' + dureeAffichee(secondes), imageId: referencerImage(chemin),
        }));
      },
      historique: {
        total: [...jours.values()].reduce((total, jour) => total + jour.lectures, 0),
        jours: [...jours].map(([date, { secondes, lectures }]) => ({ date, minutes: Math.round(secondes / 60), lectures })),
      },
    };
  };
}
