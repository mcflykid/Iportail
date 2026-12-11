import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const lire = nom => readFileSync(new URL('../portail/' + nom, import.meta.url), 'utf8');

test('la vidéo Agora reste derrière le message jusqu’à la première image', () => {
  const page = lire('camera-agora.html');
  assert.match(page, /<video autoplay muted playsinline[^>]*hidden><\/video>\s*<p role="status">Connexion à la caméra…<\/p>/);
  const css = lire('camera-agora.css');
  assert.match(css, /video:not\(\[hidden\]\)\s*\{[^}]*grid-area: 1 \/ 1;/);
  assert.match(css, /p:not\(\[hidden\]\)\s*\{[^}]*grid-area: 1 \/ 1;[^}]*z-index: 1;[^}]*background: var\(--camera-fond\);/);
  const lecteur = lire('camera-agora-lecteur.js');
  assert.match(lecteur, /video\.onloadeddata = piste \? \(\) => \{[^}]*prete\(\);/);
  assert.match(lecteur, /message\.hidden = etat === 'direct';/);
});
