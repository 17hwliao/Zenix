const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);
app.disableHardwareAcceleration();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1000,height:900,webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});
 const links=[];
 win.webContents.setWindowOpenHandler(({url})=>{links.push(url);return {action:'deny'};});
 const run=code=>win.webContents.executeJavaScript(code,true);
 const wait=async code=>{for(let i=0;i<150;i++){if(await run(code))return;await sleep(20);}throw Error('UI wait: '+code);};
 const input=async(label,value)=>{await run(`(()=>{const e=document.querySelector('input[aria-label=${JSON.stringify(label)}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await sleep(30);};
 const click=async text=>{await run(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent===${JSON.stringify(text)}).click()`);await sleep(30);};
 await win.loadURL(process.env.ZENIX_TEST_UI_URL);
 await wait('!!window.remoteUiFixture && !document.querySelector("fieldset").disabled');
 assert.match(await run('document.body.textContent'),/本地音乐指令可用/);
 const press=async selector=>{await run(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(30);};
 const provider=async id=>press(`[data-provider="${id}"]`);
 const selected=()=>run('document.querySelector("[data-provider][aria-pressed=true]")?.dataset.provider');
 const fields=()=>run('["模型服务地址","模型名称"].map(label=>document.querySelector("input[aria-label="+label+"]").value)');
 const expected=[
  ['deepseek','https://api.deepseek.com/v1','deepseek-chat','https://platform.deepseek.com/api_keys'],
  ['qwen','https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus','https://bailian.console.aliyun.com/?apiKey=1#/api-key'],
  ['zhipu','https://open.bigmodel.cn/api/paas/v4','glm-4-flash','https://bigmodel.cn/usercenter/proj-mgmt/apikeys'],
  ['kimi','https://api.moonshot.cn/v1','moonshot-v1-8k','https://platform.moonshot.cn/console/api-keys'],
  ['doubao','https://ark.cn-beijing.volces.com/api/v3','doubao-1-5-pro-32k-250115','https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey'],
  ['siliconflow','https://api.siliconflow.cn/v1','Qwen/Qwen2.5-7B-Instruct','https://cloud.siliconflow.cn/account/ak'],
  ['hunyuan','https://api.hunyuan.cloud.tencent.com/v1','hunyuan-turbos-latest','https://console.cloud.tencent.com/hunyuan/api-key'],
  ['minimax','https://api.minimax.chat/v1','MiniMax-Text-01','https://platform.minimaxi.com/user-center/basic-information/interface-key'],
 ];
 const checkProviders=async mobile=>{
  for(const [id,endpoint,model,url] of expected){
   await provider(id);
   assert.equal(await selected(),id);
   assert.deepEqual(await fields(),[endpoint,model]);
   const alt=await run('document.querySelector(".remote-model-choices button:nth-child(2)").textContent');
   await press('.remote-model-choices button:nth-child(2)');
   assert.deepEqual(await fields(),[endpoint,alt]);
   await press(`[data-provider-key-link="${id}"]`);
   if(mobile){
    await wait(`window.sent.some(call=>call.payload.url===${JSON.stringify(url)})`);
    assert.deepEqual(await run('window.sent.at(-1)'),{action:'openExternalUrl',payload:{url}});
   }else assert.equal(links.at(-1),url);
  }
  assert.equal(await run('document.querySelector("input[type=checkbox]").checked'),false);
  assert.equal(await run('window.remoteUiFixture.calls.configure'),0);
  await provider('doubao');
  for(const width of mobile?[320,360,390,430]:[1000]){
   win.setContentSize(width,900);await sleep(100);
   const layout=await run(`(()=>{
    const root=document.querySelector('.remote-model-settings');
    const misses=[...root.querySelectorAll('button:not(:disabled)')].filter(b=>{
     b.scrollIntoView({block:'center',behavior:'instant'});
     const r=b.getBoundingClientRect();
     return r.left<0||r.right>innerWidth+1||r.height<44||b.scrollWidth>b.clientWidth+1||
      !b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }).map(b=>b.textContent);
    scrollTo(0,0);
    return {misses,overflow:document.documentElement.scrollWidth>innerWidth||root.scrollWidth>root.clientWidth+1};
   })()`);
   assert.deepEqual(layout,{misses:[],overflow:false},'model settings at '+width+': '+JSON.stringify(layout));
  }
 };
 await checkProviders(false);
 await input('模型 API Key','sk-fixture-private-never-render');
 await provider('qwen');
 assert.equal(await run('document.querySelector("input[type=password]").value'),'','discard a draft for a different service');
 const beforeCustom=await fields();
 await provider('custom');
 assert.deepEqual(await fields(),beforeCustom);
 assert.equal(await selected(),'custom');
 assert.equal(await run('!!document.querySelector("[data-provider-key-link]")'),false);
 await input('模型服务地址','https://api.deepseek.com/v1/chat/completions/');
 assert.equal(await selected(),'deepseek');
 await input('模型服务地址','https://api.deepseek.com.invalid/v1');
 assert.equal(await selected(),'custom');
 await run('document.querySelector("input[type=checkbox]").click()');
 await input('模型服务地址','https://model.example/v1');await input('模型名称','music-tool-model');await input('模型 API Key','sk-fixture-private-never-render');
 await click('保存配置');
 assert.equal(await run('window.remoteUiFixture.calls.configure'),1);
 assert.equal(await run('window.remoteUiFixture.calls.changed'),1);
 assert.equal(await run('window.remoteUiFixture.calls.keyMatches'),true);
 assert.equal(await run('document.querySelector("input[type=password]").value'),'','clear before native save completes');
 assert.equal(await run('document.body.textContent.includes("sk-fixture-private-never-render")'),false);
 assert.equal(await run('JSON.stringify({...localStorage}).includes("sk-fixture-private-never-render")'),false);
 await run('window.remoteUiFixture.saveDone()');await wait('document.body.textContent.includes("模型配置已保存")');
 assert.equal(await run('document.querySelector("input[type=password]").value'),'','native masks credentials, never repopulates');
 await input('模型服务地址','https://different.example/v1');await click('保存配置');
 assert.equal(await run('window.remoteUiFixture.calls.configure'),1,'new address cannot silently reuse saved key');
 assert.match(await run('document.querySelector("[role=alert]").textContent'),/地址已改变/);
 await run('document.querySelector("button[aria-label=关闭模型设置错误]").click()');await wait('!document.querySelector("[role=alert]")');
 await input('模型服务地址','https://model.example/v1');
 await click('测试连接');await wait('document.body.textContent.includes("取消测试")');
 await click('取消测试');assert.equal(await run('window.remoteUiFixture.calls.aborted'),true);
 await run('window.remoteUiFixture.testDone()');await sleep(40);
 assert.match(await run('document.querySelector(".remote-model-message").textContent'),/已取消/,'late result cannot replace cancellation');
 await click('测试连接');await run('window.remoteUiFixture.testFail()');await wait('!!document.querySelector("[role=alert]")');
 for(const width of [320,390,1000]){
  win.setContentSize(width,900);await sleep(60);
  assert.equal(await run('document.documentElement.scrollWidth>innerWidth'),false,'page overflow '+width);
  assert(await run('(()=>{const box=document.querySelector(".remote-model-error").getBoundingClientRect(),x=document.querySelector("button[aria-label=关闭模型设置错误]").getBoundingClientRect();return x.left>=box.left&&x.right<=box.right&&x.width>=36})()'),'dismiss remains in error box');
  assert(await run('Array.from(document.querySelectorAll(".remote-model-actions button")).every(e=>e.getBoundingClientRect().height>=44)'));
 }
 await run('document.querySelector("button[aria-label=关闭模型设置错误]").click()');await wait('!document.querySelector("[role=alert]")');
 await run('window.remoteUiFixture.setSaveMode(false,true)');await input('模型 API Key','sk-fixture-private-never-render');await click('保存配置');await wait('!!document.querySelector("[role=alert]")');
 assert.equal(await run('document.body.textContent.includes("sk-fixture-private-never-render")'),false,'failed save redacts echoed key');
 assert.equal(await run('document.querySelector("input[type=password]").value'),'');
 await run('document.querySelector("button[aria-label=关闭模型设置错误]").click()');
 await run('window.remoteUiFixture.snapshot({status:"awaiting_confirmation",message:"需要你的确认。",result:{status:"needs_input",message:"等待确认",data:{confirmed:true}},confirmation:{token:"fixed-plan-token",summary:"从歌单中移除两首歌",items:["红豆 — 王菲","传奇 — 王菲"],expiresAt:Date.now()+60000}})');
 await wait('!!document.querySelector(".assistant-confirm")');
 assert.equal(await run('window.remoteUiFixture.calls.confirm'),0,'model data cannot auto-confirm');
 assert.equal(await run('document.querySelectorAll(".assistant-plan li").length'),2);
 await run('(()=>{const e=document.querySelector(".assistant-confirm button");e.click();e.click()})()');await sleep(40);
 assert.equal(await run('window.remoteUiFixture.calls.confirm'),1,'same plan cannot double-submit');
 await run('window.remoteUiFixture.snapshot({busy:true});window.remoteUiFixture.hide()');await wait('!document.querySelector(".remote-session-content")');
 assert.equal(await run('window.remoteUiFixture.calls.cancel'),0,'closing view does not cancel work');
 await run('window.remoteUiFixture.confirmDone();window.remoteUiFixture.show()');await wait('!!document.querySelector(".remote-session-content")');
 await run('window.remoteUiFixture.snapshot({busy:false,status:"task_created",message:"缓存任务已建立，尚未完成。",confirmation:undefined,result:{status:"task_created",message:"缓存任务已建立"}})');await wait('document.querySelector(".remote-session-status").textContent==="后台任务已建立"');
 assert.notEqual(await run('document.querySelector(".remote-session-status").textContent'),'完成');
 await run('window.remoteUiFixture.snapshot({status:"needs_input",message:"请选择要播放的候选。",result:undefined,candidates:[{ref:"candidate-a",kind:"candidate",label:"红豆",description:"王菲 · 唱游"},{ref:"candidate-b",kind:"candidate",label:"红豆现场",description:"王菲 · 现场版"}]})');
 await wait('document.querySelectorAll(".remote-song-candidates button").length===2');
 assert.deepEqual(await run('window.remoteUiFixture.calls.choose'),[],'rendering candidate does not play it');
 await run('(()=>{const e=document.querySelector(".remote-song-candidates button");e.focus();e.click();e.click()})()');await sleep(40);
 assert.deepEqual(await run('window.remoteUiFixture.calls.choose'),['candidate-a']);
 await run('window.remoteUiFixture.chooseDone()');await sleep(30);
 await run('window.remoteUiFixture.snapshot({status:"unknown",message:"提交结果待核实，请勿重复操作。",candidates:[],result:{status:"unknown",message:"待核实",data:{items:["红豆 — 王菲"],detail:"第一行歌词\\n第二行歌词"}}})');
 await wait('!!document.querySelector(".assistant-results li")');
 assert.equal(await run('document.querySelector(".remote-session-status").textContent'),'结果待核实');
 assert.match(await run('document.querySelector(".assistant-lyrics").textContent'),/第二行歌词/);
 assert.equal(await run('window.remoteUiFixture.phase("cancelled")'),'idle');
 assert.equal(await run('window.remoteUiFixture.phase("completed")'),'success');
 await run('window.remoteUiFixture.snapshot({status:"completed",message:"已查询 1 首歌曲。",result:{status:"completed",message:"已查询 1 首歌曲。",data:{songs:[{ref:"private-ref",title:"红豆",artist:"王菲",album:"唱游",lyrics:"还没好好的感受"}],current:{title:"传奇",artist:"王菲"},playlists:[{label:"夜间",count:296}],tasks:[{name:"缓存夜间",status:"queued",total:296,complete:0}],seconds:125,plays:4,uniqueTracks:3}}})');
 await wait('!!document.querySelector("ul[aria-label=音乐资料]")');
 const structured=await run('document.querySelector("ul[aria-label=音乐资料]").textContent');
 assert.match(structured,/红豆 · 歌手：王菲 · 专辑：唱游/);assert.match(structured,/当前歌词：还没好好的感受/);assert.match(structured,/当前歌曲：传奇/);assert.match(structured,/夜间，296 首/);assert.match(structured,/排队中，已完成 0\/296/);assert.match(structured,/累计听歌 2 分 5 秒/);assert.doesNotMatch(structured,/private-ref/);
 await run('window.remoteUiFixture.snapshot({result:{status:"completed",message:"查询完成",data:{items:["旧检索结果"],detail:"旧歌词内容"}}})');await wait('!!document.querySelector(".assistant-lyrics")');
 assert.equal(await run('document.querySelectorAll(".assistant-results li").length'),1,'legacy list not duplicated by structured presenter');
 assert.equal(await run('document.querySelectorAll(".assistant-lyrics").length'),1);
 await win.loadURL(process.env.ZENIX_TEST_UI_URL+'?mobile=1');
 await wait('!!document.querySelector(".remote-model-settings.is-mobile")&&!document.querySelector("fieldset").disabled');
 assert.equal(await selected(),'deepseek','saved completion endpoint restores platform');
 assert.equal(await run('document.querySelector(".remote-model-choices button[aria-pressed=true]").textContent'),'deepseek-reasoner');
 await run(`window.androidBridge={};window.sent=[];
  window.Capacitor={PluginHeaders:[{name:'ZenixNative',methods:[{name:'invoke',rtype:'promise'}]}],
   nativePromise:async(plugin,method,call)=>{
    if(plugin!=='ZenixNative'||method!=='invoke')throw Error('wrong native route');
    window.sent.push(call);return {value:true};
   }};true`);
 await checkProviders(true);
 assert.equal(links.length,8,'Android does not open the page in a browser window inside the app');
 await click('保存配置');
 assert.equal(await run('window.remoteUiFixture.calls.configure'),0,'provider change requires a new key');
 assert.match(await run('document.querySelector(".remote-model-error").textContent'),/地址已改变/);
 await run('window.Capacitor.nativePromise=async()=>{throw Error("no browser")};true');
 await press('[data-provider-key-link=doubao]');
 await wait('!!document.querySelector(".remote-model-key-guide [role=alert]")');
 assert((await run('document.querySelector(".remote-model-key-guide [role=alert]").textContent')).includes(expected[4][3]));
 process.stdout.write('REMOTE_ASSISTANT_UI_PASS\n');app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
