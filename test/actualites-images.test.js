import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { creerMoteur } from '../server/actualites/index.js';
import { lireDocumentFlux } from '../server/actualites/formats.js';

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
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a37cAAAAASUVORK5CYII=', 'base64');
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
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a37cAAAAASUVORK5CYII=', 'base64');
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
