/** Libellés des matériaux de buse, alignés sur les codes du serveur. */
export const nozzleMaterials = {brass:'Laiton', 'hardened-steel':'Acier trempé', other:'Autre'};

/** Dernière buse connue de l’imprimante choisie ; null si aucune n’est indiquée ou lisible. */
let indicated = null;
export const indicatedNozzle = () => indicated;
export const rememberNozzle = nozzle => { indicated = nozzle ?? null; };

/** Relit la buse indiquée sans jamais bloquer l’appelant : une erreur revient à « aucune buse ». */
export async function readIndicatedNozzle(request, printerKey) {
  try {
    const {nozzle} = await request('/nozzle', {printerKey});
    rememberNozzle(nozzle);
  } catch {
    rememberNozzle(null);
  }
  return indicated;
}

/** Le rappel de buse se raccourcit de moitié tant qu’un filament abrasif est chargé. */
export const abrasiveInterval = interval => Math.ceil(interval / 2);
