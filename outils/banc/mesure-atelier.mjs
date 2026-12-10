export function contraste(avant, fond) {
  function luminance(rgb) {
    return rgb.slice(0, 3).map((v) => {
      const c = v / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    }).reduce((total, v, i) => total + v * [.2126, .7152, .0722][i], 0);
  }
  const a = luminance(avant), b = luminance(fond);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

export function intersection(a, b) {
  return { largeur: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
    hauteur: Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) };
}

// Cette fonction est évaluée dans Chromium et reçoit les deux calculs purs.
export function mesurerAtelier(contraste, intersection) {
  const trouver = (n) => n.localName + [...n.classList].slice(0, 2).map((c) => '.' + c).join('');
  const styles = new Map();
  const style = (n) => { if (!styles.has(n)) styles.set(n, getComputedStyle(n)); return styles.get(n); };
  const taille = (n) => n.getBoundingClientRect();
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = 'transparent';
    canvas.fillStyle = c;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data];
  };
  const fondPar = new Map();
  const melanger = (avant, fond) => avant.slice(0, 3).map((v, i) => v * avant[3] / 255 + fond[i] * (1 - avant[3] / 255));
  function fond(n) {
    if (fondPar.has(n)) return fondPar.get(n);
    const s = style(n), a = rgba(s.backgroundColor);
    const parent = a[3] !== 255 && n.parentElement ? fond(n.parentElement) : [255, 255, 255];
    const couleur = s.backgroundImage !== 'none' || parent === null ? null : melanger(a, parent);
    fondPar.set(n, couleur);
    return couleur;
  }
  const visible = (n) => {
    const r = taille(n), s = style(n);
    return r.width > 0 && r.height > 0 && s.visibility === 'visible' && Number(s.opacity) > 0;
  };
  const hors = (r, domaine, marge = 2) => r.left < domaine.left - marge || r.right > domaine.right + marge ||
    r.top < domaine.top - marge || r.bottom > domaine.bottom + marge;
  const rogne = (s) => ['hidden', 'clip', 'auto', 'scroll'].includes(s.overflowX) || ['hidden', 'clip', 'auto', 'scroll'].includes(s.overflowY);
  const defilement = (s) => ['auto', 'scroll'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY);
  const volontaire = (s) => s.textOverflow === 'ellipsis' || Number.parseInt(s.webkitLineClamp, 10) > 0;
  const masque = (n) => n.closest('script,style,[hidden],.sr-only,.visuellement-cache');
  return [...document.querySelectorAll('.atelier-type')].flatMap((section) => {
    const widget = section.querySelector('h2')?.textContent.split(' · ').at(-1) ?? 'inconnu';
    return [...section.querySelectorAll('.atelier-taille')].map((carte) => {
      const cadre = carte.querySelector('.atelier-cadre');
      const format = carte.querySelector(':scope > small').textContent.split(' · ').at(-1);
      const limites = taille(cadre);
      const registre = new Map(), lignes = [];
      const echantillons = [];
      const noter = (nature, n, detail = '') => {
        const element = trouver(n);
        const cle = [nature, element, detail].join('\0');
        registre.set(cle, { nature, element, detail });
      };
      for (const n of cadre.querySelectorAll('*')) {
        if (!visible(n) || masque(n) || n.closest('svg *')) continue;
        const s = style(n);
        if (n.matches('img') && n.complete && n.naturalWidth === 0) noter('image cassée', n);
        const r = taille(n);
        let intention = false;
        for (let a = n.parentElement; a !== cadre && a; a = a.parentElement) {
          if (rogne(style(a)) && hors(r, taille(a))) { intention = true; break; }
        }
        if (!intention && hors(r, limites)) noter('débordement carte', n);
        if (!rogne(s) && n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2) noter('débordement horizontal', n);
      }
      const arbre = document.createTreeWalker(cadre, NodeFilter.SHOW_TEXT);
      for (let t = arbre.nextNode(); t; t = arbre.nextNode()) {
        const n = t.parentElement;
        if (!n || !t.data.trim() || !visible(n) || masque(n) || n.closest('[aria-hidden="true"]')) continue;
        if (/indisponible/i.test(t.data)) noter('démonstration indisponible', n);
        if (n.closest('[disabled]') || (n.closest('svg') && n.localName !== 'text')) continue;
        const s = style(n);
        const plage = document.createRange();
        plage.selectNodeContents(t);
        const zones = n.localName === 'text' ? [taille(n)] : [...plage.getClientRects()];
        const zonesVisibles = [];
        for (const r of zones) {
          if (!r.width || !r.height) continue;
          let zone = r, coupe = false, cacher = false;
          for (let a = n; a !== cadre && a; a = a.parentElement) {
            const sa = style(a);
            if (!rogne(sa) || !hors(zone, taille(a))) continue;
            const b = taille(a);
            const i = intersection(zone, b);
            if (!i.largeur || !i.hauteur) cacher = true;
            if (!volontaire(sa) && !defilement(sa)) coupe = true;
            zone = { left: Math.max(zone.left, b.left), right: Math.min(zone.right, b.right),
              top: Math.max(zone.top, b.top), bottom: Math.min(zone.bottom, b.bottom) };
          }
          if (coupe) noter('texte coupé', n);
          if (cacher) continue;
          if (hors(zone, limites)) noter('texte hors carte', n);
          lignes.push({ n, t, zone });
          zonesVisibles.push(zone);
        }
        if (!zonesVisibles.length) continue;
        const arriere = fond(n);
        const premier = rgba(n.localName === 'text' ? s.fill : s.color);
        if (!premier[3]) continue;
        const seuil = parseFloat(s.fontSize) >= 24 || Number(s.fontWeight) >= 700 && parseFloat(s.fontSize) >= 18.67 ? 3 : 4.5;
        if (!arriere) {
          const cle = String(echantillons.length);
          n.dataset.bancContraste = cle;
          for (const zone of zonesVisibles) {
            const y = (zone.top + zone.bottom) / 2 + scrollY;
            for (const portion of [.2, .5, .8]) {
              const x = zone.left + (zone.right - zone.left) * portion + scrollX;
              if (x >= limites.left + scrollX && x < limites.right + scrollX && y >= limites.top + scrollY && y < limites.bottom + scrollY) {
                echantillons.push({ cle, element: trouver(n), x, y, premier, seuil });
              }
            }
          }
          continue;
        }
        const rapport = contraste(melanger(premier, arriere), arriere);
        if (rapport < seuil) noter('contraste', n, rapport.toFixed(2) + ' / ' + seuil);
      }
      for (let i = 0; i < lignes.length; i++) for (const b of lignes.slice(i + 1)) {
        const a = lignes[i];
        if (a.t === b.t) continue;
        const { largeur, hauteur } = intersection(a.zone, b.zone);
        const petite = Math.min(a.zone.right - a.zone.left, b.zone.right - b.zone.left);
        const basse = Math.min(a.zone.bottom - a.zone.top, b.zone.bottom - b.zone.top);
        if (largeur > 2 && hauteur > 3 && largeur * hauteur > .20 * petite * basse) noter('chevauchement', a.n, trouver(b.n));
      }
      const clip = { x: Math.max(0, Math.floor(limites.left + scrollX)), y: Math.max(0, Math.floor(limites.top + scrollY)),
        width: Math.ceil(limites.width), height: Math.ceil(limites.height), scale: 1 };
      return { widget, format, clip, echantillons, constats: [...registre.values()] };
    });
  });
}


// Les échantillons des fonds non unis sont mesurés après masquage des
// glyphes. Le reste de l'apparence de la carte est conservé dans le PNG.
export async function contrasteCapture(data, clip, echantillons, contraste) {
  const image = new Image();
  image.src = 'data:image/png;base64,' + data;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const pires = new Map();
  for (const { cle, element, x, y, premier, seuil } of echantillons) {
    const i = Math.floor(x - clip.x), j = Math.floor(y - clip.y);
    if (i < 0 || j < 0 || i >= canvas.width || j >= canvas.height) continue;
    const debut = (j * canvas.width + i) * 4;
    const fond = [...pixels.subarray(debut, debut + 3)];
    const visible = premier.slice(0, 3).map((v, k) => v * premier[3] / 255 + fond[k] * (1 - premier[3] / 255));
    const mesure = contraste(visible, fond);
    if (mesure < seuil && mesure < (pires.get(cle)?.mesure ?? Infinity)) pires.set(cle, { element, mesure, seuil });
  }
  return [...pires.values()].map(({ element, mesure, seuil }) => ({ nature: 'contraste', element, detail: mesure.toFixed(2) + ' / ' + seuil + ' (fond échantillonné)' }));
}
