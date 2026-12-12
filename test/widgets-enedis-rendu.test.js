import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { contraste } from '../outils/banc/mesure-atelier.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';
import { calculerCout } from '../server/prive/sources/enedis.js';
import { casCollecteEnedis, creerLecteurEnedisFictif, maintenantEnedis } from './exemples/enedis-detail.mjs';

const chrome = await chromiumPourTests();
const racine = resolve(new URL('..', import.meta.url).pathname);
const fichier = (url) => url.startsWith('/app/') ? join(racine, 'web/public', url.slice(5))
  : url.startsWith('/assets/') ? join(racine, url.slice(1)) : null;
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

const aujourdhui = '2026-11-27';
const jours = Array.from({ length: 35 }, (_, index) => {
  const date = new Date(Date.parse(aujourdhui + 'T12:00:00Z') - (34 - index) * 86_400_000).toISOString().slice(0, 10);
  if (index === 32) return { date, wh: 12_500 };
  return { date, wh: index % 9 === 0 ? 0 : 4200 + (index * 137) % 8300 };
});
const mois = Array.from({ length: 12 }, (_, index) => {
  const date = new Date(Date.UTC(2025, 11 + index, 15)).toISOString().slice(0, 7);
  return { mois: date, wh: 152_000 + index * 9000, totalTtc: 42.17 + index * 2.13, joursConnus: 18 + index % 8 };
});
const donnees = {
  jours, contrat: { puissance: '6 kVA' }, puissanceMax: { va: 5100, date: '2026-11-26' },
  courbe: { date: aujourdhui, intervalleMinutes: 30, points: Array.from({ length: 48 }, (_, i) => ({
    heure: `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`, w: i === 0 ? 0 : 850 + (i * 419) % 4200,
  })) },
  cout: { mois: { euros: 46.82, estimee: false, joursConnus: 21 }, hier: { euros: 2.34, estimee: false },
    historique: mois },
};

test('Résumé, Puissance et Coût restent lisibles aux trois formats, en clair et sombre', { skip: !chrome }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-enedis-rendu-'));
  let navigateur;
  t.after(async () => {
    await navigateur?.fermer();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const serveur = createServer(async (req, res) => {
    if (new URL(req.url, 'http://localhost').pathname === '/temoin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><style>body{margin:16px}.enedis-temoin{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,364px));gap:12px;justify-content:center}.widget-enedis{width:100%;max-width:100%}</style><body><main id="grille"></main><script type="module">
        import { carteEnedis } from '/app/widget-enedis.js';
        const donnees = ${JSON.stringify(donnees)};
        const formats = [
          ['resume-petit','enedis-resume',2,2],['resume-moyen','enedis-resume',4,2],['resume-grand','enedis-resume',4,4],
          ['puissance-moyen','enedis-courbe',4,2],['puissance-grand','enedis-courbe',4,4],
          ['historique-moyen','enedis-historique',4,2],
          ['cout-petit','enedis-cout',2,2],['cout-moyen','enedis-cout',4,2],['cout-grand','enedis-cout',4,4],
        ];
        document.querySelector('#grille').className = 'enedis-temoin';
        const visibles = location.search.includes('capture')
          ? formats.filter(([id]) => ['resume-grand','puissance-grand','cout-moyen'].includes(id)) : formats;
        for (const [id,variante,w,h] of visibles) {
          const titre = id === 'cout-petit' ? 'Consommation de démonstration du logement' : 'Électricité';
          // La planche mesure aussi les cartes hors écran avec les mêmes données fictives.
          const carte = carteEnedis(titre, { w, h, apercu: true, exemple: donnees },
            { variante, maintenant: () => Date.parse('2026-11-28T12:00:00Z') });
          carte.id = id;
          carte.style.width = w === 2 ? '172px' : '364px';
          carte.style.height = h === 2 ? '172px' : '364px';
          document.querySelector('#grille').append(carte);
        }
      </script></body></html>`);
      return;
    }
    const chemin = fichier(new URL(req.url, 'http://localhost').pathname);
    if (!chemin || !chemin.startsWith(racine + '/')) { res.writeHead(404).end(); return; }
    try { res.writeHead(200, { 'Content-Type': types[extname(chemin)] ?? 'application/octet-stream' }).end(await readFile(chemin)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => serveur.close(resolve)));
  const origine = `http://127.0.0.1:${serveur.address().port}`;
  navigateur = await ouvrirChromium(chrome, join(dossier, 'chrome'), origine);
  await navigateur.appeler('Page.navigate', { url: origine + '/temoin' });
  for (let i = 0; i < 100 && !(await navigateur.evaluer('document.querySelectorAll(".widget-enedis").length === 9')); i++) await new Promise((r) => setTimeout(r, 30));
  await t.test('la sortie du lecteur conserve le Résumé quand la courbe détaillée manque', async (t) => {
    for (const cas of casCollecteEnedis) await t.test(`HTTP ${cas.statut} · ${cas.nom}`, async () => {
      const donneesLues = await creerLecteurEnedisFictif(cas)();
      const rendu = await navigateur.evaluer(`(async () => {
        const { carteEnedis } = await import('/app/widget-enedis.js');
        const donnees = ${JSON.stringify(donneesLues)};
        const format = { w: 4, h: 4, apercu: true, exemple: donnees };
        const maintenant = () => ${maintenantEnedis};
        const resume = carteEnedis('Électricité', format, { variante: 'enedis-resume', maintenant });
        const puissance = carteEnedis('Électricité', format, { variante: 'enedis-courbe', maintenant });
        return {
          consommation: resume.querySelector('.enedis-mesure.principale > b')?.textContent,
          resumeVide: Boolean(resume.querySelector('.enedis-vide')),
          courbe: Boolean(puissance.querySelector('.enedis-courbe svg path.trait')),
          messagePuissance: puissance.querySelector('.enedis-corps .enedis-vide')?.textContent ?? null,
        };
      })()`);
      assert.equal(rendu.consommation, '10,0 kWh');
      assert.equal(rendu.resumeVide, false);
      assert.equal(rendu.courbe, cas.courbeVisible);
      assert.equal(rendu.messagePuissance, cas.courbeVisible ? null : cas.messageAttendu);
    });
  });
  for (const [largeur, hauteur] of [[1280, 800], [1920, 1080], [834, 1194], [430, 932], [390, 844]]) {
    await navigateur.appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < 600 });
    for (let i = 0; i < 100 && !(await navigateur.evaluer('document.querySelectorAll(".widget-enedis").length === 9')); i++) await new Promise((r) => setTimeout(r, 30));
    for (const sombre of [false, true]) {
      await navigateur.evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
      const controles = await navigateur.evaluer(`(() => [...document.querySelectorAll('.widget-enedis')].map((carte) => {
        const r = carte.getBoundingClientRect(), corps = carte.querySelector('.enedis-corps').getBoundingClientRect();
        const dansCarte = (n) => { const x = n.getBoundingClientRect(); return x.left >= r.left - 1 && x.right <= r.right + 1 && x.top >= r.top - 1 && x.bottom <= r.bottom + 1; };
        const chevauchement = (a,b) => { const x=a.getBoundingClientRect(), y=b.getBoundingClientRect(); return x.left < y.right-1 && x.right > y.left+1 && x.top < y.bottom-1 && x.bottom > y.top+1; };
        const mesures = [...carte.querySelectorAll('.enedis-mesure')].map((m) => {
          const lignes = [...m.children].filter((n) => ['SPAN','B','SMALL'].includes(n.tagName) && n.getBoundingClientRect().width > 0);
          return { horsCarte: lignes.some((n) => !dansCarte(n)), chevauchement: lignes.some((n,i) => lignes.slice(i+1).some((s) => chevauchement(n,s))) };
        });
        return { id: carte.id, largeur: r.width, hauteur: r.height, contenuDepasse: corps.bottom > r.bottom + 1,
          chiffres: [...carte.querySelectorAll('.enedis-mesure > b')].map((n) => n.scrollWidth > n.clientWidth + 1), mesures,
          texte: carte.textContent };
      }))()`);
      assert.equal(controles.length, 9);
      for (const carte of controles) {
        assert.equal(carte.contenuDepasse, false, `${largeur}×${hauteur} ${carte.id} déborde en ${sombre ? 'sombre' : 'clair'}`);
        assert.ok(carte.chiffres.every((depasse) => !depasse), `${largeur}×${hauteur} ${carte.id} contient un chiffre rogné`);
        assert.ok(carte.mesures.every(({ horsCarte, chevauchement }) => !horsCarte && !chevauchement),
          `${largeur}×${hauteur} ${carte.id} contient un libellé ou montant hors carte ou chevauché`);
      }
      for (const id of ['historique-moyen', 'resume-grand']) {
        const graphique = await navigateur.evaluer(`(() => {
          const figure = document.querySelector('#${id} .enedis-barres');
          const cadre = figure.getBoundingClientRect();
          const titre = figure.querySelector('.enedis-barres-titre');
          const ligne = figure.querySelector('.enedis-moyenne');
          const moyenne = figure.querySelector('.enedis-moyenne-texte');
          const centres = (n) => { const r = n.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
          const barres = [...figure.querySelectorAll('rect')];
          const pic = barres.reduce((a, b) => Number(b.getAttribute('height')) >= Number(a.getAttribute('height')) ? b : a);
          const valeur = [...figure.querySelectorAll('.enedis-valeur')];
          const [x0, y0] = centres(moyenne);
          const margeMoyenne = figure.querySelector('.enedis-moyenne-colonne').getBoundingClientRect();
          const ecarts = [[Math.abs(x0 - (margeMoyenne.x + margeMoyenne.width / 2)), Math.abs(y0 - centres(ligne)[1])]];
          return {
            titre: titre.textContent, moyenne: moyenne.textContent, pointilles: getComputedStyle(ligne).strokeDasharray !== 'none',
            valeurs: valeur.map((n, i) => {
              const barre = i === 0 ? pic : barres.at(-1);
              const [x, y] = centres(n);
              const distance = i === 0 && figure.querySelector('.pic-decale') ? 20 : 8;
              ecarts.push([Math.abs(x - centres(barre)[0]), Math.abs(y - barre.getBoundingClientRect().top + distance)]);
              return n.textContent;
            }),
            ecarts,
            deborde: [titre, moyenne, ...valeur].some((n) => {
              const r = n.getBoundingClientRect();
              return r.left < cadre.left - 1 || r.right > cadre.right + 1 || r.top < cadre.top - 1 || r.bottom > cadre.bottom + 1;
            }) || cadre.bottom > figure.closest('.enedis-corps').getBoundingClientRect().bottom + 1,
          };
        })()`);
        const periode = jours.slice(-30);
        const format = (wh) => new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(wh / 1000);
        assert.equal(graphique.titre, 'kWh par jour');
        assert.equal(graphique.pointilles, true);
        assert.equal(graphique.moyenne, 'moy. ' + format(periode.reduce((total, j) => total + j.wh, 0) / periode.length));
        assert.deepEqual(graphique.valeurs, [format(Math.max(...periode.map((j) => j.wh))), format(periode.at(-1).wh)]);
        assert.ok(graphique.ecarts.every(([x, y]) => x <= 1 && y <= 1), `${id} · écarts ${JSON.stringify(graphique.ecarts)}`);
        assert.equal(graphique.deborde, false, `${id} · ${largeur}×${hauteur}`);
      }
      const ecartDesAxes = await navigateur.evaluer(`(() => {
        const figure = document.querySelector('#puissance-grand .enedis-courbe');
        const echelle = figure.querySelector('svg').getScreenCTM();
        const ecarts = (selecteur, direction, coordonnees) => [...figure.querySelectorAll(selecteur)].map((n, i) => {
          const r = n.getBoundingClientRect(), point = new DOMPoint(...coordonnees[i]).matrixTransform(echelle);
          return Math.abs(direction === 'x' ? point.x - (r.x + r.width / 2) : point.y - (r.y + r.height / 2));
        });
        return [...ecarts('.enedis-heures span', 'x', [[5,0],[35,0],[65,0],[95,0],[125,0]]),
          ...ecarts('.enedis-echelle span', 'y', [[0,4],[0,20],[0,36]])];
      })()`);
      assert.ok(ecartDesAxes.every(ecart => ecart < 1), 'chaque graduation correspond à sa position sur la courbe');
      assert.match(controles.find(({ id }) => id === 'puissance-grand').texte, /6 kVA/);
      assert.match(controles.find(({ id }) => id === 'puissance-grand').texte, /5,1 kVA/);
      assert.match(controles.find(({ id }) => id === 'cout-grand').texte, /Moyenne \/ jour/);
      const resumeGrand = controles.find(({ id }) => id === 'resume-grand');
      assert.match(resumeGrand.texte, /30 jours/);
      assert.match(resumeGrand.texte, /29 oct\./);
      assert.match(resumeGrand.texte, /27 nov\./);
      const coutMoyen = controles.find(({ id }) => id === 'cout-moyen');
      assert.match(coutMoyen.texte, /Ce mois46,82\s€21 j relevés/);
      assert.match(coutMoyen.texte, /Dernier jour2,34\s€calculé/);
      assert.match(coutMoyen.texte, /Mois dernier63,47\s€/);
      // Revue du 8 décembre 2026 : la tendance des mois remplit le bas du format moyen, plus de demi-tuile vide.
      assert.equal(await navigateur.evaluer('document.querySelectorAll("#cout-moyen .enedis-barres-montants").length'), 1);
      const historique = await navigateur.evaluer('(() => ({figures: document.querySelectorAll("#resume-grand .enedis-barres").length, barres: document.querySelectorAll("#resume-grand .enedis-barres rect").length}))()');
      assert.equal(historique.figures, 1);
      assert.equal(historique.barres, 30, 'le grand Résumé montre les trente jours distincts du jeu synthétique');
      for (const id of ['cout-petit', 'cout-grand']) {
        const alignementCouts = await navigateur.evaluer(`(() => {
          const figure = document.querySelector('#${id} .enedis-barres-montants');
          const centres = (selecteur) => [...figure.querySelectorAll(selecteur)].map((n) => {
            const r = n.getBoundingClientRect();
            return (r.left + r.right) / 2;
          });
          const dimensions = (selecteur) => {
            const { x, width, height } = figure.querySelector(selecteur).getBoundingClientRect();
            return [x, width, height];
          };
          return { barres: centres('svg rect'), etiquettes: centres('figcaption span'),
            svg: dimensions('svg'), legende: dimensions('figcaption') };
        })()`);
        assert.equal(alignementCouts.barres.length, 2);
        assert.equal(alignementCouts.etiquettes.length, 2);
        assert.ok(alignementCouts.barres.every((x, i) => Math.abs(x - alignementCouts.etiquettes[i]) <= 1),
          `Chaque mois doit être centré sous sa barre dans ${id} (${largeur}×${hauteur}, ${sombre ? 'sombre' : 'clair'}) : ${JSON.stringify(alignementCouts)}`);
      }
    }
  }
  const coutMoyen = await navigateur.evaluer(`(() => {
    const carte = document.querySelector('#cout-moyen'), r = carte.getBoundingClientRect();
    return { largeur: r.width, hauteur: r.height };
  })()`);
  assert.equal(coutMoyen.largeur, 358);
  assert.equal(coutMoyen.hauteur, 172);
  await t.test('un titre personnalisé trop long annonce visuellement la troncature', async () => {
    const titre = await navigateur.evaluer(`(() => {
      const titre = document.querySelector('#cout-petit .enedis-titre');
      return { texte: titre.textContent, libelleComplet: titre.title,
        tronque: titre.scrollWidth > titre.clientWidth, debordement: getComputedStyle(titre).textOverflow };
    })()`);
    assert.equal(titre.texte, 'Consommation de démonstration du logement · Coût');
    assert.equal(titre.libelleComplet, titre.texte);
    assert.equal(titre.tronque, true);
    assert.equal(titre.debordement, 'ellipsis');
  });
  await t.test('les montants principaux en petits caractères atteignent un contraste de 4,5', async () => {
    for (const sombre of [false, true]) {
      const couleurs = await navigateur.evaluer(`(() => {
        document.body.classList.toggle('sombre', ${sombre});
        const carte = document.querySelector('#cout-moyen');
        const chiffre = carte.querySelector('.enedis-mesure.principale > b');
        const couleur = (noeud, propriete) => getComputedStyle(noeud)[propriete].match(/[0-9.]+/g).map(Number);
        const [r, v, b, alpha = 1] = couleur(carte, 'backgroundColor');
        const fond = ${sombre} ? [70, 82, 79] : [228, 228, 233];
        return { texte: couleur(chiffre, 'color'),
          fond: [r, v, b].map((canal, i) => canal * alpha + fond[i] * (1 - alpha)) };
      })()`);
      const rapport = contraste(couleurs.texte, couleurs.fond);
      assert.ok(rapport >= 4.5, `Contraste ${rapport.toFixed(2)} en thème ${sombre ? 'sombre' : 'clair'}`);
    }
  });
  await t.test('Coût affiche le statut calculé par le serveur pour une courbe partielle ou complète', async () => {
    const date = '2026-02-26';
    const jours = [{ date, wh: 10_000 }];
    const tarif = { hc: 0.1, hp: 0.2, abonnement: 0 };
    for (const [repartition, montant, detail] of [
      [{ hc: 300, hp: 0 }, /^≈ 1,97\s€$/, 'estimé'],
      [{ hc: 4000, hp: 6000 }, /^1,60\s€$/, 'calculé'],
    ]) {
      const cout = calculerCout(jours, { [date]: repartition }, tarif);
      // Le petit format garde le montant (« ≈ » pour une estimation) sans la mention, qui ne tenait plus sous la courbe.
      for (const w of [2, 4]) {
        const mesures = await navigateur.evaluer(`(async () => {
          const { carteEnedis } = await import('/app/widget-enedis.js');
          const carte = carteEnedis('Électricité', {w:${w},h:2,apercu:true,exemple:${JSON.stringify({ jours, cout })}},
            {variante:'enedis-cout', maintenant:()=>Date.parse('2026-02-27T12:00:00Z')});
          return Object.fromEntries([...carte.querySelectorAll('.enedis-mesure')].map(m =>
            [m.querySelector('span').textContent, {valeur:m.querySelector('b').textContent, detail:m.querySelector('small')?.textContent}]));
        })()`);
        assert.match(mesures['Ce mois'].valeur, montant);
        assert.match(mesures['Dernier jour'].valeur, montant);
        assert.equal(mesures['Dernier jour'].detail, w === 2 ? undefined : detail);
      }
    }
  });
  await t.test('Coût distingue les zéros et les montants manquants aux trois formats', async () => {
    for (const [largeur, hauteur] of [[430, 932], [768, 1024], [1280, 800]]) {
      await navigateur.appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < 600 });
      for (const sombre of [false, true]) {
        const cas = await navigateur.evaluer(`(async () => {
          const { carteEnedis } = await import('/app/widget-enedis.js');
          document.body.classList.toggle('sombre', ${sombre});
          const jours = [{date:'2026-10-31', wh:5000}, {date:'2026-11-26', wh:4000}, {date:'2026-11-27', wh:0}];
          const octobre = {mois:'2026-10', totalTtc:0, abonnementTtc:2};
          const novembre = {mois:'2026-11', totalTtc:12, abonnementTtc:2};
          const complet = {mois:{euros:0, joursConnus:2}, hier:{euros:0}, historique:[octobre, novembre]};
          const scenarios = {
            complet,
            sansAbonnement:{...complet, historique:complet.historique.map(({abonnementTtc, ...mois}) => mois)},
            inconnus:{...complet, mois:{euros:null}, hier:{euros:null}},
            absents:{historique:complet.historique},
            sansHistorique:{...complet, historique:[]},
            historiqueInconnu:{...complet, historique:[{...octobre,totalTtc:null}, {mois:'2026-11'}]},
            unMois:{...complet, historique:[octobre]},
            aucunJourCompte:{...complet, mois:{euros:0, joursConnus:0}},
          };
          const resultats = [];
          for (const [w,h] of [[2,2],[4,2],[4,4]]) for (const [nom,cout] of Object.entries(scenarios)) {
            const carte = carteEnedis('Électricité', {w,h,apercu:true,exemple:{jours,cout}},
              {variante:'enedis-cout', maintenant:()=>Date.parse('2026-11-28T12:00:00Z')});
            carte.style.cssText = 'width:' + (w === 2 ? 172 : Math.min(364, innerWidth - 32)) + 'px;height:' + (h === 2 ? 172 : 364) + 'px';
            document.querySelector('#grille').append(carte);
            const corps = carte.querySelector('.enedis-corps');
            const mesures = Object.fromEntries([...carte.querySelectorAll('.enedis-mesure')].map(m =>
              [m.querySelector('span').textContent, {valeur:m.querySelector('b').textContent,
                detail:m.querySelector('small')?.textContent, colonne:m.offsetLeft}]));
            resultats.push({w,h,nom,mesures, texte:corps.textContent,
              barres:carte.querySelectorAll('.enedis-barres-montants rect').length,
              deborde: [corps.scrollHeight - corps.clientHeight,
                ...[...corps.querySelectorAll('.enedis-mesure > *')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent)]});
            carte.remove();
          }
          return resultats;
        })()`);
        for (const {w, h, nom, mesures, texte, barres, deborde} of cas) {
          const contexte = `${largeur}×${hauteur}, ${sombre ? 'sombre' : 'clair'}, ${w}×${h}, ${nom}`;
          assert.ok(deborde[0] <= 1 && deborde.length === 1, contexte + " " + JSON.stringify(deborde));
          assert.doesNotMatch(texte, /NaN|undefined/, contexte);
          const manque = ['inconnus', 'absents'].includes(nom);
          assert.match(mesures['Ce mois'].valeur, manque ? /^—$/ : /^0,00\s€$/, contexte);
          if (h === 2 && !manque) assert.match(mesures['Dernier jour'].valeur, /^0,00\s€$/, contexte);
          if (w === 2 || h === 4) assert.equal(barres, ['sansHistorique', 'historiqueInconnu', 'unMois'].includes(nom) ? 0 : 2, contexte);
          if (h === 4) assert.equal(Boolean(mesures['Fin du mois']), !manque && nom !== 'aucunJourCompte', contexte);
          const complet = cas.find(c => c.w === w && c.h === h && c.nom === 'complet');
          if (manque) assert.equal(mesures['Ce mois'].detail, 'Coût indisponible', contexte);
          if (h === 2 && manque) assert.equal(mesures['Dernier jour'].detail,
            nom === 'absents' ? 'Coût non fourni' : 'Coût indisponible', contexte);
          if (w === 4 && h === 2) {
            assert.equal(barres, ['sansHistorique', 'historiqueInconnu', 'unMois'].includes(nom) ? 0 : 2, contexte);
            if (mesures['Mois dernier']) {
              assert.match(mesures['Mois dernier'].valeur, /^0,00\s€$/, contexte);
              assert.equal(mesures['Mois dernier'].colonne, complet.mesures['Mois dernier'].colonne, contexte);
            }
          }
          if (h === 4 && manque) assert.equal(mesures['12 derniers mois'].colonne, complet.mesures['12 derniers mois'].colonne, contexte);
          if (['sansHistorique', 'historiqueInconnu'].includes(nom)) {
            if (w === 2) assert.match(texte, /Sans historique/, contexte);
            if (h === 4) assert.match(texte, /Historique indisponible/, contexte);
          }
          if (w === 2 && nom === 'unMois') assert.match(texte, /Un seul mois tarifé/, contexte);
          if (nom === 'sansAbonnement') assert.deepEqual({ mesures, texte, barres }, {
            mesures: complet.mesures, texte: complet.texte, barres: complet.barres,
          }, contexte);
        }
      }
    }
  });
  if (process.env.APERCU_WIDGETS_ELECTRICITE) {
    await navigateur.appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await navigateur.appeler('Page.navigate', { url: origine + '/temoin?capture' });
    for (let i = 0; i < 100 && !(await navigateur.evaluer('document.querySelectorAll(".enedis-barres rect").length >= 30')); i++) {
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    await navigateur.evaluer('document.body.classList.add("sombre")');
    const rect = await navigateur.evaluer(`(() => {
      const cartes = [...document.querySelectorAll('.widget-enedis')].map(n => n.getBoundingClientRect());
      return { x: cartes[0].left - 8, y: cartes[0].top - 8, width: cartes.at(-1).right - cartes[0].left + 16,
        height: Math.max(...cartes.map(r => r.height)) + 16, scale: 1 };
    })()`);
    for (const [chemin, sombre] of [[process.env.APERCU_WIDGETS_ELECTRICITE, true],
      [process.env.APERCU_WIDGETS_ELECTRICITE_CLAIR, false]]) {
      if (!chemin) continue;
      await navigateur.evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
      const capture = await navigateur.appeler('Page.captureScreenshot', { format: 'png', clip: rect });
      await writeFile(chemin, Buffer.from(capture.data, 'base64'));
    }
  }
});
