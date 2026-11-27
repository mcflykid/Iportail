// Refonte B, lot 5 (#548) : connexion et vue mur codées d’après la maquette validée (PR #616).
const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

/** Résout une couleur des règles dans le thème courant, pour la comparer à un style calculé. */
function tokenColor(page,token){
  return page.evaluate(token=>{
    const probe=document.createElement('span');
    probe.style.color=`var(${token})`;
    document.body.append(probe);
    const color=getComputedStyle(probe).color;
    probe.remove();
    return color;
  },token);
}

for (const theme of ['light','dark']) {
  test(`connexion : carte B et bouton d’accent en mode ${theme}, erreur en ligne rouge`,async({page})=>{
    await page.addInitScript(theme=>localStorage.setItem('cloud-page-theme',theme),theme);
    await page.setViewportSize({width:1366,height:768});
    await page.goto('/login');
    const card=page.locator('.login-card');
    await expect(card.locator('header')).toContainText('Anycubic Cloud Page');
    await expect(card.locator('footer')).toHaveText('Votre session reste ouverte pendant huit heures au maximum.');
    // Avant : le bouton était de la couleur du texte (noir en clair).
    const submit=page.getByRole('button',{name:'Se connecter',exact:true});
    expect(await submit.evaluate(element=>getComputedStyle(element).backgroundColor)).toBe(await tokenColor(page,'--atelier-accent'));
    // « Afficher » est un bouton à côté du mot de passe, à la même hauteur.
    const [field,toggle]=await Promise.all([page.getByLabel('Mot de passe',{exact:true}).boundingBox(),page.locator('#password-visibility').boundingBox()]);
    expect(toggle.x).toBeGreaterThan(field.x+field.width);
    expect(toggle.height).toBe(field.height);
    expect(field.height).toBe(36);
    // La carte est à gauche, la scène à droite.
    const [cardBox,scene]=await Promise.all([card.boundingBox(),page.locator('.login-print-art').boundingBox()]);
    expect(cardBox.width).toBe(440);
    expect(cardBox.x+cardBox.width).toBeLessThan(scene.x);

    // Une seule tentative refusée pour toute la suite : le serveur bloque après cinq échecs.
    if (theme!=='light') return;
    await page.getByLabel('Identifiant').fill('admin');
    await page.getByLabel('Mot de passe',{exact:true}).fill('mot-de-passe-faux');
    await submit.click();
    const error=page.getByRole('alert');
    await expect(error).toHaveText('Identifiant ou mot de passe incorrect.');
    expect(await error.evaluate(element=>getComputedStyle(element).borderTopColor)).toBe(await tokenColor(page,'--atelier-error'));
    const [errorBox,username]=await Promise.all([error.boundingBox(),page.getByLabel('Identifiant').boundingBox()]);
    expect(errorBox.y+errorBox.height).toBeLessThan(username.y);
  });
}

test('vue mur : suit le mode clair ou sombre de l’atelier',async({page})=>{
  await login(page,'summary');
  for (const theme of ['light','dark']) {
    await page.evaluate(theme=>localStorage.setItem('cloud-page-theme',theme),theme);
    await page.goto('/imprimante-api/ui/mur');
    // Avant : la vue mur était forcée en sombre et en contraste élevé.
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await expect(page.locator('html')).not.toHaveAttribute('data-contrast','high');
    const background=await page.locator('body').evaluate(element=>getComputedStyle(element).backgroundColor);
    expect(background).toBe(theme==='light'?'rgb(243, 244, 246)':'rgb(17, 21, 26)');
  }
});

test('vue mur : tient sur l’écran sans défilement, textes dans les tailles des règles',async({page})=>{
  await login(page,'summary');
  await page.goto('/imprimante-api/ui/mur');
  await expect(page.locator('#wall-progress-text')).toHaveText('100 %');
  await expect(page.locator('#wall-ace .wall-spool')).toHaveCount(4);
  for (const viewport of [{width:1366,height:768},{width:1920,height:1080}]) {
    await page.setViewportSize(viewport);
    // Avant : la rangée des bobines était coupée en bas en 1366 × 768.
    expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(viewport.height);
    for (const article of await page.locator('#wall-ace article').all()) await expect(article).toBeInViewport({ratio:1});
    // Avant : le pourcentage montait jusqu’à 84 px, hors des six tailles des règles.
    const sizes=await page.evaluate(()=>[...document.querySelectorAll('.wall *')]
      .filter(element=>element.childNodes.length&&[...element.childNodes].some(child=>child.nodeType===3&&child.textContent.trim()))
      .map(element=>parseFloat(getComputedStyle(element).fontSize)));
    expect(sizes.filter(size=>![12,13,14,16,20,28].includes(size))).toEqual([]);
  }
  await expect(page.locator('#wall-state')).toHaveAttribute('data-state','idle');
  await expect(page.locator('#wall-no-image')).toBeHidden();
});

test('vue mur hors ligne : repère carré, ni caméra ni aperçu, message de retour',async({page})=>{
  await login(page,'summary');
  await page.route('**/imprimante-api/status**',async route=>{
    const response=await route.fetch();
    const snapshot=await response.json();
    snapshot.printer.printer_online=false;
    await route.fulfill({response,json:snapshot});
  });
  await page.goto('/imprimante-api/ui/mur');
  await expect(page.locator('#wall-state')).toHaveText('Hors ligne');
  await expect(page.locator('#wall-state')).toHaveAttribute('data-state','offline');
  expect(await page.locator('#wall-state').evaluate(element=>getComputedStyle(element,'::before').borderRadius)).toBe('0px');
  await expect(page.locator('#wall-no-image')).toBeVisible();
  await expect(page.locator('#wall-preview')).toBeHidden();
  await expect(page.getByText('La caméra et l’aperçu reviennent quand l’imprimante est en ligne.')).toBeVisible();
});
