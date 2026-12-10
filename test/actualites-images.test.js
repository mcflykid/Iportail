import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { creerMoteur } from '../modules/actualites/serveur/index.js';
import { lireDocumentFlux } from '../modules/actualites/serveur/formats.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a37cAAAAASUVORK5CYII=', 'base64');

test('RSS récupère la première image de description HTML, décodée et relative au xml:base de l’article', () => {
  const rss = `<rss version="2.0" xml:base="https://cdn.example/root/"><channel xml:base="feed/"><title>Journal</title>
    <item xml:base="../articles/">
      <title>Article avec image</title><guid>article-image</guid>
      <description xml:base="media/"><![CDATA[<p>Texte avant</p><img alt="illustration" src="images/couverture%20du%20jour.jpg?large=1&amp;format=webp" />]]></description>
    </item>
  </channel></rss>`;
  const article = lireDocumentFlux(rss, 'https://journal.example/rss').articles[0];
  assert.equal(article.image, 'https://cdn.example/root/articles/media/images/couverture%20du%20jour.jpg?large=1&format=webp');
  assert.match(article.texte, /Texte avant/);
  assert.doesNotMatch(article.texte, /<img|couverture/);
});

test('Atom récupère une image du contenu XHTML et applique le xml:base depuis la racine', () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://journal.example/atom/"><title>Journal</title>
    <entry xml:base="../entrees/">
      <title>Article Atom</title><id>atom-image</id>
      <content type="xhtml" xml:base="medias/"><div xmlns="http://www.w3.org/1999/xhtml">
        <p>Résumé</p><img src="couverture.jpg" alt="Couverture" />
      </div></content>
    </entry>
  </feed>`;
  const article = lireDocumentFlux(atom, 'https://journal.example/atom.xml').articles[0];
  assert.equal(article.image, 'https://journal.example/entrees/medias/couverture.jpg');
  assert.match(article.texte, /Résumé/);
});

test('Media RSS retrouve une miniature imbriquée et un media:content image sans type', () => {
  const rss = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
    <item xml:base="https://cdn.example/articles/"><title>Groupe complet</title><guid>group</guid>
      <media:group xml:base="../media/"><media:content url="video.mp4" type="video/mp4" />
        <media:thumbnail url="thumbnail.jpg" /></media:group>
    </item>
    <item xml:base="https://cdn.example/articles/"><title>Contenu image</title><guid>content</guid>
      <media:group xml:base="../media/"><media:content url="image-sans-type.webp" /></media:group>
    </item>
  </channel></rss>`;
  const articles = lireDocumentFlux(rss, 'https://journal.example/rss').articles;
  assert.equal(articles[0].image, 'https://cdn.example/media/thumbnail.jpg', 'la miniature est prioritaire sur les contenus du groupe');
  assert.equal(articles[1].image, 'https://cdn.example/media/image-sans-type.webp');
});

test('la miniature standard garde la priorité sur les images du texte et les adresses privées restent exclues', () => {
  const rss = `<rss version="2.0"><channel><item>
    <title>Deux images</title><guid>deux-images</guid>
    <media:thumbnail xmlns:media="http://search.yahoo.com/mrss/" url="https://cdn.example/prioritaire.png" />
    <description><![CDATA[<img src="https://cdn.example/dans-texte.jpg">]]></description>
  </item><item><title>Image locale interdite</title><guid>prive</guid>
    <description><![CDATA[<img src="http://127.0.0.1/secret.jpg">]]></description>
  </item></channel></rss>`;
  const articles = lireDocumentFlux(rss, 'https://journal.example/rss').articles;
  assert.equal(articles[0].image, 'https://cdn.example/prioritaire.png');
  assert.equal(articles[1].image, undefined);
});

test('les sources non HTTP et les hôtes locaux trouvés dans le HTML sont rejetés', () => {
  const rss = `<rss version="2.0"><channel>${['file:///etc/passwd', 'data:image/png;base64,AA==', 'javascript:alert(1)', 'http://localhost/image.jpg']
    .map((url, i) => `<item><title>Image ${i}</title><guid>${i}</guid><description><![CDATA[<img src="${url}">]]></description></item>`).join('')}
  </channel></rss>`;
  const images = lireDocumentFlux(rss, 'https://journal.example/rss').articles;
  assert.ok(images.every((article) => article.image === undefined));
});

test('un bloc HTML mal formé reste borné et ne produit pas de miniature', () => {
  const html = '<img '.repeat(40_000);
  const rss = `<rss version="2.0"><channel><item><title>HTML incomplet</title><guid>malforme</guid>
    <description><![CDATA[${html}]]></description></item></channel></rss>`;
  const article = lireDocumentFlux(rss, 'https://journal.example/rss').articles[0];
  assert.equal(article.image, undefined);
});

test('l’image extraite traverse la collecte, sa miniature locale et la publication', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-images-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const feed = `<rss version="2.0"><channel><title>Flux test</title><item><title>Article image</title>
    <guid>article-image</guid><link>https://journal.example/article/1</link>
    <description><![CDATA[<p>Texte</p><img src="https://cdn.example/photo.jpg">]]></description>
  </item></channel></rss>`;
  const demandes = [];
  const moteur = creerMoteur({ dossier, horloge: () => Date.UTC(2026, 10, 27),
    telecharger: async (url) => ({ url, texte: feed }),
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telechargerImage: async (url) => { demandes.push(url); return { type: 'image/png', octets: png }; },
    telechargerLogo: async () => null,
  });
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Flux test', categorie: '' }]);
  await moteur.collecter();
  const liste = await moteur.publication.lister(true);
  assert.deepEqual(demandes, ['https://cdn.example/photo.jpg']);
  assert.equal(liste.articles[0].imageId.length, 24);
  assert.deepEqual(moteur.publication.image(liste.articles[0].imageId), { type: 'image/png', octets: png });
  moteur.arreter();
});

test('un échec de téléchargement d’image garde l’article lisible sans miniature', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-image-echec-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const feed = `<rss version="2.0"><channel><item><title>Article conservé</title><guid>article</guid>
    <link>https://journal.example/article</link><description><![CDATA[<img src="https://cdn.example/introuvable.jpg">]]></description>
  </item></channel></rss>`;
  const moteur = creerMoteur({ dossier, horloge: () => Date.UTC(2026, 10, 27),
    telecharger: async (url) => ({ url, texte: feed }),
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telechargerImage: async () => { throw new Error('image hors ligne'); },
    telechargerLogo: async () => null,
  });
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Flux test', categorie: '' }]);
  await moteur.collecter();
  const liste = await moteur.publication.lister(true);
  assert.equal(liste.articles[0].titre, 'Article conservé');
  assert.equal(liste.articles[0].imageId, null);
  moteur.arreter();
});

test('la mise à niveau invalide les ETag existants pour reparcourir les articles stockés', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-images-migration-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const url = 'https://journal.example/rss';
  const fluxSansImage = `<rss version="2.0"><channel><item><title>Ancien article</title><guid>stable</guid>
    <link>https://journal.example/article</link><description><![CDATA[Texte simple]]></description></item></channel></rss>`;
  const fluxAvecImage = `<rss version="2.0"><channel><item><title>Ancien article enrichi</title><guid>stable</guid>
    <link>https://journal.example/article</link><description><![CDATA[<p>Texte simple</p><img src="https://cdn.example/photo.jpg">]]></description></item></channel></rss>`;
  const options = { dossier, horloge: () => Date.UTC(2026, 10, 27),
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telechargerImage: async () => ({ type: 'image/png', octets: png }), telechargerLogo: async () => null,
  };
  const ancien = creerMoteur({ ...options, telecharger: async (destination) => ({ url: destination, etag: '"vieux"', texte: fluxSansImage }) });
  ancien.abonner([{ url, titre: 'Flux test', categorie: '' }]);
  await ancien.collecter();
  ancien.arreter();

  const fichier = join(dossier, 'actualites', 'actualites.sqlite');
  const db = new DatabaseSync(fichier);
  db.exec('PRAGMA user_version = 0'); // Reproduit une base issue de la version antérieure au parse des images du contenu.
  db.close();
  let cacheRecu;
  const nouveau = creerMoteur({ ...options, telecharger: async (destination, cache) => {
    cacheRecu = cache;
    return { url: destination, etag: '"nouveau"', texte: fluxAvecImage };
  } });
  await nouveau.collecter();
  assert.equal(cacheRecu.etag, null, 'les validateurs du flux sont purgés une fois pour éviter le 304 non parsé');
  const liste = await nouveau.publication.lister(true);
  assert.equal(liste.articles.length, 1);
  assert.equal(liste.articles[0].titre, 'Ancien article enrichi');
  assert.match(liste.articles[0].imageId, /^[a-f0-9]{24}$/);
  assert.deepEqual(nouveau.publication.image(liste.articles[0].imageId), { type: 'image/png', octets: png });
  nouveau.arreter();
});

test('les cartes sans miniature RSS récupèrent une image éditoriale et les pages privées partagent leur lecture', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-cartes-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const date = Date.UTC(2026, 10, 27);
  const articles = Array.from({ length: 70 }, (_, index) =>
    `<item><title>Article ${index}</title><link>https://journal.example/a${index}</link><pubDate>${new Date(date - index * 1000).toUTCString()}</pubDate></item>`);
  let pages = 0;
  const moteur = creerMoteur({ dossier, horloge: () => date,
    telecharger: async url => ({ url, texte: '<rss version="2.0"><channel>' + articles.join('') + '</channel></rss>' }),
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telechargerPage: async lien => {
      pages++;
      return `<html><head><!--<meta property="og:image" content="/logo">--><script>'<meta property="og:image" content="/pub">'</script><meta content="${lien}/photo.png" property="og:image"></head></html>`;
    },
    telechargerImage: async url => url.endsWith('/photo.png') ? { type: 'image/png', octets: png } : null,
    telechargerLogo: async () => null });
  t.after(() => moteur.arreter());
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  const publice = await moteur.publication.lister(true);
  assert.equal(publice.articles.slice(0, 30).filter(a => a.imageId).length, 30);
  const dernier = moteur.lister({ page: 2 }).articles[0];
  assert.match(dernier.imageId, /^[a-f0-9]{24}$/);
  assert.equal(moteur.publication.image(dernier.imageId), null);
  const avant = pages;
  const [image, autre] = await Promise.all([moteur.publication.imagePrivee(dernier.imageId), moteur.publication.imagePrivee(dernier.imageId)]);
  assert.equal(image?.type, 'image/png');
  assert.deepEqual(image, autre);
  assert.equal(pages, avant + 1);
  assert.equal(moteur.publication.image(publice.articles[0].imageId)?.type, 'image/png', 'la lecture privée préserve la première carte publique');
});

test('les métadonnées éditoriales refusent les destinations privées et les redirections', async () => {
  const { telechargerPageArticle } = await import('../modules/actualites/serveur/reseau.js');
  let demandes = 0;
  const options = { resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    requete: async () => { demandes++; return { statut: 302, entetes: { location: 'https://ailleurs.example/' } }; } };
  assert.equal(await telechargerPageArticle('https://127.0.0.1/', options), null);
  assert.equal(await telechargerPageArticle('https://journal.example/article', options), null);
  assert.equal(demandes, 1);
});

test('la miniature mobile garde la photo éditoriale et ignore les autres images', async () => {
  const { illustrationsAnnoncees } = await import('../modules/actualites/serveur/entete-html.js');
  const page = '<head><meta property="og:image" content="https://cdn.example/images/543210/raw"></head><body>'
    + '<picture><source srcset="//cdn.example/111111/pub.webp 1x"></picture>'
    + '<picture><source srcset="//cdn.example/abc543210/640/photo.webp 1x, //cdn.example/abc543210/1280/photo.webp 2x"></picture>';
  assert.deepEqual(illustrationsAnnoncees(page, 'https://journal.example/article'),
    ['https://cdn.example/abc543210/640/photo.webp', 'https://cdn.example/images/543210/raw']);
});

test('les pages des illustrations utilisent le lien public nettoyé, même en lecture privée', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-adresse-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const pages = [];
  const moteur = creerMoteur({ dossier,
    telecharger: async url => ({ url, texte: '<rss version="2.0"><channel>'
      + '<item><title>Premier</title><link>https://journal.example/test?suivi=1</link></item>'
      + '<item><title>Second</title><link>https://journal.example/session-fictive/article</link></item></channel></rss>' }),
    telechargerPage: async url => { pages.push(url); return ''; }, telechargerLogo: async () => null });
  t.after(() => moteur.arreter());
  moteur.abonner([{ url: 'https://journal.example/flux?token=session-fictive', titre: 'Exemple', categorie: '' }]);
  await moteur.collecter();
  const fiche = moteur.lister().articles.find(a => a.titre === 'Second');
  if (fiche.imageId) await moteur.publication.imagePrivee(fiche.imageId);
  assert.deepEqual(pages, ['https://journal.example/test']);
});

// #744 : cas d’images que l’extraction manquait. Flux fictifs, une assertion par cas.
test('l’extraction couvre les formats d’image courants des flux', () => {
  const item = (corps, lien = 'https://journal.example/articles/une') =>
    `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Journal</title>
      <item><title>Article</title><guid>g</guid><link>${lien}</link>${corps}</item></channel></rss>`;
  const image = (corps, lien) => lireDocumentFlux(item(corps, lien), 'https://flux.example/rss').articles[0].image;
  const html = (balises) => `<description><![CDATA[<p>Texte</p>${balises}]]></description>`;
  const cas = [
    ['enclosure de type image/jpg', '<enclosure url="https://cdn.example/a?id=1" type="image/jpg" length="1"/>', 'https://cdn.example/a?id=1'],
    ['enclosure de type image/pjpeg', '<enclosure url="https://cdn.example/b" type="image/pjpeg" length="1"/>', 'https://cdn.example/b'],
    ['media:content sans type ni extension', '<media:content url="https://cdn.example/photo?id=3"/>', 'https://cdn.example/photo?id=3'],
    ['itunes:image', '<itunes:image href="https://cdn.example/episode.jpg"/>', 'https://cdn.example/episode.jpg'],
    // srcset : la plus grande variante jusqu’à 1 600 px (ou 2x), pas la plus petite.
    ['srcset seul après un espace réservé', html('<img src="data:image/gif;base64,R0lGOD" srcset="https://cdn.example/s-320.jpg 320w, https://cdn.example/s-960.jpg 960w, https://cdn.example/s-3000.jpg 3000w">'), 'https://cdn.example/s-960.jpg'],
    ['srcset à densités', html('<img srcset="https://cdn.example/d.jpg 1x, https://cdn.example/d-2x.jpg 2x, https://cdn.example/d-4x.jpg 4x">'), 'https://cdn.example/d-2x.jpg'],
    ['srcset sans descripteur', html('<img srcset="https://cdn.example/unique.jpg">'), 'https://cdn.example/unique.jpg'],
    ['data-lazy-src', html('<img data-lazy-src="https://cdn.example/paresseuse.jpg">'), 'https://cdn.example/paresseuse.jpg'],
    ['pixel de suivi ignoré', html('<img src="https://stats.example/p.gif" width="1" height="1"><img src="https://cdn.example/vraie.jpg">'), 'https://cdn.example/vraie.jpg'],
    ['adresse relative résolue contre le lien de l’article', html('<img src="/medias/une.jpg">'), 'https://journal.example/medias/une.jpg'],
  ];
  for (const [nom, corps, attendu] of cas) assert.equal(image(corps), attendu, nom);
  // Une vidéo n’est jamais prise pour une image, et un flux sans image n’en invente pas.
  assert.equal(image('<media:content url="https://cdn.example/clip" medium="video"/>'), undefined);
  assert.equal(image('<enclosure url="https://cdn.example/son.mp3" type="audio/mpeg" length="1"/>'), undefined);
  assert.equal(image(html('<p>Sans illustration</p>')), undefined);
});

test('#744 : les miniatures en mémoire restent sous 32 Mio, même avec des photos de 3 Mio', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'actualites-budget-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const maintenant = Date.UTC(2026, 10, 27);
  const items = Array.from({ length: 14 }, (_, i) => `<item><title>Photo ${i}</title><guid>p${i}</guid>
    <link>https://journal.example/article/${i}</link><pubDate>${new Date(maintenant - i * 60_000).toUTCString()}</pubDate>
    <enclosure url="https://cdn.example/photo-${i}.jpg" type="image/jpeg" length="1"/></item>`).join('');
  const lourde = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(3 * 1024 * 1024 - 8)]);
  const moteur = creerMoteur({ dossier, horloge: () => maintenant,
    telecharger: async (url) => ({ url, texte: `<rss version="2.0"><channel><title>Flux test</title>${items}</channel></rss>` }),
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telechargerImage: async () => ({ type: 'image/jpeg', octets: lourde }),
    telechargerLogo: async () => null,
  });
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Flux test', categorie: '' }]);
  await moteur.collecter();
  const { articles } = await moteur.publication.lister(true);
  const gardees = articles.filter((a) => a.imageId && moteur.publication.image(a.imageId));
  assert.ok(gardees.length >= 8 && gardees.length * lourde.length <= 32 * 1024 * 1024, `${gardees.length} miniatures gardées`);
  // Les plus récentes restent disponibles : la plus ancienne image chargée est retirée la première.
  assert.ok(moteur.publication.image(articles[0].imageId));
  moteur.arreter();
});
