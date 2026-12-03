// Ce module est chargé uniquement dans le navigateur de recette local.
const position = (n) => n.getBoundingClientRect();
const visible = (n) => {
  const r=position(n), s=getComputedStyle(n);
  return r.width>0 && r.height>0 && r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<innerWidth &&
    s.visibility==='visible' && Number(s.opacity)>0;
};
const selecteur = (n) => n.localName + [...n.classList].slice(0,2).map((c) => '.'+c).join('');
const luminance = (couleur) => couleur.slice(0,3).map((v) => {
  const c=v/255;
  return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
}).reduce((n,v,i)=>n+v*[0.2126,0.7152,0.0722][i],0);
const ratio = (a,b) => (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
const cible = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab]';
const contexte = document.createElement('canvas').getContext('2d',{willReadFrequently:true});
function rgba(c) {
  contexte.clearRect(0,0,1,1);
  contexte.fillStyle=c;
  contexte.fillRect(0,0,1,1);
  return [...contexte.getImageData(0,0,1,1).data];
}
function racine() { return [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.querySelector('#reglages:not([hidden])') ?? document.body; }
export function mesurer() {
  const scope=racine(), anomalies=[];
  const ajouter=(type,n,mesure)=>anomalies.push({type,element:selecteur(n),mesure});
  if (document.documentElement.scrollWidth>innerWidth+1) ajouter('débordement page',document.body,document.documentElement.scrollWidth-innerWidth);
  if (scope!==document.body && scope.scrollWidth>scope.clientWidth+1) ajouter('débordement dialogue',scope,scope.scrollWidth-scope.clientWidth);
  for(const n of scope.querySelectorAll(cible)) if(visible(n) && !n.disabled) {
    const r=position(n);
    if(Math.min(r.width,r.height)<24) ajouter('cible < 24 px',n,Math.round(Math.min(r.width,r.height)));
    if(!n.textContent.trim() && !n.matches('input,select,textarea') && !n.hasAttribute('aria-label') && !n.hasAttribute('aria-labelledby') && !n.title)
      ajouter('nom accessible absent',n,null);
  }
  for(const n of scope.querySelectorAll('img:not([alt]):not([aria-hidden="true"])')) if(visible(n)) ajouter('alternative absente',n,null);
  for(const n of scope.querySelectorAll('[aria-labelledby]')) if(visible(n) && n.getAttribute('aria-labelledby').split(/\s+/).some((id)=>!document.getElementById(id))) ajouter('référence ARIA absente',n,null);
  const textes=[];
  const parcourir=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT);
  for(let t=parcourir.nextNode();t;t=parcourir.nextNode()) {
    const n=t.parentElement;
    if(!t.textContent.trim() || !n || !visible(n) || n.closest('script,style,svg,[aria-hidden="true"],[disabled]')) continue;
    const s=getComputedStyle(n);
    if(n.clientWidth && n.scrollWidth>n.clientWidth+2 && /^(hidden|clip)$/.test(s.overflowX) && s.textOverflow!=='ellipsis')
      ajouter('texte coupé',n,n.scrollWidth-n.clientWidth);
    const range=document.createRange(); range.selectNodeContents(t);
    for(const r of range.getClientRects()) {
      const x=Math.floor(Math.min(innerWidth-1,Math.max(0,r.left+r.width/2))), y=Math.floor(r.top+r.height/2);
      const dessus=document.elementFromPoint(x,y);
      if(y<0 || y>=innerHeight || !dessus || !n.contains(dessus)) continue;
      const taille=parseFloat(s.fontSize), gras=Number(s.fontWeight)>=700;
      textes.push({x,y,element:selecteur(n),avant:rgba(s.color),seuil:taille>=24 || gras&&taille>=18.67?3:4.5});
    }
  }
  return { anomalies, textes:textes.slice(0,350), styles:scope.querySelectorAll('[style]').length };
}

export async function mesurerContraste(image, textes) {
  const img=new Image(); img.src=image;
  await img.decode();
  const bitmap=await createImageBitmap(img);
  const canvas=document.createElement('canvas');
  canvas.width=bitmap.width; canvas.height=bitmap.height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bitmap,0,0); bitmap.close();
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  return textes.flatMap(({x,y,element,avant,seuil}) => {
    const i=(y*canvas.width+x)*4;
    const fond=[...pixels.subarray(i,i+3)];
    const opacity=avant[3]/255;
    const couleur=avant.slice(0,3).map((v,j)=>v*opacity+fond[j]*(1-opacity));
    const contraste=ratio(luminance(couleur),luminance(fond));
    return contraste<seuil ? [{type:'contraste à vérifier',element,mesure:Number(contraste.toFixed(2)),minimum:seuil}] : [];
  });
}
