export type Quat = readonly [number, number, number, number];
export type Vec3 = {x:number; y:number; z:number};
export const IDENTITY_QUAT:Quat = [0,0,0,1];
export const BACK_QUAT:Quat = [0,1,0,0];

export function normalizeQuat(q:Quat):Quat {
  const n=Math.hypot(...q);
  return n>1e-12 && Number.isFinite(n) ? [q[0]/n,q[1]/n,q[2]/n,q[3]/n] : IDENTITY_QUAT;
}

export function multiplyQuat([x,y,z,w]:Quat,[i,j,k,r]:Quat):Quat {
  return [w*i+x*r+y*k-z*j, w*j+y*r+z*i-x*k, w*k+z*r+x*j-y*i, w*r-x*i-y*j-z*k];
}

export function fromAxisAngle(ax:number,ay:number,az:number,radians:number):Quat {
  const n=Math.hypot(ax,ay,az);
  if(!n || !Number.isFinite(n) || !Number.isFinite(radians))return IDENTITY_QUAT;
  const s=Math.sin(radians/2)/n;
  return [ax*s,ay*s,az*s,Math.cos(radians/2)];
}

export function slerpQuat(a:Quat,b:Quat,t:number):Quat {
  const u=normalizeQuat(a),v=normalizeQuat(b);
  const dot=u.reduce((sum,x,i)=>sum+x*v[i],0);
  // q and -q represent the same orientation. Follow the shorter arc.
  const angle=Math.acos(Math.min(1,Math.abs(dot)));
  const weight=(s:number)=>angle<1e-5?s:Math.sin(s*angle)/Math.sin(angle);
  const progress=Math.min(1,Math.max(0,t));
  const f=weight(1-progress),g=weight(progress)*(dot<0?-1:1);
  return normalizeQuat([f*u[0]+g*v[0],f*u[1]+g*v[1],f*u[2]+g*v[2],f*u[3]+g*v[3]]);
}

export function cardDragSensitivity(width:number,height:number){
  return Math.PI*1.45/Math.max(112,Math.min(width,height));
}

export function rotateByScreenDelta(q:Quat,dx:number,dy:number,radiansPerPx:number):Quat {
  // Left multiplication keeps both axes in screen space even on the reverse.
  const step=fromAxisAngle(-dy,dx,0,Math.hypot(dx,dy)*radiansPerPx);
  return normalizeQuat(multiplyQuat(step,q));
}

export function frontNormal([x,y,z,w]:Quat):Vec3 {
  return {x:2*(x*z+w*y),y:2*(y*z-w*x),z:1-2*(x*x+y*y)};
}

export function quatToMatrix3d(q:Quat){
  const [x,y,z,w]=q,n=frontNormal(q);
  return 'matrix3d('+[
    1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y),0,
    2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x),0,
    n.x,n.y,n.z,0,0,0,0,1,
  ].join(',')+')';
}

export const isBackFacing=(q:Quat)=>frontNormal(q).z<0;
export const isNeutralQuat=(q:Quat,cosThreshold=.99999)=>Math.abs(q[3])>=cosThreshold;

export function computeCardOpticalVars(q:Quat){
  const {x,y,z}=frontNormal(q);
  const fade=Math.min(1,Math.abs(z)*2.5);
  const depth=fade*fade*(3-2*fade);
  return {
    mx:28+26*x+22*x*x,my:20+20*y+26*y*y,
    bmx:50-45*x,bmy:45+43*y,
    vx:x*depth,vy:y*depth,edgeShade:1-Math.min(1,Math.abs(z)),
  };
}

export function stepAngularInertia(q:Quat,velX:number,velY:number,dtMs:number,radiansPerPx:number){
  // px/ms. Integrate the exponential exactly, including the partial final frame.
  const speed=Math.hypot(velX,velY),tau=165,stop=.00016/radiansPerPx;
  if(!(speed>stop) || !Number.isFinite(speed) || !(stop>0))return {q,velX:0,velY:0,active:false};
  const duration=tau*Math.log(speed/stop);
  const dt=Math.min(duration,Math.max(0,dtMs||0));
  const decay=Math.exp(-dt/tau),distance=tau*(1-decay),active=dt<duration;
  return {
    q:rotateByScreenDelta(q,velX*distance,velY*distance,radiansPerPx),
    velX:active?velX*decay:0,velY:active?velY*decay:0,active,
  };
}

// Keep the projected solid inside the original layout box even when a
// portrait card is rolled sideways. Use cached dimensions, never read layout per frame.
export function cardProjection(q:Quat,width:number,height:number){
  const [x,y,z,w]=q;
  const ax=1-2*(y*y+z*z),ay=2*(x*y+w*z),az=2*(x*z-w*y);
  const bx=2*(x*y-w*z),by=1-2*(x*x+z*z),bz=2*(y*z+w*x);
  const n=frontNormal(q),thickness=Math.min(10,Math.max(5,width*.028));
  let fit=1;
  if(width>0&&height>0){
    for(const a of [-width,width])for(const b of [-height,height])for(const c of [-thickness,thickness]){
      const depth=1-(a*az+b*bz+c*n.z)/(2*980);
      const extent=Math.max(Math.abs(a*ax+b*bx+c*n.x)/width,Math.abs(a*ay+b*by+c*n.y)/height);
      if(extent>0)fit=Math.min(fit,depth/extent);
    }
  }
  return {fit,az,bz};
}
