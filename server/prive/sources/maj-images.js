// Signale les images de conteneurs dont une version plus récente est publiée, sans jamais rien installer.
// Idée reprise de Diun (https://github.com/crazy-max/diun, licence MIT, © CrazyMax) : comparer l’empreinte
// du manifeste publié pour le même tag avec celle de l’image locale. Ici, tout est en lecture seule : aucun
// `pull`, aucune écriture Docker, aucun identifiant de registre, et seuls des registres connus sont interrogés.
import { reunirSignaux } from '../../sources/annulation.js';
import { creerTransportPrive } from './destinations.js';

// Registres interrogeables : hôte du registre, hôte du service de jetons. `lscr.io` n’est qu’un alias de ghcr.io.
// Aucune redirection n’est suivie : un alias ne passe donc jamais par un autre hôte que celui prévu ici.
const REGISTRES = Object.freeze({
  'docker.io': { api: 'registry-1.docker.io', auth: 'auth.docker.io', hub: true },
  'ghcr.io': { api: 'ghcr.io', auth: 'ghcr.io' },
  'quay.io': { api: 'quay.io', auth: 'quay.io' },
});
const ALIAS = Object.freeze({
  'index.docker.io': 'docker.io', 'registry-1.docker.io': 'docker.io', 'registry.hub.docker.com': 'docker.io', 'lscr.io': 'ghcr.io',
});
const ACCEPT = [
  'application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');
const TYPES_INDEX = new Set(ACCEPT.split(', ').slice(0, 2));
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const DEPOT = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*){0,5}$/;
const TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const TAILLE_MANIFESTE = 512 * 1024;
const TAILLE_JETON = 64 * 1024;
const DELAI_REQUETE = 8000;
const PARALLELISME = 2;
const IMAGES_MAX = 100;
const ENTREES_MAX = 400;
export const DUREES = Object.freeze({ resultat: 6 * 3600_000, incident: 30 * 60_000, blocageMax: 6 * 3600_000, blocageDefaut: 3600_000 });

// « nginx », « user/app:1.2 », « ghcr.io/org/app », « lscr.io/linuxserver/x:latest », « app@sha256:… ».
export function analyserReference(reference) {
  if (typeof reference !== 'string' || reference.length > 254 || /[\s\u0000-\u001f]/.test(reference)) return null;
  const [sansDigest, digest, ...reste] = reference.split('@');
  if (reste.length || (digest !== undefined && !DIGEST.test(digest))) return null;
  const dernier = sansDigest.lastIndexOf(':');
  const aTag = dernier > sansDigest.lastIndexOf('/');
  const nom = aTag ? sansDigest.slice(0, dernier) : sansDigest;
  const tag = aTag ? sansDigest.slice(dernier + 1) : 'latest';
  const morceaux = nom.split('/');
  const premier = morceaux[0];
  const avecHote = morceaux.length > 1 && (/[.:]/.test(premier) || premier === 'localhost');
  const hote = (avecHote ? premier : 'docker.io').toLowerCase();
  let depot = (avecHote ? morceaux.slice(1) : morceaux).join('/');
  const registre = ALIAS[hote] ?? hote;
  if (registre === 'docker.io' && !depot.includes('/')) depot = 'library/' + depot;
  if (!DEPOT.test(depot) || !TAG.test(tag)) return null;
  return { registre, depot, tag, digest: digest ?? null, supporte: Object.hasOwn(REGISTRES, registre) };
}

// Empreintes locales (RepoDigests : « depot@sha256:… ») qui correspondent bien au dépôt de la référence.
export function empreintesLocales(reference, repoDigests) {
  if (!reference || !Array.isArray(repoDigests)) return [];
  return [...new Set(repoDigests.slice(0, 64).flatMap((valeur) => {
    const analyse = typeof valeur === 'string' && analyserReference(valeur.includes('@') ? valeur : '');
    return analyse?.digest && analyse.registre === reference.registre && analyse.depot === reference.depot ? [analyse.digest] : [];
  }))].sort();
}

// Plateforme de l’hôte au format des index d’images.
export function plateformeHote(arch = process.arch) {
  return { os: 'linux', architecture: { x64: 'amd64', arm64: 'arm64', arm: 'arm', ia32: '386' }[arch] ?? arch, variant: arch === 'arm' ? 'v7' : null };
}

// Manifeste de la bonne architecture dans un index multi-arch (les attestations « unknown/unknown » sont ignorées).
export function manifesteDePlateforme(index, plateforme) {
  const liste = Array.isArray(index?.manifests) ? index.manifests.slice(0, 256) : [];
  const candidats = liste.filter((m) => DIGEST.test(m?.digest ?? '') && m.platform?.os === plateforme.os
    && m.platform?.architecture === plateforme.architecture);
  return (candidats.find((m) => !plateforme.variant || !m.platform.variant || m.platform.variant === plateforme.variant) ?? null)?.digest ?? null;
}

// Raisons d’un état « inconnu », gardées pour le journal et l’infobulle du widget (codes stables, sans donnée variable).
export const MOTIFS_MAJ = Object.freeze({
  reference: 'référence d’image illisible',
  registre: 'registre non pris en charge',
  'liste-images': 'liste des images refusée par le proxy Docker',
  'proxy-perime': 'liste des images sans empreinte, proxy de lecture Docker probablement périmé',
  'sans-empreinte': 'image locale sans empreinte de registre',
  quota: 'quota du registre atteint',
  acces: 'accès refusé par le registre',
  introuvable: 'tag absent du registre',
  reponse: 'réponse du registre inexploitable',
  injoignable: 'registre injoignable',
});

class Incident extends Error {
  constructor(message, { statut, bloquerMs, motif } = {}) {
    super(message); this.statut = statut; this.bloquerMs = bloquerMs;
    this.motif = motif ?? (bloquerMs ? 'quota' : statut === 401 || statut === 403 ? 'acces' : statut === 404 ? 'introuvable' : 'reponse');
  }
}

async function lireLimite(reponse, limite) {
  const annonce = Number(reponse.headers.get('content-length'));
  if (annonce > limite) { await reponse.body?.cancel().catch(() => {}); throw new Incident('Réponse trop grande'); }
  const lecteur = reponse.body?.getReader();
  if (!lecteur) return '';
  const morceaux = [];
  let taille = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    taille += value.length;
    if (taille > limite) { await lecteur.cancel().catch(() => {}); throw new Incident('Réponse trop grande'); }
    morceaux.push(value);
  }
  return Buffer.concat(morceaux, taille).toString('utf8');
}

function attente(reponse) {
  const brut = reponse.headers.get('retry-after');
  const secondes = /^\d{1,7}$/.test(brut ?? '') ? Number(brut) : null;
  return Math.min(DUREES.blocageMax, secondes ? secondes * 1000 : DUREES.blocageDefaut);
}

// Défi « Bearer realm="…",service="…" » : seul un jeton anonyme est demandé, sur l’hôte de jetons prévu du registre.
function lireDefi(entete) {
  const m = /^Bearer\s+(.+)$/i.exec(entete ?? '');
  if (!m) return null;
  const champs = Object.fromEntries([...m[1].matchAll(/([a-z]+)="([^"]{0,300})"/gi)].map(([, cle, valeur]) => [cle.toLowerCase(), valeur]));
  return champs.realm ? champs : null;
}

export function creerVerificateurImages({ transport, plateforme = plateformeHote(), maintenant = Date.now, journal = () => {}, resoudre, https } = {}) {
  const transports = new Map();
  const sur = transport ?? ((origine) => {
    if (!transports.has(origine)) transports.set(origine, creerTransportPrive(origine, { publiqueSeulement: true, resoudre, https, delai: DELAI_REQUETE }));
    return transports.get(origine);
  });
  const jetons = new Map();
  const blocages = new Map();
  const resultats = new Map();
  let cycle = null;

  async function demander(url, options, origine) {
    const reponse = await sur(origine)(url, { ...options, signal: reunirSignaux([AbortSignal.timeout(DELAI_REQUETE), ...(options.signal ? [options.signal] : [])]) });
    if (reponse.status >= 300 && reponse.status < 400) { await reponse.body?.cancel().catch(() => {}); throw new Incident('Redirection refusée', { statut: reponse.status }); }
    if (reponse.status === 429) {
      await reponse.body?.cancel().catch(() => {});
      throw new Incident('Quota du registre atteint', { statut: 429, bloquerMs: attente(reponse) });
    }
    return reponse;
  }

  async function jeton(registre, reg, depot, defi) {
    const cle = registre + '/' + depot;
    const memo = jetons.get(cle);
    if (memo && memo.expiration > maintenant()) return memo.valeur;
    let url;
    try { url = new URL(defi.realm); } catch { throw new Incident('Jeton refusé', { motif: 'acces' }); }
    if (url.protocol !== 'https:' || url.hostname !== reg.auth || url.port || url.username || url.password || url.search || url.hash) throw new Incident('Jeton refusé', { motif: 'acces' });
    if (defi.service && !/^[\w.:-]{1,128}$/.test(defi.service)) throw new Incident('Jeton refusé', { motif: 'acces' });
    if (defi.service) url.searchParams.set('service', defi.service);
    url.searchParams.set('scope', `repository:${depot}:pull`);
    const reponse = await demander(url.href, { method: 'GET', headers: { Accept: 'application/json' } }, url.origin);
    if (reponse.status !== 200) { await reponse.body?.cancel().catch(() => {}); throw new Incident('Jeton refusé', { statut: reponse.status, motif: 'acces' }); }
    const donnees = JSON.parse(await lireLimite(reponse, TAILLE_JETON));
    const valeur = donnees?.token ?? donnees?.access_token;
    if (typeof valeur !== 'string' || !/^[\w.~+/=-]{1,8192}$/.test(valeur)) throw new Incident('Jeton invalide');
    const duree = Math.min(300, Number.isFinite(donnees.expires_in) && donnees.expires_in > 30 ? donnees.expires_in - 30 : 30);
    jetons.set(cle, { valeur, expiration: maintenant() + duree * 1000 });
    if (jetons.size > 64) jetons.delete(jetons.keys().next().value);
    return valeur;
  }

  // HEAD ou GET sur un manifeste, avec un jeton anonyme si le registre l’exige.
  async function manifeste(ref, reference, methode) {
    const reg = REGISTRES[ref.registre];
    const origine = 'https://' + reg.api;
    const url = `${origine}/v2/${ref.depot}/manifests/${reference}`;
    const appeler = async (porteur) => demander(url, { method: methode, headers: { Accept: ACCEPT, ...(porteur ? { Authorization: 'Bearer ' + porteur } : {}) } }, origine);
    let reponse = await appeler(jetons.get(ref.registre + '/' + ref.depot)?.valeur);
    if (reponse.status === 401) {
      const defi = lireDefi(reponse.headers.get('www-authenticate'));
      await reponse.body?.cancel().catch(() => {});
      if (!defi) throw new Incident('Accès refusé', { statut: 401 });
      jetons.delete(ref.registre + '/' + ref.depot);
      reponse = await appeler(await jeton(ref.registre, reg, ref.depot, defi));
    }
    // Docker Hub annonce son quota restant (« 98;w=21600 ») : sous 10, on cesse de l’interroger pendant une heure.
    if (reg.hub && Number(/^(\d+)/.exec(reponse.headers.get('ratelimit-remaining') ?? '')?.[1] ?? Infinity) < 10) {
      blocages.set(ref.registre, maintenant() + DUREES.blocageDefaut);
    }
    if (reponse.status !== 200) { await reponse.body?.cancel().catch(() => {}); throw new Incident('Manifeste indisponible', { statut: reponse.status }); }
    const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const empreinte = reponse.headers.get('docker-content-digest');
    if (methode === 'HEAD') return { type, empreinte: DIGEST.test(empreinte ?? '') ? empreinte : null };
    const corps = JSON.parse(await lireLimite(reponse, TAILLE_MANIFESTE));
    return { type, corps };
  }

  // Compare l’empreinte publiée pour le tag avec celles de l’image locale, puis, si elles diffèrent,
  // le manifeste de la plateforme de l’hôte dans l’index publié et dans l’index local (ils peuvent être identiques
  // quand seule une autre architecture a changé).
  async function comparer(ref, locales) {
    const tete = await manifeste(ref, ref.tag, 'HEAD');
    if (!tete.empreinte) return 'inconnu';
    if (locales.includes(tete.empreinte)) return 'a-jour';
    if (!TYPES_INDEX.has(tete.type)) return 'disponible';
    const publie = await manifeste(ref, tete.empreinte, 'GET');
    const bon = manifesteDePlateforme(publie.corps, plateforme);
    if (!bon) return 'inconnu';
    if (locales.includes(bon)) return 'a-jour';
    for (const locale of locales.slice(0, 3)) {
      const ancien = await manifeste(ref, locale, 'GET').catch((e) => { if (e.bloquerMs) throw e; return null; });
      if (ancien && TYPES_INDEX.has(ancien.type) && manifesteDePlateforme(ancien.corps, plateforme) === bon) return 'a-jour';
    }
    return 'disponible';
  }

  // Résultat et durée de validité : long pour une réponse nette, court après un incident (réseau, quota, refus).
  // `repoDigests: null` : la liste des images n’a pas pu être lue (proxy Docker sans accès aux images, par exemple).
  async function verifier(entree) {
    const ref = analyserReference(entree.reference);
    const inconnu = (motif, duree = DUREES.resultat) => ({ etat: 'inconnu', motif, duree });
    if (!ref) return inconnu('reference');
    if (ref.digest) return { etat: 'epinglee', duree: DUREES.resultat };
    if (!ref.supporte) return inconnu('registre');
    if (entree.repoDigests === null) return inconnu(entree.liste === 'sans-empreintes' ? 'proxy-perime' : 'liste-images', DUREES.incident);
    const locales = empreintesLocales(ref, entree.repoDigests);
    if (!locales.length) return inconnu('sans-empreinte');
    const reste = (blocages.get(ref.registre) ?? 0) - maintenant();
    if (reste > 0) return inconnu('quota', Math.max(DUREES.incident, reste));
    try {
      const etat = await comparer(ref, locales);
      return etat === 'inconnu' ? inconnu('reponse') : { etat, duree: DUREES.resultat };
    } catch (e) {
      if (e?.bloquerMs) blocages.set(ref.registre, maintenant() + e.bloquerMs);
      return inconnu(e instanceof Incident ? e.motif : 'injoignable', Math.max(DUREES.incident, e?.bloquerMs ?? 0));
    }
  }

  const cleEntree = (e) => JSON.stringify([e.reference, e.repoDigests === null ? null : e.repoDigests ?? [], e.liste ?? null]);

  async function parcourir(aVerifier) {
    const file = [...aVerifier];
    const motifs = new Map();
    await Promise.all(Array.from({ length: PARALLELISME }, async () => {
      for (let e = file.shift(); e; e = file.shift()) {
        const { etat, motif, duree } = await verifier(e);
        resultats.set(cleEntree(e), { etat, motif, expiration: maintenant() + duree });
        if (motif) motifs.set(motif, (motifs.get(motif) ?? 0) + 1);
      }
    }));
    // Une seule ligne par cycle (un cycle au plus toutes les 30 min par image) : images non vérifiées, par raison.
    if (motifs.size) {
      const total = [...motifs.values()].reduce((a, b) => a + b, 0);
      journal(`[images] ${total} image${total > 1 ? 's' : ''} non vérifiée${total > 1 ? 's' : ''} : `
        + [...motifs].map(([m, n]) => n + ' ' + MOTIFS_MAJ[m]).join(', '));
    }
    while (resultats.size > ENTREES_MAX) resultats.delete(resultats.keys().next().value);
  }

  return {
    // État connu pour chaque image (jamais d’attente) ; une vérification part en arrière-plan pour celles qui manquent.
    // `null` : pas encore vérifiée. Aucune erreur ne remonte.
    etats(entrees) {
      const uniques = new Map(entrees.slice(0, IMAGES_MAX).map((e) => [cleEntree(e), e]));
      const manquantes = [...uniques].filter(([cle]) => (resultats.get(cle)?.expiration ?? 0) <= maintenant()).map(([, e]) => e);
      if (manquantes.length && !cycle) {
        cycle = parcourir(manquantes).catch(() => {}).finally(() => { cycle = null; });
      }
      return entrees.map((e) => resultats.get(cleEntree(e))?.etat ?? null);
    },
    // Raison connue d’un état « inconnu » (code de MOTIFS_MAJ), sans lancer de vérification.
    motif: (entree) => resultats.get(cleEntree(entree))?.motif ?? null,
    attendre: () => cycle ?? Promise.resolve(),
    verifier: async (entree) => (await verifier(entree)).etat,
    raison: async (entree) => (await verifier(entree)).motif ?? null,
  };
}
