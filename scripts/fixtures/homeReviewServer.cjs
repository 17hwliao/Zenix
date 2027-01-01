const path=require('node:path');
module.exports=async function homeReviewServer(t,dir,fallbackBot=false){
    const {createServer}=await import('vite');
    const http=require('node:http').createServer();
    const vite=await createServer({cacheDir:path.join(dir,'vite'),logLevel:'error',
      optimizeDeps:{entries:['scripts/fixtures/dynamic-island.html','scripts/fixtures/mobile-playback-ui.html']},
      server:{middlewareMode:true,hmr:false,watch:null},plugins:[{name:'widgets-native',enforce:'pre',
        transform(code,id){
          if(!fallbackBot)return;
          if(id.endsWith('/DesktopNavigationUi.tsx'))return code+`
            import HomeBot from '../../src/features/assistant/AssistantCornerCharacter';
            import '../../src/features/assistant/conversation.css';
            setTimeout(()=>{if(!document.querySelector('.assistant-corner-character'))
              createRoot(document.getElementById('bot')!).render(<aside className="assistant-conversation" data-open="false" data-phase="idle"><HomeBot phase="idle" invoke={async()=>{throw Error('fixture')}} onOpen={()=>{}}/></aside>);
            },200);
          `;
        },
        resolveId(id,importer){
          if(importer?.includes('/src/mobile/')&&id==='./native')return path.resolve(__dirname,'MobileNative.ts');
          if(id.endsWith('/ZenixIntro'))return path.resolve(__dirname,'MobileIntro.tsx');
        }}]});
    http.on('request',(req,res)=>{
      if(!req.url.startsWith('/home-test?'))return vite.middlewares(req,res);
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* data: blob:; worker-src 'self' blob:");
      res.setHeader('Content-Type','text/html; charset=utf-8');
      const mobile=req.url.includes('mobile'),mode=req.url.includes('classic')?'classic':'island';
      const medal={title:'测试奖牌',artist:'歌手',trackIdentity:'fixture',difficulty:'normal',score:900000,tier:'gold',accuracy:1,perfect:5,great:0,good:0,miss:0,maxCombo:5,totalNotes:5,pinnedToHome:true,fullCombo:false};
      res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <div id="root" data-island></div><div id="bot"></div>
        <script>
          localStorage.clear();
          localStorage.setItem('zenix.ui-sounds.v1','{"enabled":false}');
          localStorage.setItem('zenix.rhythmRecords.v1',JSON.stringify([${JSON.stringify(medal)}]));
          for(const key of ['desktopLayout.v1','mobileLayout.v1'])localStorage.setItem('zenix.'+key,'${mode}');
          for(const key of ['islandTour.v1','mobileIslandTour.v2'])localStorage.setItem('zenix.'+key,'done');
        </script>
        <script type="module">
          await import('/scripts/fixtures/${mobile?'MobilePlaybackUi':'DesktopNavigationUi'}.tsx');
          ${mobile?'':`const original=window.yzqxy.companion.invoke;
          window.yzqxy.companion.invoke=async args=>{
            if(args.operation==='saveImage'){window.saved=args.base64.slice(0,48);return true;}
            if(args.operation==='stats'){
              const tracks=Array.from({length:5},(_,i)=>({title:i?'雨后散步 '+i:'夜航 / First Light',artist:'Zenix 隔离资料',seconds:300,plays:2}));
              return {...args,seconds:1500,plays:10,uniqueTracks:5,activeDays:1,hours:[0,1500],days:[{date:args.to,seconds:1500,plays:10}],topTracks:tracks,topArtists:tracks.map(({seconds,plays},i)=>({seconds,plays,name:'歌手'+i}))};
            }
            return original(args);
          };`}

        </script>`);
    });
    await new Promise(r=>http.listen(0,'127.0.0.1',r));
    t.after(async()=>{await vite.close();http.closeAllConnections();http.close();});
    const env={...process.env,HOME_TEST_DIR:dir,HOME_TEST_URL:'http://127.0.0.1:'+http.address().port+'/home-test?'};
    delete env.ELECTRON_RUN_AS_NODE;
    return env;
};
