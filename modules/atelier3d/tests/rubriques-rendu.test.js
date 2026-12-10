// Rubriques de l’Atelier 3D sur un écran (issue #438, étape 4) : Parc, Historique et Réglages tiennent
// sans défilement sur iPad et sur bureau, en clair et en sombre, avec des pages pleines (20 fiches).
// Le téléphone peut défiler, sans débordement horizontal. Données fictives, aucune écriture.
// Chromium et WebKit avec Playwright, sinon Chromium seul (voir pilotes-moteurs.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { etatResume } from './donnees-resume.mjs';
import { imposerZoom, pilotesRendu } from './pilotes-moteurs.mjs';
const pilotes = await pilotesRendu();
// Colonnes attendues pour les fiches et les fichiers (une page Cloud de vingt éléments).
const COLONNES = { 'ipad-paysage': 4, 'ipad-portrait': 3, 'ipad-portrait-zoom1': 3, bureau: 4, telephone: 1 };
const RUBRIQUES = [['parc', 'Parc'], ['historique', 'Historique'], ['fichiers', 'Fichiers'], ['reglages', 'Réglages']];
const BASE = '/admin/api/prive/atelier3d/';
const ref = (i) => (i.toString(16).padStart(2, '0')).repeat(16);
const maintenant = Date.now();
const iso = (h) => new Date(maintenant - h * 3600_000).toISOString();
const NOMS = ['Support de casque', 'Boîte à vis', 'Clip de câble ×8', 'Pied de lampe', 'Crochet mural ×4', 'Cube de calibration', 'Porte-bobine', 'Engrenage 42 dents', 'Charnière', 'Coque de télécommande'];
const IMPRESSIONS = Array.from({ length: 20 }, (_, i) => ({ nom: NOMS[i % 10] + (i >= 10 ? ' v2' : '') + '.gcode',
  etat: ['terminee', 'terminee', 'arretee', 'echec'][i % 4], depart: iso(i * 7 + 2), minutes: 30 + i * 11, reference: ref(i + 1) }));
const FICHIERS = Array.from({ length: 20 }, (_, i) => ({ reference: ref(i + 40), nom: NOMS[i % 10] + (i >= 10 ? ' (PETG)' : '') + '.gcode',
  octets: 120_000 + i * 53_000, gcode_associe: true, apercu: i % 3 === 0, telechargeable: true, ajoute_le: iso(i * 5) }));
test('les rubriques de l’Atelier 3D tiennent sur un écran en tablette et sur bureau', { skip: !pilotes.length }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier3d-rubriques-'));
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  const [servir] = app.admin.listeners('request');
  app.admin.off('request', servir);
  app.admin.on('request', (req, res) => {
    const json = (s, c) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(c)); };
    if (req.url === '/api/meteo') return json(200, {});
    if (!req.url.startsWith(BASE)) return servir(req, res);
    if (!app.auth.session(req) || req.method !== 'GET') return json(403, {});
    const chemin = req.url.slice(BASE.length).split('?')[0];
    const etat = etatResume();
    etat.parc = { etat: 'disponible', total: 3, imprimantes: [
      { id: 'a'.repeat(32), nom: 'Kobra S1 · Atelier', etat: 'en_ligne', activite: 'impression', horodatage: iso(0) },
      { id: 'b'.repeat(32), nom: 'Kobra S1 · Garage', etat: 'hors_ligne', incident: true, horodatage: iso(3) },
      { id: 'c'.repeat(32), nom: 'Kobra 3 · Bureau', etat: 'en_ligne', activite: 'repos', horodatage: iso(0) }],
      evenements: [{ id: 'b'.repeat(32), type: 'hors_ligne', horodatage: iso(3) }, { id: 'c'.repeat(32), type: 'en_ligne', horodatage: iso(5) }] };
    etat.imprimantes = etat.parc.imprimantes.map(({ id, nom }) => ({ id, nom }));
    if (chemin === 'etat') return json(200, etat);
    if (chemin === 'certificats') return json(200, { installee_le: iso(24), en_cours: false });
    if (chemin === 'commandes/journal') return json(200, { journal: [] });
    if (chemin === 'historique') return json(200, { etat: 'disponible', suite: true, impressions: IMPRESSIONS });
    if (chemin === 'fichiers-cloud') return json(200, { etat: 'disponible', suite: true, quota: { utilise: 2_400_000_000, total: 8_000_000_000 },
      dossiers: [{ reference: ref(90), parent: 'racine', nom: 'Projets' }, { reference: ref(91), parent: 'racine', nom: 'Pièces de rechange' }], fichiers: FICHIERS });
    if (chemin.startsWith('entretien')) return json(200, { imprimante: 'a'.repeat(32), taches: [] });
    return json(404, {});
  });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => { await app.arreterModules?.(); await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); }); await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  const captures = process.env.ATELIER3D_CAPTURES; if (captures) await mkdir(captures, { recursive: true });
  // Un moteur après l’autre : un seul navigateur ouvert à la fois.
  for (const pilote of pilotes) await t.test(pilote.moteur, async () => {
    const navigateur = await pilote.ouvrir(origine, { cookie: { name: app.auth.nomCookie, value: session.jeton }, dossier });
    try {
      const { evaluer } = navigateur;
      const attendre = async (e, q) => { for (let i = 0; i < 300; i++) { if (await evaluer(e)) return; await pause(50); } assert.fail('absent : ' + q); };
      // Fenêtre stable avant la mesure (attente de conditions, jamais de délai fixe) : polices chargées, plus de chargement
      // en cours et animations finies (boucles infinies exclues, 5 s au plus), puis deux images.
      const stabiliser = () => evaluer(`(async () => {
        const d = document.querySelector('.atelier3d-contenu')?.closest('dialog') ?? document.body;
        const finies = Promise.all([document.fonts.ready, ...d.getAnimations({ subtree: true })
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))]);
        await Promise.race([finies, new Promise((r) => setTimeout(r, 5000))]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return true;
      })()`);
      for (const [format, width, height] of [['ipad-paysage', 1194, 834], ['ipad-portrait', 834, 1194], ['bureau', 1440, 900], ['telephone', 390, 844], ['ipad-portrait-zoom1', 834, 1194]]) {
        await navigateur.page({ width, height });
        await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail');
        if (format.endsWith('zoom1')) assert.equal(String(await evaluer(imposerZoom)), '1', 'échelle portrait de 1 imposée');
        await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))");
        await attendre("document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false'", 'résumé');
        for (const sombre of [false, true]) for (const [nom, bouton] of RUBRIQUES) {
          const cas = `${nom} ${format} ${sombre ? 'sombre' : 'clair'}`;
          await evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
          await evaluer(`(() => { const r = document.querySelector('.atelier3d-entete'); const b = [...r.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(bouton)} && !x.hidden) ?? [...r.querySelectorAll('button')].find((x) => x.textContent === 'Retour au résumé'); b?.click(); })()`);
          await stabiliser();
          await evaluer(`(() => { const r = document.querySelector('.atelier3d-entete'); [...r.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(bouton)} && !x.hidden)?.click(); })()`);
          await attendre(`!document.querySelector(${JSON.stringify('#atelier3d-' + nom)})?.hidden
            && !document.querySelector(${JSON.stringify('#atelier3d-' + nom)}).querySelector('[aria-busy="true"]')`, `rubrique ${cas}`);
          await stabiliser();
          const m = await evaluer(`(() => {
            const c = document.querySelector('.atelier3d-contenu');
            const vue = document.querySelector(${JSON.stringify('#atelier3d-' + nom)});
            const fiches = [...document.querySelectorAll('#atelier3d-historique-impressions > .atelier3d-impressions > li')];
            const cartes = [...document.querySelectorAll('#atelier3d-fichiers .atelier3d-liste-fichiers > li')];
            const actions = cartes.flatMap((li) => [...li.querySelectorAll('.atelier3d-actions-fichier > :is(button, a)')]);
            const controlesReglages = [...vue.querySelectorAll('button, summary, select')].filter((n) => n.getBoundingClientRect().width > 0);
            return { v: c.scrollHeight - c.clientHeight, h: c.scrollWidth - c.clientWidth, affichee: !!vue && !vue.hidden,
              controlesReglages: controlesReglages.map((n) => [n.offsetWidth, n.offsetHeight, n.tagName.toLowerCase() + ' « ' + (n.getAttribute('aria-label') || n.textContent).trim().slice(0, 40) + ' »']),
              fiches: fiches.length, colonnes: new Set(fiches.map((li) => Math.round(li.getBoundingClientRect().x))).size,
              cartes: cartes.length, colonnesFichiers: new Set(cartes.map((li) => Math.round(li.getBoundingClientRect().x))).size,
              actions: actions.length, ciblesPetites: actions.filter((a) => a.offsetWidth < 44 || a.offsetHeight < 44).length,
              sansInfobulle: actions.filter((a) => !a.title || !a.getAttribute('aria-label')).length,
              // Noms tronqués : l’infobulle reprend le nom entier (fiches d’historique et fichiers).
              nomsSansTitre: [...document.querySelectorAll('#atelier3d-historique .atelier3d-ouvrir-fiche, #atelier3d-fichiers .atelier3d-selection-fichier strong')]
                .filter((n) => n.offsetParent && n.title !== n.textContent).length };
          })()`);
          if (captures) await navigateur.capture(join(captures, `${pilote.moteur}-${format}-${nom}-${sombre ? 'sombre' : 'clair'}.png`));
          // Détails dépliables (#438) : chacun s’ouvre et se referme depuis son résumé, garde une cible de 44 px
          // et ne fait jamais déborder la rubrique en largeur, ouvert comme fermé.
          const details = await evaluer(`(async () => {
            const c = document.querySelector('.atelier3d-contenu');
            const vue = document.querySelector(${JSON.stringify('#atelier3d-' + nom)});
            const images = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const res = [];
            for (const d of [...vue.querySelectorAll('details')].filter((n) => n.getClientRects().length)) {
              const s = d.querySelector(':scope > summary');
              const avant = d.open;
              s.click(); await images();
              const ouvert = d.open, h = c.scrollWidth - c.clientWidth;
              s.click(); await images();
              res.push({ resume: s.textContent.trim().slice(0, 40), basculee: ouvert !== avant && d.open === avant, hauteur: s.offsetHeight, h });
            }
            return res;
          })()`);
          for (const d of details) {
            assert.ok(d.basculee, `« ${d.resume} » s’ouvre et se referme (${cas})`);
            assert.ok(d.hauteur >= 44, `« ${d.resume} » garde une cible de 44 px (${cas})`);
            assert.ok(d.h <= 1, `« ${d.resume} » ouvert ne déborde pas en largeur (${cas})`);
          }
          if (nom === 'fichiers') {
            assert.deepEqual(details.map((d) => d.resume), [], `détails de Fichiers (${cas})`);
            // « Envoyer un fichier » s’ouvre dans une feuille (choix du propriétaire, #438) : la rubrique ne s’allonge pas,
            // la feuille ne défile pas sur iPad ni sur bureau, Échap et un geste sur le voile la ferment, le focus revient au bouton.
            const feuille = (geste) => evaluer(`(async () => {
              const images = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
              const bouton = document.querySelector('#atelier3d-fichiers .atelier3d-ouvrir-envoi');
              const d = document.querySelector('.atelier3d-feuille-envoi');
              const c = document.querySelector('.atelier3d-contenu');
              ${geste}
              await images();
              const r = d.getBoundingClientRect();
              return { ouverte: d.open, focusDedans: d.contains(document.activeElement), focusBouton: document.activeElement === bouton,
                defilementFeuille: d.scrollHeight - d.clientHeight, horsEcran: r.top < 0 || r.bottom > innerHeight + 1 || r.left < 0 || r.right > innerWidth + 1,
                v: c.scrollHeight - c.clientHeight, h: c.scrollWidth - c.clientWidth, cible: bouton.offsetHeight,
                choisir: d.querySelector('.atelier3d-choisir-fichier')?.offsetHeight ?? 0,
                texteChoix: [...d.querySelector('label').children].map((n) => n.innerText).filter(Boolean),
                voile: [Math.max(4, r.left / 2), Math.max(4, r.top / 2)],
                centreBouton: (({ x, y, width, height }) => [x + width / 2, y + height / 2])(bouton.getBoundingClientRect()) };
            })()`);
            // Ouverture par un vrai clic : sans geste de l’utilisateur, Chromium regroupe la feuille avec la fenêtre
            // modale d’Atelier et un seul Échap fermerait les deux (règle anti-abus des fenêtres modales).
            const ouvrir = async () => { await navigateur.cliquer(...(await feuille('')).centreBouton); return feuille(''); };
            let f = await ouvrir();
            assert.ok(f.ouverte && f.focusDedans, `feuille ouverte, focus dedans (${cas})`);
            assert.ok(f.cible >= 44 && f.choisir >= 44, `boutons d’ouverture et de choix de 44 px (${cas})`);
            assert.deepEqual(f.texteChoix, ['Fichier G-code', 'Choisir un fichier…', 'Aucun fichier'], `choix du fichier en français (${cas})`);
            assert.ok(!f.horsEcran && f.h <= 1, `feuille entière à l’écran (${cas})`);
            if (format !== 'telephone') {
              assert.ok(f.defilementFeuille <= 1, `la feuille ne défile pas, ${f.defilementFeuille} px de trop (${cas})`);
              assert.ok(f.v <= 1, `la rubrique ne s’allonge pas (${cas})`);
            }
            if (captures) await navigateur.capture(join(captures, `${pilote.moteur}-${format}-envoi-${sombre ? 'sombre' : 'clair'}.png`));
            await navigateur.touche('Escape');
            f = await feuille('');
            assert.ok(!f.ouverte && f.focusBouton, `Échap ferme et rend le focus au bouton (${cas})`);
            f = await ouvrir();
            assert.ok(f.ouverte, `feuille rouverte (${cas})`);
            await navigateur.cliquer(...f.voile);
            f = await feuille('');
            assert.ok(!f.ouverte && f.focusBouton, `un geste sur le voile ferme et rend le focus (${cas})`);
          }
          if (nom === 'reglages') assert.deepEqual(details.map((d) => d.resume), ['Compte Anycubic', 'Avancé', 'Journal des commandes'], `détails de Réglages (${cas})`);
          assert.ok(m.affichee, `rubrique affichée (${cas})`);
          assert.ok(m.h <= 1, `aucun débordement horizontal (${cas})`);
          if (format !== 'telephone') assert.ok(m.v <= 1, `aucun défilement vertical, ${m.v} px de trop (${cas})`);
          if (nom === 'reglages') {
            assert.ok(m.controlesReglages.length >= 5, `contrôles de Réglages visibles (${cas})`);
            const petits = m.controlesReglages.filter(([l, h]) => l < 44 || h < 44);
          assert.deepEqual(petits, [], `contrôles de Réglages de 44 × 44 px (${cas})`);
          }
          if (nom === 'fichiers') {
            assert.equal(m.cartes, 20, `vingt fichiers (${cas})`);
            assert.equal(m.colonnesFichiers, COLONNES[format], `fichiers sur ${COLONNES[format]} colonnes (${cas})`);
            assert.equal(m.nomsSansTitre, 0, `noms de fichiers en infobulle (${cas})`);
            // 80 avant #914 : le bouton « Ajouter à la file d’attente » (13 fichiers compatibles du jeu fictif) est retiré avec la file.
            assert.ok(m.actions >= 67, `actions de chaque fichier présentes (${cas}) : ${m.actions}`);
            assert.equal(m.ciblesPetites, 0, `actions de 44 × 44 px au moins (${cas})`);
            assert.equal(m.sansInfobulle, 0, `chaque action garde son nom et son infobulle (${cas})`);
          }
          if (nom === 'historique') {
            assert.equal(m.fiches, 20, `vingt fiches (${cas})`);
            assert.equal(m.colonnes, COLONNES[format], `fiches sur ${COLONNES[format]} colonnes (${cas})`);
            assert.equal(m.nomsSansTitre, 0, `noms des fiches en infobulle (${cas})`);
          }
        }
      }
      assert.deepEqual([...navigateur.erreurs], [], 'aucune erreur dans la page');
    } finally { await navigateur.fermer(); }
  });
});
