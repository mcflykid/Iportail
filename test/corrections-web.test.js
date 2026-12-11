// Corrections de la revue du 26 novembre 2026 (interface et fichiers statiques) : chaque test vise un défaut constaté.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerStatique } from '../server/statique.js';
import { creerMeteo } from '../modules/meteo/sources.mjs';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

// Petite réponse HTTP factice pour vérifier le statut, les en-têtes et le corps.
function faireReponse() {
  const r = { statut: 0, entetes: {}, setHeader(n, v) { this.entetes[n.toLowerCase()] = v; },
    writeHead(s, e = {}) { this.statut = s; for (const [n, v] of Object.entries(e)) this.entetes[n.toLowerCase()] = v; },
    end(corps) { this.corps = corps; }, destroy() {} };
  return r;
}

test('statique : l’ETag d’un fichier réécrit change avec la version ?v=', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'statique-'));
  writeFileSync(join(dossier, 'index.html'), '<script type="module" src="/app/main.js"></script>');
  const servir = (version, entetes = {}) => {
    const res = faireReponse();
    creerStatique(dossier, { version })({ method: 'GET', headers: entetes }, res, 'index.html');
    return res;
  };
  const ancienne = servir('ANCIENNE'), nouvelle = servir('NOUVELLE');
  assert.equal(ancienne.statut, 200);
  assert.notEqual(ancienne.entetes.etag, nouvelle.entetes.etag);
  // Le navigateur qui présente l'ancien ETag reçoit la nouvelle page, pas un 304.
  assert.equal(servir('NOUVELLE', { 'if-none-match': ancienne.entetes.etag }).statut, 200);
  assert.equal(servir('NOUVELLE', { 'if-none-match': nouvelle.entetes.etag }).statut, 304);
});

test('statique : préserve le cache, la CSP, HEAD et 304 pour les fichiers bruts et versionnés', (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'statique-etag-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const texteHtml = '<script src="./main.js"></script>';
  const version = 'abc123';
  writeFileSync(join(dossier, 'index.HTML'), texteHtml);
  writeFileSync(join(dossier, 'icone.png'), 'octets fictifs');

  for (const [nom, versionServeur, suffixe, taille] of [
    ['index.HTML', version, '-' + version, Buffer.byteLength(texteHtml) + '?v=abc123'.length],
    ['index.HTML', null, '', Buffer.byteLength(texteHtml)],
    ['icone.png', version, '', Buffer.byteLength('octets fictifs')],
  ]) {
    const { size, mtimeMs } = statSync(join(dossier, nom));
    const empreinte = createHash('sha1').update(`${size}-${mtimeMs}${suffixe}`).digest('hex').slice(0, 16);
    const etagAttendu = `"${empreinte}"`;
    const servir = creerStatique(dossier, { version: versionServeur });
    const options = { csp: "default-src 'self'", cacheReponse: 'private, no-store' };
    const initiale = faireReponse();
    servir({ method: 'HEAD', headers: {} }, initiale, nom, options);
    assert.equal(initiale.statut, 200);
    assert.equal(initiale.entetes.etag, etagAttendu);
    assert.equal(initiale.entetes['content-length'], taille);
    assert.equal(initiale.entetes['cache-control'], 'private, no-store');
    assert.equal(initiale.corps, undefined);
    if (suffixe) assert.equal(initiale.entetes['content-security-policy'], options.csp);
    else assert.match(initiale.entetes['content-security-policy'], /default-src 'none'/);

    const cache = faireReponse();
    servir({ method: 'GET', headers: { 'if-none-match': etagAttendu } }, cache, nom, options);
    assert.equal(cache.statut, 304);
    assert.equal(cache.entetes.etag, etagAttendu);
    assert.equal(cache.entetes['content-security-policy'], initiale.entetes['content-security-policy']);
    assert.equal(cache.entetes['cache-control'], initiale.entetes['cache-control']);
    assert.equal(cache.corps, undefined);
  }
  const versionnee = faireReponse();
  creerStatique(dossier, { version })({ method: 'GET', headers: {} }, versionnee, 'index.HTML');
  assert.equal(versionnee.corps.toString(), texteHtml.replace('./main.js', './main.js?v=abc123'));
});

test('météo : une panne longue ne resert pas indéfiniment l’ancien relevé', async () => {
  let maintenant = Date.parse('2026-11-26T12:00:00Z'), reussir = true;
  const reponse = { current: { temperature_2m: 12, weather_code: 1, time: '2026-11-26T12:00' } };
  const appeler = async () => reussir
    ? { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(reponse) }
    : { ok: false, status: 503, headers: { get: () => null } };
  const disposition = { widgets: { m: { type: 'meteo', config: { lat: 43, lon: 6, ville: 'Essai' } } } };
  const meteo = creerMeteo({ lireDisposition: () => disposition, appeler, journal: () => {}, horloge: () => maintenant });
  assert.equal((await meteo.lire()).temperature, 12);
  reussir = false;
  maintenant += 15 * 60 * 1000;                 // panne courte : on garde le relevé
  assert.equal((await meteo.lire())?.temperature, 12);
  maintenant += 2 * 24 * 60 * 60 * 1000;        // deux jours de panne : plus rien (la route répondra 503)
  assert.equal(await meteo.lire(), null);
  maintenant += 60 * 1000;
  assert.equal(await meteo.lire(), null);
});

test('portrait étroit : l’échelle ne réduit que ce qui est nécessaire et peut remonter', async () => {
  const { echellePortraitCible } = await import('../web/public/affichage.js');
  assert.equal(echellePortraitCible(1, 400, 800), 1);              // le contenu tient : aucune réduction
  assert.equal(echellePortraitCible(0.5, 200, 800), 1);            // il tient largement : on remonte jusqu'à 1
  assert.equal(echellePortraitCible(1, 1200, 600), 0.75);          // plancher à 0,75 depuis le 26/11/2026 : au-delà, la page défile
  const s = echellePortraitCible(1, 1000, 800);
  assert.ok(Math.abs(s - 0.768) < 1e-9);
  // Point fixe : remesuré à l'échelle trouvée, le contenu occupe 96 % de la hauteur, donc l'échelle ne bouge plus.
  assert.ok(Math.abs(echellePortraitCible(s, 1000 * s, 800) - s) < 1e-9);
  // Le calcul ne mesure plus scrollHeight de la page (boîte étirée, d'où la réduction sans fin jusqu'à 0,5).
  assert.doesNotMatch(lire('web/public/affichage.js'), /pg\.scrollHeight/);
});

test('centre de notifications : plus aucune référence à l’ancienne croix', () => {
  const source = lire('web/public/centre-notifications.js');
  assert.doesNotMatch(source, /croix\)\.focus/);
  assert.match(source, /\(cible \?\? suivant \?\? accueil\)\.focus/);
});

test('éditeur JSON avancé : la variable disposition est déclarée', () => {
  assert.match(lire('web/admin/admin.js'), /let disposition = r\.donnees;/);
});

test('grandes icônes : la grille placée agrandit la tuile carrée dans la piste la plus courte', () => {
  const css = lire('web/public/accueil-grille.css');
  assert.match(css, /body\.grandes-icones :is\(#ecran \.page-grille, \.mini-contenu\[data-grille-placee\]\) > \.app > \.tuile \{[^}]*width: min\(76px, calc\(var\(--piste-courte\) \* \.95\)\)/);
});
