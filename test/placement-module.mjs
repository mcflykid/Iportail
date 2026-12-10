import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { viaMemoire } from './maison-http-memoire.mjs';
import { creerApplication } from './serveur-fixture.mjs';

export async function verifierPlacementModule(t, id, temoin, { routes = [], widget, type = id, feuilleWidget = false } = {}) {
  const dossierDonnees = mkdtempSync(join(tmpdir(), `module-${id}-`));
  t.after(() => rmSync(dossierDonnees, { recursive: true, force: true }));
  let fichierDefaut;
  if (widget) {
    const d = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
    d.widgets[type] = widget;
    d.pages[0].elements.push({ type: 'widget', id: type, col: 0, lig: 10, w: 4, h: 2 });
    fichierDefaut = join(dossierDonnees, 'placement.json');
    writeFileSync(fichierDefaut, JSON.stringify(d));
  }
  const demarrer = (env) => creerApplication({ role: 'public', dossierDonnees, fichierDefaut, env, journal() {} });
  const disposition = async (app) => JSON.parse((await viaMemoire(app.publique, '/api/disposition')).corps);
  const actif = demarrer({});
  const avant = await disposition(actif);
  const { script, feuille } = avant.widgetsModules[type];
  assert.equal(avant.widgets[type].type, type);
  assert.equal(script, `/app/modules/${id}/widgets/${type}.js`);
  assert.equal(feuille, `/app/modules/${id}/${feuilleWidget ? 'widgets/' + type : id}.css`);
  const retire = demarrer({ MODULES_DESACTIVES: id });
  const apres = await disposition(retire);
  assert.ok(apres.modulesActifs.includes(temoin));
  assert.ok(!apres.modulesActifs.includes(id));
  assert.ok(!Object.hasOwn(apres.widgetsModules, type));
  for (const chemin of [script, feuille, ...routes]) {
    assert.equal((await viaMemoire(actif.publique, chemin)).statut, 200, chemin);
    assert.equal((await viaMemoire(retire.publique, chemin)).statut, 404, chemin);
  }
  const place = (app) => app.stockage.lire().pages.flatMap((page) => page.elements).filter((it) => it.type === 'widget' && it.id === type);
  assert.ok(place(actif).length);
  assert.deepEqual(place(retire), place(actif));
  assert.deepEqual(retire.stockage.lire().widgets[type], actif.stockage.lire().widgets[type]);
}

// Les témoins privés empruntent la disposition authentifiée avec les mêmes identifiants avant et après le retrait.
export async function verifierRetraitPrive(t, id, declaration, widget) {
  const dossier = mkdtempSync(join(tmpdir(), 'placement-prive-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const modele = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  const cle = 'temoin-placement';
  if (widget) {
    modele.widgets[cle] = { label: 'Exemple', ...widget };
    modele.pages.push({ id: 'temoin', prive: true, elements: [{ id: cle, type: 'widget', col: 0, lig: 0, w: 4, h: 2 }] });
  }
  const fichierDefaut = join(dossier, 'placement.json');
  writeFileSync(fichierDefaut, JSON.stringify(modele));
  const dossierDonnees = join(dossier, 'donnees');
  for (const actif of [true, false]) {
    const app = creerApplication({ modulesActifs: [id], dossierDonnees, fichierDefaut,
      env: { MODULES_DESACTIVES: actif ? '' : id, SUPERVISION_ACTIVE: '0' }, journal() {} });
    try {
      const headers = { cookie: app.auth.nomCookie + '=' + app.auth.creerSession().jeton };
      const rep = await viaMemoire(app.admin, '/admin/api/disposition', { headers });
      assert.equal(rep.statut, 200);
      const disposition = JSON.parse(rep.corps);
      assert.equal(disposition.modulesActifs.includes(id), actif);
      if (widget) {
        assert.deepEqual(disposition.widgets[cle], modele.widgets[cle]);
        assert.deepEqual(disposition.pages.find((p) => p.id === 'temoin').elements, modele.pages.at(-1).elements);
      }
      const ressources = [`/app/modules/${id}/${id}.js`];
      if (declaration) {
        const { module, script, feuille } = disposition.widgetsModules[declaration];
        assert.equal(module, id);
        assert.equal(script, `/app/modules/${id}/widgets/${declaration}.js`);
        ressources.push(script);
        if (feuille) ressources.push(feuille);
      }
      for (const chemin of ressources) {
        assert.equal((await viaMemoire(app.admin, chemin, { headers })).statut, actif ? 200 : 404, chemin);
        assert.equal((await viaMemoire(app.publique, chemin)).statut, 404, chemin);
      }
    } finally { await app.arreterModules(); }
  }
}
