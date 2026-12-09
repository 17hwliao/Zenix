const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {KaraokeSockets}=require('../../electron/runtime/karaoke-sockets.cjs');
const {KaraokeRoomTransport}=require('../../src/features/karaoke/lan/transport.ts');
let observer;
const sockets=new KaraokeSockets(event=>observer?.(event));
const transport=new KaraokeRoomTransport(process.argv.includes('--mobile'),{
  invoke:async args=>sockets.invoke(args),observe:async callback=>{observer=callback;return()=>{observer=undefined;};},
});
transport.subscribe(state=>process.send?.({state}));
process.on('message',async({id,action,args=[]})=>{
  try{const result=await transport[action](...args);process.send?.({id,result});}
  catch(error){process.send?.({id,error:error.message});}
});
process.on('disconnect',()=>{sockets.stop();process.exit(0);});
