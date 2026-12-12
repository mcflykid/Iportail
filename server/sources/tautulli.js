import { reunirSignaux } from './annulation.js';
import { jourCivil } from '../../web/public/region.js';
import { FUSEAU_DEFAUT } from '../../web/public/widgets-variantes.js';
import { clientConfigure, decalerJour, jourParis, nombre, textePublic } from './commun.js';
import { cheminPlex } from './plex.js';

const LIBELLE_MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const TAILLE_PAGE = 250;
// Un an d'historique dépasse vite 12 000 lignes dans un foyer actif (#529). Chaque page reste bornée à 1 Mio
// et seuls des compteurs sont gardés en mémoire.
const LIMITE_LIGNES = 50_000;
// Bornes de la collecte (#529, choix validé en relecture) :
// - Mesure réelle, lecture seule (1er décembre 2026) : 3 137 lignes sur 12 mois, soit 13 pages de ~304 Ko ;
//   94 à 200 ms pour la première page, 402 à 495 ms pour la dernière (le décalage OFFSET coûte côté Tautulli).
//   Total : 3 à 5 s en séquentiel. L'ancien délai unique de 4 s pour TOUTES les pages échouait donc certains soirs,
//   et le widget restait vide (échec gardé 10 min côté serveur, nouvel essai du navigateur après 20 min).
// - `page` (10 s) : une page bloquée est abandonnée vite, à plus de 20 fois la durée mesurée de la page la plus lente.
// - `total` (90 s) : plafond de l'ensemble, large car la collecte tourne en arrière-plan (cache non bloquant :
//   l'agrégat précédent reste servi) ; il laisse au moins 18 fois la durée mesurée. Au-delà, la collecte échoue
//   sans retenir le portail. Valeurs fixées par test/sources.test.js.
export const DELAIS_TAUTULLI = Object.freeze({ page: 10_000, total: 90_000 });

export function periodeClassement(arg, jour) {
  const courant = Number(jour.slice(5, 7));
  const mois = arg === undefined ? courant : arg;
  if ((typeof mois !== 'string' && typeof mois !== 'number') || !/^(?:[1-9]|1[0-2])$/.test(mois) || Number(mois) > courant) {
    throw Object.assign(new Error('Mois de classement inconnu'), { statut: 404 });
  }
  const repere = jour.slice(0, 4) + '-' + String(mois).padStart(2, '0') + '-01T12:00:00Z';
  return { mois: LIBELLE_MOIS.format(new Date(repere)), numero: Number(mois) };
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

function integrer(ligne, secret, jours, groupesParMois, debutAnnee, jourPortail, fuseau) {
  const film = ligne?.media_type === 'movie';
  if (!film && ligne?.media_type !== 'episode') return;
  const date = nombre(ligne.date) || nombre(ligne.started);
  const duree = nombre(ligne.duration);
  if (!(date > 0 && date < 4_102_444_800 && duree > 0)) return;
  const jourHistorique = jourParis(date * 1000);
  const activite = jours.get(jourHistorique);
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
  const jour = fuseau === FUSEAU_DEFAUT ? jourHistorique : jourCivil(date * 1000, fuseau);
  if (jour < debutAnnee || jour > jourPortail) return;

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

export function creerTautulli(env, delais = DELAIS_TAUTULLI) {
  const ouvrir = clientConfigure(env.TAUTULLI_URL, env.TAUTULLI_API_KEY_FILE, env.TAUTULLI_API_KEY);
  if (!ouvrir) return null;
  let cheminApi = '/api/v2/';

  return async (jourHistorique, jourPortail = jourHistorique, fuseau = FUSEAU_DEFAUT) => {
    const debutHistorique = decalerJour(jourHistorique, -363);
    const debutAnnee = jourPortail.slice(0, 4) + '-01-01';
    // Le filtre civil de Tautulli reste côté fournisseur. Inclure la veille de la borne régionale
    // lorsqu’elle peut commencer avant le jour homonyme dans l’historique, puis filtrer les instants localement.
    const debutClassement = fuseau === FUSEAU_DEFAUT ? debutAnnee : decalerJour(debutAnnee, -1);
    const debut = debutHistorique < debutClassement ? debutHistorique : debutClassement;
    const jours = new Map(Array.from({ length: 364 }, (_, i) => [
      decalerJour(debutHistorique, i), { secondes: 0, lectures: 0, titres: new Map() },
    ]));
    const groupesParMois = Array.from({ length: 12 }, () => new Map());
    const client = await ouvrir();
    const borne = AbortSignal.timeout(delais.total);
    let position = 0;
    let totalAttendu;

    do {
      const params = new URLSearchParams({
        cmd: 'get_history', grouping: '0',
        after: decalerJour(debut, -1), order_column: 'date', order_dir: 'asc',
        start: String(position), length: String(TAILLE_PAGE),
      });
      const lirePage = (chemin) => client.json(chemin + '?' + params, {
        headers: { 'X-Api-Key': client.secret },
      }, reunirSignaux([borne, AbortSignal.timeout(delais.page)]));
      let reponse;
      try {
        reponse = await lirePage(cheminApi);
      } catch (erreur) {
        if (position !== 0 || erreur.statutHttp !== 404) throw erreur;
        // Certains proxys exposent le même point d’entrée sans la barre finale.
        const autreChemin = cheminApi.endsWith('/') ? '/api/v2' : '/api/v2/';
        reponse = await lirePage(autreChemin);
        cheminApi = autreChemin;
      }
      const { response } = reponse;
      const page = response?.data;
      const lignes = page?.data;
      const total = nombre(page?.recordsFiltered);
      if (response?.result !== 'success' || !Array.isArray(lignes) || lignes.length > TAILLE_PAGE
          || !Number.isInteger(total) || total < position + lignes.length || total > LIMITE_LIGNES
          || (!lignes.length && position < total) || (totalAttendu !== undefined && totalAttendu !== total)) {
        throw new Error('Historique Tautulli incomplet');
      }

      for (const ligne of lignes) integrer(ligne, client.secret, jours, groupesParMois, debutAnnee, jourPortail, fuseau);
      position += lignes.length;
      totalAttendu = total;
    } while (position < totalAttendu);

    const premiersParMois = groupesParMois.map((groupes) => [...groupes.values()]
      .sort((a, b) => b.secondes - a.secondes || a.titre.localeCompare(b.titre, 'fr'))
      .slice(0, 6));   // classement : les 6 plus vus du mois
    return {
      classement(numero, referencerImage) {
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
