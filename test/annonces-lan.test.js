import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { annoncesMdns, annoncesSsdp, creerEcouteAnnonces } from '../server/prive/sources/annonces-lan.js';

function reponse(service, appareil, ttl=15) {
  const nom=n=>Buffer.concat(n.split('.').flatMap(s=>[Buffer.from([Buffer.byteLength(s)]),Buffer.from(s)]).concat(Buffer.from([0])));
  const entete=Buffer.from('000084000000000100000000','hex');
  const cible=Buffer.concat([Buffer.from([Buffer.byteLength(appareil)]),Buffer.from(appareil),Buffer.from([192,12])]);
  const rr=Buffer.alloc(10);rr.writeUInt16BE(12);rr.writeUInt16BE(1,2);rr.writeUInt32BE(ttl,4);rr.writeUInt16BE(cible.length,8);
  return Buffer.concat([entete,nom(service),rr,cible]);
}
const annonce=Buffer.from('NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\nNTS: ssdp:alive\r\nSERVER: Synology\r\nUSN: uuid:exemple\r\nLOCATION: http://example.invalid/\r\nCACHE-CONTROL: max-age=20\r\n\r\n');
test('Seules les annonces reconnues proposent un widget, sans suivre les adresses reçues',()=>{
  assert.equal(annoncesMdns(reponse('_ipps._tcp.local','HP DeskJet'))[0].id,'imprimante');
  assert.deepEqual(annoncesMdns(reponse('_ipps._tcp.local','Autre fabricant')),[]);
  assert.deepEqual(annoncesMdns(Buffer.from('000084000000000100000000c00c','hex')),[]);
  assert.deepEqual(annoncesSsdp(Buffer.from('M-SEARCH * HTTP/1.1')),[]);
  assert.equal(annoncesSsdp(annonce)[0].id,'synology');
});
test('Annonces groupées par famille, expirées ou retirées et sockets fermées',()=>{
  const ecoutes=[];let t=0;
  const suivi=creerEcouteAnnonces({horloge:()=>t,ouvrir(){
    const s=new EventEmitter();Object.assign(s,{addMembership(){},unref(){},bind(port,pret){pret();},close(){s.ferme=true;}});
    ecoutes.push(s);return s;
  }});
  suivi.demarrer();suivi.demarrer();assert.equal(ecoutes.length,2);
  ecoutes[0].emit('message',reponse('_fbx-api._tcp.local','Essai'));ecoutes[1].emit('message',annonce);
  assert.deepEqual(suivi.lire(),['freebox','synology']);
  t=16000;assert.deepEqual(suivi.lire(),['synology']);
  ecoutes[1].emit('message',Buffer.from(annonce.toString().replace('ssdp:alive','ssdp:byebye')));
  assert.deepEqual(suivi.lire(),[]);suivi.arreter();assert.ok(ecoutes.every(s=>s.ferme));
});
