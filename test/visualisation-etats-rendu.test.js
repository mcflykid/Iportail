// Visualisation, famille 3 (choix du propriétaire, 1er décembre 2026 : idée 7 de la planche).
// Santé des conteneurs, services surveillés et sauvegardes, RAID du Synology : chaque état porte une forme (✓ ! ×) ET un mot,
// la couleur ne vient qu’en plus. Si tout va bien, un seul résumé ; sinon, seulement les éléments en défaut.
// Relevés fictifs servis à la place du serveur, dans une situation dégradée puis saine ; aucune donnée inventée par le widget.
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

const conteneur = (nom, etat, sante, redemarrages = 0) => ({ nom, etat, sante, redemarrages, age: 86_400 * 3 });
const service = (nom, disponible) => ({ nom, disponible, disponibilite24h: disponible ? 100 : 62.5, date: 1_764_590_400_000,
  historique: [{ date: 1_764_590_400_000, reussites: disponible ? 4 : 1, observations: 4 }], disponibilite7j: 98, observations7j: 600, observations24h: 96 });
const sauvegarde = (nom, ancienne) => ({ nom, ancienne, date: 1_764_500_000_000, ageMs: ancienne ? 9 * 86_400_000 : 3_600_000, seuilJours: 2, observe: 1_764_590_400_000 });
const DOCKER = { demo: false, elements: [{ ...conteneur('deunhealth', 'running', 'healthy'), cpu: 1.5, memoire: 16_000_000, rx: 1000, tx: 2000 }] };
const SITUATIONS = {
  degradee: {
    '/admin/api/prive/conteneurs': DOCKER,
    '/admin/api/prive/conteneurs-resume': { elements: [conteneur('portail', 'running', 'sain'), conteneur('plex', 'running', 'aucune'),
      conteneur('radarr', 'exited', 'aucune'), conteneur('bazarr', 'running', 'defaillant'), conteneur('sonarr', 'running', 'sain', 4),
      conteneur('kavita', 'running', 'sain')] },
    '/admin/api/prive/services-supervises': { services: [service('Portail', true), service('Plex', false)], sauvegardes: [sauvegarde('Coffre', true)] },
    '/admin/api/prive/serveur/synology': { demo: false, mesures: [{ libelle: 'Processeur', valeur: 12, unite: '%' }, { libelle: 'RAM', valeur: 40, unite: '%' },
      { libelle: 'RAID', valeur: 'Dégradé', etat: 'erreur' }],
      volumes: [{ position: 1, nom: 'Volume 1', total: 21e12, utilise: 10e12, libre: 11e12, etat: 'attention', raid: 'RAID 6' }] },
  },
  saine: {
    '/admin/api/prive/conteneurs': DOCKER,
    '/admin/api/prive/conteneurs-resume': { elements: [conteneur('portail', 'running', 'sain'), conteneur('plex', 'running', 'aucune'),
      conteneur('kavita', 'running', 'sain')] },
    '/admin/api/prive/services-supervises': { services: [service('Portail', true), service('Plex', true)], sauvegardes: [sauvegarde('Coffre', false)] },
    '/admin/api/prive/serveur/synology': { demo: false, mesures: [{ libelle: 'Processeur', valeur: 12, unite: '%' }, { libelle: 'RAM', valeur: 40, unite: '%' },
      { libelle: 'RAID', valeur: 'Normal', etat: 'ok' }],
      volumes: [{ position: 1, nom: 'Volume 1', total: 21e12, utilise: 10e12, libre: 11e12, etat: 'ok', raid: 'RAID 6' }] },
  },
};

const SANTE = { type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} };
const SERVICES = { type: 'prive-services', label: 'Services surveillés', config: {} };
const WIDGETS = [
  ['sante-petit', SANTE, 2, 2],
  ['sante-moyen', SANTE, 4, 2],
  ['sante-grand', SANTE, 4, 4],
  ['services-petit', SERVICES, 2, 2],
  ['services-moyen', SERVICES, 4, 2],
  ['conteneur', { type: 'prive-conteneur', label: 'Deunhealth', config: { conteneur: 'deunhealth' } }, 4, 2],
  ['volumes-moyen', { type: 'prive-appareil', label: 'Volumes', config: { appareil: 'synology', variante: 'synology-volumes' } }, 4, 2],
  ['resume-moyen', { type: 'prive-appareil', label: 'Résumé', config: { appareil: 'synology', variante: 'synology-resume' } }, 4, 2],
];

test('famille 3 : chaque état en forme + mot, un seul résumé quand tout va bien', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'visualisation-etats-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-famille-3') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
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
    const mesurer = async (situation, theme) => {
      // Page neuve par situation : aucun relevé déjà reçu ne se mélange à la situation suivante.
      await appeler('Page.navigate', { url: origine + '/temoin-famille-3' });
      await pause(100);
      for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
      await evaluer(`(() => { const reponses = ${JSON.stringify(SITUATIONS[situation])};
        window.fetch = async (url) => { const u = new URL(url, location.href); const r = reponses[u.pathname + u.search] ?? reponses[u.pathname];
          return r ? Response.json(r) : new Response('{}', { status: 404 }); }; })()`);
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const registre = performance.getEntriesByType('resource').find((e) => new URL(e.name).pathname === '/app/modules-apps.js');
        (await import(registre.name)).definirModules(['synology']);
        const grille = document.querySelector('#grille');
        for (const [id, w, l, h] of ${JSON.stringify(WIDGETS)}) {
          const n = fabriquerWidget({ ...w }, { w: l, h, rafraichir: false });
          const largeur = id === 'sante-petit' ? 132 : l === 2 ? 172 : 364;
          n.dataset.test = id; n.style.inlineSize = largeur + 'px'; n.style.blockSize = (h === 2 ? 172 : 364) + 'px';
          grille.append(n);
        }
      })()`);
      await pause(900);
      return evaluer(`(() => Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => {
        const visibles = (sel) => [...n.querySelectorAll(sel)].filter((x) => x.getClientRects().length && !x.closest('[hidden]'));
        return [n.dataset.test, {
          mesuresDocker: n.querySelector('.mesures-conteneur')?.textContent ?? '',
          actionsDetails: n.querySelectorAll('button[aria-haspopup="dialog"], [role="button"][aria-haspopup="dialog"]').length,
          etats: visibles('.viz-etat').map((x) => x.textContent.trim()),
          heros: visibles('.viz-heros-valeur').map((x) => x.textContent.trim()),
          herosTronques: visibles('.sante-contenu .viz-heros-valeur')
            .filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent),
          herosCentre: visibles('.sante-contenu .viz-heros-valeur').every(x => {
            const chiffre = x.getBoundingClientRect();
            const carte = n.getBoundingClientRect();
            return Math.abs((carte.left + carte.right - chiffre.left - chiffre.right) / 2) <= 1
              && Math.abs((carte.top + carte.bottom - chiffre.top - chiffre.bottom) / 2) <= 1;
          }),
          libellesHeros: visibles('.sante-contenu .viz-heros-libelle').map(x => x.textContent.trim()),
          // Une valeur d’état écrite sans forme (ancienne grille de mesures « RAID : Dégradé », texte « Indisponible » seul).
          sansForme: visibles('dd, small, .suivi-services-etat, .sante-message').map((x) => x.textContent.trim())
            .filter((t) => /^(Normal|Dégradé|Reconstruction|Indisponible|Disponible|Arrêté|Défaillant|Tout est en service)$/.test(t)),
          tronques: visibles('.viz-etat > span, .viz-heros-valeur').filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.trim()),
          deborde: [...n.querySelectorAll('*')].filter((x) => x.getClientRects().length && !x.closest('.sr-only, [hidden]')
            && (x.getBoundingClientRect().bottom > n.getBoundingClientRect().bottom + 1 || x.getBoundingClientRect().right > n.getBoundingClientRect().right + 1))
            .map((x) => x.className?.baseVal ?? x.className).slice(0, 3),
        }];
      })))()`);
    };
    for (const theme of ['clair', 'sombre']) {
      const ou = (id, s) => `${id} (${s}, ${theme})`;
      const d = await mesurer('degradee', theme);
      assert.deepEqual(d['sante-petit'].heros, ['3 / 6'], 'Les conteneurs à surveiller réduisent tous le compteur');
      assert.deepEqual(d['sante-petit'].etats, []);
      assert.deepEqual(d['sante-petit'].libellesHeros, []);
      assert.equal(d['sante-petit'].herosCentre, true);
      assert.deepEqual(d['sante-petit'].herosTronques, []);
      assert.deepEqual(d['sante-moyen'].etats, ['×radarr · Arrêté', '×bazarr · Défaillant', '!sonarr · Redémarrages répétés'],
        `${ou('sante-moyen', 'dégradée')} : seulement les conteneurs en défaut ${JSON.stringify(d['sante-moyen'])}`);
      assert.equal(d['sante-grand'].etats.length, 6, `${ou('sante-grand', 'dégradée')} : chaque conteneur porte sa forme`);
      assert.ok(d['sante-grand'].etats.includes('✓portail · Sain') && d['sante-grand'].etats.includes('×radarr · Arrêté'));
      assert.match(d.conteneur.mesuresDocker, /CPU.*1,5 %.*RAM/, 'mesures Docker conservées hors démonstration');
      assert.equal(d.conteneur.actionsDetails, 0, 'le titre Docker n’ouvre aucune fiche hors démonstration');
      // Services surveillés et sauvegardes.
      assert.deepEqual(d['services-moyen'].etats, ['×1 / 2 disponibles', '!Coffre · sauvegarde ancienne', '×Plex · Indisponible'],
        `${ou('services-moyen', 'dégradée')} : bilan, sauvegarde et service en défaut ${JSON.stringify(d['services-moyen'])}`);
      assert.deepEqual(d['services-petit'].etats, ['×1 / 2 disponibles'], `${ou('services-petit', 'dégradée')} : bilan en forme + mot`);
      // RAID du Synology.
      for (const id of ['volumes-moyen', 'resume-moyen']) {
        assert.ok(d[id].etats.includes('×RAID dégradé'), `${ou(id, 'dégradée')} : RAID en forme + mot ${JSON.stringify(d[id])}`);
      }
      const s = await mesurer('saine', theme);
      assert.deepEqual(s['sante-petit'].heros, ['3 / 3']);
      assert.deepEqual(s['sante-petit'].etats, []);
      assert.deepEqual(s['sante-petit'].libellesHeros, []);
      assert.equal(s['sante-petit'].herosCentre, true);
      assert.deepEqual(s['sante-moyen'].etats, ['✓Tout est en service'], `${ou('sante-moyen', 'saine')} : un seul résumé ${JSON.stringify(s['sante-moyen'])}`);
      assert.deepEqual(s['services-moyen'].etats, ['✓Tout est disponible · 2 services'], `${ou('services-moyen', 'saine')} : un seul résumé ${JSON.stringify(s['services-moyen'])}`);
      assert.deepEqual(s['services-petit'].etats, ['✓Aucune panne'], `${ou('services-petit', 'saine')} : un seul résumé`);
      for (const id of ['volumes-moyen', 'resume-moyen']) assert.ok(s[id].etats.includes('✓RAID normal'), `${ou(id, 'saine')} : RAID normal ${JSON.stringify(s[id])}`);
      for (const [situation, m] of [['dégradée', d], ['saine', s]]) {
        for (const [id, r] of Object.entries(m)) {
          if (id.startsWith('sante-') || id.startsWith('services-')) {
            assert.equal(r.actionsDetails, 0, `${ou(id, situation)} : aucun lanceur de fiche dans le widget`);
          }
          assert.deepEqual(r.sansForme, [], `${ou(id, situation)} : aucun état écrit sans sa forme`);
          assert.deepEqual(r.deborde, [], `${ou(id, situation)} : rien ne déborde de la carte`);
          assert.deepEqual(r.tronques, [], `${ou(id, situation)} : états et chiffres entiers`);
        }
      }
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
