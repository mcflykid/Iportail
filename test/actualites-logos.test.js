// Logos des chaînes d'Actualités : lecture dans le flux, reconnaissance du format par le contenu, refus du reste.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lireDocumentFlux } from '../modules/actualites/serveur/formats.js';
import { logoValide, typeLogo, telechargerLogo } from '../modules/actualites/serveur/reseau.js';

const rss = (image) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Chaîne</title>${image}
  <item><title>Article</title><link>https://exemple.org/a</link><guid>1</guid></item></channel></rss>`;

test('le logo d’un flux RSS est lu dans <image><url>', () => {
  const d = lireDocumentFlux(rss('<image><url>https://exemple.org/logo.png</url></image>'), 'https://exemple.org/flux');
  assert.equal(d.logo, 'https://exemple.org/logo.png');
});

test('un flux sans logo n’en invente pas ; une adresse non publique est ignorée', () => {
  assert.equal(lireDocumentFlux(rss(''), 'https://exemple.org/flux').logo, undefined);
  assert.equal(lireDocumentFlux(rss('<image><url>http://127.0.0.1/logo.png</url></image>'), 'https://exemple.org/flux').logo, undefined);
});

test('le logo d’un flux Atom est lu dans <logo> ou <icon>', () => {
  const atom = (balise) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>C</title>${balise}
    <entry><title>A</title><id>1</id><link href="https://exemple.org/a"/></entry></feed>`;
  assert.equal(lireDocumentFlux(atom('<logo>https://exemple.org/l.png</logo>'), 'https://exemple.org/f').logo, 'https://exemple.org/l.png');
  assert.equal(lireDocumentFlux(atom('<icon>https://exemple.org/i.png</icon>'), 'https://exemple.org/f').logo, 'https://exemple.org/i.png');
});

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
const ICO = Buffer.concat([Buffer.from('00000100', 'hex'), Buffer.alloc(40)]);

test('le format d’un logo est reconnu par son contenu', () => {
  assert.equal(typeLogo(PNG), 'image/png');
  assert.equal(typeLogo(ICO), 'image/x-icon');
  assert.equal(typeLogo(Buffer.from('<html>pas une image</html>')), null);
  assert.equal(typeLogo(Buffer.alloc(600 * 1024, 1)), null, 'trop volumineux');
});

test('un PNG déclaré « icône » est refusé tant que le type ne correspond pas, et accepté sous son vrai type', () => {
  assert.equal(logoValide({ type: 'image/x-icon', octets: PNG }), false);
  assert.equal(logoValide({ type: 'image/png', octets: PNG }), true);
  assert.equal(logoValide({ type: 'image/svg+xml', octets: PNG }), false);
});

test('telechargerLogo renvoie le vrai type, et refuse HTTP et les contenus invalides', async () => {
  const publique = async () => [{ address: '93.184.216.34', family: 4 }];
  const requete = (octets, statut = 200) => async () => ({ statut, type: 'image/x-icon', octets });
  const ok = await telechargerLogo('https://exemple.org/favicon.ico', { resoudre: publique, requete: requete(PNG) });
  assert.equal(ok.type, 'image/png');
  assert.equal(await telechargerLogo('http://exemple.org/favicon.ico', { resoudre: publique, requete: requete(PNG) }), null);
  assert.equal(await telechargerLogo('https://exemple.org/x.ico', { resoudre: publique, requete: requete(Buffer.from('<html>')) }), null);
  assert.equal(await telechargerLogo('https://exemple.org/x.ico', { resoudre: publique, requete: requete(PNG, 404) }), null);
});
