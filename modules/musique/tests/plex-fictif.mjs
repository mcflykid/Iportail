// Faux serveur Plex des tests Musique : bibliothèque, sons et jaquettes FICTIFS générés à la volée.
// Aucun média ni nom réel. Le jeton attendu est fictif ; chaque requête est notée pour vérifier qu’il ne figure
// jamais dans une URL.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { crc32, deflateSync } from 'node:zlib';

export const JETON = 'jeton-plex-fictif-0123456789';

// Son fictif mono 16 bits, SILENCIEUX : tous les échantillons valent 0, les recettes n’émettent jamais de son.
// Les titres se distinguent par leur fréquence d’échantillonnage (8 000 Hz + `frequence`), donc par leurs octets,
// sans changer leur durée ; quelques secondes suffisent pour lecture, pause et reprise.
export function wav(secondes, frequence) {
  const taux = 8000 + frequence, n = Math.round(secondes * taux);
  const tampon = Buffer.alloc(44 + n * 2);
  tampon.write('RIFF', 0); tampon.writeUInt32LE(36 + n * 2, 4); tampon.write('WAVEfmt ', 8);
  tampon.writeUInt32LE(16, 16); tampon.writeUInt16LE(1, 20); tampon.writeUInt16LE(1, 22);
  tampon.writeUInt32LE(taux, 24); tampon.writeUInt32LE(taux * 2, 28); tampon.writeUInt16LE(2, 32); tampon.writeUInt16LE(16, 34);
  tampon.write('data', 36); tampon.writeUInt32LE(n * 2, 40);
  return tampon;   // Buffer.alloc : données à zéro, silence complet
}

// Jaquette PNG : dégradé diagonal entre deux couleurs ; `grain` ajoute un bruit fixe qui rapproche le poids d’une vraie photo.
export function png(taille, [r1, g1, b1], [r2, g2, b2], { grain = 0 } = {}) {
  let graine = taille;
  const bruit = () => (grain ? ((graine = (graine * 1103515245 + 12345) & 0x7fffffff) % (2 * grain + 1)) - grain : 0);
  const lignes = Buffer.alloc((taille * 3 + 1) * taille);
  for (let y = 0; y < taille; y++) {
    lignes[y * (taille * 3 + 1)] = 0;
    for (let x = 0; x < taille; x++) {
      const t = (x + y) / (2 * taille), o = y * (taille * 3 + 1) + 1 + x * 3;
      const canal = (v) => Math.max(0, Math.min(255, Math.round(v + bruit())));
      lignes[o] = canal(r1 + (r2 - r1) * t); lignes[o + 1] = canal(g1 + (g2 - g1) * t); lignes[o + 2] = canal(b1 + (b2 - b1) * t);
    }
  }
  const bloc = (type, donnees) => {
    const longueur = Buffer.alloc(4); longueur.writeUInt32BE(donnees.length);
    const corps = Buffer.concat([Buffer.from(type), donnees]);
    const controle = Buffer.alloc(4); controle.writeUInt32BE(crc32(corps));
    return Buffer.concat([longueur, corps, controle]);
  };
  const entete = Buffer.alloc(13);
  entete.writeUInt32BE(taille, 0); entete.writeUInt32BE(taille, 4); entete[8] = 8; entete[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloc('IHDR', entete), bloc('IDAT', deflateSync(lignes)), bloc('IEND', Buffer.alloc(0))]);
}

// Section 3 : musique ouverte au public dans les tests ; section 4 : musique réservée ; section 1 : films.
const SECTION = 3, SECTION_RESERVEE = 4, SECTION_FILMS = 1;
const pochette = (id) => `/library/metadata/${id}/thumb/1700000000`;
export const ARTISTES = [
  { ratingKey: '101', type: 'artist', title: 'Les Lucioles Fictives', titleSort: 'Lucioles Fictives', thumb: pochette(101) },
  { ratingKey: '102', type: 'artist', title: 'Ensemble Témoin', thumb: pochette(102) },
];
export const ALBUMS = {
  101: [
    { ratingKey: '201', type: 'album', title: 'Lumière d’essai', year: 2021, thumb: pochette(201) },
    { ratingKey: '202', type: 'album', title: 'Nuit de démonstration', year: 2024, thumb: pochette(202) },
  ],
  102: [],
  103: [{ ratingKey: '204', type: 'album', title: 'Album réservé', year: 2020, thumb: pochette(204) }],
};
export const ARTISTES_RESERVES = [{ ratingKey: '103', type: 'artist', title: 'Voix Réservée', thumb: pochette(103) }];
const SECTION_DE = (id) => (['103', '204', '306'].includes(String(id)) ? SECTION_RESERVEE : SECTION);
export const TITRES = {
  201: [['301', 'Premier signal', 1, 440], ['302', 'Écho fictif', 2, 523], ['303', 'Dernière note', 3, 659]],
  202: [['304', 'Ouverture nocturne', 1, 392], ['305', 'Coda imaginaire', 2, 330]],
  204: [['306', 'Piste réservée', 1, 300]],
};
const SECONDES = 6;
// Listes à plat d’une bibliothèque, comme Plex : type 9 (albums) et type 10 (titres), avec leur date d’ajout (plus la
// clé est grande, plus l’ajout est récent).
const ARTISTE_DE = (album) => Object.keys(ALBUMS).find((a) => ALBUMS[a].some((x) => x.ratingKey === String(album)));
const NOMS_ARTISTES = Object.fromEntries([...ARTISTES, ...ARTISTES_RESERVES].map((a) => [a.ratingKey, a.title]));
const credit = (id) => id === '305' ? { originalTitle: NOMS_ARTISTES[102] } : {};
function aPlat(section, type, ajoutes) {
  const albums = Object.values(ALBUMS).flat().filter((a) => SECTION_DE(a.ratingKey) === section);
  const complet = (a) => ({ ...a, parentRatingKey: ARTISTE_DE(a.ratingKey), parentTitle: NOMS_ARTISTES[ARTISTE_DE(a.ratingKey)],
    addedAt: 1_700_000_000 + Number(a.ratingKey) });
  if (type === '9') return albums.map(complet).sort((a, b) => b.addedAt - a.addedAt);
  const titres = albums.flatMap((a) => (TITRES[a.ratingKey] ?? []).map(([ratingKey, title, index]) => ({ ratingKey, type: 'track', title,
    index, duration: SECONDES * 1000, parentRatingKey: a.ratingKey, parentTitle: a.title, parentThumb: a.thumb,
    grandparentRatingKey: ARTISTE_DE(a.ratingKey), grandparentTitle: NOMS_ARTISTES[ARTISTE_DE(a.ratingKey)],
    addedAt: 1_700_000_000 + Number(ratingKey), ...credit(ratingKey) })));
  if (section !== SECTION) return titres;
  return [...titres, ...Array.from({ length: ajoutes }, (_, i) => ({ ratingKey: String(20_000 + i), type: 'track',
    title: 'Piste fictive ' + String(i + 1).padStart(5, '0'), index: i + 1, duration: 60_000, parentRatingKey: '201',
    parentTitle: 'Lumière d’essai', parentThumb: pochette(201), grandparentRatingKey: '101', grandparentTitle: 'Les Lucioles Fictives',
    addedAt: 1_600_000_000 + i }))];
}
const COULEURS = { 101: [[255, 149, 0], [255, 45, 85]], 102: [[88, 86, 214], [0, 122, 255]],
  201: [[52, 199, 89], [0, 199, 190]], 202: [[25, 25, 112], [175, 82, 222]], 103: [[90, 90, 90], [30, 30, 30]], 204: [[90, 90, 90], [30, 30, 30]] };

// options.vide : bibliothèque musicale sans artiste (modifiable ensuite par `vider(true|false)`).
// options.interrompre : ids dont le premier flux est coupé à mi-chemin.
// options.tenir : ids dont le flux envoie un premier morceau puis reste ouvert (essais de concurrence).
// options.sansSection : les métadonnées d’un titre omettent librarySectionID (certaines versions de Plex).
// options.nombreux : artistes fictifs supplémentaires, sans album, chacun avec sa jaquette (grandes bibliothèques).
// options.delaiImage : délai de réponse d’une jaquette, en millisecondes (Plex occupé à réduire les images).
// options.delaiListe : délai de réponse d’une liste (artistes, albums, titres), en millisecondes.
// options.titresNombreux : titres fictifs supplémentaires dans les listes à plat (pagination).
// options.fuiteJeton : le nom d’un artiste contient le jeton (serveur Plex défaillant), pour vérifier qu’il ne ressort pas.
// options.taillesReelles : la jaquette suit la largeur demandée (16 à 640 px) et porte du grain, pour mesurer les poids.
export async function demarrerPlexFictif({ vide: videInitial = false, interrompre = [], tenir = [], sansSection = false, nombreux = 0, delaiImage = 0,
  delaiListe = 0, taillesReelles = false, fuiteJeton = false, titresNombreux = 0 } = {}) {
  let vide = videInitial;
  // Clés 5000 et suivantes : « Artiste fictif 0001 »… ; aucune ne recoupe les identifiants fixes ci-dessus.
  const supplementaires = Array.from({ length: nombreux }, (_, i) => ({ ratingKey: String(5000 + i), type: 'artist',
    title: 'Artiste fictif ' + String(i + 1).padStart(4, '0'), thumb: pochette(5000 + i) }));
  const tousArtistes = [...ARTISTES, ...supplementaires,
    ...(fuiteJeton ? [{ ratingKey: '4999', type: 'artist', title: 'Fuite ' + JETON, thumb: pochette(4999) }] : [])];
  const images = { enCours: 0, maximum: 0, total: 0 };
  const requetes = [];
  const sons = new Map();
  const coupes = new Set();
  const titreParId = new Map();
  for (const [album, liste] of Object.entries(TITRES)) for (const [id, titre, index, frequence] of liste) titreParId.set(id, { album, titre, index, frequence });
  const son = (id) => sons.get(id) ?? sons.set(id, wav(SECONDES, titreParId.get(id).frequence)).get(id);
  const json = (res, objet) => setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ MediaContainer: objet })), delaiListe);

  const serveur = createServer((req, res) => {
    const url = new URL(req.url, 'http://plex');
    requetes.push({ methode: req.method, chemin: req.url, jeton: req.headers['x-plex-token'], plage: req.headers.range });
    if (req.headers['x-plex-token'] !== JETON) return res.writeHead(401).end();
    const p = url.pathname;
    if (p === '/library/sections') {
      return json(res, { size: 3, Directory: [{ key: String(SECTION_FILMS), type: 'movie', title: 'Films' },
        { key: String(SECTION), type: 'artist', title: 'Musique partagée' }, { key: String(SECTION_RESERVEE), type: 'artist', title: 'Musique réservée' }] });
    }
    const aPlatDe = /^\/library\/sections\/(\d+)\/all$/.exec(p);
    if (aPlatDe && ['9', '10'].includes(url.searchParams.get('type'))) {
      const debut = Number(url.searchParams.get('X-Plex-Container-Start') ?? 0);
      const taille = Number(url.searchParams.get('X-Plex-Container-Size') ?? 50);
      const tous = vide ? [] : aPlat(Number(aPlatDe[1]), url.searchParams.get('type'), titresNombreux);
      if (!vide && Number(aPlatDe[1]) === SECTION && url.searchParams.get('type') === '10') {
        tous.push(...supplementaires.map((a, i) => ({ ratingKey: String(40_000 + i),
          type: 'track', title: 'Titre fictif ' + (i + 1), grandparentRatingKey: a.ratingKey, grandparentTitle: a.title })));
      }
      const metadonnees = tous.slice(debut, debut + taille);
      return json(res, { size: metadonnees.length, totalSize: tous.length, librarySectionID: Number(aPlatDe[1]), Metadata: metadonnees });
    }
    if (p === `/library/sections/${SECTION}/all`) {
      const debut = Number(url.searchParams.get('X-Plex-Container-Start') ?? 0);
      const taille = Number(url.searchParams.get('X-Plex-Container-Size') ?? tousArtistes.length);
      const metadonnees = vide ? [] : tousArtistes.slice(debut, debut + taille);
      return json(res, { size: metadonnees.length, totalSize: vide ? 0 : tousArtistes.length, librarySectionID: SECTION, Metadata: metadonnees });
    }
    if (p === `/library/sections/${SECTION_RESERVEE}/all`) {
      return json(res, { size: 1, totalSize: 1, librarySectionID: SECTION_RESERVEE, Metadata: vide ? [] : ARTISTES_RESERVES });
    }
    let m = /^\/library\/metadata\/(\d+)\/children$/.exec(p);
    if (m && !vide) {
      if (m[1] === '900') return json(res, { librarySectionID: SECTION_FILMS, Metadata: [] });
      if (ALBUMS[m[1]]) return json(res, { librarySectionID: SECTION_DE(m[1]), Metadata: ALBUMS[m[1]] });
      if (Number(m[1]) >= 5000 && Number(m[1]) < 5000 + nombreux) return json(res, { librarySectionID: SECTION, Metadata: [] });
      if (TITRES[m[1]]) {
        return json(res, { librarySectionID: SECTION_DE(m[1]), Metadata: TITRES[m[1]].map(([ratingKey, title, index]) => ({ ratingKey, type: 'track', title, index,
          parentIndex: 1, duration: SECONDES * 1000, grandparentTitle: NOMS_ARTISTES[ARTISTE_DE(m[1])], thumb: pochette(m[1]), ...credit(ratingKey) })) });
      }
    }
    m = /^\/library\/metadata\/(\d+)$/.exec(p);
    if (m && titreParId.has(m[1])) {
      const { titre, index } = titreParId.get(m[1]);
      return json(res, { ...(!sansSection && { librarySectionID: SECTION_DE(m[1]) }), Metadata: [{ ratingKey: m[1], type: 'track', title: titre, index,
        ...(!sansSection && { librarySectionID: SECTION_DE(m[1]) }),
        Media: [{ container: 'wav', Part: [{ key: `/library/parts/4${m[1]}/1700000000/file.wav`, container: 'wav' }] }] }] });
    }
    if (p === '/photo/:/transcode') {
      const id = /^\/library\/metadata\/(\d+)\/thumb\/\d+$/.exec(url.searchParams.get('url') ?? '')?.[1];
      const couleurs = COULEURS[id] ?? (Number(id) >= 5000 && Number(id) < 5000 + nombreux ? COULEURS[102] : null);
      if (!couleurs) return res.writeHead(404).end();
      const largeur = Math.min(640, Math.max(16, Number(url.searchParams.get('width')) || 64));
      const image = taillesReelles ? png(largeur, ...couleurs, { grain: 12 }) : png(64, ...couleurs);
      images.total++;
      images.maximum = Math.max(images.maximum, ++images.enCours);
      const envoyer = () => { images.enCours--; res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length }).end(image); };
      return delaiImage ? setTimeout(envoyer, delaiImage) : envoyer();
    }
    m = /^\/library\/parts\/4(\d+)\/1700000000\/file\.wav$/.exec(p);
    if (m && titreParId.has(m[1])) {
      const octets = son(m[1]);
      const plage = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      let debut = 0, fin = octets.length - 1, statut = 200;
      if (plage) {
        debut = Number(plage[1]); fin = plage[2] ? Math.min(Number(plage[2]), fin) : fin; statut = 206;
        if (debut > fin) return res.writeHead(416, { 'Content-Range': `bytes */${octets.length}` }).end();
      }
      const entetes = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': fin - debut + 1,
        ...(statut === 206 && { 'Content-Range': `bytes ${debut}-${fin}/${octets.length}` }) };
      res.writeHead(statut, entetes);
      if (req.method === 'HEAD') return res.end();
      // Interruption simulée : la moitié du fichier, puis la connexion tombe (une seule fois par titre).
      if (tenir.includes(m[1])) { res.write(octets.subarray(debut, debut + 100)); return; }
      if (interrompre.includes(m[1]) && !coupes.has(m[1]) && debut === 0) {
        coupes.add(m[1]);
        res.write(octets.subarray(0, Math.floor(octets.length / 2)));
        setTimeout(() => res.destroy(), 50);
        return;
      }
      return res.end(octets.subarray(debut, fin + 1));
    }
    return res.writeHead(404).end();
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return {
    url: 'http://127.0.0.1:' + serveur.address().port,
    requetes,
    images,
    son,
    vider: (valeur) => { vide = valeur; },
    arreter: () => new Promise((fin) => { serveur.closeAllConnections(); serveur.close(fin); }),
  };
}
