import { chargerFeuilleModule, jsonGet } from '/app/socle.js';
import { ouvrirDetailMeteo } from './meteo-detail.js';
import { cielMeteo, libelleMeteo } from './meteo-modele.js';
import { iconeMeteo } from './icone-meteo.js';

export async function ouvrirApp({ source, autorise = () => true } = {}) {
  const lire = async (signal) => {
    const [donnees] = await Promise.all([jsonGet('/api/meteo', { signal }), chargerFeuilleModule('meteo')]);
    if (typeof donnees?.ville !== 'string') throw new Error('Prévisions indisponibles');
    return donnees;
  };
  return ouvrirDetailMeteo(null, { iconeMeteo, libelle: libelleMeteo, ciel: cielMeteo, depuis: source, lire,
    lireAir: signal => jsonGet('/api/modules/meteo/air', { signal }),
    autorise: () => autorise() && !document.body.classList.contains('edition') });
}
