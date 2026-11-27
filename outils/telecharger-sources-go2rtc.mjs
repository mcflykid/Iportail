// Archive amont v1.9.15, avec l’empreinte indépendante épinglée par Alpine Linux.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origine = 'https://codeload.github.com/AlexxIT/go2rtc/tar.gz/refs/tags/v1.9.15';
const empreinte = 'e5bd94ae0279a584a73c0204a1e7d79e5353c9d99f858dad8043764ba92a9e2ee53fb04630d806116cf8d7881964d2cfb2d18bc8ce9ea649d9052a15b29de4f4';
const reponse = await fetch(origine, { redirect: 'error', signal: AbortSignal.timeout(4000) });
if (!reponse.ok || !reponse.body) throw new Error('Sources go2rtc indisponibles.');
const morceaux = [];
let taille = 0;
for await (const morceau of reponse.body) {
  taille += morceau.byteLength;
  if (taille > 4 * 1024 * 1024) throw new Error('Archive go2rtc trop volumineuse.');
  morceaux.push(morceau);
}
const archive = Buffer.concat(morceaux, taille);
if (createHash('sha512').update(archive).digest('hex') !== empreinte) throw new Error('Empreinte de l’archive go2rtc invalide.');
await writeFile('/go2rtc-1.9.15.tar.gz', archive, { flag: 'wx' });
