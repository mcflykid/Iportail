// Rapport PNG dessiné en Node, avec une police TrueType libre embarquée.
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { modeleBilan, num, texteSain } from './rapport-modele.js';

const E = 2;
const LARGEUR = 1080, MAX_HAUTEUR = 2400;
const C = {
  fond: '#1b1c20', panneau: '#24262b', panneau2: '#292b31', trait: '#393c43',
  blanc: '#f1f1ee', gris: '#a3a5aa', gris2: '#74777e', vert: '#55d68b',
  ambre: '#f3b64c', rouge: '#ef6870', bleu: '#68a8ff', violet: '#b392ed',
  menthe: '#64d3b2', rougeFond: '#49252b', bleuFond: '#263449',
  // Couleurs d’accent des rapports Serveur et Synology.
  ardoise: '#7b9cc4', synology: '#f08a24', ambreFond: '#433520', vertFond: '#233c30',
};
const RGB = Object.fromEntries(Object.entries(C).map(([k,v]) => [k, [1,3,5].map(i => parseInt(v.slice(i,i+2),16))]));
function couleur(valeur){
  if(Array.isArray(valeur))return valeur;
  const hex=C[valeur]||valeur;
  if(typeof hex==='string'&&/^#[0-9a-f]{6}$/i.test(hex))return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  return RGB[valeur]||[0,0,0];
}
class TrueType {
  constructor(url) {
    this.b = readFileSync(url);
    const u16=(p)=>this.b.readUInt16BE(p), s16=(p)=>this.b.readInt16BE(p), u32=(p)=>this.b.readUInt32BE(p);
    this.u16=u16; this.s16=s16; this.u32=u32;
    this.tables = new Map();
    const count=u16(4);
    for(let i=0;i<count;i++){const p=12+i*16;this.tables.set(this.b.toString('ascii',p,p+4),{o:u32(p+8),n:u32(p+12)});}
    const table=(n)=>{const t=this.tables.get(n);if(!t)throw Error('Police TrueType invalide');return t.o;};
    const head=table('head');this.units=u16(head+18);this.locFormat=s16(head+50);
    const maxp=table('maxp');this.glyphCount=u16(maxp+4);
    const hhea=table('hhea');this.metricCount=u16(hhea+34);
    this.hmtx=table('hmtx');this.loca=table('loca');this.glyf=table('glyf');
    this.cmap=this.#lireCmap(table('cmap'));
    this.cache=new Map();
  }
  #lireCmap(base){
    const n=this.u16(base+2);let choix=null;
    for(let i=0;i<n;i++){
      const p=base+4+i*8, plat=this.u16(p), enc=this.u16(p+2), o=base+this.u32(p+4), fmt=this.u16(o);
      if(fmt===12&&(plat===3&&enc===10||plat===0))choix={fmt,o};
      if(fmt===4&&plat===3&&enc===1&&!choix)choix={fmt,o};
    }
    if(!choix)throw Error('Table Unicode de police absente');return choix;
  }
  gid(code){
    const {fmt,o}=this.cmap, u=this.u16;
    if(fmt===12){
      const n=this.u32(o+12);let a=0,b=n-1;
      while(a<=b){const m=(a+b)>>1,p=o+16+m*12,deb=this.u32(p),fin=this.u32(p+4);
        if(code<deb)b=m-1;else if(code>fin)a=m+1;else return this.u32(p+8)+code-deb;}
      return 0;
    }
    if(code>0xffff)return 0;
    const seg=u(o+6)/2, ends=o+14, starts=ends+2*seg+2, delta=starts+2*seg, range=delta+2*seg;
    for(let i=0;i<seg;i++){
      if(code>u(ends+2*i))continue;
      if(code<u(starts+2*i))return 0;
      const d=this.s16(delta+2*i), r=u(range+2*i);
      if(!r)return (code+d)&0xffff;
      const ptr=range+2*i+r+2*(code-u(starts+2*i));
      const id=u(ptr);return id?(id+d)&0xffff:0;
    }
    return 0;
  }
  advance(gid){
    const i=Math.min(gid,this.metricCount-1);return this.u16(this.hmtx+i*4);
  }
  #debut(gid){return this.glyf+(this.locFormat?this.u32(this.loca+gid*4):this.u16(this.loca+gid*2)*2);}
  glyphe(gid, profondeur=0){
    if(this.cache.has(gid))return this.cache.get(gid);
    if(profondeur>6)return [];
    const a=this.#debut(gid),z=this.#debut(Math.min(gid+1,this.glyphCount));
    if(a===z)return [];
    const c=this.s16(a), b=this.b, u=this.u16, s=this.s16;
    if(c===0)return [];
    if(c<0){
      let p=a+10,more=true,contours=[];
      while(more){
        const flags=u(p),component=u(p+2);more=Boolean(flags&32);p+=4;
        const words=Boolean(flags&1),xy=Boolean(flags&2);
        let x=0,y=0;
        if(words){x=s(p);y=s(p+2);p+=4;}else{x=b.readInt8(p);y=b.readInt8(p+1);p+=2;}
        if(!xy){x=0;y=0;}
        let xx=1,xyv=0,yx=0,yy=1;
        if(flags&8){xx=yy=this.f2(p);p+=2;}
        else if(flags&64){xx=this.f2(p);yy=this.f2(p+2);p+=4;}
        else if(flags&128){xx=this.f2(p);xyv=this.f2(p+2);yx=this.f2(p+4);yy=this.f2(p+6);p+=8;}
        const parts=this.glyphe(component,profondeur+1);
        const transforme=parts.map(contour=>contour.map(q=>({x:xx*q.x+xyv*q.y+x,y:yx*q.x+yy*q.y+y,on:q.on})));
        contours.push(...transforme);
      }
      this.cache.set(gid,contours);return contours;
    }
    const n=c,p=a+10,end=[];
    for(let i=0;i<n;i++)end.push(u(p+i*2));
    const count=end.at(-1)+1, ins=p+n*2, len=u(ins), flags=[];
    let fp=ins+2+len;
    for(let i=0;i<count;){
      const f=b[fp++];flags.push(f);i++;
      if(f&8){const r=b[fp++];for(let j=0;j<r;j++){flags.push(f);i++;}}
    }
    let x=0,xy=[];
    for(let i=0;i<count;i++){const f=flags[i];let d=0;
      if(f&2){d=b[fp++];if(!(f&16))d=-d;}else if(!(f&16)){d=s(fp);fp+=2;}x+=d;xy.push({x,y:0,on:Boolean(f&1)});}
    let y=0;
    for(let i=0;i<count;i++){const f=flags[i];let d=0;
      if(f&4){d=b[fp++];if(!(f&32))d=-d;}else if(!(f&32)){d=s(fp);fp+=2;}y+=d;xy[i].y=y;}
    const contours=[];let k=0;
    for(const last of end){contours.push(xy.slice(k,last+1));k=last+1;}
    this.cache.set(gid,contours);return contours;
  }
  f2(p){return this.s16(p)/16384;}
}
// Les rôles qui ne produisent aucun rapport n'ont pas besoin de lire les fichiers TTF.
const polices = ['DejaVuSans', 'DejaVuSans-Bold', 'DejaVuSansMono', 'DejaVuSansMono-Bold']
  .map(nom => ({ url: new URL(`../../assets/polices/${nom}.ttf`, import.meta.url), fonte: null }));

function choisirPolice(mono, gras) {
  const police = polices[(mono ? 2 : 0) + (gras ? 1 : 0)];
  return police.fonte ??= new TrueType(police.url);
}

export function ajusterTexteRapport(text, max, taille, { mono=false, gras=false }={}) {
  const font=choisirPolice(mono, gras);
  let valeur=String(text);
  const mesure=(s)=>[...s].reduce((n,c)=>n+font.advance(font.gid(c.codePointAt(0))),0)*taille/font.units;
  if(mesure(valeur)>max){const points=[...valeur];while(points.length&&mesure(points.join('')+'…')>max)points.pop();valeur=points.length?points.join('')+'…':'';}
  return valeur;
}

class Toile {
  constructor(h){this.w=LARGEUR*E;this.h=h*E;this.p=new Uint8Array(this.w*this.h*4);this.pas=this.w*4;}
  pixel(x,y,col){
    x=Math.round(x*E);y=Math.round(y*E);
    if(x<0||y<0||x>=this.w||y>=this.h)return;
    const i=y*this.pas+x*4;this.p[i]=col[0];this.p[i+1]=col[1];this.p[i+2]=col[2];this.p[i+3]=255;
  }
  rect(x,y,w,h,col){const c=couleur(col);for(let yy=Math.floor(y*E);yy<Math.ceil((y+h)*E);yy++)for(let xx=Math.floor(x*E);xx<Math.ceil((x+w)*E);xx++)this.pixel(xx/E,yy/E,c);}
  rond(x,y,w,h,r,col){
    const c=couleur(col), x0=Math.floor(x*E),y0=Math.floor(y*E),x1=Math.ceil((x+w)*E),y1=Math.ceil((y+h)*E),rr=r*E;
    for(let py=y0;py<y1;py++)for(let px=x0;px<x1;px++){
      const cx=px<x0+rr?x0+rr:px>x1-rr?x1-rr:px,cy=py<y0+rr?y0+rr:py>y1-rr?y1-rr:py;
      if((px-cx)**2+(py-cy)**2<=rr*rr)this.pixel(px/E,py/E,c);
    }
  }
  cercle(x,y,r,col){
    const c=couleur(col);for(let py=Math.floor((y-r)*E);py<Math.ceil((y+r)*E);py++)for(let px=Math.floor((x-r)*E);px<Math.ceil((x+r)*E);px++)
      if((px/E-x)**2+(py/E-y)**2<=r*r)this.pixel(px/E,py/E,c);
  }
  ligne(x1,y1,x2,y2,col,ep=1,pointille=false){
    const d=Math.hypot(x2-x1,y2-y1),n=Math.max(1,Math.ceil(d*E));
    for(let i=0;i<=n;i++){if(pointille&&Math.floor(i/7)%2)continue;const t=i/n,thisx=x1+(x2-x1)*t,thisy=y1+(y2-y1)*t;
      this.rond(thisx-ep/2,thisy-ep/2,ep,ep,ep/2,col);}
  }
  chemin(points,col,ep=2,pointille=false){
    for(let i=1;i<points.length;i++)if(points[i-1]&&points[i])this.ligne(...points[i-1],...points[i],col,ep,pointille);
  }
  polygone(points,col){
    this.polygones([points],col);
  }
  polygones(formes,col){
    const hi=formes.filter(p=>p.length>=3).map(p=>p.map(([x,y])=>[x*E,y*E]));
    if(!hi.length)return;
    const c=couleur(col), ymin=Math.max(0,Math.floor(Math.min(...hi.flatMap(f=>f.map(p=>p[1]))))),ymax=Math.min(this.h-1,Math.ceil(Math.max(...hi.flatMap(f=>f.map(p=>p[1])))));
    for(let y=ymin;y<=ymax;y++){const scan=y+.5,xs=[];
      for(const forme of hi)for(let i=0,j=forme.length-1;i<forme.length;j=i++){
        const [x1,y1]=forme[j],[x2,y2]=forme[i];if((y1<=scan&&y2>scan)||(y2<=scan&&y1>scan))xs.push(x1+(scan-y1)*(x2-x1)/(y2-y1));}
      xs.sort((a,b)=>a-b);for(let i=0;i+1<xs.length;i+=2)for(let x=Math.ceil(xs[i]);x<xs[i+1];x++)this.pixel(x/E,y/E,c);
    }
  }
  polygoneDegrade(points,couleurHaut,couleurBas,yHaut,yBas){
    if(points.length<3)return;
    const hi=points.map(([x,y])=>[x*E,y*E]), haut=couleur(couleurHaut),bas=couleur(couleurBas);
    const ymin=Math.max(0,Math.floor(Math.min(...hi.map(p=>p[1])))),ymax=Math.min(this.h-1,Math.ceil(Math.max(...hi.map(p=>p[1]))));
    for(let y=ymin;y<=ymax;y++){
      const scan=y+.5,xs=[];
      for(let i=0,j=hi.length-1;i<hi.length;j=i++){
        const [x1,y1]=hi[j],[x2,y2]=hi[i];
        if((y1<=scan&&y2>scan)||(y2<=scan&&y1>scan))xs.push(x1+(scan-y1)*(x2-x1)/(y2-y1));
      }
      xs.sort((a,b)=>a-b);
      const t=Math.max(0,Math.min(1,(y/E-yHaut)/(yBas-yHaut)));
      const col=haut.map((v,i)=>Math.round(v+(bas[i]-v)*t));
      for(let i=0;i+1<xs.length;i+=2)for(let x=Math.ceil(xs[i]);x<xs[i+1];x++)this.pixel(x/E,y/E,col);
    }
  }
  texte(text,x,y,taille,col,{mono=false,gras=false,max=Infinity}={}){
    const font=choisirPolice(mono, gras), scale=taille/font.units;
    const valeur=ajusterTexteRapport(text,max,taille,{mono,gras});
    let xx=x;
    for(const char of valeur){
      const gid=font.gid(char.codePointAt(0)), avance=font.advance(gid)*scale;
      const formes=font.glyphe(gid).map(contour=>contourPlat(contour).map(q=>[xx+q[0]*scale,y-q[1]*scale+taille*0.84]));
      this.polygones(formes,col);
      xx+=avance;
    }
    return valeur;
  }
  mesurer(text,taille,{mono=false,gras=false}={}){const f=choisirPolice(mono,gras);return [...String(text)].reduce((s,c)=>s+f.advance(f.gid(c.codePointAt(0))),0)*taille/f.units;}
  png(){
    const w=LARGEUR,h=this.h/E,out=Buffer.alloc(h*(w*4+1));
    for(let y=0;y<h;y++){const row=y*(w*4+1)+1;for(let x=0;x<w;x++){
      const dst=row+x*4,src0=((y*E)*this.w+x*E)*4;
      for(let c=0;c<3;c++){let z=0;for(let dy=0;dy<E;dy++)for(let dx=0;dx<E;dx++)z+=this.p[src0+(dy*this.w+dx)*4+c];out[dst+c]=Math.round(z/(E*E));}out[dst+3]=255;}}
    const ih=Buffer.alloc(13);ih.writeUInt32BE(w);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=6;
    const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(body));return Buffer.concat([len,body,crc]);};
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',deflateSync(out,{level:8})),chunk('IEND',Buffer.alloc(0))]);
  }
}

function contourPlat(contour){
  if(!contour.length)return [];
  const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2,on:true});
  let seq=contour, first=seq[0],last=seq.at(-1),start;
  if(first.on)start=first;
  else if(last.on)start=last;
  else start=mid(first,last);
  const out=[[start.x,start.y]];let cur=start,i=first.on?1:0,vis=0;
  while(vis<seq.length){
    const p=seq[i%seq.length];
    if(p.on){out.push([p.x,p.y]);cur=p;i++;vis++;}
    else{
      const n=seq[(i+1)%seq.length],end=n.on?n:mid(p,n);
      const steps=4;for(let s=1;s<=steps;s++){const t=s/steps,u=1-t;out.push([u*u*cur.x+2*u*t*p.x+t*t*end.x,u*u*cur.y+2*u*t*p.y+t*t*end.y]);}
      cur=end;if(n.on){i+=2;vis+=2;}else{i++;vis++;}
    }
  }
  return out;
}

const histVal=(h,k)=>h.map(r=>num(r?.[k]));
const formater=(v,d=1)=>v===null?'—':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:d}).format(v);

// Tracé des séries d’une courbe : `position(i)` donne l’abscisse (0 à 1) du relevé i, ou null s’il est hors axe.
function tracerSeries(toile,plot,series,{min,max,aire,position,epaisseur}){
  series.forEach((s,index)=>{
    const vals=s.values,pts=vals.map((v,i)=>{const t=position(i,vals.length);return Number.isFinite(v)&&t!==null?[plot.x+t*plot.w,plot.y+plot.h*(max-Math.min(max,Math.max(min,v)))/(max-min)]:null;});
    if(aire&&index===0){let run=[];for(const p of [...pts,null]){if(p)run.push(p);else{
      if(run.length>1)toile.polygoneDegrade([[run[0][0],plot.y+plot.h],...run,[run.at(-1)[0],plot.y+plot.h]],'#335d89','#1d2027',plot.y,plot.y+plot.h);
      run=[];
    }}}
    let run=[];for(const p of [...pts,null]){if(p)run.push(p);else{toile.chemin(run,s.color,epaisseur);run=[];}}
    const valid=pts.filter(Boolean);if(valid.length){toile.cercle(...valid[0],epaisseur+.2,s.color);toile.cercle(...valid.at(-1),epaisseur+.2,s.color);}
  });
}
function zoneSeuil(toile,plot,{min,max,seuil}){
  if(!Number.isFinite(seuil)||seuil>=max)return null;
  const sy=plot.y+plot.h*(max-seuil)/(max-min);
  toile.polygone([[plot.x,plot.y],[plot.x+plot.w,plot.y],[plot.x+plot.w,sy],[plot.x,sy]],C.rougeFond);
  return sy;
}

// Courbe du gabarit d’alerte : relevés régulièrement espacés.
function dessinerCourbe(toile,{x,y,w,h,series,min=0,max=100,seuil=null}){
  const plot={x:x+42,y:y+12,w:w-54,h:h-42};
  zoneSeuil(toile,plot,{min,max,seuil});
  const pas = max - min <= 60 ? 10 : 25;
  for (let v = Math.ceil(min / pas) * pas; v <= max; v += pas) {
    const yy = plot.y + plot.h * (max - v) / (max - min);
    toile.ligne(plot.x, yy, plot.x + plot.w, yy, C.trait, .7);
    toile.texte(String(v), x, yy - 7, 11, C.gris, { max: 38 });
  }
  if(Number.isFinite(seuil)){const yy=plot.y+plot.h*(max-seuil)/(max-min);toile.ligne(plot.x,yy,plot.x+plot.w,yy,C.rouge,1.4,true);
    toile.texte('Seuil '+seuil,plot.x+plot.w-68,Math.max(plot.y,yy-14),10,C.rouge,{max:68});}
  const ticks=['21 h','03 h','09 h','15 h','21 h'];
  ticks.forEach((t,i)=>toile.texte(t,plot.x+i*(plot.w/(ticks.length-1))-12,plot.y+plot.h+10,10,C.gris,{max:46}));
  tracerSeries(toile,plot,series,{min,max,aire:false,epaisseur:2.8,position:(i,n)=>i/Math.max(1,n-1)});
}

// Mise en page des bilans : grands caractères pour rester lisibles dans l’aperçu Discord d’un téléphone.
const MARGE=32,PLEIN=1016,TUILE_H=150,COURBE_H=340,PLOT_H=200,LIGNE_DISQUE=38,MAX_LIGNES_DISQUES=12;
const coul=(nom)=>C[nom]??C.gris;

function enteteBilan(toile,m){
  const accent=coul(m.accent),[fond,encre]={ok:[C.vertFond,C.vert],attention:[C.ambreFond,C.ambre],alerte:[C.rougeFond,C.rouge]}[m.niveau];
  toile.rect(0,0,LARGEUR,6,accent);
  toile.rond(MARGE,34,7,42,3,accent);
  toile.texte(m.machine,54,30,34,C.blanc,{gras:true,max:560});
  toile.texte(m.sousTitre,54,80,18,C.gris,{max:620});
  const w=Math.ceil(toile.mesurer(m.pastille,17,{gras:true}))+60,x=MARGE+PLEIN-w;
  toile.rond(x,40,w,48,24,fond);toile.cercle(x+25,64,6,encre);
  toile.texte(m.pastille,x+40,53,17,encre,{gras:true,max:w-48});
}
function hauteurSurveiller(items){return items.length?66+Math.min(items.length,7)*34:0;}
function panneauSurveiller(toile,y,items){
  toile.rond(MARGE,y,PLEIN,hauteurSurveiller(items)-18,18,C.panneau);
  toile.texte('À SURVEILLER',54,y+18,15,C.gris,{gras:true});
  const montres=items.length>7?items.slice(0,6):items;
  montres.forEach((it,i)=>{const yy=y+50+i*34;toile.cercle(62,yy+12,6,it.niveau==='alerte'?C.rouge:C.ambre);toile.texte(it.texte,80,yy,20,C.blanc,{max:950});});
  if(montres.length<items.length)toile.texte('+ '+(items.length-6)+' autres points',80,y+50+6*34,18,C.gris);
}
function tuileBilan(toile,x,y,w,t){
  const encre=coul(t.couleur);
  toile.rond(x,y,w,TUILE_H,18,C.panneau);
  toile.texte(t.titre.toUpperCase(),x+22,y+20,15,C.gris,{gras:true,max:w-44});
  const spark=t.visuel?.type==='spark',large=spark?w/2-22:w-44;
  const taille=toile.mesurer(t.valeur,40,{gras:true})>large?30:40;   // une valeur longue rétrécit au lieu d’être coupée
  toile.texte(t.valeur,x+22,y+(taille===40?46:52),taille,encre,{gras:true,max:large});
  toile.texte(t.sous,x+22,y+100,17,C.gris,{max:w-44});
  const v=t.visuel,bx=x+22,bw=w-44,by=y+TUILE_H-24;
  if(v?.type==='barre'){toile.rond(bx,by,bw,10,5,C.trait);toile.rond(bx,by,bw*Math.max(0,Math.min(1,v.value)),10,5,encre);}
  else if(v?.type==='carres')v.colors.slice(0,24).forEach((c,i)=>toile.rond(bx+i*22,by-4,14,14,4,coul(c)));
  else if(spark){
    const plot={x:x+w/2,y:y+50,w:w/2-24,h:40};
    tracerSeries(toile,plot,[{values:v.values,color:encre}],{min:v.min,max:v.max,aire:false,epaisseur:2,position:(i,n)=>i/Math.max(1,n-1)});
  }
}
function courbeBilan(toile,y,c){
  toile.texte(c.titre,MARGE,y,24,C.blanc,{gras:true,max:PLEIN});
  let lx=MARGE;y+=40;
  for(const s of c.series){toile.rond(lx,y+6,18,6,3,coul(s.couleur));toile.texte(s.nom,lx+26,y-2,16,C.gris,{max:420});lx+=toile.mesurer(s.nom,16)+60;}
  if(Number.isFinite(c.seuil)){toile.ligne(lx,y+9,lx+18,y+9,C.rouge,2,true);toile.texte('seuil '+c.seuil+' °C',lx+26,y-2,16,C.rouge);}
  y+=32;
  const plot={x:MARGE+50,y:y+8,w:PLEIN-62,h:PLOT_H};
  const sy=zoneSeuil(toile,plot,c);
  const pas=c.max-c.min<=60?10:25;
  for(let v=Math.ceil(c.min/pas)*pas;v<=c.max;v+=pas){
    const yy=plot.y+plot.h*(c.max-v)/(c.max-c.min);
    toile.ligne(plot.x,yy,plot.x+plot.w,yy,C.trait,.8);
    toile.texte(String(v),MARGE,yy-9,15,C.gris,{max:44});
  }
  if(sy!==null)toile.ligne(plot.x,sy,plot.x+plot.w,sy,C.rouge,1.6,true);
  for(const {t,label} of c.ticks){
    const lw=toile.mesurer(label,15),lx2=Math.min(plot.x+plot.w-lw,Math.max(plot.x,plot.x+t*plot.w-lw/2));
    toile.texte(label,lx2,plot.y+plot.h+12,15,C.gris);
  }
  tracerSeries(toile,plot,c.series.map(s=>({values:s.valeurs,color:coul(s.couleur)})),{min:c.min,max:c.max,aire:c.aire,epaisseur:3,position:(i)=>c.positions[i]});
  const t=c.pic&&c.positions[c.pic.i];
  if(Number.isFinite(t)){
    const couleurPic=coul(c.series[0].couleur);
    const px=plot.x+t*plot.w,py=plot.y+plot.h*(c.max-Math.min(c.max,c.pic.v))/(c.max-c.min);
    const lw=toile.mesurer(c.pic.texte,15,{gras:true})+20,ex=px+lw+12>plot.x+plot.w?px-lw-10:px+10,ey=Math.max(plot.y+2,py-36);
    toile.cercle(px,py,6.5,couleurPic);
    toile.rond(ex,ey,lw,28,9,C.panneau2);
    toile.texte(c.pic.texte,ex+10,ey+6,15,couleurPic,{gras:true,max:lw-16});
  }
  return y+8+PLOT_H+60;
}
function hauteurDisques(d){const n=Math.min(d.lignes.length,MAX_LIGNES_DISQUES);return n?76+n*LIGNE_DISQUE+(d.lignes.length>n?30:0)+44:0;}
function listeDisques(toile,y,d){
  toile.texte(d.titre,MARGE,y,24,C.blanc,{gras:true});y+=38;
  toile.texte('Barre : plage · point : maintenant · trait rouge : seuil',MARGE,y,15,C.gris,{max:PLEIN});y+=38;
  const barX=380,barW=500,px=(v)=>barX+barW*Math.max(0,Math.min(1,(v-20)/60));
  const lignes=d.lignes.slice(0,MAX_LIGNES_DISQUES);
  lignes.forEach((l,i)=>{
    const cy=y+i*LIGNE_DISQUE;
    if(i%2===0)toile.rond(MARGE,cy,PLEIN,LIGNE_DISQUE-4,8,C.panneau);
    for(let v=20;v<=80;v+=10)toile.ligne(px(v),cy,px(v),cy+LIGNE_DISQUE,C.trait,.8);
    toile.texte(l.nom,48,cy+7,19,C.blanc,{mono:true,gras:true,max:120});
    toile.texte(l.modele,176,cy+9,15,C.gris,{max:190});
    if(l.min!==null)toile.ligne(px(l.min),cy+17,px(l.max),cy+17,C.gris,10);
    toile.ligne(px(l.seuil),cy+5,px(l.seuil),cy+29,C.rouge,2.4);
    const encre=l.couleur==='vert'?C.bleu:coul(l.couleur);
    if(l.actuelle!==null)toile.cercle(px(l.actuelle),cy+17,8,encre);
    toile.texte(l.actuelle===null?'sans relevé':formater(l.actuelle,0)+' °C',910,cy+7,19,l.couleur==='vert'?C.blanc:encre,{gras:true,max:130});
  });
  y+=lignes.length*LIGNE_DISQUE;
  if(d.lignes.length>lignes.length){toile.texte('+ '+(d.lignes.length-lignes.length)+' autres disques',48,y+4,16,C.gris);y+=30;}
  for(const v of [20,50,80])toile.texte(v+'°',px(v)-12,y+8,14,C.gris);
  return y+44;
}

function dessinerBilan(m){
  const lignesTuiles=Math.ceil(m.tuiles.length/2);
  const hauteur=Math.min(MAX_HAUTEUR,128+hauteurSurveiller(m.surveiller)+lignesTuiles*(TUILE_H+16)+(lignesTuiles?20:0)
    +m.courbes.length*COURBE_H+hauteurDisques(m.disques)+64);
  const toile=new Toile(hauteur);
  for(let i=0;i<toile.p.length;i+=4){toile.p[i]=RGB.fond[0];toile.p[i+1]=RGB.fond[1];toile.p[i+2]=RGB.fond[2];toile.p[i+3]=255;}
  enteteBilan(toile,m);
  let y=128;
  if(m.surveiller.length){panneauSurveiller(toile,y,m.surveiller);y+=hauteurSurveiller(m.surveiller);}
  m.tuiles.forEach((t,i)=>{
    const seule=i===m.tuiles.length-1&&i%2===0,w=seule?PLEIN:500;   // une tuile seule sur sa ligne prend toute la largeur
    tuileBilan(toile,MARGE+(i%2)*516,y+Math.floor(i/2)*(TUILE_H+16),w,t);
  });
  y+=lignesTuiles*(TUILE_H+16)+(lignesTuiles?20:0);
  for(const c of m.courbes)y=courbeBilan(toile,y,c);
  if(m.disques.lignes.length)listeDisques(toile,y,m.disques);
  toile.texte(m.sources,MARGE,toile.h/E-44,15,C.gris,{max:700});
  const paris='heure de Paris';toile.texte(paris,MARGE+PLEIN-toile.mesurer(paris,15),toile.h/E-44,15,C.gris);
  return toile.png();
}

export function rapportPngDonnees(data, variant = 'serveur') {
  if (variant === 'alerte') return rapportAlertePng(data);
  return dessinerBilan(modeleBilan(data ?? {}, variant));
}

// Gabarit court pour une alerte, sans inventer les relevés manquants.
function rapportAlertePng({titre='Vigilance',historique=[],serie='temperature',nom='Mesure',min=0,max=100,seuil=null}={}){
  const h=500,toile=new Toile(h);
  toile.rect(0,0,LARGEUR,h,C.fond);
  toile.rond(32,22,1016,64,14,C.panneau);
  toile.texte('Vigilance · '+texteSain(nom,'Mesure',36),52,38,22,C.blanc,{gras:true,max:700});
  toile.rond(835,32,181,40,20,C.rougeFond);toile.cercle(852,52,4,C.rouge);
  toile.texte('point à vérifier',864,43,12,C.rouge,{gras:true,max:140});
  toile.texte(texteSain(String(titre),'Vigilance',90),52,112,20,C.ambre,{gras:true,max:900});
  dessinerCourbe(toile,{x:32,y:160,w:1016,h:284,series:[{values:histVal(historique,serie),color:C.bleu}],min,max,seuil});
  toile.texte('Source · supervision · heure de Paris',32,468,11,C.gris,{max:700});
  return toile.png();
}
