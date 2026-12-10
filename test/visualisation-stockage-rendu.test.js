// Visualisation, famille 2 (choix du propriétaire, 1er décembre 2026 : idées 2 et 3 de la planche).
// Volumes du Synology, disque de la Freebox et encres de l’imprimante HP : une barre de capacité fine du socle par ratio,
// le chiffre exact en texte, et la couleur d’état avec son mot au-delà d’un seuil (encres : en dessous d’un seuil).
// Relevés fictifs servis à la place du serveur ; aucune donnée inventée par le widget.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

const FICTIF = `(() => {
  const reponses = {
    '/admin/api/prive/serveur/synology': { demo: false, mesures: [{ libelle: 'RAID', valeur: 'Normal' }],
      volumes: [{ position: 1, nom: 'Volume 1', total: 21e12, utilise: 19.32e12, libre: 1.68e12, etat: 'ok', raid: 'RAID 6' },
        { position: 2, total: 4e12, utilise: 1.6e12, libre: 2.4e12, etat: 'ok', raid: 'RAID 1' },
        // Volume en panne dont DSM ne donne plus les tailles : il doit rester affiché, avec son état.
        { position: 3, etat: 'erreur', total: null, utilise: null, libre: null, raid: 'RAID 1' }] },
    '/admin/api/prive/serveur/freebox': { demo: false, mesures: [{ libelle: 'Manqués', valeur: 2 }],
      sections: [{ titre: 'Disque', mesures: [{ libelle: 'Libre', valeur: 36, unite: '%' }, { libelle: 'Libre (o)', valeur: 720e9, unite: 'o' },
        { libelle: 'Temp. HDD', valeur: 38, unite: '°C' }] }] },
    '/admin/api/prive/service/imprimante': { demo: false, valeurs: [{ libelle: 'État', valeur: 'Prête' }, { libelle: 'Encre N.', valeur: 12 },
      { libelle: 'Encre coul', valeur: 64 }, { libelle: 'Impressions', valeur: 1520 }, { libelle: 'Connexion', valeur: 'Wi-Fi' }] },
  };
  window.fetch = async (url) => { const u = new URL(url, location.href); const r = reponses[u.pathname + u.search] ?? reponses[u.pathname];
    return r ? Response.json(r) : new Response('{}', { status: 404 }); };
})()`;

const VOLUMES = { type: 'prive-appareil', label: 'Volumes', config: { appareil: 'synology', variante: 'synology-volumes' } };
const STOCKAGE = { type: 'prive-appareil', label: 'Stockage et appels', config: { appareil: 'freebox', variante: 'freebox-stockage' } };
const HP = { type: 'prive-appareil', label: 'Imprimante', config: { appareil: 'imprimante' } };
const WIDGETS = [
  ['volumes-moyen', VOLUMES, 4, 2],
  ['volumes-grand', VOLUMES, 4, 4],
  ['stockage-petit', STOCKAGE, 2, 2],
  ['stockage-moyen', STOCKAGE, 4, 2],
  ['hp-petit', HP, 2, 2],
  ['hp-moyen', HP, 4, 2],
  ['hp-service', { type: 'prive-conteneur', label: 'Imprimante', config: { service: 'imprimante' } }, 4, 2],
];

test('famille 2 : une barre de capacité du socle par ratio, niveau nommé, sans défilement', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'visualisation-stockage-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-famille-2') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="pret session-ouverte"><main id="pages"><div id="grille" style="display:flex;flex-wrap:wrap;gap:12px;padding:12px"></div></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1400, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/temoin-famille-2' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(FICTIF);
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const registre = performance.getEntriesByType('resource').find((e) => new URL(e.name).pathname === '/app/modules-apps.js');
        (await import(registre.name)).definirModules(['freebox', 'synology']);
        const grille = document.querySelector('#grille'); grille.replaceChildren();
        for (const [id, w, l, h] of ${JSON.stringify(WIDGETS)}) {
          const n = fabriquerWidget({ ...w }, { w: l, h, rafraichir: false });
          n.dataset.test = id; n.style.inlineSize = (l === 2 ? 172 : 364) + 'px'; n.style.blockSize = (h === 2 ? 172 : 364) + 'px';
          grille.append(n);
        }
      })()`);
      await pause(800);
      const m = await evaluer(`(() => Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => {
        const visibles = (sel) => [...n.querySelectorAll(sel)].filter((x) => x.getClientRects().length);
        return [n.dataset.test, {
          barres: visibles('.viz-capacite[role="meter"]').map((x) => ({ v: Number(x.getAttribute('aria-valuenow')), nom: x.getAttribute('aria-label'),
            niveau: x.dataset.niveau, largeur: Math.round(x.getBoundingClientRect().width), remplie: getComputedStyle(x.firstElementChild).backgroundColor, piste: getComputedStyle(x).backgroundColor })),
          texte: n.innerText.replace(/\\s+/g, ' '),
          etats: visibles('.viz-etat').map((x) => x.textContent.trim()),
          formes: visibles('.viz-forme').map((x) => x.textContent.trim()),
          anciennes: visibles('.serveur-anneau, .serveur-volume meter, progress, .cartouche-jauge, .hp-widget-inconnue').length,
          tronques: visibles('.viz-nom, .viz-texte, .viz-heros-valeur').filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.trim()),
          deborde: [...n.querySelectorAll('*')].filter((x) => x.getClientRects().length && x.getBoundingClientRect().bottom > n.getBoundingClientRect().bottom + 1
            && !x.closest('.sr-only, [hidden]')).map((x) => x.className?.baseVal ?? x.className).slice(0, 3),
        }];
      })))()`);
      const ou = (id) => `${id} (${theme})`;
      for (const id of ['volumes-moyen', 'volumes-grand']) {
        const r = m[id];
        assert.deepEqual(r.barres.map((b) => b.v), [92, 40], `${ou(id)} : une barre par volume ${JSON.stringify(r)}`);
        assert.equal(r.barres[0].niveau, 'critique', `${ou(id)} : au-delà de 90 %, couleur d’état`);
        assert.match(r.barres[0].nom, /Volume 1.*92 %.*critique/, `${ou(id)} : niveau dit dans le nom accessible`);
        assert.equal(r.barres[1].niveau, 'normal');
        assert.match(r.texte, /Volume 1.*92 %/, `${ou(id)} : nom et pourcentage écrits`);
        assert.match(r.texte, /Volume 2.*40 %/);
        assert.ok(r.etats.some((e) => /^×Volume 3.*En défaut/.test(e)), `${ou(id)} : volume sans taille toujours affiché, état en forme + mot ${JSON.stringify(r.etats)}`);
      }
      assert.match(m['volumes-grand'].texte, /19,32 To utilisés sur 21 To · 1,68 To libres/, `${ou('volumes-grand')} : valeurs exactes au grand format`);
      assert.match(m['volumes-grand'].texte, /RAID 6/, `${ou('volumes-grand')} : le RAID reste au grand format`);
      for (const id of ['stockage-petit', 'stockage-moyen']) {
        assert.deepEqual(m[id].barres.map((b) => b.v), [64], `${ou(id)} : occupation du disque en barre ${JSON.stringify(m[id])}`);
        assert.match(m[id].barres[0].nom, /Disque.*64 %/);
        assert.match(m[id].texte, /36 % libres/, `${ou(id)} : espace libre écrit`);
      }
      for (const id of ['hp-petit', 'hp-moyen', 'hp-service']) {
        const r = m[id];
        assert.deepEqual(r.barres.map((b) => b.v), [12, 64], `${ou(id)} : une barre par cartouche ${JSON.stringify(r)}`);
        assert.equal(r.barres[0].niveau, 'attention', `${ou(id)} : encre basse (15 % ou moins) à surveiller`);
        assert.match(r.barres[0].nom, /noir.*12 %.*à surveiller/i, `${ou(id)} : niveau dit dans le nom accessible`);
        assert.equal(r.barres[1].niveau, 'normal');
        assert.notEqual(r.barres[0].remplie, r.barres[1].remplie, `${ou(id)} : encre basse dans la couleur d’état`);
        assert.deepEqual(r.formes, ['!'], `${ou(id)} : encre basse signalée aussi par une forme, pas seulement par la couleur`);
        assert.match(r.texte, /12 %/);
        assert.match(r.texte, /64 %/);
      }
      for (const [id, r] of Object.entries(m)) {
        assert.equal(r.anciennes, 0, `${ou(id)} : plus d’anneau ni de jauge maison`);
        assert.ok(r.barres.every((b) => b.remplie !== b.piste), `${ou(id)} : remplissage distinct de la piste`);
        assert.ok(r.barres.every((b) => b.largeur >= 48), `${ou(id)} : barre lisible, jamais écrasée ${JSON.stringify(r.barres)}`);
        assert.deepEqual(r.deborde, [], `${ou(id)} : rien ne déborde de la carte`);
        assert.deepEqual(r.tronques, [], `${ou(id)} : noms et chiffres entiers`);
      }
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
