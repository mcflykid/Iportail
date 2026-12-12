import assert from 'node:assert/strict';
import test from 'node:test';
import { creerImprimanteIPP, decoderLectureIPP } from '../server/prive/sources/ipp.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

function attribut(tag, nom, valeur) {
  const cle = Buffer.from(nom);
  const donnees = typeof valeur === 'number' ? Buffer.alloc(4) : Buffer.from(valeur);
  if (typeof valeur === 'number') donnees.writeInt32BE(valeur);
  return Buffer.concat([Buffer.from([tag, 0, cle.length]), cle, Buffer.from([0, donnees.length]), donnees]);
}

const reponse = Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 1, 4]),
  attribut(0x23, 'printer-state', 4), attribut(0x42, 'marker-names', 'Black'),
  attribut(0x42, '', 'Tri-color'), attribut(0x21, 'marker-levels', 65),
  attribut(0x21, '', 20), Buffer.from([3])]);

test('HP : IPP natif retrouve l’état et les pourcentages des capteurs HA simulés', async () => {
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://127.0.0.1' }, async (url, requete) => {
    assert.equal(url.href, 'http://127.0.0.1:631/');
    assert.equal(requete.redirect, 'manual');
    assert.equal(requete.body.readUInt16BE(2), 0x0b);
    for (const champ of ['ipp://127.0.0.1:631/', 'marker-levels', 'printer-up-time']) {
      assert.ok(requete.body.includes(champ));
    }
    return new Response(reponse, { headers: { 'Content-Type': 'application/ipp' } });
  });
  const ha = { etat: 'printing', noir: 65, couleur: 20 };
  const mesures = await lire();
  assert.deepEqual(mesures, [['État', { printing: 'Impression' }[ha.etat]], ['Encre N.', ha.noir, '%'],
    ['Encre coul', ha.couleur, '%'], ['Connexion', 'En ligne']]);
  assert.throws(() => decoderLectureIPP(reponse.subarray(0, -3)), /IPP invalide/);
});

test('IPP refuse les redirections et les corps qui ne sont pas des réponses IPP', async () => {
  for (const reponse of [new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }),
    new Response('page HTML', { headers: { 'Content-Type': 'text/html' } })]) {
    const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://127.0.0.1' }, async () => reponse);
    await assert.rejects(lire, /indisponible/);
  }
});

test('IPP ne devine pas l’encre et traduit les raisons et le compteur annoncés', async () => {
  const partielle = Buffer.concat([reponse.subarray(0, 9),
    attribut(0x23, 'printer-state', 5), attribut(0x44, 'printer-state-reasons', 'media-empty-error'),
    attribut(0x44, '', 'media-jam-error'), attribut(0x21, 'printer-impressions-completed', 172), Buffer.from([3])]);
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://127.0.0.1' },
    async () => new Response(partielle, { headers: { 'Content-Type': 'application/ipp' } }));
  assert.deepEqual((await lire()).slice(4), [['Bac', 'Vide'], ['Papier', 'Bourrage'], ['Impressions', 172]]);
});

test('IPP refuse un excès de données', async () => {
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://127.0.0.1' },
    async () => new Response(Buffer.alloc(262145), { headers: { 'Content-Type': 'application/ipp' } }));
  await assert.rejects(lire, /trop volumineuse/);
});

// ---------- Trames d'une imprimante fictive ----------
const groupe = (tag, ...attributs) => Buffer.concat([Buffer.from([tag]), ...attributs]);
function trameHP({ statut = 0x0001, niveaux = [87, 52], etat = 3, raisons = ['none'], modele } = {}) {
  const entete = Buffer.from([2, 0, statut >> 8, statut & 255, 0, 0, 0, 1]);
  return Buffer.concat([entete,
    groupe(1, attribut(0x47, 'attributes-charset', 'utf-8'), attribut(0x48, 'attributes-natural-language', 'en'),
      attribut(0x41, 'status-message', 'successful-ok-ignored-or-substituted-attributes')),
    // L'attribut demandé qu'elle ne connaît pas revient en groupe 5 avec la valeur « non pris en charge » (0x10).
    groupe(5, attribut(0x10, 'printer-impressions-completed', '')),
    groupe(4, ...(etat === null ? [] : [attribut(0x23, 'printer-state', etat)]),
      ...(modele ? [attribut(0x41, 'printer-make-and-model', modele)] : []),
      ...raisons.map((r, i) => attribut(0x44, i === 0 ? 'printer-state-reasons' : '', r)),
      attribut(0x42, 'marker-names', 'black ink'), attribut(0x42, '', 'tri-color ink'),
      attribut(0x42, 'marker-colors', '#000000'), attribut(0x42, '', '#00FFFF#FF00FF#FFFF00'),
      attribut(0x21, 'marker-levels', niveaux[0]), attribut(0x21, '', niveaux[1]),
      attribut(0x21, 'printer-up-time', 123456), attribut(0x45, 'printer-more-info', 'http://198.51.100.7:80/')),
    Buffer.from([3])]);
}
const ipp = (octets) => new Response(octets, { headers: { 'Content-Type': 'application/ipp' } });
const CONFIG = { IMPRIMANTE_URL: 'http://imprimante.invalid' };
const LEDM_NOIR = '<ConsumableConfigDyn><ConsumableInfo>' +
  '<ConsumableTypeEnum>inkCartridge</ConsumableTypeEnum><ConsumableLabelCode>K</ConsumableLabelCode>' +
  '<ConsumablePercentageLevelRemaining>39</ConsumablePercentageLevelRemaining></ConsumableInfo></ConsumableConfigDyn>';

test('HP : IPP complète l’état LEDM absent en conservant les niveaux LEDM', async () => {
  const appels = [];
  const lire = creerImprimanteIPP({ ...CONFIG, HP_DESKJET_URL: CONFIG.IMPRIMANTE_URL }, async (url, options) => {
    appels.push(options.method ?? 'GET');
    if (options.method === 'POST') return ipp(trameHP({ etat: 4 }));
    const xml = url.pathname.includes('Consumable') ? LEDM_NOIR : '<ProductStatusDyn />';
    return new Response(xml, { headers: { 'Content-Type': 'text/xml' } });
  });
  assert.deepEqual(await lire(), [['État', 'Impression'], ['Encre N.', 39, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
  assert.deepEqual(appels, ['GET', 'GET', 'GET', 'POST']);
});

test('HP : une réponse IPP sans état ne masque pas celui du chemin suivant quand LEDM n’en donne pas', async () => {
  const chemins = [];
  const lire = creerImprimanteIPP({ ...CONFIG, HP_DESKJET_URL: CONFIG.IMPRIMANTE_URL }, async (url, options) => {
    if (options.method === 'POST') {
      chemins.push(url.pathname);
      if (url.pathname === '/ipp/print') return ipp(trameHP({ etat: 3, niveaux: [-2, -2] }));
      return ipp(trameHP({ etat: null, raisons: [] }));
    }
    const xml = url.pathname.includes('Consumable') ? LEDM_NOIR
      : '<ProductStatusDyn><Status><StatusCategory>genuineHP</StatusCategory></Status></ProductStatusDyn>';
    return new Response(xml, { headers: { 'Content-Type': 'text/xml' } });
  });
  assert.deepEqual(await lire(), [['État', 'Au repos'], ['Encre N.', 39, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
  assert.deepEqual(chemins, ['/', '/', '/ipp/print']);
  chemins.length = 0;
  assert.deepEqual(await lire(), [['État', 'Au repos'], ['Encre N.', 39, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
  assert.deepEqual(chemins, ['/ipp/print', '/']);
});

test('HP : une coupure après un relevé IPP partiel laisse essayer le dernier chemin', async () => {
  let appels = 0;
  const lire = creerImprimanteIPP(CONFIG, async (url, options) => {
    if (options.method !== 'POST') return new Response(null, { status: 404 });
    appels++;
    if (url.pathname === '/ipp/print') return ipp(trameHP({ etat: 3, niveaux: [-2, -2] }));
    if (appels === 2) throw new TypeError('fetch failed');
    return ipp(trameHP({ etat: null, raisons: [] }));
  });
  assert.deepEqual(await lire(), [['État', 'Au repos'], ['Encre N.', 87, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
  assert.equal(appels, 3);
});

test('HP : le premier affichage sert l’encre pendant la collecte de l’état IPP', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const chemins = [];
  const sources = creerSourcesPrivees({ env: CONFIG, appelerHttp: async (url, options) => {
    if (options.method !== 'POST') return new Response(null, { status: 404 });
    chemins.push(url.pathname);
    await new Promise(resoudre => setTimeout(resoudre, 5_200));
    return ipp(chemins.length === 1 ? trameHP({ etat: null, raisons: [] }) : trameHP({ etat: 3, niveaux: [-2, -2] }));
  } });
  let premier;
  const lecture = sources.lire('service', 'imprimante').then(
    resultat => { premier = resultat; }, erreur => { premier = erreur; });
  await new Promise(resoudre => setImmediate(resoudre));
  assert.deepEqual(chemins, ['/']);
  t.mock.timers.tick(5_200);
  await new Promise(resoudre => setImmediate(resoudre));
  assert.deepEqual(chemins, ['/', '/']);
  t.mock.timers.tick(4_700);
  await new Promise(resoudre => setImmediate(resoudre));
  const avantLimite = premier !== undefined;
  t.mock.timers.tick(100);
  await lecture;
  const valeurs = etat => [{ libelle: 'État', valeur: etat }, { libelle: 'Encre N.', valeur: 87, unite: '%' },
    { libelle: 'Encre coul', valeur: 52, unite: '%' }, { libelle: 'Connexion', valeur: 'En ligne' }];
  assert.deepEqual(premier.valeurs, valeurs('État non communiqué'), `Premier affichage : ${premier.statut ?? premier.etat}`);
  assert.ok(avantLimite);

  t.mock.timers.tick(400);
  await sources.dernierEtat('service', 'imprimante').attendre();
  assert.deepEqual((await sources.lire('service', 'imprimante')).valeurs, valeurs('Au repos'));
  assert.deepEqual(chemins, ['/', '/']);
});

test('HP : lorsque IPP ne fournit pas d’état, LEDM peut compléter le relevé sur le même hôte', async () => {
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: CONFIG.IMPRIMANTE_URL + ':631/ipp/print' }, async (url, options) => {
    if (options.method === 'POST') return ipp(trameHP({ etat: null, raisons: [] }));
    assert.equal(url.origin, CONFIG.IMPRIMANTE_URL);
    const xml = url.pathname.includes('Consumable') ? '<ConsumableConfigDyn />'
      : '<ProductStatusDyn><Status><StatusCategory>inPowerSave</StatusCategory></Status></ProductStatusDyn>';
    return new Response(xml, { headers: { 'Content-Type': 'text/xml' } });
  });
  assert.deepEqual(await lire(), [['État', 'En veille'], ['Encre N.', 87, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
});

test('HP : LEDM fournit l’état et IPP l’encre quand les consommables LEDM sont indisponibles', async () => {
  const adresse = CONFIG.IMPRIMANTE_URL + ':631/ipp/print';
  for (const configurationHP of [{}, { HP_DESKJET_URL: CONFIG.IMPRIMANTE_URL }]) {
    const lire = creerImprimanteIPP({ IMPRIMANTE_URL: adresse, ...configurationHP }, async (url, options) => {
      if (options.method === 'POST') return ipp(trameHP({ etat: null, raisons: [] }));
      if (!url.pathname.includes('Status')) return new Response(null, { status: 404 });
      return new Response('<ProductStatusDyn><StatusCategory>inPowerSave</StatusCategory></ProductStatusDyn>',
        { headers: { 'Content-Type': 'text/xml' } });
    });
    assert.deepEqual(await lire(), [['État', 'En veille'], ['Encre N.', 87, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
  }
});

test('IPP distingue un avertissement papier de la porte ouverte qui bloque l’impression', async () => {
  const lire = creerImprimanteIPP(CONFIG, async () => ipp(trameHP({ etat: 5, raisons: ['door-open-error', 'media-empty-warning'] })));
  const mesures = new Map(await lire());
  assert.equal(mesures.get('État'), 'Arrêtée');
  assert.equal(mesures.get('Motif'), 'Porte ouverte');
  assert.equal(mesures.get('Bac'), undefined);
  assert.equal(mesures.get('Avertissement papier'), 'Bac vide.');
});

test('HP : le statut IPP et ses raisons distinguent repos, veille, impression et erreur', async () => {
  for (const [etat, raisons, statut, motif] of [
    [3, ['none'], 'Au repos', undefined],
    [3, ['power-save-report'], 'En veille', undefined],
    [4, ['none'], 'Impression', undefined],
    [5, ['door-open-error'], 'Arrêtée', 'Porte ouverte'],
    [5, ['power-save-report', 'paused'], 'Arrêtée', 'Imprimante en pause'],
    [5, ['power-save-report'], 'Arrêtée', undefined],
    [5, ['shutdown'], 'Arrêtée', 'Imprimante arrêtée'],
    [3, ['media-jam-warning'], 'Au repos', undefined],
    [4, ['marker-supply-low'], 'Impression', undefined],
    [null, ['cover-open-error'], 'Arrêtée', 'Capot ouvert'],
    [null, ['none'], 'État non communiqué', undefined],
    [0, ['none'], 'État non communiqué', undefined],
  ]) {
    const lire = creerImprimanteIPP(CONFIG, async () => ipp(trameHP({ etat, raisons })));
    const mesures = new Map(await lire());
    assert.equal(mesures.get('État'), statut, raisons.join(', '));
    assert.equal(mesures.get('Motif'), motif);
    assert.equal(mesures.get('Encre N.'), 87);
    assert.equal(mesures.get('Connexion'), 'En ligne');
  }
});

test('HP : réponse 0x0001 (attribut ignoré) lue, encre noire et tri-color, URL de gestion jamais reprise', async () => {
  const lignes = await creerImprimanteIPP(CONFIG, async () => ipp(trameHP()))();
  assert.deepEqual(lignes, [['État', 'Au repos'], ['Encre N.', 87, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']]);
  assert.ok(!JSON.stringify(lignes).includes('192.168'));
});

test('HP : niveaux inconnus (-2) et consommable bas n’affichent pas de faux pourcentage', async () => {
  const lire = creerImprimanteIPP(CONFIG, async () => ipp(trameHP({ niveaux: [-2, 10], raisons: ['marker-supply-low-warning', 'cover-open-error'] })));
  assert.deepEqual(await lire(), [['État', 'Arrêtée'], ['Encre N.', '—'], ['Encre coul', 10, '%'],
    ['Connexion', 'En ligne'], ['Consommables', 'Niveau bas'], ['Motif', 'Capot ouvert']]);
});

test('HP : une adresse d’imprimante qui ne correspond pas au chemin est refusée (0x0406), le bon couple est trouvé puis mémorisé', async () => {
  const appels = [];
  const lire = creerImprimanteIPP(CONFIG, async (url, requete) => {
    const uri = requete.body.toString('latin1').match(/ipp:\/\/[a-z.:0-9]+(\/[a-z/]*)/)[1];
    appels.push(url.pathname + ' ' + uri);
    // Cette imprimante n'accepte que « / » avec l'adresse « /ipp/print ».
    return ipp(url.pathname === '/' && uri === '/ipp/print' ? trameHP() : trameHP({ statut: 0x0406 }));
  });
  assert.equal((await lire())[0][1], 'Au repos');
  assert.deepEqual(appels, ['/ /', '/ /ipp/print']);
  appels.length = 0;
  await lire();
  assert.deepEqual(appels, ['/ /ipp/print']);
});

test('HP : un refus sur tous les chemins reste une erreur « indisponible », pas un état hors ligne', async () => {
  await assert.rejects(creerImprimanteIPP(CONFIG, async () => ipp(trameHP({ statut: 0x0400 }))), /refusée/);
  await assert.rejects(creerImprimanteIPP(CONFIG, async () => new Response('non', { status: 404 })), /indisponible/);
});

test('HP en veille : IPP et le repli LEDM sans réponse gardent le dernier niveau d’encre connu', async () => {
  let vivante = true, appels = 0, maintenant = Date.parse('2026-11-25T11:42:00Z');
  const lire = creerImprimanteIPP(CONFIG, async () => {
    appels++;
    if (vivante) return ipp(trameHP());
    throw new TypeError('fetch failed');
  }, () => maintenant);
  await lire();
  vivante = false; appels = 0; maintenant += 3_600_000;
  assert.deepEqual(await lire(), [['État', 'Veille ou injoignable'], ['Encre N.', 87, '%'], ['Encre coul', 52, '%'],
    ['Connexion', 'Hors ligne'], ['Dernier relevé', '12:42']]);
  assert.equal(appels, 4); // IPP, puis les trois GET HP LEDM limités au même hôte.
  // Sans relevé préalable : niveaux inconnus, aucune heure inventée.
  const neuve = creerImprimanteIPP(CONFIG, async () => { throw new TypeError('fetch failed'); });
  assert.deepEqual(await neuve(), [['État', 'Veille ou injoignable'], ['Encre N.', '—'], ['Encre coul', '—'], ['Connexion', 'Hors ligne']]);
});

test('IPP : le modèle déclaré par une autre imprimante est utilisable sans adresse de gestion', async () => {
  const valeurs = await creerImprimanteIPP(CONFIG, async () => ipp(trameHP({ modele: 'Laser Quartz 42' })))();
  assert.ok(valeurs.some(([nom, modele]) => nom === 'Modèle' && modele === 'Laser Quartz 42'));
  assert.doesNotMatch(JSON.stringify(valeurs), /192\.168/);
});

test('la pastille HP réutilise le relevé imprimante quand l’interface Web ne répond pas', async () => {
  let ippLus = 0, webLus = 0;
  const sources = creerSourcesPrivees({
    env: { IMPRIMANTE_URL: 'http://imprimante.invalid:631/ipp/print', HP_DESKJET_URL: 'http://site-imprimante.invalid/' },
    appelerHttp: async (url) => {
      if (new URL(url).port === '631') { ippLus++; return ipp(trameHP()); }
      webLus++;
      return new Response(null, { status: 503 });
    },
  });
  assert.equal((await sources.lire('service', 'imprimante')).demo, false);
  assert.deepEqual(await sources.lire('appareil', 'hp'), { etat: 'ok', ms: null });
  assert.equal(ippLus, 1, 'l’état de l’imprimante est partagé avec le widget');
  assert.equal(webLus, 0, 'une interface Web indisponible ne rend pas le relevé IPP invalide');
});

for (const [raisons, etat] of [[['none'], 'Au repos'], [['power-save-report'], 'En veille']]) {
  test(`HP : encre seule et coupure du chemin racine, premier relevé « ${etat} »`, async () => {
    const chemins = [];
    const lire = creerImprimanteIPP({ ...CONFIG, HP_DESKJET_URL: CONFIG.IMPRIMANTE_URL }, async (url, options) => {
      if (options.method !== 'POST') {
        return new Response(url.pathname.includes('Consumable') ? LEDM_NOIR : '<ProductStatusDyn />',
          { headers: { 'Content-Type': 'text/xml' } });
      }
      chemins.push(url.pathname);
      if (url.pathname === '/') throw new TypeError('lecture interrompue');
      return ipp(trameHP({ raisons }));
    });
    const attendu = [['État', etat], ['Encre N.', 39, '%'], ['Encre coul', 52, '%'], ['Connexion', 'En ligne']];
    assert.deepEqual(await lire(), attendu);
    assert.deepEqual(chemins, ['/', '/ipp/print']);
    chemins.length = 0;
    assert.deepEqual(await lire(), attendu);
    assert.deepEqual(chemins, ['/ipp/print']);
  });
}

test('HP : le repos IPP ne masque ni le capot ouvert ni la veille indiqués par LEDM', async () => {
  for (const [categorie, etat, motif] of [['closeDoorOrCover', 'Arrêtée', 'Porte ou capot ouvert'], ['inPowerSave', 'En veille']]) {
    const lire = creerImprimanteIPP({ ...CONFIG, HP_DESKJET_URL: CONFIG.IMPRIMANTE_URL }, async (url, options) => {
      if (options.method === 'POST') return ipp(trameHP());
      if (!url.pathname.includes('Status')) return new Response(null, { status: 404 });
      return new Response(`<ProductStatusDyn><StatusCategory>${categorie}</StatusCategory></ProductStatusDyn>`,
        { headers: { 'Content-Type': 'text/xml' } });
    });
    const mesures = new Map(await lire());
    assert.equal(mesures.get('État'), etat);
    assert.equal(mesures.get('Motif'), motif);
    assert.equal(mesures.get('Encre N.'), 87);
    assert.equal(mesures.get('Encre coul'), 52);
  }
});
