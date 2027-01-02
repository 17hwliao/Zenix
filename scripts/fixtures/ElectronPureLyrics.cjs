const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');app.setPath('userData',process.env.ZENIX_TEST_USER_DATA);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1000,height:800,webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,backgroundThrottling:false}}),page=win.webContents,run=code=>page.executeJavaScript(code,true),wait=async code=>{for(let i=0;i<200;i++){if(await run(code))return;await new Promise(resolve=>setTimeout(resolve,20));}throw Error('Pure lyrics wait '+code);};
 await win.loadURL('about:blank');
 page.debugger.attach('1.3');
 await page.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 await win.loadURL(process.env.ZENIX_TEST_UI_URL);await wait('!!window.fixture');
 await run('window.fixture.assistantUi("pure-lyrics")');await wait('!!document.querySelector(".yz-lattice.is-pure-lyrics")');assert.equal(await run('window.fixture.plays.length'),0);assert.equal(await run('window.fixture.toggles'),0);
 await run('window.fixture.assistantUi("space")');await wait('!!document.querySelector(".yz-lattice:not(.is-immersive)")');
 await run('window.fixture.renderLyrics()');
 await wait('!!document.querySelector(".yz-lattice.is-immersive .yz-pure-pages")');
 assert.equal(await run('document.querySelectorAll(".yz-pure-lyrics-toggle").length'),0);
 await run(`window.phases=[];
   const player=document.querySelector('.yz-lattice');
   window.observeTurn=new MutationObserver(()=>{
     const grid=player.querySelector('.yz-page-grid-mask');
     if (grid) phases.push([grid.dataset.phase,grid.childElementCount,player.classList.contains('is-pure-lyrics')]);
   });
   observeTurn.observe(player,{attributes:true,childList:true,subtree:true});
   player.querySelector('.yz-pure-pages button[aria-label=歌词纯净模式]').click()`);

 await wait('!!document.querySelector(".yz-lattice.is-classic-pure") && !document.querySelector(".yz-page-grid-mask")');
 await run('document.getAnimations().forEach(animation=>{if(Number.isFinite(animation.effect.getTiming().iterations))animation.finish();})');
 await wait('document.querySelector(".yz-sticker.is-expanded>.yz-cover img")?.naturalWidth>0');
 assert.deepEqual(await run(`observeTurn.disconnect();[phases.find(p=>p[0]==='cover'),phases.find(p=>p[0]==='reveal')]`),
   [['cover',144,false],['reveal',144,true]]);
 assert.equal(await run('getComputedStyle(document.querySelector(".yz-sticker.is-expanded>.yz-cover")).opacity'),'1');
 assert.equal(await run('getComputedStyle(document.querySelector(".yz-lattice-mini")).display'),'none');
 const geometry=await run(`(()=>{
   const area=document.querySelector(".yz-lattice-lyrics"),lyrics=area.getBoundingClientRect();
   const player=document.querySelector(".yz-sticker.is-expanded").getBoundingClientRect();
   const button=document.querySelector(".yz-pure-pages button[aria-label=封面]").getBoundingClientRect();
   const centerX=button.x+button.width/2,centerY=button.y+button.height/2;
   area.scrollTop=area.scrollHeight;
   return {height:lyrics.height,total:player.height,left:lyrics.left,right:lyrics.right,width:innerWidth,
     button:{centerX,centerY},hit:!!document.elementFromPoint(centerX,centerY)?.closest('[aria-label=封面]'),
     count:area.querySelectorAll('button').length,scroll:area.scrollTop};
 })()`);
 assert(geometry.height>geometry.total*.65 && geometry.left>=0 && geometry.right<=geometry.width,JSON.stringify(geometry));
 assert(geometry.hit && geometry.count===18 && geometry.scroll>0,JSON.stringify(geometry));
 await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await new Promise(resolve=>setTimeout(resolve,180));const capture=await page.debugger.sendCommand('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(app.getPath('userData'),'pure-lyrics.png'),Buffer.from(capture.data,'base64'));
 const point={x:Math.round(geometry.button.centerX),y:Math.round(geometry.button.centerY)};page.sendInputEvent({type:'mouseMove',...point});page.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});page.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});await wait('!!document.querySelector(".yz-lattice.is-immersive:not(.is-pure-lyrics)") && !document.querySelector(".yz-page-grid-mask")');
 assert.deepEqual(await run('[fixture.plays.length,fixture.toggles,fixture.lyricSeeks.length]'),[0,0,0]);await run('document.getAnimations().forEach(animation=>{if(Number.isFinite(animation.effect.getTiming().iterations))animation.finish();})');assert.equal(await run('getComputedStyle(document.querySelector(".yz-sticker.is-expanded>.yz-cover")).opacity'),'1');// Reload under the OS accessibility setting so the motion hook starts reduced.
 await page.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await win.loadURL(process.env.ZENIX_TEST_UI_URL);
 await wait('!!window.fixture');
 await run('fixture.renderLyrics()');
 await wait('!!document.querySelector(".yz-pure-pages")');
 await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
 await run('document.querySelector(".yz-pure-pages [aria-label=歌词纯净模式]").focus()');
 await wait('document.activeElement?.getAttribute("aria-label")==="歌词纯净模式"');
 const key={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13};
 await page.debugger.sendCommand('Input.dispatchKeyEvent',{...key,type:'rawKeyDown'});
 await page.debugger.sendCommand('Input.dispatchKeyEvent',{...key,type:'char',text:'\r'});
 await page.debugger.sendCommand('Input.dispatchKeyEvent',{...key,type:'keyUp'});
 await wait('!!document.querySelector(".is-classic-pure")');
 assert(await run('matchMedia("(prefers-reduced-motion: reduce)").matches && !document.querySelector(".yz-page-grid-mask") && document.activeElement.getAttribute("aria-label")==="歌词纯净模式"'));
 page.debugger.detach();
 win.destroy();console.log('PURE_LYRICS_PASS');app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
