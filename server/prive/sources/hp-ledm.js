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

const ETATS = { inPowerSave: 'En veille', ready: 'Au repos', idle: 'Au repos', printing: 'Impression',
  copying: 'Copie', scanning: 'Numérisation', processing: 'Impression', offline: 'Hors ligne',
  canceling: 'Annulation', mediaEmpty: 'Papier requis' };

function decoderEtatHP(xml) {
  // Une notification de consommable peut précéder l’état de l’imprimante.
  // Consommer les commentaires, sections CDATA et instructions avant de chercher les éléments.
  const elements = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<((?:[\w.-]+:)?StatusCategory)(?:\s[^<>]*)?>([^<]*)<\/\1\s*>/g;
  const categories = Array.from(xml.matchAll(elements), ([, , categorie]) => categorie?.trim());
  if (categories.includes('closeDoorOrCover')) return { etat: 'Arrêtée', motif: 'Porte ou capot ouvert' };
  const etats = categories.filter(categorie => Object.hasOwn(ETATS, categorie)).map(categorie => ETATS[categorie]);
  return { etat: etats.find(etat => etat !== 'Au repos') ?? etats[0] ?? null };
}

function decoderUsageHP(xml) {
  const imprimante = /<(?:[\w.-]+:)?PrinterSubunit(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?PrinterSubunit>/.exec(xml)?.[1];
  const total = imprimante ? champ(imprimante, 'TotalImpressions') : undefined;
  return /^\d+$/.test(total ?? '') && Number.isSafeInteger(Number(total)) ? Number(total) : null;
}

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
  const [consommables, statut, usage] = await Promise.allSettled([
    lire('ConsumableConfigDyn').then(decoderConsommablesHP),
    lire('ProductStatusDyn').then(decoderEtatHP),
    lire('ProductUsageDyn').then(decoderUsageHP),
  ]);
  const niveaux = consommables.status === 'fulfilled' ? consommables.value : { noir: null, couleur: null };
  const etat = statut.status === 'fulfilled' ? statut.value : { etat: null };
  const pages = usage.status === 'fulfilled' ? usage.value : null;
  if (consommables.status === 'rejected' && !etat.etat && pages === null) throw new Error('Lecture HP indisponible');
  return { ...niveaux, ...etat, pages };
}
