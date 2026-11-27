import { clientConfigure, nombre, textePublic } from './commun.js';

const CHEMIN_IMAGE = /^\/library\/metadata\/\d{1,16}\/(?:thumb|art)(?:\/\d{1,16})?$/;

export function cheminPlex(valeur) {
  return typeof valeur === 'string' && CHEMIN_IMAGE.test(valeur) ? valeur : null;
}

function mediaActif(session) {
  if (!Array.isArray(session.Media)) return null;
  return session.Media.find((media) => [true, 1, '1'].includes(media?.selected)) ?? session.Media[0];
}

function resolutionParHauteur(valeur) {
  const hauteur = nombre(valeur);
  if (!(hauteur > 0 && hauteur <= 8640)) return null;
  if (hauteur >= 4320) return '8K';
  if (hauteur >= 2160) return '4K';
  if (hauteur >= 1440) return '1440p';
  if (hauteur >= 1080) return '1080p';
  if (hauteur >= 720) return '720p';
  return 'SD';
}

function resolutionDeclaree(valeur) {
  const format = typeof valeur === 'string' ? valeur.trim().toLowerCase() : '';
  if (format === 'sd') return 'SD';
  if (format === '4k' || format === 'uhd') return '4K';
  if (format === '8k') return '8K';
  const lignes = /^(\d{2,4})p?$/.exec(format)?.[1];
  return resolutionParHauteur(lignes ?? (typeof valeur === 'number' ? valeur : null));
}

function definition(session, media, transcodage) {
  return resolutionParHauteur(transcodage?.height)
    ?? resolutionDeclaree(media?.videoResolution)
    ?? resolutionDeclaree(session.videoResolution)
    ?? resolutionParHauteur(media?.height)
    ?? resolutionParHauteur(session.height);
}

function debitValide(valeur) {
  const debit = nombre(valeur);
  return debit > 0 && debit <= 1_000_000 ? debit : null;
}

function libellePrive(valeurs, secret) {
  const libelle = valeurs.map((valeur) => textePublic(valeur, secret)).find(Boolean);
  return libelle?.slice(0, 40).trim();
}

export function creerPlex(env) {
  const ouvrir = clientConfigure(env.PLEX_URL, env.PLEX_TOKEN_FILE, env.PLEX_TOKEN);
  if (!ouvrir) return null;

  return {
    async lecture(referencerImage) {
      const client = await ouvrir();
      const donnees = await client.json('/status/sessions', {
        headers: { 'X-Plex-Token': client.secret },
      }, AbortSignal.timeout(4000));
      const conteneur = donnees?.MediaContainer;
      const sessions = conteneur?.Metadata ?? (conteneur?.size === 0 ? [] : null);
      if (!Array.isArray(sessions)) throw new Error('Sessions Plex invalides');

      const lectures = [];
      for (const session of sessions) {
        const etatPlex = session?.Player?.state;
        if (!['playing', 'paused', 'buffering'].includes(etatPlex)) continue;
        const titre = textePublic(session.title, client.secret);
        if (!titre) continue;
        const serie = textePublic(session.grandparentTitle, client.secret);
        const saison = nombre(session.parentIndex);
        const episode = nombre(session.index);
        const annee = nombre(session.year);
        const duree = nombre(session.duration);
        const position = nombre(session.viewOffset);
        const progression = duree > 0 ? Math.round(Math.min(1, Math.max(0, (position ?? 0) / duree)) * 100) : 0;
        const affiche = [session.thumb, session.parentThumb, session.grandparentThumb, session.art].map(cheminPlex).find(Boolean);
        const art = (session.type === 'episode' || serie ? [session.grandparentArt, session.art] : [session.art])
          .map(cheminPlex).find(Boolean);
        const media = mediaActif(session);
        const transcodage = session.TranscodeSession;
        const minutes = duree > 0 && position !== null ? Math.ceil(Math.max(0, duree - Math.max(0, position)) / 60_000) : null;
        const details = {
          annee: Number.isSafeInteger(annee) && annee >= 1800 && annee <= 2200 ? annee : null,
          restant: Number.isSafeInteger(minutes) ? minutes : null,
          resolution: definition(session, media, transcodage),
          debit: [transcodage?.bitrate, session.Session?.bandwidth, session.bitrate, media?.bitrate].map(debitValide).find(Boolean),
          utilisateur: libellePrive([session.User?.title, session.User?.username], client.secret),
          appareil: libellePrive([session.Player.title, session.Player.product, session.Player.device], client.secret),
          fond: art ? referencerImage(art, 'fond') : null,
        };
        lectures.push({
          titre: (serie ? serie + ' · ' + titre : titre).slice(0, 160),
          // Épisode : « S1 · É5 » ; musique : l'album ; film : rien.
          sousTitre: session.type === 'track' ? textePublic(session.parentTitle, client.secret).slice(0, 160)
            : session.type === 'episode' && Number.isSafeInteger(saison) && saison >= 0
              && Number.isSafeInteger(episode) && episode >= 0 ? 'S' + saison + ' · É' + episode : '',
          progression,
          etat: etatPlex === 'paused' ? 'pause' : 'lecture',
          mode: transcodage ? 'transcodage' : 'direct',
          imageId: referencerImage(affiche),
          ...Object.fromEntries(Object.entries(details).filter(([, valeur]) => valeur != null)),
        });
        if (lectures.length === 32) break;
      }
      const debitTotal = lectures.every((lecture) => lecture.debit !== undefined)
        ? lectures.reduce((total, lecture) => total + lecture.debit, 0) : null;
      return { flux: lectures.length, debitTotal, lectures };
    },
    async image(chemin, format) {
      const client = await ouvrir();
      const [width, height] = format === 'fond' ? ['960', '540'] : ['320', '480'];
      const params = new URLSearchParams({ url: chemin, width, height, minSize: '1' });
      return client.image('/photo/:/transcode?' + params, { headers: { 'X-Plex-Token': client.secret } });
    },
  };
}
