// Rapport PNG dessiné en Node, avec une police TrueType libre embarquée.
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const E = 2;
const LARGEUR = 1080, MAX_HAUTEUR = 2400;
const C = {
  fond: '#1b1c20', panneau: '#24262b', panneau2: '#292b31', trait: '#393c43',
  blanc: '#f1f1ee', gris: '#a3a5aa', gris2: '#74777e', vert: '#55d68b',
  ambre: '#f3b64c', rouge: '#ef6870', bleu: '#68a8ff', violet: '#b392ed',
  menthe: '#64d3b2', rougeFond: '#49252b', bleuFond: '#263449',
  // Couleur d’accent de chaque groupe : Serveur bleu-ardoise, NAS orange Synology, imprimante 3D verte.
  ardoise: '#7b9cc4', synology: '#f08a24', impression: '#4fc58b', ambreFond: '#433520', vertFond: '#233c30',
};
const RGB = Object.fromEntries(Object.entries(C).map(([k,v]) => [k, [1,3,5].map(i => parseInt(v.slice(i,i+2),16))]));
function couleur(valeur){
  if(Array.isArray(valeur))return valeur;
  const hex=C[valeur]||valeur;
  if(typeof hex==='string'&&/^#[0-9a-f]{6}$/i.test(hex))return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  return RGB[valeur]||[0,0,0];
}
const police = new URL('../../assets/polices/DejaVuSans.ttf', import.meta.url);
const mono = new URL('../../assets/polices/DejaVuSansMono.ttf', import.meta.url);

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
const sans=new TrueType(police), monoFont=new TrueType(mono);
const sansGras=new TrueType(new URL('../../assets/polices/DejaVuSans-Bold.ttf', import.meta.url));
const monoGras=new TrueType(new URL('../../assets/polices/DejaVuSansMono-Bold.ttf', import.meta.url));
const choisirPolice = (mono, gras) => mono ? (gras ? monoGras : monoFont) : (gras ? sansGras : sans);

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

function texteSain(valeur,repli='indisponible',max=80){
  if(typeof valeur!=='string')return repli;
  const t=valeur.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
  if(!t||t.includes('://')||/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(t)||/(?:^|\s)(?:\/|~\/)/.test(t)||t.includes('@'))return repli;
  return [...t].slice(0,max).join('');
}
const num=(v,min=0,max=1e15)=>Number.isFinite(v)&&v>=min&&v<=max?v:null;
const histVal=(h,k)=>h.map(r=>num(r?.[k]));
function pct(v){return v===null?'—':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(v)+' %';}
function couleurPct(v){return v==null?C.gris:v>=90?C.rouge:v>=80?C.ambre:v<70?C.vert:C.bleu;}
function formater(v,d=1){return v===null?'—':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:d}).format(v);}
function jourParis(date){
  if(!Number.isFinite(date))return 'date indisponible';
  try{return new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(date));}catch{return 'date indisponible';}
}
function heureParis(date){if(!Number.isFinite(date))return 'heure indisponible';return new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(date));}
function moyenne(valeurs){const v=valeurs.filter(Number.isFinite);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;}
function domaines(valeurs){return valeurs.filter(Number.isFinite).length?valeurs.filter(Number.isFinite):[];}

function etiquettesHeures(heureBilan){return Array.from({length:5},(_,i)=>String((heureBilan+i*6)%24).padStart(2,'0')+' h');}
function dessinerCourbe(toile,{x,y,w,h,series,min=0,max=100,seuil=null,labels=[],aire=false}){
  const plot={x:x+42,y:y+12,w:w-54,h:h-42};
  if(Number.isFinite(seuil)&&seuil<max){const sy=plot.y+plot.h*(max-seuil)/(max-min);toile.polygone([[plot.x,plot.y],[plot.x+plot.w,plot.y],[plot.x+plot.w,sy],[plot.x,sy]],C.rougeFond);}
  const pas = max - min <= 60 ? 10 : 25;
  for (let v = Math.ceil(min / pas) * pas; v <= max; v += pas) {
    const yy = plot.y + plot.h * (max - v) / (max - min);
    toile.ligne(plot.x, yy, plot.x + plot.w, yy, C.trait, .7);
    toile.texte(String(v), x, yy - 7, 11, C.gris, { max: 38 });
  }
  if(Number.isFinite(seuil)){const yy=plot.y+plot.h*(max-seuil)/(max-min);toile.ligne(plot.x,yy,plot.x+plot.w,yy,C.rouge,1.4,true);
    toile.texte('Seuil '+seuil,plot.x+plot.w-68,Math.max(plot.y,yy-14),10,C.rouge,{max:68});
    if (series.length>1) {
      toile.texte('Max',plot.x+8,plot.y+2,10,C.bleu);
      toile.texte('Min',plot.x+43,plot.y+2,10,C.menthe);
    }
  }
  const ticks=labels.length?labels:['21 h','03 h','09 h','15 h','21 h'];
  ticks.forEach((t,i)=>toile.texte(t,plot.x+i*(plot.w/(ticks.length-1))-12,plot.y+plot.h+10,10,C.gris,{max:46}));
  series.forEach((s,index)=>{
    const vals=s.values||[],pts=vals.map((v,i)=>Number.isFinite(v)?[plot.x+i*plot.w/Math.max(1,vals.length-1),plot.y+plot.h*(max-Math.min(max,Math.max(min,v)))/(max-min)]:null);
    if(aire&&index===0){let run=[];for(const p of [...pts,null]){if(p)run.push(p);else{
      if(run.length>1)toile.polygoneDegrade([[run[0][0],plot.y+plot.h],...run,[run.at(-1)[0],plot.y+plot.h]],'#335d89','#1d2027',plot.y,plot.y+plot.h);
      run=[];
    }}}
    let run=[];for(const p of [...pts,null]){if(p)run.push(p);else{toile.chemin(run,s.color,2.8);run=[];}}
    const valid=pts.filter(Boolean);if(valid.length){toile.cercle(...valid[0],3,s.color);toile.cercle(...valid.at(-1),3,s.color);}
  });
  return plot;
}
function tuile(toile,x,y,w,h,titre,valeur,sous,couleur,visuel){
  toile.rond(x,y,w,h,14,C.panneau);
  toile.texte(titre.toUpperCase(),x+18,y+16,11,C.gris,{gras:true,max:w-36});
  const tailleValeur=toile.mesurer(String(valeur),27,{gras:true})>w-36?20:27;   // une valeur longue (« En impression ») rétrécit au lieu d’être coupée
  toile.texte(String(valeur),x+18,y+(tailleValeur===27?38:42),tailleValeur,couleur,{gras:true,max:w-36});
  toile.texte(sous,x+18,y+73,11,C.gris,{max:w-36});
  const bx=x+18,by=y+h-27,bw=w-36;
  if(visuel?.type==='barre'){toile.rond(bx,by,bw,8,4,C.trait);if(Number.isFinite(visuel.value))toile.rond(bx,by,bw*Math.max(0,Math.min(1,visuel.value)),8,4,couleur);}
  else if(visuel?.type==='carres'){visuel.colors.forEach((c,i)=>toile.rond(bx+i*(Math.min(14,(bw-2)/visuel.colors.length)),by,9,9,3,c));}
  else if(visuel?.type==='spark'){const vals=visuel.values||[],pts=vals.map((v,i)=>Number.isFinite(v)?[bx+i*bw/Math.max(1,vals.length-1),by+10-(Math.max(0,Math.min(1,v/100))*10)]:null);toile.chemin(pts,visuel.color||C.bleu,1.5);}
}
const NOM_MOMENT = { matin: 'Bilan du matin', soir: 'Bilan du soir' };
function entete(toile,{machine,date,heure=null,moment=null,heureBilan=21,accent=C.ardoise,niveau='ok',texte=null}){
  toile.rect(0,0,LARGEUR,5,accent);
  toile.rond(32,30,6,30,3,accent);
  toile.texte(machine,52,32,22,C.blanc,{gras:true,max:290});
  const x=52+Math.min(290,toile.mesurer(machine,22,{gras:true}))+16;
  const nom=NOM_MOMENT[moment]||'Bilan de '+String(heureBilan).padStart(2,'0')+' h';
  toile.texte(nom+' · '+date+(heure?' · '+heure:''),x,37,14,C.gris,{max:500});
  const txt=texte||(niveau==='ok'?'tout est normal':'à surveiller');
  const couleurs={ok:[C.vertFond,C.vert],attention:[C.ambreFond,C.ambre],alerte:[C.rougeFond,C.rouge]}[niveau]||[C.vertFond,C.vert];
  const w=Math.ceil(toile.mesurer(txt,12,{gras:true}))+46;
  toile.rond(1048-w,32,w,40,20,couleurs[0]);
  toile.cercle(1065-w,52,4,couleurs[1]);
  toile.texte(txt,1077-w,43,12,couleurs[1],{gras:true,max:w-42});
}
// Liste « à surveiller » : seulement ce qui mérite un coup d’œil, jamais de remplissage.
function panneauSurveiller(toile,y,items){
  const h=panneauHauteur(items);
  toile.rond(32,y,1016,h,14,C.panneau);
  toile.texte('À SURVEILLER',50,y+14,11,C.gris,{gras:true});
  items.slice(0,5).forEach((it,i)=>{
    const yy=y+38+i*24;
    toile.cercle(58,yy+7,4,it.niveau==='alerte'?C.rouge:C.ambre);
    toile.texte(it.texte,72,yy,13,C.blanc,{max:940});
  });
  if(items.length>5)toile.texte('+ '+(items.length-5)+' autre(s)',72,y+38+5*24,12,C.gris);
}
function panneauHauteur(items){return items.length?46+Math.min(items.length,6)*24:0;}
function stocker(toile,historique,nom,volumes,y){
  toile.texte('Stockage',32,y,20,C.blanc,{gras:true});
  y+=38;
  for(const v of volumes.slice(0,8)){
    const x=32,w=1016;
    toile.rond(x,y,w,36,8,C.panneau);
    toile.texte(v.nom,x+12,y+11,12,C.blanc,{mono:true,gras:true,max:150});
    const bx=x+185,bw=440,pctv=num(v.pourcentage,0,100);
    toile.rond(bx,y+13,bw,10,5,C.trait);if(pctv!==null)toile.rond(bx,y+13,bw*pctv/100,10,5,couleurPct(pctv));
    if(Number.isFinite(v.avant)){const m=bx+bw*Math.max(0,Math.min(1,v.avant/100));toile.ligne(m,y+7,m,y+28,C.gris,1.5);}
    toile.texte(pct(pctv),bx+bw+10,y+11,13,couleurPct(pctv),{gras:true,max:65});
    toile.texte(v.taille||'',x+790,y+10,12,C.gris,{mono:true,max:130});
    toile.texte(v.variation||'—',x+946,y+10,12,C.gris,{max:58});
    y+=42;
  }
  return y;
}
function sectionDisques(toile,ds,hist,y,{nas=false}={}){
  toile.texte(nas?'Températures des disques Synology · plage sur 24 h':'Températures des disques · plage sur 24 h',32,y,20,C.blanc,{gras:true});
  y+=30;toile.texte('Barre grise : plage · point : actuelle · trait rouge : seuil',32,y,11,C.gris,{max:700});y+=20;
  const nomX=44,barX=346,barW=520,valX=894;
  for(let i=0;i<ds.length;i++){
    const d=ds[i],cy=y+i*30,values=histVal(hist,d.cle),ok=domaines(values);
    if(i%2===0)toile.rond(32,cy,1016,27,6,C.panneau);
    for (const graduation of [0,.25,.5,.75,1]) {
      const x = barX + barW * graduation;
      toile.ligne(x,cy,x,cy+30,C.trait,.8);
    }
    toile.texte(d.nom,nomX,cy+6,13,C.blanc,{mono:true,gras:true,max:150});
    toile.texte(d.modele||'',nomX+Math.min(150,toile.mesurer(d.nom,13,{mono:true,gras:true}))+10,cy+7,11,C.gris,{max:140});
    const min=ok.length?Math.min(...ok):null,max=ok.length?Math.max(...ok):null,current=ok.at(-1)??num(d.current,0,100);
    const px=(v)=>barX+barW*Math.max(0,Math.min(1,(v-30)/40));
    if(min!==null)toile.ligne(px(min),cy+13,px(max),cy+13,C.gris,8);
    if(Number.isFinite(d.seuil))toile.ligne(px(d.seuil),cy+3,px(d.seuil),cy+23,C.rouge,2);
    if(current!==null)toile.cercle(px(current),cy+13,7,current>=d.seuil-3?C.ambre:C.bleu);
    toile.texte(current===null?'—':formater(current,0)+' °C',valX,cy+5,13,current!==null&&current>=d.seuil-3?C.ambre:C.blanc,{mono:true,gras:true,max:100});
  }
  y+=ds.length*30+5;
  toile.texte('30°',barX-8,y,10,C.gris);toile.texte('50°',barX+barW/2-8,y,10,C.gris);toile.texte('70°',barX+barW-20,y,10,C.gris);
  return y+38;
}
function dessinerComplet(data,{synology=false,heureBilan=21}={}){
  const hist=Array.isArray(data.historique)?data.historique.slice(-288):[];
  const ds=(data.disques||[]).slice(0,20).map((d,i)=>({nom:texteSain(String(d.dev||d.nom||''),'Disque '+(i+1),14),modele:d.nom&&d.nom!==d.dev?texteSain(String(d.nom),'',36):'',cle:/^[a-z0-9._-]{1,32}$/i.test(d.dev||'')?'t_'+d.dev:'',current:num(d.temperature),seuil:num(d.seuil,0,100)??55}));
  const nasDs=(data.nasDisques||[]).slice(0,20).map((d,i)=>({nom:texteSain(String(d.nom||'Baie '+(i+1)),'Baie '+(i+1),14),modele:texteSain(String(d.modele||''),'',36),cle:/^nas_t_[1-8]$/.test(d.cle||'')?d.cle:'nas_t_'+(i+1),current:num(d.temperature),seuil:num(d.seuil,0,100)??55}));
  const dsView=synology?nasDs:ds;
  const volumes=(data.volumes||[]).slice(0,8).map((v,i)=>({
    nom:texteSain(String(v.nom||'Volume '+(i+1)),'Volume '+(i+1),32),
    pourcentage:num(v.pourcentage,0,100),avant:num(v.avant,0,100),
    taille:typeof v.taille==='string' && /^\d{1,6}(?:[,.]\d{1,2})? \/ \d{1,6}(?:[,.]\d{1,2})? (?:To|Go|Mio|Gio|Tio)$/.test(v.taille)?v.taille:'',variation:texteSain(String(v.variation||''),'',16),
  }));
  let y=100;
  const actifs=hist.filter(Boolean),last=actifs.at(-1)||{};
  const temps=dsView.map(d=>d.current).filter(Number.isFinite);
  const chaud=temps.length?Math.max(...temps):null,chaudDs=dsView.find(d=>d.current===chaud);
  const nominal = last.raidAnomalie === 0 && last.raidConversion === 0 && last.raidDegrades === 0;
  const attendus = Number.isInteger(data.raid?.attendus) && data.raid.attendus > 0 && data.raid.attendus <= 24
    ? data.raid.attendus : nominal ? 7 : null;
  const manque = num(last.raidDegrades,0,attendus??128);
  const niveau = Number.isInteger(data.raid?.niveau) && [0,1,5,6,10].includes(data.raid.niveau) ? data.raid.niveau : nominal ? 6 : null;
  const membres = attendus !== null && manque !== null ? attendus - manque : null;
  const resumeRaid = membres === null ? (manque === null ? 'état indisponible' : manque+' manquant(s)') :
    membres+'/'+attendus+' membres'+(nominal || data.raid?.etat === 'clean' && manque === 0 ? ' · clean' : '');
  const visuelRaid = membres === null ? null :
    {type:'carres',colors:Array.from({length:attendus},(_,i)=>i<membres?C.vert:C.rouge)};
  const raid=synology?(num(data.nasRaid,0,1)===0?'OK':num(data.nasRaid,0,1)===1?'Vigilance':'—'):niveau===null?'—':'RAID '+niveau;
  const occupations=volumes.map(v=>v.pourcentage).filter(Number.isFinite);
  const plein=occupations.length?Math.max(...occupations):num(last.volume_systeme,0,100);
  const moy=hist.map(r=>num(r?.cpu,0,100)).filter(Number.isFinite);const cpu=moy.length?moy.reduce((a,v)=>a+v,0)/moy.length:null;
  const surveiller=[];
  const manqueNas=num(data.nasRaid,0,1)===1, manqueRaid=num(last.raidDegrades,0,128);
  if(synology?manqueNas:manqueRaid>0)surveiller.push({niveau:'alerte',texte:synology?'Groupe de stockage Synology dégradé':'RAID dégradé · '+manqueRaid+' membre(s) manquant(s)'});
  for(const d of dsView)if(d.current!==null&&d.current>=d.seuil-3)surveiller.push({niveau:d.current>=d.seuil?'alerte':'attention',texte:d.nom+' · '+formater(d.current,0)+' °C, proche du seuil de '+d.seuil+' °C'});
  for(const v of volumes)if(v.pourcentage!==null&&v.pourcentage>=80)surveiller.push({niveau:v.pourcentage>=90?'alerte':'attention',texte:'Volume '+v.nom+' · '+pct(v.pourcentage)+' occupé'});
  if(!synology&&num(data.docker?.enDefaut,1,200)!==null)surveiller.push({niveau:'alerte',texte:data.docker.enDefaut+' conteneur(s) en défaut'});
  if(!synology&&num(data.alertes,1,1000)!==null)surveiller.push({niveau:'attention',texte:data.alertes+' alerte(s) active(s) dans le portail'});
  if(synology&&data.smb===false)surveiller.push({niveau:'attention',texte:'Partages SMB indisponibles'});
  if(synology&&data.dsmDisponible===true)surveiller.push({niveau:'attention',texte:'Mise à jour DSM disponible'});
  surveiller.sort((a,b)=>(a.niveau==='alerte'?0:1)-(b.niveau==='alerte'?0:1));
  const decal=panneauHauteur(surveiller)?panneauHauteur(surveiller)+14:0;
  const statut=surveiller.some(i=>i.niveau==='alerte')||data.alerte?'alerte':surveiller.length?'attention':'ok';
  const height=(synology?740+dsView.length*30+volumes.length*42+((data.historique||[]).some(r=>Number.isFinite(num(r?.nas_volume,0,100)))&&!volumes.length?42:0):1086+dsView.length*30+volumes.length*42+((data.nasDisques||[]).length?240:0))+decal;
  const toile=new Toile(Math.min(MAX_HAUTEUR,height));
  for(let i=0;i<toile.p.length;i+=4){toile.p[i]=RGB.fond[0];toile.p[i+1]=RGB.fond[1];toile.p[i+2]=RGB.fond[2];toile.p[i+3]=255;}
  const date=jourParis(data.date);
  entete(toile,{machine:synology?'DS1813+':'NEXUS',date,heure:typeof data.heure==='string'&&/^\d{2}:\d{2}$/.test(data.heure)?data.heure:null,
    moment:data.moment,heureBilan,accent:synology?C.synology:C.ardoise,niveau:statut,
    texte:statut==='ok'?'tout est normal':surveiller.length+' point'+(surveiller.length>1?'s':'')+' à surveiller'});
  const tileW=242,gap=16,labels=synology?[
    ['Groupe',raid,raid==='7/7 · clean'?C.vert:C.gris,'baies détectées',{type:'carres',colors:nasDs.map(d=>d.current===null?C.gris2:d.current>d.seuil?C.ambre:C.vert).slice(0,8)}],
    ['Plus chaud',chaud===null?'—':formater(chaud,0)+' °C',chaud!==null&&chaud>50?C.ambre:C.vert,chaudDs?.nom||'sondes disponibles',{type:'spark',values:temps,color:C.bleu}],
    ['Volume 1',pct(num(last.nas_volume,0,100)),couleurPct(num(last.nas_volume,0,100)),'occupation actuelle',num(last.nas_volume,0,100)===null?null:{type:'barre',value:last.nas_volume/100}],
    ['Partages SMB',data.smb===true?'En ligne':data.smb===false?'Indisponible':'—',data.smb?C.vert:C.gris,'vérification TCP',typeof data.smb==='boolean'?{type:'carres',colors:[data.smb?C.vert:C.rouge]}:null],
  ]:[
    ['RAID MD0',raid,manque>0?C.ambre:manque===0?C.vert:C.gris,resumeRaid,visuelRaid],
    ['Plus chaud',chaud===null?'—':formater(chaud,0)+' °C',chaud!==null&&chaud>52?C.ambre:C.vert,chaudDs?.nom||'seuil 60 °C',{type:'spark',values:temps,color:C.bleu}],
    ['Plus rempli',pct(plein),couleurPct(plein),'volume courant',{type:'barre',value:plein===null?null:plein/100}],
    ['CPU moyen',cpu===null?'—':formater(cpu,1)+' %',C.bleu,'sur 24 heures',{type:'spark',values:moy,color:C.bleu}],
  ];
  labels.forEach(([titre,valeur,couleur,sous,visuel],i)=>tuile(toile,32+i*(tileW+16),100,tileW,126,titre,valeur,sous,couleur,visuel));
  if(decal)panneauSurveiller(toile,244,surveiller);
  y=258+decal;
  y=sectionDisques(toile,dsView,hist,y,{nas:synology});
  if(!synology){

    toile.texte('Disque le plus chaud · 24 h',32,y,18,C.blanc,{gras:true});y+=24;
    const plot=dessinerCourbe(toile,{x:32,y,w:492,h:230,series:[
      {values:hist.map(r=>{const v=dsView.map(d=>num(r?.[d.cle])).filter(Number.isFinite);return v.length?Math.max(...v):null}),color:C.bleu},
      {values:hist.map(r=>{const v=dsView.map(d=>num(r?.[d.cle])).filter(Number.isFinite);return v.length?Math.min(...v):null}),color:C.menthe},
    ],min:20,max:70,seuil:chaudDs?.seuil??null,labels:etiquettesHeures(heureBilan)});
    const peak=dsView.flatMap(d=>histVal(hist,d.cle).map((v,i)=>({v,i,d}))).filter(x=>Number.isFinite(x.v)).sort((a,b)=>b.v-a.v)[0];
    if(peak){
      const x=plot.x+peak.i*plot.w/Math.max(1,hist.length-1), yy=plot.y+plot.h*(70-peak.v)/50;
      toile.cercle(x,yy,6,C.ambre);
      const etiq=Math.min(x+8,860), ey=Math.max(plot.y+4,yy-26);
      toile.rond(etiq,ey,176,22,7,C.panneau2);
      toile.texte('Pic '+formater(peak.v,0)+' °C · '+peak.d.nom+' · '+heureParis(hist[peak.i]?.date||data.date),etiq+7,ey+5,10,C.ambre,{max:160});
    }
    toile.texte('Processeur et mémoire · 24 h',550,y-24,18,C.blanc,{gras:true});
    const cpuSerie=histVal(hist,'cpu');
    const cpuPlot=dessinerCourbe(toile,{x:550,y,w:498,h:230,series:[
      {values:cpuSerie,color:C.bleu},{values:histVal(hist,'memoire'),color:C.violet}],min:0,max:100,aire:true,labels:etiquettesHeures(heureBilan)});
    const picCpu=cpuSerie.map((v,i)=>({v,i})).filter(p=>Number.isFinite(p.v)).sort((a,b)=>b.v-a.v)[0];
    if(picCpu){
      const px=cpuPlot.x+picCpu.i*cpuPlot.w/Math.max(1,cpuSerie.length-1),py=cpuPlot.y+cpuPlot.h*(100-picCpu.v)/100;
      const largeur=154,ex=px+largeur+12>cpuPlot.x+cpuPlot.w?px-largeur-8:px+8,ey=Math.max(cpuPlot.y+3,py-25);
      toile.cercle(px,py,5,C.bleu);
      toile.rond(ex,ey,largeur,21,7,C.panneau2);
      toile.texte('Pic CPU '+formater(picCpu.v,0)+' % · '+heureParis(hist[picCpu.i]?.date),ex+7,ey+5,10,C.bleu,{max:largeur-14});
    }
    y+=244;
    const memory=num(last.memoire,0,100),temp=num(last.temperature,-40,150);
    const reseau='↓ '+formater(num(last.reseauRx24h,0),1)+' ↑ '+formater(num(last.reseauTx24h,0),1);
    [['Mémoire',pct(memory),'moyenne 24 h : '+pct(moyenne(histVal(hist,'memoire'))),C.violet,memory===null?null:{type:'barre',value:memory/100}],
      ['Temp. CPU',temp===null?'—':formater(temp,0)+' °C','dernier relevé',C.bleu,{type:'spark',values:histVal(hist,'temperature').map(v=>v===null?null:Math.max(0,(v-20)*100/60)),color:C.bleu}],
      ['Charge 1 min',formater(num(last.charge1,0,1000),1),'dernier relevé',C.bleu,{type:'spark',values:histVal(hist,'charge1').map(v=>v===null?null:v*100/Math.max(1,...histVal(hist,'charge1').filter(Number.isFinite))),color:C.menthe}],
      ['Réseau 24 h',reseau,'cumul',C.bleu,null]]
      .forEach((a,i)=>tuile(toile,32+i*254,y,242,126,a[0],a[1],a[2],a[3],a[4]));
    y+=142;
    toile.texte('Conteneurs · '+(data.docker?.actifs??'—')+' en cours · '+(data.docker?.enDefaut??'—')+' en défaut',32,y,17,C.blanc,{gras:true,max:490});
    toile.texte('Plex · 24 h',550,y,17,C.blanc,{gras:true});y+=28;
    const items=(data.docker?.conteneurs||[]).slice(0,5).map(c=>({nom:texteSain(String(c.nom||''),'Conteneur',24),memoire:num(c.memoire,0)})),maxMem=Math.max(1,...items.map(c=>c.memoire??0));
    items.forEach((c,i)=>{toile.texte(c.nom,44,y+i*28,12,C.blanc,{mono:true,max:190});toile.rond(240,y+i*28+3,200,12,5,C.trait);if(c.memoire!==null)toile.rond(240,y+i*28+3,200*c.memoire/maxMem,12,5,C.violet);toile.texte(formater(c.memoire,1)+' Mio',450,y+i*28,11,C.gris,{max:80});});
    if(!items.length)toile.texte('Mesures mémoire indisponibles',44,y,12,C.gris);
    if(data.plex){
      const p=data.plex,pm=num(p.minutes,0,1440);
      toile.texte(String(p.lectures??0)+' lectures',560,y,24,C.ambre,{gras:true});
      toile.texte(String(p.spectateurs??'—')+' spectateurs'+(pm===null?'':' · '+Math.floor(pm/60)+' h '+String(Math.floor(pm)%60).padStart(2,'0')),560,y+36,13,C.gris,{max:470});
      const total=(p.filmsSemaine||0)+(p.episodesSemaine||0)||1;
      toile.rond(560,y+66,460,12,6,C.trait);toile.rond(560,y+66,460*(p.filmsSemaine||0)/total,12,6,C.ambre);
      toile.rond(560+460*(p.filmsSemaine||0)/total,y+66,460*(p.episodesSemaine||0)/total,12,6,C.bleu);
    }else toile.texte('Activité indisponible',560,y,13,C.gris);
    y+=Math.max(items.length*28,82)+18;
  }
  if(synology){
    toile.texte('Disque le plus chaud · 24 h',32,y,18,C.blanc,{gras:true});
    dessinerCourbe(toile,{x:32,y:y+24,w:1016,h:260,series:[
      {values:hist.map(r=>{const v=nasDs.map(d=>num(r?.[d.cle])).filter(Number.isFinite);return v.length?Math.max(...v):null}),color:C.bleu},
      {values:hist.map(r=>{const v=nasDs.map(d=>num(r?.[d.cle])).filter(Number.isFinite);return v.length?Math.min(...v):null}),color:C.menthe},
    ],min:20,max:70,seuil:chaudDs?.seuil??null,labels:etiquettesHeures(heureBilan)});
    y+=310;
  }
  if(synology&&Number.isFinite(num(last.nas_volume,0,100))&&!volumes.length)volumes.push({nom:'Volume 1',pourcentage:last.nas_volume});
  if(volumes.length)y=stocker(toile,hist,'',volumes,y);
  if(!synology&&nasDs.length){
    y+=14;toile.texte('Températures Synology · 24 h',32,y,18,C.blanc,{gras:true});y+=24;
    dessinerCourbe(toile,{x:32,y,w:1016,h:190,series:[
      {values:hist.map(r=>{const v=nasDs.map(d=>num(r?.[d.cle])).filter(Number.isFinite);return v.length?Math.max(...v):null}),color:C.bleu},
      {values:hist.map(r=>{const v=nasDs.map(d=>num(r?.[d.cle])).filter(Number.isFinite);return v.length?Math.min(...v):null}),color:C.menthe},
    ],min:20,max:70,seuil:55,labels:etiquettesHeures(heureBilan)});
  }
  toile.texte(synology?'Sources · supervision · DSM · SMART':'Sources · supervision · SMART · Plex',32,toile.h/E-34,11,C.gris);
  toile.texte('heure de Paris',896,toile.h/E-34,11,C.gris,{max:120});
  return toile.png();
}

const ETATS_IMPRIMANTE = {printing:'En impression',preheating:'Préchauffage',paused:'En pause',finished:'Terminée',idle:'Au repos',
  stopped:'Arrêtée',error:'En erreur',unavailable:'Hors ligne'};
function duree(minutes){
  const m=num(minutes,0,100000);if(m===null)return '—';
  const r=Math.round(m);return r>=60?Math.floor(r/60)+' h '+String(r%60).padStart(2,'0'):r+' min';
}
function jourHeure(date){
  if(!Number.isFinite(date))return '—';
  return new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(date)).replace(',',' ·');
}

// Bilan de l’imprimante 3D : état, températures sur 24 h, dernières impressions et consommables de l’ACE 2 Pro.
function dessinerImprimante(data,{heureBilan=21}={}){
  const hist=Array.isArray(data.historique)?data.historique.slice(-288):[];
  const last=hist.filter(Boolean).at(-1)||{};
  const etat=Object.hasOwn(ETATS_IMPRIMANTE,data.etat)?data.etat:null;
  const impressions=(Array.isArray(data.impressions)?data.impressions:[]).filter(i=>Number.isFinite(i?.date))
    .sort((a,b)=>b.date-a.date).slice(0,5).map(i=>({date:i.date,ok:i.etat==='terminee',minutes:num(i.minutes,0,100000)}));
  const ace=data.ace&&typeof data.ace==='object'?data.ace:{};
  const humidite=num(ace.humidite??last.ace_humidite,0,100),tempAce=num(ace.temperature??last.ace_temperature,-40,150);
  const buse=num(last.kobra_buse,-40,500),plateau=num(last.kobra_plateau,-40,200);
  const surveiller=[];
  if(etat==='error')surveiller.push({niveau:'alerte',texte:'L’imprimante signale une erreur'});
  if(humidite!==null&&humidite>=50)surveiller.push({niveau:'attention',texte:'Humidité de l’ACE 2 Pro élevée · '+pct(humidite)});
  if(impressions[0]&&!impressions[0].ok)surveiller.push({niveau:'attention',texte:'Dernière impression arrêtée avant la fin'});
  const decal=panneauHauteur(surveiller)?panneauHauteur(surveiller)+14:0;
  const lignes=Math.max(1,impressions.length);
  const height=100+126+decal+32+ 20+260+ 30+lignes*36 + 30+3*36 + 110;
  const toile=new Toile(Math.min(MAX_HAUTEUR,height));
  for(let i=0;i<toile.p.length;i+=4){toile.p[i]=RGB.fond[0];toile.p[i+1]=RGB.fond[1];toile.p[i+2]=RGB.fond[2];toile.p[i+3]=255;}
  const niveau=surveiller.some(i=>i.niveau==='alerte')?'alerte':surveiller.length?'attention':'ok';
  entete(toile,{machine:'ANYCUBIC KOBRA S1',date:jourParis(data.date),heure:/^\d{2}:\d{2}$/.test(data.heure||'')?data.heure:null,
    moment:data.moment,heureBilan,accent:C.impression,niveau,
    texte:niveau==='ok'?'tout est normal':surveiller.length+' point'+(surveiller.length>1?'s':'')+' à surveiller'});
  const couleurEtat=etat==='error'?C.rouge:etat==='printing'?C.impression:etat==='unavailable'||etat===null?C.gris:C.bleu;
  const serie=(cle,max)=>histVal(hist,cle).map(v=>v===null?null:Math.min(100,Math.max(0,v*100/max)));
  const tuiles=[
    ['État',etat===null?'—':ETATS_IMPRIMANTE[etat],couleurEtat,Number.isFinite(data.avancement)&&etat==='printing'?num(data.avancement,0,100)+' % · reste '+duree(data.restant):'dernier relevé',
      etat==='printing'&&Number.isFinite(data.avancement)?{type:'barre',value:data.avancement/100}:null],
    ['Buse',buse===null?'—':formater(buse,0)+' °C',C.bleu,'dernier relevé',{type:'spark',values:serie('kobra_buse',260),color:C.bleu}],
    ['Plateau',plateau===null?'—':formater(plateau,0)+' °C',C.menthe,'dernier relevé',{type:'spark',values:serie('kobra_plateau',110),color:C.menthe}],
    ['Humidité ACE 2 Pro',humidite===null?'—':pct(humidite),humidite!==null&&humidite>=50?C.ambre:C.vert,'consommables au sec',humidite===null?null:{type:'barre',value:humidite/100}],
  ];
  tuiles.forEach(([t,v,c,sous,visuel],i)=>tuile(toile,32+i*258,100,242,126,t,v,sous,c,visuel));
  if(decal)panneauSurveiller(toile,244,surveiller);
  let y=258+decal;
  toile.texte('Températures · 24 h',32,y,20,C.blanc,{gras:true});y+=26;
  toile.texte('Buse en bleu · plateau en vert',32,y,11,C.gris);y+=14;
  dessinerCourbe(toile,{x:32,y,w:1016,h:230,series:[{values:histVal(hist,'kobra_buse'),color:C.bleu},{values:histVal(hist,'kobra_plateau'),color:C.menthe}],
    min:0,max:260,labels:etiquettesHeures(heureBilan)});
  y+=262;
  toile.texte('Dernières impressions',32,y,20,C.blanc,{gras:true});y+=34;
  if(!impressions.length){toile.rond(32,y,1016,30,8,C.panneau);toile.texte('Aucune impression terminée sur 24 h',46,y+8,13,C.gris);y+=36;}
  for(const [i,im] of impressions.entries()){
    toile.rond(32,y,1016,30,8,i%2?C.panneau2:C.panneau);
    toile.cercle(52,y+15,5,im.ok?C.vert:C.ambre);
    toile.texte(jourHeure(im.date),68,y+8,13,C.blanc,{mono:true,max:200});
    toile.texte(im.ok?'Terminée':'Arrêtée',290,y+8,13,im.ok?C.vert:C.ambre,{gras:true,max:120});
    toile.texte(duree(im.minutes),440,y+8,13,C.gris,{max:200});
    y+=36;
  }
  y+=12;toile.texte('Consommables · ACE 2 Pro',32,y,20,C.blanc,{gras:true});y+=34;
  const sechage=ace.sechage===true?'Séchage en cours':ace.sechage===false?'Séchage inactif':'Séchage inconnu';
  for(const [i,[nom,val,couleur,barre]] of [['Humidité',pct(humidite),humidite!==null&&humidite>=50?C.ambre:C.vert,humidite],
    ['Température',tempAce===null?'—':formater(tempAce,0)+' °C',C.bleu,tempAce===null?null:Math.min(100,tempAce*100/70)],['Séchage',sechage,ace.sechage===true?C.impression:C.gris,null]].entries()){
    toile.rond(32,y,1016,30,8,i%2?C.panneau2:C.panneau);
    toile.texte(nom,46,y+8,13,C.blanc,{gras:true,max:150});
    if(barre!==null){toile.rond(240,y+10,420,10,5,C.trait);toile.rond(240,y+10,420*barre/100,10,5,couleur);}
    toile.texte(val,700,y+8,13,couleur,{gras:true,max:300});
    y+=36;
  }
  toile.texte('Sources · imprimante · ACE 2 Pro',32,toile.h/E-34,11,C.gris);
  toile.texte('heure de Paris',896,toile.h/E-34,11,C.gris,{max:120});
  return toile.png();
}

// Produit le bilan complet, Synology ou imprimante 3D à partir des métriques disponibles.
export function rapportPngDonnees(data,variant='nexus'){
  if(variant==='alerte')return rapportAlertePng(data);
  const heureBilan=Number.isInteger(data.heureBilan)&&data.heureBilan>=0&&data.heureBilan<=23?data.heureBilan:21;
  if(variant==='anycubic')return dessinerImprimante(data,{heureBilan});
  return dessinerComplet(data,{synology:variant==='synology',heureBilan});
}

// Gabarit court pour une alerte, sans inventer les relevés manquants.
export function rapportAlertePng({titre='Vigilance',date=null,historique=[],serie='temperature',nom='Mesure',min=0,max=100,seuil=null}={}){
  const h=500,toile=new Toile(h);
  toile.rect(0,0,LARGEUR,h,C.fond);
  toile.rond(32,22,1016,64,14,C.panneau);
  toile.texte('Vigilance · '+texteSain(nom,'Mesure',36),52,38,22,C.blanc,{gras:true,max:700});
  toile.rond(835,32,181,40,20,C.rougeFond);toile.cercle(852,52,4,C.rouge);
  toile.texte('point à vérifier',864,43,12,C.rouge,{gras:true,max:140});
  toile.texte(texteSain(String(titre),'Vigilance',90),52,112,20,C.ambre,{gras:true,max:900});
  const courbe=histVal(historique,serie);
  dessinerCourbe(toile,{x:32,y:160,w:1016,h:284,series:[{values:courbe,color:C.bleu}],min,max,seuil});
  toile.texte('Source · supervision · heure de Paris',32,468,11,C.gris,{max:700});
  return toile.png();
}
