import type {TrackView} from '../../ui/types';
import {trackCoverUrl} from '../../core/trackCover';
import {duration, type Habits} from './habitsAnalytics';
import type {Preferences} from './types';

export const options = {
  finish: {holo:'彩虹全息',pearl:'珠光母贝',silver:'月华秘银',gold:'耀目鎏金',gloss:'镜面高光',brushed:'拉丝金属',matte:'细腻柔砂',original:'原色清透'},
  effect: {none:'纯净',stardust:'碎钻星点',star_glint:'十字星芒',floating_bokeh:'漂浮光尘',light_embers:'光烬',prismatic_petals:'棱镜碎羽',cracked_ice:'冰晶折射',brushed_sheen:'放射光芒',gold_leaf:'悬浮金箔',water_ripple:'水波光纹'},
  border: {ornamental:'典雅细框','classic-gold':'双线金框',cyber:'赛博切角',none:'无边框'},
  theme: {cyan:'荧光青蓝',gold:'耀目鎏金',silver:'月华秘银',crimson:'炽烈绯红'},
  backStyle: {ambient:'漫透光影',minimal:'馆藏印鉴',obsidian:'黑曜鎏金',silhouette:'音轨图腾'},
  cardAspect: {auto:'自动','2:3':'2:3 竖卡','1:1':'1:1 方卡'},
  subjectSource: {current:'当前歌曲',favorite:'常听歌曲',art:'星轨唱片'},
  bgSource: {current:'歌曲封面',art:'流光渐变'},
} as const;
export const light = {cyan:'#87faff',gold:'#ffda81',silver:'#e6ecff',crimson:'#ff7087'};
export const controls = {
  subjectScale:['主体缩放',.5,2,.01,1],subjectX:['主体横移',-50,50,1,0],subjectY:['主体纵移',-50,50,1,0],subjectDepth:['悬浮景深',0,42,1,32],
  bgScale:['背景缩放',.6,2,.01,1],bgX:['背景横移',-50,50,1,0],bgY:['背景纵移',-50,50,1,0],bgBlur:['背景虚化',0,24,1,8],
  foilIntensity:['全息强度',0,100,1,60],holoDepth:['全息景深',0,100,1,65],diffraction:['光斑色散',0,100,1,58],
} as const;
export const fields = {title:'主标题',subtitle:'副标题',collection:'系列标',technique:'特性徽章',tagline:'卡面寄语',edition:'典藏编号'};
export type Choice = keyof typeof options;
export type Slider = keyof typeof controls;
export type Caption = keyof typeof fields;
export type PrismConfig = {[K in Choice]: keyof typeof options[K]} & Record<Slider,number> & Record<Caption,string> & {
  subjectImage:string; bgImage:string; bindMusicPersona:boolean;
};
export const defaults:PrismConfig = {
  finish:'holo',effect:'star_glint',border:'ornamental',theme:'cyan',backStyle:'ambient',cardAspect:'auto',
  subjectSource:'current',bgSource:'current',subjectImage:'',bgImage:'',bindMusicPersona:true,
  title:'',subtitle:'',collection:'ZENIX',technique:'',tagline:'',edition:'NO.001',
  ...Object.fromEntries(Object.entries(controls).map(([key,v])=>[key,v[4]])) as Record<Slider,number>,
};

export type MusicContext = {data:Habits;prefs:Preferences;track?:TrackView|null};
export function resolveCard(config:PrismConfig,{data,prefs,track}:MusicContext) {
  const favorite=data.tracks[0]?.track;
  const cover=trackCoverUrl(track || favorite) || '';
  const subject=config.subjectImage || (config.subjectSource==='art'?'':config.subjectSource==='favorite'?trackCoverUrl(favorite)||cover:cover);
  const bg=config.bgImage || (config.bgSource==='art'?'':cover);
  const captions=config.bindMusicPersona ? {
    title:data.name||track?.title||'',subtitle:data.subtitle,collection:'ZENIX · '+data.stats.to.slice(0,4),
    technique:data.stats.seconds?duration(data.stats.seconds):'每日 '+prefs.goal+' 分钟',
    tagline:prefs.signature,edition:config.edition,
  } : {};
  return {...config,...captions,subject,bg};
}
export type Card = ReturnType<typeof resolveCard>;

export const maxAssetLength=920000;
export async function compressAsset(file:File,subject:boolean) {
  if (!file.type.startsWith('image/') || file.size>20*1024*1024) throw Error('请选择 20 MB 以内的图片');
  const image=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,640/Math.max(image.width,image.height));
    const ctx=canvas.getContext('2d');
    if(!ctx) throw Error('无法处理图片');
    for(const scale of [1,.8,.6]){
      canvas.width=Math.max(1,Math.round(image.width*ratio*scale));
      canvas.height=Math.max(1,Math.round(image.height*ratio*scale));
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const uri=canvas.toDataURL(subject?'image/webp':'image/jpeg',.88);
      if(uri.startsWith('data:image/') && uri.length<=maxAssetLength)return uri;
    }
    throw Error('图片过大，请更换素材');
  } finally {image.close();}
}
