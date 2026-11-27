const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

test('la supervision accorde « requête » et « erreur » au singulier',async({page})=>{
  await page.route('**/imprimante-api/monitoring',async route=>{
    const json=await (await route.fetch()).json();
    Object.assign(json.http,{requests_window:1,errors_window:1});
    await route.fulfill({json});
  });
  await login(page,'fleet');
  const card=key=>page.locator(`#monitor-grid [data-monitor-key="${key}"] .monitor-card-context`);
  await expect(card('errors')).toHaveText(/^1 erreur sur \d+ s$/);
  await expect(card('requests')).toHaveText(/^1 requête sur \d+ s$/);
  await expect(card('latency')).toHaveText('1 requête dans la fenêtre');
});
