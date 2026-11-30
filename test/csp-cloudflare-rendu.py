"""Recette Playwright hors ligne. Le proxy et les scripts Cloudflare sont simulés."""

import re
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from subprocess import PIPE, Popen
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


HOTE = "iportail.example.test"
ORIGINE = "http://" + HOTE
CHALLENGE = "/cdn-cgi/challenge-platform/fictif.js"
SIGNAL = "/cdn-cgi/challenge-platform/signal-fictif"
RUM = "https://static.cloudflareinsights.com/beacon.min.js"


@contextmanager
def origine_iportail():
    script = """
        import { creerApplication } from './server/index.js';
        const [hote, dossierDonnees] = process.argv.slice(1);
        const { publique } = creerApplication({ env: { ROLE: 'public', CLOUDFLARE_JSD_HOST: hote },
          dossierDonnees, journal() {} });
        publique.listen(0, '127.0.0.1', () => console.log(publique.address().port));
    """
    with TemporaryDirectory() as dossier, Popen(
        ["node", "--input-type=module", "-e", script, HOTE, dossier],
        cwd=Path(__file__).resolve().parents[1], stdout=PIPE, text=True,
    ) as serveur:
        try:
            yield int(serveur.stdout.readline())
        finally:
            serveur.terminate()


def lire_csp(port, hote):
    connexion = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connexion.request("GET", "/", headers={"Host": hote})
        reponse = connexion.getresponse()
        assert reponse.status == 200
        return reponse.getheader("Content-Security-Policy")
    finally:
        connexion.close()


def verifier(navigateur, port, nom, nonce_injecte, avec_nonce, avec_rum, attendu, double_csp=False):
    csp = lire_csp(port, HOTE if avec_nonce else "autre.example.test")
    correspondance = re.search(r"'nonce-([^']+)'", csp)
    nonce = correspondance[1] if correspondance else ""
    if double_csp:
        csp += ", " + lire_csp(port, "autre.example.test")
    attribut = f' nonce="{nonce if nonce_injecte == "courant" else "nonce-invalide"}"' if nonce_injecte else ""
    balise_rum = f'<script defer src="{RUM}"></script>' if avec_rum else ""
    page_html = f"""<!doctype html><meta charset="utf-8"><body>
        <script src="/portail-fictif.js"></script>
        <script>document.body.dataset.inline = 'execute'</script>
        <script{attribut}>
            const script = document.createElement('script');
            script.src = '{CHALLENGE}';
            document.head.append(script);
        </script>
        {balise_rum}
    </body>"""
    requetes = []

    def repondre(route):
        url = route.request.url
        requetes.append((route.request.method, url))
        chemin = urlsplit(url).path
        if url == ORIGINE + "/":
            route.fulfill(content_type="text/html", headers={"Content-Security-Policy": csp}, body=page_html)
        elif url == ORIGINE + "/portail-fictif.js":
            route.fulfill(content_type="text/javascript", body="document.body.dataset.portail = 'ok'")
        elif url == ORIGINE + CHALLENGE:
            route.fulfill(content_type="text/javascript", body=f"fetch('{SIGNAL}', {{method: 'POST'}})")
        elif url == ORIGINE + SIGNAL and route.request.method == "POST":
            route.fulfill(status=204)
        elif chemin == "/favicon.ico":
            route.fulfill(status=404)
        else:
            route.abort()

    page = navigateur.new_page()
    try:
        page.route("**/*", repondre)
        page.goto(ORIGINE + "/", wait_until="networkidle")
        assert page.evaluate("({...document.body.dataset})") == {"portail": "ok"}, nom
        assert (("GET", ORIGINE + CHALLENGE) in requetes) == attendu, nom
        assert (("POST", ORIGINE + SIGNAL) in requetes) == attendu, nom
        assert all("cloudflareinsights.com" not in url and "/cdn-cgi/rum" not in url for _, url in requetes), nom
        assert page.locator(f'script[src="{RUM}"]').count() == int(avec_rum), nom
        print(f"  OK {nom}", flush=True)
    finally:
        page.close()


with origine_iportail() as port, sync_playwright() as playwright:
    for moteur in (playwright.chromium, playwright.webkit):
        with_navigateur = moteur.launch()
        try:
            print(f"{moteur.name} {with_navigateur.version}", flush=True)
            verifier(with_navigateur, port, "CSP actuelle et injections simulées", None, False, True, False)
            verifier(with_navigateur, port, "nonce erroné", "errone", True, False, False)
            verifier(with_navigateur, port, "nonce courant et balise RUM encore présente", "courant", True, True, True)
            verifier(with_navigateur, port, "nonce courant et RUM désactivé", "courant", True, False, True)
            verifier(with_navigateur, port, "deux politiques CSP cumulées", "courant", True, False, False, double_csp=True)
        finally:
            with_navigateur.close()
