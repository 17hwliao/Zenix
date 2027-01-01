import {useSpaceSettings} from '../space/state';
import ZenbotCharacter, {useAssistantFigure} from './ZenbotCharacter';
import {type ZenbotScheme} from './zenbot-skin';

export default function SkinCharacter({state,motion:action,expression,direction,tilt,gaze,reduced=false,groundAligned=false,scheme,outfit}: {state:string;motion?:string;expression?:string;direction?:number;tilt?:number;gaze?:{x:number;y:number};reduced?:boolean;groundAligned?:boolean;scheme?:ZenbotScheme;outfit?:'default';invoke?:<T=unknown>(args:Record<string,unknown>)=>Promise<T>}) {
  useAssistantFigure();
  const motion = useSpaceSettings().motion;
  return <ZenbotCharacter state={state} scheme={scheme} outfit={outfit} motion={action} expression={expression} direction={direction} tilt={tilt} gaze={gaze} reduced={reduced||motion === 'reduced'} groundAligned={groundAligned}/>;
}
