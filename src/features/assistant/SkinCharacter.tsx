import {useSpaceSettings} from '../space/state';
import ZenbotCharacter, {useAssistantFigure} from './ZenbotCharacter';
import {type ZenbotScheme} from './zenbot-skin';

export default function SkinCharacter({state,motion:action,expression,direction,reduced=false,groundAligned=false,scheme,outfit}: {state:string;motion?:string;expression?:string;direction?:number;reduced?:boolean;groundAligned?:boolean;scheme?:ZenbotScheme;outfit?:'default';invoke?:<T=unknown>(args:Record<string,unknown>)=>Promise<T>}) {
  useAssistantFigure();
  const motion = useSpaceSettings().motion;
  return <ZenbotCharacter state={state} scheme={scheme} outfit={outfit} motion={action} expression={expression} direction={direction} reduced={reduced||motion === 'reduced'} groundAligned={groundAligned}/>;
}
