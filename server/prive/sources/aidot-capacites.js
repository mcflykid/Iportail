// Les capacités peuvent venir du produit, de la découverte ou des attributs lus.
export function capacitesAiDot(device, attr = {}) {
  const modules = Array.isArray(device.product?.serviceModules) ? device.product.serviceModules : [];
  const rgbw = modules.some((m) => m?.identity === 'control.light.rgbw');
  const cct = modules.find((m) => m?.identity === 'control.light.cct');
  const p = cct?.properties?.[0] ?? {};
  const infos = [device, device.info, device.product, device.properties];
  const annonce = (cle) => infos.some(objet => objet?.[cle] === true);
  const mesure = (cle) => attr[cle] != null && Number.isFinite(Number(attr[cle]));
  // Port de la sélection des modes de l’intégration AiDot installée sur le serveur.
  // Une lampe RGBW gère aussi le blanc réglable. Les bornes viennent de son modèle.
  const couleur = rgbw || annonce('enable_rgbw') || annonce('rgb') || mesure('RGBW');
  const blanc = rgbw || annonce('enable_rgbw') || annonce('enable_cct') || Boolean(cct) || annonce('tunable') || mesure('CCT');
  const luminosite = couleur || blanc || annonce('dimmable') || mesure('Dimming') ||
    modules.some((m) => m?.identity === 'control.light.dimming');
  const borneModele = cle => infos.map(info => Number(info?.[cle])).find(n => Number.isFinite(n) && n > 0);
  const min = borneModele('cct_min') ?? (Number(p.minValue) || 2200);
  const max = borneModele('cct_max') ?? (Number(p.maxValue) || 6500);
  return { capacites: { luminosite, blanc, couleur },
    ...(blanc ? { kelvin: min > 0 && max >= min ? { min, max } : { min: 2200, max: 6500 } } : {}) };

}
