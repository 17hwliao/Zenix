function audioPrefix(bytes){
  const b=Buffer.from(bytes),text=b.toString('utf8');
  return b.length>=4&&(text.startsWith('ID3')||text.startsWith('fLaC')||text.startsWith('OggS')||text.startsWith('#EXTM3U')||text.startsWith('RIFF')&&b.toString('ascii',8,12)==='WAVE'||b.toString('ascii',4,8)==='ftyp'||b[0]===255&&(b[1]&224)===224);
}
async function checkResponse(response,signal){
  if(!response.ok||!response.body)throw Error(`音频返回HTTP ${response.status}`);
  const reader=response.body.getReader();let bytes=Buffer.alloc(0);
  try{while(bytes.length<16){signal?.throwIfAborted();const row=await reader.read();if(row.done)break;bytes=Buffer.concat([bytes,Buffer.from(row.value).subarray(0,64)]);}if(!audioPrefix(bytes))throw Error('响应不是可识别的音频');}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
// Bounded container inspection. Unknown, fragmented, malformed or truncated
// formats return null: missing duration evidence must never reject good audio.
async function estimateAudioDurationSeconds(filePath){
  let handle;
  try{
    handle=await require('node:fs/promises').open(filePath,'r');
    const stat=await handle.stat(),size=stat.size;
    if(!stat.isFile()||size<12)return null;
    let block=Buffer.alloc(0),base=0,reads=0;
    const read=async(offset,length)=>{
      if(!Number.isSafeInteger(offset)||offset<0||length<0||offset+length>size)return null;
      if(offset<base||offset+length>base+block.length){
        if(++reads>2048)return null;
        base=offset;block=Buffer.alloc(Math.min(Math.max(128*1024,length),size-offset));
        const result=await handle.read(block,0,block.length,offset);block=block.subarray(0,result.bytesRead);
      }
      return offset+length<=base+block.length?block.subarray(offset-base,offset-base+length):null;
    };
    let offset=0,head=await read(0,12);
    if(head.toString('ascii',0,3)==='ID3'){
      if(head[3]<2||head[3]>4||[6,7,8,9].some(i=>head[i]&128))return null;
      offset=10+head[6]*2097152+head[7]*16384+head[8]*128+head[9]+(head[3]===4&&(head[5]&16)?10:0);
      head=await read(offset,12);if(!head)return null;
    }
    if(head.toString('ascii',0,4)==='fLaC'){
      const b=await read(offset+4,38);
      if(!b||(b[0]&127)!==0||b.readUIntBE(1,3)!==34)return null;
      const rate=b.readUInt32BE(14)>>>12,samples=(b[17]&15)*4294967296+b.readUInt32BE(18);
      return rate>0&&rate<=655350&&samples>0?samples/rate:null;
    }
    if(head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WAVE'){
      const end=offset+8+head.readUInt32LE(4);if(end>size)return null;
      let cursor=offset+12,rate=0,data=0;
      for(let n=0;cursor+8<=end&&n<256;n++){
        const b=await read(cursor,8);if(!b)return null;
        const type=b.toString('ascii',0,4),length=b.readUInt32LE(4),next=cursor+8+length;
        if(next>end)return null;
        if(type==='fmt '){
          const fmt=length>=16?await read(cursor+8,Math.min(length,40)):null;if(!fmt)return null;
          const format=fmt.readUInt16LE(0),channels=fmt.readUInt16LE(2),sampleRate=fmt.readUInt32LE(4),align=fmt.readUInt16LE(12),bits=fmt.readUInt16LE(14);
          if(![1,3].includes(format)||!channels||!sampleRate||!align||align!==channels*bits/8)return null;
          rate=fmt.readUInt32LE(8);if(rate!==sampleRate*align)return null;
        }else if(type==='data')data+=length;
        cursor=next+(length&1);
      }
      return cursor>=end&&rate>0&&data>0?data/rate:null;
    }
    if(['ftyp','moov'].includes(head.toString('ascii',4,8))){
      let boxes=0;
      const movie=async(start,end,depth)=>{
        for(let cursor=start;cursor+8<=end&&++boxes<=256;){
          let b=await read(cursor,8);if(!b)return null;
          const type=b.toString('ascii',4,8);let length=b.readUInt32BE(0),header=8;
          if(length===1){b=await read(cursor,16);if(!b)return null;length=Number(b.readBigUInt64BE(8));header=16;}
          if(length===0)length=end-cursor;
          if(!Number.isSafeInteger(length)||length<header||cursor+length>end)return null;
          if(type==='mvhd'){
            b=await read(cursor+header,Math.min(length-header,32));if(!b)return null;
            if(b[0]===0&&b.length>=20){const rate=b.readUInt32BE(12),duration=b.readUInt32BE(16);return rate&&duration&&duration!==0xffffffff?duration/rate:null;}
            if(b[0]===1&&b.length>=32){const rate=b.readUInt32BE(20),duration=b.readBigUInt64BE(24);return rate&&duration>0n&&duration<=BigInt(Number.MAX_SAFE_INTEGER)?Number(duration)/rate:null;}
            return null;
          }
          if(type==='moov'&&depth<2){const duration=await movie(cursor+header,cursor+length,depth+1);if(duration)return duration;}
          cursor+=length;
        }
        return null;
      };
      return await movie(offset,size,0);
    }
    // MPEG Layer III: validate consecutive frames, then use Xing/VBRI counts
    // or count complete frames (also safe for VBR without a seek header).
    const frame=b=>{
      if(!b||b[0]!==255||(b[1]&224)!==224||(b[1]&6)!==2)return null;
      const version=(b[1]>>3)&3,index=b[2]>>4,sample=(b[2]>>2)&3;
      if(version===1||!index||index===15||sample===3)return null;
      const rate=[44100,48000,32000][sample]/(version===3?1:version===2?2:4);
      const bitrate=(version===3?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[index];
      return {rate,version,mono:(b[3]>>6)===3,crc:!(b[1]&1),samples:version===3?1152:576,length:Math.floor((version===3?144000:72000)*bitrate/rate)+((b[2]>>1)&1)};
    };
    let end=size;
    const tail=size>=128?await read(size-128,3):null;if(tail?.toString('ascii')==='TAG')end-=128;
    let first;
    for(let n=0;n<65536&&offset+4<end;n++,offset++){
      const a=frame(await read(offset,4));if(!a)continue;
      const b=frame(await read(offset+a.length,4)),c=b&&frame(await read(offset+a.length+b.length,4));
      if(b&&c&&b.rate===a.rate&&c.rate===a.rate&&b.version===a.version&&c.version===a.version){first=a;break;}
    }
    if(!first)return null;
    const b=await read(offset,Math.min(first.length,end-offset));if(!b)return null;
    const side=first.version===3?(first.mono?17:32):(first.mono?9:17);
    for(const pos of [4+side,4+side+(first.crc?2:0)]){
      if(b.length<pos+12||!['Xing','Info'].includes(b.toString('ascii',pos,pos+4)))continue;
      const flags=b.readUInt32BE(pos+4),count=b.readUInt32BE(pos+8);
      if(flags&1&&count>0&&count!==0xffffffff){
        if(flags&2&&(b.length<pos+16||b.readUInt32BE(pos+12)>end-offset))return null;
        return count*first.samples/first.rate;
      }
    }
    if(b.length>=54&&b.toString('ascii',36,40)==='VBRI'){
      const count=b.readUInt32BE(50),bytes=b.readUInt32BE(46);
      if(count>0&&count!==0xffffffff&&bytes<=end-offset)return count*first.samples/first.rate;
      return null;
    }
    if(end-offset>64*1024*1024)return null;
    let frames=0,cursor=offset;
    while(cursor+4<=end&&frames<200000){
      const value=frame(await read(cursor,4));
      if(!value||value.rate!==first.rate||value.version!==first.version||cursor+value.length>end)return null;
      cursor+=value.length;frames++;
    }
    return cursor===end&&frames>=3?frames*first.samples/first.rate:null;
  }catch{return null;}
  finally{await handle?.close().catch(()=>{});}
}
async function assertFullAudioDuration(filePath,expectedDuration){
  const expected=Number(expectedDuration);if(!(expected>=60))return;
  const detected=await estimateAudioDurationSeconds(filePath);
  if(detected>0&&detected<Math.min(35,expected*.35))throw Object.assign(Error(`上游仅返回试听片段（约 ${detected.toFixed(1)} 秒），已跳过`),{code:'SHORT_AUDIO'});
}
module.exports={audioPrefix,checkResponse,estimateAudioDurationSeconds,assertFullAudioDuration};
