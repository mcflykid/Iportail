// Corrections de la revue du 26 novembre 2026 (interface et fichiers statiques) : chaque test vise un défaut constaté.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerStatique } from '../server/statique.js';
import { creerMeteo } from '../server/meteo.js';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

// Petite réponse HTTP factice : on ne garde que le statut et les en-têtes.
function faireReponse() {
  const r = { statut: 0, entetes: {}, setHeader(n, v) { this.entetes[n.toLowerCase()] = v; },
    writeHead(s, e = {}) { this.statut = s; for (const [n, v] of Object.entries(e)) this.entetes[n.toLowerCase()] = v; },
    end() {}, destroy() {} };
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

test('grandes icônes : une règle plus spécifique que celle de la grille moyenne', () => {
  assert.match(lire('web/public/style.css'),
    /body\.grandes-icones #ecran:not\(\[data-cols='4'\]\) #pages \.page > \.app > \.tuile \{ width:/);
});
