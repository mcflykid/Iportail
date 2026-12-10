export function creerReceptionAgora({ sdk, image, etat }) {
  let session = null;

  async function fermer() {
    const courante = session;
    session = null;
    if (!courante) return;
    clearTimeout(courante.expiration);
    clearTimeout(courante.attenteImage);
    image(null);
    courante.client.removeAllListeners();
    try { await courante.client.leave(); } catch { /* La connexion peut ne pas avoir abouti. */ }
  }

  async function ouvrir(parametres) {
    if (session) return;
    let courante;
    try {
      sdk.setLogLevel(4);
      sdk.disableLogUpload();
      // Rôle « host » comme l’app Anycubic et le client amont (#892) : en mode « live », un spectateur est invisible
      // des autres membres et l’imprimante n’envoie pas sa vidéo. Aucune piste locale n’est créée ni publiée.
      const client = sdk.createClient({ mode: 'live', codec: 'h264', role: 'host' });
      courante = session = { client, abonnement: null };
      const estCourante = () => courante === session;
      async function terminer(resultat) {
        if (!estCourante()) return;
        const fermeture = fermer();
        etat(resultat);
        await fermeture;
      }
      async function abonner(utilisateur, media = 'video') {
        if (!estCourante() || media !== 'video' || courante.abonnement ||
            (parametres.printer_uid !== null && String(utilisateur.uid) !== String(parametres.printer_uid))) return;
        courante.abonnement = utilisateur;
        try {
          await client.subscribe(utilisateur, 'video');
          if (!estCourante()) return;
          const piste = utilisateur.videoTrack?.getMediaStreamTrack();
          if (!piste) return terminer('sans_image');
          image(piste, () => {
            if (!estCourante()) return;
            clearTimeout(courante.attenteImage);
            etat('direct');
          });
        } catch { await terminer('sans_image'); }
      }
      function interrompre(utilisateur, media = 'video') {
        if (media === 'video' && utilisateur.uid === courante.abonnement?.uid) return terminer('interrompue');
      }

      client.on('user-published', abonner);
      client.on('user-unpublished', interrompre);
      client.on('user-left', interrompre);
      client.on('token-privilege-did-expire', () => terminer('expiree'));
      client.on('connection-state-change', (nouvelEtat, ancienEtat) => {
        if (nouvelEtat === 'DISCONNECTED' && ancienEtat !== 'DISCONNECTED') return terminer('interrompue');
      });
      const sel = Uint8Array.from(atob(parametres.encryption_kdf_salt), octet => octet.charCodeAt(0));
      client.setEncryptionConfig(parametres.encryption_mode, parametres.encryption_key, sel);
      courante.expiration = setTimeout(() => void terminer('expiree'), parametres.duree_s * 1000);
      courante.attenteImage = setTimeout(() => void terminer(courante.jointe ? 'sans_image' : 'ouverture_impossible'), 20_000);
      await client.join(parametres.appid, parametres.channel, parametres.rtc_token, parametres.client_uid);
      if (!estCourante()) {
        await client.leave();
        return;
      }
      courante.jointe = true;
      for (const utilisateur of client.remoteUsers) {
        if (utilisateur.hasVideo) await abonner(utilisateur);
      }
    } catch {
      if (!courante || courante === session) {
        const fermeture = fermer();
        etat('ouverture_impossible');
        await fermeture;
      }
    }
  }

  return { ouvrir, fermer };
}
