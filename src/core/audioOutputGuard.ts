export interface AudioOutputDeviceSnapshot {deviceId:string;groupId?:string;label?:string}
const alias=(id:string)=>id==='default'||id==='communications';
export function snapshotPhysicalAudioOutputs(devices:ReadonlyArray<{kind:string;deviceId:string;groupId?:string;label?:string}>):Map<string,AudioOutputDeviceSnapshot>{
  const outputs=devices.filter(device=>device.kind==='audiooutput'&&device.deviceId);
  const physical=outputs.filter(device=>!alias(device.deviceId));
  return new Map((physical.length?physical:outputs).map(device=>[device.deviceId,{deviceId:device.deviceId,groupId:device.groupId,label:device.label}]));
}
export function detectRemovedAudioOutput(previous:ReadonlyMap<string,AudioOutputDeviceSnapshot>|null,current:ReadonlyMap<string,AudioOutputDeviceSnapshot>):{removed:boolean;removedIds:string[]}{
  if(!previous)return {removed:false,removedIds:[]};
  const removedIds=[...previous.keys()].filter(id=>!alias(id)&&!current.has(id));
  if(!removedIds.length&&[...previous.keys()].every(alias)&&[...current.keys()].every(alias)&&current.size<previous.size){
    const before=previous.get('default'),after=current.get('default');
    if(before&&(!after||before.groupId!==after.groupId||before.label!==after.label))removedIds.push('default');
  }
  return {removed:removedIds.length>0,removedIds};
}
