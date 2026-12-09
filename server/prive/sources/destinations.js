import { reunirSignaux } from '../../sources/annulation.js';
import { lookup } from 'node:dns/promises';
import { request as requeteHttp } from 'node:http';
import { request as requeteHttps } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { connect as connecterTls } from 'node:tls';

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
// Échec de connexion vers une destination déjà validée (#867) : distinct d’un refus de sécurité. Seul le code système est
// gardé, jamais l’adresse ni le message d’origine. Toute autre erreur reste un refus.
const HOTE_INJOIGNABLE = new Set(['EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN']);
const echecConnexion = (erreur) => HOTE_INJOIGNABLE.has(erreur?.code) ? new Error('Hôte de service injoignable', { cause: { code: erreur.code } })
  : ['ECONNREFUSED', 'ETIMEDOUT'].includes(erreur?.code) ? new Error('Connexion au service impossible', { cause: { code: erreur.code } }) : refus();
export const CERTIFICAT_TLS_DIFFERENT = 'CERTIFICAT_TLS_DIFFERENT';

function ouvrirTlsEpingle(url, adresse, empreinte, nomTls, signal) {
  signal.throwIfAborted();
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    // Pour ce seul pont, l’empreinte approuvée remplace la vérification par une autorité.
    // Le socket reste ici, sans requête HTTP, tant que le certificat n’a pas été vérifié.
    const socket = connecterTls({ host: adresse, port: Number(url.port || 443), minVersion: 'TLSv1.2',
      servername: nomTls || (isIP(hote) ? undefined : hote), rejectUnauthorized: false });
    const couper = () => terminer(refus());
    function terminer(erreur) {
      signal.removeEventListener('abort', couper);
      socket.removeListener('error', terminer);
      socket.removeListener('close', couper);
      socket.removeListener('secureConnect', verifier);
      if (erreur) { socket.destroy(); reject(erreur); }
      else resolve(socket);
    }
    function verifier() {
      const certificat = socket.getPeerCertificate();
      const date = Date.now();
      if (certificat?.fingerprint256?.replaceAll(':', '').toLowerCase() !== empreinte) {
        terminer(Object.assign(new Error('Certificat TLS différent'), { code: CERTIFICAT_TLS_DIFFERENT }));
        return;
      }
      if (!(date >= Date.parse(certificat.valid_from) && date <= Date.parse(certificat.valid_to))) {
        terminer(new Error('Certificat TLS hors de sa période de validité'));
        return;
      }
      terminer();
    }
    socket.once('error', terminer);
    socket.once('close', couper);
    socket.once('secureConnect', verifier);
    signal.addEventListener('abort', couper, { once: true });
  });
}

export function origineService(adresse, protocoles = ['http:', 'https:']) {
  try {
    const url = new URL(adresse);
    if (!protocoles.includes(url.protocol) || !url.hostname || HOTE_SPECIAL.test(url.hostname)) return null;
    return url.protocol + '//' + url.host;
  } catch { return null; }
}

export function origineFixee(env, variable) {
  return Boolean(env[variable]?.trim() || env[variable + '_ORIGINES']?.trim() || env[variable + '_FILE']);
}

export function origineAutorisee(env, variable, adresse, protocoles, origineApprouvee) {
  const origine = origineService(adresse, protocoles);
  return origine !== null && ((!origineFixee(env, variable) && origineApprouvee === origine) ||
    [env[variable], ...String(env[variable + '_ORIGINES'] ?? '').split(',')]
      .some(valeur => origineService(valeur?.trim(), protocoles) === origine));
}

export async function epinglerDestination(url, { signal, resoudre = lookup, localeSeulement = false, publiqueSeulement = false, boucleLocale = false } = {}) {
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  if (!hote || HOTE_SPECIAL.test(hote) || hote.includes('%')) throw refus();
  const controle = reunirSignaux([AbortSignal.timeout(3000), ...(signal ? [signal] : [])]);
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
  if (portees.size !== 1 || (localeSeulement && !portees.has('locale')) ||
      (publiqueSeulement && !portees.has('publique'))) throw refus();
  const pin = adresses[0];
  return { ...pin, lookup: (_hote, options, rappel) => options.all ? rappel(null, [pin]) : rappel(null, pin.address, pin.family) };
}

export function creerTransportPrive(adresse, { resoudre, http = requeteHttp, https = requeteHttps, ca, nomTls, empreinteTls,
  localeSeulement, publiqueSeulement, boucleLocale = !localeSeulement && !publiqueSeulement, delai = 12_000, redirectionsLues = false } = {}) {
  const origine = origineService(adresse);
  return async (cible, options = {}) => {
    const url = new URL(cible);
    if (!origine || origineService(url) !== origine || url.username || url.password || url.hash) throw refus();
    const signal = reunirSignaux([AbortSignal.timeout(delai), ...(options.signal ? [options.signal] : [])]);
    const pin = await epinglerDestination(url, { signal, resoudre, localeSeulement, publiqueSeulement, boucleLocale });
    const tls = url.protocol === 'https:';
    if (empreinteTls && (!tls || !/^[a-f0-9]{64}$/.test(empreinteTls))) throw refus();
    const headers = new Headers(options.headers);
    if (headers.has('host')) throw refus();
    const corps = options.body instanceof URLSearchParams ? options.body.toString() : options.body;
    if (corps !== undefined && corps !== null && !headers.has('content-length')) headers.set('content-length', Buffer.byteLength(corps));
    const socket = empreinteTls ? await ouvrirTlsEpingle(url, pin.address, empreinteTls, nomTls, signal) : null;
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const req = (tls ? https : http)(url, {
        method: options.method, headers: Object.fromEntries(headers), signal, lookup: pin.lookup,
        ...(socket ? { createConnection: () => socket } : { agent: false }),
        ...(tls ? { minVersion: 'TLSv1.2', rejectUnauthorized: true, ...(ca ? { ca } : {}), ...(nomTls ? { servername: nomTls } : {}) } : {}),
      }, reponse => {
        const statut = reponse.statusCode;
        // Une redirection n’est jamais suivie. Seul un appelant qui l’a demandée (redirect: 'manual') lit son statut et ses en-têtes.
        const redirection = statut >= 300 && statut < 400;
        if (statut < 200 || statut > 599 || redirection && !(redirectionsLues && options.redirect === 'manual')) {
          reponse.destroy(); reject(new Error('Réponse invalide')); return;
        }
        try {
          const entetes = new Headers();
          for (const [nom, valeur] of Object.entries(reponse.headers)) {
            for (const element of Array.isArray(valeur) ? valeur : [valeur]) if (element !== undefined) entetes.append(nom, element);
          }
          const sansCorps = ['HEAD'].includes(options.method) || statut === 204 || statut === 205 || redirection;
          if (sansCorps) reponse.resume();
          resolve(new Response(sansCorps ? null : Readable.toWeb(reponse), { status: statut, headers: entetes }));
        } catch { reponse.destroy(); reject(refus()); }
      });
      req.once('error', (erreur) => reject(echecConnexion(erreur)));
      req.end(corps);
    }).catch(erreur => {
      socket?.destroy();
      throw erreur;
    });
  };
}
