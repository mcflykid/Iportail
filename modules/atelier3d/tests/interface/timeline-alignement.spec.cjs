const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

const start = Date.parse('2026-11-19T12:22:00Z') / 1000;
const events = [
  ['downloading', 0], ['preheating', 30], ['leveling', 60],
  ['preheating', 420], ['printing', 540], ['paused', 21660],
  ['resumed', 86400], ['finished', 88200],
].map(([kind, offset]) => ({kind, time: start + offset}));
const labels = [
  'Téléchargement en cours', 'Préchauffage', 'Mise à niveau du plateau',
  'Préchauffage', 'Impression en cours', 'En pause', 'Impression reprise', 'Impression terminée',
];

/** Alimente les quatre affichages avec les mêmes phases de démonstration. */
async function mockTimelines(page) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    json.updated_at = json.mqtt_updated_at = '2026-11-19T18:24:00Z';
    Object.assign(json.printer, {
      printer_online: true, job_name: 'Boîte de rangement · PLA', job_state: 'paused',
      job_in_progress: true, job_is_paused: true, is_busy: true, print_timeline: events.slice(0, 6),
    });
    await route.fulfill({response, json});
  });
  await page.route('**/imprimante-api/extras/task?*', async route => {
    const response = await route.fetch(), json = await response.json();
    await route.fulfill({response, json: {...json, timeline: events}});
  });
}

/** Mesure les éléments visibles, y compris les lignes de texte effectivement peintes. */
async function measure(list) {
  return list.evaluate(container => {
    const {left, right} = container.getBoundingClientRect();
    const outer = container.closest('.print-timeline').getBoundingClientRect();
    const overflowing = [];
    const cells = [...container.children].map(item => {
      const {x, y} = item.getBoundingClientRect();
      const range = document.createRange();
      const label = item.querySelector('.timeline-text b');
      const time = item.querySelector('time');
      const icon = item.querySelector('.timeline-icon');
      range.selectNodeContents(label || item);
      const lines = [...range.getClientRects()];
      const rects = [...lines, ...[time, icon].filter(Boolean).map(el => el.getBoundingClientRect())];
      if (rects.some(rect => rect.left < left - 1 || rect.right > right + 1 ||
        rect.left < outer.left - 1 || rect.right > Math.min(outer.right, window.innerWidth) + 1)) {
        overflowing.push(item.textContent);
      }
      const columns = time ? [time.getBoundingClientRect().x, icon.getBoundingClientRect().x] : [x];
      return {y, starts: [...columns, lines[0].x]};
    });
    return {cells, overflowing};
  });
}

async function expectAligned(list, stacked, expectedColumns) {
  const {cells, overflowing} = await measure(list);
  expect(overflowing).toEqual([]);
  const columns = cells.filter(cell => Math.abs(cell.y - cells[0].y) <= 1);
  if (stacked) expect(columns).toHaveLength(1);
  else if (expectedColumns) expect(columns).toHaveLength(expectedColumns);
  else expect(columns.length).toBeGreaterThan(1);
  expect(cells.length).toBeGreaterThan(columns.length);
  for (const [index, cell] of cells.entries()) {
    const above = columns[index % columns.length];
    cell.starts.forEach((x, part) => expect(Math.abs(x - above.starts[part])).toBeLessThanOrEqual(1));
    if (index >= columns.length) expect(cell.y).toBeGreaterThan(cells[index - columns.length].y);
  }
}

test('les légendes et les étapes restent alignées dans les quatre affichages', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockTimelines(page);
  await login(page, 'summary');
  const dialog = page.locator('#past-task-dialog');
  const days = dialog.locator('.timeline-days > ol');

  const checkLayouts = async (list, expectedColumns, followingDay) => {
    for (const [width, height, stacked] of [[1280, 900, false], [1080, 1920, true], [390, 844, true]]) {
      await test.step(`${width} × ${height}`, async () => {
        await page.setViewportSize({width, height});
        await page.evaluate(() => document.fonts.ready);
        await expectAligned(list, stacked, expectedColumns);
        if (followingDay) {
          if (stacked) await expectAligned(followingDay, true);
          const {cells: firstDay} = await measure(list);
          const {cells: secondDay, overflowing} = await measure(followingDay);
          expect(overflowing).toEqual([]);
          for (const [index, cell] of secondDay.entries()) {
            const above = firstDay[stacked ? 0 : index];
            cell.starts.forEach((x, part) =>
              expect(Math.abs(x - above.starts[part])).toBeLessThanOrEqual(1));
          }
        }
      });
    }
    await page.setViewportSize({width: 1280, height: 900});
  };

  for (const [section, id] of [['summary', 'summary-timeline'], ['overview', 'printer-task-timeline']]) {
    await test.step(section, async () => {
      if (section === 'overview') await openSection(page, section);
      const legend = page.locator(`#${id} .timeline-legend`);
      await expect(legend).toBeVisible();
      await expect(legend.locator('span')).toHaveText([
        'Préparation', 'Préchauffage', 'Mise à niveau du plateau', 'Impression', 'Pause',
      ]);
      await checkLayouts(legend);
    });
  }

  await test.step('Détails de la tâche', async () => {
    await page.locator('#task-details-open').click();
    await expect(days).toHaveCount(1);
    await expect(days.locator('.timeline-text b')).toHaveText(labels.slice(0, 6));
    await expect(days.locator('time')).toHaveText(['13:22', '13:22', '13:23', '13:29', '13:31', '19:23']);
    await checkLayouts(days.first(), 3);
    await dialog.locator('.dialog-close').click();
  });

  await test.step('Historique sur deux jours', async () => {
    await openSection(page, 'history');
    await page.locator('#tasks-list .history-detail').first().click();
    await expect(days).toHaveCount(2);
    await expect(days.locator('.timeline-text b')).toHaveText(labels);
    await expect(dialog.locator('.timeline-day')).toHaveText(['jeudi 19 novembre 2026', 'vendredi 20 novembre 2026']);
    await checkLayouts(days.first(), 3, days.last());
  });
});
