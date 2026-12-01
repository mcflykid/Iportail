import assert from 'node:assert/strict';
import test from 'node:test';
import { creerLecteurFreeboxNatif } from '../../../server/prive/sources/freebox-native.js';

test('le DHCP sépare les réservations et les baux actifs et projette les dates fournies', async () => {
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
    if (chemin === 'dhcp/config/') return reponse({ enabled: true });
    if (chemin === 'dhcp/static_lease/') return reponse([{ ip: '10.99.88.70', hostname: 'Terminal Azur' }]);
    if (chemin === 'dhcp/dynamic_lease/') return reponse([
      { ip: '10.99.88.20', hostname: 'Terminal Ambre', is_static: false, lease_remaining: 7200,
        assign_time: 1_800_000_000, refresh_time: 1_800_000_360, host: { host_type: 'laptop' } },
      { ip: '10.99.88.30', hostname: 'session-fictive', is_static: true, refresh_time: -1 },
    ]);
    return new Response(null, { status: 404 });
  });
  const { dhcp } = await lecteur.lire('details');
  assert.deepEqual(dhcp.baux, [
    { ip: '10.99.88.20', nom: 'Terminal Ambre', fixe: false, type: 'laptop', restant: 7200, attribution: 1_800_000_000, actualisation: 1_800_000_360 },
    { ip: '10.99.88.30', fixe: true },
  ]);
  assert.deepEqual(dhcp.reservations, [{ ip: '10.99.88.70', nom: 'Terminal Azur', fixe: true }]);
  assert.ok(requetes.includes('dhcp/dynamic_lease/'));
  assert.doesNotMatch(JSON.stringify(dhcp), /session-fictive|jeton-fictif/);
});
