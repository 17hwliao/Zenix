const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{promisify}=require('node:util'),{execFile}=require('node:child_process');

test('search screen switches and repeat submissions isolate stale results',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-search-interaction-'));
  const output=path.resolve(__dirname,'../release/regression');
  const receipt=path.join(output,'roaming-search-interaction-20261206.json');
  const {createServer}=await import('vite');
  const http=require('node:http').createServer();
  const vite=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/music-search-interaction.html']},server:{middlewareMode:true,hmr:{server:http}},logLevel:'error'});
  http.on('request',vite.middlewares);
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  try{
    const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_RECEIPT:receipt,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/music-search-interaction.html`};
    delete env.ELECTRON_RUN_AS_NODE;
    const {stdout,stderr}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronMusicSearchInteraction.cjs')],{env,windowsHide:true,timeout:120000}).catch(error=>{throw Error(`${error.message}\n${error.stdout||''}\n${error.stderr||''}`);});
    assert.match(stdout,/MUSIC_SEARCH_INTERACTION_PASS/,stderr);
    const result=JSON.parse(await fs.readFile(receipt,'utf8'));
    assert.deepEqual(result.visible,['fresh-beta']);
    assert(result.cancelled.length>=3,'each screen leave or resubmit cancels its predecessor');
  }finally{
    await vite.close();await new Promise(resolve=>http.close(resolve));await fs.rm(folder,{recursive:true,force:true});
  }
});
