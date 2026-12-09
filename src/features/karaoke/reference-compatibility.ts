import type {ReferencePackage} from './reference';

/** Transcoding changes byte hashes. Different source IDs require a bounded, whole-song melody/timing comparison. */
export function compatibleReference(expected:ReferencePackage,local:ReferencePackage):boolean {
  if(expected.contentSha256&&expected.contentSha256===local.contentSha256)return true;
  if(Math.abs(expected.durationMs-local.durationMs)>200||!expected.frames.length||!local.frames.length)return false;
  const groups=[[],[],[]] as number[][];let cursor=0;
  for(const frame of expected.frames){
    while(cursor+1<local.frames.length&&local.frames[cursor+1][0]<=frame[0])cursor++;
    let candidate=local.frames[cursor];const next=local.frames[cursor+1];
    if(next&&Math.abs(next[0]-frame[0])<Math.abs(candidate[0]-frame[0]))candidate=next;
    const part=Math.min(2,Math.floor(frame[0]/expected.durationMs*3));
    groups[part].push(Math.abs(candidate[0]-frame[0])<=40?Math.abs(candidate[1]-frame[1])*100:10000);
  }
  return groups.every(group=>{
    if(group.length<20)return false;group.sort((a,b)=>a-b);
    return group[Math.floor(group.length*.5)]<=35&&group[Math.floor(group.length*.95)]<=100;
  });
}
