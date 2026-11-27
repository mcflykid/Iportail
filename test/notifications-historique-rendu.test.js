import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';

const chromium = await trouverChromium();

test('Réglages > Notifications ouvre et filtre le journal local détaillé', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'notifications-historique-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: {}, journal() {} });
  let navigateur;
  try {
    const maintenant = Date.now();
    const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
    try {
      const centre = creerCentreNotifications(db);
      assert.ok(centre.ajouter({ type: 'raid', variante: 'incident', gravite: 'critique', date: maintenant - 60_000 }));
      assert.ok(centre.ajouter({ type: 'vpn', variante: 'retabli', gravite: 'info', date: maintenant - 20_000 }));
    } finally { db.close(); }

    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const session = app.auth.creerSession();
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    const attendre = async (expression, description = expression) => {
      for (let i = 0; i < 240; i++) {
        if (await evaluer(expression)) return;
        await pause(40);
      }
      throw new Error(`Élément attendu : ${description} · ${await evaluer('document.body?.innerText.slice(-500)')} · ${[...erreurs, ...echecs].join(', ')}`);
    };

    await appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: session.jeton });
    await appeler('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
    await appeler('Page.navigate', { url: origine + '/' });
    await attendre('document.readyState === "complete" && document.body.classList.contains("session-ouverte")', 'la session réelle est restaurée sur la page complète');
    assert.equal(await evaluer('Boolean(document.querySelector("#centre-notifications"))'), true, 'le Centre est installé pour cette session');

    await evaluer('document.querySelector("[data-systeme=reglages]")?.click()');
    await attendre('Boolean(document.querySelector("#reglages[open]"))', 'la fenêtre Réglages');
    await evaluer('document.querySelector("#reglages [data-destination=notifications]")?.click()');
    await attendre('document.querySelector("#reglages .ios-titre-barre")?.textContent === "Notifications"', 'la rubrique Notifications');
    await attendre('Boolean(document.querySelector("#reglages [data-destination=notif-historique]"))', 'l’entrée Historique détaillé');
    await evaluer('document.querySelector("#reglages [data-destination=notif-historique]")?.click()');
    await attendre('Boolean(document.querySelector("#centre-notifications[open] .notification-carte"))', 'le Centre ouvert après fermeture de Réglages');

    const initial = await evaluer(`(() => {
      const centre=document.querySelector('#centre-notifications');
      const cartes=[...centre.querySelectorAll('.notification-carte')].map((n)=>n.textContent);
      const select=centre.querySelector('[aria-label="Filtrer par catégorie"]');
      const options=[...select.options].map((o)=>[o.value,o.textContent]);
      const dates=[...centre.querySelectorAll('.notification-age')].map((n)=>n.dateTime);
      return {titre:centre.querySelector('h1')?.textContent,cartes,options,dates,reglagesOuvert:Boolean(document.querySelector('#reglages[open]'))};
    })()`);
    assert.equal(initial.titre, 'Notifications');
    assert.equal(initial.reglagesOuvert, false, 'le dialogue Réglages est fermé avant l’ouverture du Centre');
    assert.equal(initial.cartes.length, 2);
    assert.ok(initial.cartes.some((texte) => texte.includes('RAID') && texte.includes('Le RAID de Nexus est dégradé.')));
    assert.ok(initial.cartes.some((texte) => texte.includes('VPN Gluetun') && texte.includes('Le VPN est de nouveau sécurisé.')));
    assert.ok(initial.options.some(([id, nom]) => id === 'serveur' && nom === 'Serveur'));
    assert.ok(initial.options.some(([id, nom]) => id === 'reseau' && nom === 'Réseau'));
    assert.deepEqual(initial.dates.sort(), [new Date(maintenant - 60_000).toISOString(), new Date(maintenant - 20_000).toISOString()].sort());

    const requetesCentreAvantRecherche = await evaluer(`performance.getEntriesByType('resource').filter((r)=>r.name.includes('/notifications/centre')).length`);
    await evaluer(`(() => {
      const select=document.querySelector('#centre-notifications [aria-label="Filtrer par catégorie"]');
      select.value='serveur'; select.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    assert.deepEqual(await evaluer(`(() => [...document.querySelectorAll('#centre-notifications .notification-carte')].map((n)=>n.textContent.includes('RAID')))()`), [true]);
    assert.match(await evaluer('document.querySelector("#centre-notifications [role=status]")?.textContent'), /1 événement affiché/);

    await evaluer(`(() => {
      const select=document.querySelector('#centre-notifications [aria-label="Filtrer par catégorie"]');
      select.value=''; select.dispatchEvent(new Event('change',{bubbles:true}));
      const recherche=document.querySelector('#centre-notifications [aria-label="Rechercher un événement"]');
      recherche.value='VPN est de nouveau sécurisé'; recherche.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    const trouve = await evaluer(`(() => [...document.querySelectorAll('#centre-notifications .notification-carte')].map((n)=>n.textContent))()`);
    assert.equal(trouve.length, 1);
    assert.ok(trouve[0].includes('Le VPN est de nouveau sécurisé.'));
    const requetesCentreApresRecherche = await evaluer(`performance.getEntriesByType('resource').filter((r)=>r.name.includes('/notifications/centre')).length`);
    assert.equal(requetesCentreApresRecherche, requetesCentreAvantRecherche, 'filtrer et rechercher restent locaux');

    await evaluer(`(() => {
      const recherche=document.querySelector('#centre-notifications [aria-label="Rechercher un événement"]');
      recherche.value='aucun résultat'; recherche.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    assert.equal(await evaluer('document.querySelector("#centre-notifications [role=status]")?.textContent'), 'Aucun événement pour ces filtres.');
    assert.deepEqual([...erreurs], [], 'aucune erreur JavaScript dans le parcours');
    assert.deepEqual([...echecs], [], 'aucun échec réseau dans le parcours');
  } finally {
    await navigateur?.fermer();
    for (const serveur of [app.admin, app.publique]) {
      serveur.closeAllConnections?.();
      if (serveur.listening) await new Promise((resolve) => serveur.close(resolve));
    }
    app.connexions?.fermer?.();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
