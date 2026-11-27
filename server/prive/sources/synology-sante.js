import { nombre } from '../../sources/commun.js';

export function cheminDsm(api, version, method, parametres = {}) {
  return '/webapi/entry.cgi?' + new URLSearchParams({ api, version, method, ...parametres });
}

export function lireDsmOptionnel(json, chemin, cache) {
  return Promise.resolve().then(() => json(chemin, cache))
    .then((r) => r?.success === true && r.data && typeof r.data === 'object' ? r.data : null)
    .catch(() => null);
}

export function mesureDsm(brut, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const valeur = nombre(brut);
  return Number.isFinite(valeur) && valeur >= min && valeur <= max ? valeur : null;
}

const TABLE_FAN = { quietfan: 'Silencieux', coolfan: 'Frais', fullfan: 'Pleine vitesse', lowpowerfan: 'Économie' };
const SECURITE = { safe: 'Sain', danger: 'Danger', info: 'Information', outOfDate: 'Analyse ancienne',
  risk: 'Risque', warning: 'Avertissement' };
const SEVERITES = { danger: 'Critiques', risk: 'Risques', warning: 'Avertiss.', info: 'Infos' };
const libelleConnu = (table, cle) => typeof cle === 'string' && Object.hasOwn(table, cle) ? table[cle] : null;
const liste = (x, limite) => Array.isArray(x) ? x.slice(0, limite) : [];

export async function lireMiseAJourDsm(json) {
  const lire = (version) => Promise.resolve()
    .then(() => json(cheminDsm('SYNO.Core.Upgrade.Server', version, 'check'), 15 * 60_000)).catch(() => null);
  let rep = await lire(2);
  if (rep?.error?.code === 104) rep = await lire(4);
  if (rep?.error?.code === 104) rep = await lire(1);
  const r = rep?.success === true ? rep.data : null;
  const maj = r?.update ?? r;
  if (typeof maj?.available !== 'boolean') return null;
  const version = typeof maj.version === 'string' && /^(?:DSM )?\d{1,2}\.\d{1,2}(?:\.\d{1,2})?(?:-\d{4,6})?(?:(?: Update |-)\d{1,3})?$/.test(maj.version)
    ? maj.version : null;
  return { disponible: maj.available, version };
}

export async function lireAttributsSmart(json, disque) {
  const brut = disque.device ?? disque.id;
  const chemin = typeof brut === 'string' && /^(?:\/dev\/)?(?:sd[a-h]|sata[1-8])$/.test(brut)
    ? '/dev/' + brut.replace(/^\/dev\//, '') : null;
  const info = chemin ? await lireDsmOptionnel(json, cheminDsm('SYNO.Storage.CGI.Smart', 1, 'get_smart_info', { device: chemin }), 60_000) : null;
  const attributs = liste(info?.smartInfo ?? info?.smart_info ?? info?.attributes, 64);
  const attribut = (id) => {
    const ligne = attributs.find((a) => mesureDsm(a?.id ?? a?.attribute_id) === id);
    return mesureDsm(ligne?.raw ?? ligne?.raw_value);
  };
  return {
    temperature: mesureDsm(disque.temp ?? disque.temperature, 0, 100) ?? mesureDsm(attribut(194), 0, 100),
    heures: mesureDsm(info?.power_on_hours ?? disque.power_on_hours) ?? attribut(9),
    secteursRealloues: mesureDsm(info?.reallocated_sector_count ?? disque.reallocated_sector_count) ?? attribut(5),
    // Les attributs ATA d’usure sont propres au fabricant. Seul un pourcentage explicite est retenu.
    vieRestante: mesureDsm(info?.remain_life ?? disque.remain_life, 0, 100),
  };
}

export async function lireComplementsDsm(json) {
  const [securite, ventilation, maj] = await Promise.all([
    lireDsmOptionnel(json, cheminDsm('SYNO.Core.SecurityScan.Status', 1, 'system_get')),
    lireDsmOptionnel(json, cheminDsm('SYNO.Core.Hardware.FanSpeed', 1, 'get')),
    lireMiseAJourDsm(json),
  ]);
  return { securite, ventilation, maj };
}

// Les libellés visibles proviennent exclusivement de constantes ou de noms d’interfaces bornés.
export function sectionsSanteDsm({ securite, ventilation, maj }, systeme, usage, ligne) {
  const alertes = new Map();
  for (const categorie of Object.values(securite?.items ?? {}).slice(0, 32)) {
    for (const [niveau, libelle] of Object.entries(SEVERITES)) {
      const quantite = mesureDsm(categorie?.fail?.[niveau], 0, 10_000);
      if (quantite !== null) alertes.set(libelle, (alertes.get(libelle) ?? 0) + quantite);
    }
  }
  const total = mesureDsm(securite?.alert_count) ?? (alertes.size ? [...alertes.values()].reduce((a, b) => a + b, 0) : null);
  const mode = libelleConnu(TABLE_FAN, ventilation?.dual_fan_speed ?? ventilation?.fan_speed ?? systeme?.fan_speed);
  const ventilateurs = liste(ventilation?.fans ?? systeme?.fans, 8).map((f, i) =>
    ligne('Ventilo ' + (i + 1), mesureDsm(f?.rpm ?? f?.speed, 0, 30_000), 'tr/min'));
  const interfaces = liste(usage?.network, 16).filter((n) =>
    typeof n?.device === 'string' && /^(?:eth|bond|enp|lan|ovs_eth|wlan)\d{1,3}$/.test(n.device));
  return [
    { titre: 'Système', mesures: [ligne('Temp. CPU', mesureDsm(systeme?.cpu_temp, -40, 150), '°C'),
      ligne('Boîtier', mesureDsm(systeme?.case_temp, -40, 150), '°C'), ligne('Mode', mode), ...ventilateurs] },
    { titre: 'Conseiller de sécurité', mesures: [ligne('État', libelleConnu(SECURITE, securite?.sysStatus)),
      ligne('Score', mesureDsm(securite?.score, 0, 100), '%'), ligne('Alertes', total),
      ...[...alertes].map(([libelle, quantite]) => ligne(libelle, quantite))] },
    ...interfaces.map((n) => ({ titre: 'Réseau ' + n.device, mesures: [
      ligne('Réception', mesureDsm(n.rx), 'o/s'), ligne('Émission', mesureDsm(n.tx), 'o/s')] })),
    { titre: 'Mises à jour DSM', mesures: [ligne('État', maj ? maj.disponible ? 'Disponible' : 'À jour' : null),
      ligne('Version', maj?.disponible ? maj.version : null)] },
  ];
}
