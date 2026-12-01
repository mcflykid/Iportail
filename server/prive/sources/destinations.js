import { lookup } from 'node:dns/promises';
import { request as requeteHttp } from 'node:http';
import { request as requeteHttps } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';

const LOCALES = new BlockList();
const INTERDITES4 = new BlockList(), INTERDITES6 = new BlockList();
for (const [adresse, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]]) LOCALES.addSubnet(adresse, bits, 'ipv4');
LOCALES.addSubnet('fc00::', 7, 'ipv6');
for (const [adresse, bits] of [['0.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) INTERDITES4.addSubnet(adresse, bits, 'ipv4');
for (const [adresse, bits] of [['::', 96], ['::ffff:0:0', 96], ['2001:db8::', 32], ['fe80::', 10], ['ff00::', 8]]) {
  INTERDITES6.addSubnet(adresse, bits, 'ipv6');
}
INTERDITES6.addAddress('fd00:ec2::254', 'ipv6');
const HOTE_SPECIAL = /^(?:localhost|metadata|instance-data)(?:\.|$)/i;
const refus = () => new Error('Destination de service refusée');

export function origineService(adresse, protocoles = ['http:', 'https:']) {
  try {
    const url = new URL(adresse);
    if (!protocoles.includes(url.protocol) || !url.hostname || HOTE_SPECIAL.test(url.hostname)) return null;
    return url.protocol + '//' + url.host;
  } catch { return null; }
}

export function origineAutorisee(env, variable, adresse, protocoles) {
  const origine = origineService(adresse, protocoles);
  return origine !== null && [env[variable], ...String(env[variable + '_ORIGINES'] ?? '').split(',')]
    .some(valeur => origineService(valeur?.trim(), protocoles) === origine);
}

export async function epinglerDestination(url, { signal, resoudre = lookup, localeSeulement = false, boucleLocale = false } = {}) {
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  if (!hote || HOTE_SPECIAL.test(hote) || hote.includes('%')) throw refus();
  const controle = AbortSignal.any([AbortSignal.timeout(3000), ...(signal ? [signal] : [])]);
  controle.throwIfAborted();
  const famille = isIP(hote);
  const adresses = famille ? [{ address: hote, family: famille }] : await new Promise((resolve, reject) => {
    const annuler = () => reject(refus());
    controle.addEventListener('abort', annuler, { once: true });
    Promise.resolve().then(() => resoudre(hote, { all: true, order: 'verbatim' })).then(resolve, () => reject(refus()))
      .finally(() => controle.removeEventListener('abort', annuler));
  });
  if (!Array.isArray(adresses) || !adresses.length || adresses.length > 32) throw refus();
  function portee({ address, family }) {
    if (!family || isIP(address) !== family) throw refus();
    if (boucleLocale && famille && address === hote && ['127.0.0.1', '::1'].includes(address)) return 'locale';
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if ((family === 4 ? INTERDITES4 : INTERDITES6).check(address, type)) throw refus();
    return LOCALES.check(address, type) ? 'locale' : 'publique';
  }
  const portees = new Set(adresses.map(portee));
  if (portees.size !== 1 || (localeSeulement && !portees.has('locale'))) throw refus();
  const pin = adresses[0];
  return { ...pin, lookup: (_hote, options, rappel) => options.all ? rappel(null, [pin]) : rappel(null, pin.address, pin.family) };
}

export function creerTransportPrive(adresse, { resoudre, http = requeteHttp, https = requeteHttps, ca, nomTls, localeSeulement, boucleLocale = !localeSeulement, delai = 12_000 } = {}) {
  const origine = origineService(adresse);
  return async (cible, options = {}) => {
    const url = new URL(cible);
    if (!origine || origineService(url) !== origine || url.username || url.password || url.hash) throw refus();
    const signal = AbortSignal.any([AbortSignal.timeout(delai), ...(options.signal ? [options.signal] : [])]);
    const pin = await epinglerDestination(url, { signal, resoudre, localeSeulement, boucleLocale });
    const tls = url.protocol === 'https:';
    return new Promise((resolve, reject) => {
      const headers = new Headers(options.headers);
      if (headers.has('host')) throw refus();
      const corps = options.body instanceof URLSearchParams ? options.body.toString() : options.body;
      if (corps !== undefined && corps !== null && !headers.has('content-length')) headers.set('content-length', Buffer.byteLength(corps));
      const req = (tls ? https : http)(url, {
        method: options.method, headers: Object.fromEntries(headers), signal, agent: false, lookup: pin.lookup,
        ...(tls ? { minVersion: 'TLSv1.2', rejectUnauthorized: true, ...(ca ? { ca } : {}), ...(nomTls ? { servername: nomTls } : {}) } : {}),
      }, reponse => {
        const statut = reponse.statusCode;
        if (statut < 200 || statut > 599 || statut >= 300 && statut < 400) {
          reponse.destroy(); reject(new Error('Réponse invalide')); return;
        }
        try {
          const entetes = new Headers();
          for (const [nom, valeur] of Object.entries(reponse.headers)) {
            for (const element of Array.isArray(valeur) ? valeur : [valeur]) if (element !== undefined) entetes.append(nom, element);
          }
          const sansCorps = ['HEAD'].includes(options.method) || statut === 204 || statut === 205;
          if (sansCorps) reponse.resume();
          resolve(new Response(sansCorps ? null : Readable.toWeb(reponse), { status: statut, headers: entetes }));
        } catch { reponse.destroy(); reject(refus()); }
      });
      req.once('error', () => reject(refus()));
      req.end(corps);
    });
  };
}
