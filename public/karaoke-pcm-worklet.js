class KaraokePcmCapture extends AudioWorkletProcessor {
  constructor(){super();this.samples=new Float32Array(1024);this.used=0;this.start=0;}
  process(inputs){
    const input=inputs[0]?.[0];if(!input)return true;
    for(let i=0;i<input.length;i++){
      if(!this.used)this.start=currentTime+i/sampleRate;
      this.samples[this.used++]=input[i];
      if(this.used===this.samples.length){const samples=this.samples;this.port.postMessage({samples,start:this.start,rate:sampleRate},[samples.buffer]);this.samples=new Float32Array(1024);this.used=0;}
    }return true;
  }
}
registerProcessor('zenix-karaoke-pcm',KaraokePcmCapture);
