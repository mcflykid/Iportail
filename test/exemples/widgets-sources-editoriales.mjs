import { lireDocumentFlux } from '../../modules/actualites/serveur/formats.js';
import { jourParis, textePublic } from '../../server/sources/commun.js';
import { periodeClassement } from '../../server/sources/tautulli.js';

const adresseFlux = 'https://journal-fictif.example.org/rss';
const titreActu = 'Éclairage des quais : les ingénieures présentent un projet de rénovation à grande échelle';
const titreSansDate = 'À vélo sur les chemins côtiers : carnet d’une traversée sans date annoncée';
const prefixePrive = '/admin/api/prive';
const sansCache = { 'Cache-Control': 'no-store' };

const cartes = (titres, sousTitres) => titres.map((titre, index) => ({
  titre: textePublic(titre),
  sousTitre: textePublic(sousTitres[index]),
  imageId: null,
}));

const plex = cartes([
  'Échos du littoral · Une traversée des îles oubliées de l’Atlantique',
  'L’Île des brumes', 'À contre-courant', 'Les Jardins du crépuscule',
], ['Saison 2', '2025', '2024', '2026']);
const kavita = cartes([
  'À l’orée des forêts anciennes · Carnet illustré des espèces méconnues',
  'L’Été des lucioles', 'Énigmes de la côte', 'L’Atelier des météores',
], ['Éléonore Rivière et Maël Le Guen', 'Anaïs Maurel', 'Léa Olivier', 'Noémie Aubert']);
const classes = cartes([
  'L’Équipée des grandes marées · Chronique d’une traversée nocturne',
  'Les Rives d’argile', 'Étoiles filantes', 'Au-delà du récif', 'La Forêt d’ambre', 'Les Lueurs de l’aube',
], []);

function articles(maintenant) {
  const date = new Date(maintenant - 12 * 60_000).toUTCString();
  const flux = lireDocumentFlux(`<rss version="2.0"><channel>
    <title>Le Journal des côtes et des vallées · édition régionale indépendante</title>
    <item><title>${titreActu}</title><pubDate>${date}</pubDate>
      <link>https://journal-fictif.example.org/quais</link></item>
    <item><title>${titreSansDate}</title>
      <link>https://journal-fictif.example.org/velo</link></item>
  </channel></rss>`, adresseFlux, maintenant);
  return flux.articles.map(({ titre, date, lien }) => ({
    titre, source: flux.titre, lien, date: date === null ? null : new Date(date).toISOString(),
  }));
}

export function creerReponsesWidgetsEditoriaux({ maintenant = Date.now(), panne = false, reprise = false } = {}) {
  const titresDePhase = elements => reprise ? elements.map((element, index) => index === 0
    ? { ...element, titre: textePublic('Retour de collecte · ' + element.titre) }
    : element) : elements;
  const jour = jourParis(maintenant);
  const recents = titresDePhase(articles(maintenant));
  const actualitesPrivees = recents.map(({ date, ...article }) => ({ ...article, quand: date }));
  const classement = (mois) => ({
    ...periodeClassement(mois, jour),
    elements: titresDePhase(classes).map(({ titre, imageId }, i) => ({
      titre, imageId, rang: i + 1, detail: `${i % 2 ? 'Film' : 'Série'} · ${6 - i} h 15 min`,
    })),
  });
  const listes = new Map([
    ['/api/actualites', { elements: recents.map(article => ({ ...article, imageId: null })) }],
    [prefixePrive + '/actualites', { sections: [
      { id: 'non-lus', titre: 'Non lus', elements: actualitesPrivees },
      { id: 'favoris', titre: 'Favoris', elements: actualitesPrivees.slice(0, 1) },
      { id: 'recents', titre: 'Récents', elements: actualitesPrivees },
    ] }],
    ['/api/medias/livres', { elements: titresDePhase(kavita) }],
    [prefixePrive + '/medias/livres', { elements: titresDePhase(kavita) }],
    ['/api/medias/recents', { elements: titresDePhase(plex) }],
    [prefixePrive + '/medias/recents', { elements: titresDePhase(plex) }],
  ]);
  return (url, methode = 'GET') => {
    if (methode !== 'GET' || url.search) return undefined;
    const mois = /^(?:\/api|\/admin\/api\/prive)\/widget\/classement(?:\/([1-9]|1[0-2]))?$/.exec(url.pathname);
    if (!mois && !listes.has(url.pathname)) return undefined;
    if (mois?.[1] && Number(mois[1]) > Number(jour.slice(5, 7))) {
      return { status: 404, headers: sansCache, json: { erreur: 'Introuvable' } };
    }
    if (panne) return { status: 503, headers: sansCache, json: { erreur: 'Indisponible' } };
    const donnees = mois ? classement(mois[1]) : listes.get(url.pathname);
    return { status: 200, headers: sansCache, json: { demo: false, ...donnees } };
  };
}
