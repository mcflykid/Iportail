// Recette navigateur hors réseau : événements fictifs, feuilles et DOM du module réels.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mock } from 'node:test';
import { creerSorties } from '../../../server/sources/sorties.js';
import { trouverChromium } from '../../../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Vues du Calendrier', { playwright: true });

const { chromium } = PLAYWRIGHT;
const js = await readFile(new URL('../portail/calendrier.js', import.meta.url), 'utf8');
const contexte = await readFile(new URL('../../../web/public/contexte-app.js', import.meta.url), 'utf8');
const css = (await readFile(new URL('../../../web/public/jetons.css', import.meta.url), 'utf8')) + '\n'
  + await readFile(new URL('../../../web/public/style.css', import.meta.url), 'utf8') + '\n'
  + await readFile(new URL('../../../web/public/apps-apparence.css', import.meta.url), 'utf8');
const barreApp = await readFile(new URL('../../../web/public/barre-app.js', import.meta.url), 'utf8');
const donnees = [
  { date: '2026-11-28', heure: '', titre: 'Journée complète', detail: '', type: 'album', source: 'radarr', etat: 'en-cours' },
  { date: '2026-11-28', heure: '10:30', titre: 'Sortie à dix heures', detail: 'Détail de recette', type: 'film', source: 'radarr', etat: 'manquant' },
  { date: '2026-11-25', heure: '17:15', titre: 'Sortie du mercredi', detail: '', type: 'serie', source: 'sonarr', etat: 'telecharge' },
  { date: '2026-12-02', heure: '', titre: 'Sortie future', detail: '', type: 'film', source: 'radarr', etat: 'en-cours' },
  { date: '2026-11-30', heure: '', titre: 'Sortie du dernier lundi', detail: '', type: 'serie', source: 'sonarr', etat: 'manquant' },
];
const jourRecette = '2026-11-28';
const episodesSonarr = [
  { airDateUtc: jourRecette + 'T12:00:00Z', seasonNumber: 1, episodeNumber: 1, series: { title: 'Série à treize heures' } },
  { airDateUtc: jourRecette + 'T12:30:00Z', seasonNumber: 1, episodeNumber: 2, series: { title: 'Série à treize heures trente' } },
];
const filmsRadarr = [{ title: 'Film sans horaire', inCinemas: jourRecette }];
const cleFictive = 'cle-fictive-recette-calendrier';
let projectionPublique;

function repondreJson(res, donnees) {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(donnees));
}

const serveur = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/sonarr/api/v3/calendar' && req.headers['x-api-key'] === cleFictive
      && url.searchParams.get('includeSeries') === 'true') return repondreJson(res, episodesSonarr);
  if (url.pathname === '/radarr/api/v3/calendar' && req.headers['x-api-key'] === cleFictive) return repondreJson(res, filmsRadarr);
  if (url.pathname === '/api/widget/sorties' && req.method === 'GET') return repondreJson(res, projectionPublique);
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><title>Recette Calendrier</title><body id="ecran" class="${url.searchParams.get('theme') === 'sombre' ? 'sombre' : ''}"><div id="pages"></div><script type="module" src="/boot.js?${url.searchParams.toString()}"></script></body></html>`);
  }
  if (url.pathname === '/style.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css); }
  if (url.pathname === '/boot.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    const publicSeulement = url.searchParams.get('audience') === 'publique';
    const elements = url.searchParams.get('donnees') === 'chargees' ? donnees : [];
    const lecturePrivee = publicSeulement ? '' : `, lire:async()=>({demo:false,elements:${JSON.stringify(elements)},indisponibles:[]})`;
    return res.end(`localStorage.setItem('nexus-ouverture-apps','plein-ecran');
      const { ouvrirCalendrier } = await import('/app/modules/calendrier/calendrier.js');
      window.calendrier = await ouvrirCalendrier({ prive:${publicSeulement ? 'false' : 'true'}, maintenant:new Date('${/^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('maintenant') ?? '') ? url.searchParams.get('maintenant') : '2026-11-28'}T12:00:00Z'),
        autorise:()=>true${lecturePrivee} });`);
  }
  if (url.pathname === '/app/modules/calendrier/calendrier.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js); }
  if (url.pathname === '/app/contexte-app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(contexte); }
  // Porte du socle (/app/socle.js) : elle réexporte ici les seules doublures servies par cette recette.
  if (url.pathname === '/app/socle.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export * from '/app/barre-app.js'; export * from '/app/contexte-app.js'; export * from '/app/dom.js'; export * from '/app/fenetres.js'; export * from '/app/region.js';`);
  }
  if (url.pathname === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function el(t,a={},...c){const n=document.createElement(t);for(const[k,v]of Object.entries(a)){if(v==null||v===false)continue;if(k==='classe')n.className=v;else if(k==='texte')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':String(v))}n.append(...c.flat().filter(x=>x!=null&&x!==false));return n}export function svg(t,a={},...c){const n=document.createElementNS('http://www.w3.org/2000/svg',t);for(const[k,v]of Object.entries(a))if(v!=null)n.setAttribute(k,String(v));n.append(...c);return n}export async function jsonGet(u,{signal}={}){const r=await fetch(u,{signal});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}`);
  }
  if (url.pathname === '/app/region.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export const jourCivil=d=>new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);export const localeReglages=()=> 'fr-FR';export const ordreSemaine=a=>a;export const rangDansSemaine=n=>(n+6)%7;export const fuseauReglages=()=>'Europe/Paris';export const partiesHeure=d=>({heure:String(d.getUTCHours()+1),minute:String(d.getUTCMinutes())})`);
  }
  if (url.pathname === '/app/barre-app.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(barreApp);
  }
  if (url.pathname === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export function lireOuvertureApps(){return 'plein-ecran'}export function restaurerFenetre(){return null}export function equiperFenetre(d){d.classList.add('fenetre-portail','fenetre-plein-ecran','app-plein-ecran');const t=document.createElement('div');t.className='trait-accueil';d.append(t);d.showModal()}`);
  }
  res.writeHead(404); return res.end();
});
await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${serveur.address().port}`;
let navigateur;
const formats = [[1366, 1024], [1024, 1366], [768, 1024], [390, 844]];
try {
  const lireSorties = creerSorties({
    SONARR_URL: origine + '/sonarr', SONARR_API_KEY: cleFictive,
    RADARR_URL: origine + '/radarr', RADARR_API_KEY: cleFictive,
  });
  mock.timers.enable({ apis: ['Date'], now: new Date(jourRecette + 'T08:00:00Z') });
  try {
    projectionPublique = { demo: false, ...await lireSorties() };
  } finally { mock.timers.reset(); }
  navigateur = await chromium.launch({ headless: true, executablePath: await trouverChromium() });
  for (const [largeur, hauteur] of formats) for (const theme of ['clair', 'sombre']) for (const etat of ['vides', 'chargees']) {
    const page = await navigateur.newPage({ viewport: { width: largeur, height: hauteur }, colorScheme: theme === 'sombre' ? 'dark' : 'light', hasTouch: largeur < 600 });
    await page.goto(`${origine}?theme=${theme}&donnees=${etat}`);
    const fenetre = page.locator('.cal-fenetre');
    await fenetre.waitFor({ state: 'visible' });
    // La recherche ne recouvre jamais les boutons de vue, même si la police est plus large (Linux).
    const chevauchement = await fenetre.evaluate((d) => {
      const r = d.querySelector('.cal-recherche')?.getBoundingClientRect();
      return r ? [...d.querySelectorAll('.cal-segments button')].map((b) => b.getBoundingClientRect())
        .filter((b) => b.left < r.right - 0.5 && r.left < b.right - 0.5 && b.top < r.bottom - 0.5 && r.top < b.bottom - 0.5).length : 0;
    });
    assert.equal(chevauchement, 0, `${largeur}×${hauteur} : la recherche recouvre des boutons de vue`);
    for (const vue of ['Jour', 'Semaine', 'Mois', 'Année', 'Agenda']) {
      await fenetre.getByRole('button', { name: vue, exact: true }).click();
      await page.waitForTimeout(40);
      const mesures = await fenetre.evaluate((d) => {
        const p=d.querySelector('.cal-principale'), z=d.querySelector('.cal-zone'), c=d.querySelector('.cal-corps'),
          gr=z.querySelector('.cal-grille, .cal-planning'), an=z.querySelector('.cal-annee'), agenda=z.querySelector('.cal-agenda'),
          vide=z.querySelector('.cal-liste-vide'), plan=z.querySelector('.cal-planning'), planningVide=z.querySelector('.cal-planning-vide'), corps=d.querySelector('.cal-corps');
        const rect=(n)=>n&&{w:Math.round(n.getBoundingClientRect().width),h:Math.round(n.getBoundingClientRect().height)};
        return {d:rect(d),c:rect(c),p:rect(p),z:rect(z),g:rect(gr),a:rect(an),agenda:rect(agenda),vide:rect(vide),plan:rect(plan),
          cols:an&&getComputedStyle(an).gridTemplateColumns.trim().split(/\s+/).length,
          rangs:plan&&plan.querySelectorAll('.cal-planning-heure').length, planningVide:!!planningVide,
          joursEntete:plan&&[...plan.querySelectorAll('.cal-planning-jour')].map((n)=>({texte:n.textContent,rect:n.getBoundingClientRect().toJSON(),display:getComputedStyle(n).display})),
          moisCases:z.querySelectorAll('.cal-grille .cal-jour').length,
          touteJournee:plan&&plan.querySelector('.cal-planning-toute-journee .cal-planning-evenement')!==null,
          heureReelle:plan&&plan.querySelector('.cal-planning-heure[data-heure="10"] .cal-planning-cellule[data-jour="2026-11-28"] .cal-planning-evenement[data-heure="10:30"] small')?.textContent,
          titresSorties:plan&&[...plan.querySelectorAll('.cal-planning-evenement strong')].map((n)=>n.textContent),
          policesEvenements:[...d.querySelectorAll('.cal-titre-evt, .cal-planning-evenement strong')]
            .filter(n=>n.getBoundingClientRect().width>0).map(n=>parseFloat(getComputedStyle(n).fontSize)),
          scroll:corps&&{client:corps.clientHeight,height:corps.scrollHeight}};
      });
      assert.ok(mesures.policesEvenements.every(taille=>taille>=12),
        `${vue} garde ses événements lisibles à ${largeur}×${hauteur}: ${mesures.policesEvenements}`);
      if (vue === 'Semaine' || vue === 'Jour') {
        assert.ok(mesures.g.w >= mesures.z.w - 4, `${vue} doit remplir la largeur ${largeur}x${hauteur} ${theme}/${etat}: ${JSON.stringify(mesures)}`);
        assert.equal(mesures.rangs, 24, `${vue} garde les 24 heures sans créer de durée`);
        assert.equal(mesures.joursEntete.length, vue === 'Semaine' ? 7 : 1, `${vue} affiche ses jours`);
        assert.ok(mesures.joursEntete.every((n) => n.texte), `${vue} donne le nom et le numéro des jours`);
        assert.ok(mesures.g.h >= mesures.z.h - 12, `${vue} doit occuper la hauteur disponible: ${JSON.stringify(mesures)}`);
        assert.equal(mesures.planningVide, etat === 'vides', `${vue} état vide structuré: ${JSON.stringify(mesures)}`);
        if (etat === 'chargees' && ['Jour', 'Semaine'].includes(vue)) {
          assert.ok(mesures.touteJournee, 'la sortie privée sans heure reste dans Toute la journée');
          assert.equal(mesures.heureReelle, '10:30', 'la sortie privée HH:mm reste dans la ligne 10 et conserve son libellé');
          assert.ok(mesures.titresSorties.includes('Journée complète') && mesures.titresSorties.includes('Sortie à dix heures'),
            'le planning montre les titres des sorties privées');
        }
      }
      if (vue === 'Mois') {
        assert.equal(mesures.moisCases, 42, 'la vue Mois garde ses six semaines');
        assert.ok(mesures.g.w >= mesures.z.w - 4 && mesures.g.h >= mesures.z.h - 12,
          `Mois doit remplir son conteneur: ${JSON.stringify(mesures)}`);
      }
      if (vue === 'Année') assert.ok(mesures.a.w >= mesures.z.w - 4, `${vue} doit remplir la largeur: ${JSON.stringify(mesures)}`);
      if (vue === 'Agenda' && etat === 'chargees') assert.ok(mesures.agenda.w >= mesures.z.w - 4, `${vue} doit remplir la largeur: ${JSON.stringify(mesures)}`);
      if (vue === 'Agenda' && etat === 'vides') assert.ok(mesures.vide.w >= mesures.z.w - 4, `${vue} vide doit remplir la largeur: ${JSON.stringify(mesures)}`);
      if (vue === 'Agenda' && etat === 'vides') assert.ok(mesures.vide.h >= mesures.z.h - 12, `${vue} vide doit remplir la hauteur: ${JSON.stringify(mesures)}`);
      if (vue === 'Année') assert.ok(mesures.cols >= (largeur >= 1200 && largeur > hauteur ? 4 : largeur >= 641 && largeur > hauteur ? 4 : largeur >= 641 ? 3 : 2),
        `${vue} doit rester en grille: ${JSON.stringify(mesures)}`);
      if (theme === 'clair' && etat === 'chargees') console.log(`${largeur}×${hauteur} ${vue}: ${JSON.stringify({ ...mesures, joursEntete: mesures.joursEntete?.length })}`);
      if (process.env.CALENDRIER_CAPTURE && largeur === 1366 && theme === 'clair' && etat === 'chargees' && vue === 'Semaine') {
        await fenetre.screenshot({ path: process.env.CALENDRIER_CAPTURE });
      }
    }
    await page.close();
  }

  const pagePublique = await navigateur.newPage({ viewport: { width: 1366, height: 900 }, colorScheme: 'light' });
  try {
    const reponseSorties = pagePublique.waitForResponse(reponse => reponse.url() === origine + '/api/widget/sorties'
      && reponse.request().method() === 'GET');
    await pagePublique.goto(`${origine}?theme=clair&maintenant=${jourRecette}&audience=publique`);
    const fenetre = pagePublique.locator('.cal-fenetre');
    await fenetre.waitFor({ state: 'visible' });
    assert.equal((await reponseSorties).status(), 200, 'le Calendrier public lit la route widget publique');
    for (const vue of ['Jour', 'Semaine']) {
      await fenetre.getByRole('button', { name: vue, exact: true }).click();
      const cellule = fenetre.locator(`.cal-planning-heure[data-heure="13"] .cal-planning-cellule[data-jour="${jourRecette}"]`);
      for (const [heure, titre] of [['13 h', 'Série à treize heures'], ['13 h 30', 'Série à treize heures trente']]) {
        const evenement = cellule.locator(`.cal-planning-evenement[data-heure="${heure}"]`);
        await evenement.waitFor();
        assert.equal(await evenement.locator('strong').textContent(), titre, `${vue} place ${heure} dans l’heure 13`);
        assert.equal(await evenement.locator('small').textContent(), heure, `${vue} conserve l’heure affichée`);
      }
      assert.deepEqual(await fenetre.locator('.cal-planning-toute-journee .cal-planning-evenement strong').allTextContents(),
        ['Film sans horaire'], `${vue} garde uniquement le film sans horaire dans Toute la journée`);
    }
  } finally { await pagePublique.close(); }

  // Signalé sur la 0.2.31 : six semaines pleines dans tous les mois, et pastille du jour ronde et centrée dans chaque vue.
  // Aujourd’hui = 1er décembre 2026 ; novembre (6 semaines), décembre (5) et février 2027 (4) ; tablette et bureau ; texte normal et agrandi.
  for (const [largeur, hauteur] of [[820, 1180], [1180, 820], [1440, 900], [390, 844]]) for (const theme of ['clair', 'sombre']) for (const echelle of [1, 1.3]) {
    const page = await navigateur.newPage({ viewport: { width: largeur, height: hauteur }, colorScheme: theme === 'sombre' ? 'dark' : 'light' });
    await page.goto(`${origine}?theme=${theme}&donnees=chargees&maintenant=2026-12-01`);
    const fenetre = page.locator('.cal-fenetre');
    await fenetre.waitFor({ state: 'visible' });
    await page.evaluate((e) => { document.documentElement.style.fontSize = (16 * e) + 'px'; document.documentElement.style.setProperty('--echelle-texte', String(e)); }, echelle);
    const ou = `${largeur}×${hauteur} ${theme} ×${echelle}`;
    // Anneau de focus de la fenêtre : le rouge date, pas le bleu du socle (la couche partagée lit --focus).
    const anneau = await fenetre.evaluate((d) => { const b = d.querySelector('.cal-aujourdhui'); b.focus(); const s = getComputedStyle(d);
      return { focus: s.getPropertyValue('--focus').trim(), rouge: s.getPropertyValue('--cal-rouge').trim() }; });
    assert.equal(anneau.focus, anneau.rouge, `${ou} : focus au rouge date ${JSON.stringify(anneau)}`);
    // Le marqueur du jour : cercle (largeur = hauteur), chiffre centré, contenu dans sa case.
    const marqueur = (selecteur) => fenetre.evaluate((d, sel) => {
      const m = d.querySelector(sel); if (!m) return null;
      const r = m.getBoundingClientRect(), plage = document.createRange(); plage.selectNodeContents(m);
      const t = plage.getBoundingClientRect(), cellule = m.closest('[role="gridcell"], .cal-annee-jours > *, .cal-planning-jour, button')?.parentElement?.getBoundingClientRect?.() ?? r;
      const parent = m.parentElement.getBoundingClientRect();
      return { l: r.width, h: r.height, dx: (t.left + t.width / 2) - (r.left + r.width / 2), dy: (t.top + t.height / 2) - (r.top + r.height / 2),
        dedans: r.top >= parent.top - 1 && r.bottom <= parent.bottom + 1 && r.left >= parent.left - 1 && r.right <= parent.right + 1, cellule: !!cellule };
    }, selecteur);
    const verifierMarqueur = (m, vue) => {
      assert.ok(m, `${vue} ${ou} : marqueur du jour présent`);
      assert.ok(Math.abs(m.l - m.h) <= 1, `${vue} ${ou} : marqueur rond (${m.l.toFixed(1)} × ${m.h.toFixed(1)})`);
      assert.ok(Math.abs(m.dx) <= 2 && Math.abs(m.dy) <= 2, `${vue} ${ou} : chiffre centré (écart ${m.dx.toFixed(1)}, ${m.dy.toFixed(1)})`);
      assert.ok(m.dedans, `${vue} ${ou} : marqueur sans débordement`);
    };
    await fenetre.getByRole('button', { name: 'Mois', exact: true }).click();
    for (const [mois, sens] of [['décembre', 0], ['novembre', -1], ['février', 3]]) {
      for (let i = 0; i < Math.abs(sens); i++) await fenetre.locator(`.cal-navigation button[aria-label^="Période ${sens < 0 ? 'précédente' : 'suivante'}"]`).click();
      await page.waitForTimeout(60);
      const grille = await fenetre.evaluate((d) => {
        const g = d.querySelector('.cal-zone > .cal-grille'), lignes = [...g.querySelectorAll('.cal-ligne:not(.cal-jours)')];
        return { periode: d.querySelector('.cal-periode')?.textContent, cases: g.querySelectorAll('.cal-jour').length, lignes: lignes.length,
          vide: g.getBoundingClientRect().bottom - lignes.at(-1).getBoundingClientRect().bottom,
          hauteurs: lignes.map((l) => Math.round(l.getBoundingClientRect().height)) };
      });
      assert.match(grille.periode, new RegExp(mois, 'i'), `${ou} : période ${mois}`);
      assert.equal(grille.cases, 42, `${mois} ${ou} : six semaines pleines (${grille.lignes} rangées)`);
      assert.ok(grille.vide <= 2, `${mois} ${ou} : la dernière semaine touche le bas de la grille (bande vide ${grille.vide.toFixed(1)} px)`);
      assert.ok(Math.max(...grille.hauteurs) - Math.min(...grille.hauteurs) <= 2, `${mois} ${ou} : semaines de même hauteur ${grille.hauteurs}`);
      if (mois === 'décembre') verifierMarqueur(await marqueur('.cal-jour[aria-current="date"] > .cal-numero'), 'Mois');
    }
    await fenetre.getByRole('button', { name: "Aujourd’hui", exact: true }).click();
    for (const [vue, selecteur] of [['Jour', '.cal-planning-jour[aria-current="date"] strong'], ['Semaine', '.cal-planning-jour[aria-current="date"] strong'],
      ['Année', '.cal-annee-jours [data-aujourdhui]']]) {
      await fenetre.getByRole('button', { name: vue, exact: true }).click();
      await page.waitForTimeout(60);
      verifierMarqueur(await marqueur(selecteur), vue);
    }
    const annee = await fenetre.evaluate((d) => [...d.querySelectorAll('.cal-annee > button')].map((b) => Math.round(b.getBoundingClientRect().height)));
    assert.equal(annee.length, 12);
    assert.ok(Math.max(...annee) - Math.min(...annee) <= 1, `Année ${ou} : douze mois de même hauteur ${annee}`);
    if (process.env.CALENDRIER_CAPTURES && echelle === 1) for (const vue of ['Mois', 'Année']) {
      await fenetre.getByRole('button', { name: vue, exact: true }).click(); await page.waitForTimeout(60);
      await fenetre.screenshot({ path: `${process.env.CALENDRIER_CAPTURES}/${vue.normalize('NFD').replace(/\p{M}/gu, '')}-${largeur}x${hauteur}-${theme}.png` });
    }
    await page.close();
  }
  // Fenêtre basse et texte à 140 % : la pastille du jour (30 novembre, dernière rangée) reste un cercle entier dans sa case,
  // et aucun titre de sortie ni « +N » ne dépasse de sa case ou de la grille.
  for (const [theme, hauteurFenetre] of [['clair', 400], ['sombre', 400], ['clair', 550], ['sombre', 550]]) {
    const page = await navigateur.newPage({ viewport: { width: 1180, height: hauteurFenetre }, colorScheme: theme === 'sombre' ? 'dark' : 'light' });
    await page.goto(`${origine}?theme=${theme}&donnees=chargees&maintenant=2026-11-30`);
    const fenetre = page.locator('.cal-fenetre');
    await fenetre.waitFor({ state: 'visible' });
    await page.evaluate(() => { document.documentElement.style.fontSize = '22.4px'; document.documentElement.style.setProperty('--echelle-texte', '1.4'); });
    await fenetre.getByRole('button', { name: 'Mois', exact: true }).click();
    await page.waitForTimeout(80);
    const m = await fenetre.evaluate((d) => {
      const n = d.querySelector('.cal-jour[aria-current="date"] > .cal-numero'), r = n.getBoundingClientRect();
      const jour = n.parentElement.getBoundingClientRect(), grille = d.querySelector('.cal-zone > .cal-grille').getBoundingClientRect();
      return { l: r.width, h: r.height, bas: r.bottom, jourBas: jour.bottom, grilleBas: grille.bottom, haut: r.top, jourHaut: jour.top };
    });
    const ou = `1180×${hauteurFenetre} ${theme} ×1,4 (30 novembre)`;
    await page.waitForTimeout(120);
    const debordes = await fenetre.evaluate((d) => { const g = d.querySelector('.cal-zone > .cal-grille').getBoundingClientRect();
      return [...d.querySelectorAll('.cal-zone .cal-jour')].flatMap((j) => { const b = j.getBoundingClientRect();
        return [...j.querySelectorAll('.cal-titre-evt, .cal-plus')].filter((n) => !n.hidden && n.getBoundingClientRect().height > 0)
          .filter((n) => { const r = n.getBoundingClientRect(); return r.bottom > b.bottom + .5 || r.bottom > g.bottom + .5; }).map((n) => j.dataset.jour + ' ' + n.textContent); }); });
    assert.deepEqual(debordes, [], `${ou} : titres et « +N » contenus dans leur case`);
    assert.ok(Math.abs(m.l - m.h) <= 1, `${ou} : marqueur rond (${m.l.toFixed(1)} × ${m.h.toFixed(1)})`);
    assert.ok(m.haut >= m.jourHaut - 1 && m.bas <= m.jourBas + 1, `${ou} : marqueur dans sa case (${m.haut.toFixed(1)}–${m.bas.toFixed(1)} pour ${m.jourHaut.toFixed(1)}–${m.jourBas.toFixed(1)})`);
    assert.ok(m.bas <= m.grilleBas + .5, `${ou} : marqueur non coupé par le bas de la grille`);
    await page.close();
  }
  // Le mini-calendrier n'existe que dans la feuille des calendriers : construit à son ouverture sur le mois affiché, vidé à sa fermeture.
  for (const theme of ['clair', 'sombre']) {
    const page = await navigateur.newPage({ viewport: { width: 1180, height: 820 }, colorScheme: theme === 'sombre' ? 'dark' : 'light' });
    await page.goto(`${origine}?theme=${theme}&donnees=chargees&maintenant=2026-12-01`);
    const fenetre = page.locator('.cal-fenetre');
    await fenetre.waitFor({ state: 'visible' });
    await fenetre.getByRole('button', { name: 'Mois', exact: true }).click();
    assert.equal(await page.locator('.cal-mini > *').count(), 0, `${theme} : pas de mini-calendrier tant que la feuille est fermée`);
    await fenetre.locator('.cal-navigation button[aria-label^="Période suivante"]').click();
    const mois = (await fenetre.locator('.cal-periode').textContent()).trim().split(/\s+/)[0].toLowerCase();
    const ouvrir = fenetre.getByRole('button', { name: 'Calendriers et filtres' });
    // Toutes les voies de fermeture passent par l'événement « close », émis après coup : on attend la fermeture réelle, pas un délai.
    for (const voie of ['Échap', 'bouton', 'jour du mini-calendrier']) {
      await ouvrir.click();
      const feuille = page.locator('dialog.cal-detail[open]');
      await feuille.waitFor();
      assert.match(await feuille.locator('.cal-mini strong').textContent(), new RegExp(mois, 'i'), `${theme} / ${voie} : le mini-calendrier suit le mois affiché`);
      assert.equal(await feuille.locator('.cal-mini .cal-jour').count(), 42, `${theme} / ${voie} : mini-calendrier complet`);
      if (voie === 'Échap') await page.keyboard.press('Escape');
      else if (voie === 'bouton') await feuille.getByRole('button', { name: 'Fermer les calendriers' }).click();
      else await feuille.locator('.cal-mini .cal-jour').nth(10).click();
      await page.waitForFunction(() => ![...document.querySelectorAll('dialog.cal-detail')].some((d) => d.open));
      await page.waitForFunction(() => document.querySelector('.cal-mini')?.children.length === 0);
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Calendriers et filtres');
    }
    await page.close();
  }
  console.log('Calendrier : six semaines pleines (mois de 6, 5 et 4 semaines) et pastille du jour ronde et centrée dans Jour, Semaine, Mois et Année.');
} finally {
  try { await navigateur?.close(); }
  finally { await new Promise((ok) => serveur.close(ok)); }
}
