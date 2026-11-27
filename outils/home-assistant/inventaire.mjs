import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { adresseValide } from '../../server/catalogue/validation.js';
import { lireJsonNatif, lireOctetsNatifs } from '../../server/prive/sources/natif-http.js';
import { texteAppareil } from '../../server/prive/sources/appareils-riches.js';

async function lireJeton(env) {
  if (env.HOME_ASSISTANT_TOKEN || env.HOMEASSISTANT_TOKEN) return env.HOME_ASSISTANT_TOKEN || env.HOMEASSISTANT_TOKEN;
  const fichier = env.HOME_ASSISTANT_TOKEN_FILE;
  if (typeof fichier !== 'string' || !/^\/run\/secrets\/[A-Za-z0-9_.-]{1,100}$/.test(fichier) || fichier.endsWith('/..') || fichier.endsWith('/.')) return '';
  const fd = await open(fichier);
  try {
    if ((await fd.stat()).size > 8192) throw new Error();
    const tampon = Buffer.alloc(8193);
    const { bytesRead } = await fd.read(tampon, 0, tampon.length);
    if (bytesRead > 8192) throw new Error();
    return tampon.toString('utf8', 0, bytesRead).trim();
  } finally { await fd.close(); }
}

// Le modèle fixe consulte les registres côté Home Assistant. Les identifiants de registre ne sortent pas.
const MODELE_REGISTRES = `{% set entites = states | list %}
{%- if entites | count > 10000 -%}
  null
{%- else -%}
  [
  {%- for e in entites -%}
    {%- set entree = config_entry_id(e.entity_id) -%}
    {%- set appareil = device_attr(e.entity_id, 'name_by_user') or device_attr(e.entity_id, 'name') -%}
    {{- {'domaine': e.domain, 'nom': e.attributes.get('friendly_name'),
         'piece': area_name(e.entity_id), 'appareil': appareil,
         'integration': config_entry_attr(entree, 'domain') if entree else none} | to_json -}}
    {%- if not loop.last %},{% endif -%}
  {%- endfor -%}
  ]
{%- endif -%}`;

export async function inventorierHomeAssistant(env = process.env, { registres = false } = {}) {
  try {
    const adresse = env.HOME_ASSISTANT_URL || env.HOMEASSISTANT_URL;
    const jeton = await lireJeton(env);
    if (!adresseValide(adresse) || !jeton || jeton.length > 8192 || /\s/.test(jeton)) throw new Error();
    const url = new URL(adresse);
    url.pathname = url.pathname.replace(/\/$/, '') + (registres ? '/api/template' : '/api/states');
    const headers = { Authorization: 'Bearer ' + jeton };
    const limite = 1024 * 1024;
    let lignes;
    if (registres) {
      const reponse = await lireOctetsNatifs(url, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ template: MODELE_REGISTRES }),
      }, { limite, types: ['text/plain'] });
      lignes = JSON.parse(reponse.octets.toString('utf8'));
    } else {
      const etats = await lireJsonNatif(url, { headers }, { limite });
      if (!Array.isArray(etats) || etats.length > 10000) throw new Error();
      lignes = etats.map((e) => ({
        domaine: /^([a-z_]{1,32})\.[a-z0-9_]+$/.exec(e?.entity_id ?? '')?.[1],
        nom: e?.attributes?.friendly_name, piece: e?.attributes?.area_name,
        appareil: e?.attributes?.device_name, integration: e?.attributes?.integration,
      }));
    }
    if (!Array.isArray(lignes) || lignes.length > 10000) throw new Error();
    const propre = (v) => texteAppareil(v, [jeton, adresse]);
    return lignes.flatMap((ligne) => {
      const domaine = ligne?.domaine;
      if (typeof domaine !== 'string' || !/^[a-z_]{1,32}$/.test(domaine)) return [];
      return [{ domaine, nom: propre(ligne.nom), piece: propre(ligne.piece), appareil: propre(ligne.appareil),
        integration: propre(ligne.integration) }];
    }).sort((a, b) => a.domaine.localeCompare(b.domaine) || (a.nom ?? '').localeCompare(b.nom ?? '', 'fr'));
  } catch { throw new Error('Inventaire Home Assistant indisponible. Vérifiez les accès et la taille de la réponse.'); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await inventorierHomeAssistant(process.env, { registres: process.argv.includes('--registres') }), null, 2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
