const GATEWAY = 'wss://gateway.discord.gg/';
const FATALES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

function avertir(journal, message) {
  try { journal(message); } catch { /* Un journal défaillant ne doit pas arrêter le transport. */ }
}

function urlPasserelle(reprise) {
  const url = new URL(GATEWAY);
  // Les hôtes régionaux sont permis. Le reste de l'URL vient de nos constantes.
  if (typeof reprise === 'string' && reprise.length <= 256) {
    try {
      const cible = new URL(reprise);
      if (cible.protocol === 'wss:' && !cible.port && !cible.username && !cible.password &&
          /^gateway(?:-[a-z0-9-]+)?\.discord\.gg$/.test(cible.hostname)) {
        url.hostname = cible.hostname;
      }
    } catch { /* Utiliser la passerelle par défaut. */ }
  }
  url.search = 'v=10&encoding=json';
  return url;
}

// Prototype de transport. Le futur intégrateur lit le jeton côté serveur avant l'appel.
export function creerPasserelle({
  jeton, journal = () => {}, ouvrir = (url) => new WebSocket(url),
  planifier = setTimeout, annuler = clearTimeout, hasard = Math.random,
}) {
  let actif = false;
  let socket;
  let minuterie;
  let tentative = 0;
  let session;

  function arreterConnexion(code) {
    annuler(minuterie);
    const ancienne = socket;
    socket = undefined;
    try { ancienne?.close(code); } catch { /* La connexion n'est plus utilisée. */ }
  }

  function reconnecter() {
    arreterConnexion(4000);
    avertir(journal, '[discord] passerelle interrompue');
    const delai = Math.min(1000 * 2 ** Math.min(tentative++, 6), 60_000);
    minuterie = planifier(connecter, Math.round(delai * (1 + hasard())));
  }

  function connecter() {
    let courante;
    try {
      courante = ouvrir(urlPasserelle(session?.url));
    } catch {
      reconnecter();
      return;
    }
    socket = courante;
    let intervalle;
    let sequence = session?.sequence ?? null;
    let attendAccuse = false;
    minuterie = planifier(reconnecter, 10_000);

    function envoyer(op, d) {
      try {
        courante.send(JSON.stringify({ op, d }));
      } catch {
        reconnecter();
      }
    }

    function battement() {
      attendAccuse = true;
      envoyer(1, sequence);
    }

    function battementPeriodique() {
      if (attendAccuse) {
        reconnecter();
        return;
      }
      battement();
      if (socket === courante) minuterie = planifier(battementPeriodique, intervalle);
    }

    courante.addEventListener('message', ({ data }) => {
      if (socket !== courante || typeof data !== 'string' || data.length > 128 * 1024) return;
      let trame;
      try { trame = JSON.parse(data); } catch { return; }
      switch (trame?.op) {
        case 0:
          if (!intervalle || !Number.isSafeInteger(trame.s) || trame.s < 0) return;
          sequence = trame.s;
          if (trame.t === 'READY' && typeof trame.d?.session_id === 'string' &&
              trame.d.session_id.length > 0 && trame.d.session_id.length <= 256) {
            session = { id: trame.d.session_id, url: urlPasserelle(trame.d.resume_gateway_url).origin, sequence };
            tentative = 0;
          } else if (session) {
            session.sequence = sequence;
            if (trame.t === 'RESUMED') tentative = 0;
          }
          break;
        case 1:
          if (intervalle) battement();
          break;
        case 7:
          reconnecter();
          break;
        case 9:
          if (trame.d !== true) session = undefined;
          reconnecter();
          break;
        case 10: {
          const valeur = trame.d?.heartbeat_interval;
          if (intervalle || !Number.isInteger(valeur) || valeur < 1000 || valeur > 120_000) return;
          intervalle = valeur;
          annuler(minuterie);
          minuterie = planifier(battementPeriodique, Math.floor(intervalle * hasard()));
          if (session) {
            envoyer(6, { token: jeton, session_id: session.id, seq: sequence });
          } else {
            envoyer(2, {
              token: jeton, intents: 0,
              properties: { os: process.platform, browser: 'nexus-portail', device: 'nexus-portail' },
            });
          }
          break;
        }
        case 11:
          attendAccuse = false;
          break;
      }
    });

    courante.addEventListener('close', ({ code }) => {
      if (socket !== courante) return;
      if (FATALES.has(code)) {
        arreter();
        avertir(journal, '[discord] passerelle arrêtée');
        return;
      }
      if (code === 4007 || code === 4009) session = undefined;
      reconnecter();
    });
  }

  function arreter() {
    actif = false;
    arreterConnexion(1000);
    session = undefined;
    tentative = 0;
  }

  return {
    demarrer() {
      if (actif || typeof jeton !== 'string' || !jeton) return;
      actif = true;
      connecter();
    },
    arreter,
  };
}
