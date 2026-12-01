import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { cheminFond, valider } from '../server/disposition.js';
import { peindreApercuFond } from '../web/public/affichage.js';
import { FOND_PRIVE, FONDS_LIVRES, estFondPrive, fondLivre } from '../web/public/fonds-livres.js';

const lire = (chemin) => new URL('..' + chemin, import.meta.url);
const catalogue = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const estWebp = (chemin) => { const o = readFileSync(lire(chemin)); return o.toString('latin1', 0, 4) === 'RIFF' && o.toString('latin1', 8, 12) === 'WEBP'; };

test('la galerie livre une dizaine de fonds locaux, nommés en français et légers', () => {
  assert.ok(FONDS_LIVRES.length >= 10 && FONDS_LIVRES.length <= 12, String(FONDS_LIVRES.length));
  assert.equal(new Set(FONDS_LIVRES.map((f) => f.id)).size, FONDS_LIVRES.length);
  assert.equal(new Set(FONDS_LIVRES.map((f) => f.nom)).size, FONDS_LIVRES.length);
  assert.ok(FONDS_LIVRES.some((f) => f.ton === 'clair') && FONDS_LIVRES.some((f) => f.ton === 'sombre'));
  for (const f of FONDS_LIVRES) {
    assert.match(f.nom, /^\p{Lu}[\p{L} ’-]+$/u, f.id);
    for (const chemin of [f.chemin, f.repli, f.miniature]) {
      assert.match(chemin, /^\/assets\/fond\/[a-z0-9/-]+\.(?:webp|jpg)$/, f.id);   // aucun appel externe
      assert.ok(existsSync(lire(chemin)), chemin);
    }
    assert.ok(f.x >= 0 && f.x <= 100 && f.y >= 0 && f.y <= 100, f.id);
    assert.ok(statSync(lire(f.chemin)).size < 200_000, f.chemin);
    if (f.miniature !== f.chemin) {
      assert.ok(estWebp(f.miniature), f.miniature);
      assert.ok(statSync(lire(f.miniature)).size < 20_000, f.miniature);   // les miniatures n'appellent jamais les images pleine taille
    }
  }
});

test('les fonds déjà cités par les dispositions restent dans la galerie et valides', () => {
  const defaut = JSON.parse(readFileSync(lire('/data/disposition.defaut.json'), 'utf8')).reglages;
  assert.equal(fondLivre(defaut.fond)?.id, 'classique');
  assert.equal(fondLivre('/assets/fond/accueil.jpg')?.id, 'horizon');
  for (const garde of ['/assets/fond/fond.webp', '/assets/fond/fond.jpg', '/assets/fond/accueil.jpg', '/assets/fond/prive.jpg']) {
    assert.equal(cheminFond(garde), garde);
  }
});

// Le contenu de l'image privée n'est pas figé ici : l'original que le propriétaire a fourni peut remplacer le fichier
// (même chemin) sans toucher au code. Seuls le chemin, le format et la mécanique de fond fixe sont vérifiés.
test('le fond privé est un fichier JPEG à chemin fixe, avec une variante nuit, hors de la galerie publique', () => {
  assert.equal(FOND_PRIVE.chemin.split('?')[0], '/assets/fond/prive.jpg');
  assert.equal(readFileSync(lire('/assets/fonds/prive-nuit.jpg')).readUInt16BE(0), 0xffd8);
  assert.equal(readFileSync(lire(FOND_PRIVE.chemin)).readUInt16BE(0), 0xffd8);
  assert.equal(fondLivre(FOND_PRIVE.chemin), null);
  assert.ok(FONDS_LIVRES.every((f) => !/prive/.test(f.chemin + f.repli + f.miniature)));
});

test('les fonds de la galerie et les images importées restent acceptés dans une disposition', () => {
  for (const chemin of [...FONDS_LIVRES.map((f) => f.chemin), '/fonds/0123456789abcdef.webp']) {
    const d = catalogue();
    d.reglages.fond = { mode: 'image', chemin, repli: chemin, x: 50, y: 50, flou: 0 };
    const v = valider(d);
    assert.equal(v.ok, true, chemin);
    assert.equal(v.disposition.reglages.fond.chemin, chemin);
  }
});

test('les deux variantes du motif privé restent disponibles à la demande', () => {
  const css = readFileSync(lire('/web/public/style.css'), 'utf8');
  const calque = css.match(/#fond-prive \{([^}]+)\}/);
  assert.ok(calque);
  assert.doesNotMatch(calque[1], /url\(/);
  assert.match(css, /#fond-prive\.fond-jour-demande \{[^}]*url\('\/assets\/fond\/prive\.jpg\?v=12b5f81f'\)/);
  assert.match(css, /#fond-prive\.fond-nuit-demande \{[^}]*url\('\/assets\/fonds\/prive-nuit\.jpg\?v=54e6b2be'\)/);
});

test('la miniature reprend le fond privé correspondant à l’apparence de l’accueil', () => {
  const couche = { style: {} };
  const lagon = FONDS_LIVRES.find((f) => f.id === 'lagon');
  peindreApercuFond(couche, { mode: 'image', chemin: lagon.chemin, x: 40, y: 50 }, { sombre: true });
  assert.equal(couche.style.filter, 'brightness(0.62) blur(0px)');
  for (const [sombre, chemin] of [[false, FOND_PRIVE.chemin], [true, '/assets/fonds/prive-nuit.jpg?v=54e6b2be']]) {
    peindreApercuFond(couche, FOND_PRIVE, { sombre });
    assert.equal(couche.style.backgroundImage, `url("${chemin}")`);
    assert.equal(couche.style.filter, 'brightness(1) blur(0px)');
  }
});

test('les anciens fichiers privés cités comme fond public restent valides mais ne sont pas « Fond actuel »', () => {
  for (const chemin of ['/assets/fond/prive.jpg', '/assets/fond/prive.svg']) {
    assert.equal(estFondPrive(chemin), true);
    const d = catalogue();
    d.reglages.fond = { mode: 'image', chemin, repli: chemin, x: 30, y: 60, flou: 20 };
    const v = valider(d);
    assert.equal(v.ok, true);
    assert.deepEqual([v.disposition.reglages.fond.chemin, v.disposition.reglages.fond.x], [chemin, 30]);   // donnée conservée
  }
  assert.equal(estFondPrive('/assets/fond/aube.webp'), false);
  assert.equal(estFondPrive('/fonds/0123456789abcdef.jpg'), false);
});

test('le visuel privé est distinct de tous les fonds publics livrés et de leurs replis, et la galerie reconnaît le JPEG de Classique', () => {
  const hash = (c) => createHash('sha256').update(readFileSync(lire(c.split('?')[0]))).digest('hex');
  const prive = hash(FOND_PRIVE.chemin);
  for (const f of FONDS_LIVRES) for (const c of [f.chemin, f.repli, f.miniature]) assert.notEqual(hash(c), prive, c);
  assert.equal(fondLivre('/assets/fond/fond.jpg')?.id, 'classique');   // repli JPEG historique : même vignette que le WebP
  const src = readFileSync(lire('/web/admin/editeur.js'), 'utf8');
  assert.match(src, /fondLivre\(paire\.chemin\)\?\.id === fond\.id/);
});
