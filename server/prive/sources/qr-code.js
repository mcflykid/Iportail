// Code QR minimal pour la charge d'appairage HomeKit (« X-HM://… », 20 caractères alphanumériques).
// Mode alphanumérique, correction M, versions 1 à 3 (un seul bloc). Calcul local, sans dépendance.
// Algorithme décrit par la norme ISO/IEC 18004, dans l'esprit de l'implémentation de référence de Nayuki.

const ALPHANUMERIQUE = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
// Version → [octets de données, octets de correction] pour le niveau M.
const BLOCS_M = { 1: [16, 10], 2: [28, 16], 3: [44, 26] };
const ALIGNEMENT = { 1: [], 2: [6, 18], 3: [6, 22] };

function multiplier(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function correction(donnees, degre) {
  const diviseur = new Array(degre).fill(0);
  diviseur[degre - 1] = 1;
  let racine = 1;
  for (let i = 0; i < degre; i++) {
    for (let j = 0; j < degre; j++) {
      diviseur[j] = multiplier(diviseur[j], racine);
      if (j + 1 < degre) diviseur[j] ^= diviseur[j + 1];
    }
    racine = multiplier(racine, 2);
  }
  const reste = new Array(degre).fill(0);
  for (const octet of donnees) {
    const facteur = octet ^ reste.shift();
    reste.push(0);
    for (let i = 0; i < degre; i++) reste[i] ^= multiplier(diviseur[i], facteur);
  }
  return reste;
}

function codewords(texte, version) {
  const [nombreDonnees, nombreCorrection] = BLOCS_M[version];
  const bits = [];
  const ajouter = (valeur, longueur) => { for (let i = longueur - 1; i >= 0; i--) bits.push((valeur >>> i) & 1); };
  ajouter(0b0010, 4);
  ajouter(texte.length, 9);
  for (let i = 0; i < texte.length; i += 2) {
    const a = ALPHANUMERIQUE.indexOf(texte[i]);
    if (i + 1 < texte.length) ajouter(a * 45 + ALPHANUMERIQUE.indexOf(texte[i + 1]), 11);
    else ajouter(a, 6);
  }
  const capacite = nombreDonnees * 8;
  ajouter(0, Math.min(4, capacite - bits.length));
  while (bits.length % 8) bits.push(0);
  const octets = [];
  for (let i = 0; i < bits.length; i += 8) octets.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));
  for (let remplissage = 0xec; octets.length < nombreDonnees; remplissage ^= 0xec ^ 0x11) octets.push(remplissage);
  return [...octets, ...correction(octets, nombreCorrection)];
}

function masque(numero, x, y) {
  switch (numero) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return (x * y) % 2 + (x * y) % 3 === 0;
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
    default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
  }
}

function penalite(m) {
  const taille = m.length;
  let total = 0;
  const lignes = [...m.map((ligne) => ligne), ...m.map((_, x) => m.map((ligne) => ligne[x]))];
  for (const ligne of lignes) {
    let serie = 1;
    for (let i = 1; i <= taille; i++) {
      if (i < taille && ligne[i] === ligne[i - 1]) { serie++; continue; }
      if (serie >= 5) total += serie - 2;
      serie = 1;
    }
    const texte = ligne.map(Number).join('');
    for (const motif of ['10111010000', '00001011101']) {
      for (let i = texte.indexOf(motif); i >= 0; i = texte.indexOf(motif, i + 1)) total += 40;
    }
  }
  for (let y = 0; y < taille - 1; y++) {
    for (let x = 0; x < taille - 1; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) total += 3;
    }
  }
  const sombres = m.flat().filter(Boolean).length;
  total += Math.floor(Math.abs(sombres * 20 - taille * taille * 10) / (taille * taille)) * 10;
  return total;
}

function construire(version, donnees, numeroMasque) {
  const taille = 17 + 4 * version;
  const m = Array.from({ length: taille }, () => new Array(taille).fill(false));
  const fonction = Array.from({ length: taille }, () => new Array(taille).fill(false));
  const fixer = (x, y, sombre) => { m[y][x] = sombre; fonction[y][x] = true; };
  for (let i = 0; i < taille; i++) { fixer(6, i, i % 2 === 0); fixer(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [taille - 4, 3], [3, taille - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < taille && y >= 0 && y < taille) fixer(x, y, distance !== 2 && distance !== 4);
      }
    }
  }
  const positions = ALIGNEMENT[version];
  for (const cx of positions) {
    for (const cy of positions) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === positions.at(-1)) || (cx === positions.at(-1) && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fixer(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  // Format (niveau M = 0) réservé avant le placement des données.
  const format = (() => {
    const valeur = numeroMasque;
    let reste = valeur;
    for (let i = 0; i < 10; i++) reste = (reste << 1) ^ ((reste >>> 9) * 0x537);
    return ((valeur << 10) | reste) ^ 0x5412;
  })();
  const bit = (i) => ((format >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) fixer(8, i, bit(i));
  fixer(8, 7, bit(6)); fixer(8, 8, bit(7)); fixer(7, 8, bit(8));
  for (let i = 9; i < 15; i++) fixer(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) fixer(taille - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) fixer(8, taille - 15 + i, bit(i));
  fixer(8, taille - 8, true);

  let i = 0;
  for (let droite = taille - 1; droite >= 1; droite -= 2) {
    if (droite === 6) droite = 5;
    for (let vertical = 0; vertical < taille; vertical++) {
      for (let j = 0; j < 2; j++) {
        const x = droite - j;
        const montee = ((droite + 1) & 2) === 0;
        const y = montee ? taille - 1 - vertical : vertical;
        if (fonction[y][x] || i >= donnees.length * 8) continue;
        m[y][x] = ((donnees[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
  for (let y = 0; y < taille; y++) {
    for (let x = 0; x < taille; x++) if (!fonction[y][x] && masque(numeroMasque, x, y)) m[y][x] = !m[y][x];
  }
  return m;
}

// Renvoie la matrice sous forme de lignes de « 0 » et « 1 » (1 = module sombre), sans marge.
export function codeQr(texte) {
  if (typeof texte !== 'string' || ![...texte].every((c) => ALPHANUMERIQUE.includes(c))) throw new Error('Texte QR non pris en charge.');
  const version = [1, 2, 3].find((v) => 4 + 9 + Math.floor(texte.length / 2) * 11 + (texte.length % 2) * 6 <= BLOCS_M[v][0] * 8);
  if (!version) throw new Error('Texte QR trop long.');
  const donnees = codewords(texte, version);
  let meilleure, score = Infinity;
  for (let numero = 0; numero < 8; numero++) {
    const matrice = construire(version, donnees, numero);
    const valeur = penalite(matrice);
    if (valeur < score) { score = valeur; meilleure = matrice; }
  }
  return meilleure.map((ligne) => ligne.map((sombre) => (sombre ? '1' : '0')).join(''));
}
