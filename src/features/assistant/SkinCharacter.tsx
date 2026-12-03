import {useSpaceSettings} from '../space/state';
import ZenbotCharacter, {useAssistantFigure} from './ZenbotCharacter';

export default function SkinCharacter({state,motion:action,expression,direction,reduced=false,groundAligned=false}: {state:string;motion?:string;expression?:string;direction?:number;reduced?:boolean;groundAligned?:boolean;invoke?:<T=unknown>(args:Record<string,unknown>)=>Promise<T>}) {
  const figure = useAssistantFigure();
  const motion = useSpaceSettings().motion;
  return <ZenbotCharacter state={state} figure={figure} motion={action} expression={expression} direction={direction} reduced={reduced||motion === 'reduced'} groundAligned={groundAligned}/>;
}
