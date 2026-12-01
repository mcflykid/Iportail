// Prépare le fichier client.go de la source go2rtc v1.9.15 avant construction de go2rtc-portail.
// Usage : node outils/corriger-go2rtc-rtsp.mjs pkg/rtsp/client.go pkg/tcp/dial.go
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

const fichierTcp = process.argv[3];
if (!fichierTcp) throw new Error('Indiquer le fichier pkg/tcp/dial.go de go2rtc v1.9.15.');
const sourceTcp = await readFile(fichierTcp, 'utf8');
const empreinteTcp = '39f3dc88f425ec9868b165ca9b1690ec0d18a5010a9604e78ee7103c27b5522e';
if (createHash('sha256').update(sourceTcp).digest('hex') !== empreinteTcp) throw new Error('Fichier TCP amont inattendu.');
const limiteLocale = `
	if u.Scheme == "rtsp" || u.Scheme == "rtsps" {
		hostname = u.Hostname()
		port := u.Port()
		if port == "" {
			port = "554"
		}
		contexte, annuler := context.WithTimeout(context.Background(), timeout)
		defer annuler()
		cibles, err := net.DefaultResolver.LookupIPAddr(contexte, hostname)
		if err != nil || len(cibles) == 0 || len(cibles) > 32 {
			return nil, errors.New("RTSP destination refused")
		}
		meta := net.ParseIP("fd00:ec2::254")
		for _, cible := range cibles {
			if !cible.IP.IsPrivate() || cible.IP.Equal(meta) || cible.Zone != "" {
				return nil, errors.New("RTSP destination refused")
			}
		}
		address = net.JoinHostPort(cibles[0].IP.String(), port)
	}
`;
const tcpCorrige = sourceTcp.replace('import (\n', 'import (\n\t"context"\n')
  .replace('\n\tvar secure *tls.Config', limiteLocale + '\n\tvar secure *tls.Config')
  .replace('case "rtsps", "rtspx", "rtmps", "rtmpx":\n\t\tif',
    'case "rtsps":\n\t\tsecure = &tls.Config{ServerName: hostname, MinVersion: tls.VersionTLS12}\n\tcase "rtspx", "rtmps", "rtmpx":\n\t\tif')
  .replace('if err = tlsConn.Handshake(); err != nil {\n', 'if err = tlsConn.Handshake(); err != nil {\n\t\tconn.Close()\n');
await writeFile(fichierTcp, tcpCorrige);
