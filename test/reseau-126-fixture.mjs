// Appareils fictifs, adresses privées réservées à la recette.
export const hoteReseau = (primary_name, numero, champs = {}) => ({
  primary_name, active: true, l2ident: { id: '02:00:00:00:00:' + numero.toString(16).padStart(2, '0') },
  l3connectivities: [{ addr: '192.168.99.' + numero, active: champs.active !== false }],
  last_activity: 1_765_679_400, ...champs,
});

export function reseauSimule() {
  const hotes = [
    hoteReseau('Synology DS1813+', 10, { vendor_name: 'Synology' }),
    hoteReseau('Apple TV Ethernet', 11), hoteReseau('Netgear GS308E', 12),
    hoteReseau('Pont Philips Hue', 13), hoteReseau('PlayStation 5', 14), hoteReseau('Serveur', 15),
    ...['HP DeskJet', 'Apple TV Salon', 'iPhone', 'iPad', 'Apple Watch', 'Caméra Chambre', 'Mac mini', 'Lampe Salon', 'TV LG',
      'Anycubic Kobra S1', 'Lampe Bureau', 'Lampe Chambre', 'Ordinateur portable', 'Tablette de la cuisine', 'Enceinte'].map((nom, i) =>
      hoteReseau(nom, i + 20, { vendor_name: i >= 1 && i <= 4 || i === 6 ? 'Apple' : i === 0 ? 'HP' : undefined })),
    hoteReseau('Xbox Series S', 40, { active: false }), hoteReseau('PC portable', 41, { active: false }),
    hoteReseau('Asus', 42, { active: false }), hoteReseau('Player TV Free Devialet', 43, { active: false, persistent: false, last_activity: null }),
    hoteReseau('Lampe AiDot', 44, { active: false, unavailable: true }),
  ];
  const mac = (i) => hotes[i].l2ident.id;
  return {
    hotes, connexion: { state: 'up', rate_down: 9_480_000, rate_up: 763_000, ipv4: '203.0.113.249' },
    box: { nom: 'Freebox Delta', ip: '192.168.99.254', url: 'http://192.168.99.254/' },
    profils: [{ id: 'netgear', ip: '192.168.99.12', type: 'switch', url: 'http://192.168.99.12/' },
      { id: 'synology', ip: '192.168.99.10', type: 'nas', url: 'https://192.168.99.10:5001/' }],
    portsBox: [{ id: 1, link: 'up', speed: 1000, mac_list: [0, 1].map((i) => ({ mac: mac(i) })) },
      { id: 2, link: 'up', speed: 1000, mac_list: [2, 3, 4, 5].map((i) => ({ mac: mac(i) })) },
      { id: 3, link: 'down' }, { id: 4, link: 'down' }],
    portsSwitch: [{ id: 1, link: 'up', speed: 1000 },
      ...[3, 4, 5].map((i) => ({ id: i - 1, link: 'up', speed: i === 3 ? 100 : 1000,
        tx_bytes: i * 11_000_000, rx_bytes: i * 25_000_000, mac_list: [{ mac: mac(i) }] })),
      ...[5, 6, 7, 8].map((id) => ({ id, link: 'down' }))],
    stations: hotes.slice(6, 21).map((h, i) => ({ mac: h.l2ident.id, bande: ['2d4g', '5g', '6g'][i < 5 ? 0 : i < 12 ? 1 : 2],
      signal: -44 - i, last_tx: { bitrate: 7200 - i * 120 }, tx_rate: 48_000 + i * 443, rx_rate: 1050 + i * 150 })),
    interfacesNas: [{ mac: mac(0), ip: '192.168.99.10', identifiant: 'bond0' }],
  };
}

export function cablageSimule({ nombrePorts = 4, macPartagee = false } = {}) {
  const d = reseauSimule();
  const nas = hoteReseau('Stockage Atlas', 61);
  const carte = hoteReseau('Interface Atlas', 62, { l3connectivities: nas.l3connectivities });
  const lecteur = hoteReseau('Lecteur Aurore', 63);
  const switchLan = hoteReseau('Commutateur Boréal', 64, { vendor_name: 'Netgear' });
  const presse = hoteReseau('Imprimante Quartz', 65);
  const poste = hoteReseau('Poste Indigo', 66, { access: 'ethernet', switch_port: 9 });
  const console = hoteReseau('Console Ocre', 67, { access: 'ethernet' });
  const entree = (h) => ({ mac: h.l2ident.id, name: h.primary_name });
  return {
    ...d,
    hotes: [nas, ...macPartagee ? [] : [carte], lecteur, switchLan, presse, poste, console, d.hotes[7]],
    profils: [],
    interfacesNas: [{ identifiant: 'bond0', mac: nas.l2ident.id, ip: nas.l3connectivities[0].addr }],
    portsBox: [
      { id: 1, mac_list: [entree(lecteur)] },
      { id: 2, mac_list: [entree(nas)] },
      { id: 3, mac_list: [entree(macPartagee ? nas : carte)] },
      { id: 4, mac_list: [entree(switchLan), entree(presse)] },
    ].map(p => ({ ...p, link: 'up', speed: 1000 }))
      .concat(Array.from({ length: nombrePorts - 4 }, (_, i) => ({ id: i + 5, link: 'down' }))),
    portsSwitch: [{ id: 5, link: 'up', speed: 100, mac_list: [entree(presse)] }],
    stations: [d.stations[1]],
  };
}
