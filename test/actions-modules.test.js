import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lireInterface } from '../server/prive/interfaces-modules.js';
import { definirInterfacesModules, definirModules, executerActionModule } from '../web/public/modules-apps.js';
import { etatInitialCameraAtelier } from '../modules/maison/portail/etat-camera-atelier.js';

test('les actions de module sont des contributions déclarées, bornées et réservées aux modules autorisés', (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'actions-modules-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  mkdirSync(join(dossier, 'portail'));
  writeFileSync(join(dossier, 'portail/atelier3d.js'), 'export const actions = {};');
  const meta = { id: 'atelier3d', permissions: ['actions-modules'], interface: {
    script: 'atelier3d.js', actions: { cameraMaison: ['maison'] },
  } };
  assert.deepEqual(lireInterface(meta, dossier).interface.actions, { cameraMaison: ['maison'] });
  assert.throws(() => lireInterface({ ...meta, permissions: [] }, dossier));
  assert.throws(() => lireInterface({ ...meta, interface: { ...meta.interface, actions: { cameraMaison: ['invalide/..'] } } }, dossier));
  assert.throws(() => lireInterface({ ...meta, interface: { ...meta.interface, actions: { 'ouvrir-camera': ['maison'] } } }, dossier));
  assert.throws(() => lireInterface({ ...meta, interface: { ...meta.interface, actions: { cameraMaison: ['maison', 'maison'] } } }, dossier));
});

test('la porte d’action refuse un module inactif, une action non déclarée et un contexte non autorisé', async (t) => {
  const ancienneClasse = globalThis.Element;
  globalThis.Element = class ElementFictif {};
  t.after(() => { if (ancienneClasse) globalThis.Element = ancienneClasse; else delete globalThis.Element; });
  definirModules(['maison']);
  definirInterfacesModules({
    atelier3d: { script: '/app/modules/atelier3d/atelier3d.js', actionsModules: true, actions: { cameraMaison: ['maison'] } },
    maison: { script: '/app/modules/maison/maison.js', actionsModules: true },
  });
  const source = new Element();
  const appel = (fournisseur, action, autorise = () => true) => executerActionModule(fournisseur, action,
    { appelant: 'maison', source, autorise });
  assert.equal(await appel('atelier3d', 'cameraMaison', () => false), null);
  assert.equal(await appel('inactif', 'cameraMaison'), null);
  assert.equal(await appel('atelier3d', 'actionInconnue'), null);
});

test('la tuile Maison décrit le repli sans action et revient à son état de chargement lors d’une reprise', () => {
  assert.deepEqual(etatInitialCameraAtelier(false), { texte: 'Visionneuse de caméra indisponible.', aideVisible: false });
  assert.deepEqual(etatInitialCameraAtelier(true), { texte: 'Vérification de l’état…', aideVisible: true });
});
