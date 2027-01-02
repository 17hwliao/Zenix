const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {RemoteControl}=require('./remote-control.cjs');
const actions={'play-pause':'播放 / 暂停',next:'下一首',previous:'上一首',search:'打开搜索',lyrics:'桌面歌词',show:'显示主窗口','volume-up':'增大音量','volume-down':'减小音量'};
const DEFAULT_SHORTCUTS=[
  {action:'play-pause',key:'Control+Alt+P',scope:'app'},
  {action:'next',key:'Control+Alt+Right',scope:'app'},
  {action:'previous',key:'Control+Alt+Left',scope:'app'},
  {action:'search',key:'Control+F',scope:'app'},
  {action:'lyrics',key:'Control+Alt+D',scope:'app'},
  {action:'show',key:'Control+Alt+S',scope:'app'},
  {action:'volume-up',key:'Control+Alt+Up',scope:'app'},
  {action:'volume-down',key:'Control+Alt+Down',scope:'app'},
];
function validateShortcuts(raw){if(!Array.isArray(raw)||raw.length>20)throw Error('快捷键配置无效');const seen=new Set(),mapped=new Set();return raw.map(item=>{const key=String(item.key||''),action=item.action,scope=item.scope==='global'?'global':'app';if(!actions[action]||mapped.has(action))throw Error('快捷键动作重复或无效');mapped.add(action);if(!/^(?:(?:Control|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|Space|Left|Right|Up|Down|F[1-9]|F1[0-2])$/.test(key)||new Set(key.split('+')).size!==key.split('+').length)throw Error('请录入修饰键和有效按键');if(!/(?:Control|Alt|Super)\+/.test(key)||['Alt+F4','Control+K','Control+Alt+Delete','Super+L','Control+A','Control+C','Control+V','Control+X','Control+Z','Control+Y','Control+Shift+Z'].includes(key))throw Error('该组合保留给系统或内置搜索');if(seen.has(key))throw Error('快捷键存在冲突');seen.add(key);return{action,key,scope};});}
class DesktopControls {
  constructor({folder,globalShortcut,command,show,appearance,onAppearanceChanged}){Object.assign(this,{globalShortcut,command,show});this.file=path.join(folder,'desktop-controls.json');this.shortcuts=DEFAULT_SHORTCUTS.map(item=>({...item}));this.remote=new RemoteControl(command,{appearance,onAppearanceChanged});this.registered=new Set();try{const stat=fs.statSync(this.file);if(stat.size>16384)throw Error('配置过大');this.shortcuts=validateShortcuts(JSON.parse(fs.readFileSync(this.file,'utf8')).shortcuts);}catch(e){if(e.code!=='ENOENT')this.loadError='快捷键配置无法读取，已保留原文件';}try{this.registered=new Set(this.register(this.shortcuts));}catch(e){this.registrationError=e.message;}}
  register(next){const added=[];try{for(const item of next.filter(item=>item.scope==='global')){if(this.registered.has(item.key))continue;if(!this.globalShortcut.register(item.key,()=>{const assigned=this.shortcuts.find(value=>value.scope==='global'&&value.key===item.key);if(assigned)this.fire(assigned.action);}))throw Error(`快捷键 ${item.key} 被其他程序占用`);added.push(item.key);}return added;}catch(e){added.forEach(key=>this.globalShortcut.unregister(key));throw e;}}
  fire(action){if(action==='show')this.show();else{if(action==='search')this.show();this.command(action);}}
  handleInput(event,input){if(input.type!=='keyDown'||input.isAutoRepeat)return false;const key=[input.control?'Control':null,input.alt?'Alt':null,input.shift?'Shift':null,input.meta?'Super':null,({ArrowLeft:'Left',ArrowRight:'Right',ArrowUp:'Up',ArrowDown:'Down',' ':'Space'}[input.key]||input.key.toUpperCase())].filter(Boolean).join('+');const item=this.shortcuts.find(item=>item.scope==='app'&&item.key===key);if(!item)return false;event.preventDefault();this.fire(item.action);return true;}
  update(state){this.remote.update(state);}
  async invoke(args){switch(args.operation){case 'collaboration':return this.remote.collaborate(args);case 'state':return {shortcuts:this.shortcuts,actions,error:this.loadError||this.registrationError||''};case 'shortcutsSave':{if(this.loadError)throw Error(this.loadError);const next=validateShortcuts(args.shortcuts),added=this.register(next),temporary=this.file+'.'+randomUUID()+'.tmp';try{await fsp.writeFile(temporary,JSON.stringify({shortcuts:next}),'utf8');await fsp.rename(temporary,this.file);}catch(e){added.forEach(key=>this.globalShortcut.unregister(key));throw e;}finally{await fsp.unlink(temporary).catch(()=>{});}const keep=new Set(next.filter(item=>item.scope==='global').map(item=>item.key));for(const key of this.registered)if(!keep.has(key))this.globalShortcut.unregister(key);this.registered=keep;this.shortcuts=next;this.registrationError='';return this.invoke({operation:'state'});}case 'remoteStart':return this.remote.start();case 'remoteStop':this.remote.stop();return this.remote.status();case 'remoteStatus':return this.remote.status();case 'remoteApprove':return this.remote.approve(args.id,args.allow===true);default:throw Error('未知桌面设置');}}
  stop(){this.remote.stop();for(const key of this.registered)this.globalShortcut.unregister(key);this.registered.clear();}
}
module.exports={DesktopControls,validateShortcuts,DEFAULT_SHORTCUTS};
