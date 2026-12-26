const {app} = require('electron');
const assert = require('node:assert/strict');
app.setPath('userData', process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const {SourceManager} = require('../../electron/sources.cjs');
  const {SourceRunner} = require('../../electron/runtime/source-runner.cjs');
  const manager = new SourceManager(process.env.ZENIX_TEST_USER_DATA, () => {});
  const runner = new SourceRunner(manager, {id:'sandbox.fixture',kind:'zenix'});
  runner.acquire();
  try {
    await runner.start(`zenix.register({search:async (_payload, api)=>{
      const probes = [
        () => globalThis.constructor.constructor('return process')(),
        () => zenix.register.constructor('return process')(),
        () => api.request.constructor('return process')(),
        () => URL.constructor('return process')()
      ];
      return probes.map(probe=>{try{return typeof probe();}catch{return 'blocked';}});
    }, hang:()=>new Promise(()=>{})});`);
    const results = await runner.invoke('search', {});
    assert(results.every(value => value === 'blocked' || value === 'undefined'), JSON.stringify(results));
    const pending = runner.invoke('hang', {}).then(() => null, error => error);
    runner.destroy();
    assert(await pending instanceof Error);
    runner.release();
    assert.equal(runner.idleTimer, null);
    const lx = new SourceRunner(manager, {id:'lx.fixture',kind:'lx'});
    lx.acquire();
    try {
      await lx.start(`const {on,send,EVENT_NAMES,utils}=globalThis.lx;
        on(EVENT_NAMES.request,async()=>({hash:utils.crypto.md5('fixture'),
          text:utils.buffer.bufToString(await utils.zlib.inflate(await utils.zlib.deflate(utils.buffer.from('hello'))))}));
        send(EVENT_NAMES.inited,{sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['320k']}}});`);
      const value=await lx.invoke('resolvePlayback',{});
      assert.equal(value.hash,require('node:crypto').createHash('md5').update('fixture').digest('hex'));
      assert.equal(value.text,'hello');
      assert.equal(manager.zlibActive,0);
    } finally {lx.destroy();}
    console.log('SOURCE_SANDBOX_PASS');
  } finally { runner.destroy(); manager.close(); }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
