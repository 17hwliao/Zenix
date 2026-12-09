const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {estimateAudioDurationSeconds:estimate,assertFullAudioDuration}=require('../electron/runtime/audio-probe.cjs');
async function fixture(t){const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-duration-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));let n=0;return async bytes=>{const file=path.join(folder,String(n++));await fs.writeFile(file,bytes);return file;};}
function wav(seconds){const bytes=Buffer.alloc(44+Math.round(seconds*16000));bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);return bytes;}
function atom(type,payload,extended=false){const b=Buffer.alloc(extended?16:8);b.writeUInt32BE(extended?1:payload.length+8);b.write(type,4);if(extended)b.writeBigUInt64BE(BigInt(payload.length+16),8);return Buffer.concat([b,payload]);}
function mp4(seconds,version=0){const mvhd=Buffer.alloc(version?32:20);mvhd[0]=version;if(version){mvhd.writeUInt32BE(1000,20);mvhd.writeBigUInt64BE(BigInt(Math.round(seconds*1000)),24);}else{mvhd.writeUInt32BE(1000,12);mvhd.writeUInt32BE(Math.round(seconds*1000),16);}return Buffer.concat([atom('ftyp',Buffer.from('M4A     ')),atom('mdat',Buffer.alloc(256*1024),true),atom('moov',atom('mvhd',mvhd))]);}
function flac(seconds){const b=Buffer.alloc(42);b.write('fLaC');b[4]=128;b.writeUIntBE(34,5,3);const samples=Math.round(seconds*44100),packed=(BigInt(44100)<<44n)|(1n<<41n)|(15n<<36n)|BigInt(samples);b.writeBigUInt64BE(packed,18);return b;}
function mp3(frames=432,tag='',version=3,bitrateIndex=9){const rate=version===3?44100:22050,bitrate=version===3?128:80,length=Math.floor((version===3?144000:72000)*bitrate/rate);const frame=Buffer.alloc(length);frame[0]=255;frame[1]=version===3?251:243;frame[2]=bitrateIndex<<4;const b=Buffer.concat(Array.from({length:frames},()=>frame));const pos=version===3?36:21;if(tag==='Xing'||tag==='Info'){b.write(tag,pos);b.writeUInt32BE(3,pos+4);b.writeUInt32BE(frames,pos+8);b.writeUInt32BE(b.length,pos+12);}else if(tag==='VBRI'){b.write(tag,36);b.writeUInt32BE(b.length,46);b.writeUInt32BE(frames,50);}return b;}

test('duration reads M4A movie headers at EOF including 64-bit atoms and v1 duration',async t=>{
  const write=await fixture(t);for(const version of [0,1])assert.equal(await estimate(await write(mp4(11.28,version))),11.28);
  const malformed=mp4(120);malformed.writeUInt32BE(0xffffffff,0);assert.equal(await estimate(await write(malformed)),null);
});
test('duration reads FLAC streaminfo and PCM WAV and refuses malformed/truncated input',async t=>{
  const write=await fixture(t);assert.equal(await estimate(await write(flac(120))),120);assert.equal(await estimate(await write(wav(11.28))),11.28);
  const malformed=wav(11.28);malformed.writeUInt32LE(1,28);assert.equal(await estimate(await write(malformed)),null);
  assert.equal(await estimate(await write(wav(120).subarray(0,100))),null);
  assert.equal(await estimate(await write(flac(0))),null);
});
test('duration reads MP3 Xing, Info, VBRI and complete CBR frames, skipping ID3v2/footer and ID3v1',async t=>{
  const write=await fixture(t);for(const tag of ['','Xing','Info','VBRI']){const b=mp3(432,tag),expected=432*1152/44100;assert(Math.abs(await estimate(await write(b))-expected)<1e-9);}
  const id3=Buffer.alloc(20);id3.write('ID3');id3[3]=4;id3[5]=16;id3.write('3DI',10);const tail=Buffer.alloc(128);tail.write('TAG');
  assert(Math.abs(await estimate(await write(Buffer.concat([id3,mp3(),tail])))-432*1152/44100)<1e-9);
  const v2=mp3(432,'Xing',2,9);assert(Math.abs(await estimate(await write(v2))-432*576/22050)<1e-9);
  assert.equal(await estimate(await write(mp3().subarray(0,mp3().length-1))),null);
});
test('VBR without a seek header counts real frames rather than using the first bitrate',async t=>{
  const write=await fixture(t),low=Buffer.alloc(Math.floor(144000*32/44100)),high=Buffer.alloc(Math.floor(144000*320/44100));
  low.set([255,251,16,0]);high.set([255,251,224,0]);
  const b=Buffer.concat([...Array(100).fill(high),...Array(400).fill(low)]);
  assert(Math.abs(await estimate(await write(b))-500*1152/44100)<1e-9);
});
test('only reliably short audio with metadata of at least a minute is rejected; unknown formats remain allowed',async t=>{
  const write=await fixture(t),short=await write(wav(11.28)),unknown=await write(Buffer.from('ID3unknown metadata'));
  await assert.rejects(assertFullAudioDuration(short,180),/试听片段.*11\.3/);
  await assertFullAudioDuration(short,30);await assertFullAudioDuration(await write(wav(35)),60);
  await assertFullAudioDuration(await write(wav(120)),180);await assertFullAudioDuration(unknown,180);
  assert.equal(await estimate(unknown),null);assert.equal(await estimate(path.join(os.tmpdir(),'no-such-zenix-audio-file')),null);
});
module.exports={wav,mp4,flac,mp3};
