/* Dedicated capture analysis: keep autocorrelation off the rendering thread. */
self.onmessage=({data})=>{
  const {samples,sampleRate,atMs}=data;
  let mean=0;for(const sample of samples)mean+=Number.isFinite(sample)?sample:0;mean/=samples.length;
  let squares=0;for(const sample of samples)squares+=(sample-mean)**2;
  const energy=Math.min(1,Math.sqrt(squares/samples.length));
  const finish=(midi=null,confidence=0)=>self.postMessage({atMs,midi,confidence,energy});
  if(energy<.012){finish();return;}
  const min=Math.max(2,Math.floor(sampleRate/2093.75)),max=Math.min(samples.length-2,Math.ceil(sampleRate/46.875)),correlations=[];
  let peak=0;
  for(let lag=min;lag<=max;lag++){
    let cross=0,leftEnergy=0,rightEnergy=0;
    for(let at=0;at<samples.length-lag;at++){
      const left=samples[at]-mean,right=samples[at+lag]-mean;cross+=left*right;leftEnergy+=left*left;rightEnergy+=right*right;}
    const score=leftEnergy>0&&rightEnergy>0?cross/Math.sqrt(leftEnergy*rightEnergy):0;
    correlations.push(score);peak=Math.max(peak,score);
  }
  if(peak<.58){finish(null,Math.max(0,peak));return;}
  let best=0;const threshold=Math.max(.58,peak*.9);
  for(let at=1;at<correlations.length-1;at++)if(correlations[at]>=threshold&&correlations[at]>=correlations[at-1]&&correlations[at]>=correlations[at+1]){best=at;break;}
  const before=correlations[Math.max(0,best-1)]??0,current=correlations[best]??0,next=correlations[Math.min(correlations.length-1,best+1)]??0;
  const curvature=before-2*current+next,adjustment=Math.abs(curvature)>1e-8?Math.max(-.5,Math.min(.5,.5*(before-next)/curvature)):0;
  const frequency=sampleRate/(min+best+adjustment),midi=69+12*Math.log2(frequency/440);
  finish(Number.isFinite(midi)&&frequency>=46.875&&frequency<=2093.75?midi:null,Math.max(0,Math.min(1,current)));
};
