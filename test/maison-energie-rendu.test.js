import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('Maison → Énergie garde la navigation fixe et des graphiques lisibles', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-energie-rendu-'));
  const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: dossier, role: 'prive', env: {}, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-maison-energie') {
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
        '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/modules/maison/maison.css"><body class="session-ouverte"><aside id="widgets"></aside><dialog class="maison-fenetre fenetre-plein-ecran" open><header class="maison-entete"><h1>Maison</h1></header><main class="maison-contenu"><section class="maison-panneau" id="energie"></section></main><nav class="maison-onglets"><button>Lumières</button><button>Caméras</button><button aria-selected="true">Énergie</button><button>Activité</button><button>Appareils</button></nav></dialog></body></html>');
    }
    return gerer(req, res);
  });

  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    const session = app.auth.creerSession();
    await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
    await appeler('Page.navigate', { url: origine + '/temoin-maison-energie' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(`(async () => {
      const donnees = {
        jours: Array.from({length: 480}, (_, i) => ({date: new Date(Date.UTC(2025, 7, i + 1)).toISOString().slice(0,10), wh: i === 479 ? 0 : 4200 + i * 17})),
        courbe: {date: '2026-11-27', intervalleMinutes: 30, points: Array.from({length: 48}, (_, i) => ({heure: new Date(Date.UTC(2026, 10, 27, 0, (i + 1) * 30)).toISOString().slice(11,16), w: 300 + i * 11})).filter((p) => p.heure !== '12:00')},
        repartition: {'2026-11-27': {hcWh: 15000, hpWh: 21000}},
        puissanceMax: {va: 5100}, contrat: {offre: 'Base', creuses: '22 h – 6 h'},
        cout: {hier: {euros: 3.25, estimee: false, whCreuses: 15000, whPleines: 21000},
          mois: {euros: 42.15, estimee: true, joursConnus: 24},
          taxesMois: {energieHt: 23.5, accise: 5.2, abonnementHt: 12.4, tva: 8.75, totalTtc: 49.85, partiel: false},
          historique: Array.from({length: 36}, (_, i) => ({mois: new Date(Date.UTC(2023, i, 15)).toISOString().slice(0,7), wh: 52000, hcWh: 24000, hpWh: 28000, energieTtc: 17, abonnementTtc: 16, totalTtc: 33}))}
      };
      const {vueEnergie, NAVIGATION_ENERGIE} = await import('/app/modules/maison/maison-energie.js');
      const {DEMO_ENERGIE} = await import('/app/maison-energie.js');
      const root = document.querySelector('#energie');
      const navigation = { ...NAVIGATION_ENERGIE };
      function dessiner(linky = donnees, appareils = DEMO_ENERGIE) {
        root.replaceChildren(vueEnergie(appareils, 'jour', () => {}, '', () => {}, linky, navigation, (cle, valeur) => {
          navigation[cle === 'analyse' ? 'periodeLinky' : cle] = valeur;
          dessiner(linky, appareils);
          const selecteur = cle === 'vue' ? '[aria-selected="true"]' : cle === 'periodeLinky' ? '[aria-pressed="true"]' : '[data-energie-champ="' + cle + '"]';
          root.querySelector(selecteur)?.focus({ preventScroll: true });
        }));
      }
      dessiner();
      window.dessinerEnergie = dessiner;
      window.navigationEnergie = navigation;
      window.energieDonneesLinky = donnees;
      const {carteEnedis} = await import('/app/widget-enedis.js');
      const widgets = document.querySelector('#widgets');
      widgets.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),364px));gap:12px;max-width:1116px';
      window.rendreCarteEnedisTest = (variante, w, h, exemple = donnees) => {
        widgets.replaceChildren();
        const article = carteEnedis('Électricité', {w,h,apercu:true,exemple:{...exemple,alerte:'indisponible'}},
          {variante,maintenant:()=>Date.parse('2026-11-24T10:00:00Z')});
        article.style.cssText = 'width:' + (w === 2 ? 172 : 364) + 'px;height:' + (h === 2 ? 172 : 364) + 'px;min-width:0';
        widgets.append(article);
        return {width:article.clientWidth,height:article.clientHeight};
      };
      for (const variante of ['enedis-resume', 'enedis-courbe', 'enedis-historique']) {
        const article = carteEnedis('Électricité', {w:4,h:2,apercu:true,exemple:{...donnees,alerte:'indisponible'}},
          {variante,maintenant:()=>Date.parse('2026-11-24T10:00:00Z')});
        article.style.cssText = 'width:364px;height:172px;min-width:0';
        widgets.append(article);
      }
    })()`);
    for (let i = 0; i < 100 && !(await evaluer('!!document.querySelector(".energie-panneau")')); i++) await pause(30);
    assert.deepEqual(await evaluer(`Array.from(document.querySelectorAll('#widgets .enedis-alerte'), n => n.textContent)`), ['', '', ''],
      'les relevés Linky gardés en cache restent affichés sans badge dans chaque widget');
    const tailles = [[1920, 1080], [1280, 800], [1024, 768], [1080, 1920], [768, 1024], [699, 1777], [430, 932],
      [1600, 600], [1000, 900], [900, 1000], [759, 1000], [760, 1000], [899, 1000], [1399, 1000], [1400, 1000]];
    for (const [largeur, hauteur] of tailles) for (const theme of ['light', 'dark']) {
      await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < 760 });
      await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await evaluer(`document.body.classList.toggle('sombre', matchMedia('(prefers-color-scheme: dark)').matches)`);
      await pause(35);
      for (const [vue, courbe] of [['bilan', '.energie-courbe .energie-trace'], ['puissance', '.energie-trace-puissance'], ['conso', '.energie-figure .energie-trace'], ['facture', ''], ['appareils', '']]) {
        const mesures = await evaluer(`(() => {
          navigationEnergie.periodeLinky='annee';
          navigationEnergie.vue='${vue}'; dessinerEnergie();
          const contenu = document.querySelector('.maison-contenu');
          const panneau = contenu.querySelector('.energie-panneau');
          const trait = ${JSON.stringify(courbe)} && panneau.querySelector(${JSON.stringify(courbe)});
          const axe = panneau.querySelector('.energie-axe');
          return {actif: panneau.dataset.vue,
            panneaux: contenu.querySelectorAll('.energie-panneau').length,
            largeur: panneau.scrollWidth - panneau.clientWidth, hauteur: panneau.scrollHeight - panneau.clientHeight,
            defilementPage: contenu.scrollHeight - contenu.clientHeight,
            largeurTrait: trait ? getComputedStyle(trait).strokeWidth : null,
            echelleTrait: trait ? getComputedStyle(trait).vectorEffect : null,
            directionAxe: axe ? getComputedStyle(axe).flexDirection : null,
            coupures: trait ? trait.getAttribute('d').split('M').length - 1 : 0};
        })()`);
        const contexte = `${largeur}×${hauteur} ${theme}, ${vue}`;
        assert.equal(mesures.actif, vue, contexte);
        assert.equal(mesures.panneaux, 1, contexte);
        assert.ok(mesures.largeur <= 1 && mesures.defilementPage <= 1, `${contexte} : ${JSON.stringify(mesures)}`);
        if (courbe) assert.deepEqual([mesures.largeurTrait, mesures.echelleTrait], ['1.25px', 'non-scaling-stroke'], contexte);
        if (mesures.directionAxe !== null) assert.equal(mesures.directionAxe, 'row', contexte);
        if (vue === 'puissance') assert.equal(mesures.coupures, 2, 'le créneau absent interrompt la courbe');
      }
    await appeler('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
    const chiffres = await evaluer(`(() => {
      navigationEnergie.vue = 'conso'; navigationEnergie.periodeLinky = 'mois';
      dessinerEnergie(energieDonneesLinky);
      const figure = document.querySelector('.energie-panneau .energie-figure');
      const svg = figure.querySelector('svg');
      const axe = figure.querySelector('figcaption');
      const svgRect = svg.getBoundingClientRect();
      const axeRect = axe.getBoundingClientRect();
      return {graduations: [...figure.querySelectorAll('.energie-echelle span')].map(n => n.textContent),
        resume: figure.querySelector('.energie-resume')?.textContent,
        zero: figure.querySelector('rect.dernier title')?.textContent,
        figcaptionDirect: axe.parentElement === figure,
        axeDebut: Math.abs(axeRect.left - svgRect.left), axeFin: Math.abs(axeRect.right - svgRect.right),
        hauteur: document.querySelector('[role=tabpanel]').scrollHeight - document.querySelector('[role=tabpanel]').clientHeight};
    })()`);
    assert.equal(chiffres.graduations.length, 3, 'le graphe quotidien affiche trois graduations verticales');
    assert.match(chiffres.resume, /Total .* · moyenne .* par relevé · 30 relevés/);
    assert.match(chiffres.zero, /0 kWh$/, 'un relevé nul reste visible comme valeur mesurée');
    assert.equal(chiffres.figcaptionDirect, true, 'la légende reste un figcaption direct du graphe');
    assert.ok(chiffres.axeDebut <= 1 && chiffres.axeFin <= 1, `l’axe horizontal suit la zone tracée : ${JSON.stringify(chiffres)}`);
    const echelles = await evaluer(`(() => {
      const base = energieDonneesLinky;
      const tracer = (wh) => {
        const jours = base.jours.slice(-30).map(j => ({...j, wh}));
        dessinerEnergie({...base, jours});
        return [...document.querySelectorAll('.energie-figure .energie-echelle span')].map(n => n.textContent);
      };
      return {zero: tracer(0), petit: tracer(1)};
    })()`);
    assert.equal(new Set(echelles.zero).size, 3, `graduations distinctes pour une série nulle: ${echelles.zero}`);
    assert.deepEqual(echelles.petit, ['0,001 kWh', '0,0005 kWh', '0 kWh']);
    await evaluer(`navigationEnergie.vue='puissance'; dessinerEnergie(energieDonneesLinky);`);
    assert.equal(await evaluer(`document.querySelectorAll('.energie-figure .energie-echelle span')[0].textContent.endsWith(' W')`), true);
    assert.equal(await evaluer(`document.querySelector('.energie-figure figcaption').children.length`), 5,
      'l’unité W reste sur les graduations et ne crée pas un sixième repère horaire');
      const mesures = await evaluer(`(() => {
        const dialog = document.querySelector('.maison-fenetre');
        navigationEnergie.periodeLinky='comparaison';
        navigationEnergie.vue='conso'; dessinerEnergie();
        const comparaison=dialog?.querySelector('.electricite-comparaison');
        return {largeurDocument:document.documentElement.scrollWidth, largeurDialogue:dialog?.clientWidth,
          mois: comparaison?.tBodies[0]?.rows.length,
          widgets: Array.from(document.querySelectorAll('#widgets .widget-enedis'), (carte) => {
            const mesures = [...carte.querySelectorAll('.enedis-mesure > *, .enedis-titre, .enedis-ligne')];
            return {etiquettes: mesures.filter(n => n.matches('.enedis-mesure > span')).map(n => n.textContent),
              deborde: mesures.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent),
              courbe: !!carte.querySelector('.enedis-courbe svg'),
              barres: !!carte.querySelector('.enedis-barres svg')};
          })};
      })()`);
      assert.ok(mesures.largeurDocument <= largeur, `${largeur}×${hauteur} ${theme}: document débordé ${JSON.stringify(mesures)}`);
      assert.ok(mesures.largeurDialogue <= largeur, `${largeur}×${hauteur} ${theme}: fenêtre Maison débordée ${JSON.stringify(mesures)}`);
      assert.equal(mesures.mois, 6);
      assert.deepEqual(mesures.widgets.map(w => [w.etiquettes.length, w.courbe, w.barres]),
        [[2, false, true], [2, true, false], [2, false, true]]);
      assert.deepEqual(mesures.widgets.flatMap(w => w.deborde), [], `${largeur}×${hauteur} ${theme}: texte électrique coupé`);
    }
    const formatsEnedis = {
      'enedis-resume': [[2, 2], [4, 2], [4, 4]],
      'enedis-courbe': [[4, 2], [4, 4]],
      'enedis-historique': [[4, 2], [4, 4]],
      'enedis-cout': [[2, 2], [4, 2], [4, 4]],
      'enedis-hchp': [[4, 2]],
      'enedis-comparaison-12m': [[4, 2], [4, 4]],
      'enedis-comparaison-mois': [[4, 2]],
      'enedis-taxes': [[4, 2], [4, 4]],
    };
    const indicateursParVariante = [];
    for (const [variante, formats] of Object.entries(formatsEnedis)) for (const [w, h] of formats) {
      const dimension = await evaluer(`rendreCarteEnedisTest(${JSON.stringify(variante)}, ${w}, ${h})`);
      const carte = await evaluer(`(() => {
        const widget = document.querySelector('#widgets .widget-enedis');
        const corps = widget.querySelector('.enedis-corps');
        const valeurs = Array.from(widget.querySelectorAll('.enedis-mesure > b'), (n) => n.textContent);
        return {format: widget.dataset.format, mesure: valeurs.length, libelles: Array.from(widget.querySelectorAll('.enedis-mesure > span'), (n) => n.textContent),
          valeurVide: valeurs.includes('undefined'),
          hauteurCorps: corps.clientHeight, debordementVertical: corps.scrollHeight - corps.clientHeight,
          debordementsChiffres: Array.from(widget.querySelectorAll('.enedis-mesure > b'), (n) => n.scrollWidth - n.clientWidth).filter((n) => n > 1),
          releveAncien: widget.textContent.includes('relevé ancien')};
      })()`);
      const contexte = `${variante} ${w}×${h}`;
      assert.deepEqual([dimension.width, dimension.height], [w === 2 ? 172 : 364, h === 2 ? 172 : 364], contexte);
      assert.ok(carte.mesure >= 1, `${contexte}: aucun indicateur`);
      assert.equal(carte.valeurVide, false, contexte);
      assert.ok(carte.hauteurCorps > 0 && carte.debordementVertical <= 1, `${contexte}: ${JSON.stringify(carte)}`);
      assert.deepEqual(carte.debordementsChiffres, [], contexte);
      assert.equal(carte.releveAncien, false, contexte);
      if (h === 2 && w === 4) indicateursParVariante.push(carte.libelles.join('|'));
    }
    assert.equal(new Set(indicateursParVariante).size, indicateursParVariante.length,
      'chaque variante moyenne présente un jeu d’indicateurs distinct');
    const donneesHC = await evaluer(`(() => {
      const historiqueLinky = Array.from({length: 480}, (_, i) => {
        const date = new Date(Date.UTC(2025, 7, i + 1)).toISOString().slice(0,10);
        return [date, {hcWh: 18000 + i * 3, hpWh: 22000 + i * 2}];
      });
      const linky = {jours: historiqueLinky.map(([date]) => ({date, wh: 40000})), repartition: Object.fromEntries(historiqueLinky),
        contrat:{puissance:'6 kVA'}, demo:false};
      rendreCarteEnedisTest('enedis-hchp',4,2,linky);
      const hc = document.querySelector('#widgets .widget-enedis');
      const repartition = {libelles:[...hc.querySelectorAll('.enedis-mesure > span')].map(n=>n.textContent),
        details:[...hc.querySelectorAll('.enedis-mesure > small')].map(n=>n.textContent),
        graphe:hc.querySelector('.enedis-hchp-mois svg')?.getAttribute('aria-label'),
        groupes:hc.querySelectorAll('.enedis-hchp-mois rect').length,
        debordement:hc.querySelector('.enedis-corps').scrollHeight-hc.querySelector('.enedis-corps').clientHeight};
      rendreCarteEnedisTest('enedis-historique',4,4,linky);
      const tempo = document.querySelector('#widgets .widget-enedis');
      const saison = [...tempo.querySelectorAll('.enedis-mesure')].find(n=>n.textContent.includes('Saison Tempo'));
      rendreCarteEnedisTest('enedis-courbe',4,2,{jours:[{date:'2026-11-27',wh:1}],courbe:{date:'2026-11-27',intervalleMinutes:30,
        points:Array.from({length:48},(_,i)=>({heure:new Date(Date.UTC(2026,10,27,0,(i+1)*30)).toISOString().slice(11,16),w:i===26?5000:300}))}});
      const courbe = document.querySelector('#widgets .widget-enedis .enedis-courbe');
      return {repartition, saison:saison?.textContent, saisonLibelle:saison?.querySelector('span')?.textContent,
        trait:getComputedStyle(courbe.querySelector('.trait')).strokeWidth, grille:courbe.querySelectorAll('.grille').length,
        pic:courbe.querySelector('.pic title')?.textContent, axe:courbe.querySelector('.enedis-echelle')?.textContent};
    })()`);
    assert.deepEqual(donneesHC.repartition.libelles, ['Creuses · hier', 'Pleines · hier']);
    assert.match(donneesHC.repartition.details[0], /% du jour/);
    assert.match(donneesHC.repartition.details[1], /% du jour/);
    assert.match(donneesHC.repartition.graphe, /Moyennes HC et HP par jour relevé/);
    assert.equal(donneesHC.repartition.groupes, 12, 'les six derniers mois présentent chacun HC et HP');
    assert.ok(donneesHC.repartition.debordement <= 1, `4×2 HC/HP sans débordement: ${JSON.stringify(donneesHC.repartition)}`);
    assert.equal(donneesHC.saisonLibelle, 'Saison Tempo');
    assert.match(donneesHC.saison, /2026–2027/);
    assert.match(donneesHC.saison, /j communs/);
    const tempoJanvier = await evaluer(`(() => {
      rendreCarteEnedisTest('enedis-historique',4,4,{jours:[{date:'2025-01-08',wh:1000},{date:'2025-01-09',wh:9000},
        {date:'2026-01-08',wh:2000}]});
      return [...document.querySelectorAll('#widgets .enedis-mesure')].find(n=>n.textContent.includes('Saison Tempo')).textContent;
    })()`);
    assert.match(tempoJanvier, /2025–2026.*\+100 % sur 1 j commun/);
    assert.equal(donneesHC.trait, '1.25px', 'trait fin sur la courbe widget');
    assert.equal(donneesHC.grille, 3, 'échelle visible de la courbe');
    assert.match(donneesHC.pic, /5,0 kW/);
    assert.match(donneesHC.axe, /kW/);
    const moisIncomplet = await evaluer(`(() => {
      const relevement = {jours:[{date:'2026-10-31',wh:9000}],cout:{mois:{},hier:{},historique:[],taxesMois:{}},demo:false};
      rendreCarteEnedisTest('enedis-cout',4,4,relevement);
      const texte = document.querySelector('#widgets .widget-enedis').textContent;
      return {texte, mois: document.querySelector('.enedis-mesure.principale > span')?.textContent,
        valeur: document.querySelector('.enedis-mesure.principale > b')?.textContent};
    })()`);
    assert.match(moisIncomplet.texte, /Mois · octobre/, 'un relevé d’un mois précédent garde sa période réelle');
    assert.doesNotMatch(moisIncomplet.texte, /Fin du mois|NaN|undefined/,
      'aucune prévision hors période courante et aucun poste de coût manquant transformé en NaN');
    assert.equal(moisIncomplet.valeur, '—');
    await evaluer(`rendreCarteEnedisTest('enedis-taxes',4,2,{jours:[],cout:{taxesMois:{}}})`);
    assert.doesNotMatch(await evaluer(`document.querySelector('#widgets .widget-enedis').textContent`), /NaN|undefined/,
      'les composantes de taxes absentes sont signalées comme inconnues');
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.bringToFront');
    await appeler('Emulation.setFocusEmulationEnabled', { enabled: true });
    await evaluer(`document.querySelector('[data-vue-energie="bilan"]').click()`);
    await evaluer(`document.querySelector('.energie-avance').click()`);
    assert.equal(await evaluer('document.activeElement.dataset.vueEnergie'), 'conso');
    await evaluer(`(() => {
      const select = document.querySelector('[data-energie-champ="semestre"]');
      select.value = '1'; select.dispatchEvent(new Event('change'));
    })()`);
    assert.equal(await evaluer('document.querySelector(".electricite-comparaison tbody th").textContent'), 'juil.');
    assert.equal(await evaluer('!!document.querySelector(".electricite-comparaison .hausse")'), true);
    await evaluer(`document.querySelector('[data-periode-linky="jour"]').focus()`);
    await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    assert.equal(await evaluer(`document.querySelector('[data-periode-linky="jour"]').getAttribute('aria-pressed')`), 'true');
    await appeler('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
    await appeler('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    const point = await evaluer(`(() => {
      const bouton = document.querySelector('[data-periode-linky="annuel"]');
      bouton.scrollIntoView({ block: 'center' });
      const r = bouton.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    await appeler('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await appeler('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await pause(120);
    assert.equal(await evaluer(`document.querySelector('[data-periode-linky="annuel"]').getAttribute('aria-pressed')`), 'true');
    await evaluer(`(() => {
      const analyse = document.querySelector('[data-energie-champ="analyse"]');
      analyse.value = 'annee'; analyse.dispatchEvent(new Event('change'));
    })()`);
    assert.equal(await evaluer('document.querySelector(".energie-saisons dt").textContent'), '2026-2027');
    assert.equal(await evaluer('document.querySelector(".energie-saisons").textContent.includes("j communs")'), true);
    await evaluer(`(() => {
      const date = energieDonneesLinky.jours.at(-2).date;
      navigationEnergie.periodeLinky = 'hchp';
      dessinerEnergie({...energieDonneesLinky, repartition: {[date]: {hcWh: 250, hpWh: 750}}});
    })()`);
    assert.match(await evaluer('document.querySelector(".energie-repartition").textContent'), /25\s*%.*75\s*%/);
    assert.equal(await evaluer('document.querySelectorAll(".energie-figure rect").length'), 2);
    assert.equal(await evaluer('document.querySelector(".energie-resume").textContent.includes("1 jour avec les deux mesures")'), true);
    assert.equal(await evaluer(`(() => { const p = document.querySelector('[role="tabpanel"]'); return p.scrollWidth <= p.clientWidth + 1; })()`), true);
    await evaluer(`dessinerEnergie({...energieDonneesLinky, repartition: {}});`);
    assert.match(await evaluer('document.querySelector(".energie-section").textContent'), /nécessite des relevés/);
    await evaluer(`(() => {
      navigationEnergie.vue = 'puissance';
      dessinerEnergie();
      const select = document.querySelector('.energie-releve select');
      select.value = '0'; select.dispatchEvent(new Event('change'));
    })()`);
    assert.match(await evaluer('document.querySelector(".energie-releve output").textContent'), /00:00–00:30 · 300 W/);
    assert.equal(await evaluer('document.querySelector(".energie-repere-puissance").getAttribute("x1")'), '2.08');
    await evaluer(`navigationEnergie.vue = 'facture';
      dessinerEnergie({...energieDonneesLinky, tarifs: {hc: 0, hp: 0.2345, abonnement: 11.80}});`);
    assert.match(await evaluer('document.querySelector(".energie-facture").textContent'), /Prix en heures creuses0,00\s*€\/kWh/);
    assert.match(await evaluer('document.querySelector(".energie-facture").textContent'), /0,2345\s*€\/kWh/);
    await evaluer(`navigationEnergie.vue = 'bilan'; dessinerEnergie(energieDonneesLinky, {erreur: true});`);
    assert.equal(await evaluer('Boolean(document.querySelector(".energie-courbe"))'), true,
      'une panne des relevés de lampes ne masque pas les données Linky');
    await evaluer(`navigationEnergie.vue = 'appareils'; dessinerEnergie({alerte: 'indisponible'});`);
    const appareilsSansLinky = await evaluer('document.querySelector(".maison-energie").textContent');
    assert.match(appareilsSansLinky, /Prise du bureau0,036 kWhMesurée/, 'une panne Linky laisse visible la consommation mesurée');
    assert.match(appareilsSansLinky, /Lampe de la chambre—Aucun relevé/);
    assert.doesNotMatch(appareilsSansLinky, /Estimation incluse|Coût estimé/);
    await evaluer(`navigationEnergie.vue = 'puissance'; dessinerEnergie({...energieDonneesLinky, courbe: null});`);
    assert.equal(await evaluer('document.querySelector(".maison-energie").textContent.includes("La courbe de charge n’est pas disponible.")'), true,
      'une courbe absente est signalée comme indisponible');
    await evaluer(`navigationEnergie.vue = 'bilan'; dessinerEnergie(null, null);`);
    assert.equal(await evaluer('document.querySelector(".maison-energie").textContent.includes("Chargement des données Linky")'), true,
      'une panne de chargement des lampes conserve le statut de chargement Linky');
    assert.deepEqual([...erreurs], []);
    assert.deepEqual([...echecs], []);
  } finally {
    await navigateur?.fermer();
    await new Promise((resolve) => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
