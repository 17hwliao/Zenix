import {zenbotSchemes} from './zenbot-skin';
import type {CompanionControlDetail} from './app-companion';

export const characterExpressions = ['neutral','happy','wink','love','shy','surprised','angry','sad','sleepy','thinking','smug','pout','worried','determined','flustered','scared','excited','cry','confused'] as const;
export const characterMotions = ['stand','jump','hop','look','turn','nod','shake','spin','sit','walk','run','wave','bow','shiver','flap','peek','dance'] as const;
export type CharacterReaction = {id:string;expression:string;motion:string;expiresAt:number};
export const reactionSettingsKey = 'zenix.assistant.reactions.v1';
export function readReactionSettings(){try{const value=JSON.parse(localStorage.getItem(reactionSettingsKey)||'{}');return {model:value.model!==false,mouse:value.mouse!==false,duration:Math.max(1000,Math.min(6000,Number(value.duration)||2800))};}catch{return {model:true,mouse:true,duration:2800};}}
export function validReaction(value:unknown):value is CharacterReaction {const r=value as CharacterReaction;return !!r&&typeof r.id==='string'&&characterExpressions.includes(r.expression as never)&&characterMotions.includes(r.motion as never)&&Number.isFinite(r.expiresAt)&&r.expiresAt>Date.now()&&r.expiresAt<=Date.now()+6500;}
export function createCharacterReaction(expression:string,motion:string,duration=readReactionSettings().duration):CharacterReaction{return {id:crypto.randomUUID(),expression,motion,expiresAt:Date.now()+duration};}
export const characterModelInstruction='\n可以在回复最后附带一次人物表现标记 [[zenbot:表情:动作]]。表情只能选 '+characterExpressions.join(',')+'；动作只能选 '+characterMotions.join(',')+'。例如 [[zenbot:happy:wave]]。这只是人物动画，不能代替音乐工具或用户确认；不向用户解释标记。';

export const motionLabels = {
  stand:'站立', jump:'跳跃', hop:'轻跳', look:'张望', turn:'转身', nod:'点头', shake:'摇头', spin:'转圈',
  sit:'坐下', walk:'散步', run:'小跑', wave:'招手', bow:'鞠躬', shiver:'抖一抖', flap:'摆摆手', peek:'探头', dance:'跳舞',
} satisfies Record<typeof characterMotions[number],string>;
export const expressionLabels = {
  neutral:'平常', happy:'开心', wink:'眨眼', love:'喜欢', shy:'害羞', surprised:'惊讶', angry:'生气', sad:'难过',
  sleepy:'困困', thinking:'思考', smug:'得意', pout:'嘟嘴', worried:'担心', determined:'认真', flustered:'慌张',
  scared:'害怕', excited:'兴奋', cry:'哭泣', confused:'疑惑',
} satisfies Record<typeof characterExpressions[number],string>;
export const skinLabels = {aurora:'极光蓝', crimson:'绯红', claude:'赤陶', qwen:'紫韵', minimax:'玫红橙', harness:'暗夜纯黑', chatgpt:'银白'} satisfies Record<typeof zenbotSchemes[number]['id'],string>;

const name = (value:unknown) => typeof value==='string' ? value.trim().toLowerCase() : '';
export const companionScale = (scale:number) => Number.isFinite(scale) ? Math.max(.4,Math.min(1.4,Math.round(scale*100)/100)) : .7;

export function normalizeCompanionControl(input:unknown):CompanionControlDetail {
  const result:CompanionControlDetail={};
  if (!input || typeof input!=='object' || Array.isArray(input)) return result;
  const value=input as CompanionControlDetail;
  const action=name(value.action), expression=name(value.expression), skin=name(value.skin), peek=name(value.peek);
  if (Object.hasOwn(motionLabels,action)) result.action=action;
  if (Object.hasOwn(expressionLabels,expression)) result.expression=expression;
  if (Object.hasOwn(skinLabels,skin)) result.skin=skin;
  if (peek==='left'||peek==='right'||peek==='exit') result.peek=peek;
  if (Number.isFinite(value.scale)) result.scale=companionScale(value.scale!);
  else if (Number.isFinite(value.scaleDelta)) result.scaleDelta=value.scaleDelta;
  if (typeof value.roaming==='boolean') result.roaming=value.roaming;
  if (typeof value.hidden==='boolean') result.hidden=value.hidden;
  if (Number.isFinite(value.duration)) result.duration=Math.max(100,Math.min(6000,value.duration!));
  return result;
}

const metadata = /\[\[(zenbot|(?:pet_)?(?:action|expression|control))\s*:([^\]\r\n]*)\]\]/gi;
export function parseCharacterReply(text:string) {
  const detail:CompanionControlDetail={};
  const clean=text.replace(metadata, (_tag, key:string, raw:string)=>{
    if(raw.length>240) return '';
    const type=key.toLowerCase().replace(/^pet_/,'');
    const body=raw.trim().toLowerCase();
    if(type==='zenbot'){
      const [expression,action,...extra]=body.split(':');
      const next=normalizeCompanionControl({expression,action});
      if(!extra.length&&next.expression&&next.action) Object.assign(detail,next);
    } else if(type==='action'){
      const [action,extra]=body.split(/[,|]/);
      Object.assign(detail,normalizeCompanionControl({action,expression:extra?.match(/^\s*expression\s*:\s*(\w+)\s*$/)?.[1]}));
    } else if(type==='expression'){
      Object.assign(detail,normalizeCompanionControl({expression:body}));
    } else {
      for(const field of body.split(/[,|]/)){
        const match=field.trim().match(/^(skin|peek|scale|scaledelta|roaming|hidden|duration)\s*=\s*([\w.+-]+)$/);
        if(!match) continue;
        const [,k,v]=match;
        const value=k==='roaming'||k==='hidden' ? (v==='true'?true:v==='false'?false:undefined)
          : k==='skin'||k==='peek' ? v : Number(v);
        Object.assign(detail,normalizeCompanionControl({[k==='scaledelta'?'scaleDelta':k]:value}));
      }
    }
    return '';
  });
  const {action,expression,...control}=normalizeCompanionControl(detail);
  const reaction=action||expression ? createCharacterReaction(expression||'neutral',action||'stand',control.duration) : undefined;
  // Parsing a model reply must never write preferences or dispatch host commands.
  return {text:clean.trimEnd(),reaction,...(Object.keys(control).length?{control}:{})};
}

const prefixes=['zenbot','action','expression','control','pet_action','pet_expression','pet_control'].map(key=>'[['+key+':');
// Suppress both complete tags and partial prefixes during streaming.
export function visibleCharacterReply(text:string){
  const clean=text.replace(metadata,'');
  const start=clean.lastIndexOf('[[');
  if(start>=0){
    const tail=clean.slice(start).toLowerCase().replace(/\s+(:|$)/,'$1');
    if(prefixes.some(prefix=>tail.startsWith(prefix)||prefix.startsWith(tail))) return clean.slice(0,start);
  }
  return clean.endsWith('[')?clean.slice(0,-1):clean;
}
