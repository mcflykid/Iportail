import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { presenterKobra } from '../server/prive/sources/kobra.js';
import { trouverChromium, ouvrirChromium } from '../outils/banc/chromium.mjs';

const chrome = await trouverChromium();
const kobra = presenterKobra({ availability: 'online', updated_at: new Date('2026-11-27T02:30:38.000Z').getTime() / 1000,
  printer: { printer_online: true, job_state: 'printing', job_progress: 0, job_time_remaining: 0,
    curr_nozzle_temp: 0, curr_hotbed_temp: 27, boxes: [
      { temperature: 0, humidity: 0, drying: { is_drying: false, remaining_time: null } },
      { temperature: null, humidity: null, drying: { is_drying: null, remaining_time: null } },
    ] } });

test('widgets Kobra et ACE : libellés, valeurs nulles, disponibilités et diagnostics visibles', { skip: !chrome }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-kobra-ui-'));
  const app = creerApplication({ dossierDonnees: dossier, env: { AUTH_DESACTIVEE: '1' }, role: 'prive', journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  let fixture = kobra;
  let appelsApi = 0;
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-kobra') {
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
        '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/style.css"><body><main id="temoin"></main></body></html>');
    }
    if (req.url === '/admin/api/prive/kobra') {
      appelsApi += 1;
      if (fixture === 'http401') return res.writeHead(401).end('{}');
      if (fixture === 'http404') return res.writeHead(404).end('{}');
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(
        typeof fixture === 'object' ? fixture : presenterKobra({ availability: 'online', updated_at: Date.now() / 1000,
          printer: { printer_online: true, job_state: 'printing', job_progress: 0, job_time_remaining: 0,
            curr_nozzle_temp: 0, curr_hotbed_temp: 27, boxes: [] } }, fixture)));
    }
    if (req.url.startsWith('/admin/api/prive/supervision/ace-temperature')) {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ series: [], points: [] }));
    }
    gerer(req, res);
  });

  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const profil = join(dossier, 'chrome');
    await mkdir(profil);
    const navigateur = await ouvrirChromium(chrome, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    try {
      await appeler('Page.navigate', { url: origine + '/temoin-kobra' });
      const attendre = async (expression) => {
        for (let i = 0; i < 100; i += 1) {
          if (await evaluer(expression)) return;
          await pause(30);
        }
        throw new Error(`Élément absent: ${expression}. ${[...erreurs, ...echecs].join(', ')}`);
      };
      await attendre('document.readyState === "complete" && !!document.querySelector("#temoin")');
      await evaluer(`(async()=>{
        const { fabriquerWidget } = await import('/app/widgets.js');
        window.fabriquerKobra = fabriquerWidget;
        window.afficherKobra = (type, taille) => {
          document.querySelectorAll('#temoin > article').forEach(n => n.remove());
          const noeud = fabriquerWidget({type, label: type === 'prive-ace' ? 'ACE 2 Pro' : 'Anycubic Kobra S1', config:{}}, taille);
          noeud.style.cssText = 'width:min(' + (taille.w === 2 ? 172 : 364) + 'px, 92vw);height:' + (taille.h === 4 ? 364 : 172) + 'px';
          document.querySelector('#temoin').append(noeud);
          return noeud;
        };
        window.afficherDeuxKobra = () => {
          document.querySelectorAll('#temoin > article').forEach(n => n.remove());
          for (const type of ['prive-imprimante3d', 'prive-ace']) {
            const noeud = fabriquerWidget({type, label:type, config:{}}, {w:4,h:2});
            noeud.style.cssText = 'width:360px;height:172px';
            document.querySelector('#temoin').append(noeud);
          }
        };
        window.afficherKobra('prive-imprimante3d', {w:4,h:2});
      })()`);
      await attendre('document.querySelector(".equipement-mesures .metrique")');
      const renduKobra = await evaluer(`(() => {
        const texte = document.querySelector('.equipement-interieur').textContent;
        return { texte, ok: ['En impression', 'Avancement0 %', 'Restant0 min', 'Buse0 °C', 'Plateau27 °C', 'Relevé03:30:38'].every(m => texte.includes(m)) };
      })()`);
      assert.equal(renduKobra.ok, true, `les zéros gardent leur unité et le relevé affiche son heure locale : ${renduKobra.texte}`);

      appelsApi = 0;
      await evaluer('afficherDeuxKobra()');
      await attendre('document.querySelectorAll("#temoin > article .equipement-interieur .metrique").length >= 10');
      assert.equal(appelsApi, 1, 'deux widgets rapprochés partagent la requête privée en cours');
      await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");

      fixture = { ...kobra, availability: 'offline', kobra: [['État', 'Hors ligne'], ['Avancement', '—'], ['Buse', '—']] };
      await evaluer("afficherKobra('prive-ace', {w:4,h:2})");
      await attendre('document.querySelector(".equipement-interieur").textContent.includes("Inactif")');
      const etatAce = await evaluer(`(() => {
        const texte = document.querySelector('.equipement-interieur').textContent;
        return { texte, statut: document.querySelector('.equipement-message')?.textContent,
          aria: [...document.querySelectorAll('.ace-boitier .metrique b span')].map(e => e.getAttribute('aria-label')) };
      })()`);
      assert.ok(etatAce.texte.includes('Température0 °C') && etatAce.texte.includes('Humidité0 %') &&
        etatAce.texte.includes('Inactif') && etatAce.statut.includes('Kobra hors ligne'), JSON.stringify(etatAce));
      assert.equal(etatAce.aria[4], 'État du séchage indisponible');

      fixture = kobra;
      await evaluer("afficherKobra('prive-ace', {w:4,h:2})");
      await attendre('document.querySelectorAll(".ace-boitier").length === 2');
      const nomInconnu = await evaluer('document.querySelectorAll(".ace-boitier .metrique b span")[4].getAttribute("aria-label")');
      assert.equal(nomInconnu, 'État du séchage inconnu', 'le tiret inconnu du séchage a un nom accessible');

      fixture = { ...kobra, diagnostic: 'imprimante_introuvable', kobra: [] };
      await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");
      await attendre('document.querySelector(".equipement-message").textContent.includes("imprimante suivie")');
      const message404 = await evaluer('document.querySelector(".equipement-message").textContent');
      assert.match(message404, /Imprimante introuvable sur le compte Anycubic.*l’imprimante suivie/);
      if (process.env.KOBRA_UI_CAPTURES) {
        await mkdir(process.env.KOBRA_UI_CAPTURES, { recursive: true });
        const capture = await appeler('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(process.env.KOBRA_UI_CAPTURES, 'prive-imprimante3d-404.png'), Buffer.from(capture.data, 'base64'));
      }

      fixture = { ...kobra, diagnostic: 'authentification_refusee', kobra: [] };
      await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");
      await attendre('document.querySelector(".equipement-message").textContent.includes("source Anycubic refusée")');
      assert.equal(await evaluer('document.querySelector(".equipement-message").textContent'),
        'Connexion à la source Anycubic refusée. Vérifiez ses paramètres.');

      fixture = presenterKobra({ availability: 'stale', updated_at: new Date('2026-11-26T02:30:38.000Z').getTime() / 1000, printer: null });
      await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");
      await attendre('document.querySelector(".equipement-interieur").textContent.includes("26 nov. 2026")');
      assert.match(await evaluer('document.querySelector(".equipement-interieur").textContent'), /26 nov\. 2026.*03:30:38/);

      fixture = 'http401';
      await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");
      await attendre('document.querySelector(".equipement-message").textContent.includes("Session administrateur expirée")');
      assert.equal(await evaluer('document.querySelector(".equipement-message").textContent'),
        'Session administrateur expirée. Reconnectez-vous.');

      fixture = 'http404';
      await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");
      await attendre('document.querySelector(".equipement-message").textContent.includes("Source Anycubic introuvable")');

      for (const [availability, attendu] of [['stale', 'Données périmées'], ['unknown', 'État de la Kobra inconnu'],
        ['unavailable', 'Source Anycubic indisponible'], ['unmonitored', 'Imprimante non suivie']]) {
        fixture = presenterKobra({ availability, updated_at: null, printer: null });
        await evaluer("afficherKobra('prive-imprimante3d', {w:4,h:2})");
        await attendre(`document.querySelector(".equipement-message").textContent.includes("${attendu}")`);
        assert.equal(await evaluer('document.querySelector(".equipement-message").textContent'), attendu);
      }

      const variantes = [
        ['prive-imprimante3d', {w:4,h:2}], ['prive-imprimante3d', {w:4,h:4}],
        ['prive-ace', {w:2,h:2}], ['prive-ace', {w:4,h:2}], ['prive-ace', {w:4,h:4}],
      ];
      for (const [largeur, hauteur] of [[1280,800],[1920,1080],[1080,1920],[430,932]]) {
        for (const theme of ['', 'sombre']) {
          await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < hauteur });
          await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
          fixture = kobra;
          for (const [type, taille] of variantes) {
            await evaluer(`afficherKobra('${type}', {w:${taille.w},h:${taille.h}})`);
            if (type === 'prive-ace') await attendre(taille.w === 2
              ? 'document.querySelector(".ace-tableau-compact")'
              : 'document.querySelectorAll(".ace-boitier").length === 2');
            else await attendre('document.querySelector(".equipement-interieur").textContent.includes("En impression")');
            await pause(50);
            const fini = await evaluer(`(() => {
            const interieur=document.querySelector('.equipement-interieur');
            const texte=interieur.textContent;
            const libelles=[...interieur.querySelectorAll('.lib')].map(l => [l.textContent,l.scrollWidth,l.clientWidth]);
            const contenuValide=${type === 'prive-ace' ? `texte.includes('ACE 1') && texte.includes('ACE 2') && texte.includes('Inactif') && texte.includes('—') && texte.includes('${taille.w === 2 ? 'Temp.' : 'Température'}0 °C')` : "texte.includes('Avancement0 %') && texte.includes('Restant0 min') && texte.includes('Buse0 °C')"};
            return { ok: interieur.scrollWidth <= interieur.clientWidth + 1 && libelles.every(([,largeur,conteneur]) => largeur <= conteneur + 1) && contenuValide,
              libelles, texte, largeur:interieur.clientWidth, debordement:interieur.scrollWidth };
          })()`);
            assert.equal(fini.ok, true, `${type} ${taille.w}×${taille.h} sans débordement en ${largeur}×${hauteur}, thème ${theme || 'clair'}: ${JSON.stringify(fini)}`);
            if (process.env.KOBRA_UI_CAPTURES) {
              await mkdir(process.env.KOBRA_UI_CAPTURES, { recursive: true });
              const capture = await appeler('Page.captureScreenshot', { format: 'png' });
              await writeFile(join(process.env.KOBRA_UI_CAPTURES, `${type}-${taille.w}x${taille.h}-${largeur}x${hauteur}-${theme || 'clair'}.png`), Buffer.from(capture.data, 'base64'));
            }
          }
        }
      }
      const erreursImprevues = [...erreurs].filter((message) =>
        !/401 \(Unauthorized\).*prive\/kobra/.test(message)
        && !/404 \(Not Found\).*prive\/kobra/.test(message));
      assert.deepEqual(erreursImprevues, [], 'seules les réponses 401 et 404 attendues sont journalisées par le navigateur');
      const echecsImprevus = [...echecs].filter((message) =>
        !/HTTP 401.*prive\/kobra/.test(message) && !/HTTP 404.*prive\/kobra/.test(message));
      assert.deepEqual(echecsImprevus, [], 'aucun échec réseau imprévu');
    } finally {
      await navigateur.fermer();
    }
  } finally {
    await new Promise((resolve) => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true });
  }
});
