const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

/** Page Imprimante (#625) : cinq cartes dans une grille régulière, sans trou entre elles. */
const CARTES=['printer-job','printer-setpoints-card','printer-queue','printer-maintenance','printer-hardware'];
const mesures=page=>page.evaluate(classes=>{
  const out={};
  for(const c of classes){const r=document.querySelector('.printer-board > .'+c).getBoundingClientRect();out[c]={x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,r:r.right};}
  return out;
},CARTES);

for(const theme of ['light','dark']){
  test(`ordinateur (${theme}) : deux colonnes égales, un seul espacement, colonnes de même hauteur`,async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await login(page);
    await page.evaluate(m=>{const s=document.querySelector('#interface-theme');if(s){s.value=m;s.dispatchEvent(new Event('change',{bubbles:true}));}},theme);
    await openSection(page,'overview');
    await expect(page.locator('.printer-board > .atelier-card')).toHaveCount(5);
    // Les cartes Commandes et Chronologie n’existent plus : les commandes sont dans la carte Impression.
    await expect(page.locator('.printer-commands, .printer-chronology')).toHaveCount(0);
    const m=await mesures(page);
    const gap=await page.evaluate(()=>parseFloat(getComputedStyle(document.querySelector('.printer-board')).rowGap));
    expect(gap).toBeGreaterThan(0);
    // Colonnes égales : Impression à gauche, Matériel et micrologiciel à droite, sur la même rangée.
    expect(m['printer-job'].w).toBeCloseTo(m['printer-hardware'].w,0);
    expect(m['printer-job'].y).toBeCloseTo(m['printer-hardware'].y,0);
    // Chaque rangée se termine à la même hauteur dans les deux colonnes : pas de trou sous la plus courte.
    expect(m['printer-job'].b).toBeCloseTo(m['printer-hardware'].b,0);
    expect(m['printer-setpoints-card'].b).toBeCloseTo(m['printer-maintenance'].b,0);
    // Un seul espacement : entre colonnes et entre rangées.
    expect(m['printer-hardware'].x-m['printer-job'].r).toBeCloseTo(gap,0);
    expect(m['printer-setpoints-card'].y-m['printer-job'].b).toBeCloseTo(gap,0);
    expect(m['printer-queue'].y-m['printer-hardware'].b).toBeCloseTo(gap,0);
    expect(m['printer-maintenance'].y-m['printer-queue'].b).toBeCloseTo(gap,0);
    // Rien ne dépasse horizontalement.
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  });
}

test('téléphone : une colonne, dans l’ordre de lecture, sans défilement horizontal',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page);
  await openSection(page,'overview');
  const m=await mesures(page);
  for(let i=1;i<CARTES.length;i++){
    expect(m[CARTES[i]].y).toBeGreaterThanOrEqual(m[CARTES[i-1]].b-1);
    expect(m[CARTES[i]].x).toBeCloseTo(m[CARTES[0]].x,0);
    expect(m[CARTES[i]].w).toBeCloseTo(m[CARTES[0]].w,0);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // L’impression en cours, avec ses commandes, est la première carte.
  expect(m['printer-job'].y).toBeLessThan(m['printer-setpoints-card'].y);
});

for (const theme of ['light', 'dark']) {
  test.describe(`portrait à 820 px (${theme})`, () => {
    test.use({viewport:{width:820, height:1180}});
    test.beforeEach(async ({page}) => {
      await page.addInitScript(mode => localStorage.setItem('cloud-page-theme', mode), theme);
    });

    test('les cibles de la buse et du plateau tiennent sur une ligne', async ({page}) => {
      await login(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      for (const id of ['printer-nozzle-target', 'printer-bed-target']) {
        const target = page.locator('#' + id);
        await expect(target).toBeVisible();
        await expect(target).toHaveText('0 °C');
        const lines = await target.evaluate(cell => {
          const text = document.createRange();
          text.selectNodeContents(cell);
          return new Set(Array.from(text.getClientRects(), rect => rect.top)).size;
        });
        expect.soft(lines, id).toBe(1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820);
    });

    test('l’entretien dépassé est rouge et les rappels restent orange', async ({page}) => {
      const items = [105, 100, 95].map(elapsed => ({
        id:`test-${elapsed}`, name:`Opération ${elapsed}`, interval:100, unit:'hours', enabled:true, elapsed,
      }));
      await page.route('**/imprimante-api/maintenance*', route => route.fulfill({json:{items, hours:120}}));
      await login(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const colors = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('span'));
        probe.style.color = 'var(--atelier-error)';
        const red = getComputedStyle(probe).color;
        probe.style.color = 'var(--atelier-warning)';
        const orange = getComputedStyle(probe).color;
        probe.remove();
        return {red, orange};
      });
      const list = page.locator('#printer-maintenance-list');
      for (const [label, color] of [['Dépassé de 5 h', colors.red], ['À faire', colors.orange], ['Dans 5 h', colors.orange]]) {
        const status = list.getByText(label, {exact:true});
        await expect(status).toBeVisible();
        await expect.soft(status, label).toHaveCSS('color', color, {timeout:1000});
      }
    });
  });
}

test('aucune commande de la page Imprimante n’est perdue',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await login(page);
  await openSection(page,'overview');
  const board=page.locator('.printer-board');
  for(const id of ['task-details-open','controls-open','queue-open','maintenance-open','printer-speed-apply','printer-light-on','printer-light-off'])
    await expect(board.locator('#'+id)).toHaveCount(1);
  await expect(board.locator('.printer-job [data-command]')).toHaveCount(3);
  await expect(board.locator('[data-command]')).toHaveCount(3);
  // Retirés sur décision du propriétaire : axes et micrologiciel (déjà sur les pages Caméra et Réglages), liste de la Chronologie.
  for(const id of ['printer-axes-open','printer-firmware-open','printer-firmware-versions','printer-chronology-events'])
    await expect(page.locator('#'+id)).toHaveCount(0);
  await expect(board.locator('#printer-setpoints button[type="submit"]')).toHaveCount(5);
});
