// Écoute les annonces déjà diffusées sur le réseau. Aucune connexion aux appareils.
import { createSocket } from 'node:dgram';

function nomDns(b, debut) {
  let i = debut, fin;
  const labels = [];
  for (let pas = 0; pas < 64 && i < b.length; pas++) {
    const taille = b[i++];
    if (!taille) return { valeur:labels.join('.').toLowerCase(), fin:fin ?? i };
    if ((taille & 192) === 192) {
      if (i >= b.length) return null;
      const ptr = (taille & 63) * 256 + b[i++];
      if (ptr >= i - 2) return null;
      fin ??= i; i = ptr;
    } else {
      if (taille > 63 || i+taille > b.length) return null;
      labels.push(b.toString('utf8',i,i+taille)); i+=taille;
    }
  }
  return null;
}

function enregistrementsMdns(b) {
  if (b.length < 12 || b.length > 9000 || !(b[2] & 128)) return [];
  const questions=b.readUInt16BE(4), total=b.readUInt16BE(6)+b.readUInt16BE(8)+b.readUInt16BE(10);
  if (questions>64 || total>128) return [];
  let i=12;
  for(let k=0;k<questions;k++){const q=nomDns(b,i); if(!q) return []; i=q.fin+4;}
  const vus=[];
  for(let k=0;k<total;k++){
    const nom=nomDns(b,i);
    if(!nom || nom.fin+10>b.length) return [];
    i=nom.fin;
    const type=b.readUInt16BE(i), classe=b.readUInt16BE(i+2)&32767, ttl=b.readUInt32BE(i+4), taille=b.readUInt16BE(i+8);
    i+=10;
    if(i+taille>b.length) return [];
    if (classe === 1) vus.push({ nom:nom.valeur, type, ttl, debut:i, fin:i+taille });
    i+=taille;
  }
  return vus;
}

export function annoncesMdns(b) {
  const annonces = [];
  for (const { type, nom, debut, fin, ttl } of enregistrementsMdns(b)) {
    if (type !== 12) continue;
    const cible = nomDns(b, debut);
    if (!cible || cible.fin !== fin || !cible.valeur.endsWith('.' + nom)) continue;
    let id;
    if (nom === '_fbx-api._tcp.local') id = 'freebox';
    if (['_appletv-v2._tcp.local', '_mediaremotetv._tcp.local'].includes(nom)) id = 'appletv';
    if (/^_ipps?\._tcp\.local$/.test(nom) && /\bhp\b|deskjet|laserjet/.test(cible.valeur)) id = 'imprimante';
    if (id) annonces.push({id, instance:cible.valeur, ttl});
  }
  return annonces;
}

const COMPANION = '_companion-link._tcp.local';
const QUESTION = Buffer.concat([Buffer.from('000000000001000000000000', 'hex'),
  ...COMPANION.split('.').flatMap(label => [Buffer.from([label.length]), Buffer.from(label)]),
  Buffer.from([0, 0, 12, 0, 1])]);

export function portCompanionAnnonce(b) {
  for (const { type, nom, debut, fin, ttl } of enregistrementsMdns(b)) {
    if (type !== 33 || !ttl || !nom.endsWith('.' + COMPANION) || fin - debut < 7) continue;
    const hote = nomDns(b, debut + 6);
    const port = b.readUInt16BE(debut + 4);
    if (port && hote?.fin === fin && hote.valeur) return port;
  }
  return null;
}

// Le port Companion de tvOS change. Seule l'Apple TV configurée est interrogée.
// La socket UDP connectée filtre les réponses et le nom de cible SRV ne sert jamais à ouvrir une connexion.
export function decouvrirPortCompanion({ host, family }) {
  return new Promise(resoudre => {
    const socket = createSocket(family === 6 ? 'udp6' : 'udp4');
    const finir = port => {
      if (termine) return;
      termine = true;
      clearTimeout(delai);
      socket.close();
      resoudre(port);
    };
    let termine = false;
    const delai = setTimeout(() => finir(null), 1000);
    socket.on('error', () => finir(null));
    socket.on('message', message => {
      const port = portCompanionAnnonce(message);
      if (port) finir(port);
    });
    socket.connect(5353, host, () => { if (!termine) socket.send(QUESTION); });
  });
}

export function annoncesSsdp(b) {
  if(b.length>8192) return [];
  const lignes=b.toString('latin1').split('\r\n');
  if(lignes.shift() !== 'NOTIFY * HTTP/1.1') return [];
  const h={};
  for(const ligne of lignes){
    const m=/^(nt|nts|server|usn|cache-control):\s*(.{1,256})$/i.exec(ligne);
    if(m) h[m[1].toLowerCase()]=m[2].trim().toLowerCase();
  }
  if(!['ssdp:alive','ssdp:update','ssdp:byebye'].includes(h.nts) || !h.usn) return [];
  const indice=[h.nt,h.server,h.usn].join(' ');
  const id=/freebox|urn:schemas-freebox-fr:/.test(indice)?'freebox':
    /synology/.test(indice)?'synology':/xbox/.test(indice)?'xbox':null;
  if(!id) return [];
  const duree=/max-age\s*=\s*(\d+)/.exec(h['cache-control']||'');
  return [{id,instance:h.usn,ttl:h.nts==='ssdp:byebye'?0:Number(duree?.[1]??1800)}];
}

export function creerEcouteAnnonces({ ouvrir = createSocket, horloge = Date.now } = {}) {
  const sockets=[], reperes=new Map();
  function purger() { const t=horloge(); for(const [k,v] of reperes) if(v.fin<=t) reperes.delete(k); }
  function recevoir(liste) {
    purger();
    for(const {id,instance,ttl} of liste) {
      const cle=id+'|'+instance;
      if(!ttl) reperes.delete(cle);
      else if(reperes.has(cle)||reperes.size<128) reperes.set(cle,{id,fin:horloge()+Math.min(ttl,3600)*1000});
    }
  }
  return {
    demarrer() {
      if(sockets.length) return;
      for(const [port,groupe,decoder] of [[5353,'224.0.0.251',annoncesMdns],[1900,'239.255.255.250',annoncesSsdp]]){
        const s=ouvrir({type:'udp4',reuseAddr:true});
        sockets.push(s);
        s.on('error',()=>{}); // Un réseau Docker isolé peut ne pas recevoir le multicast.
        s.on('message',b=>recevoir(decoder(b)));
        s.bind(port,()=>{try{s.addMembership(groupe);s.unref();}catch{ /* Interface sans multidiffusion. */ }});
      }
    },
    lire(){purger();return [...new Set([...reperes.values()].map(v=>v.id))].sort();},
    arreter(){for(const s of sockets.splice(0)) {try{s.close();}catch{ /* Déjà fermé. */ }} reperes.clear();},
  };
}
