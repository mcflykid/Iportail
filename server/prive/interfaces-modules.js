// Les chemins servis viennent du code livré. Une déclaration ne traverse ni dossier ni lien symbolique.
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

const nomFichier = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,90}$/;
const image = /\.(?:png|webp|jpg)$/;
const nomAction = /^[a-z][a-zA-Z0-9]{0,39}$/;
const nomModule = /^[a-z][a-z0-9-]{0,47}$/;

function actionsDeclarees(actions, permissions) {
  if (actions === undefined) return {};
  if (!permissions?.includes('actions-modules') || !actions || typeof actions !== 'object' || Array.isArray(actions)) throw new Error();
  const entrees = Object.entries(actions);
  if (entrees.length > 8) throw new Error();
  return Object.fromEntries(entrees.map(([nom, appelants]) => {
    if (!nomAction.test(nom) || !Array.isArray(appelants) || !appelants.length || appelants.length > 8
      || new Set(appelants).size !== appelants.length || !appelants.every(id => nomModule.test(id))) throw new Error();
    return [nom, [...appelants]];
  }));
}

export function lireInterface(meta, dossier) {
  const portail = join(dossier, 'portail');
  const fichier = (nom, extension) => {
    if (typeof nom !== 'string' || !nomFichier.test(nom) || !extension.test(nom)
      || !lstatSync(portail).isDirectory() || !lstatSync(join(portail, nom)).isFile()) throw new Error();
    return nom;
  };
  const ressources = meta.ressources ?? [];
  if (!Array.isArray(ressources) || ressources.length > 16 || new Set(ressources).size !== ressources.length) throw new Error();
  for (const nom of ressources) fichier(nom, image);
  if (meta.cacheInterface !== undefined && meta.cacheInterface !== 'no-store') throw new Error();
  const options = { ressources, cacheInterface: meta.cacheInterface };
  const ui = meta.interface;
  if (ui === undefined) return options;
  if (!ui || typeof ui !== 'object' || Array.isArray(ui) || !Object.keys(ui).every(k => ['script', 'feuille', 'icone', 'pastille', 'actions'].includes(k))) throw new Error();
  if (ui.pastille !== undefined && typeof ui.pastille !== 'boolean') throw new Error();
  const script = fichier(ui.script ?? meta.id + '.js', /\.js$/);
  let feuille = ui.feuille;
  if (feuille === undefined && lstatSync(join(portail, meta.id + '.css'), { throwIfNoEntry: false })) feuille = meta.id + '.css';
  if (feuille !== undefined) fichier(feuille, /\.css$/);
  if (ui.icone !== undefined && !ressources.includes(ui.icone)) throw new Error();
  const url = nom => '/app/modules/' + meta.id + '/' + nom;
  const actions = actionsDeclarees(ui.actions, meta.permissions);
  return { ...options, interface: { ...(ui.pastille && { pastille: true }), script: url(script), feuille: feuille ? url(feuille) : null,
    ...(ui.icone && { icone: url(ui.icone) }), ...(Object.keys(actions).length && { actions }) } };
}

export function interfacesDesModules(manifestes, ids) {
  return Object.fromEntries(ids.flatMap(id => {
    const m = manifestes.get(id);
    return m?.interface ? [[id, { ...m.interface, label: m.fiche.nom, publique: m.portee === 'publique', sessionReelle: m.sessionReelle,
      actionsModules: m.permissions?.includes('actions-modules') === true }]] : [];
  }));
}
