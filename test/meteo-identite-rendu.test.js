// Identité de Météo (#930) : ouverture sur la synthèse, toutes les heures en rangées et détail consultable au défilement.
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
// Journée fictive la plus chargée : 24 heures, 7 jours, tous les détails et deux vigilances.
const METEO = { ville: 'Villefictive', temperature: 14, code: 2, jour: true, min: 9, max: 17, ressenti: 12,
  heures: Array.from({ length: 24 }, (_, i) => ({ h: (10 + i) % 24, code: [2, 3, 61, 1][i % 4], temperature: 14 - (i % 6), pluie: i % 5 ? 0 : 30 })),
  jours: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-0${i + 1}`, code: [2, 61, 3, 1, 71, 95, 0][i], min: 6 + (i % 3), max: 13 + (i % 4), pluie: i % 2 ? 40 : 0 })),
  details: { humidite: 72, vent: 18, rafales: 41, uv: 2, lever: '08:21', coucher: '16:56', pression: 1018 },
  vigilance: [{ niveau: 'orange', phenomene: 'Vent violent' }, { niveau: 'jaune', phenomene: 'Pluie-inondation' }], vigilanceLieu: 'Département fictif' };

test('Météo rend toutes les heures, puis permet de parcourir la fiche entière', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'meteo-identite-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-meteo') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><body><main id="pages"></main></body></html>');
    // ?sans-vigilance : vigilance non configurée, la vue affiche le lien vers la page officielle.
    if (req.url === '/api/meteo') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(
      sansVigilance ? { ...METEO, vigilance: undefined, code: 0 } : METEO));
    return gerer(req, res);
  });
  let navigateur, sansVigilance = false;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    // Attente de stabilité plutôt qu’une pause fixe : sous charge (suite en parallèle), l’ouverture animée et les polices
    // pouvaient dépasser 120 ms et fausser la mesure. Les animations en boucle sont ignorées ; l’attente est bornée.
    const stabiliser = () => evaluer(`(async () => {
      const d = document.querySelector('#meteo-detail');
      const finies = Promise.all([document.fonts.ready, ...(d?.getAnimations({ subtree: true }) ?? [])
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))]);
      await Promise.race([finies, new Promise((r) => setTimeout(r, 5000))]);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return true;
    })()`);
    // La fenêtre est retirée du document après son animation de fermeture : on attend ce retrait (borné à 3 s).
    const attendreFermeture = async () => {
      for (let i = 0; i < 100 && (await evaluer('Boolean(document.querySelector("#meteo-detail"))')); i++) await pause(30);
    };
    await appeler('Page.navigate', { url: origine + '/temoin-meteo' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    for (const [width, height] of [[820, 1180], [1180, 820], [1440, 900], [390, 844]]) for (const theme of ['clair', 'sombre']) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      await evaluer(`(async () => { const { ouvrirApp } = await import('/app/modules/meteo/meteo.js'); await ouvrirApp({ autorise: () => true }); })()`);
      for (let i = 0; i < 100 && !(await evaluer('document.querySelector("#meteo-detail")?.open')); i++) await pause(30);
      await stabiliser();
      const m = await evaluer(`(() => {
        const d = document.querySelector('#meteo-detail'), defile = d.querySelector('.md-defile');
        const heures = [...d.querySelectorAll('.md-heures > .md-heure')];
        const rangees = {}; for (const h of heures) { const y = Math.round(h.getBoundingClientRect().top); rangees[y] = (rangees[y] ?? 0) + 1; }
        const tronques = [...d.querySelectorAll('.md-heure > *')].filter((n) => n.scrollWidth > n.clientWidth + 1).length;
        const zone = defile.getBoundingClientRect();
        const visibles = [...d.querySelectorAll('.md-ville, .md-temp, .md-entete .md-ressenti, .md-entete .meteo-vigilance')]
          .every((n) => { const r = n.getBoundingClientRect(); return r.top >= zone.top - 1 && r.bottom <= zone.bottom + 1; });
        const premierTitre = defile.querySelector(':scope > .md-carte .md-titre').getBoundingClientRect();
        return { heures: heures.length, rangees: Object.values(rangees), tronques, visibles,
          horairesVisibles: premierTitre.top >= zone.top - 1 && premierTitre.bottom <= zone.bottom + 1,
          large: defile.scrollWidth - defile.clientWidth, accent: getComputedStyle(d).getPropertyValue('--accent').trim(),
          focus: getComputedStyle(d).getPropertyValue('--focus').trim(), bande: d.querySelector('.md-heures').clientWidth,
          cellule: heures[0] && Math.round(heures[0].getBoundingClientRect().height), maint: heures[0] && heures[0].querySelector('.md-h').scrollWidth };
      })()`);
      const ou = `${width}×${height} ${theme}`;
      assert.equal(m.heures, 24, `${ou} : les 24 heures sont visibles ${JSON.stringify(m)}`);
      assert.ok(Math.max(...m.rangees) - Math.min(...m.rangees) <= 1, `${ou} : rangées d’heures égales ${m.rangees}`);
      assert.equal(m.tronques, 0, `${ou} : aucune heure tronquée`);
      assert.ok(m.large <= 1, `${ou} : aucun débordement horizontal`);
      assert.ok(m.visibles, `${ou} : ville, température, ressenti et vigilances visibles à l’ouverture`);
      assert.ok(m.horairesVisibles, `${ou} : les horaires sont annoncés dès l’ouverture`);
      const pied = await evaluer(`(async () => {
        const d = document.querySelector('#meteo-detail'), zone = d.querySelector('.md-defile');
        zone.scrollTop = zone.scrollHeight;
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        const cadre = zone.getBoundingClientRect();
        const source = zone.querySelector(':scope > .md-source').getBoundingClientRect();
        const rappel = zone.querySelector('.md-rappel');
        const cartes = [...zone.querySelectorAll('.md-carte')];
        return { sourceVisible: source.top >= cadre.top - 1 && source.bottom <= cadre.bottom + 1,
          rappelVisible: getComputedStyle(rappel).visibility === 'visible',
          enteteDefilee: zone.scrollTop >= zone.querySelector('.md-entete').offsetHeight,
          coupes: cartes.filter((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)
            .map((n) => [n.querySelector('.md-titre').textContent, n.scrollWidth - n.clientWidth, n.scrollHeight - n.clientHeight]) };
      })()`);
      assert.ok(pied.sourceVisible, `${ou} : attribution atteignable`);
      assert.equal(pied.coupes.length, 0, `${ou} : aucune carte rognée (titre, débordement horizontal et vertical en px) ${JSON.stringify(pied.coupes)}`);
      assert.equal(pied.rappelVisible, pied.enteteDefilee, `${ou} : le rappel apparaît une fois l’en-tête défilé`);
      assert.equal(m.accent, '#a4d7ff', `${ou} : accent bleu ciel`);
      assert.equal(m.focus, '#a4d7ff', `${ou} : anneau de focus bleu ciel`);
      await evaluer('document.querySelector("#meteo-detail").close()');
      await attendreFermeture();
    }
    // Lien vers la vigilance officielle : couleur du texte et soulignement, lisible sur chaque ciel (même le plus clair).
    // Tablette peu haute : rien n’est rogné ; si le contenu dépasse, la vue défile (même sans vigilance).
    sansVigilance = true;
    for (const [width, height] of [[1180, 820], [820, 560]]) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluer(`(async () => { const { ouvrirApp } = await import('/app/modules/meteo/meteo.js'); await ouvrirApp({ autorise: () => true }); })()`);
      for (let i = 0; i < 100 && !(await evaluer('document.querySelector("#meteo-detail")?.open')); i++) await pause(30);
      await stabiliser();
      const v = await evaluer(`(() => {
        const d = document.querySelector('#meteo-detail'), defile = d.querySelector('.md-defile'), a = d.querySelector('.md-source a');
        const coupes = [...d.querySelectorAll('.md-jour, .md-bloc')].filter((n) => { const r = n.getBoundingClientRect(), c = n.parentElement.closest('.md-carte, .md-blocs').getBoundingClientRect();
          return r.bottom > c.bottom + 1; }).length;
        return { lien: a && getComputedStyle(a).color, texte: a && getComputedStyle(a.parentElement).color, souligne: a && getComputedStyle(a).textDecorationLine,
          coupes, deborde: defile.scrollHeight > defile.clientHeight + 1, defilement: getComputedStyle(defile).overflowY, jours: d.querySelectorAll('.md-jour').length };
      })()`);
      const ou = `${width}×${height} sans vigilance`;
      assert.equal(v.lien, v.texte, `${ou} : le lien garde la couleur du texte`);
      assert.match(v.souligne, /underline/, `${ou} : le lien est souligné`);
      assert.equal(v.jours, 7, `${ou} : sept jours`);
      assert.equal(v.coupes, 0, `${ou} : aucun jour ni carte rogné ${JSON.stringify(v)}`);
      if (v.deborde) assert.equal(v.defilement, 'auto', `${ou} : la vue défile quand le contenu dépasse`);
      await evaluer('document.querySelector("#meteo-detail").close()');
      await attendreFermeture();
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
