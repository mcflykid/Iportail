// Recette navigateur de l’app Notifications (Chromium, données fictives) : iPad, bureau et téléphone, clair et sombre.
// Une colonne de piles (seule la liste défile), sécurité, pause Discord, « Avancé » et aperçu rapide.
// Captures : seulement si NOTIFICATIONS_CAPTURES désigne un dossier hors du dépôt.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { creerCentreNotifications } from '../../../server/supervision/centre-notifications.js';
import { jourCivil } from '../../../web/public/region.js';
import { ouvrirChromium } from '../../../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../../../outils/navigateur.mjs';
import { grouper } from '../portail/notifications-modele.js';

const chromium = await chromiumPourTests();
const MINUTE = 60_000, HEURE = 60 * MINUTE;

function semer(dossier, maintenant) {
  const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
  try {
    const depot = creerCentreNotifications(db);
    // Midi UTC de la veille laisse les deux piles dans le même jour civil à Paris.
    const hier = new Date(`${jourCivil(maintenant, 'Europe/Paris')}T12:00:00Z`);
    hier.setUTCDate(hier.getUTCDate() - 1);
    const ajouter = (type, gravite, decalage, extra = {}) => depot.ajouter({ type, variante: 'incident', gravite, date: maintenant - decalage, banniere: false, ...extra });
    depot.importerAnycubic([{ cle: 'a'.repeat(64), resultat: 'terminee',
      date: new Date(maintenant).toISOString() }], maintenant, {});
    ajouter('refus', 'avertissement', 8 * MINUTE, { discord: 'nexus' });
    const decalageHier = maintenant - hier.getTime();
    ajouter('synology', 'avertissement', decalageHier + 28 * MINUTE, { discord: 'pause' });
    ajouter('synology', 'avertissement', decalageHier + 50 * MINUTE, { discord: 'nexus' });
    for (const [i, gravite] of ['info', 'critique', 'info', 'avertissement'].entries()) {
      ajouter('conteneurs', gravite, decalageHier + (44 + i * 90) * MINUTE, { discord: 'nexus-logs' });
    }
    ajouter('vpn', 'info', 4 * HEURE, { variante: 'retabli', discord: 'nexus-logs' });
    ajouter('vigilance', 'avertissement', 8 * HEURE, { discord: 'nexus' });
    ajouter('memoire', 'avertissement', 9 * HEURE, { masquee: true, discord: 'aucun' });
    ajouter('connexion', 'info', 26 * HEURE, { discord: 'nexus-logs' });
    ajouter('bilan21', 'info', 27 * HEURE, { variante: 'information', discord: 'nexus-logs' });
    ajouter('camera', 'avertissement', 28 * HEURE, { discord: 'nexus' });
    ajouter('freebox', 'info', 34 * HEURE, { variante: 'retabli', discord: 'silence' });
    ajouter('temperature', 'critique', 59 * HEURE, { discord: 'nexus' });
    db.exec('CREATE TABLE IF NOT EXISTS pauses_notifications (source TEXT PRIMARY KEY, jusqua INTEGER NOT NULL) STRICT');
    db.prepare('INSERT OR REPLACE INTO pauses_notifications VALUES (?, ?)').run('stockage', maintenant + 2 * HEURE);
  } finally { db.close(); }
}

test('la fixture Notifications peuple aujourd’hui et hier, même à 00 h 01 à Paris', async (t) => {
  for (const heure of ['00:01', '14:30']) {
    await t.test(heure, async (t) => {
      const maintenant = Date.parse(`2026-12-04T${heure}:00+01:00`);
      const dossier = await mkdtemp(join(tmpdir(), 'notifications-fixture-'));
      t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
      semer(dossier, maintenant);
      const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
      try {
        const jours = grouper(creerCentreNotifications(db).historique(maintenant), maintenant, 'Europe/Paris');
        assert.deepEqual(jours.slice(0, 2).map((jour) => jour.titre), ['Aujourd’hui', 'Hier']);
        assert.ok(jours.flatMap((jour) => jour.piles).filter((pile) => pile.entrees.length > 1).length >= 2);
      } finally { db.close(); }
    });
  }
});

test('l’app Notifications montre ses piles en une colonne, du téléphone au bureau', { skip: !chromium, timeout: 120_000 }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'notifications-rendu-'));
  semer(dossier, Date.now());
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  let historiqueVide = false;
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/api/meteo') return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
    if (historiqueVide && req.url === '/admin/api/prive/notifications/historique') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"entrees":[],"pauses":[]}');
    }
    return gerer(req, res);
  });
  let navigateur;
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  const attendre = async (expression, quoi) => {
    for (let i = 0; i < 150; i++) { if (await evaluer(expression)) return; await pause(40); }
    assert.fail('absent : ' + quoi);
  };
  const captures = process.env.NOTIFICATIONS_CAPTURES;
  if (captures) await mkdir(captures, { recursive: true });
  const capturer = async (nom) => {
    if (!captures) return;
    const { data } = await appeler('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(captures, nom + '.png'), Buffer.from(data, 'base64'));
  };
  const ouvrir = async (width, height, theme, avecHistorique = true) => {
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width <= 760 ? 2 : 1, mobile: width <= 760 });
    await appeler('Page.navigate', { url: origine + '/' });
    await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
    await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
    await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'notifications' } }))");
    await attendre(avecHistorique
      ? "document.querySelectorAll('.notifications-fenetre[open] .notif-carte').length > 0"
      : "!!document.querySelector('.notifications-fenetre[open] .notif-liste[aria-busy=false] .notif-etat')", 'historique');
    await pause(300);
  };

  const liste = "document.querySelector('.notifications-fenetre[open] .notif-liste')";
  historiqueVide = true;
  await ouvrir(390, 844, 'clair', false);
  assert.equal(await evaluer("document.querySelector('.notif-liste .notif-etat').innerText"), 'Aucune notification ces 7 derniers jours.');
  historiqueVide = false;
  await evaluer("document.dispatchEvent(new Event('visibilitychange'))");
  await attendre("document.querySelector('.notifications-fenetre[open] .notif-carte') !== null", 'historique alimenté');

  for (const [width, height, nom] of [[390, 844, 'telephone'], [820, 1180, 'tablette'], [1440, 900, 'bureau']]) {
    for (const theme of ['clair', 'sombre']) {
      await ouvrir(width, height, theme);
      const ou = `${nom} ${theme}`;
      const m = await evaluer(`(() => {
        const d = document.querySelector('.notifications-fenetre[open]');
        return { largeur: ${liste}.scrollWidth - ${liste}.clientWidth, fenetre: d.scrollHeight - d.clientHeight,
          piles: d.querySelectorAll('.notif-rangee[data-pile]').length, jours: [...d.querySelectorAll('.notif-jour h2')].map((s) => s.textContent),
          bandeau: d.querySelector('.notif-bandeau')?.textContent ?? '', resume: d.querySelector('.notif-resume strong')?.textContent ?? '',
          masquees: d.textContent.includes('Masquée par vos réglages'), nul: /\\bnull\\b/.test(d.textContent),
          cibles: [...d.querySelectorAll('button, summary')].filter((b) => b.offsetParent && getComputedStyle(b).visibility !== 'hidden'
            && b.offsetHeight < 44).map((b) => (b.className || b.textContent) + ' ' + b.offsetHeight) };
      })()`);
      assert.ok(m.largeur <= 1 && m.fenetre <= 1, `${ou} : aucun débordement`);
      assert.ok(m.piles >= 1, `${ou} : piles`);
      assert.deepEqual(m.jours.slice(0, 2), ['Aujourd’hui', 'Hier']);
      assert.match(m.bandeau, /Stockage : envois Discord en pause jusqu’à \d\d:\d\d/);
      assert.match(m.resume, /^\d+ à regarder$/);
      assert.equal(m.masquees, false, `${ou} : les masquées attendent « Avancé »`);
      assert.equal(m.nul, false, ou);
      assert.deepEqual(m.cibles, [], `${ou} : cibles tactiles`);
      await capturer(`${nom}-${theme}`);
    }
  }

  await ouvrir(1180, 820, 'clair');
  await evaluer("(() => { document.querySelector('.notif-avance').open = true; document.querySelector('.notif-masquees').click(); })()");
  assert.equal(await evaluer(`${liste}.textContent.includes('Masquée par vos réglages')`), true);
  // Recherche : la saisie garde le focus et filtre la liste.
  await evaluer("(() => { const r = document.querySelector('.notif-recherche'); r.focus(); r.value = 'vpn'; r.dispatchEvent(new Event('input')); })()");
  assert.equal(await evaluer("document.activeElement?.classList.contains('notif-recherche')"), true, 'la recherche garde le focus');
  assert.equal(await evaluer("document.querySelectorAll('.notif-carte').length"), 1);

  // Pause Discord depuis le menu, puis « Reprendre ».
  await evaluer("document.querySelector('.notif-plus').click()");
  await evaluer("document.querySelector('.notif-menu [data-duree=\"1h\"]').click()");
  await attendre("!!document.querySelector('[data-focus=\"reprendre-reseau\"]')", 'pause Réseau');
  await evaluer("document.querySelector('[data-focus=\"reprendre-reseau\"]').click()");
  await attendre("!document.querySelector('[data-focus=\"reprendre-reseau\"]')", 'reprise');

  // « Ouvrir le Journal » ouvre Réglages sur la rubrique Journal (et pas sur son écran d’accueil).
  await ouvrir(1180, 820, 'clair');
  await evaluer("document.querySelector('.notif-rangee[data-securite] .notif-plus').click()");
  assert.equal(await evaluer("document.querySelector('.notif-menu [role=menuitem]:last-of-type').textContent"), 'Ouvrir le Journal');
  await evaluer("document.querySelector('.notif-menu [role=menuitem]:last-of-type').click()");
  await attendre("!document.querySelector('.notifications-fenetre[open]') && !!document.querySelector('.journal-lignes, .journal-vide, [class*=\"journal-\"]')", 'rubrique Journal');
  assert.deepEqual([...navigateur.erreurs], [], 'aucune erreur dans la console');
});

// Écritures en file : une fermeture ordinaire ne les abandonne pas ; un portail verrouillé (423) les arrête.
for (const verrou of [false, true]) {
  test(verrou ? 'après un 423, l’app se ferme et n’envoie plus rien' : 'les lots de « Tout marquer comme lu » partent encore après la fermeture',
    { skip: !chromium, timeout: 90_000 }, async (t) => {
      const dossier = await mkdtemp(join(tmpdir(), 'notifications-file-'));
      const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
      try {
        const depot = creerCentreNotifications(db);
        const maintenant = Date.now();
        for (let i = 0; i < 1200; i++) depot.ajouter({ type: 'raid', variante: 'incident', gravite: 'critique', date: maintenant - i * 1000, banniere: false });
      } finally { db.close(); }
      const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
      let navigateur;
      await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
      t.after(async () => {
        await navigateur?.fermer();
        await app.arreterModules?.();
        await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
        await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      });
      const origine = 'http://127.0.0.1:' + app.admin.address().port;
      navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
      const { appeler, evaluer } = navigateur;
      await appeler('Network.setCookie', { name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine, httpOnly: true });
      const attendre = async (expression, quoi, essais = 150) => {
        for (let i = 0; i < essais; i++) { if (await evaluer(expression)) return; await pause(40); }
        assert.fail('absent : ' + quoi);
      };
      await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
      await appeler('Page.navigate', { url: origine + '/' });
      await attendre("document.readyState === 'complete' && document.body?.classList.contains('session-ouverte')", 'portail prêt');
      await evaluer("document.querySelector('dialog.nouveautes-feuille[open]')?.close()");
      // Chaque lot « lire » est retardé (ou refusé en 423) pour que les suivants soient encore en file à la fermeture.
      await evaluer(`(() => { window.__lots = 0; const f = window.fetch;
        window.fetch = async (u, o) => { if (String(u).includes('/historique/lire')) { window.__lots++;
          if (${verrou}) return new Response('{}', { status: 423, headers: { 'Content-Type': 'application/json' } });
          await new Promise((r) => setTimeout(r, 300)); } return f(u, o); }; })()`);
      await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'notifications' } }))");
      await attendre("document.querySelectorAll('.notifications-fenetre[open] .notif-carte').length > 0", 'historique');
      await evaluer("document.querySelector('.notifications-fenetre [aria-label=\"Tout marquer comme lu\"]').click()");
      if (verrou) {
        await attendre("!document.querySelector('.notifications-fenetre')", 'fermeture sur 423');
        await pause(1200);
        assert.equal(await evaluer('window.__lots'), 1, 'aucun lot après le 423');
        assert.equal(await evaluer("document.querySelectorAll('[role=\"alert\"]:not(:empty)').length"), 0, 'aucune erreur affichée');
      } else {
        await evaluer("document.querySelector('.notifications-fenetre').close()");
        await attendre('window.__lots === 3', 'trois lots envoyés', 200);
        await pause(500);
        const lecture = new DatabaseSync(join(dossier, 'supervision.sqlite'), { readOnly: true });
        try { assert.equal(lecture.prepare('SELECT count(*) AS n FROM centre_notifications WHERE lu = 0').get().n, 0); }
        finally { lecture.close(); }
      }
    });
}

// Aperçu rapide (volet façon écran verrouillé) : les trois dernières non lues et l’accès à l’app, absent si l’app est désactivée.
for (const desactivee of [false, true]) {
  test(`le volet montre les trois dernières non lues${desactivee ? ', sans lien quand l’app est désactivée' : ' et ouvre l’app'}`, { skip: !chromium, timeout: 60_000 }, async (t) => {
    const dossier = await mkdtemp(join(tmpdir(), 'notifications-apercu-'));
    semer(dossier, Date.now());
    const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0', ...(desactivee && { MODULES_DESACTIVES: 'notifications' }) }, journal() {} });
    let navigateur;
    await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
    t.after(async () => {
      await navigateur?.fermer();
      await app.arreterModules?.();
      await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
      await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Network.setCookie', { name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine, httpOnly: true });
    const attendre = async (expression, quoi) => {
      for (let i = 0; i < 150; i++) { if (await evaluer(expression)) return; await pause(40); }
      assert.fail('absent : ' + quoi);
    };
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/' });
    await attendre("document.readyState === 'complete' && document.body?.classList.contains('session-ouverte') && !!document.getElementById('bouton-notifications')", 'portail prêt');
    await evaluer("document.querySelector('dialog.nouveautes-feuille[open]')?.close()");
    await evaluer("document.getElementById('bouton-notifications').click()");
    await attendre("document.querySelector('#centre-notifications[open]')?.querySelectorAll('[data-notification]').length > 0", 'volet');
    await pause(200);
    const m = await evaluer(`(() => { const v = document.querySelector('#centre-notifications');
      return { cartes: v.querySelectorAll('.notification-entree').length, statut: v.querySelector('.notifications-statut')?.textContent,
        bouton: !v.querySelector('.notifications-tout-afficher').hidden, toutEffacer: [...v.querySelectorAll('button')].some((b) => b.textContent === 'Tout effacer') }; })()`);
    assert.ok(m.cartes >= 1 && m.cartes <= 3, `trois cartes au plus (${m.cartes})`);
    assert.match(m.statut, /^3 dernières sur \d+ non lues$/);
    assert.equal(m.toutEffacer, false);
    assert.equal(m.bouton, !desactivee);
    if (!desactivee) {
      await evaluer("document.querySelector('.notifications-tout-afficher').click()");
      await attendre("!document.querySelector('#centre-notifications[open]') && !!document.querySelector('.notifications-fenetre[open] .notif-carte')", 'app Notifications');
    }
    assert.deepEqual([...navigateur.erreurs], [], 'aucune erreur dans la console');
  });
}
