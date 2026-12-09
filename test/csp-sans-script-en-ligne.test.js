// La CSP du portail (script-src 'self') refuse tout script en ligne. Le portail n'en livre aucun : un blocage de ce type
// dans la console vient d'un script injecté en amont (Cloudflare, extension du navigateur), voir docs/csp-cloudflare-issue-80.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const fichiers = (motif) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...motif],
  { cwd: RACINE, encoding: 'utf8' }).split('\0').filter(Boolean);
const lire = (fichier) => readFileSync(RACINE + fichier, 'utf8');

test('les pages HTML livrées ne contiennent ni script en ligne, ni gestionnaire on…, ni lien javascript:', () => {
  const pages = fichiers(['web/*.html', 'modules/*/portail/*.html']);
  assert.ok(pages.length >= 5, 'pages HTML trouvées');
  const fautes = [];
  for (const page of pages) {
    const html = lire(page);
    for (const [, attributs, contenu] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!/\ssrc=/i.test(attributs) || contenu.trim()) fautes.push(`${page} : script en ligne`);
    }
    if (/<[^>]+\son[a-z]+\s*=/i.test(html)) fautes.push(`${page} : gestionnaire on… en attribut`);
    if (/javascript:/i.test(html)) fautes.push(`${page} : lien javascript:`);
  }
  assert.deepEqual(fautes, []);
});

test('le code du navigateur ne fabrique aucun élément script', () => {
  const fautes = fichiers(['web/*.js', 'modules/*/portail/*.js']).filter((fichier) =>
    /createElement\(\s*['"]script['"]|\bel\(\s*['"]script['"]|document\.write/.test(lire(fichier)));
  assert.deepEqual(fautes, []);
});
