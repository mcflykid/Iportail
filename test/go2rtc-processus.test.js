import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { creerProcessusGo2rtc, creerGo2rtcPortail } from '../server/prive/sources/go2rtc-embarque.js';

test('le relais reste désactivé sans flux et démarre un sous-processus local avec un recul après arrêt', async (t) => {
  assert.equal(creerGo2rtcPortail({ env: { GO2RTC_EMBARQUE: '1' }, cameras: ['chambre'] }), null);
  const dossier = await mkdtemp(join(tmpdir(), 'go2rtc-test-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const binaire = join(dossier, 'faux-go2rtc');
  await writeFile(binaire, '#!' + process.execPath + '\n' + `
const { createServer } = require('node:http');
const cfg = JSON.parse(require('node:fs').readFileSync('go2rtc.yaml', 'utf8'));
const [hote, port] = cfg.api.listen.split(':');
const authentification = 'Basic ' + Buffer.from(cfg.api.username + ':' + cfg.api.password).toString('base64');
createServer((req, res) => {
  if (req.headers.authorization !== authentification) return res.writeHead(401).end();
  if (req.url === '/api') return res.end('prêt');
  res.setHeader('Content-Type', 'image/jpeg');
  res.end(Buffer.from([255,216,255,217]));
  if (req.url.endsWith('arreter=1')) res.on('finish', () => process.exit(1));
}).listen(Number(port), hote);
`, { mode: 0o700 });
  let temps = 10000, notifier;
  const messages = [];
  const processus = creerProcessusGo2rtc({ binaire, sources: { chambre: 'rtsp://depuis:mot-fictif@192.168.10.10/flux' }, port,
    maintenant: () => temps, journal: (message) => { messages.push(message); notifier?.(); } });
  t.after(() => processus.arreter());
  await assert.rejects(processus.demander('https://destination.invalid/api/frame.jpeg'), { statut: 503 });
  await processus.demarrer();
  const arret = new Promise((resolve) => { notifier = resolve; });
  const image = await processus.demander('/api/frame.jpeg?src=chambre&arreter=1');
  await image.arrayBuffer();
  await arret;
  await assert.rejects(processus.demarrer(), { statut: 503 });
  temps += 2100;
  await processus.demarrer();
  assert.equal((await processus.demander('/api/frame.jpeg?src=chambre')).status, 200);
  await processus.arreter();
  assert.doesNotMatch(messages.join(' '), /192\.168\.10\.10|mot-fictif/);
});
