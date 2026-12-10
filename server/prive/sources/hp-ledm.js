// Lecture locale de l’interface HP LEDM, également utilisée par les intégrations HP de Home Assistant.
// Seuls les états et les niveaux sont retenus : aucun identifiant de cartouche n’est transmis.
import { adresseNative, lireOctetsNatifs } from './natif-http.js';

function champ(xml, nom) {
  return new RegExp('<(?:[\\w.-]+:)?' + nom + '(?:\\s[^>]*)?>([^<]*)</(?:[\\w.-]+:)?' + nom + '>').exec(xml)?.[1]?.trim();
}

export function decoderConsommablesHP(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || !/<(?:[\w.-]+:)?ConsumableConfigDyn[\s>]/.test(xml)) throw new Error('Réponse HP invalide');
  const niveaux = { noir: null, couleur: null };
  for (const bloc of xml.matchAll(/<(?:[\w.-]+:)?ConsumableInfo(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?ConsumableInfo>/g)) {
    if (champ(bloc[1], 'ConsumableTypeEnum') !== 'inkCartridge') continue;
    const code = champ(bloc[1], 'ConsumableLabelCode');
    const brut = champ(bloc[1], 'ConsumablePercentageLevelRemaining');
    const n = brut !== undefined && /^\d{1,3}$/.test(brut) ? Number(brut) : null;
    if (n === null || n > 100) continue;
    if (code === 'K') niveaux.noir = n;
    if (code === 'CMY') niveaux.couleur = n;
  }
  return niveaux;
}

const ETATS = { inPowerSave: 'En veille', ready: 'Au repos', printing: 'Impression',
  copying: 'Copie', scanning: 'Numérisation', processing: 'Traitement', offline: 'Hors ligne',
  canceling: 'Annulation', mediaEmpty: 'Papier requis' };

export async function lireHPLEDM(adresse, appeler) {
  const base = adresseNative(adresse);
  // Le service de lecture HP utilise son serveur web, distinct du port IPP configuré.
  if (base.port === '631') base.port = '';
  const lire = async nom => {
    const url = new URL('/DevMgmt/' + nom + '.xml', base);
    const { octets } = await lireOctetsNatifs(url, {}, {
      appeler, types: ['text/xml', 'application/xml'], limite: 256 * 1024, delai: 4000,
    });
    const xml = octets.toString('utf8');
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Réponse HP invalide');
    return xml;
  };
  const [consommables, statut, usage] = await Promise.allSettled([lire('ConsumableConfigDyn'), lire('ProductStatusDyn'), lire('ProductUsageDyn')]);
  if (consommables.status !== 'fulfilled') throw new Error('Lecture HP indisponible');
  const niveaux = decoderConsommablesHP(consommables.value);
  const etat = statut.status === 'fulfilled' ? champ(statut.value, 'StatusCategory') : undefined;
  const imprimante = usage.status === 'fulfilled' ? /<(?:[\w.-]+:)?PrinterSubunit(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?PrinterSubunit>/.exec(usage.value)?.[1] : undefined;
  const total = imprimante ? champ(imprimante, 'TotalImpressions') : undefined;
  const pages = /^\d+$/.test(total ?? '') && Number.isSafeInteger(Number(total)) ? Number(total) : null;
  return { ...niveaux, etat: Object.hasOwn(ETATS, etat) ? ETATS[etat] : 'État non communiqué', pages };
}
