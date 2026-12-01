import { CERTIFICATS_MQTT, emballerMateriel } from '../../../server/prive/coffre-materiel-atelier3d.js';

export const secretProfilFictif = 'profil-fictif-transfert-mqtt';
export const materielMqttFictif = {
  v: 1,
  installeeLe: '2026-01-02T03:04:05.000Z',
  profil: emballerMateriel(Buffer.from(JSON.stringify({ app_secret: secretProfilFictif }))),
  mqtt: Object.fromEntries(Object.keys(CERTIFICATS_MQTT).map(nom =>
    [nom, emballerMateriel(Buffer.from('octets-mqtt-fictifs-' + nom))])),
};
