import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32, inflateSync } from 'node:zlib';
import { ajusterTexteRapport, rapportPngDonnees } from '../server/supervision/rapport-png.js';

function verifierPng(image) {
  assert.deepEqual([...image.subarray(0, 8)], [137,80,78,71,13,10,26,10]);
  let p=8, largeur, hauteur, idat=[];
  while(p<image.length){
    const taille=image.readUInt32BE(p), type=image.toString('ascii',p+4,p+8), data=image.subarray(p+8,p+8+taille);
    assert.equal(image.readUInt32BE(p+8+taille),crc32(image.subarray(p+4,p+8+taille)),'CRC PNG');
    if(type==='IHDR'){largeur=data.readUInt32BE(0);hauteur=data.readUInt32BE(4);}
    if(type==='IDAT')idat.push(data);
    p+=12+taille;
  }
  assert.equal(p,image.length);
  const brut=inflateSync(Buffer.concat(idat));
  assert.equal(brut.length,hauteur*(largeur*4+1));
  return {largeur,hauteur,brut};
}

function donnees({nb=4,historique=true}={}) {
  const disques=Array.from({length:nb},(_,i)=>({dev:'sd'+String.fromCharCode(97+i),nom:'IronWolf 8 TB',temperature:38+i,seuil:55}));
  const releves=historique?Array.from({length:48},(_,i)=>{
    const r={date:1795554000000+i*30*60_000,cpu:22+i%12,memoire:48+i%5,volume_systeme:63,raidDegrades:0};
    disques.forEach((d,j)=>{r['t_'+d.dev]=32+j+i%9;});
    return r;
  }):[];
  return {date:1795554000000,historique:releves,disques,volumes:[{nom:'Système',pourcentage:63,avant:62.8,taille:'1,2 / 2 To',variation:'+0,2 pt'}],docker:{actifs:22,enDefaut:0,conteneurs:[{nom:'plex',memoire:512},{nom:'jellyfin',memoire:350}]},plex:{lectures:8,spectateurs:2,minutes:445,filmsSemaine:12,episodesSemaine:20}};
}

test('rend des PNG valides, bornés et déterministes',()=>{
  for(const [data,variant] of [[donnees(),'nexus'],[donnees(),'synology'],[{titre:'Alerte CPU',nom:'CPU',historique:[{cpu:88}],serie:'cpu',min:0,max:100,seuil:85},'alerte']]){
    const image=rapportPngDonnees(data,variant), dimensions=verifierPng(image);
    assert.equal(dimensions.largeur,1080);
    assert.ok(dimensions.brut.some((v,i)=>i%4===1&&v>200),'le texte clair doit être visible');
    assert.ok(dimensions.hauteur<=2400);
    assert.ok(image.length<1024*1024,`image trop volumineuse: ${image.length}`);
    assert.equal(createHash('sha256').update(image).digest('hex'),createHash('sha256').update(rapportPngDonnees(data,variant)).digest('hex'));
  }
});

test('conserve l’empreinte d’un exemple fixe',()=>{
  const image=rapportPngDonnees({titre:'CPU élevé',nom:'Processeur',historique:[{cpu:73,date:1700000000000}],serie:'cpu',min:0,max:100,seuil:70},'alerte');
  // Le même rendu peut être compressé différemment par les versions de zlib des deux environnements.
  const { largeur, hauteur, brut } = verifierPng(image);
  assert.deepEqual([largeur, hauteur], [1080, 500]);
  assert.equal(createHash('sha256').update(brut).digest('hex'),'2f3704f02981e5f7e7a1d9d88d6b9c71f2300d2cc1fd53a1644ab21a330ad63b');
});

test('le graphique de température change avec les relevés historiques',()=>{
  const avec=rapportPngDonnees(donnees({nb:2,historique:true}));
  const sans=rapportPngDonnees(donnees({nb:2,historique:false}));
  assert.notDeepEqual(avec,sans);
});

test('l’aire CPU utilise plusieurs tons bleus sous sa courbe',()=>{
  const {largeur,brut}=verifierPng(rapportPngDonnees(donnees()));
  const tons=new Set();
  // Cette zone est sous la courbe CPU dans le gabarit Serveur de démonstration.
  for(let y=1030;y<1076;y++)for(let x=120;x<1030;x++){
    const p=y*(largeur*4+1)+1+x*4,r=brut[p],g=brut[p+1],b=brut[p+2];
    if(b>g+3&&g>r+3&&r<100)tons.add([r,g,b].join(','));
  }
  assert.ok(tons.size>=12,`dégradé CPU trop uniforme (${tons.size} tons)`);
});

test('limite le texte selon la largeur mesurée, y compris les accents',()=>{
  for(const mono of [false,true]){
    const ligne=ajusterTexteRapport('Étiquette de stockage exceptionnellement très longue · 58 °C',145,13,{mono});
    assert.ok(ligne.endsWith('…'));
    assert.ok(ajusterTexteRapport(ligne,145,13,{mono})===ligne);
  }
});

test('gère les séries vides, un disque et vingt disques sans dépasser la hauteur',()=>{
  const vide=rapportPngDonnees({});
  assert.ok(verifierPng(vide).hauteur<=2400);
  assert.ok(verifierPng(rapportPngDonnees(donnees({nb:1,historique:false}))).hauteur<=2400);
  assert.ok(verifierPng(rapportPngDonnees(donnees({nb:20}))).hauteur<=2400);
});

test('écarte les valeurs non disponibles et les noms sensibles',()=>{
  const image=rapportPngDonnees({date:null,disques:[{dev:'198.51.100.5',nom:'NAS /private/share user@example.test',temperature:null}],volumes:[{nom:'/secret/token',pourcentage:140,taille:'198.51.100.5'}],docker:{conteneurs:[{nom:'https://nas.local/secret',memoire:null}]}});
  assert.ok(verifierPng(image).hauteur<=2400);
});

test('la graisse modifie réellement les glyphes et le RAID nominal colore le nombre de membres remonté', () => {
  assert.notEqual(ajusterTexteRapport('IIIIWWWW', 85, 20), ajusterTexteRapport('IIIIWWWW', 85, 20, { gras: true }));
  const data = donnees({ nb: 7 });
  Object.assign(data.historique.at(-1), { raidAnomalie: 0, raidConversion: 0, raidDegrades: 0 });
  const imageSansMembres = verifierPng(rapportPngDonnees(data));
  // Case RAID : deuxième tuile de la première rangée, pastilles en bas à gauche.
  const premierRepere = 257 * (imageSansMembres.largeur * 4 + 1) + 1 + 577 * 4;
  assert.notDeepEqual([...imageSansMembres.brut.subarray(premierRepere, premierRepere + 3)], [85, 214, 139]);
  data.raid = { attendus: 6, niveau: 5 };
  const { brut, largeur } = verifierPng(rapportPngDonnees(data));
  for (let i = 0; i < 6; i++) {
    const index = 257 * (largeur * 4 + 1) + 1 + (577 + i * 22) * 4;
    assert.deepEqual([...brut.subarray(index, index + 3)], [85, 214, 139]);
  }
});
