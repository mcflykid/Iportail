import assert from 'node:assert/strict';
import test from 'node:test';
import { creerLecteurFreeboxNatif } from '../../../server/prive/sources/freebox-native.js';

test('la Freebox projette les redirections, la DMZ et les règles actives UPnP en lecture seule', async () => {
  const reponse = result => Response.json({ success: true, result });
  const requetes = [];
  const lecteur = creerLecteurFreeboxNatif({
    FREEBOX_URL: 'http://127.0.0.1:8899', FREEBOX_APP_TOKEN: 'jeton-fictif',
  }, async (url, options) => {
    const chemin = url.pathname.slice('/api/v8/'.length);
    if (chemin === 'login/') return reponse({ challenge: 'essai' });
    if (chemin === 'login/session/') return reponse({ session_token: 'session-fictive' });
    requetes.push(chemin);
    assert.ok(options.method == null || options.method === 'GET');
    const donnees = {
      'fw/redir/': [{ enabled: false, ip_proto: 'tcp', lan_ip: '10.99.87.10', wan_port_start: 15441, wan_port_end: 15442,
        lan_port: 25441, src_ip: '198.51.100.45', comment: 'Service de démonstration' }],
      'fw/dmz/': { enabled: false, ip: '' },
      'upnpigd/config/': { enabled: true, version: 2 },
      'upnpigd/redir/': [
        { enabled: true, proto: 'udp', ext_port: 15443, int_port: 25443, int_ip: '10.99.87.11',
          ext_src_ip: '0.0.0.0', desc: 'session-fictive', remaining: 0 },
        { enabled: false, proto: 'udp', ext_port: 15444, int_port: 25444, int_ip: '10.99.87.12' },
      ],
    };
    return Object.hasOwn(donnees, chemin) ? reponse(donnees[chemin]) : new Response(null, { status: 404 });
  });
  const d = await lecteur.lire('details');
  assert.deepEqual(d.redirections, [{ destination: '10.99.87.10', debut: 15441, fin: 15442, local: 25441,
    protocole: 'TCP', active: false, source: '198.51.100.45', commentaire: 'Service de démonstration' }]);
  assert.deepEqual(d.dmz, { actif: false });
  assert.deepEqual(d.upnp, { actif: true, version: 2, regles: [{ destination: '10.99.87.11', externe: 15443,
    local: 25443, protocole: 'UDP', source: '0.0.0.0', restant: 0 }] });
  assert.doesNotMatch(JSON.stringify(d), /session-fictive|jeton-fictif/);
  assert.ok(requetes.includes('upnpigd/redir/'));
});
