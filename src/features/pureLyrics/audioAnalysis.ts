import type {RhythmAudioAnalysis, RhythmAudioOnset, RhythmSection} from './types';
import type {TrackView} from '../../ui/types';
import type {RhythmAnalysisProgress} from '../../mobile/native';

const FRAME = 40;
const unit = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000;
function percentile(values: number[], q: number) {
  const sorted = values.slice().sort((a,b) => a-b);
  return sorted[Math.floor((sorted.length-1)*q)] || 0;
}

// One-pole crossovers preserve filter history across frames. Accumulate powers,
// then use positive differences in band RMS to avoid triggering on releases.
function meter(rate: number) {
  const size = Math.max(1, Math.round(rate * FRAME / 1000));
  const slow = 1 - Math.exp(-2*Math.PI*180/rate), fast = 1 - Math.exp(-2*Math.PI*2400/rate);
  let bass = 0, body = 0, previous = [0,0,0];
  const rms: number[] = [], flux: number[] = [], bands: RhythmAudioOnset['band'][] = [];
  function add(samples: Float32Array, start: number, channels?: Float32Array[]) {
    const end = Math.min(samples.length, start + size);
    let power = 0, low = 0, mid = 0, high = 0;
    for (let i = start; i < end; i++) {
      let x = samples[i];
      if (channels && channels.length > 1) {
        for (let c = 1; c < channels.length; c++) x += channels[c][i];
        x /= channels.length;
      }
      bass += slow * (x-bass);
      body += fast * (x-body);
      power += x*x;
      low += bass*bass;
      mid += (body-bass)**2;
      high += (x-body)**2;
    }
    const n = end-start;
    rms.push(Math.sqrt(power/n));
    const current = [low,mid,high].map(v=>Math.sqrt(v/n));
    const [l,m,h] = current.map((v,i)=>Math.max(0,v-previous[i]));
    previous = current;
    flux.push(l + m + 1.4*h);
    bands.push(l >= m && l >= h ? 'low' : h > m ? 'high' : 'mid');
  }
  return {size, add, finish: (durationMs: number) => summarize(rms, flux, bands, durationMs)};
}

export function analyzePcmFrames(samples: Float32Array, sampleRate: number, durationMs?: number): RhythmAudioAnalysis {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw Error('无效采样率');
  const frames = meter(sampleRate);
  for (let i = 0; i < samples.length; i += frames.size) frames.add(samples,i);
  return frames.finish(Math.round(durationMs ?? samples.length * 1000 / sampleRate));
}

// Correlate weighted onset pairs against candidate beat periods, allowing one
// frame of quantization error and a smaller contribution at double the lag.
function tempo(peaks: RhythmAudioOnset[]) {
  const pairs = new Float64Array(42);
  for (let i=0; i<peaks.length; i++) {
    for (let j=i+1; j<peaks.length; j++) {
      const lag = (peaks[j].timeMs-peaks[i].timeMs)/FRAME;
      if (lag >= pairs.length) break;
      pairs[lag] += peaks[i].strength*peaks[j].strength;
    }
  }
  let bpm=120, best=0;
  for (let b=75; b<=185; b++) {
    const period = 60000/(b*FRAME);
    let score=0;
    for (let lag=1; lag<pairs.length; lag++)
      score += pairs[lag]*(Math.exp(-((lag-period)**2)) + 0.45*Math.exp(-((lag-2*period)**2)));
    if (score>best) {best=score; bpm=b;}
  }
  return bpm;
}

function summarize(rms: number[], flux: number[], bands: RhythmAudioOnset['band'][], durationMs: number): RhythmAudioAnalysis {
  const sums = [0];
  for (const x of rms) sums.push(sums.at(-1)! + x*x);
  const envelope: number[] = [];
  for (let i=0; i<rms.length; i+=25) {
    const a=Math.max(0,i-37), b=Math.min(rms.length,i+63);
    envelope.push(Math.sqrt(Math.max(0,sums[b]-sums[a])/(b-a)));
  }
  const floor = percentile(envelope,.1), ceiling = percentile(envelope,.95);
  const scale = Math.max(1e-6,ceiling-floor,ceiling*.25);
  const levels = envelope.map(x=>unit(.18 + .76*(x-floor)/scale));
  const peak = Math.max(.56,percentile(levels,.72));
  const sections: RhythmSection[] = [];
  levels.forEach((energy,i)=>{
    if (i*1000>=durationMs) return;
    const chorus = energy>=.68 || (energy>=peak && (levels[i-1]>=peak || levels[i+1]>=peak));
    const speedMultiplier = chorus ? 1.24+.14*unit((energy-.56)/.44) :
      energy<.38 ? .84+.1*energy/.38 : .96+.1*(energy-.38)/.3;
    sections.push({startMs:i*1000,endMs:Math.min(durationMs,(i+1)*1000),energy,chorus,
      speedMultiplier:Math.round(speedMultiplier*1000)/1000});
  });
  if (sections.length) sections.at(-1)!.endMs=durationMs;
  const rmsScale = Math.max(1e-6,percentile(rms,.98));
  const energy = rms.map(x=>unit(x/rmsScale));
  const reference = Math.max(.00001,percentile(flux,.98));
  const onsets: RhythmAudioOnset[] = [];
  for (let i=0; i<flux.length && i*FRAME<durationMs; i++) {
    const f=flux[i];
    if (f<=.00001 || f<=(flux[i-1]||0) || f<(flux[i+1]||0)) continue;
    let avg=0;
    const a=Math.max(0,i-12), b=Math.min(flux.length,i+13);
    for (let j=a; j<b; j++) avg+=flux[j];
    if (f < 1.55*avg/(b-a) + .012*reference) continue;
    const strength=unit(f/reference);
    onsets.push({timeMs:i*FRAME, strength, energy:energy[i], band:bands[i], accent:strength>=.8});
  }
  return {version:1,durationMs,bpm:tempo(onsets),frameMs:FRAME,energy,onsets,sections};
}

export type AnalysisStage = RhythmAnalysisProgress['stage'];
type Progress = (stage: AnalysisStage, percent: number)=>void;

export async function analyzeTrack(track: TrackView, mobile: boolean, url: string, force: boolean,
  signal: AbortSignal, progress: Progress): Promise<RhythmAudioAnalysis> {
  progress('caching',0);
  if (mobile) {
    const native = await import('../../mobile/native');
    if (!native.isAndroid) throw Error('当前设备未启用音频分析');
    const requestId = crypto.randomUUID();
    const listener = await native.observeRhythmAnalysis(event=>{
      if (!signal.aborted && event.requestId===requestId) progress(event.stage,event.progress);
    });
    const cancel = ()=>void native.command('rhythmAnalysis',{operation:'cancel',requestId}).catch(()=>{});
    try {
      signal.throwIfAborted();
      signal.addEventListener('abort',cancel,{once:true});
      return await native.command<RhythmAudioAnalysis>('rhythmAnalysis',{operation:'analyze',track,requestId,force});
    } finally {
      signal.removeEventListener('abort',cancel);
      void listener.remove().catch(()=>{});
    }
  }
  if (!url || track.duration>1800) throw Error('音源暂不可分析');
  const response = await fetch(url,{signal});
  if (!response.ok) throw Error('无法读取音源');
  const limit=200*1024*1024, size=Number(response.headers.get('Content-Length'));
  if (size>limit) {await response.body?.cancel(); throw Error('音频过大');}
  const reader=response.body?.getReader();
  const chunks: ArrayBuffer[]=[];
  let count=0, reported=0;
  if (reader) {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      count+=value.length;
      if (count>limit) {await reader.cancel(); throw Error('音频过大');}
      chunks.push(value.slice().buffer);
      const percent=size ? Math.min(48,Math.floor(48*count/size)) : Math.floor(48*count/(count+4000000));
      if (percent>reported) progress('caching',reported=percent);
    }
  }
  progress('decoding',50);
  const bytes=reader ? await new Blob(chunks).arrayBuffer() : await response.arrayBuffer();
  chunks.length=0;
  signal.throwIfAborted();
  const context=new AudioContext({sampleRate:22050});
  try {
    const audio=await context.decodeAudioData(bytes);
    const frames=meter(audio.sampleRate);
    const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i));
    for (let i=0; i<audio.length; i+=frames.size) {
      if (i%(frames.size*400)===0) {
        signal.throwIfAborted();
        progress('analyzing',70+Math.floor(28*i/audio.length));
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      frames.add(channels[0],i,channels);
    }
    return frames.finish(Math.round(audio.duration*1000));
  } finally {
    void context.close().catch(()=>{});
  }
}
