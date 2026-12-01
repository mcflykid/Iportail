import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerMoteur } from '../modules/actualites/serveur/index.js';
import { ouvrirStockage } from '../modules/actualites/serveur/stockage.js';
import { MAX_ARTICLES, MAX_FLUX } from '../modules/actualites/serveur/formats.js';
import { servirActualites } from '../modules/actualites/serveur/http.js';

const dossier = mkdtempSync(join(tmpdir(), 'recherche-actualites-'));
const date = Date.now();
const horloge = () => date;
try {
  const base = ouvrirStockage(dossier, horloge);
  const sources = base.abonner(Array.from({ length: MAX_FLUX }, (_, i) => ({
    url: `https://journal-${i}.example/rss`, titre: `Journal ${i}`, categorie: i % 2 ? 'Culture' : 'Sciences',
  })));
  const paragraphe = 'Une équipe présente les résultats de son enquête. Plusieurs témoignages éclairent les choix et les prochaines étapes. ';
  const articles = Array.from({ length: MAX_ARTICLES }, (_, i) => ({
    identifiant: String(i), titre: `Édition ${i} — enquête et actualités`, date: date - i * 60_000, lien: null,
    texte: (i === 34 ? 'Un projet de planétarium. ' : '') + paragraphe.repeat(3),
  }));
  for (const source of sources) base.enregistrer(source, { url: source.url }, articles);
  const moteur = creerMoteur({ dossier, horloge });
  if (moteur.compter() !== MAX_ARTICLES * MAX_FLUX) throw new Error('Jeu de mesure incomplet.');
  for (const [nom, options] of [
    ['terme absent', { recherche: 'inexistant' }], ['terme rare dans le résumé', { recherche: 'PLANETARIUM' }],
    ['terme fréquent', { recherche: 'enquête' }], ['deux caractères absents', { recherche: '%_' }],
    ['deux caractères fréquents', { recherche: 'en' }],
    ['page profonde', { recherche: 'enquête', page: 6000 }],
    ['filtres combinés', { recherche: 'enquête', source: sources[0].id, categorie: sources[0].categorie, filtre: 'non-lus' }],
  ]) {
    const ms = [];
    for (let i = 0; i < 5; i++) {
      let statut;
      const res = { writeHead(code) { statut = code; }, end() {} };
      const parametres = new URLSearchParams(options);
      const debut = performance.now();
      await servirActualites(moteur, { method: 'GET' }, res, 'articles', parametres);
      ms.push(Math.round(performance.now() - debut));
      if (statut !== 200) throw new Error('Réponse de recherche invalide.');
    }
    ms.sort((a, b) => a - b);
    console.log(`${nom} — médiane ${ms[2]} ms, maximum ${ms.at(-1)} ms (${ms.join(', ')})`);
  }
} finally {
  rmSync(dossier, { recursive: true, force: true });
}
