const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
function checkKaraokeRuntime(){
  const checked=[];
  for(const directory of ['karaoke-models','karaoke-asr']){
    const folder=path.join(root,'android/app/src/main/assets/zenix',directory);
    const manifest=fs.readFileSync(path.join(folder,'sha256.properties'),'utf8');
    for(const line of manifest.trim().split(/\r?\n/)){
      const match=/^([\w.-]+)=([a-f0-9]{64})$/.exec(line);if(!match)throw Error('Invalid karaoke model manifest');
      const file=path.join(folder,match[1]),hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      if(hash!==match[2])throw Error('Karaoke model missing or corrupt: '+match[1]);checked.push(match[1]);
    }
  }
  const aar=path.join(root,'android/app/libs/sherpa-onnx-2.0.3.aar');
  if(crypto.createHash('sha256').update(fs.readFileSync(aar)).digest('hex')!=='4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50')throw Error('Karaoke native recognizer missing or corrupt');
  if(process.platform==='win32'&&!fs.existsSync(require('ffmpeg-static')))throw Error('Karaoke FFmpeg runtime missing');
  return checked;
}
module.exports={checkKaraokeRuntime};
if(require.main===module)console.log('KARAOKE_RUNTIME_ASSETS_PASS',checkKaraokeRuntime().length,'models/token files and native AAR verified');
