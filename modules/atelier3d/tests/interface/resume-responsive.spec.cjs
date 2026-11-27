/** Vérifie la disposition du Résumé pendant le redimensionnement du même onglet. */
const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

for (const theme of ['light','dark']) {
  test(`le Résumé s’adapte à la fenêtre en thème ${theme}`, async ({page}) => {
    await page.addInitScript(value => localStorage.setItem('cloud-page-theme', value), theme);
    await login(page,'summary');
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await expect(page.locator('#summary-ace-boxes')).toContainText('ACE 2 Pro');

    const grid=page.locator('#tab-summary .atelier-summary-grid');
    const cards=['Caméra','Mesures','ACE','À surveiller'].map(name =>
      grid.getByRole('region',{name,exact:true}));
    const documentInitial=await page.evaluateHandle(() => document);

    for (const [width,height,layout] of [
      [1920,1080,'paysage'],
      [1080,1920,'portrait'],
      [800,1280,'portrait'],
      [390,844,'téléphone'],
      [1920,1080,'paysage'],
    ]) {
      await test.step(`${width} × ${height} · ${layout}`, async () => {
        await page.setViewportSize({width,height});
        expect(await documentInitial.evaluate(initial => initial === document)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

        const [frame,camera,measures,ace,watch]=await Promise.all(
          [grid,...cards].map(async locator => {
            await expect(locator).toBeVisible();
            return locator.boundingBox();
          })
        );
        expect(camera.x).toBeCloseTo(frame.x);
        expect(watch.y).toBeGreaterThan(Math.max(measures.y+measures.height,ace.y+ace.height));

        if (layout === 'paysage') {
          expect(measures.x).toBeGreaterThan(camera.x+camera.width);
          expect(measures.y).toBeCloseTo(camera.y);
          expect(ace.y).toBeGreaterThan(measures.y+measures.height);
          expect(ace.x).toBeCloseTo(measures.x);
          expect(watch.x).toBeCloseTo(measures.x);
          expect(watch.width).toBeCloseTo(measures.width);
        } else {
          expect(camera.width).toBeCloseTo(frame.width);
          expect(measures.y).toBeGreaterThan(camera.y+camera.height);
          expect(measures.x).toBeCloseTo(frame.x);
          expect(watch.x).toBeCloseTo(frame.x);
          expect(watch.width).toBeCloseTo(frame.width);
          if (layout === 'portrait') {
            expect(measures.y).toBeCloseTo(ace.y);
            expect(ace.x).toBeGreaterThan(measures.x+measures.width);
            expect(ace.width).toBeCloseTo(measures.width);
            expect(ace.x+ace.width).toBeCloseTo(frame.x+frame.width);
          } else {
            expect(ace.y).toBeGreaterThan(measures.y+measures.height);
            expect(ace.x).toBeCloseTo(frame.x);
            expect(measures.width).toBeCloseTo(frame.width);
            expect(ace.width).toBeCloseTo(frame.width);
          }
        }

        for (const card of cards) {
          const heading=card.getByRole('heading',{level:3});
          await heading.scrollIntoViewIfNeeded();
          await expect(heading).toBeInViewport();
          expect(await card.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
        }
        await page.evaluate(() => window.scrollTo(0,0));
      });
    }
  });
}
