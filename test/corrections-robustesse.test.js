// Corrections de robustesse de la revue du 26/11/2026 : pont Hue hostile (plantage du processus),
// filtres de texte au coût quadratique (gel du portail) et filtre anti-fuite des Actualités trop agressif.
import assert from 'node:assert/strict';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { creerPublication, nomSecret } from '../modules/actualites/serveur/publication.js';
import { lireDocumentFlux } from '../modules/actualites/serveur/formats.js';
import { texteBrut } from '../modules/actualites/serveur/xml.js';
import { appelerReseauLocal } from '../server/prive/sources/infrastructure.js';
import { textePublic } from '../server/sources/commun.js';

// Durée d'un calcul synchrone, en millisecondes.
function duree(fn) {
  const debut = performance.now();
  fn();
  return performance.now() - debut;
}

// Remplace https.request (sans aucun réseau) par un faux pont qui répond le statut demandé.
function fauxPont(t, statut, corps = '') {
  const original = https.request;
  https.request = (url, options, rappel) => {
    const requete = new PassThrough();
    requete.end = () => {
      const reponse = new PassThrough();
      reponse.statusCode = statut;
      reponse.headers = { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(corps)) };
      setImmediate(() => { rappel(reponse); reponse.end(corps); });
    };
    return requete;
  };
  syncBuiltinESMExports();
  t.after(() => { https.request = original; syncBuiltinESMExports(); });
}

test('un pont Hue qui répond 205 ou 600 ne fait plus planter le processus', async (t) => {
  const exceptions = [];
  const capter = (e) => exceptions.push(e);
  process.on('uncaughtException', capter);
  t.after(() => process.off('uncaughtException', capter));

  fauxPont(t, 205);
  const r205 = await appelerReseauLocal('https://192.168.1.2/clip/v2/resource/light');
  assert.equal(r205.status, 205);
  assert.equal(r205.body, null);

  for (const statut of [600, 199, 101]) {
    fauxPont(t, statut);
    await assert.rejects(appelerReseauLocal('https://192.168.1.2/clip/v2/resource/light'), /Réponse invalide/);
  }

  fauxPont(t, 200, '{"data":[]}');
  const r200 = await appelerReseauLocal('https://192.168.1.2/clip/v2/resource/light');
  assert.deepEqual(await r200.json(), { data: [] });

  await new Promise((fin) => setTimeout(fin, 20));
  assert.deepEqual(exceptions, []);
});

test('textePublic garde le même filtrage pour les entrées normales', () => {
  const ecartes = ['http://192.168.1.2:32400/x', 'voir https://exemple.org', 'nas.local', 'x.y.lan', 'serveur.INTERNAL',
    'a.localhost', '/data/films', 'C:\\films', 'localhost:8080', 'plex:32400', '10.0.0.4', 'fe80::1%eth0', 'éa://x', 'f-.local'];
  for (const texte of ecartes) assert.equal(textePublic(texte), '', texte);
  const gardes = ['Le Seigneur des anneaux', 'Épisode 3 : retour', 'Top 20 des films de 2026', 'a_b://c', '-.local',
    '..lan', 'film.locale', 'x.lan_y', 'Saison 2'];
  for (const texte of gardes) assert.equal(textePublic(texte), texte, texte);
  assert.equal(textePublic('  Titre\u0007bis  '), 'Titre bis');
  assert.equal(textePublic('Titre avec jeton-xyz', 'jeton-xyz'), '');
});

test('textePublic reste rapide sur un titre hostile de 1 Mo', () => {
  // Avant la correction : 11 s pour 128 000 caractères « a.a.a… » ; plus de 10 minutes à 1 Mo.
  for (const motif of ['a.', 'a-', '(a', 'a:', ' .', 'a.lan_']) {
    const hostile = motif.repeat(Math.ceil(1_000_000 / motif.length));
    assert.ok(duree(() => textePublic(hostile)) < 1500, motif);
  }
});

test('texteBrut nettoie le HTML comme avant', () => {
  assert.equal(texteBrut('<p>Un</p><p>Deux &amp; <b>trois</b></p>', 8000), 'Un\n\nDeux & trois');
  assert.equal(texteBrut('a<script type="x">alert(1)</SCRIPT >b<style>x{}', 8000), 'ab');
  assert.equal(texteBrut('a<!-- commentaire -->b<br/>c', 8000), 'ab\n\nc');
  assert.equal(texteBrut('a &lt; b <i>c</i>', 8000), 'a c');
  assert.equal(texteBrut('fin < sans chevron', 8000), 'fin < sans chevron');
  assert.equal(texteBrut('<scripts>x</scripts>y', 8000), 'xy');
});

test('texteBrut et un flux piégé de 200 000 « < » restent rapides', () => {
  // Avant la correction : 0,9 s pour 50 000 « < », 16 s pour 200 000 ; environ 20 minutes à 2 Mio.
  for (const motif of ['<', '<p', '<script', '</script ', '&lt;']) {
    const hostile = motif.repeat(Math.ceil(2_000_000 / motif.length));
    assert.ok(duree(() => texteBrut(hostile, 8000)) < 1500, motif);
  }
  const flux = '<rss version="2.0"><channel><title>x</title><item><title>t</title><description><![CDATA['
    + '<'.repeat(200_000) + ']]></description></item></channel></rss>';
  let lu;
  assert.ok(duree(() => { lu = lireDocumentFlux(flux, 'https://exemple.org/rss'); }) < 1000);
  assert.equal(lu.articles.length, 1);
});

test('les noms de paramètres secrets sont reconnus par mots entiers', () => {
  for (const nom of ['token', 'access_token', 'apiKey', 'X-Api-Key', 'api_key', 'key', 'passwd', 'password', 'Signature',
    'sig', 'auth', 'oauth_token', 'clientSecret', 'mot_de_passe', 'cle', 'Authorization', 'key2', 'credential']) {
    assert.equal(nomSecret(nom), true, nom);
  }
  for (const nom of ['author', 'id_article', 'keyword', 'design', 'assignee', 'feed', 'page']) assert.equal(nomSecret(nom), false, nom);
});

function publication(abonnements, articles, texte = '') {
  const base = {
    candidatsPublics: () => ({ abonnements, sources: [{ id: 1, titre: 'Blog 2026', categorie: '' }],
      articles: articles.map((a, i) => ({ id: i + 1, sourceId: 1, date: Date.UTC(2026, 10, 24), ...a })) }),
    lire: () => ({ texte, archive: false }),
  };
  return creerPublication({ base, horloge: Date.now, resoudre: async () => [{ address: '8.8.8.8', family: 4 }] });
}

test('un flux ?author=2 n’abîme plus les titres ni les liens publics', async () => {
  const p = publication([{ url: 'https://blog.exemple.org/?feed=rss2&author=2' }, { url: 'https://spip.exemple.org/?page=backend&id_article=1' }], [
    { titre: 'Top 20 des films de 2026', lien: 'https://journal.exemple.net/2026/11/top-20' },
    { titre: 'Les 12 coups de minuit', lien: 'https://journal.exemple.net/minuit' },
  ]);
  const app = await p.lister(true);
  assert.deepEqual(app.articles.map((a) => [a.titre, a.lien]), [
    ['Top 20 des films de 2026', 'https://journal.exemple.net/2026/11/top-20'],
    ['Les 12 coups de minuit', 'https://journal.exemple.net/minuit'],
  ]);
  assert.equal(app.sources[0].titre, 'Blog 2026');
});

test('les vrais secrets restent retirés des titres et des liens publics', async () => {
  const p = publication([{ url: 'https://journal.exemple.org/rss?token=cle-simulee-longue&key=ab12' }], [
    { titre: 'Fuite cle-simulee-longue ici', lien: 'https://autre.exemple.net/cle-simulee-longue' },
    { titre: 'Code ab12 seul', lien: 'https://autre.exemple.net/x/ab12/y' },
    { titre: 'Mot xab12y intact', lien: 'https://autre.exemple.net/xab12y' },
  ]);
  const app = await p.lister(true);
  assert.deepEqual(app.articles.map((a) => [a.titre, a.lien]), [
    ['Fuite ici', null],
    ['Code seul', null],
    ['Mot xab12y intact', 'https://autre.exemple.net/xab12y'],
  ]);
});

test('la lecture publique d’un article retire les adresses, vite', async () => {
  const p = publication([{ url: 'https://journal.exemple.org/rss' }], [{ titre: 'Titre', lien: null }],
    'Voir https://x.exemple/a?b=c et //cdn.exemple/x, 1abc://y, mais pas // seul. ' + 'a'.repeat(8000));
  const [article] = (await p.lister(true)).articles;
  const lu = await p.lire(article.id);
  assert.ok(lu.texte.startsWith('Voir  et  1 mais pas // seul. aaa'));
  // Avant la correction : environ 30 ms par lecture d'un texte de 8 000 lettres (coût quadratique).
  const long = publication([{ url: 'https://journal.exemple.org/rss' }], [{ titre: 'Titre', lien: null }], 'a'.repeat(200_000));
  const [autre] = (await long.lister(true)).articles;
  const debut = performance.now();
  await long.lire(autre.id);
  assert.ok(performance.now() - debut < 500);
});
