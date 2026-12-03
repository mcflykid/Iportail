
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

const LIMITE = 1024 * 1024;
const ID_FICTIF = 'AAAAAAAAAAAAAAAAAAAAAA';
const MODULE = /(?:["'(\s])((?:\/app\/|\.\/)[\w-]+\.(?:js|css)(?:\?v=[a-f0-9]{8,64})?)(?=["')\s])/gi;
const LOCAUX = /^(?:localhost|.*\.(?:local|lan|internal))$/i;

async function requete(origine, chemin, signal, methode = 'GET', contenu = false) {
  const debut = performance.now();
  const r = await fetch(new URL(chemin, origine), { method: methode, redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]) });
  const entetes = r.headers;
  if (!contenu) {
    await r.body?.cancel();
    return { statut: r.status, entetes, ms: Math.round(performance.now() - debut) };
  }
  if (Number(entetes.get('content-length')) > LIMITE) {
    await r.body?.cancel();
    throw new Error('Réponse volumineuse');
  }
  const morceaux = [];
  let taille = 0;
  for await (const fragment of r.body ?? []) {
    taille += fragment.byteLength;
    if (taille > LIMITE) throw new Error('Réponse volumineuse');
    morceaux.push(fragment);
  }
  return { statut: r.status, entetes, corps: Buffer.concat(morceaux).toString('utf8'), ms: Math.round(performance.now() - debut) };
}

function dispositionPublique(d) {
  if (!d || !Array.isArray(d.pages) || !d.apps || !d.widgets || !Array.isArray(d.dock)) return false;
  if (d.pages.some((page) => page.prive || !Array.isArray(page.elements) || page.elements.some((e) =>
    e.type === 'systeme' && ['maison', 'boutique', 'fichiers'].includes(e.id)))) return false;
  if (d.dock.some((id) => ['maison', 'boutique', 'fichiers'].includes(id))) return false;
  if (Object.values(d.widgets).some((w) => typeof w.type !== 'string' || w.type.startsWith('prive-') ||
    ['conteneur', 'container', 'urlInterne', 'token', 'cle'].some((k) => Object.hasOwn(w.config ?? {}, k)))) return false;
  if (Object.hasOwn(d.reglages ?? {}, 'notifications') || Object.hasOwn(d.reglages ?? {}, 'supervision')) return false;
  const contientAdresse = (v) => typeof v === 'string'
    ? /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(v) || v.split(/[\s\[\],()/]+/).some((mot) => isIP(mot))
    : v && typeof v === 'object' && Object.values(v).some(contientAdresse);
  if (contientAdresse(d)) return false;
  return Object.values(d.apps).every((app) => {
    try { const u = new URL(app.href); return ['https:', 'http:'].includes(u.protocol) && !LOCAUX.test(u.hostname) && !u.username && !u.password; }
    catch { return false; }
  });
}

function securite(entetes) {
  const csp = entetes.get('content-security-policy') ?? '';
  return /default-src 'none'/.test(csp) && /script-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp) &&
    !/unsafe-(?:inline|eval)/.test(csp) && entetes.get('x-content-type-options') === 'nosniff' &&
    entetes.get('referrer-policy') === 'no-referrer' && /\bnoindex\b/i.test(entetes.get('x-robots-tag') ?? '');
}

export function analyserServeur(rapport) {
  const _bool = (valeur) => valeur === true ? true : valeur === false ? false : null;
  return [
    ['Conteneur portail en bonne santé', _bool(rapport?.portail), true],
    ['Aucun redémarrage du portail', _bool(rapport?.redemarrages), true],
    ['Image du portail attendue', _bool(rapport?.image), true],
    ['Image de retour arrière présente', _bool(rapport?.precedent), true],
    ['Conteneurs Compose actifs et sans état unhealthy', _bool(rapport?.piles), true],
    ['Aucune erreur Cloudflare sur la fenêtre', _bool(rapport?.cloudflare), false],
    ['Espace disponible, 10 % au minimum', _bool(rapport?.disque), true],
    ['Sessions Plex', null, false],
  ];
}

export async function verifierMiseEnLigne({ adresse = 'http://localhost:8081', version, partages = false, lireServeur } = {}) {
  const origine = new URL(adresse);
  if (!['http:', 'https:'].includes(origine.protocol) || origine.username || origine.password ||
      origine.pathname !== '/' || origine.search || origine.hash || version !== undefined && !/^[a-f0-9]{8,64}$/.test(version)) throw new Error('Options invalides');
  const signal = AbortSignal.timeout(24_000);
  const verifier = async (nom, action, critique = true) => {
    try {
      const valeur = await action();
      return { nom, critique, ok: typeof valeur === 'boolean' ? valeur : valeur.ok, ...(
        Number.isFinite(valeur?.ms) ? { ms: valeur.ms } : {}) };
    } catch { return { nom, critique, ok: false }; }
  };
  const get = (chemin, corps = false) => requete(origine, chemin, signal, 'GET', corps);
  const serveur = lireServeur ? Promise.resolve().then(lireServeur).catch(() => null) : null;
  const accueil = get('/', true).catch(() => null);
  const disposition = get('/api/disposition', true).catch(() => null);
  const lignes = await Promise.all([
    verifier('Santé HTTP', async () => { const r = await get('/health', true); return { ok: r.statut === 200 && JSON.parse(r.corps).ok === true && /no-store/.test(r.entetes.get('cache-control') ?? ''), ms: r.ms }; }),
    verifier('Accueil HTTP', async () => { const r = await accueil; return { ok: r?.statut === 200 && /^text\/html/.test(r.entetes.get('content-type') ?? ''), ms: r?.ms }; }),
    verifier('Sécurité et indexation', async () => securite((await accueil).entetes)),
    verifier('Disposition publique et cache', async () => { const r = await disposition; return r?.statut === 200 && /^application\/json/.test(r.entetes.get('content-type') ?? '') && /no-store/.test(r.entetes.get('cache-control') ?? '') && dispositionPublique(JSON.parse(r.corps)); }),
    verifier('Administration privée anonyme', async () => (await Promise.all(['/admin/api/prive/lumieres','/admin/api/disposition'].map((p) => get(p)))).every((r) => [401,403,404].includes(r.statut))),
    verifier('Partages et anciens liens', async () => {
      const url = '/api/partage/' + ID_FICTIF + '/info';
      const [api, page, ancien, post] = await Promise.all([get(url), get('/partage/'+ID_FICTIF), get('/share/'+ID_FICTIF), requete(origine,url,signal,'POST')]);
      return api.statut === 404 && page.statut === (partages ? 200 : 404) && ancien.statut === (partages ? 410 : 404) && post.statut === 405;
    }),
    verifier('Dossiers internes inaccessibles', async () => (await Promise.all(
      ['/data/disposition.defaut.json','/deploiement/compose.exemple.yaml','/docs/README.md','/test/fichiers.test.js','/.env'].map((p) => requete(origine,p,signal,'HEAD'))))
      .every((r) => [403,404].includes(r.statut))),
    verifier('Fond et icône publics', async () => {
      const r = await disposition;
      const choix = JSON.parse(r.corps)?.reglages?.fond;
      const images = ['/assets/icons/portail.png'];
      if (typeof choix === 'string' || choix?.mode === 'image') {
        const fond = typeof choix === 'string' ? choix : choix.chemin || choix.repli;
        if (!/^\/(?:assets\/fonds?|fonds)\/[\w.-]+\.(?:webp|png|jpe?g|svg)$/i.test(fond ?? '')) return false;
        images.push(fond);
      } else if (!['couleur', 'degrade'].includes(choix?.mode)) return false;
      return (await Promise.all(images.map(chemin => get(chemin))))
        .every(v => v.statut === 200 && /^image\//.test(v.entetes.get('content-type') ?? ''));
    }),
  ]);

  let servie = null, cacheModules = true;
  lignes.push(await verifier('Empreinte et modules publics', async () => {
    const sources = [...(await accueil).corps.matchAll(MODULE)].map((m) => m[1]).filter((p) => p.startsWith('/app/'));
    const versions = new Set(sources.map((p) => /\?v=([a-f0-9]{8,64})$/.exec(p)?.[1]));
    if (versions.size !== 1 || versions.has(undefined)) return false;
    servie = [...versions][0];
    if (version && servie !== version || !sources.some((p) => p.startsWith('/app/main.js?')) ||
        !sources.some((p) => p.startsWith('/app/style.css?'))) return false;
    const vus = new Set();
    let file = [...new Set(sources)];
    while (file.length && vus.size + file.length <= 90) {
      const lot = file;
      file = [];
      const resultats = await Promise.all(lot.map(async (p) => get(p, true)));
      for (const [i, r] of resultats.entries()) {
        const p = lot[i], js = p.split('?')[0].endsWith('.js');
        if (r.statut !== 200 || !(js ? /^(?:text|application)\/javascript/ : /^text\/css/).test(r.entetes.get('content-type') ?? '')) return false;
        // Le CDN peut mettre en cache les seules ressources dont l’URL change à chaque version.
        const cache = r.entetes.get('cache-control') ?? '';
        const versionnee = new URL(p, origine).searchParams.get('v') === servie;
        if (!/no-cache|no-store|max-age=0\b/i.test(cache) && !(versionnee && /\bmax-age=\d+\b/i.test(cache))) cacheModules = false;
        vus.add(p);
        for (const [, brut] of r.corps.matchAll(MODULE)) {
          const chemin = brut.replace(/^\.\//, '/app/');
          const v = /\?v=([a-f0-9]{8,64})$/.exec(chemin)?.[1];
          if (v && v !== servie) return false;
          const c = v ? chemin : chemin + '?v=' + servie;
          if (!vus.has(c) && !lot.includes(c) && !file.includes(c)) file.push(c);
        }
      }
    }
    return file.length === 0;
  }));
  lignes.push({ nom: 'Cache navigateur des modules', critique: true, ok: servie ? cacheModules : null });
  const prive = await get('/assets/fond/prive.jpg').then((r) => r.statut === 200, () => null);
  lignes.push({ nom: 'Fond prive.jpg servi', critique: false, ok: prive });
  if (serveur) for (const [nom, ok, critique] of analyserServeur(await serveur)) lignes.push({ nom, ok, critique });
  return { ok: lignes.every((l) => !l.critique || l.ok === true), version: servie, controles: lignes };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    const flags = new Set(args.filter((a) => a.startsWith('--')));
    if ([...flags].some((a) => !['--json','--partages-actifs'].includes(a) && !/^--version=[a-f0-9]{8,64}$/.test(a))) throw new Error();
    const rapport = await verifierMiseEnLigne({ adresse: args.find((a) => !a.startsWith('--')),
      version: args.find((a) => a.startsWith('--version='))?.slice(10), partages: flags.has('--partages-actifs'), lireServeur: undefined });
    console.log(flags.has('--json') ? JSON.stringify(rapport, null, 2) :
      ['Contrôle | Résultat', ...rapport.controles.map((r) => `${r.nom} | ${r.ok === null ? 'non vérifié' : r.ok ? 'OK' : 'à vérifier'}${r.ms === undefined ? '' : ' · '+r.ms+' ms'}`),
        `Version servie | ${rapport.version ?? 'indisponible'}`].join('\n'));
    if (!rapport.ok) process.exitCode = 1;
  } catch { console.error('Recette indisponible ou options invalides.'); process.exitCode = 2; }
}
