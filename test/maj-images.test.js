import assert from 'node:assert/strict';
import test from 'node:test';
import { analyserReference, creerVerificateurImages, empreintesLocales, manifesteDePlateforme, plateformeHote } from '../server/prive/sources/maj-images.js';
import { creerFichesConteneurs } from '../server/prive/sources/docker.js';

const h = (c) => 'sha256:' + c.repeat(64);
const [ANCIEN_INDEX, NOUVEL_INDEX, PLAT_ANCIEN, PLAT_NOUVEAU, AUTRE_ARCH, AUTRE_ARCH_NEUF] = ['1', '2', '3', '4', '5', '6'].map(h);
const AMD64 = { os: 'linux', architecture: 'amd64', variant: null };
const index = (amd64, arm64) => ({ manifests: [
  { digest: amd64, platform: { os: 'linux', architecture: 'amd64' } },
  { digest: arm64, platform: { os: 'linux', architecture: 'arm64', variant: 'v8' } },
  { digest: h('f'), platform: { os: 'unknown', architecture: 'unknown' } },
] });
const TYPE_INDEX = 'application/vnd.oci.image.index.v1+json';

// Faux registre : ne connaît que les adresses de `routes`, journalise chaque requête.
function fauxRegistre(routes) {
  const requetes = [];
  const transport = (origine) => async (url, options = {}) => {
    const u = new URL(url);
    assert.equal(u.origin, origine, 'chaque requête reste sur son origine');
    const entetes = Object.fromEntries(new Headers(options.headers));
    requetes.push({ methode: options.method, url: u.pathname + u.search, entetes });
    const reponse = routes(u, options.method, entetes) ?? { statut: 404 };
    return new Response(options.method === 'HEAD' ? null : JSON.stringify(reponse.corps ?? {}), {
      status: reponse.statut ?? 200, headers: reponse.entetes ?? {} });
  };
  return { transport, requetes };
}

const verificateur = (registre, extra = {}) => creerVerificateurImages({ transport: registre.transport, plateforme: AMD64, ...extra });
const image = 'ghcr.io/exemple/service:stable';
const entree = (...repoDigests) => ({ reference: image, repoDigests: repoDigests.map((d) => 'ghcr.io/exemple/service@' + d) });
const manifeste = (corps, empreinte) => ({ corps, entetes: { 'content-type': TYPE_INDEX, 'docker-content-digest': empreinte } });

function ghcr({ nouvel = index(PLAT_NOUVEAU, AUTRE_ARCH), ancien = index(PLAT_ANCIEN, AUTRE_ARCH) } = {}) {
  return fauxRegistre((u) => {
    const m = /^\/v2\/exemple\/service\/manifests\/(.+)$/.exec(u.pathname);
    if (!m) return null;
    if (m[1] === 'stable') return { entetes: { 'content-type': TYPE_INDEX, 'docker-content-digest': NOUVEL_INDEX } };
    if (m[1] === NOUVEL_INDEX) return manifeste(nouvel, NOUVEL_INDEX);
    if (m[1] === ANCIEN_INDEX) return manifeste(ancien, ANCIEN_INDEX);
    return null;
  });
}

test('références : alias de registre, bibliothèque officielle, empreinte épinglée et rejets', () => {
  assert.deepEqual(analyserReference('nginx'), { registre: 'docker.io', depot: 'library/nginx', tag: 'latest', digest: null, supporte: true });
  assert.equal(analyserReference('lscr.io/linuxserver/exemple:1.2').registre, 'ghcr.io');
  assert.equal(analyserReference('quay.io/exemple/app:v1').registre, 'quay.io');
  assert.equal(analyserReference('registre.exemple.test:5000/app:1').supporte, false);
  assert.equal(analyserReference('exemple/app@' + h('a')).digest, h('a'));
  for (const mauvaise of ['', 'a b', 'EXEMPLE/../x', 'app@sha256:court', 'ghcr.io/Exemple/APP', 'x'.repeat(300), 'a/b:tag:encore', null]) {
    assert.equal(analyserReference(mauvaise), null, String(mauvaise));
  }
  assert.deepEqual(empreintesLocales(analyserReference(image), ['ghcr.io/exemple/service@' + h('1'), 'ghcr.io/autre/depot@' + h('2'), 7, 'sans-empreinte']), [h('1')]);
});

test('plateforme : l’architecture de l’hôte choisit le bon manifeste d’un index multi-arch', () => {
  assert.equal(manifesteDePlateforme(index(PLAT_NOUVEAU, AUTRE_ARCH), AMD64), PLAT_NOUVEAU);
  assert.equal(manifesteDePlateforme(index(PLAT_NOUVEAU, AUTRE_ARCH), plateformeHote('arm64')), AUTRE_ARCH);
  assert.equal(manifesteDePlateforme(index(PLAT_NOUVEAU, AUTRE_ARCH), { os: 'linux', architecture: 's390x' }), null);
  assert.equal(manifesteDePlateforme({ manifests: 'x' }, AMD64), null);
});

test('une autre architecture a changé : l’index diffère, mais pas le manifeste de l’hôte', async () => {
  const registre = ghcr({ nouvel: index(PLAT_ANCIEN, AUTRE_ARCH_NEUF), ancien: index(PLAT_ANCIEN, AUTRE_ARCH) });
  assert.equal(await verificateur(registre).verifier(entree(ANCIEN_INDEX)), 'a-jour');
});

test('le manifeste de l’hôte a changé : mise à jour disponible', async () => {
  assert.equal(await verificateur(ghcr()).verifier(entree(ANCIEN_INDEX)), 'disponible');
});

test('même empreinte que le registre : à jour, avec une seule requête HEAD', async () => {
  const registre = ghcr();
  assert.equal(await verificateur(registre).verifier(entree(NOUVEL_INDEX)), 'a-jour');
  assert.deepEqual(registre.requetes.map((r) => r.methode), ['HEAD']);
});

test('image tirée par le manifeste de sa plateforme : à jour sans toucher l’ancien index', async () => {
  assert.equal(await verificateur(ghcr()).verifier(entree(PLAT_NOUVEAU)), 'a-jour');
});

test('jeton anonyme demandé sur l’hôte prévu, avec la portée en lecture du seul dépôt', async () => {
  const registre = fauxRegistre((u, methode, entetes) => {
    if (u.hostname === 'auth.docker.io') return { corps: { token: 'jeton-fictif', expires_in: 300 } };
    if (!entetes.authorization) {
      return { statut: 401, entetes: { 'www-authenticate': 'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:autre:push"' } };
    }
    return { entetes: { 'content-type': 'application/vnd.docker.distribution.manifest.v2+json', 'docker-content-digest': h('9') } };
  });
  const v = verificateur(registre);
  assert.equal(await v.verifier({ reference: 'exemple/app:1', repoDigests: ['exemple/app@' + h('9')] }), 'a-jour');
  const jeton = registre.requetes.find((r) => r.url.startsWith('/token'));
  assert.match(jeton.url, /scope=repository%3Aexemple%2Fapp%3Apull/);
  assert.doesNotMatch(jeton.url, /push|autre/);
  assert.equal(jeton.entetes.authorization, undefined);
  assert.equal(registre.requetes.at(-1).entetes.authorization, 'Bearer jeton-fictif');
  // Le jeton est réutilisé : pas de nouveau défi.
  const avant = registre.requetes.length;
  await v.verifier({ reference: 'exemple/app:1', repoDigests: ['exemple/app@' + h('9')] });
  assert.equal(registre.requetes.length, avant + 1);
});

test('un défi qui désigne un autre hôte ou un autre protocole est refusé : aucun jeton demandé', async () => {
  for (const realm of ['https://pirate.example.test/token', 'http://auth.docker.io/token', 'https://auth.docker.io:8443/token', 'https://utilisateur:secret-fictif' + '@auth.docker.io/token']) {
    const registre = fauxRegistre(() => ({ statut: 401, entetes: { 'www-authenticate': `Bearer realm="${realm}",service="registry.docker.io"` } }));
    assert.equal(await verificateur(registre).verifier({ reference: 'exemple/app:1', repoDigests: ['exemple/app@' + h('9')] }), 'inconnu', realm);
    assert.equal(registre.requetes.length, 1, realm);
  }
});

test('un registre privé (401 sans défi) donne « inconnu », jamais une erreur', async () => {
  const registre = fauxRegistre(() => ({ statut: 401 }));
  assert.equal(await verificateur(registre).verifier(entree(ANCIEN_INDEX)), 'inconnu');
});

test('429 : le registre n’est plus interrogé pendant le délai demandé, puis reprend', async () => {
  let t = 1_000_000;
  const registre = fauxRegistre(() => ({ statut: 429, entetes: { 'retry-after': '120' } }));
  const v = verificateur(registre, { maintenant: () => t });
  assert.equal(await v.verifier(entree(ANCIEN_INDEX)), 'inconnu');
  assert.equal(await v.verifier({ ...entree(ANCIEN_INDEX), reference: 'ghcr.io/exemple/service:autre' }), 'inconnu');
  assert.equal(registre.requetes.length, 1, 'aucune seconde requête pendant le blocage');
  t += 121_000;
  await v.verifier(entree(ANCIEN_INDEX));
  assert.equal(registre.requetes.length, 2);
});

test('Docker Hub : un quota restant presque épuisé suspend les requêtes', async () => {
  const registre = fauxRegistre(() => ({ entetes: { 'content-type': TYPE_INDEX, 'docker-content-digest': h('9'), 'ratelimit-remaining': '3;w=21600' } }));
  const v = verificateur(registre);
  const hub = (nom) => ({ reference: nom, repoDigests: [nom.split(':')[0] + '@' + h('9')] });
  assert.equal(await v.verifier(hub('exemple/un:1')), 'a-jour');
  assert.equal(await v.verifier(hub('exemple/deux:1')), 'inconnu');
  assert.equal(registre.requetes.length, 1);
});

test('une redirection n’est jamais suivie', async () => {
  const registre = fauxRegistre(() => ({ statut: 301, entetes: { location: 'https://pirate.example.test/v2/' } }));
  assert.equal(await verificateur(registre).verifier(entree(ANCIEN_INDEX)), 'inconnu');
  assert.equal(registre.requetes.length, 1);
});

test('adresse privée : le vrai transport refuse la connexion avant toute requête', async () => {
  let connexions = 0;
  const https = () => { connexions++; throw new Error('ne doit pas être appelé'); };
  for (const adresse of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '192.168.1.20', 'fd00::5']) {
    const v = creerVerificateurImages({ plateforme: AMD64, https, resoudre: async () => [{ address: adresse, family: adresse.includes(':') ? 6 : 4 }] });
    assert.equal(await v.verifier(entree(ANCIEN_INDEX)), 'inconnu', adresse);
  }
  // Une résolution qui mêle adresse publique et adresse privée est refusée aussi.
  const mixte = creerVerificateurImages({ plateforme: AMD64, https, resoudre: async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }] });
  assert.equal(await mixte.verifier(entree(ANCIEN_INDEX)), 'inconnu');
  assert.equal(connexions, 0);
  // Témoin : une adresse publique vérifiée atteint bien la connexion (qui échoue ici, donc « inconnu »).
  const publique = creerVerificateurImages({ plateforme: AMD64, https, resoudre: async () => [{ address: '8.8.8.8', family: 4 }] });
  assert.equal(await publique.verifier(entree(ANCIEN_INDEX)), 'inconnu');
  assert.equal(connexions, 1);
});

test('image locale sans RepoDigests, épinglée ou venant d’un registre non prévu : aucune requête', async () => {
  const registre = ghcr();
  const v = verificateur(registre);
  assert.equal(await v.verifier({ reference: image, repoDigests: [] }), 'inconnu');
  assert.equal(await v.verifier({ reference: image }), 'inconnu');
  assert.equal(await v.verifier({ reference: 'ghcr.io/exemple/service@' + h('1'), repoDigests: [] }), 'epinglee');
  assert.equal(await v.verifier({ reference: 'registre.exemple.test/app:1', repoDigests: ['registre.exemple.test/app@' + h('1')] }), 'inconnu');
  assert.equal(await v.verifier({ reference: 'sha256:' + 'a'.repeat(64), repoDigests: [] }), 'inconnu');
  assert.equal(registre.requetes.length, 0);
});

test('cache : la vérification part en arrière-plan, sert son résultat ensuite et ne réinterroge pas avant l’échéance', async () => {
  let t = 5_000_000;
  const registre = ghcr();
  const v = verificateur(registre, { maintenant: () => t });
  assert.deepEqual(v.etats([entree(ANCIEN_INDEX)]), [null]);
  await v.attendre();
  assert.deepEqual(v.etats([entree(ANCIEN_INDEX)]), ['disponible']);
  const nombre = registre.requetes.length;
  await v.attendre();
  t += 5 * 3600_000;
  v.etats([entree(ANCIEN_INDEX)]);
  await v.attendre();
  assert.equal(registre.requetes.length, nombre, 'cache d’au moins quelques heures');
  t += 2 * 3600_000;
  assert.deepEqual(v.etats([entree(ANCIEN_INDEX)]), ['disponible'], 'résultat périmé servi pendant le renouvellement');
  await v.attendre();
  assert.ok(registre.requetes.length > nombre);
});

test('concurrence bornée à deux requêtes et une seule vérification par image identique', async () => {
  let actives = 0, maximum = 0, total = 0;
  const transport = () => async () => {
    actives++; total++; maximum = Math.max(maximum, actives);
    await new Promise((r) => setTimeout(r, 15));
    actives--;
    return new Response(null, { status: 200, headers: { 'content-type': TYPE_INDEX, 'docker-content-digest': h('9') } });
  };
  const v = creerVerificateurImages({ transport, plateforme: AMD64 });
  const entrees = Array.from({ length: 8 }, (_, i) => ({ reference: `ghcr.io/exemple/s${i}:1`, repoDigests: [`ghcr.io/exemple/s${i}@${h('9')}`] }));
  v.etats([...entrees, ...entrees]);
  await v.attendre();
  assert.equal(maximum, 2);
  assert.equal(total, 8);
  assert.deepEqual(v.etats(entrees), Array(8).fill('a-jour'));
});

test('un manifeste démesuré est refusé', async () => {
  const registre = fauxRegistre((u, methode) => methode === 'HEAD'
    ? { entetes: { 'content-type': TYPE_INDEX, 'docker-content-digest': NOUVEL_INDEX } }
    : { corps: { manifests: 'x'.repeat(600_000) } });
  assert.equal(await verificateur(registre).verifier(entree(ANCIEN_INDEX)), 'inconnu');
});

test('widget : libellés de mise à jour et décompte, sans rien afficher pour une image non vérifiée', async () => {
  const { libelleMaj, nombreMaj, resumeMaj } = await import('../web/public/widgets-sante.js');
  assert.equal(libelleMaj({ maj: 'disponible' }), 'Mise à jour disponible');
  assert.equal(libelleMaj({ maj: 'epinglee' }), 'Image épinglée');
  assert.equal(libelleMaj({ maj: 'inconnu' }), 'Mise à jour inconnue');
  assert.equal(libelleMaj({}), null);
  assert.equal(libelleMaj({ maj: '__proto__' }), null);
  assert.equal(nombreMaj([{ maj: 'disponible' }, { maj: 'a-jour' }, {}, { maj: 'disponible' }]), 2);
  assert.equal(resumeMaj(1), '1 mise à jour d’image disponible');
  assert.equal(resumeMaj(3), '3 mises à jour d’images disponibles');
  for (const nul of [0, -1, NaN, undefined]) assert.equal(resumeMaj(nul), '', String(nul));
});

test('fiches : le résumé et le détail portent l’état de mise à jour, jamais une écriture Docker', async () => {
  const id = h('7');
  const appels = [];
  const docker = async ({ path, method }) => {
    appels.push([method, path]);
    if (path === '/containers/json?all=true') return [{ Id: 'c1', Names: ['/exemple-web'], State: 'running', Status: 'Up', Created: 1 }];
    if (path === '/images/json') return [{ Id: id, Created: 1, RepoTags: [image], RepoDigests: ['ghcr.io/exemple/service@' + ANCIEN_INDEX] }];
    return { Name: '/exemple-web', Id: 'c1', Image: id, State: { Status: 'running' }, RestartCount: 0, Config: { Image: image } };
  };
  const majImages = verificateur(ghcr());
  const fiches = creerFichesConteneurs('/proxy/fictif', docker, Date.now, undefined, { majImages });
  assert.equal((await fiches.resume()).elements[0].maj, undefined, 'pas encore vérifiée');
  await majImages.attendre();
  assert.equal((await fiches.resume()).elements[0].maj, 'disponible');
  assert.equal((await fiches.detail('exemple-web')).maj, 'disponible');
  assert.ok(appels.every(([methode]) => methode === 'GET'));
});

// #741 : sur l'instance réelle, 20 images sur 22 restaient « inconnu » sans aucune explication ni ligne de journal.
test('« inconnu » garde sa raison : liste refusée, sans empreinte, registre, accès, tag, quota, réseau', async () => {
  const raison = (registre, e) => verificateur(registre).raison(e);
  const vide = fauxRegistre(() => null);
  assert.equal(await raison(vide, { reference: image, repoDigests: null }), 'liste-images');
  assert.equal(await raison(vide, { reference: image, repoDigests: [] }), 'sans-empreinte');
  assert.equal(await raison(vide, { reference: 'registre.exemple.test/app:1', repoDigests: null }), 'registre');
  assert.equal(await raison(vide, { reference: 'a b', repoDigests: [] }), 'reference');
  assert.equal(await raison(vide, entree(ANCIEN_INDEX)), 'introuvable');
  assert.equal(await raison(fauxRegistre(() => ({ statut: 401 })), entree(ANCIEN_INDEX)), 'acces');
  assert.equal(await raison(fauxRegistre(() => ({ statut: 429 })), entree(ANCIEN_INDEX)), 'quota');
  assert.equal(await raison(fauxRegistre(() => ({ statut: 500 })), entree(ANCIEN_INDEX)), 'reponse');
  const panne = { transport: () => async () => { throw new Error('ECONNREFUSED'); } };
  assert.equal(await raison(panne, entree(ANCIEN_INDEX)), 'injoignable');
  assert.equal(await raison(ghcr(), entree(ANCIEN_INDEX)), null, 'aucune raison quand la vérification conclut');
  assert.equal(vide.requetes.length, 1, 'seule la recherche du tag interroge le registre');
});

test('proxy Docker sans accès aux images : « inconnu » expliqué dans les fiches, une seule ligne de journal par cycle', async () => {
  const id = h('7');
  const journal = [];
  const docker = async ({ path }) => {
    if (path === '/containers/json?all=true') return ['un', 'deux'].map((n) => ({ Id: 'c' + n, Names: ['/exemple-' + n], State: 'running', Status: 'Up', Created: 1 }));
    if (path === '/images/json') throw Object.assign(new Error('Refusé'), { statut: 403 });
    const nom = /^\/containers\/(exemple-\w+)\/json$/.exec(path)[1];
    return { Name: '/' + nom, Id: 'c' + nom.slice(8), Image: id, State: { Status: 'running' }, RestartCount: 0, Config: { Image: image } };
  };
  const registre = ghcr();
  const majImages = verificateur(registre, { journal: (l) => journal.push(l) });
  const fiches = creerFichesConteneurs('/proxy/fictif', docker, Date.now, undefined, { majImages });
  await fiches.resume();
  await majImages.attendre();
  const { elements } = await fiches.resume();
  assert.deepEqual(elements.map((e) => [e.maj, e.majMotif]), [['inconnu', 'liste-images'], ['inconnu', 'liste-images']]);
  assert.equal((await fiches.detail('exemple-un')).majMotif, 'liste-images');
  assert.deepEqual(journal, ['[images] 1 image non vérifiée : 1 liste des images refusée par le proxy Docker'], 'deux conteneurs, une même image');
  assert.equal(registre.requetes.length, 0, 'aucun registre interrogé sans empreinte locale');
  const { raisonMaj } = await import('../web/public/widgets-sante.js');
  assert.match(raisonMaj(elements[0]), /IMAGES=1/);
  assert.equal(raisonMaj({ maj: 'a-jour', majMotif: 'quota' }), null);
  assert.equal(raisonMaj({ maj: 'inconnu', majMotif: '__proto__' }), null);
});
