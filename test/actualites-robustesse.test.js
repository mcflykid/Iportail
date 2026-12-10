// Robustesse des flux (#754), sur des flux fictifs : Retry-After, 410, 301, encodages et formats RSS anciens.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerMoteur, telechargerFlux } from '../modules/actualites/serveur/index.js';
import { lireDocumentFlux } from '../modules/actualites/serveur/formats.js';
import { decoderTexte, delaiRetryAfter } from '../modules/actualites/serveur/reseau.js';

const maintenant = Date.parse('2026-12-08T12:00:00Z');
const resoudre = async () => [{ address: '93.184.216.34', family: 4 }];
const journal = 'https://journal.example';
const ok = (texte = '<rss version="2.0"><channel><title>T</title></channel></rss>') =>
  ({ statut: 200, type: 'application/rss+xml', texte, entetes: {} });

test('Retry-After : secondes, date HTTP, valeur absente ou absurde', () => {
  assert.equal(delaiRetryAfter('120', maintenant), 120_000);
  assert.equal(delaiRetryAfter('Tue, 08 Dec 2026 12:10:00 GMT', maintenant), 600_000);
  assert.equal(delaiRetryAfter('Mon, 01 Jan 2024 00:00:00 GMT', maintenant), 0);
  assert.equal(delaiRetryAfter('999999999', maintenant), 24 * 3600_000);
  assert.equal(delaiRetryAfter(undefined, maintenant), 15 * 60_000);
  assert.equal(delaiRetryAfter('bientôt', maintenant), 15 * 60_000);
});

test('429 et 503 lèvent une attente ; 410 lève une erreur dédiée', async () => {
  for (const statut of [429, 503]) {
    await assert.rejects(telechargerFlux(journal + '/rss', {}, { resoudre, maintenant: () => maintenant,
      requete: async () => ({ statut, entetes: { 'retry-after': '90' } }) }),
    (e) => e.statut === statut && e.reessayerApres === 90_000);
  }
  await assert.rejects(telechargerFlux(journal + '/rss', {}, { resoudre,
    requete: async () => ({ statut: 410, entetes: {} }) }), (e) => e.statut === 410);
});

test('la collecte suspend un flux 429 jusqu’à Retry-After, puis le relit', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-429-'));
  let instant = maintenant, appels = 0, limite = true;
  const moteur = creerMoteur({ dossier, horloge: () => instant, resoudre,
    telecharger: async (url) => {
      appels++;
      if (limite) throw Object.assign(new Error('limité'), { statut: 429, reessayerApres: 600_000 });
      return { url, texte: '<rss version="2.0"><channel><item><guid>a</guid><title>Un</title></item></channel></rss>' };
    },
    telechargerLogo: async () => null, telechargerPage: async () => null, telechargerImage: async () => null });
  t.after(() => { moteur.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  moteur.abonner([{ url: journal + '/rss', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  instant += 300_000;
  await moteur.collecter();
  assert.equal(appels, 1, 'aucune requête pendant l’attente demandée');
  instant += 400_000;
  limite = false;
  await moteur.collecter();
  assert.equal(appels, 2);
  assert.equal(moteur.lister({}).articles.length, 1);
});

test('un flux 410 est signalé disparu, relu une fois par semaine, et retrouvé s’il revient', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-410-'));
  let instant = maintenant, appels = 0, revenu = false;
  const moteur = creerMoteur({ dossier, horloge: () => instant, resoudre,
    telecharger: async (url) => {
      appels++;
      if (!revenu) throw Object.assign(new Error('disparu'), { statut: 410 });
      return { url, texte: '<rss version="2.0"><channel><item><guid>a</guid><title>Un</title></item></channel></rss>' };
    },
    telechargerLogo: async () => null, telechargerPage: async () => null, telechargerImage: async () => null });
  t.after(() => { moteur.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  moteur.abonner([{ url: journal + '/rss', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  assert.equal(moteur.reglages().sources[0].disparu, true);
  instant += 86400_000;
  await moteur.collecter();
  assert.equal(appels, 1);
  instant += 7 * 86400_000;
  revenu = true;
  await moteur.collecter();
  assert.equal(appels, 2);
  assert.equal(moteur.reglages().sources[0].disparu, false);
});

test('301 permanent : l’adresse est mise à jour, 302 temporaire : elle reste', async (t) => {
  const flux = '<rss version="2.0"><channel><item><guid>a</guid><title>Un</title></item></channel></rss>';
  for (const [statut, attendue] of [[301, 'https://nouveau.example/rss'], [308, 'https://nouveau.example/rss'], [302, journal + '/rss']]) {
    const dossier = mkdtempSync(join(tmpdir(), 'actualites-301-'));
    const moteur = creerMoteur({ dossier, horloge: () => maintenant, resoudre,
      telecharger: (url, cache, options) => telechargerFlux(url, cache, { ...options, resoudre,
        requete: async (u) => u.hostname === 'journal.example' ? { statut, entetes: { location: 'https://nouveau.example/rss' } } : ok(flux) }),
      telechargerLogo: async () => null, telechargerPage: async () => null, telechargerImage: async () => null });
    t.after(() => { moteur.arreter(); rmSync(dossier, { recursive: true, force: true }); });
    moteur.abonner([{ url: journal + '/rss', titre: 'Journal', categorie: '' }]);
    await moteur.collecter();
    assert.equal(moteur.reglages().sources[0].url, attendue, 'statut ' + statut);
    assert.equal(moteur.lister({}).articles.length, 1);
  }
});

test('301 : la nouvelle destination reste soumise au contrôle des adresses sortantes', async () => {
  let connexions = 0;
  const interne = async (hote) => [{ address: hote === 'journal.example' ? '93.184.216.34' : '192.168.1.5', family: 4 }];
  await assert.rejects(telechargerFlux(journal + '/rss', {}, { resoudre: interne,
    requete: async () => { connexions++; return { statut: 301, entetes: { location: 'https://interne.example/rss' } }; } }));
  assert.equal(connexions, 1);
  await assert.rejects(telechargerFlux(journal + '/rss', {}, { resoudre,
    requete: async () => ({ statut: 301, entetes: { location: 'http://127.0.0.1/rss' } }) }));
  // Un 301 suivi d’un 302 n’est pas un déplacement durable.
  let saut = 0;
  const r = await telechargerFlux(journal + '/rss', {}, { resoudre, requete: async () =>
    saut++ === 0 ? { statut: 301, entetes: { location: '/b' } } : saut === 2 ? { statut: 302, entetes: { location: '/c' } } : ok() });
  assert.equal(r.deplace, undefined);
  const direct = await telechargerFlux(journal + '/rss', {}, { resoudre, requete: async () => ok() });
  assert.equal(direct.deplace, undefined);
});

test('301 : pas de mise à jour vers http, vers une adresse déjà abonnée, ni sans lecture réussie', async (t) => {
  const flux = '<rss version="2.0"><channel><item><guid>a</guid><title>Un</title></item></channel></rss>';
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-301b-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let cible = 'http://nouveau.example/rss', corps = flux;
  const moteur = creerMoteur({ dossier, horloge: () => maintenant, resoudre,
    telecharger: async (url) => ({ url: cible, texte: corps, deplace: cible }),
    telechargerLogo: async () => null, telechargerPage: async () => null, telechargerImage: async () => null });
  t.after(() => moteur.arreter());
  moteur.abonner([{ url: journal + '/rss', titre: 'A', categorie: '' }, { url: 'https://autre.example/rss', titre: 'B', categorie: '' }]);
  await moteur.collecter();
  assert.deepEqual(moteur.reglages().sources.map((s) => s.url).sort(), ['https://autre.example/rss', journal + '/rss']);
  cible = 'https://autre.example/rss';
  await moteur.collecter();
  assert.equal(moteur.reglages().sources.length, 2);
  assert.ok(moteur.reglages().sources.some((s) => s.url === journal + '/rss'));
  cible = 'https://nouveau.example/rss';
  corps = '<html>pas un flux</html>';
  await moteur.collecter();
  assert.ok(moteur.reglages().sources.some((s) => s.url === journal + '/rss'));
});

test('301 avec le coffre : l’adresse chiffrée suit le déplacement', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-301c-'));
  const flux = '<rss version="2.0"><channel><item><guid>a</guid><title>Un</title></item></channel></rss>';
  const options = { dossier, coffre: creerCoffre({ dossier, env: {} }), horloge: () => maintenant, resoudre,
    telecharger: async () => ({ url: 'https://nouveau.example/rss', texte: flux, deplace: 'https://nouveau.example/rss' }),
    telechargerLogo: async () => null, telechargerPage: async () => null, telechargerImage: async () => null };
  const moteur = creerMoteur(options);
  t.after(() => { moteur.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  moteur.abonner([{ url: journal + '/rss', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  assert.equal(moteur.reglages().sources[0].url, 'https://nouveau.example/rss');
  const relu = creerMoteur(options);
  t.after(() => relu.arreter());
  assert.equal(relu.reglages().sources[0].url, 'https://nouveau.example/rss');
});

test('les flux ISO-8859-1 et Windows-1252 sont décodés, déclarés par l’en-tête ou par le prologue', () => {
  const corps = (prologue) => Buffer.from(`${prologue}<rss version="2.0"><channel><title>Café</title><item><guid>a</guid>` +
    '<title>Été « prêt »</title></item></channel></rss>', 'latin1');
  const latin = corps('<?xml version="1.0" encoding="ISO-8859-1"?>');
  assert.equal(lireDocumentFlux(decoderTexte(latin, 'application/rss+xml'), journal + '/rss', maintenant).articles[0].titre, 'Été « prêt »');
  const enTete = decoderTexte(corps('<?xml version="1.0"?>'), 'text/xml; charset=ISO-8859-1');
  assert.equal(lireDocumentFlux(enTete, journal + '/rss', maintenant).titre, 'Café');
  // Windows-1252 : 0x96 est le tiret demi-cadratin, 0xAB et 0xBB les guillemets.
  const w = Buffer.from('<?xml version="1.0" encoding="windows-1252"?><rss version="2.0"><channel><title>T</title><item><guid>a</guid><title>', 'latin1');
  const doc = Buffer.concat([w, Buffer.from([0x96, 0x20, 0xe9]), Buffer.from('</title></item></channel></rss>', 'latin1')]);
  assert.equal(lireDocumentFlux(decoderTexte(doc), journal + '/rss', maintenant).articles[0].titre, '– é');
});

test('UTF-8 reste strict, l’en-tête prime sur le prologue et un encodage inconnu est refusé', () => {
  assert.throws(() => decoderTexte(Buffer.from([0x3c, 0x72, 0x73, 0x73, 0x3e, 0xe9]), 'application/xml'));
  assert.equal(decoderTexte(Buffer.from('<?xml version="1.0" encoding="utf-8"?><a>é</a>'), ''), '<?xml version="1.0" encoding="utf-8"?><a>é</a>');
  assert.equal(decoderTexte(Buffer.from('<?xml version="1.0" encoding="UTF-8"?><a>\xe9</a>', 'latin1'), 'text/xml; charset=iso-8859-1'),
    '<?xml version="1.0" encoding="UTF-8"?><a>é</a>');
  assert.throws(() => decoderTexte(Buffer.from('<?xml version="1.0" encoding="x-inconnu"?><a/>'), ''), /Encodage/);
  // Le décodeur retire la marque d'ordre des octets.
  assert.equal(decoderTexte(Buffer.from('\ufeff<a>é</a>'), ''), '<a>é</a>');
});

test('RSS 0.91, 0.92 et 2.0 sans version stricte sont acceptés', () => {
  for (const version of ['0.91', '0.92', '0.93', '0.94', '2.0.1']) {
    const flux = `<rss version="${version}"><channel><title>Chaîne</title><item><title>Un</title><link>/un</link>` +
      '<description>Texte</description><pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>';
    const doc = lireDocumentFlux(flux, journal + '/rss', maintenant);
    assert.equal(doc.titre, 'Chaîne');
    assert.equal(doc.articles[0].lien, journal + '/un');
    assert.equal(doc.articles[0].date, Date.parse('2026-12-08T10:00:00Z'));
  }
  assert.throws(() => lireDocumentFlux('<html><body/></html>', journal, maintenant));
});

test('RSS 1.0 (RDF) : articles frères de la chaîne, dc:date, logo et titre', () => {
  const flux = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel rdf:about="https://journal.example/"><title>Le carnet RDF</title><link>https://journal.example/</link>
    <items><rdf:Seq><rdf:li rdf:resource="https://journal.example/un"/></rdf:Seq></items></channel>
  <image rdf:about="https://journal.example/logo.png"><title>Logo</title><url>https://journal.example/logo.png</url></image>
  <item rdf:about="https://journal.example/un"><title>Premier &amp; seul</title><link>https://journal.example/un</link>
    <description>Résumé</description><dc:date>2026-12-08T09:30:00Z</dc:date></item>
</rdf:RDF>`;
  const doc = lireDocumentFlux(flux, journal + '/rdf', maintenant);
  assert.equal(doc.titre, 'Le carnet RDF');
  assert.equal(doc.logo, 'https://journal.example/logo.png');
  assert.equal(doc.articles.length, 1);
  assert.equal(doc.articles[0].titre, 'Premier & seul');
  assert.equal(doc.articles[0].lien, 'https://journal.example/un');
  assert.equal(doc.articles[0].date, Date.parse('2026-12-08T09:30:00Z'));
});
