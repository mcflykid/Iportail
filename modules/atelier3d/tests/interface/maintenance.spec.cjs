const {test, expect} = require('./fixtures.cjs');
const {login} = require('./helpers.cjs');

test('une intervention locale ne sollicite aucune commande physique', async ({page}) => {
  let rows = [], commands = 0, done;
  await page.route('**/imprimante-api/command', route => { commands++; return route.abort(); });
  await page.route('**/imprimante-api/maintenance', route => {
    if (route.request().method() === 'POST') {
      const data = route.request().postDataJSON();
      if (data.action === 'save') rows = [{...data,id:'op',history:[]}];
      if (data.action === 'done') {
        done = data;
        rows[0] = {...rows[0],elapsed:0,history:[{time:1794576000,hours:120.4,note:data.note}]};
      }
    }
    return route.fulfill({json:{items:rows,hours:120.46}});
  });
  await login(page);
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  const dialog = page.getByRole('dialog',{name:'Entretien'});
  // Le compteur reste formaté : jamais la valeur flottante brute du constructeur.
  await expect(dialog).toContainText('120,5 h');
  await expect(dialog).not.toContainText('120.46');
  await dialog.getByRole('button',{name:'Ajouter une opération'}).click();
  await dialog.getByRole('textbox',{name:'Opération',exact:true}).fill('Nettoyage du plateau');
  await dialog.getByLabel('Intervalle', {exact:true}).fill('50');
  await dialog.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await dialog.getByRole('button',{name:'Marquer « Nettoyage du plateau » comme fait'}).click();
  const panel = dialog.getByRole('form',{name:'Opération faite'});
  await expect(panel.getByLabel('Compteur de l’intervention')).toHaveValue('120.4');
  await panel.getByLabel('Note (facultative)').fill('Plateau nettoyé');
  await panel.getByRole('button',{name:'Enregistrer l’intervention'}).click();
  // Une opération qui vient d’être faite passe au vert : l’état est porté par le bouton « Fait ».
  await expect(dialog.getByRole('button',{name:'Marquer « Nettoyage du plateau » comme fait'})).toHaveAttribute('data-level','ok');
  expect(done).toMatchObject({id:'op', note:'Plateau nettoyé', last_hours:null});
  await dialog.getByRole('button',{name:'Historique des interventions'}).click();
  await expect(dialog.getByText(/Plateau nettoyé/)).toBeVisible();
  expect(commands).toBe(0);
});

test('la démonstration présente des opérations du wiki dans trois unités', async ({page}) => {
  await login(page);
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  const dialog = page.getByRole('dialog',{name:'Entretien'});
  await expect(dialog).toContainText('sans graisse');
  await expect(dialog).toContainText(' j sur 90 j');
  await expect(dialog).toContainText(' kg sur 3 kg');
  // Plus de pastille d’état : « Fait » porte la couleur, et le nom accessible dit l’état.
  await expect(dialog.locator('.maintenance-list .atelier-count')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:/comme fait \(en retard\)/})).toHaveAttribute('data-level','late');
});

test('le carnet d’entretien s’ouvre dans l’atelier sans commande ni renvoi vers le wiki', async ({page}) => {
  let commands = 0;
  await page.route('**/imprimante-api/command', route => { commands++; return route.abort(); });
  await login(page);
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  const dialog = page.getByRole('dialog',{name:'Entretien'});
  // Chaque opération du registre par défaut ouvre sa fiche du carnet (#452).
  await dialog.getByRole('button',{name:'Fiche du carnet : Tiges de l’axe X'}).click();
  const guide = page.getByRole('dialog',{name:'Carnet d’entretien'});
  await expect(guide.getByRole('heading',{name:'Tiges de l’axe X'})).toBeFocused();
  await expect(guide).toContainText('Ne graissez jamais l’axe X');
  await expect(guide).toContainText('Rappel réglé dans l’atelier');
  await expect(guide.getByRole('img',{name:'Schéma : Tiges de l’axe X'})).toBeVisible();
  await guide.getByRole('button',{name:'Tous les points'}).click();
  await expect(guide.getByRole('list',{name:'Points d’entretien de la Kobra S1'}).getByRole('button')).toHaveCount(10);
  await guide.getByRole('button',{name:/Caméra/}).click();
  await expect(guide.getByRole('heading',{name:'Caméra'})).toBeVisible();
  await guide.getByRole('button',{name:'Fermer'}).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Carnet d’entretien'}).click();
  await expect(guide.getByRole('list',{name:'Points d’entretien de la Kobra S1'})).toBeVisible();
  expect(commands).toBe(0);
});

test('le bouton « Fait » dit l’état : vert, orange dès 80 % de l’intervalle, rouge en retard', async ({page}) => {
  const item = (id, name, elapsed, extra = {}) => ({id, name, interval:100, unit:'hours', enabled:true, elapsed, history:[], ...extra});
  const rows = [item('a', 'Opération A', 79.9), item('b', 'Opération B', 80), item('c', 'Opération C', 100),
    item('d', 'Opération D', null), item('e', 'Opération E', 10, {enabled:false})];
  await page.route('**/imprimante-api/maintenance', route => route.fulfill({json:{items:rows, hours:120}}));
  await login(page);
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  const dialog = page.getByRole('dialog',{name:'Entretien'});
  const fait = name => dialog.getByRole('button',{name:new RegExp(`^Marquer « ${name} » comme fait`)});
  await expect(fait('Opération A')).toHaveAttribute('data-level','ok');
  await expect(fait('Opération A')).toHaveAccessibleName('Marquer « Opération A » comme fait (à jour)');
  await expect(fait('Opération B')).toHaveAttribute('data-level','soon');
  await expect(fait('Opération B')).toHaveAccessibleName('Marquer « Opération B » comme fait (bientôt à faire)');
  await expect(fait('Opération C')).toHaveAttribute('data-level','late');
  await expect(fait('Opération C')).toHaveAccessibleName('Marquer « Opération C » comme fait (en retard)');
  // Sans échéance connue ou désactivée : bouton neutre, sans état annoncé.
  await expect(fait('Opération D')).not.toHaveAttribute('data-level');
  await expect(fait('Opération E')).not.toHaveAttribute('data-level');
  // Trois états, trois couleurs réellement différentes.
  const color = async name => fait(name).evaluate(button => getComputedStyle(button).backgroundColor);
  const [ok, soon, late, neutral] = [await color('Opération A'), await color('Opération B'), await color('Opération C'), await color('Opération D')];
  expect(new Set([ok, soon, late, neutral]).size).toBe(4);
});

test('la barre de progression a la couleur et l’état du bouton « Fait » de sa ligne, avec un mot', async ({page}) => {
  const cas = [[50, 'ok', null], [79, 'ok', null], [80, 'soon', 'Bientôt'], [99, 'soon', 'Bientôt'], [100, 'late', 'En retard'], [130, 'late', 'En retard']];
  const rows = cas.map(([elapsed], index) => ({id:`o${index}`, name:`Opération ${index}`, interval:100, unit:'hours', enabled:true, elapsed, history:[]}));
  await page.route('**/imprimante-api/maintenance', route => route.fulfill({json:{items:rows, hours:200}}));
  await login(page);
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  const dialog = page.getByRole('dialog',{name:'Entretien'});
  const couleurs = new Set();
  for (const [index, [elapsed, niveau, mot]] of cas.entries()) {
    const ligne = dialog.locator('.maintenance-list > li').filter({hasText:`Opération ${index}`});
    const barre = ligne.locator('progress');
    const bouton = ligne.getByRole('button',{name:/comme fait/});
    await expect(barre).toHaveAttribute('data-level', niveau);
    await expect(bouton).toHaveAttribute('data-level', niveau);
    // Le pourcentage reste affiché ; l’état est dit par un mot visible, pas par la couleur seule.
    await expect(ligne.locator('.maintenance-gauge')).toContainText(`${Math.min(elapsed, 100)} %`);
    if (mot) await expect(ligne.locator('.maintenance-level')).toHaveText(mot);
    else await expect(ligne.locator('.maintenance-level')).toHaveCount(0);
    // Même couleur que le bouton « Fait » de la même ligne.
    const fond = await bouton.evaluate(el => getComputedStyle(el).backgroundColor);
    // Le style calculé ne donne pas le remplissage d’une barre : on lit un pixel de la capture, au milieu du début de la barre.
    const image = (await barre.screenshot()).toString('base64');
    const remplissage = await page.evaluate(async source => {
      const img = new Image();
      img.src = `data:image/png;base64,${source}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const context = canvas.getContext('2d');
      context.drawImage(img, 0, 0);
      const [r, g, b] = context.getImageData(Math.round(img.height), Math.floor(img.height / 2), 1, 1).data;
      return `rgb(${r}, ${g}, ${b})`;
    }, image);
    expect(remplissage).toBe(fond);
    couleurs.add(fond);
  }
  expect(couleurs.size).toBe(3);
});

test('la fenêtre Entretien : carnet en bas à côté de l’historique, sans pastille ni phrase superflue', async ({page}) => {
  await login(page);
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  const dialog = page.getByRole('dialog',{name:'Entretien'});
  await expect(dialog.locator('.maintenance-list .atelier-count')).toHaveCount(0);
  await expect(dialog).not.toContainText('Aucune commande n’est envoyée');
  const footer = dialog.locator('.atelier-card-footer');
  await expect(footer.getByRole('button',{name:'Historique des interventions'})).toBeVisible();
  await expect(footer.getByRole('button',{name:'Carnet d’entretien'})).toBeVisible();
  await expect(dialog.locator('.maintenance-hours').getByRole('button')).toHaveCount(0);
});
