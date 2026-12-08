// Sous-ensemble XML 1.0, sans DTD ni résolution d'entités personnalisées. Le texte arrive déjà décodé (voir decoderTexte,
// reseau.js) : la déclaration d'encodage du prologue n'a donc plus d'effet ici.
export const TAILLE_XML = 2 * 1024 * 1024;
const XML = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const HTML = { ...XML, nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', ccedil: 'ç',
  laquo: '«', raquo: '»', rsquo: '’', hellip: '…', mdash: '—', ndash: '–' };
const NOM = '[A-Za-z_][A-Za-z0-9_.:-]*';

function caractere(n) {
  if (n === 9 || n === 10 || n === 13 || n >= 32 && n <= 0xd7ff ||
      n >= 0xe000 && n <= 0xfffd || n >= 0x10000 && n <= 0x10ffff) return String.fromCodePoint(n);
  return null;
}

function decoder(texte, html = false) {
  return texte.replace(/&(?:#x[0-9a-fA-F]{1,8}|#[0-9]{1,8}|[a-zA-Z][\w.-]*);|&/g, (entite) => {
    const cle = entite.slice(1, -1);
    const table = html ? HTML : XML;
    const valeur = cle.startsWith('#x') ? caractere(parseInt(cle.slice(2), 16))
      : cle.startsWith('#') ? caractere(Number(cle.slice(1))) : Object.hasOwn(table, cle) ? table[cle] : null;
    if (valeur !== null) return valeur;
    if (html) return entite;
    throw new Error('Entité XML invalide.');
  });
}

export function lireXml(texte) {
  if (typeof texte !== 'string' || Buffer.byteLength(texte) > TAILLE_XML) throw new Error('XML trop volumineux.');
  texte = texte.replace(/^\uFEFF/, '');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(texte)) throw new Error('XML invalide.');
  const document = { enfants: [], contenu: [] }, pile = [document];
  const jeton = /[^<]+|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?(?:[^<>"']|"[^"]*"|'[^']*')+>/y;
  const ouverture = new RegExp('^<(' + NOM + ')([\\s\\S]*?)(/?)>$');
  const fermeture = new RegExp('^</(' + NOM + ')\\s*>$');
  const attribut = new RegExp('\\s+(' + NOM + ')\\s*=\\s*("([^"<]*)"|\'([^\'<]*)\')', 'y');
  let pos = 0, nb = 0;
  while (pos < texte.length) {
    jeton.lastIndex = pos;
    const brut = jeton.exec(texte)?.[0];
    if (!brut || ++nb > 150_000) throw new Error('XML invalide ou trop complexe.');
    pos = jeton.lastIndex;
    const parent = pile.at(-1);
    if (brut.startsWith('<!--')) continue;
    if (brut.startsWith('<?')) {
      // Les instructions de présentation ne sont jamais interprétées.
      if (/^<\?xml(?:\s|\?)/i.test(brut) && pos !== brut.length) throw new Error('Déclaration XML non prise en charge.');
      continue;
    }
    if (!brut.startsWith('<') || brut.startsWith('<![CDATA[')) {
      const valeur = brut.startsWith('<') ? brut.slice(9, -3) : decoder(brut);
      if (parent === document && (valeur.trim() || brut.startsWith('<'))) throw new Error('XML sans racine.');
      if (parent !== document) parent.contenu.push(valeur);
      continue;
    }
    if (brut.startsWith('</')) {
      if (pile.length === 1 || fermeture.exec(brut)?.[1] !== parent.nom) throw new Error('Fermeture XML invalide.');
      pile.pop();
      continue;
    }
    const m = ouverture.exec(brut);
    if (!m || pile.length > 32 || parent === document && document.enfants.length) throw new Error('Structure XML invalide.');
    const [, nom, champs, vide] = m;
    const attrs = Object.create(null);
    let i = 0, nbAttributs = 0;
    while (champs.slice(i).trim()) {
      if (++nbAttributs > 64) throw new Error('Trop d’attributs XML.');
      attribut.lastIndex = i;
      const a = attribut.exec(champs);
      if (!a || Object.hasOwn(attrs, a[1])) throw new Error('Attribut XML invalide.');
      attrs[a[1]] = decoder(a[3] ?? a[4]);
      i = attribut.lastIndex;
    }
    const noeud = { nom, local: nom.split(':').at(-1), attrs, enfants: [], contenu: [] };
    parent.enfants.push(noeud);
    parent.contenu.push(noeud);
    if (!vide) pile.push(noeud);
  }
  if (pile.length !== 1 || !document.enfants.length) throw new Error('XML incomplet.');
  return document.enfants[0];
}

export const enfant = (n, nom) => n?.enfants.find((e) => e.local === nom);
const PARAGRAPHE = /^(?:p|div|li|br|blockquote|h[1-6])$/i;
export function contenu(n, paragraphes = false) {
  if (!n || paragraphes && /^(?:script|style)$/i.test(n.local)) return '';
  const texte = n.contenu.map((v) => typeof v === 'string' ? v : contenu(v, paragraphes)).join('');
  return paragraphes && PARAGRAPHE.test(n.local) ? '\n\n' + texte + '\n\n' : texte;
}

export const decoderHtml = (texte) => decoder(texte, true);

// Pourquoi ces deux aides (revue du 26/11/2026) : les motifs « <…[^>]*> » relisaient tout le reste du texte pour
// chaque « < » qui n'est suivi d'aucun « > ». Un flux piégé (200 000 « < » dans une description) gelait alors tout
// le portail pendant des secondes, voire des minutes (Node n'a qu'un fil). Elles donnent EXACTEMENT le même résultat
// que les anciennes expressions, en temps linéaire.

// Une balise se termine forcément par un « > » : après le dernier « > » du texte, aucune balise ne peut commencer.
// On applique donc le motif seulement jusqu'au dernier « > » ; la fin du texte est recopiée telle quelle.
function remplacerBalises(texte, motif, remplacement) {
  const fin = texte.lastIndexOf('>') + 1;
  return texte.slice(0, fin).replace(motif, remplacement) + texte.slice(fin);
}

// Équivalent de `.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')` : la balise ouvrante va jusqu'au
// premier « > », puis le contenu jusqu'à la première balise fermante du même nom (ou jusqu'à la fin du texte).
function sansScripts(texte) {
  const ouvrante = /<(script|style)\b/gi;
  let sortie = '', pos = 0, m;
  while ((m = ouvrante.exec(texte))) {
    const chevron = texte.indexOf('>', ouvrante.lastIndex);
    if (chevron === -1) break; // plus aucun « > » : aucune balise ouvrante complète ne peut suivre
    const fermante = new RegExp('</' + m[1] + '\\s*>', 'gi');
    fermante.lastIndex = chevron + 1;
    const f = fermante.exec(texte);
    sortie += texte.slice(pos, m.index);
    pos = f ? fermante.lastIndex : texte.length;
    ouvrante.lastIndex = pos;
  }
  return sortie + texte.slice(pos);
}

export function texteBrut(texte, max) {
  let propre = decoder(texte, true).replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  propre = sansScripts(propre);
  propre = remplacerBalises(propre, /<\/?(?:p|div|li|br|blockquote|h[1-6])\b[^>]*>/gi, '\n\n');
  propre = remplacerBalises(propre, /<[^>]*>/g, '');
  return propre
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim().slice(0, max);
}

export function echapperXml(texte) {
  const noms = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' };
  return texte.replace(/[&<>"']/g, (c) => '&' + noms[c] + ';');
}
