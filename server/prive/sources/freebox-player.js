import { familleAdresseAppleTv } from './appletv-native.js';

const TOUCHES = Object.freeze({
  haut: 'up', bas: 'down', gauche: 'left', droite: 'right',
  selection: 'ok', 'selection-longue': 'ok', retour: 'back', accueil: 'home',
  'lecture-pause': 'play', muet: 'mute', 'volume-plus': 'vol_inc', 'volume-moins': 'vol_dec', alimentation: 'power',
});

export const adressePlayerValide = (adresse) => familleAdresseAppleTv(adresse) === 4;
export const codePlayerValide = (code) => typeof code === 'string' && /^\d{8}$/.test(code);

export function creerFreeboxPlayer(env, { appeler = fetch, horloge = () => performance.now() } = {}) {
  let courante, prochaineCommande = -Infinity, commandeEnCours = false;

  function configuration() {
    const adresse = env.FREEBOX_PLAYER_ADRESSE, code = env.FREEBOX_PLAYER_CODE;
    if (!adressePlayerValide(adresse) || !codePlayerValide(code)) return null;
    if (courante?.adresse !== adresse || courante.code !== code) courante = { adresse, code, expiration: -Infinity };
    return courante;
  }

  async function requete(config, touche) {
    const url = new URL('http://' + config.adresse + '/pub/remote_control');
    url.searchParams.set('code', config.code);
    if (touche) url.searchParams.set('key', TOUCHES[touche]);
    if (touche === 'selection-longue') url.searchParams.set('long', 'true');
    try {
      const r = await appeler(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(4000) });
      // Le protocole confirme une touche avec une réponse vide. Aucune donnée du Player ne sort.
      const type = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      const lecteur = r.body?.getReader();
      let taille = 0;
      try {
        if (lecteur) for (;;) {
          const { value, done } = await lecteur.read();
          if (done) break;
          taille += value.byteLength;
          if (taille > 1024) return 'incompatible';
        }
      } finally { if (lecteur) void lecteur.cancel().catch(() => {}); }
      if ((r.status === 200 && !taille && (!type || type === 'text/plain')) ||
          (!touche && [400, 422].includes(r.status) && type !== 'text/html')) return 'disponible';
      if ([401, 403].includes(r.status)) return 'code-refuse';
      if ([400, 404, 405, 410, 422, 501].includes(r.status) || (r.status >= 200 && r.status < 400)) return 'incompatible';
    } catch { /* Une coupure réseau ne permet pas de conclure à une incompatibilité. */ }
    return 'indisponible';
  }

  async function etat() {
    const config = configuration();
    if (!config) return { appareils: [] };
    if (horloge() >= config.expiration) {
      // Sans touche, la détection ne déclenche aucune action sur le Player.
      config.sonde ??= requete(config).then((etat) => {
        // Une commande terminée pendant la sonde donne une preuve plus récente.
        if (horloge() >= config.expiration) {
          config.etat = etat;
          config.expiration = horloge() + 15_000;
        }
      }).finally(() => { config.sonde = null; });
      await config.sonde;
    }
    if (config.etat !== 'disponible') return { appareils: [], freebox: config.etat };
    return { appareils: [{ id: 'freebox-player', etat: 'inconnu', touches: Object.keys(TOUCHES) }] };
  }

  async function commander(touche) {
    if (!Object.hasOwn(TOUCHES, touche)) return 400;
    const config = configuration();
    if (!config) return 503;
    const debut = horloge();
    if (commandeEnCours || debut < prochaineCommande) return 429;
    prochaineCommande = debut + 250;
    commandeEnCours = true;
    try {
      const resultat = await requete(config, touche);
      if (resultat !== 'indisponible') {
        config.etat = resultat;
        config.expiration = horloge() + 15_000;
      }
      return { disponible: 200, incompatible: 422, 'code-refuse': 409, indisponible: 503 }[resultat];
    } finally { commandeEnCours = false; }
  }

  return { etat, commander };
}
