// Ce descripteur est réservé au lecteur Python. Les conduites HTTP du portail n'y ont pas accès.
const LIMITE_TRAME = 24 * 1024;

export function connecterCompteLecteur(canal, coffre) {
  let precedent = coffre.lire();
  let reste = Buffer.alloc(0);
  const envoyer = valeur => canal.write(JSON.stringify(valeur) + '\n');
  canal.on('error', () => canal.destroy());
  canal.on('data', bloc => {
    if (reste.length + bloc.length > LIMITE_TRAME) { canal.destroy(); return; }
    reste = Buffer.concat([reste, bloc]);
    let fin;
    while ((fin = reste.indexOf(10)) !== -1) {
      const ligne = reste.subarray(0, fin);
      reste = reste.subarray(fin + 1);
      let ok = false;
      try {
        const c = JSON.parse(ligne.toString('utf8'));
        if (coffre.lire() !== precedent) { canal.destroy(); return; }
        if (typeof c?.compte === 'string' && c.compte && Object.keys(c).length === 1) {
          coffre.ecrire(c.compte);
          precedent = coffre.lire();
          ok = true;
        }
      } catch {
        // L’écriture a pu changer le compte avant l’échec de la synchronisation.
        if (coffre.lire() !== precedent) { canal.destroy(); return; }
      }
      finally { ligne.fill(0); }
      envoyer({ ok });
    }
  });
  envoyer({ compte: precedent ?? null });
}
