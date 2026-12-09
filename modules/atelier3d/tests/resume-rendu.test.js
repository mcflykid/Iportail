// Résumé de l’Atelier 3D en tableau de bord (issue #438) : sur iPad et sur bureau, en clair et en sombre,
// avec ou sans alerte, tout tient sur un écran ; le téléphone peut défiler, sans débordement horizontal.
// Le portail complet est ouvert en session réelle. Le serveur d’essai répond aux lectures de l’Atelier
// avec des données fictives et refuse toute écriture : aucun ordre n’est émis.
// Chromium et WebKit avec Playwright, sinon Chromium seul (voir pilotes-moteurs.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { etatResume } from './donnees-resume.mjs';
import { pilotesRendu } from './pilotes-moteurs.mjs';

const pilotes = await pilotesRendu();
const BASE = '/admin/api/prive/atelier3d/';
const FILE = ['Boîte à vis.gcode', 'Clip de câble ×8.gcode', 'Pied de lampe.gcode', 'Crochet mural ×4.gcode']
  .map((nom, i) => ({ reference: String(i + 1).repeat(32), nom }));
// Horloge figée (fuseau Europe/Paris) : les heures affichées, et donc la mise en page, ne dépendent plus du
// moment du test. Le cas « nuit » place la fin d'impression le lendemain (texte plus long).
const JOUR = Date.parse('2026-11-30T11:00:00+01:00');
const NUIT = Date.parse('2026-11-30T23:30:00+01:00');
const imposerZoom = "for (const p of ['zoom', '--zoom-page']) document.documentElement.style.setProperty(p, '1')";
const horlogeFigee = (instant) => `(() => {
  const Origine = Date, decalage = ${instant} - Origine.now();
  class DateFigee extends Origine {
    constructor(...valeurs) { if (valeurs.length) super(...valeurs); else super(Origine.now() + decalage); }
    static now() { return Origine.now() + decalage; }
  }
  globalThis.Date = DateFigee;
})();`;
const FORMATS = [['ipad-paysage', 1194, 834], ['ipad-portrait', 834, 1194], ['bureau', 1440, 900], ['telephone', 390, 844],
  // iPad debout avec un accueil léger (#863) : l’interface reste au zoom 1.
  ['ipad-portrait-zoom1', 834, 1194], ['ipad-portrait-820-zoom1', 820, 1180]];

test('le résumé de l’Atelier 3D tient sur un écran en tablette et sur bureau', { skip: !pilotes.length }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier3d-resume-'));
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let alerte = false, panne = false, maintenant = JOUR;
  const ecritures = [];
  const [servir] = app.admin.listeners('request');
  app.admin.off('request', servir);
  app.admin.on('request', (req, res) => {
    const json = (statut, corps) => { res.writeHead(statut, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corps)); };
    if (req.url === '/api/meteo') return json(200, {});
    if (!req.url.startsWith(BASE)) return servir(req, res);
    if (!app.auth.session(req)) return json(401, { ok: false });
    if (req.method !== 'GET') { ecritures.push(req.url); return json(403, { ok: false }); }
    const chemin = req.url.slice(BASE.length).split('?')[0];
    if (chemin === 'etat') return panne ? json(503, {}) : json(200, etatResume({ alerte, maintenant }));
    if (chemin === 'certificats') return json(200, { installee_le: '2026-11-30T12:00:00Z', en_cours: false });
    if (chemin === 'commandes/journal') return json(200, { journal: [] });
    if (chemin === 'file-attente') return json(200, { imprimante: 'a'.repeat(32), entrees: FILE });
    if (chemin === 'historique') return json(200, { etat: 'disponible', suite: false, impressions: [] });
    // Lecteur vidéo factice : une page vide, qui n'annonce jamais être prête (aucune session n'est demandée).
    if (chemin === 'camera/visionneuse') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>Caméra fictive</title>'); }
    if (chemin === 'fichiers-cloud') return json(200, { etat: 'disponible', suite: false, dossiers: [], fichiers: [],
      quota: { utilise: 0, total: 10_000_000 } });
    return json(404, {});
  });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  const captures = process.env.ATELIER3D_CAPTURES;
  if (captures) await mkdir(captures, { recursive: true });
  // Un moteur après l’autre : un seul navigateur ouvert à la fois.
  for (const pilote of pilotes) await t.test(pilote.moteur, async () => {
    alerte = false; panne = false; ecritures.length = 0;
    const navigateur = await pilote.ouvrir(origine, { cookie: { name: app.auth.nomCookie, value: session.jeton }, dossier });
    try {
      const { evaluer } = navigateur;
      const attendre = async (expression, quoi) => {
        for (let i = 0; i < 300; i++) { if (await evaluer(expression)) return; await pause(50); }
        assert.fail('absent : ' + quoi);
      };

      const CAS = FORMATS.flatMap(([format, width, height]) => [false, true].flatMap((sombre) => [false, true]
        .map((avecAlerte) => ({ format, width, height, sombre, avecAlerte, nuit: false }))));
      CAS.push({ format: 'ipad-paysage', width: 1194, height: 834, sombre: false, avecAlerte: true, nuit: true });
      for (const { format, width, height, sombre, avecAlerte, nuit } of CAS) {
        const cas = `${format} ${sombre ? 'sombre' : 'clair'}${avecAlerte ? ' avec alerte' : ''}${nuit ? ' de nuit' : ''}`;
        maintenant = nuit ? NUIT : JOUR;
        alerte = avecAlerte;
        await navigateur.page({ width, height, horloge: horlogeFigee(maintenant) });
        await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
        if (format.endsWith('zoom1')) await evaluer(imposerZoom);
        await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))`);
        await attendre("document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false' && !!document.querySelector('.atelier3d-bandeau progress')", `résumé chargé (${cas})`);
        if (avecAlerte) await attendre("!document.querySelector('.atelier3d-alerte-machine:not(.atelier3d-alertes-thermiques)').hidden", `alerte affichée (${cas})`);
        await attendre("!!document.querySelector('.atelier3d-apercu-file li:first-child bdi')", `file d’attente chargée (${cas})`);
        await evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
        await pause(250);
        const m = await evaluer(`(() => {
          const contenu = document.querySelector('.atelier3d-contenu');
          const suivi = document.querySelector('#atelier3d-suivi');
          const bandeau = suivi.querySelector('.atelier3d-bandeau');
          const colonnes = [bandeau, ...suivi.querySelectorAll('.atelier3d-colonne-machine > section, .atelier3d-zone-ace > section, .atelier3d-carte-file')].map((c) => c.getBoundingClientRect());
          const provenances = [...suivi.querySelectorAll('.atelier3d-grille .atelier3d-mesure small')];
          const visible = (n) => { const r = n.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
          return {
            defilementV: contenu.scrollHeight - contenu.clientHeight, defilementH: contenu.scrollWidth - contenu.clientWidth,
            pageH: document.documentElement.scrollWidth - innerWidth,
            bandeauEnTete: suivi.querySelector('.atelier3d-grille')?.firstElementChild === bandeau,
            alertes: [...suivi.querySelectorAll('.atelier3d-alerte-machine:not([hidden])')].map((alerte) => ({
              titre: alerte.querySelector('h2').textContent,
              textes: [...alerte.querySelectorAll('p')].filter(visible).map((p) => p.textContent),
              cibles: [...alerte.querySelectorAll('a, button')].map((n) => [n.offsetWidth, n.offsetHeight]),
            })),
            progression: bandeau.querySelector('progress[aria-label="Progression de l’impression"]')?.value,
            pause: [...bandeau.querySelectorAll('button')].some((b) => b.textContent === 'Mettre en pause' && visible(b)),
            camera: [...bandeau.querySelectorAll('.atelier3d-media-bascule button')].some((b) => b.textContent === 'Caméra' && visible(b)),
            colonnes: colonnes.length, abscisses: new Set(colonnes.map((r) => Math.round(r.x))).size,
            provenancesVisibles: provenances.filter(visible).length, provenances: provenances.length,
            textesProvenance: provenances.every((n) => n.textContent.length > 0),
            bobines: [...suivi.querySelectorAll('.atelier3d-emplacements > li')].map((li) => Math.round(li.getBoundingClientRect().y)),
            chargees: [...suivi.querySelectorAll('.atelier3d-emplacements > li')].map((li) => li.textContent.includes('Chargée')),
            // Cibles en px CSS (offsetWidth/Height ignorent le zoom global du portail).
            fiches: [...suivi.querySelectorAll('.atelier3d-emplacements li > button')].map((b) => [b.offsetWidth, b.offsetHeight]),
            barre: (() => {
              const b = document.querySelector('.atelier3d-entete');
              const seg = [...b.querySelectorAll('.atelier3d-segments > button')].filter((s) => !s.hidden);
              return { commune: b.classList.contains('barre-app'), hauteur: b.offsetHeight, noms: seg.map((s) => s.textContent),
                actifs: seg.map((s) => s.getAttribute('aria-pressed')), hauteurs: seg.map((s) => s.offsetHeight), rangees: new Set(seg.map((s) => Math.round(s.getBoundingClientRect().y))).size,
                actualiser: !!b.querySelector('.barre-app-fin button[aria-label="Actualiser"][title="Actualiser"]') };
            })(),
            nomsCouleur: [...suivi.querySelectorAll('.atelier3d-emplacements .atelier3d-nom-couleur')].filter(visible).map((n) => n.textContent),
            titresTronques: [...suivi.querySelectorAll('.atelier3d-emplacements .atelier3d-mesure:nth-child(4) strong, .atelier3d-apercu-file bdi, .atelier3d-infos-impression bdi')]
              .map((n) => (n.closest('[title]')?.getAttribute('title') ?? '') === n.textContent),
            file: (() => {
              const zone = [...suivi.querySelectorAll('section')].find((n) => n.querySelector('h2')?.textContent === 'File d’attente');
              return zone ? { noms: [...zone.querySelectorAll('li')].filter(visible).map((li) => li.textContent),
                gerer: [...zone.querySelectorAll('button')].find((b) => b.textContent.startsWith('Gérer la file') && visible(b))?.textContent } : null;
            })(),
          };
        })()`);
        if (captures) await navigateur.capture(join(captures, `${pilote.moteur}-${format}-${sombre ? 'sombre' : 'clair'}${avecAlerte ? '-alerte' : ''}${nuit ? '-nuit' : ''}.png`));
        assert.ok(m.bandeauEnTete, `grande carte de l’impression en tête de la grille (${cas})`);
        if (avecAlerte) {
          assert.deepEqual(m.alertes.map((a) => a.titre), ['Erreur machine', 'Chauffe à surveiller'], `deux alertes visibles (${cas})`);
          assert.deepEqual(m.alertes.map((a) => a.textes.length), [3, 2], `explications et provenances visibles (${cas})`);
          for (const [alerte, nombre] of [[m.alertes[0], 2], [m.alertes[1], 1]]) {
            assert.equal(alerte.cibles.length, nombre, `actions de ${alerte.titre} présentes (${cas})`);
            assert.ok(alerte.cibles.every(([l, h]) => l >= 44 && h >= 44), `actions de ${alerte.titre} de 44 × 44 px (${cas})`);
          }
        }
        assert.equal(m.progression, 47, `progression dans le bandeau (${cas})`);
        assert.ok(m.pause, `commande de pause dans le bandeau (${cas})`);
        assert.ok(m.camera, `bascule Aperçu / Caméra sur la grande carte (${cas})`);
        assert.equal(m.colonnes, 4, `grande carte, Kobra, filament et file (${cas})`);
        assert.ok(m.provenances > 10 && m.textesProvenance, `provenances conservées dans le document (${cas})`);
        assert.equal(m.provenancesVisibles, 0, `provenances en infobulle, masquées au repos (${cas})`);
        assert.ok(m.defilementH <= 1 && m.pageH <= 1, `aucun débordement horizontal (${cas})`);
        // Barre d’app commune (#431) avec les rubriques en contrôle segmenté, toujours sur une seule ligne.
        assert.ok(m.barre.commune && m.barre.hauteur >= 56, `barre d’app commune de 56 px (${cas})`);
        assert.deepEqual(m.barre.noms, ['Maintenant', 'Fichiers', 'Historique', 'Entretien', 'Réglages'], `rubriques dans l’ordre, sans Parc pour une seule Kobra (${cas})`);
        assert.deepEqual(m.barre.actifs, ['true', 'false', 'false', 'false', 'false'], `Maintenant marqué actif (${cas})`);
        assert.equal(m.barre.rangees, 1, `rubriques sur une seule ligne (${cas})`);
        assert.ok(m.barre.hauteurs.every((h) => h >= 44), `segments de 44 px au moins (${cas}) : ${m.barre.hauteurs}`);
        assert.ok(m.barre.actualiser, `Actualiser en icône avec infobulle (${cas})`);
        assert.equal(m.bobines.length, 4, `quatre bobines (${cas})`);
        assert.ok(m.fiches.length === 2 && m.fiches.every(([l, h]) => l >= 44 && h >= 44), `boutons « Fiche » de 44 × 44 px au moins (${cas}) : ${JSON.stringify(m.fiches)}`);
        assert.deepEqual(m.nomsCouleur, ['Blanc', 'Bleu', 'Orange', 'Noir'], `couleur nommée en texte (${cas})`);
        assert.ok(m.titresTronques.length >= 6 && m.titresTronques.every(Boolean), `texte complet en infobulle sur les noms tronqués (${cas})`);
        assert.equal(new Set(m.bobines).size, 1, `les quatre bobines sur une rangée (${cas})`);
        assert.deepEqual(m.chargees, [false, true, false, false], `bobine chargée signalée (${cas})`);
        assert.ok(m.file?.gerer, `aperçu de la file avec « Gérer la file » (${cas})`);
        assert.ok(m.file.noms.length >= 1 && m.file.noms.every((nom, i) => nom.includes(FILE[i].nom)), `premières entrées de la file dans l’ordre (${cas})`);
        // Les entrées masquées faute de place restent annoncées : visibles + N = taille de la file.
        assert.equal(m.file.noms.length + Number(/\(\+(\d+)\)/.exec(m.file.gerer)?.[1] ?? 0), FILE.length, `file complète annoncée (${cas})`);
        if (format !== 'telephone' && !avecAlerte) assert.equal(m.file.noms.length, 3, `trois entrées quand la place le permet (${cas})`);
        if (format === 'bureau' && !sombre && !avecAlerte) {
          // « Gérer la file » ouvre la file complète dans Fichiers Cloud et y pose le focus.
          const g = await evaluer(`(async () => {
            const zone = document.querySelector('.atelier3d-carte-file');
            [...zone.querySelectorAll('button')].find((b) => b.textContent.startsWith('Gérer la file')).click();
            await new Promise((ok) => setTimeout(ok, 300));
            const file = document.querySelector('.atelier3d-file-attente');
            return { suivi: document.querySelector('#atelier3d-suivi').hidden, fichiers: document.querySelector('#atelier3d-fichiers').hidden,
              ouverte: file.open, focus: document.activeElement === file.querySelector('summary') };
          })()`);
          assert.deepEqual(g, { suivi: true, fichiers: false, ouverte: true, focus: true }, 'Gérer la file ouvre la file complète');
        }
        if (format === 'telephone') assert.equal(m.abscisses, 1, `une colonne sur téléphone (${cas})`);
        else {
          assert.ok(m.defilementV <= 1, `aucun défilement vertical, ${m.defilementV} px de trop (${cas})`);
          assert.equal(m.abscisses, 2, `deux colonnes côte à côte (${cas})`);
          if (avecAlerte && !nuit) {
            // Une alerte plus haute (police plus grande sous Linux) : la file cède des lignes, l’écran ne défile pas.
            const reste = await evaluer(`(async () => {
              document.querySelector('.atelier3d-alerte-machine').style.paddingBlockEnd = '28px';
              await new Promise((ok) => setTimeout(ok, 200));
              const contenu = document.querySelector('.atelier3d-contenu');
              const reste = contenu.scrollHeight - contenu.clientHeight;
              document.querySelector('.atelier3d-alerte-machine').style.paddingBlockEnd = '';
              return reste;
            })()`);
            assert.ok(reste <= 1, `alerte agrandie : ${reste} px de trop (${cas})`);
          }
        }
      }
      // Caméra dans la grande carte : rien avant le geste ; après « Caméra », le lecteur s’ouvre dans la tuile
      // (cadre isolé, sans fenêtre modale), le résumé tient encore sur l’écran ; « Fermer » retire le cadre.
      await navigateur.dimensionner(1194, 834);
      await attendre("document.querySelector('#atelier3d-suivi')?.hidden === false", 'résumé avant la caméra');
      assert.equal(await evaluer("document.querySelectorAll('iframe').length"), 0, 'aucun lecteur avant le geste');
      await evaluer(`[...document.querySelectorAll('.atelier3d-media-bascule button')].find((b) => b.textContent === 'Caméra').click()`);
      await attendre("!!document.querySelector('.atelier3d-tuile-camera iframe')", 'lecteur dans la tuile');
      await pause(300);
      const c = await evaluer(`(() => {
        const tuile = document.querySelector('.atelier3d-tuile-camera'), cadre = tuile.querySelector('iframe');
        const contenu = document.querySelector('.atelier3d-contenu');
        return { sandbox: cadre.getAttribute('sandbox'), modale: !!document.querySelector('dialog.atelier3d-camera[open]'),
          focus: document.activeElement?.textContent, defilement: contenu.scrollHeight - contenu.clientHeight,
          hauteur: cadre.getBoundingClientRect().height };
      })()`);
      assert.deepEqual({ sandbox: c.sandbox, modale: c.modale, focus: c.focus }, { sandbox: 'allow-scripts allow-same-origin', modale: false, focus: 'Fermer' },
        'lecteur isolé dans la tuile, focus sur Fermer');
      assert.ok(c.hauteur > 100, `vidéo visible dans la tuile (${c.hauteur} px)`);
      assert.ok(c.defilement <= 1, `le résumé tient avec la caméra ouverte, ${c.defilement} px de trop`);
      await evaluer(`[...document.querySelectorAll('.atelier3d-tuile-camera button')].find((b) => b.textContent === 'Fermer').click()`);
      await attendre("!document.querySelector('.atelier3d-tuile-camera iframe')", 'lecteur retiré');
      assert.deepEqual(await evaluer("[document.activeElement?.textContent, document.activeElement?.getAttribute('aria-pressed')]"), ['Caméra', 'false'], 'focus rendu au bouton de la caméra, Aperçu de nouveau choisi');

      // Échap ferme l’app depuis une rubrique, comme les autres apps (#807) ; « Résumé » garde le focus quand on l’active.
      // L’app est encore ouverte sur le résumé (dernier format essayé).
      await attendre("document.querySelector('#atelier3d-suivi')?.hidden === false", 'résumé avant le test du focus');
      const segment = (vue) => `document.querySelector('.atelier3d-segments button[aria-controls="atelier3d-${vue}"]')`;
      // Vraies frappes clavier : Chrome ne traite Échap comme un geste réel qu’ainsi.
      const activer = async (vue) => { await evaluer(`${segment(vue)}.focus()`); await navigateur.touche('Enter'); };
      await activer('historique');
      await attendre("!document.querySelector('#atelier3d-historique').hidden", 'historique ouvert');
      await navigateur.touche('Escape');
      await attendre("!document.querySelector('dialog.atelier3d-fenetre[open]')", 'app fermée par Échap');
      await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))`);
      await attendre("document.querySelector('dialog.atelier3d-fenetre[open] #atelier3d-suivi')?.hidden === false", 'app rouverte sur le résumé');
      // Une seule imprimante : « Parc » reste masqué.
      await attendre(`${segment('parc')}.hidden`, 'Parc masqué avec une imprimante, une fois l’app rouverte et relue');
      await activer('fichiers');
      await attendre("!document.querySelector('#atelier3d-fichiers').hidden", 'fichiers ouverts');
      await activer('suivi');
      await attendre("!document.querySelector('#atelier3d-suivi').hidden", 'retour au résumé par le segment');
      assert.equal(await evaluer(`document.activeElement === ${segment('suivi')}`), true, '« Maintenant » garde le focus');

      // Lecteur indisponible : l’aperçu de la file se vide au lieu de garder l’ancienne liste.
      const fenetre = "document.querySelector('dialog.atelier3d-fenetre[open]')";
      const grille = `${fenetre}.querySelector('.atelier3d-grille')`;
      const liste = `${fenetre}.querySelectorAll('.atelier3d-apercu-file li')`;
      await attendre(`${grille}.getAttribute('aria-busy') === 'false' && ${liste}.length > 0`, 'aperçu chargé avant la panne');
      panne = true;
      const actualisationLancee = await evaluer(`(() => {
        ${fenetre}.querySelector('.atelier3d-entete button[aria-label="Actualiser"]').click();
        return ${grille}.getAttribute('aria-busy') === 'true';
      })()`);
      assert.ok(actualisationLancee, 'l’actualisation après la panne a démarré');
      // La grille redevient disponible après le traitement de la réponse, indépendamment de l’état de la file.
      await attendre(`${grille}.getAttribute('aria-busy') === 'false'`, 'actualisation après la panne terminée');
      const file = await evaluer(`(() => {
        const carte = ${fenetre}.querySelector('.atelier3d-carte-file');
        return {
          message: carte.querySelector('[role=status]').textContent,
          compteur: carte.querySelector('.atelier3d-nombre-file').textContent,
          lignes: carte.querySelectorAll('.atelier3d-apercu-file li').length,
        };
      })()`);
      assert.deepEqual(file, { message: 'File d’attente indisponible.', compteur: '', lignes: 0 }, 'aperçu vidé en cas de panne');
      panne = false;
      assert.deepEqual(ecritures, [], 'aucune écriture envoyée');
      // Seule erreur attendue : la réponse 503 provoquée volontairement pour simuler la panne du lecteur.
      const attendue = (e) => /status of 503/.test(e) && e.endsWith('/admin/api/prive/atelier3d/etat');
      assert.deepEqual([...navigateur.erreurs].filter((e) => !attendue(e)), [], 'aucune erreur dans la page');
    } finally { await navigateur.fermer(); }
  });
});
