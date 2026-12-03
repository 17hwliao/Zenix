const {app, BrowserWindow} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.env.ZENIX_TEST_PACKAGE || !process.env.ZENIX_TEST_USER_DATA) throw Error('Packaged smoke test requires isolated paths');
const profile = process.env.ZENIX_TEST_USER_DATA;
fs.mkdirSync(path.join(profile, 'client'), {recursive: true});
app.setPath('appData', profile);
app.setPath('userData', path.join(profile, 'client'));
app.setName('Zenix Zenbot Package Check');
const errors = [];
app.on('web-contents-created', (_event, contents) => {
  contents.setAudioMuted(true);
  contents.on('render-process-gone', (_event, details) => errors.push(details.reason));
  contents.on('console-message', details => {if (details.level === 'error' && !/Failed to load resource|net::ERR/.test(details.message)) errors.push(details.message);});
});
require(path.join(process.env.ZENIX_TEST_PACKAGE, 'resources/app.asar/electron/main.cjs'));

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(check) {
  const end = Date.now() + 30000;
  while (Date.now() < end) {const result = await check(); if (result) return result; await pause(50);}
  throw Error('Packaged entry timed out\n' + errors.join('\n'));
}

app.whenReady().then(async () => {
  const host = await wait(() => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/dist/index.html')));
  await wait(() => host.webContents.executeJavaScript('!!window.yzqxy?.assistantModel'));
  host.setContentSize(1440, 960);
  fs.mkdirSync(path.resolve('release/native-destinations'), {recursive: true});
  await wait(() => host.webContents.executeJavaScript('!!document.querySelector("[data-destination=tasks]")'));
  await wait(() => host.webContents.executeJavaScript('!document.querySelector(".zenix-intro")'));
  await host.webContents.executeJavaScript('document.querySelector(".zenix-onboarding-skip")?.click()');
  await wait(() => host.webContents.executeJavaScript('!document.querySelector(".zenix-onboarding")'));
  await host.webContents.executeJavaScript('document.querySelector("[data-destination=settings]").click()');
  await wait(() => host.webContents.executeJavaScript('!!document.querySelector(".yz-settings-redesign")'));
  assert.equal(await host.webContents.executeJavaScript('getComputedStyle(document.querySelector(".yz-settings-category-tabs")).backgroundColor'), 'rgb(7, 12, 21)', 'settings sidebar uses the default Neon palette');
  await wait(() => host.webContents.executeJavaScript('getComputedStyle(document.querySelector(".yz-settings-layer")).opacity==="1"'));
  await pause(100); await host.webContents.capturePage().then(image => fs.writeFileSync(path.resolve('release/native-destinations/ui-migration-settings.png'), image.toPNG()));
  await host.webContents.executeJavaScript('document.querySelector("[aria-label=关闭设置]").click()');
  await wait(() => host.webContents.executeJavaScript('!document.querySelector(".yz-settings-redesign")'));
  await host.webContents.executeJavaScript('window.dispatchEvent(new Event("zenix-open-search"))');
  await wait(() => host.webContents.executeJavaScript('!!document.querySelector(".yz-search-overlay")'));
  assert.equal(await host.webContents.executeJavaScript('getComputedStyle(document.querySelector(".yz-search-overlay")).backgroundColor'), 'rgb(7, 12, 21)', 'search uses the default Neon palette');
  await pause(250); await host.webContents.capturePage().then(image => fs.writeFileSync(path.resolve('release/native-destinations/ui-migration-search.png'), image.toPNG()));
  await host.webContents.executeJavaScript('document.querySelector(".yz-search-close").click()');
  await wait(() => host.webContents.executeJavaScript('!document.querySelector(".yz-search-overlay")'));
  for (const [destination, selector] of [['liked', '.zenix-manager'], ['playlists', '.zenix-manager'], ['history', '.zenix-manager'], ['library', '.zenix-local-library'], ['tasks', '.zenix-offline-tasks'], ['connections', '.zenix-connections'], ['assistant', '.zenix-assistant-panel'], ['karaoke', '.zenix-karaoke-modes']]) {
    await host.webContents.executeJavaScript(`(()=>{const button=document.querySelector('[data-destination=${destination}]');button.scrollIntoView({block:'nearest'});button.click();})()`);
    await wait(() => host.webContents.executeJavaScript(`!!document.querySelector('${selector}')`));
    assert.equal(await host.webContents.executeJavaScript('document.querySelectorAll(".zenix-feature-backdrop,.zenix-manager[aria-modal=true]").length'), 0, 'packaged desktop navigation keeps the native page shell');
    assert.equal(await host.webContents.executeJavaScript(`document.querySelector('[data-destination=${destination}]').getAttribute('aria-current')`), 'page');
    const reach = await host.webContents.executeJavaScript(`(()=>{const button=document.querySelector('[data-destination=${destination}]'),r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {reachable:hit?.closest('button')===button,rect:r.toJSON(),hit:hit?.outerHTML?.slice(0,300)};})()`);
    if (!reach.reachable) await host.webContents.capturePage().then(image => fs.writeFileSync(path.resolve('release/native-destinations/packaged-blocked.png'), image.toPNG()));
    assert.equal(reach.reachable, true, 'packaged sidebar is actually reachable after startup ' + destination + ' ' + JSON.stringify(reach));
    if (['tasks', 'connections', 'assistant'].includes(destination)) {
      await wait(() => host.webContents.executeJavaScript('Array.from(document.querySelectorAll(".zenix-workspace-title,.zenix-workspace-body,.zenix-feature-content>div>section")).every(node=>getComputedStyle(node).opacity==="1")'));
      host.webContents.invalidate(); await pause(120);
      await host.webContents.capturePage().then(image => fs.writeFileSync(path.resolve('release/native-destinations/packaged-' + destination + '.png'), image.toPNG()));
    }
  }
  await host.webContents.executeJavaScript('document.querySelector("[data-destination=home]").click()');
  await wait(() => host.webContents.executeJavaScript('!!document.querySelector(".zenix-desktop-home")'));
  await wait(() => host.webContents.executeJavaScript('document.querySelector(".zx-blog-turntable-sprite")?.dataset.spriteReady==="true"'));
  assert.equal(await host.webContents.executeJavaScript('document.querySelector(".zx-blog-turntable-sprite").dataset.frame'), '0');
  assert.equal(await host.webContents.executeJavaScript('getComputedStyle(document.querySelector(".zx-blog-turntable-sprite")).backgroundSize'), '600% 400%');
  await host.webContents.executeJavaScript('(()=>{const area=document.querySelector(".zx-blog-turntable");area.focus();area.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));})()');
  assert.equal(await host.webContents.executeJavaScript('document.querySelector(".zx-blog-turntable-sprite").dataset.frame'), '1', 'ArrowRight follows the approved blog rotation direction');
  assert.equal(await host.webContents.executeJavaScript('document.querySelector(".zx-blog-turntable-sprite").style.backgroundPosition'), '100% 100%');
  await wait(() => host.webContents.executeJavaScript('getComputedStyle(document.querySelector(".zx-route-transition")).opacity==="0"'));
  await pause(50); await host.webContents.capturePage().then(image => fs.writeFileSync(path.resolve('release/native-destinations/packaged-home-spin.png'), image.toPNG()));
  const config = await host.webContents.executeJavaScript('window.yzqxy.assistantModel.invoke({action:"read"})');
  assert.equal(config.keyPresent, false);
  const defaultFigure = await host.webContents.executeJavaScript('window.yzqxy.companion.invoke({operation:"assistant",action:"state"})');
  assert.equal(defaultFigure.figure.id, 'zenbot');
  await wait(() => host.webContents.executeJavaScript('document.querySelector(".assistant-corner-layer")?.dataset.scope==="application"&&document.querySelector(".assistant-corner-character canvas")?.dataset.renderer==="rig"'));
  assert.equal(BrowserWindow.getAllWindows().length, 1, 'application runs as a single main window without standalone pet or pocket windows');
  assert.equal(await host.webContents.executeJavaScript('(()=>{const r=document.querySelector(".assistant-corner-character").getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;})()'), true, 'packaged application character stays within the client viewport');
  await host.webContents.executeJavaScript('document.querySelector(".assistant-corner-character").click()');
  await wait(() => host.webContents.executeJavaScript('!!document.querySelector(".assistant-chat .zenix-chat-input textarea")'));
  const probeImage = require('electron').nativeImage.createFromBitmap(Buffer.from([0, 180, 0, 255]), {width: 1, height: 1}).toPNG().toString('base64');
  const probeAttachment = await host.webContents.executeJavaScript(`window.yzqxy.assistantModel.invoke({action:'attachmentImport',value:{name:'isolated-image.png',base64:${JSON.stringify(probeImage)}}})`);
  assert.match(await host.webContents.executeJavaScript(`window.yzqxy.assistantModel.invoke({action:'attachmentPreview',attachmentId:${JSON.stringify(probeAttachment.id)}})`), /^data:image\//);
  await host.webContents.executeJavaScript(`window.yzqxy.assistantModel.invoke({action:'attachmentRemove',attachmentId:${JSON.stringify(probeAttachment.id)}})`);
  await host.webContents.executeJavaScript(`(()=>{const input=document.querySelector('.assistant-chat textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'目录包中的草稿');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(() => fs.existsSync(path.join(profile, 'client/assistant-conversations.v1.json')));
  const history = JSON.parse(fs.readFileSync(path.join(profile, 'client/assistant-conversations.v1.json'), 'utf8'));
  assert.equal(history.conversations[0].draft.text, '目录包中的草稿');
  assert.equal(errors.length, 0, errors.join('\n'));
  process.stdout.write('ZENBOT_PACKAGED_PASS\n');
  app.quit();
}).catch(error => {console.error(error); app.exit(1);});
