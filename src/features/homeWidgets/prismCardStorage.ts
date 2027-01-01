import {useEffect,useState} from 'react';
import {controls,defaults,fields,light,maxAssetLength,options,type Card,type Caption,type Choice,type PrismConfig,type Slider} from './prismCardTypes';
import type {Theme} from './types';

const key='zenix.prismCard.v1';
const themeMap={prism:'cyan',nebula:'crimson',obsidian:'gold',crystal:'silver'} as const;
function readCard(home:Theme):PrismConfig {
  const config={...defaults};
  try{
    const raw=JSON.parse(localStorage.getItem(key)||'{}') || {};
    for(const k of Object.keys(options) as Choice[]){
      if(typeof raw[k]==='string' && Object.hasOwn(options[k],raw[k])) Object.assign(config,{[k]:raw[k]});
    }
    for(const k of Object.keys(controls) as Slider[]){
      const [,min,max]=controls[k];
      if(Number.isFinite(raw[k]))config[k]=Math.min(max,Math.max(min,raw[k]));
    }
    for(const k of Object.keys(fields) as Caption[])if(typeof raw[k]==='string')config[k]=raw[k].slice(0,42);
    for(const k of ['subjectImage','bgImage'] as const){
      const v=raw[k];
      if(typeof v==='string' && v.length<=maxAssetLength && /^data:image\/(png|webp|jpeg);base64,[\w+/]+=*$/.test(v))config[k]=v;
    }
    if(typeof raw.bindMusicPersona==='boolean')config.bindMusicPersona=raw.bindMusicPersona;
    if(raw.homeTheme!==home && (!raw.theme || raw.homeTheme))config.theme=themeMap[home];
  }catch{/* Malformed or unavailable storage leaves a usable card. */}
  return config;
}

export function usePrismCard(theme:Theme){
  const [config,set]=useState(()=>readCard(theme));
  useEffect(()=>{
    const refresh=(event?:Event)=>{
      if(event instanceof StorageEvent && event.key && event.key!==key)return;
      set(readCard(theme));
    };
    refresh();
    window.addEventListener(key,refresh);
    window.addEventListener('storage',refresh);
    return ()=>{window.removeEventListener(key,refresh);window.removeEventListener('storage',refresh);};
  },[theme]);
  return config;
}
export function saveCard(config:PrismConfig,homeTheme:Theme){
  const raw=JSON.stringify({...config,homeTheme});
  if(raw.length>1900000)throw Error('素材占用过大，请换用较小的图片');
  try{localStorage.setItem(key,raw);}
  catch{throw Error('本地存储空间不足或不可用，请清理空间后重试');}
  window.dispatchEvent(new Event(key));
}

type Brush=CanvasRenderingContext2D;
export type Layer='sky'|'vinyl'|'foil'|'effect'|'frame'|'back';
const tau=2*Math.PI;
function stars(ctx:Brush,x:number,y:number,r:number){
  ctx.beginPath();ctx.moveTo(x,y-r);
  for(const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]])ctx.quadraticCurveTo(x,y,x+r*dx,y+r*dy);
  ctx.fill();
}
// A deterministic print in 1000-unit coordinates. Preview layers are cached
// separately so tilt only updates CSS transforms, never the canvas pixels.
export function paint(ctx:Brush,layer:Layer,h:number,c:Card){
  const tint=light[c.theme];
  let seed=193;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  const line=(x:number,y:number,u:number,v:number)=>{
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();
  };
  const ring=(x:number,y:number,r:number,ry=r,angle=0)=>{
    ctx.beginPath();ctx.ellipse(x,y,r,ry,angle,0,tau);ctx.stroke();
  };
  const wash=(colors:string[])=>{
    const g=ctx.createLinearGradient(0,0,1000,h*.47);
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
    ctx.fillStyle=g;ctx.fillRect(0,0,1000,h);
  };
  ctx.save();
  ctx.strokeStyle=tint;ctx.fillStyle=tint;ctx.lineWidth=3;
  if(layer==='sky'||layer==='back'){
    const back=layer==='back',dark=back&&c.backStyle==='obsidian';
    const accent=dark?'#ffda85':tint;
    wash(dark?['#24222c','#060814','#302732']:['#101833','#303968','#101329']);
    if(!back || c.backStyle==='ambient'){
      const g=ctx.createRadialGradient(300,h*.3,0,380,h*.4,720);
      g.addColorStop(0,tint);g.addColorStop(.5,tint+'55');g.addColorStop(1,'#8470ff00');
      ctx.fillStyle=g;ctx.fillRect(0,0,1000,h);
      ctx.strokeStyle=tint+'43';
      for(let i=0;i<28;i++)ring(500,h*.45,560+i*8,204+i*5,-.83);
    }
    if(back){
      ctx.strokeStyle=accent;ctx.fillStyle=accent;
      ctx.strokeRect(40,40,920,h-80);
      ctx.translate(500,h/2);
      if(c.backStyle==='silhouette'){
        for(let i=-24;i<=24;i++){const y=(.4+random())*(200-Math.abs(i)*7);ctx.fillRect(i*15,-y,8,2*y);}
      }else{
        if(dark)for(let i=0;i<24;i++){ctx.rotate(tau/24);ctx.strokeRect(-260,-260,520,520);}
        ring(0,0,148);ring(0,0,157);stars(ctx,0,0,114);
      }
      ctx.textAlign='center';ctx.font='bold 34px serif';ctx.fillText('Z  E  N  I  X',0,h*.38);
    }
  }else if(layer==='vinyl'){
    ctx.translate(500,500);
    ctx.fillStyle='#131934';ring(0,0,445);ctx.fill();
    ctx.strokeStyle=tint+'63';
    for(let i=162;i<443;i+=13)ring(0,0,i);
    ctx.fillStyle=tint;ring(0,0,150);ctx.fill();
    ctx.fillStyle='#121832';stars(ctx,0,0,107);
    ring(0,0,510,140,-.5);
  }else if(layer==='foil'){
    const white='#ffffff';
    switch(c.finish){
      case 'holo':wash(['#fd79b5','#58f7fc','#8b78ff','#ffbb74','#85ffce','#ad80ff']);break;
      case 'pearl':wash(['#ffc5e2',white,'#98edff','#ffd3c4','#b1fdea']);break;
      case 'silver':case 'gold':case 'brushed':{
        const ink=c.finish==='gold'?'#ffaf31':'#abbdca';
        wash([ink,white,'#18223b',ink,white,ink]);
        if(c.finish==='brushed'){
          ctx.strokeStyle='#ffffff80';ctx.lineWidth=1;
          for(let i=0;i<1300;i++){const y=random()*h;line(random()*800,y,1000,y);}
        }
        break;
      }
      case 'gloss':wash(['#fff0','#fff0',white,'#fff0','#fff0','#fff0']);break;
      case 'matte':
        ctx.fillStyle='#ffffffa0';
        for(let i=0;i<15000;i++)ctx.fillRect(random()*1000,random()*h,3,3);
    }
  }else if(layer==='effect' && c.effect!=='none'){
    for(let i=0;i<({stardust:215,star_glint:22,floating_bokeh:32,light_embers:72,prismatic_petals:32,cracked_ice:22,brushed_sheen:92,gold_leaf:54,water_ripple:13}[c.effect]);i++){
      const x=random()*1000,y=random()*h,r=random()*20+4;
      ctx.globalAlpha=.35+random()*.65;
      ctx.fillStyle=i%2?tint:'#fff';ctx.strokeStyle=tint;
      switch(c.effect){
        case 'stardust':case 'star_glint':stars(ctx,x,y,c.effect==='stardust'?r*.35:r*1.9);break;
        case 'floating_bokeh':case 'light_embers':{
          const glow=ctx.createRadialGradient(x,y,0,x,y,c.effect==='light_embers'?r:r*4);
          glow.addColorStop(0,c.effect==='light_embers'?'#ffb553':'#ffffff99');glow.addColorStop(1,'#fff0');
          ctx.fillStyle=glow;ctx.fillRect(x-r*4,y-r*4,r*8,r*8);break;
        }
        case 'gold_leaf':case 'prismatic_petals':
          ctx.save();ctx.translate(x,y);ctx.rotate(random()*tau);
          if(c.effect==='gold_leaf'){ctx.fillStyle='#ffde79';ctx.fillRect(0,0,r,r*.58);}
          else{ctx.fillStyle='hsl('+i*42+' 100% 78%)';ring(0,0,r*1.6,r*.32);ctx.fill();}
          ctx.restore();break;
        case 'cracked_ice':
          ctx.strokeStyle='#c6faff88';line(x,y,x+90,y-180);line(x,y,x-150,y+34);line(x,y,x+70,y+130);break;
        case 'brushed_sheen':line(500,h*.43,500+1060*Math.cos(i*2.4),h*.43+1060*Math.sin(i*2.4));break;
        case 'water_ripple':ring(500,h*.61,78*i+36,51*i+24,-.22);break;
      }
    }
  }else if(layer==='frame'&&c.border!=='none'){
    const gold=c.border==='classic-gold';
    ctx.strokeStyle=ctx.fillStyle=gold?'#ffdb85':tint;
    ctx.lineWidth=gold?7:3;
    for(let i=0;i<4;i++){
      ctx.save();ctx.translate(i%2?1000:0,i>1?h:0);ctx.scale(i%2?-1:1,i>1?-1:1);
      const d=c.border==='cyber'?92:54;
      line(30,d,d,30);line(d,30,501,30);line(30,d,30,h/2+1);
      if(c.border==='cyber'){ctx.lineWidth=13;line(48,110,110,48);line(110,48,230,48);}
      if(c.border==='ornamental'){stars(ctx,53,53,30);line(95,48,280,48);line(48,95,48,225);}
      ctx.restore();
    }
    if(gold){ctx.lineWidth=2;ctx.strokeRect(48,48,904,h-96);}
  }
  ctx.restore();
}

async function loadImage(url:string){
  if(!url)return null;
  const image=new Image();
  image.crossOrigin='anonymous';
  image.src=url;
  try{await image.decode();return image;}catch{return null;}
}

export async function exportPrism(c:Card,back:boolean,signal:AbortSignal){
  const canvas=document.createElement('canvas');
  canvas.width=1024;canvas.height=1536;
  const ctx=canvas.getContext('2d')!;
  ctx.scale(1.024,1.024);
  const h=c.cardAspect==='1:1'?1000:1500;
  ctx.translate(0,(1500-h)/2);
  ctx.beginPath();ctx.roundRect(0,0,1000,h,62);ctx.clip();
  const layer=(name:Layer)=>paint(ctx,name,h,c);
  let missing=false;
  if(back)layer('back');
  else{
    const [bg,subject]=await Promise.all([loadImage(c.bg),loadImage(c.subject)]);
    signal.throwIfAborted();
    missing=!!((c.bg&&!bg)||(c.subject&&!subject));
    layer('sky');
    ctx.save();
    ctx.translate(500+c.bgX*10,h*(.5+c.bgY/100));
    ctx.scale(c.bgScale,c.bgScale);
    if(bg){
      const k=Math.max(1000/bg.width,h/bg.height);
      ctx.filter='blur('+c.bgBlur*3+'px)';
      ctx.globalAlpha=.68;
      ctx.drawImage(bg,-bg.width*k/2,-bg.height*k/2,bg.width*k,bg.height*k);
    }else{
      ctx.translate(-500,-h/2);
      ctx.filter='blur('+c.bgBlur*3+'px)';
      layer('sky');
    }
    ctx.restore();
    ctx.save();
    ctx.translate(500+c.subjectX*10,h*(.43+c.subjectY/100));
    ctx.scale(c.subjectScale,c.subjectScale);
    if(subject){
      const art=!!c.subjectImage;
      const k=art?Math.min(900/subject.width,h*.84/subject.height):Math.max(602/subject.width,602/subject.height);
      if(!art){ctx.beginPath();ctx.arc(0,0,301,0,tau);ctx.clip();}
      ctx.drawImage(subject,-subject.width*k/2,-subject.height*k/2,subject.width*k,subject.height*k);
    }else{
      ctx.scale(.74,.74);ctx.translate(-500,-500);layer('vinyl');
    }
    ctx.restore();
    ctx.save();ctx.globalCompositeOperation='screen';
    ctx.globalAlpha=c.foilIntensity*.005;layer('foil');
    if(c.finish!=='original'){
      const shine=ctx.createRadialGradient(280,h*.2,0,280,h*.2,180+c.diffraction*4);
      shine.addColorStop(0,'white');shine.addColorStop(1,'#fff0');
      ctx.fillStyle=shine;ctx.fillRect(0,0,1000,h);
    }
    ctx.globalAlpha=c.foilIntensity*.01;layer('effect');
    ctx.restore();
    const shade=ctx.createLinearGradient(0,h*.55,0,h);
    shade.addColorStop(0,'#08112800');shade.addColorStop(1,'#081128dc');
    ctx.fillStyle=shade;ctx.fillRect(0,0,1000,h);
    layer('frame');
    ctx.shadowColor='#070923';ctx.shadowBlur=12;
    const label=(s:string,x:number,y:number,size:number,align:CanvasTextAlign='center',color='#fff')=>{
      if(!s.trim())return;
      ctx.textAlign=align;ctx.fillStyle=color;ctx.font='600 '+size+'px sans-serif';
      ctx.fillText(s,x,y,align==='center'?820:770);
    };
    label(c.collection,84,122,37,'left',light[c.theme]);
    label(c.edition,916,h-88,33,'right',light[c.theme]);
    let y=h-(c.edition?155:95);
    for(const [s,size] of [[c.tagline,36],[c.subtitle,38],[c.title,74],[c.technique,32]] as const){
      if(s.trim()){label(s,500,y,size);y-=size+20;}
    }
  }
  const url=canvas.toDataURL('image/png');
  const args={operation:'saveImage',base64:url.split(',')[1]};
  if(args.base64.length>6*1024*1024)throw Error('图片过大，请简化素材后导出');
  signal.throwIfAborted();
  const suffix=missing?'（部分封面不可用，已用星轨替代）':'';
  let saved;
  if(window.yzqxy?.companion)saved=await window.yzqxy.companion.invoke(args);
  else if('Capacitor' in window && (await import('../../mobile/native')).isNativeMobile){
    signal.throwIfAborted();
    saved=await (await import('../../mobile/native')).command('features',args);
  }else{
    const link=document.createElement('a');
    link.href=url;link.download='Zenix-Prism.png';link.click();
    return '已请求下载'+suffix;
  }
  return saved?'已保存闪卡'+suffix:'已取消保存';
}
