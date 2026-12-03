import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../web/public/style.css', import.meta.url), 'utf8');

function couleurConsole(marque, sombre = false) {
  const debut = css.indexOf(`body .appareil-multimedia[data-marque='${marque}'] {`);
  assert.notEqual(debut, -1, `palette ${marque} claire présente`);
  const fin = css.indexOf('\n}', debut) + 2;
  const base = css.slice(debut, fin);
  if (!sombre) return base.match(/--console-accent:\s*(#[0-9a-f]{6})/i)?.[1];

  const blocSombre = css.slice(fin).match(new RegExp(
    `body\\.sombre \\.appareil-multimedia\\[data-marque=['"]${marque}['"]\\],[\\s\\S]*?\\{([\\s\\S]*?)\\n\\}`, 'i',
  ))?.[1];
  return blocSombre?.match(/--console-accent:\s*(#[0-9a-f]{6})/i)?.[1];
}

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map((valeur) => parseInt(valeur, 16) / 255)
    .map((c) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
}

function contraste(avant, fond) {
  const a = luminance(avant), b = luminance(fond);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

const seuilTexte = ({ taille, gras }) => taille >= 24 || gras && taille >= 18.67 ? 3 : 4.5;

test('les accents PlayStation et Xbox gardent le contraste selon le thème et la taille', () => {
  for (const marque of ['playstation', 'xbox']) {
    for (const sombre of [false, true]) {
      const accent = couleurConsole(marque, sombre);
      assert.ok(accent, `accent ${marque} ${sombre ? 'sombre' : 'clair'} déclaré`);
      const fond = sombre ? '#1c1c1e' : '#ffffff';
      for (const texte of [{ taille: 16, gras: false }, { taille: 20, gras: true }, { taille: 30, gras: true }]) {
        assert.ok(contraste(accent, fond) >= seuilTexte(texte),
          `${marque} ${sombre ? 'sombre' : 'clair'} ${JSON.stringify(texte)}: ${contraste(accent, fond).toFixed(2)}:1`);
      }
    }
  }
});

test('les libellés secondaires des consoles restent lisibles en sombre', () => {
  const bloc = css.match(/body\.sombre \.appareil-multimedia\[data-marque\],[\s\S]*?\{([^}]+)\}/)?.[1];
  const secondaire = bloc?.match(/--console-secondaire:\s*(#[0-9a-f]{6})/i)?.[1];
  assert.ok(secondaire, 'gris secondaire console sombre déclaré');
  assert.ok(contraste(secondaire, '#1c1c1e') >= seuilTexte({ taille: 10, gras: false }));
});
