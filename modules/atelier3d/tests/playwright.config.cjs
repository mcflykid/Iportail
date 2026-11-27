const path = require('node:path');
const { defineConfig } = require('@playwright/test');

/**
 * Lance les tests d’interface depuis la racine du module sans exposer ce lanceur
 * de test dans l’image de production, qui exclut le dossier tests/.
 */
const racine = path.resolve(__dirname, '..');
const port = Number(process.env.UI_PORT || 8765);
const workers = Math.max(1, Number(process.env.UI_WORKERS || (process.env.CI ? 2 : 1)));
const url = index => `http://127.0.0.1:${port + index}`;

module.exports = defineConfig({
  testDir: path.join(__dirname, 'interface'),
  workers,
  fullyParallel: false,
  use: {
    baseURL: url(0),
    viewport: { width: 1280, height: 900 },
    locale: 'fr-FR'
  },
  webServer: Array.from({ length: workers }, (_, index) => ({
    command: 'node tests/outils/ui_server.cjs',
    cwd: racine,
    env: { UI_PORT: String(port + index) },
    url: `${url(index)}/imprimante-api/health`,
    reuseExistingServer: false,
    timeout: 30000
  }))
});
