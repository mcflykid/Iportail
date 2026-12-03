// Exporter depuis la racine avec PLAYWRIGHT_MODULE si Playwright est installé hors du dépôt.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

// Le navigateur a déjà filtré les lignes. Recompresser les blocs ne modifie aucun pixel.
function compresserPNG(png) {
  const contenu = [];
  const donnees = [];
  let iBloc;
  for (let offset = 8; offset < png.length;) {
    const taille = png.readUInt32BE(offset);
    const fin = offset + taille + 12;
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
      iBloc ??= contenu.length;
      donnees.push(png.subarray(offset + 8, fin - 4));
    } else {
      contenu.push(png.subarray(offset, fin));
    }
    offset = fin;
  }
  const flux = Buffer.concat(donnees);
  const reduit = deflateSync(inflateSync(flux), { level: 9 });
  if (reduit.length >= flux.length) return png;

  const bloc = Buffer.alloc(reduit.length + 12);
  bloc.writeUInt32BE(reduit.length);
  bloc.write('IDAT', 4);
  reduit.copy(bloc, 8);
  bloc.writeUInt32BE(crc32(bloc.subarray(4, -4)), bloc.length - 4);
  contenu.splice(iBloc, 0, bloc);
  return Buffer.concat([png.subarray(0, 8), ...contenu]);
}

const source = fileURLToPath(new URL('./sources-services/', import.meta.url));
const sortie = fileURLToPath(new URL('../../assets/icons-v2/apps/', import.meta.url));
const nav = await chromium.launch();
const page = await nav.newPage();
try {
  const entrees = await readdir(source);
  const ids = entrees.filter(nom => /\.(svg|png)$/.test(nom) && !nom.includes('-sombre')).map(nom => nom.replace(/-clair\.svg$|\.(svg|png)$/g, ''));
  const cibles = process.argv.slice(2);
  for (const id of cibles) if (!ids.includes(id)) throw new Error('Icône inconnue : ' + id);
  await mkdir(sortie, { recursive: true });
  for (const id of cibles.length ? cibles : ids) {
    for (const sombre of [false, true]) {
      const prototype = entrees.includes(id + '-clair.svg');
      const choix = prototype
        ? [id + (sombre ? '-sombre' : '-clair') + '.svg']
        : (sombre ? [id + '-sombre.svg', id + '-sombre.png'] : []).concat([id + '.svg', id + '.png']);
      const nom = choix.find(n => entrees.includes(n));
      if (!nom) throw new Error(id);
      const mime = nom.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
      let fichier = await readFile(join(source, nom));
      if (mime === 'image/svg+xml' && !prototype) {
        const texte = fichier.toString();
        if (!/^<svg\b/.test(texte)) throw new Error('SVG invalide : ' + nom);
        const vue = /viewBox="([^"]+)"/.exec(texte)[1].trim().split(/[ ,]+/).map(Number);
        fichier = Buffer.from(texte.replace('<svg ', `<svg width="${vue[2]}" height="${vue[3]}" `));
      }
      const data = `data:${mime};base64,${fichier.toString('base64')}`;
      const resultats = await page.evaluate(async ({ id, data, sombre, prototype }) => {
        const image = Object.assign(new Image(), { src: data });
        await image.decode();
        const canvas = (cote) => Object.assign(document.createElement('canvas'), { width: cote, height: cote });
        const cote = 180, sonde = canvas(cote), contexte = sonde.getContext('2d');
        let x0 = cote, x1 = -1, y0 = cote, y1 = -1, pixels = 0, luminosite = 0;
        const rapport = Math.min(cote / image.naturalWidth, cote / image.naturalHeight);
        const w = image.naturalWidth * rapport, h = image.naturalHeight * rapport;
        const sx = (cote - w) / 2, sy = (cote - h) / 2;
        contexte.drawImage(image, sx, sy, w, h);
        const e = contexte.getImageData(0, 0, cote, cote).data;
        for (let y = 0; y < cote; y++) for (let x = 0; x < cote; x++) {
          const i = 4 * (y * cote + x);
          if (e[i + 3] < 128) continue;
          x0 = Math.min(x0, x); x1 = Math.max(x1, x);
          y0 = Math.min(y0, y); y1 = Math.max(y1, y);
          pixels++;
          luminosite += .2126 * e[i] + .7152 * e[i+1] + .0722 * e[i+2];
        }
        if (pixels < 30) throw new Error('Logo vide : ' + id);
        const yMin = (y0 - sy) / rapport, xMin = (x0 - sx) / rapport;
        const hauteur = (y1 - y0 + 1) / rapport, largeur = (x1 - x0 + 1) / rapport;
        const analyse = luminosite / pixels;
        const fond = id === 'homeassistant' ? (sombre ? '#000000' : '#ffffff')
          : analyse < 95 ? (sombre ? '#b9c9dc' : '#f5f7fb')
            : sombre ? '#141b28' : analyse > 165 ? '#343d52' : '#f5f7fb';
        return [1024, 180].map(taille => {
          const img = canvas(taille), ctx = img.getContext('2d', { alpha: false });
          ctx.fillStyle = fond;
          ctx.fillRect(0, 0, taille, taille);
          if (prototype) {
            ctx.drawImage(image, 0, 0, taille, taille);
          } else {
            const proportion = id === 'homeassistant' ? .61 : .67;
            const echelle = taille * proportion / Math.max(largeur, hauteur);
            ctx.drawImage(image, (taille - largeur * echelle) / 2 - xMin * echelle, (taille - hauteur * echelle) / 2 - yMin * echelle,
              image.naturalWidth * echelle, image.naturalHeight * echelle);
          }
          return [taille, img.toDataURL('image/png').split(',')[1]];
        });
      }, { id, data, sombre, prototype });
      for (const [taille, png] of resultats) {
        const suffixe = (sombre ? '-sombre' : '') + (taille === 180 ? '-180' : '');
        const octets = compresserPNG(Buffer.from(png, 'base64'));
        if (octets.length > (taille === 180 ? 64 : 1024) * 1024) throw new Error('PNG trop lourd : ' + id + suffixe);
        await writeFile(join(sortie, id + suffixe + '.png'), octets);
      }
    }
    console.log('apps/' + id);
  }
} finally { await nav.close(); }
