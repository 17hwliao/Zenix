const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
if(!process.env.ZENIX_TEST_USER_DATA||!process.env.ZENIX_TEST_UI_URL)throw Error('Isolated fixture required');
app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);
app.commandLine.appendSwitch('force-prefers-reduced-motion','no-preference');
app.disableHardwareAcceleration();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:390,height:780,webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const wait=async code=>{for(let n=0;n<160;n++){if(await js(code))return;await sleep(50);}throw Error('Timeout '+code);};
 const failures=[];
 try{
  await win.loadURL(process.env.ZENIX_TEST_UI_URL);
  await wait('Boolean(window.reviewLifecycle)');
  await js('reviewLifecycle.cover()');
  await sleep(600);
  const eager=await js('performance.getEntriesByType("resource").filter(entry=>entry.name.includes("review-cover.svg")).length');
  if(eager)failures.push('Offscreen cover loaded eagerly before scrolling');
  await js('document.querySelector(".yz-cover").scrollIntoView({block:"center"})');
  assert(await js('document.querySelector(".yz-cover").getBoundingClientRect().top<innerHeight'),'cover must enter viewport');
  await wait('Boolean(document.querySelector(".yz-cover img")?.naturalWidth)');
  await js('reviewLifecycle.unmount();window.scrollTo(0,0);reviewLifecycle.intro()');
  await wait('Boolean(document.querySelector(".zenix-intro"))');
  assert.equal(await js('Boolean(document.querySelector(".zenix-intro-skip"))'), false, 'real-loading boot intro exposes no skip button');
  // Unmounting before the boot sequence completes must cancel its completion timer.
  const before=await js('reviewLifecycle.finishes');
  await js('reviewLifecycle.skipAndUnmount()');
  await sleep(1600);
  const finishes=await js('reviewLifecycle.finishes');
  if(finishes!==before)failures.push('Unmounted intro invoked its completion callback');
  assert.deepEqual(failures,[]);
  console.log('REVIEW_LIFECYCLE_PASS');
  win.destroy();app.exit(0);
 }catch(error){console.error(error);win.destroy();app.exit(1);}
}).catch(error=>{console.error(error);app.exit(1);});
