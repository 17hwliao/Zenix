const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const model=()=>import('../public/ui/appearance.js');
test('appearance settings whitelist values and preserve corrupt or failed storage',async()=>{
  const {defaults,parseAppearance,readAppearance,saveAppearance,appearanceKey}=await model();
  const data=new Map(),storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
  assert.equal(readAppearance(storage).value.style,'neon');
  assert.equal(readAppearance(storage).value.mode,'dark');
  for(const bad of [{version:2},{...defaults,style:'css-injection'},{...defaults,height:Infinity},{...defaults,radius:-1},{...defaults,frame:'true'}])assert.throws(()=>parseAppearance(bad));
  assert.equal(parseAppearance({...defaults,unknown:'ignored'}).unknown,undefined);
  saveAppearance({...defaults,style:'glass',radius:22},{storage});assert.equal(readAppearance(storage).value.radius,22);
  storage.setItem(appearanceKey,'{damaged');assert.match(readAppearance(storage).error,/默认/);
  assert.throws(()=>saveAppearance({...defaults,style:'paper'},{storage}));assert.equal(storage.getItem(appearanceKey),'{damaged');
  saveAppearance({...defaults},{storage,reset:true});assert.equal(readAppearance(storage).error,'');
  const prior=storage.getItem(appearanceKey);assert.throws(()=>saveAppearance({...defaults,style:'sharp'},{storage:{...storage,setItem(){throw Error('quota');}}}));assert.equal(storage.getItem(appearanceKey),prior);
  assert(readAppearance({getItem(){throw Error('denied');}}).error);
});
test('style presets determine presentation without reviving legacy designer fields',async()=>{
  const {applyAppearance,defaults,styleProfiles,styles}=await model();
  for(const style of styles){
    const properties=new Map(),root={dataset:{},style:{setProperty(name,value){properties.set(name,value);}}};
    applyAppearance(root,{...defaults,style,frame:!defaults.frame,button:'solid',buttonFrame:true,radius:24,stroke:3,depth:8,height:52});
    const profile=styleProfiles[style];
    assert.equal(root.dataset.bentoStyle,style);
    assert.equal(root.dataset.bentoBorder,profile.frame?'custom':'normal');
    assert.equal(root.dataset.buttonStyle,profile.button);
    assert.equal(root.dataset.buttonFrame,profile.buttonFrame?'custom':'normal');
    assert.equal(properties.get('--zx-button-radius'),`${profile.radius}px`);
    assert.equal(properties.get('--zx-button-stroke'),`${profile.stroke}px`);
    assert.equal(properties.get('--zx-button-depth'),`${profile.depth}px`);
    assert.equal(properties.get('--zx-button-height'),`${profile.height}px`);
  }
});
test('user-facing appearance settings do not expose design-system implementation controls',async()=>{
  const component=await fs.readFile(path.resolve(__dirname,'../src/features/themes/ApplicationStyleSettings.tsx'),'utf8');
  const css=await fs.readFile(path.resolve(__dirname,'../src/features/themes/application-style-settings.css'),'utf8');
  const native=await fs.readFile(path.resolve(__dirname,'../public/ui/native-appearance.js'),'utf8');
  const settingsSearch=await fs.readFile(path.resolve(__dirname,'../src/ui/SettingsSearch.tsx'),'utf8');
  const pcSettings=await fs.readFile(path.resolve(__dirname,'../src/ui/SettingsModal.tsx'),'utf8');
  const mobileSettings=await fs.readFile(path.resolve(__dirname,'../src/mobile/MobileSettings.tsx'),'utf8');
  assert.match(component,/界面外观/);
  assert.match(component,/明暗模式/);
  assert.match(component,/外观风格/);
  assert.match(component,/强调色/);
  assert.match(component,/页面切换动效/);
  for(const leaked of ['按钮设计','博客原版','LIVE PREVIEW','Chamfer','按钮切角外框','按压厚度','圆角 / 切角']){
    assert.equal(component.includes(leaked),false,`product UI must not expose ${leaked}`);
  }
  assert.doesNotMatch(component,/type="range"/);
  assert.doesNotMatch(component,/zx-button-sample|zx-button-sandbox|zx-style-ranges/);
  assert.doesNotMatch(css,/zx-button-sample|zx-button-sandbox|zx-style-ranges/);
  for(const leaked of ['按钮设计','博客原版','LIVE PREVIEW','圆角','描边','按压厚度','按钮高度'])assert.equal(native.includes(leaked),false,`remote product UI must not expose ${leaked}`);
  assert.match(settingsSearch,/界面外观/);
  for(const leaked of ['全局 Style','按钮圆角','按压厚度'])assert.equal(settingsSearch.includes(leaked),false,`settings search must not revive ${leaked}`);
  assert.match(mobileSettings,/\u754c\u9762\u5916\u89c2/);
  assert.match(mobileSettings,/target:'application-style'/);
  for(const source of [pcSettings,mobileSettings]){
    assert.doesNotMatch(source,/tokens|\u6570\u636e\u5951\u7ea6/u,'consumer settings must not expose implementation terminology');
  }
  assert.doesNotMatch(native,/>\s*(?:Default|Glass|Neon|Paper|Sharp)\s*</);
  assert.doesNotMatch(native,/open\.textContent\s*=\s*['"]Style/);
  assert.match(native,/data-appearance-key="mode"/);
  assert.match(native,/data-appearance-key="style"/);
  assert.match(native,/data-appearance-key="accent"/);
  assert.match(native,/data-appearance-key="motion"/);
  assert.match(native,/data-sound-key="enabled"/);
  assert.match(native,/data-sound-key="hover"/);
  assert.match(native,/addEventListener\('pointerover',hover/);
  assert.match(native,/pointerType==='touch'/);
  assert.doesNotMatch(native,/data-(?:appearance|key)="(?:button|radius|stroke|depth|height|frame|buttonFrame)"/);
  assert.match(css,/overflow-wrap:anywhere/);
});
test('actual React Style controls, cross-window settings, page palettes and contained character',{skip:process.platform!=='win32'},async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-style-')),{createServer}=await import('vite');
  const vite=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/desktop-navigation.html']},server:{middlewareMode:true,hmr:false,ws:false},logLevel:'error'}),http=require('node:http').createServer(vite.middlewares);
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await vite.close();await new Promise(resolve=>http.close(resolve));await fs.rm(folder,{recursive:true,force:true});});
  const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/desktop-navigation.html`};delete env.ELECTRON_RUN_AS_NODE;
  const {stdout,stderr}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronApplicationStyle.cjs')],{env,windowsHide:true,timeout:120000}).catch(e=>{throw Error(`${e.message}\n${e.stdout||''}\n${e.stderr||''}`);});assert.match(stdout,/APPLICATION_STYLE_PASS/,stderr);
});
