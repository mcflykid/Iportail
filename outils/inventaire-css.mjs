// Inventaire des valeurs de présentation écrites en dur dans les feuilles du socle (web/).
// Les rôles se déclarent dans web/public/jetons.css ; ailleurs, l’inventaire peut seulement baisser.
// Usage : node outils/inventaire-css.mjs [--ecrire]   (sans option : affiche l’inventaire courant)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Mots-clés de couleur CSS. Les couleurs système, currentColor et transparent restent permis.
const NOMMEES = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown '
  + 'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray '
  + 'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue '
  + 'darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite '
  + 'forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory '
  + 'khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen '
  + 'lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime '
  + 'limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue '
  + 'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive '
  + 'olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum '
  + 'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue '
  + 'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke '
  + 'yellow yellowgreen').split(' '));
// Propriétés dont la valeur contient des noms qui ne sont pas des couleurs.
const SANS_COULEUR = /^(?:font|font-family|content|grid-area|grid-template-areas|animation|animation-name|transition|transition-property|will-change|counter-reset|counter-increment|list-style|quotes)$/;
const FONCTION_COULEUR = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;
const HEX = /#[0-9a-f]{3,8}(?![\w-])/gi;
const LONGUEUR = /(?<![\w.-])(?:\d+\.?\d*|\.\d+)(?:px|rem|em)\b/;
// Retire seulement le nom des variables : une valeur de repli `var(--x, 12px)` reste analysée.
const sansNomsDeVariables = (valeur) => valeur.replace(/var\(\s*--[\w-]+\s*,?/g, '(');

// Déclarations « propriété: valeur » d’une feuille, hors commentaires, sélecteurs et préludes de règles @.
export function declarations(css) {
  const texte = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const resultat = [];
  let debut = 0;
  for (let i = 0; i < texte.length; i += 1) {
    const c = texte[i];
    if (c !== '{' && c !== '}' && c !== ';') continue;
    const segment = texte.slice(debut, i);
    debut = i + 1;
    if (c === '{') continue;   // sélecteur ou prélude
    const deuxPoints = segment.indexOf(':');
    if (deuxPoints < 0) continue;
    const propriete = segment.slice(0, deuxPoints).trim();
    if (!/^-{0,2}[a-zA-Z][\w-]*$/.test(propriete)) continue;
    resultat.push({ propriete, valeur: segment.slice(deuxPoints + 1).trim() });
  }
  return resultat;
}

function compterCouleurs(propriete, valeur) {
  const sansChaines = valeur.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '').replace(/url\([^)]*\)/gi, '');
  let n = (sansChaines.match(HEX) ?? []).length + (sansChaines.match(FONCTION_COULEUR) ?? []).length;
  if (!SANS_COULEUR.test(propriete)) {
    for (const mot of sansNomsDeVariables(sansChaines).toLowerCase().match(/(?<![\w-])[a-z]+(?![\w-])/g) ?? []) if (NOMMEES.has(mot)) n += 1;
  }
  return n;
}

function estRayon(propriete) {
  return /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/.test(propriete) || (propriete.startsWith('--') && /rayon|radius/.test(propriete));
}

export function inventorierCss(css) {
  const total = { couleurs: 0, flous: 0, rayons: 0 };
  for (const { propriete, valeur } of declarations(css)) {
    total.couleurs += compterCouleurs(propriete, valeur);
    total.flous += (valeur.match(/(?<![\w-])blur\(/g) ?? []).length;
    if (estRayon(propriete) && LONGUEUR.test(sansNomsDeVariables(valeur))) total.rayons += 1;
  }
  return total;
}

// Inventaire par feuille, relatif à web/. jetons.css en est exclu : c’est la source des valeurs.
export function inventaireSocle(dossierWeb) {
  const base = fileURLToPath(dossierWeb);
  const resultat = {};
  const parcourir = (relatif) => {
    for (const entree of readdirSync(base + relatif, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const chemin = relatif + entree.name;
      if (entree.isDirectory()) parcourir(chemin + '/');
      else if (entree.name.endsWith('.css') && chemin !== 'public/jetons.css') resultat[chemin] = inventorierCss(readFileSync(base + chemin, 'utf8'));
    }
  };
  parcourir('');
  return resultat;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fichiers = inventaireSocle(new URL('../web/', import.meta.url));
  const texte = JSON.stringify({ version: 1, fichiers }, null, 2) + '\n';
  if (process.argv.includes('--ecrire')) {
    writeFileSync(new URL('../test/exemples/inventaire-css.json', import.meta.url), texte);
    console.log('test/exemples/inventaire-css.json mis à jour.');
  } else process.stdout.write(texte);
}
