// Recette navigateur de l’app Notifications (Chromium, données fictives) : iPad, bureau et téléphone, clair et sombre.
// Filtres et détail tiennent sur l’écran (seule la liste défile), piles et sécurité, parcours compact.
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

test('l’app Notifications tient sur un écran en tablette et bureau, et se parcourt en compact', { skip: !chromium, timeout: 120_000 }, async (t) => {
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

  for (const [width, height, theme] of [[390, 844, 'clair'], [1280, 840, 'sombre']]) {
    historiqueVide = true;
    await ouvrir(width, height, theme, false);
    const filtres = '.notifications-fenetre[open] .notif-laterale';
    assert.doesNotMatch(await evaluer(`document.querySelector('${filtres}').innerText`), /null/);
    assert.equal(await evaluer(`document.querySelector('${filtres} [aria-label="Gravité"]').innerText.includes('Critiques')`), true);
    assert.equal(await evaluer(`document.querySelector('${filtres}').textContent.includes('Sources')`), false);
    assert.equal(await evaluer("document.querySelector('.notif-liste .notif-etat').innerText"), 'Aucune notification ces 7 derniers jours.');

    historiqueVide = false;
    await evaluer("document.dispatchEvent(new Event('visibilitychange'))");
    await attendre("document.querySelector('.notifications-fenetre[open] .notif-carte') !== null", 'historique alimenté');
    assert.equal(await evaluer(`[...document.querySelectorAll('${filtres} h2')].some((h) => h.textContent === 'Sources')`), true);
    assert.ok(await evaluer(`document.querySelector('${filtres} [data-focus^="source-"]').innerText`));
  }

  const mesurer = () => evaluer(`(() => {
    const d = document.querySelector('.notifications-fenetre[open]');
    const depasse = (s) => { const n = d.querySelector(s); return n && getComputedStyle(n).display !== 'none' ? n.scrollHeight - n.clientHeight : 0; };
    const cartes = [...d.querySelectorAll('.notif-carte')];
    // Contraste du texte ou du pictogramme posé sur une teinte d’état (pastilles de compte, tuiles).
    const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (c) => rgb(c).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [.2126, .7152, .0722][i], 0);
    const ratio = (a, f) => { const [x, y] = [lum(a), lum(f)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
    const contrastes = [...d.querySelectorAll('.notif-badge, .notif-tuile')].map((n) => ratio(getComputedStyle(n).color, getComputedStyle(n).backgroundColor));
    return { contraste: Math.min(...contrastes), laterale: depasse('.notif-laterale'), detail: depasse('.notif-detail'), fenetre: d.scrollHeight - d.clientHeight,
      cartes: cartes.length, piles: cartes.filter((c) => c.hasAttribute('data-pile')).length,
      securite: cartes.filter((c) => c.hasAttribute('data-securite')).length, verrous: d.querySelectorAll('.notif-carte .notif-verrou').length,
      jours: [...d.querySelectorAll('.notif-jour > h2 > span')].map((s) => s.textContent),
      bandeau: d.querySelector('.notif-bandeau')?.textContent ?? '', masquees: d.querySelectorAll('.notif-carte[data-masquee]').length,
      coupes: [...d.querySelectorAll('.notif-ligne-libelle, .notif-segmente button')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
      cibles: [...d.querySelectorAll('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 27).map((b) => b.className) };
  })()`);

  for (const [width, height, nom] of [[1180, 820, 'ipad-paysage'], [1366, 1024, 'ipad13-paysage'], [1440, 900, 'bureau']]) {
    for (const theme of ['clair', 'sombre']) {
      await ouvrir(width, height, theme);
      const m = await mesurer();
      const ou = `${nom} ${theme}`;
      assert.ok(m.laterale <= 1, `${ou} : filtres sur un écran (${m.laterale} px de trop)`);
      assert.ok(m.detail <= 1, `${ou} : détail sur un écran (${m.detail} px de trop)`);
      assert.ok(m.fenetre <= 1, `${ou} : la fenêtre ne défile pas`);
      assert.deepEqual(m.coupes, [], `${ou} : libellés entiers`);
      assert.ok(m.contraste >= 4.5, `${ou} : contraste des pastilles et tuiles (${m.contraste.toFixed(2)})`);
      assert.deepEqual(m.cibles, [], `${ou} : cibles tactiles`);
      assert.ok(m.piles >= 2, `${ou} : piles de notifications répétées (${m.piles})`);
      assert.equal(m.securite, m.verrous, `${ou} : chaque alerte de sécurité porte son cadenas`);
      assert.deepEqual(m.jours.slice(0, 2), ['Aujourd’hui', 'Hier']);
      assert.match(m.bandeau, /Stockage jusqu’à \d\d:\d\d/);
      assert.equal(m.masquees, 1, `${ou} : l’entrée coupée reste visible, marquée`);
      await capturer(`${nom}-${theme}`);
    }
  }

  // Sécurité : ni « Effacer » ni pause ; une source ordinaire : Effacer et durées de pause.
  await ouvrir(1180, 820, 'clair');
  await evaluer("document.querySelector('.notif-carte[data-securite]').click()");
  await pause(200);
  assert.equal(await evaluer("!!document.querySelector('.notif-detail [data-focus=\"effacer\"]')"), false);
  assert.equal(await evaluer("document.querySelectorAll('.notif-detail [data-focus^=\"pause-\"]').length"), 0);
  await evaluer("[...document.querySelectorAll('.notif-carte')].find((c) => c.getAttribute('aria-label').includes('Conteneurs')).click()");
  await pause(200);
  assert.equal(await evaluer("document.querySelectorAll('.notif-detail [data-focus^=\"pause-\"]').length"), 4);
  assert.equal(await evaluer("document.activeElement?.dataset.focus?.startsWith('pile-')"), true, 'le focus reste sur la carte choisie');
  await evaluer("[...document.querySelectorAll('.notif-carte')].find((c) => c.textContent.includes('Impression terminée')).click()");
  await attendre("document.querySelector('.notif-detail h2')?.textContent === 'Anycubic'", 'détail Anycubic');
  assert.equal(await evaluer("!!document.querySelector('.notif-detail [data-focus=effacer]')"), true);
  assert.equal(await evaluer("!!document.querySelector('#notif-titre-pause')"), false);
  // Filtre « Sécurité » : seules les alertes de sécurité restent.
  await evaluer("document.querySelector('[data-focus=\"affichage-securite\"]').click()");
  await pause(150);
  assert.equal(await evaluer("[...document.querySelectorAll('.notif-carte')].every((c) => c.hasAttribute('data-securite'))"), true);
  assert.equal(await evaluer("document.activeElement?.dataset.focus"), 'affichage-securite', 'le focus revient sur le filtre');

  // Recherche : la saisie garde le focus et filtre la liste.
  await evaluer("document.querySelector('[data-focus=\"affichage-toutes\"]').click()");
  await evaluer("(() => { const r = document.querySelector('.notif-recherche'); r.focus(); r.value = 'vpn'; r.dispatchEvent(new Event('input')); })()");
  await pause(150);
  assert.equal(await evaluer("document.activeElement?.classList.contains('notif-recherche')"), true, 'la recherche garde le focus');
  assert.equal(await evaluer("document.querySelectorAll('.notif-carte').length"), 1);

  // Compact : liste, puis détail avec retour nommé, puis retour à la liste.
  for (const theme of ['clair', 'sombre']) {
    await ouvrir(390, 844, theme);
    assert.equal(await evaluer("getComputedStyle(document.querySelector('.notif-detail')).display"), 'none');
    await capturer(`telephone-liste-${theme}`);
    await evaluer("document.querySelector('.notif-carte[data-pile]').click()");
    await pause(200);
    assert.equal(await evaluer("getComputedStyle(document.querySelector('.notif-liste')).display"), 'none');
    assert.equal(await evaluer("document.activeElement?.dataset.focus"), 'retour');
    await capturer(`telephone-detail-${theme}`);
    await evaluer("document.querySelector('.notif-retour').click()");
    await pause(200);
    assert.notEqual(await evaluer("getComputedStyle(document.querySelector('.notif-liste')).display"), 'none');
  }
  // « Ouvrir le Journal » ouvre Réglages sur la rubrique Journal (et pas sur son écran d’accueil).
  await ouvrir(1180, 820, 'clair');
  await evaluer("document.querySelector('.notif-carte[data-securite]').click()");
  await pause(150);
  assert.equal(await evaluer("document.querySelector('.notif-detail [data-focus=\"ouvrir\"]').textContent"), 'Ouvrir le Journal');
  await evaluer("document.querySelector('.notif-detail [data-focus=\"ouvrir\"]').click()");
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
