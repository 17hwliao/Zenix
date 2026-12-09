import {useEffect,useState} from 'react';

export const zenbotSchemes = [
  {id:'aurora',label:'原版（极光蓝）',accent:'#4D9CFF'},
  {id:'crimson',label:'绯红 Neon',accent:'#FF2E55'},
  {id:'claude',label:'赤陶',accent:'#D97757'},
  {id:'qwen',label:'紫韵',accent:'#7F69F0'},
  {id:'minimax',label:'玫红橙',accent:'#D92D7A'},
  {id:'harness',label:'暗夜纯黑',accent:'#555555'},
  {id:'chatgpt',label:'银白',accent:'#DDE2E8'},
] as const;
export type ZenbotScheme = typeof zenbotSchemes[number]['id'];
export const schemeKey='zenix.assistant.zenbot-scheme.v1';
export const outfitKey='zenix.assistant.zenbot-outfit.v1';
export function normalizeZenbotScheme(value:unknown):ZenbotScheme{return zenbotSchemes.some(s=>s.id===value)?value as ZenbotScheme:'aurora';}
export function readZenbotSkin(){try{return {scheme:normalizeZenbotScheme(localStorage.getItem(schemeKey)),outfit:'default' as const};}catch{return {scheme:'aurora' as const,outfit:'default' as const};}}
export function storeZenbotSkin(scheme:unknown,outfit:unknown='default'){
  localStorage.setItem('zenix.assistant.figure.v1','zenbot');
  localStorage.setItem(schemeKey,normalizeZenbotScheme(scheme));
  localStorage.setItem(outfitKey,outfit==='default'?outfit:'default');
  window.dispatchEvent(new Event('zenix-assistant-figure'));
}
export function useZenbotSkin(){
  const [skin,setSkin]=useState(readZenbotSkin);
  useEffect(()=>{const update=()=>setSkin(readZenbotSkin());window.addEventListener('zenix-assistant-figure',update);window.addEventListener('storage',update);return()=>{window.removeEventListener('zenix-assistant-figure',update);window.removeEventListener('storage',update);};},[]);
  return skin;
}
