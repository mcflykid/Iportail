// Prépare le fichier client.go de la source go2rtc v1.9.15 avant construction de go2rtc-portail.
// Usage : node outils/corriger-go2rtc-rtsp.mjs /chemin/vers/go2rtc-v1.9.15/pkg/rtsp/client.go
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const fichier = process.argv[2];
if (!fichier) throw new Error('Indiquer le fichier pkg/rtsp/client.go de go2rtc v1.9.15.');
const source = await readFile(fichier, 'utf8');
const redirection = /^(\tcase http\.StatusMovedPermanently, http\.StatusFound:\r?\n)([\s\S]+?)(?=^\tcase http\.StatusUnauthorized:)/gm;
const [branche, ...autres] = source.matchAll(redirection);
const empreinte = '76c51b433345f666cf45440a3c55402446c08dffab53088ba0c862892850fa8c';
if (!branche || autres.length || createHash('sha256').update(branche[0]).digest('hex') !== empreinte)
  throw new Error('Branche RTSP attendue introuvable. Vérifier la version et le correctif.');
const corrige = branche[1] + '\t\treturn nil, errors.New("RTSP redirect refused")\n';
await writeFile(fichier, source.replace(branche[0], corrige));
