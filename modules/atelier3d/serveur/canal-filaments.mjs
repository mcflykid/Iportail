export const DESCRIPTEUR_FILAMENTS = 4;
const LIMITE = 64 * 1024;

export function ouvrirCanalFilaments(socket, coffre) {
  let tampon = Buffer.alloc(0);
  socket.on('error', () => {});
  socket.on('data', morceau => {
    if (tampon.length + morceau.length > LIMITE) {
      socket.destroy();
      return;
    }
    tampon = Buffer.concat([tampon, morceau]);
    let fin;
    while ((fin = tampon.indexOf(10)) >= 0) {
      let reponse = { ok: false };
      try {
        const demande = JSON.parse(tampon.subarray(0, fin));
        if (demande?.action === 'lire' && Object.keys(demande).length === 1) reponse = { ok: true, ...coffre.lire() };
        if (demande?.action === 'ecrire' && Object.keys(demande).length === 3 && typeof demande.valeur === 'string' &&
          (demande.empreinte === null || typeof demande.empreinte === 'string' && /^[a-f0-9]{64}$/.test(demande.empreinte))) {
          coffre.ecrire(demande.valeur, demande.empreinte);
          reponse = { ok: true };
        }
      } catch { /* Ne rien renvoyer du contenu ou des erreurs du coffre au lecteur. */ }
      tampon = tampon.subarray(fin + 1);
      socket.write(JSON.stringify(reponse) + '\n');
    }
  });
}
