// Mesure dans Chromium ou WebKit les formes réellement peintes à 29 px.
// L’écart de luminance par rapport au bord ignore la couleur du fond.
export async function mesurerSilhouettes(page, sombre, paires) {
  return page.evaluate(async ({ sombre, paires }) => {
    const suffixe = sombre ? '-sombre-180.png' : '-180.png';
    const img = (chemin) => Object.assign(new Image(), { src: '/assets/icons-v2/' + chemin });
    const pixels = async (chemin) => {
      const image = img(chemin);
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 29, height: 29 });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 29, 29);
      const data = ctx.getImageData(0, 0, 29, 29).data;
      const gris = (i) => .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
      const forme = [];
      for (let y = 3; y < 26; y++) for (let x = 3; x < 26; x++) {
        const i = 4 * (y * 29 + x);
        forme.push(data[i + 3] > 127 && Math.abs(gris(i) - gris(4 * y * 29)) > 43);
      }
      return forme;
    };
    return Promise.all(paires.map(async ([a, b]) => {
      const [x, y] = await Promise.all([a, b].map(path => pixels(path.endsWith('.svg') ? path : path + suffixe)));
      const union = x.filter((v, i) => v || y[i]).length;
      const distance = x.filter((v, i) => v !== y[i]).length / union;
      return { a, b, union, distance };
    }));
  }, { sombre, paires });
}
