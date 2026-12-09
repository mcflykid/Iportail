// Transport des consoles : hôtes prévus seulement, adresse publique vérifiée, aucune redirection suivie (#877).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { creerTransportConsoles } from '../server/prive/sources/consoles-transport.js';
import { lireOctetsNatifs } from '../server/prive/sources/natif-http.js';

const PUBLIQUE = async () => [{ address: '8.8.8.8', family: 4 }];
function faux(reponse, journal = []) {
  return (url, options, recevoir) => {
    journal.push({ url: url.href, options });
    const req = new EventEmitter();
    req.end = () => recevoir(Object.assign(Readable.from(reponse.corps ?? []), { statusCode: reponse.statut ?? 200, headers: reponse.entetes ?? {} }));
    return req;
  };
}

test('les hôtes hors liste, le http, un port ou des identifiants sont refusés avant toute connexion', async () => {
  const appeler = creerTransportConsoles({ resoudre: () => assert.fail('aucune résolution'), https: () => assert.fail('aucune connexion') });
  for (const cible of ['https://exemple.test/', 'http://m.np.playstation.com/api', 'https://m.np.playstation.com:8443/api',
    'https://u:p@' + 'titlehub.xboxlive.com/', 'https://titlehub.xboxlive.com.exemple.test/', 'pas une adresse']) {
    await assert.rejects(appeler(cible), /Destination de service refusée/, cible);
  }
});

test('une résolution locale ou réservée d’un hôte prévu est refusée', async () => {
  for (const address of ['10.0.0.8', '127.0.0.1', '169.254.169.254']) {
    const appeler = creerTransportConsoles({ resoudre: async () => [{ address, family: 4 }], https: () => assert.fail('aucune connexion') });
    await assert.rejects(appeler('https://m.np.playstation.com/api/trophy'), /Destination de service refusée/, address);
  }
});

test('la connexion utilise l’adresse vérifiée et rend le corps borné par le lecteur', async () => {
  const journal = [];
  const appeler = creerTransportConsoles({ resoudre: PUBLIQUE, https: faux({ corps: [Buffer.from('{"ok":true}')], entetes: { 'content-type': 'application/json' } }, journal) });
  const r = await lireOctetsNatifs(new URL('https://titlehub.xboxlive.com/users/me'), { headers: { Authorization: 'jeton-fictif' } },
    { appeler, types: ['application/json'], limite: 64 });
  assert.equal(r.octets.toString(), '{"ok":true}');
  assert.equal(journal[0].options.rejectUnauthorized, true);
  journal[0].options.lookup('titlehub.xboxlive.com', { all: true }, (e, a) => assert.deepEqual(a, [{ address: '8.8.8.8', family: 4 }]));
  const gros = creerTransportConsoles({ resoudre: PUBLIQUE, https: faux({ corps: [Buffer.alloc(65)], entetes: { 'content-type': 'application/json' } }) });
  await assert.rejects(lireOctetsNatifs(new URL('https://titlehub.xboxlive.com/'), {}, { appeler: gros, types: ['application/json'], limite: 64 }), /trop volumineuse/);
});

test('une redirection n’est jamais suivie : lue seulement quand l’appelant la demande', async () => {
  const journal = [];
  const redirection = { statut: 302, entetes: { location: 'com.scee.psxandroid.scecompcall://redirect/?code=fictif' } };
  const appeler = creerTransportConsoles({ resoudre: PUBLIQUE, https: faux(redirection, journal) });
  const lue = await lireOctetsNatifs(new URL('https://ca.account.sony.com/api/authz/v3/oauth/authorize'), {}, { appeler, types: [], statuts: [302] });
  assert.equal(lue.statut, 302);
  assert.match(lue.headers.get('location'), /code=fictif/);
  await assert.rejects(lireOctetsNatifs(new URL('https://m.np.playstation.com/api'), {}, { appeler, types: ['application/json'] }), /Service indisponible/);
  await assert.rejects(appeler('https://account-link.nabucasa.com/refresh_token/xbox', { redirect: 'error' }), /Réponse invalide/);
  assert.deepEqual(journal.map((j) => new URL(j.url).hostname), ['ca.account.sony.com', 'm.np.playstation.com', 'account-link.nabucasa.com'],
    'une seule requête par appel, aucune vers la cible de redirection');
});
