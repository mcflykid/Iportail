import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { creerMedias } from '../server/medias/index.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { totpCode } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const JETON_FICTIF = 'jeton-fictif-medias';
const CHEMIN_PLEX = '/library/metadata/42/thumb/12345';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF90AAAAASUVORK5CYII=', 'base64');
let ecouteInterdite = false;

function json(contenu) {
  return { corps: JSON.stringify(contenu), headers: { 'content-type': 'application/json; charset=utf-8' } };
}

function affiches(...medias) {
  return json({ MediaContainer: { size: medias.length, Metadata: medias } });
}

function png(octets = PNG) {
  return { corps: octets, headers: { 'content-type': 'image/png' } };
}

async function monterService(t, fournisseur, traiter) {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-medias-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cheminSecret = join(dossier, 'secret-fictif');
  await writeFile(cheminSecret, JETON_FICTIF + '\n', { mode: 0o600 });

  let base = 'http://127.0.0.1';
  const appels = [];
  function repondre(url, method, headers) {
    const appel = { url: new URL(url, base), method, headers: new Headers(headers) };
    appels.push(appel);
    return traiter(appel);
  }

  if (!ecouteInterdite) {
    const serveur = createServer((req, res) => {
      req.resume();
      const { corps, statut = 200, headers } = repondre(req.url, req.method, req.headers);
      res.writeHead(statut, headers);
      // Une écriture avant end() force le streaming si Content-Length est absent.
      if (corps) res.write(corps);
      res.end();
    });
    await new Promise((resolve, reject) => {
      serveur.once('error', reject);
      serveur.listen(0, '127.0.0.1', resolve);
    }).catch((erreur) => {
      if (!['EACCES', 'EPERM'].includes(erreur.code)) throw erreur;
      ecouteInterdite = true;
      t.diagnostic('Écoute sur 127.0.0.1 interdite : les transactions HTTP sont simulées dans cette suite.');
    });
    if (serveur.listening) {
      t.after(() => new Promise((resolve, reject) => {
        serveur.close((erreur) => erreur ? reject(erreur) : resolve());
        serveur.closeAllConnections();
      }));
      base += ':' + serveur.address().port;
    }
  }

  if (ecouteInterdite) {
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      assert.equal(new URL(url).origin, base);
      const { corps, statut = 200, headers } = repondre(url, options.method ?? 'GET', options.headers);
      return new Response(corps, { status: statut, headers });
    });
  }
  const messages = [];
  const env = fournisseur === 'plex'
    ? { PLEX_URL: base, PLEX_TOKEN_FILE: cheminSecret }
    : { KAVITA_URL: base, KAVITA_KEY_FILE: cheminSecret };
  return { base, medias: creerMedias({ env, journal: (message) => messages.push(message) }), appels, messages };
}

test('les services non configurés conservent la démonstration et refusent les sortes inconnues', async () => {
  const medias = creerMedias({ env: { PLEX_URL: 'http://127.0.0.1', KAVITA_KEY_FILE: 'absent' } });
  assert.equal((await medias.lister('recents')).demo, true);
  assert.equal((await medias.lister('livres')).demo, true);
  assert.equal(await medias.image('a'.repeat(24)), null);
  await assert.rejects(medias.lister('constructeur'), { statut: 404 });
});

test('Plex renvoie huit cartes au plus et transcode une image avec un seul appel par clé', async (t) => {
  const { medias, appels } = await monterService(t, 'plex', ({ url }) => {
    if (url.pathname === '/photo/:/transcode') return png();
    return affiches(
      { type: 'episode', grandparentTitle: 'Série', title: 'Épisode', grandparentThumb: CHEMIN_PLEX, year: 2026 },
      { title: 'x'.repeat(170), thumb: 'http://127.0.0.1/ailleurs', art: CHEMIN_PLEX + '?identifiant=interdit' },
      { title: 'Film ' + JETON_FICTIF },
      { type: 'season', parentTitle: 'Une autre série', title: 'Season 3', index: 3 },
      ...Array.from({ length: 8 }, () => ({ title: 'Film' })),
    );
  });
  const id = createHash('sha256').update('plex:' + CHEMIN_PLEX).digest('hex').slice(0, 24);
  const [liste, listeParallele] = await Promise.all([medias.lister('recents'), medias.lister('recents')]);
  assert.deepEqual(liste, listeParallele);
  assert.equal(liste.demo, false);
  assert.equal(liste.elements.length, 8);
  assert.deepEqual(liste.elements[0], { titre: 'Série · Épisode', sousTitre: '2026', imageId: id });
  assert.deepEqual(liste.elements[1], { titre: 'x'.repeat(160), sousTitre: '', imageId: null });
  assert.deepEqual(liste.elements[2], { titre: 'Film', sousTitre: '', imageId: null });
  assert.deepEqual(liste.elements[3], { titre: 'Une autre série', sousTitre: 'Saison 3', imageId: null });
  assert.deepEqual(await medias.lister('recents'), liste);
  assert.equal(await medias.image('b'.repeat(24)), null);
  assert.equal(await medias.image(CHEMIN_PLEX), null);
  assert.equal(appels.length, 1);
  assert.equal(appels[0].url.pathname, '/library/recentlyAdded');
  assert.equal(appels[0].url.searchParams.get('X-Plex-Container-Size'), '8');

  const images = await Promise.all([medias.image(id), medias.image(id)]);
  for (const image of [...images, await medias.image(id)]) {
    assert.deepEqual(image, { octets: PNG, type: 'image/png' });
  }
  assert.equal(appels.length, 2);
  assert.equal(appels[1].url.pathname, '/photo/:/transcode');
  assert.deepEqual(Object.fromEntries(appels[1].url.searchParams), {
    url: CHEMIN_PLEX, width: '320', height: '480', minSize: '1',
  });
  assert.ok(appels.every(({ headers }) => headers.get('x-plex-token') === JETON_FICTIF));
});

for (const enCours of [true, false]) {
  test(`Kavita affiche ${enCours ? 'les lectures en cours' : 'les derniers ajouts si la liste est vide'}`, async (t) => {
    const serie = { id: 19, name: 'The Cycle', localizedName: 'Le cycle', folderPath: '/livres/prives', hasCoverImage: true };
    const { medias, appels } = await monterService(t, 'kavita', ({ url }) => {
      switch (url.pathname) {
        case '/api/Series/on-deck': return json(enCours ? [serie] : []);
        case '/api/Series/recently-added-v2': return json([serie]);
        case '/api/Series/metadata': return json({ writers: [{ name: 'Une autrice' }, { name: 'Un auteur' }] });
        case '/api/Image/series-cover': return png();
        default: return { statut: 404 };
      }
    });
    const chemin = '/api/Image/series-cover?seriesId=19';
    const imageId = createHash('sha256').update('kavita:' + chemin).digest('hex').slice(0, 24);
    assert.deepEqual(await medias.lister('livres'), {
      demo: false,
      elements: [{ titre: 'Le cycle', sousTitre: 'Une autrice, Un auteur', imageId }],
    });
    assert.deepEqual(await medias.image(imageId), { octets: PNG, type: 'image/png' });
    assert.deepEqual(appels.map(({ method, url }) => [method, url.pathname]), [
      ['POST', '/api/Series/on-deck'],
      ...(enCours ? [] : [['POST', '/api/Series/recently-added-v2']]),
      ['GET', '/api/Series/metadata'],
      ['GET', '/api/Image/series-cover'],
    ]);
    assert.equal(appels.at(-1).url.pathname + appels.at(-1).url.search, chemin);
    assert.ok(appels.every(({ headers }) => headers.get('x-api-key') === JETON_FICTIF));
  });
}

test('un 500 respecte la cadence des listes sans exposer le jeton', async (t) => {
  let heure = 1_000_000;
  t.mock.method(Date, 'now', () => heure);
  const { medias, appels, messages } = await monterService(t, 'plex', () => ({
    ...json({ erreur: JETON_FICTIF }),
    statut: 500,
  }));
  function verifier(erreur) {
    assert.equal(erreur.statut, 503);
    assert.equal(erreur.message, 'Service média indisponible');
    assert.ok(!erreur.stack.includes(JETON_FICTIF));
    assert.equal(erreur.cause, undefined);
    return true;
  }
  await Promise.all([assert.rejects(medias.lister('recents'), verifier), assert.rejects(medias.lister('recents'), verifier)]);
  heure += 89_999;
  await assert.rejects(medias.lister('recents'), verifier);
  assert.equal(appels.length, 1);
  heure += 1;
  await assert.rejects(medias.lister('recents'), verifier);
  assert.equal(appels.length, 2);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /plex · widget_indisponible/);
});

test('une redirection ne déclenche aucun appel vers sa destination', async (t) => {
  const { medias, appels } = await monterService(t, 'plex', () => ({ statut: 302, headers: { location: '/ailleurs' } }));
  await assert.rejects(medias.lister('recents'), { statut: 503 });
  assert.deepEqual(appels.map(({ url }) => url.pathname), ['/library/recentlyAdded']);
});

test('une liste qui dépasse 1 Mio est rejetée pendant la lecture', async (t) => {
  const { medias } = await monterService(t, 'plex', () => json('x'.repeat(1024 * 1024)));
  await assert.rejects(medias.lister('recents'), { statut: 503 });
});

test('les images hors format et au-delà de 768 Kio sont refusées', async (t) => {
  let tentatives = 0;
  const { medias, messages } = await monterService(t, 'plex', ({ url }) => {
    if (url.pathname === '/library/recentlyAdded') return affiches({ title: 'Visuel', thumb: CHEMIN_PLEX });
    if (tentatives++ === 0) return { corps: '<svg/>', headers: { 'content-type': 'image/svg+xml' } };
    return png(Buffer.alloc(768 * 1024 + 1));
  });
  const { elements: [{ imageId }] } = await medias.lister('recents');
  assert.equal(await medias.image(imageId), null);
  assert.equal(await medias.image(imageId), null);
  assert.deepEqual(messages, ['Image plex indisponible', 'Image plex indisponible']);
});

test('les listes expirent après 90 secondes et les images après cinq minutes', async (t) => {
  let heure = 1_000_000;
  t.mock.method(Date, 'now', () => heure);
  const { medias, appels } = await monterService(t, 'plex', ({ url }) => url.pathname === '/photo/:/transcode'
    ? png() : affiches({ title: 'Visuel', thumb: CHEMIN_PLEX }));
  const { elements: [{ imageId }] } = await medias.lister('recents');
  await medias.image(imageId);
  heure += 89_999;
  await medias.lister('recents');
  assert.equal(appels.length, 2);
  heure += 1;
  await medias.lister('recents');   // ancienne liste servie tout de suite (#529)…
  await medias.attendre('recents'); // …pendant que la nouvelle est relue
  assert.equal(appels.length, 3);
  heure += 209_999;
  await medias.image(imageId);
  assert.equal(appels.length, 3);
  heure += 1;
  await medias.image(imageId);
  assert.equal(appels.length, 4);
});

test('le cache d’images retire la plus ancienne au-delà de 16 Mio', async (t) => {
  let heure = 1_000_000;
  let lot = 0;
  t.mock.method(Date, 'now', () => heure);
  const grandeImage = Buffer.concat([PNG, Buffer.alloc(768 * 1024 - PNG.length)]);
  const { medias, appels } = await monterService(t, 'plex', ({ url }) => {
    if (url.pathname === '/photo/:/transcode') return png(grandeImage);
    return affiches(...Array.from({ length: 8 }, (_, i) => ({
      title: 'Visuel',
      thumb: `/library/metadata/${lot * 8 + i}/thumb/1`,
    })));
  });

  const premiereListe = await medias.lister('recents');
  const [{ imageId: ancienne }, { imageId: suivante }] = premiereListe.elements;
  for (const { imageId } of premiereListe.elements) await medias.image(imageId);
  for (lot = 1; lot <= 2; lot++) {
    heure += 90_000;
    await medias.lister('recents');
    await medias.attendre('recents');   // la liste expirée est renouvelée en arrière-plan (#529)
    const { elements } = await medias.lister('recents');
    const nombre = lot === 1 ? 8 : 6;
    for (const { imageId } of elements.slice(0, nombre)) await medias.image(imageId);
  }

  assert.equal(appels.length, 25);
  assert.equal(await medias.image(ancienne), null);
  assert.equal((await medias.image(suivante)).octets.length, grandeImage.length);
  assert.equal(appels.length, 25);
});

// #529 : la liste des ajouts récents suit le contrat des sources de widgets (dernière liste servie sans attendre).
test('une liste expirée est servie tout de suite pendant son renouvellement et survit à une panne passagère (#529)', async (t) => {
  let heure = 1_000_000, mode = 'ok';
  t.mock.method(Date, 'now', () => heure);
  const { medias, appels } = await monterService(t, 'plex', () => {
    if (mode === 'panne') return { ...json({ erreur: 'refus' }), statut: 500 };
    return affiches({ title: mode === 'ok' ? 'Visuel fictif' : 'Nouveau visuel fictif', thumb: CHEMIN_PLEX });
  });
  const premiere = await medias.lister('recents');
  assert.equal(premiere.elements[0].titre, 'Visuel fictif');

  // Expirée : réponse immédiate avec l'ancienne liste, renouvellement en fond.
  heure += 90_000; mode = 'panne';
  assert.deepEqual(await medias.lister('recents'), premiere);
  for (let i = 0; i < 100 && appels.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(appels.length, 2);
  // La panne n'efface pas la liste précédente tant qu'elle reste récente.
  assert.deepEqual(await medias.lister('recents'), premiere);

  // Au-delà de l'âge maximal sans succès, plus de liste périmée : 503.
  heure += 11 * 60_000;
  await assert.rejects(medias.lister('recents'), { statut: 503 });

  mode = 'nouveau';
  heure += 90_000;
  for (let i = 0; i < 100; i++) {
    const r = await medias.lister('recents').catch(() => null);
    if (r?.elements[0].titre === 'Nouveau visuel fictif') break;
    await new Promise((r2) => setTimeout(r2, 5));
  }
  assert.equal((await medias.lister('recents')).elements[0].titre, 'Nouveau visuel fictif');
});

test('les médias d’un coffre importé à chaud sont réservés à une vraie session, affiches comprises', async t => {
  const film = 'Film privé de la fixture Plex';
  const livre = 'Livre privé de la fixture Kavita';
  const plex = await monterService(t, 'plex', ({ url }) => {
    if (url.pathname === '/photo/:/transcode') return png();
    if (url.pathname === '/library/recentlyAdded') {
      return affiches({ title: film + ' ' + JETON_FICTIF, thumb: CHEMIN_PLEX, year: 2026 });
    }
    if (url.pathname === '/status/sessions') {
      return affiches({ title: film, thumb: CHEMIN_PLEX, User: { title: 'Profil fictif' }, Player: { state: 'playing' } });
    }
    return { statut: 404 };
  });
  const kavita = await monterService(t, 'kavita', ({ url }) => {
    if (url.pathname === '/api/Series/on-deck') return json([{ id: 19, name: livre }]);
    if (url.pathname === '/api/Series/metadata') return json({ writers: [{ name: 'Auteur fictif' }] });
    if (url.pathname === '/api/Image/series-cover') return png();
    return { statut: 404 };
  });
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-medias-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const coffre = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  coffre.ecrireLot([
    ['PLEX_URL', plex.base], ['PLEX_TOKEN', JETON_FICTIF],
    ['KAVITA_URL', kavita.base], ['KAVITA_KEY', JETON_FICTIF],
  ]);
  const phrase = 'Phrase fictive pour la recette média';
  const { archive } = await creerPortabiliteCoffre(coffre, {}).exporter(phrase);
  const journaux = [];
  const app = creerApplication({
    dossierDonnees: join(dossier, 'cible'), role: 'tout', env: { MODULES_DESACTIVES: 'atelier3d', IPORTAIL_LOG_DETAIL: '1', IPORTAIL_LOG_FORMAT: 'json' },
    journal: message => journaux.push(message),
  });
  t.after(() => app.fermer({ ecoutes: [app.publique, app.admin] }));
  async function ecouter(serveur) {
    serveur.listen(0, '127.0.0.1');
    await once(serveur, 'listening');
    return 'http://127.0.0.1:' + serveur.address().port;
  }
  const admin = await ecouter(app.admin);
  const publicSeulement = await ecouter(app.publique);
  const prive = '/admin/api/prive/medias/';
  const post = (chemin, corps, session) => fetch(admin + '/admin/api/' + chemin, {
    method: 'POST', headers: { origin: admin, 'content-type': 'application/json', ...session },
    body: JSON.stringify(corps),
  });

  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const utilisateur = 'recette-medias';
  const motDePasse = 'Mot de passe fictif administratif';
  const installation = await post('installer', { code, utilisateur, motDePasse, confirmationMotDePasse: motDePasse });
  assert.equal(installation.status, 200);
  const { totp } = await installation.json();
  const pas = Math.floor(Date.now() / 30_000);
  const confirmation = await post('installer/confirmer', { code, codeTotp: totpCode(totp.secret, pas) });
  assert.equal(confirmation.status, 200);
  const connexion = await post('connexion', { utilisateur, motDePasse, code2fa: (await confirmation.json()).secours[0] });
  assert.equal(connexion.status, 200);
  const session = { cookie: connexion.headers.get('set-cookie').split(';')[0], 'x-csrf': (await connexion.json()).csrf };

  assert.equal((await (await fetch(admin + '/api/medias/recents')).json()).demo, true);
  const avantImport = await fetch(admin + prive + 'recents', { headers: session });
  assert.equal(avantImport.status, 200);
  assert.equal((await avantImport.json()).demo, true);
  const requete = { archive, phrase, motDePasse };
  const apercu = await post('prive/coffre/apercu', requete, session);
  assert.equal(apercu.status, 200);
  const { empreinte, originesAApprouver } = await apercu.json();
  assert.deepEqual(originesAApprouver, [
    { variable: 'KAVITA_URL', origine: kavita.base }, { variable: 'PLEX_URL', origine: plex.base },
  ]);
  const importation = await post('prive/coffre/importer', { ...requete, empreinte, originesApprouvees: true }, session);
  assert.equal(importation.status, 200);
  assert.deepEqual(journaux.flatMap(message => message.match(/\bcoffre_(?:verification(?:_terminee)?|application|import_applique)\b/g) ?? []),
    ['coffre_verification', 'coffre_verification_terminee', 'coffre_application', 'coffre_import_applique']);
  assert.ok(journaux.every(message => ![phrase, motDePasse, plex.base, kavita.base].some(valeur => message.includes(valeur))));


  // Garde du coffre (#651, précisée par #802) : sans widget Plex ou Kavita posé sur une page publique,
  // aucune donnée ni affiche du coffre ne sort sans vraie session. Le cas « posé en public » est couvert
  // par test/visiteur-medias-coffre.test.js.
  const disposition = structuredClone(app.stockage.lire());
  const SOURCES_COFFRE = new Set(['lecture', 'sorties', 'media-recents', 'media-livres', 'media-classement', 'media-historique']);
  for (const page of disposition.pages) {
    if (!page.prive) page.elements = page.elements.filter(it => !(it.type === 'widget' && SOURCES_COFFRE.has(disposition.widgets[it.id]?.type)));
  }
  assert.ok(app.stockage.ecrire(disposition).ok);

  const lecturePrivee = '/admin/api/prive/lecture';
  assert.equal((await fetch(admin + lecturePrivee)).status, 401);
  assert.equal((await fetch(publicSeulement + lecturePrivee, { headers: session })).status, 404);
  const lecturePublique = await (await fetch(admin + '/api/widget/lecture', { headers: session })).json();
  assert.equal(lecturePublique.demo, true);
  assert.ok(lecturePublique.lectures.every(element => element.titre !== film));
  const lecture = await (await fetch(admin + lecturePrivee, { headers: session })).json();
  assert.equal(lecture.demo, false);
  assert.equal(lecture.lectures[0].titre, film);
  const miniatureLecture = lecture.lectures[0].imageId;
  assert.match(miniatureLecture, /^[a-f0-9]{24}$/);
  assert.equal((await fetch(admin + '/api/image/' + miniatureLecture)).status, 404);
  const imageLecture = '/admin/api/prive/widget-image/' + miniatureLecture;
  assert.equal((await fetch(admin + imageLecture)).status, 401);
  const image = await fetch(admin + imageLecture, { headers: session });
  assert.equal(image.status, 200);
  assert.match(image.headers.get('cache-control'), /no-store/);

  const references = [];
  for (const [sorte, titre] of [['recents', film], ['livres', livre]]) {
    for (const base of [admin, publicSeulement]) {
      const anonyme = await fetch(base + '/api/medias/' + sorte);
      assert.equal(anonyme.status, 200);
      const texte = await anonyme.text();
      assert.equal(JSON.parse(texte).demo, true);
      assert.ok([film, livre, JETON_FICTIF, plex.base, kavita.base].every(valeur => !texte.includes(valeur)));
    }
    assert.equal((await fetch(admin + prive + sorte)).status, 401);
    assert.equal((await fetch(publicSeulement + prive + sorte, { headers: session })).status, 404);
    const reponse = await fetch(admin + prive + sorte, { headers: session });
    assert.equal(reponse.status, 200);
    assert.match(reponse.headers.get('cache-control'), /no-store/);
    const texte = await reponse.text();
    assert.ok([JETON_FICTIF, plex.base, kavita.base, CHEMIN_PLEX].every(valeur => !texte.includes(valeur)));
    const liste = JSON.parse(texte);
    assert.equal(liste.demo, false);
    assert.equal(liste.elements[0].titre, titre);
    const { imageId } = liste.elements[0];
    assert.match(imageId, /^[a-f0-9]{24}$/);
    references.push(imageId);
    const image = await fetch(admin + prive + 'image/' + imageId, { headers: session });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.match(image.headers.get('cache-control'), /no-store/);
    assert.match(image.headers.get('content-security-policy'), /img-src 'self'/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  }
  assert.ok(plex.appels.every(({ headers }) => headers.get('x-plex-token') === JETON_FICTIF));
  assert.ok(kavita.appels.every(({ headers }) => headers.get('x-api-key') === JETON_FICTIF));
  const nombreAppels = plex.appels.length + kavita.appels.length;
  for (const id of references) {
    assert.equal((await fetch(admin + '/api/image/' + id)).status, 404);
    assert.equal((await fetch(admin + prive + 'image/' + id)).status, 401);
    assert.equal((await fetch(publicSeulement + prive + 'image/' + id, { headers: session })).status, 404);
  }
  assert.equal(plex.appels.length + kavita.appels.length, nombreAppels);

  assert.equal((await post('prive/securite/verrouiller', {}, session)).status, 200);
  assert.equal((await fetch(admin + prive + 'recents', { headers: session })).status, 423);
  assert.equal((await fetch(admin + prive + 'image/' + references[0], { headers: session })).status, 423);
});
