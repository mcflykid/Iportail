import { lireSecret } from '../medias/secret.js';

const ADRESSE = /^https:\/\/discord\.com\/api\/webhooks\/[1-9][0-9]{16,19}\/[A-Za-z0-9_-]{20,120}$/;
const SEPT_JOURS = 7 * 24 * 60 * 60 * 1000;

export const GROUPES_DISCORD = Object.freeze([
  { nom: 'Serveur', detail: 'Serveur, services, réseau et Maison', salons: [['nexus', 'alertes'], ['nexus-logs', 'logs']] },
  { nom: 'NAS · DS1813+', detail: 'Disques, volumes et mises à jour du NAS', salons: [['synology', 'alertes'], ['synology-logs', 'logs']] },
  { nom: 'Imprimante 3D · Anycubic Kobra S1', detail: 'Imprimante et ACE 2 Pro', salons: [['anycubic-alertes', 'alertes'], ['anycubic-logs', 'logs']] },
]);
const NOM_SALON = /^[\p{L}\p{N} #·+_’'.()\-]{1,48}$/u;
const salonsGeres = GROUPES_DISCORD.flatMap(({ salons }) => salons.map(([id]) => id));
const prefixe = (id) => 'SUPERVISION_WEBHOOK_' + id.toUpperCase().replaceAll('-', '_');
export const VARIABLES_SALONS_DISCORD = salonsGeres.flatMap((id) => [prefixe(id), prefixe(id) + '_NOM']);
export const SALONS_GERES = Object.freeze(salonsGeres);

async function verifier(adresse, appeler) {
  try {
    if (!ADRESSE.test(adresse)) return false;
    const rep = await appeler(adresse, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(4000) });
    await rep.body?.cancel().catch(() => {});
    return rep.status === 200 && /^application\/json(?:\s*;|$)/i.test(rep.headers.get('Content-Type') ?? '');
  } catch { return false; }
}

export function creerSalonsDiscord({ coffre, destinations, appeler = fetch, horloge = Date.now }) {
  const envoyer = creerWebhooks({ destinations, appeler });
  const derniersTests = new Map(), modifications = new Set();
  let etat, expiration = 0;
  const viderCache = () => { etat = undefined; expiration = 0; };
  const titre = (id, canal) => {
    const nom = coffre.lire(prefixe(id) + '_NOM');
    return typeof nom === 'string' && NOM_SALON.test(nom) ? nom : '#' + canal;
  };
  const lire = () => {
    if (etat && horloge() < expiration) return etat;
    expiration = horloge() + 30_000;
    etat = Promise.all(GROUPES_DISCORD.map(async ({ nom, detail, salons }) => ({
      nom, detail, salons: await Promise.all(salons.map(async ([id, canal]) => {
        const configuration = destinations[id];
        const nom = titre(id, canal);
        if (!configuration) return { id, canal, nom, etat: 'absent', suffixe: null };
        const adresse = await lireSecret(configuration.valeur, configuration.fichier).catch(() => '');
        const suffixe = ADRESSE.test(adresse) ? adresse.split('/').at(-2).slice(-4) : null;
        return { id, canal, nom, etat: await verifier(adresse, appeler) ? 'ok' : 'erreur', suffixe };
      })),
    })));
    return etat;
  };
  return {
    lire,
    async modifier(id, corps, autorise = () => true) {
      if (!salonsGeres.includes(id)) return 404;
      if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return 400;
      const cles = Object.keys(corps);
      const { adresse, nom, supprimer } = corps;
      if (cles.length === 0 || cles.some((cle) => !['adresse', 'nom', 'supprimer'].includes(cle)) ||
          (supprimer !== undefined && (supprimer !== true || cles.length !== 1)) ||
          (adresse !== undefined && (typeof adresse !== 'string' || !ADRESSE.test(adresse.trim()))) ||
          (nom !== undefined && (typeof nom !== 'string' || !NOM_SALON.test(nom.trim())))) return 400;
      if (modifications.has(id) || modifications.size >= 2) return 429;
      modifications.add(id);
      try {
        if (adresse !== undefined && !await verifier(adresse.trim(), appeler)) return 422;
        if (!autorise()) return 401;
        const variable = prefixe(id);
        const lot = [];
        if (supprimer) lot.push([variable, '-'], [variable + '_NOM', '']);
        if (adresse !== undefined) lot.push([variable, adresse.trim()]);
        if (nom !== undefined) lot.push([variable + '_NOM', nom.trim()]);
        coffre.ecrireLot(lot);
        viderCache();
        return 200;
      } finally { modifications.delete(id); }
    },
    async tester(id) {
      if (!salonsGeres.includes(id) || !Object.hasOwn(destinations, id)) return 404;
      const date = horloge();
      if (date - (derniersTests.get(id) ?? -Infinity) < 10_000) return 429;
      derniersTests.set(id, date);
      return (await envoyer(id, 'Message de test du Iportail.')).livre ? 200 : 503;
    },
  };
}

export function creerWebhooks({ destinations, appeler = fetch, journal = () => {} }) {
  return async function envoyer(alias, contenu, image) {
    let attendre = 0;
    try {
      if (!Object.hasOwn(destinations, alias) || typeof contenu !== 'string' || contenu.length > 1800) {
        throw new Error('Destination indisponible');
      }
      const { valeur, fichier } = destinations[alias];
      const adresse = await lireSecret(valeur, fichier);
      if (!ADRESSE.test(adresse)) throw new Error('Destination indisponible');
      const message = { content: contenu, allowed_mentions: { parse: [] } };
      let corps = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(message) };
      if (image !== undefined && image !== null) {
        if (!Buffer.isBuffer(image) || image.length > 2 * 1024 * 1024) throw new Error('Image de bilan invalide');
        const formulaire = new FormData();
        const filename = 'bilan.png';
        message.attachments = [{ id: 0, filename }];
        formulaire.set('payload_json', JSON.stringify(message));
        formulaire.set('files[0]', new Blob([image], { type: 'image/png' }), filename);
        corps = { body: formulaire };
      }
      const reponse = await appeler(adresse + '?wait=true', {
        method: 'POST',
        ...corps,
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (reponse.status === 429) {
        const secondes = Number(reponse.headers.get('Retry-After'));
        if (Number.isFinite(secondes) && secondes > 0) attendre = Math.min(SEPT_JOURS, Math.ceil(secondes * 1000));
      }
      await reponse.body?.cancel().catch(() => {});
      if (reponse.status === 200) return { livre: true, attendre: 0 };
    } catch { /* Écarter tout détail réseau ou chemin de fichier. */ }
    try { journal('[supervision] envoi impossible'); } catch { /* Le journal ne change pas le résultat. */ }
    return { livre: false, attendre };
  };
}
