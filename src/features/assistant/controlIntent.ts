import type {Intent} from './intent';
export const controlActions=new Set(['volume','mode','ab-loop','queue','view','overlay-on','roaming','navigate','pet','repeat-one','volume-down','pure-lyrics','lyrics-earlier','overlay-off','cache-playlist','cache-only','network-tasks','space-open','space-zone','space-save','roam-reduce','roam-light','roam-return','week-stats','sleep','handoff-pc','submit-pc','backup-playlists','update-check']);
const effects:Record<string,string>={
  经典:'classic',简约:'classic',粒子:'particle',星河:'particle',斩击:'slash',剑气:'slash',故障:'glitch',赛博:'glitch',未来:'mirai',霓虹:'mirai',
  雷电:'thunder',闪电:'thunder',水墨:'ink',飞白:'ink',音游:'rhythm',节奏:'rhythm',碎裂:'shatter',玻璃:'shatter',漫画:'manga',拟声词:'manga',
};
const petActions:Record<string,string>={
  站好:'stand',站起来:'stand',跳:'jump',跳起来:'jump',蹦蹦:'hop',看看:'look',转身:'turn',点点头:'nod',点头:'nod',摇摇头:'shake',摇头:'shake',转个圈:'spin',转圈:'spin',
  坐下:'sit',走两步:'walk',跑起来:'run',挥挥手:'wave',挥手:'wave',鞠个躬:'bow',鞠躬:'bow',抖一抖:'shiver',扇翅膀:'flap',探头:'peek',跳支舞:'dance',跳个舞:'dance',跳舞:'dance',
};
const expressions:Record<string,string>={
  恢复表情:'neutral',开心:'happy',眨眨眼:'wink',眨眼:'wink',比心:'love',害羞:'shy',惊讶:'surprised',生气:'angry',难过:'sad',犯困:'sleepy',思考:'thinking',
  得意:'smug',嘟嘴:'pout',担心:'worried',坚定:'determined',慌张:'flustered',害怕:'scared',兴奋:'excited',哭:'cry',疑惑:'confused',
};
const skins:Record<string,string>={极光蓝:'aurora',极光:'aurora',绯红:'crimson',千问:'qwen',通义千问:'qwen',claude:'claude',qwen:'qwen',minimax:'minimax',harness:'harness',chatgpt:'chatgpt',aurora:'aurora',crimson:'crimson'};
/** Exact single-operation phrases; no planner and no executable model output. */
export function controlIntent(text:string,confidence:number):Intent|null{
 text=text.replace(/\s+/g,'');
 const make=(action:string,args:Record<string,unknown>,reply=text):Intent=>({kind:confidence>=.62?'action':'confirm',action,args,reply});
 const volume=text.match(/^(?:把)?(?:音量|声音)(?:调到|设为|调成|设置为)?(\d{1,3})(?:%|％)?$/);
 if(volume && +volume[1]<=100)return make('volume',{value:+volume[1]/100});
 const rate=text.match(/^(?:播放速度|倍速)?(?:调到|设为|调成)?(\d+(?:\.\d+)?)倍(?:速|播放)?$/);
 if(rate)return +rate[1]>=.5&&+rate[1]<=1.5?make('mode',{rate:+rate[1]}):{kind:'reply',reply:'播放速度请设在 0.5 到 1.5 倍之间。'};
 const loop=text.match(/^(?:开启|打开)?(?:AB|片段)?循环从?(\d+(?:\.\d+)?)秒?(?:到|至|-)(\d+(?:\.\d+)?)秒?$/i)
  || text.match(/^从(\d+(?:\.\d+)?)秒?(?:AB|片段)?循环(?:到|至|-)(\d+(?:\.\d+)?)秒?$/i);
 if(loop)return +loop[2]- +loop[1]>=.5?make('ab-loop',{enabled:true,start:+loop[1],end:+loop[2]}):{kind:'reply',reply:'结束时间要比开始时间至少晚半秒。'};
 const sleepMatch=text.match(/^(?:设置)?(?:(\d{1,3})|半)\s*(分钟|分|小时|个小时)后?(?:停止播放|暂停播放|停播|自动停播|关闭播放|停止|暂停)$/);
 if(sleepMatch){
  const unit=sleepMatch[2].includes('小时')?60:1;
  const minutes=sleepMatch[1]?Math.round(Number(sleepMatch[1])*unit):30;
  return minutes>=1&&minutes<=180?make('sleep',{minutes},`设置 ${minutes} 分钟后停止播放`):{kind:'reply',reply:'睡眠定时支持 1 到 180 分钟。'};
 }
 const fx=text.match(/^(?:打开|开启|开|切换到?|切回|换成?|使用|用)(.+?)(?:纯净歌词|歌词)?(?:特效|动效|模式|纯净歌词)$/);
 if(fx&&Object.hasOwn(effects,fx[1]))return make('view',{pureFx:effects[fx[1]],page:'pure_lyrics'});
 const pet=text.replace(/^(?:让)?(?:桌宠|小助手)/,'').replace(/一下$/,'');
 if(Object.hasOwn(petActions,pet))return make('pet',{action:petActions[pet]});
 if(Object.hasOwn(expressions,pet))return make('pet',{expression:expressions[pet]});
 const skin=pet.toLowerCase().match(/^(?:换成?|切换到?)(.+?)皮肤$/);
 if(skin&&Object.hasOwn(skins,skin[1]))return make('pet',{skin:skins[skin[1]]});
 if(/^(放大|缩小)一点$/.test(pet))return make('pet',{scaleDelta:pet.startsWith('放大')?.1:-.1});
 const scale=pet.match(/^(?:缩放|大小)(?:到|调到|设为)(\d+)%$/);
 if(scale&&+scale[1]>=40&&+scale[1]<=140)return make('pet',{scale:+scale[1]/100});
 if(/^(?:去|在)?[左右]边探头$/.test(pet))return make('pet',{peek:pet.includes('左')?'left':'right'});
 if(pet==='回到桌面'||pet==='退出探头')return make('pet',{peek:'exit'});
 if(/^(开启|开始|停止|关闭)漫步$/.test(pet))return make('pet',{roaming:pet.startsWith('开')});
 const removal=text.match(/^(?:移除|删除)(?:播放)?队列(?:中|里)?第([1-9]\d*)首$/);
 if(removal)return make('queue',{action:'remove',from:+removal[1]-1});
 const move=text.match(/^把(?:播放)?队列第([1-9]\d*)首移到第([1-9]\d*)首$/);
 if(move)return make('queue',{action:'move',from:+move[1]-1,to:+move[2]-1});
 const insert=text.match(/^(?:把)?(歌单|历史|最近播放)第([1-9]\d*)首(加入播放队列|加入队列|下一首播放|排到下一首)$/);
 if(insert)return make('queue',{action:insert[3].startsWith('加入')?'enqueue':'play_next',source:insert[1]==='歌单'?'playlist':'history',index:+insert[2]-1});
 const definitions:[RegExp,string,string,Record<string,unknown>?][]=[
  [/^(?:打开|开启|开)?(?:静音|关掉声音|关闭声音)$/,'volume','静音',{muted:true}],[/^(?:取消|关闭|解除|恢复)(?:静音|声音)$/,'volume','取消静音',{muted:false}],
  [/^(?:(?:声音|音量)(?:调|再)?[大高]|[大高]声|调[大高](?:声音|音量)|(?:声音|音量)加)(?:一点|点|些|一些)?$/,'volume','调大音量',{delta:.1}],
  [/^(?:(?:声音|音量)(?:调|再)?[小低]|[小低]声|调[小低](?:声音|音量)|(?:声音|音量)减)(?:一点|点|些|一些)?$/,'volume','调小音量',{delta:-.1}],
  [/^(?:把)?(?:声音|音量)(?:调到|设为|调成)?(?:一半|中等)$/,'volume','音量设为一半',{value:.5}],
  [/^(?:把)?(?:声音|音量)(?:调到|设为|调成)?(?:最大|拉满|满)$/,'volume','音量设为最大',{value:1}],
  [/^(?:开启|打开|切换到?|设为)?顺序播放$/,'mode','顺序播放',{repeat:'off',shuffle:false}],
  [/^(?:开启|打开|切换到?|设为)?列表循环(?:播放|模式)?$/,'mode','列表循环',{repeat:'all',shuffle:false}],
  [/^(?:开启|打开|切换到?|设为)?随机(?:播放|放歌|听歌|模式)$/,'mode','开启随机播放',{shuffle:true,repeat:'off'}],
  [/^(?:停止|关闭|取消)随机(?:播放|模式)?$/,'mode','关闭随机播放',{shuffle:false}],
  [/^(?:恢复|回到)?(?:原速|正常速度|正常倍速)$/,'mode','恢复原速',{rate:1}],
  [/^(?:停止|结束|关闭|取消)(?:片段|AB)循环$/i,'ab-loop','关闭片段循环',{enabled:false}],
  [/^(?:打开|进入|查看|看看|显示|展开|去)(?:当前)?(?:播放列表|播放队列|待播列表|队列)$/,'queue','打开播放队列',{action:'open'}],
  [/^清空(?:播放列表|播放队列|队列)$/,'queue','清空播放队列',{action:'clear'}],
  [/^(?:切换到?|换成?|进入|使用)(?:简约)?列表模式$/,'view','切换列表模式',{spaceMode:'list'}],
  [/^(?:切换到?|换成?|进入|使用)贴纸模式$/,'view','切换贴纸模式',{spaceMode:'sticker'}],
  [/^(?:放大(?:当前|这首)?歌曲|(?:进入|打开|开启|切到)?(?:全屏|沉浸)(?:播放|模式)?)$/,'view','放大当前歌曲',{immersive:true}],
  [/^(?:退出|关闭)(?:全屏|沉浸)(?:播放|模式)?$|^还原歌曲贴纸$/,'view','退出全屏',{immersive:false}],
  [/^(?:退出|关闭)(?:歌词)?纯净(?:模式|歌词)$|^(?:打开|进入|切换到?|切回|回到)封面(?:页|页面|模式)?$/,'view','切换到封面',{page:'cover'}],
  [/^打开(?:歌词纯净模式|纯净歌词)$/,'pure-lyrics','打开歌词纯净模式'],
  [/^(?:打开|开启|开|进入|切换到?)(?:歌词)?纯净(?:模式|歌词)$/,'view','打开纯净歌词',{page:'pure_lyrics'}],
  [/^[左右]滑(?:一下|界面|页面)?$/,'view','切换封面和歌词',{page:'toggle'}],
  [/^(?:打开|开启|开|显示)(?:桌面|悬浮)歌词$/,'overlay-on','打开悬浮歌词'],
  [/^(?:关闭|关掉|隐藏)(?:悬浮|桌面)歌词$/,'overlay-off','关闭悬浮歌词'],
  [/^(?:切换到?|换成?)滑动歌词$/,'view','切换滑动歌词',{mobileLyricsLayout:'swipe'}],
  [/^(?:切换到?|换成?)内嵌歌词$/,'view','切换内嵌歌词',{mobileLyricsLayout:'inline'}],
  [/^(?:开始|开启|打开|进入)(?:音乐)?漫游(?:模式)?$/,'roaming','开始音乐漫游',{action:'start'}],
  [/^(?:结束|关闭|停止|退出|停掉)(?:音乐)?漫游(?:模式)?$/,'roaming','停止音乐漫游',{action:'stop'}],
  [/^(?:打开|调整|编辑|修改)背景构图$/,'view','调整背景构图',{backgroundCrop:true}],
  [/^(?:打开|进入|去|看看)(?:软件|系统|应用)?设置(?:页|页面|界面)?$/,'navigate','打开设置',{page:'settings'}],
  [/^(?:打开|进入|去)搜索(?:页|页面|界面|栏)?$/,'navigate','打开搜索',{page:'search'}],
  [/^(?:打开|进入|去|开始)(?:[kKＫｋ]歌|练唱|卡拉OK)(?:模式|房间|页面)?$/,'navigate','打开 K 歌',{page:'karaoke'}],
  [/^(?:打开|进入|去|查看|看看)(?:设备协作|多端协作|局域网协作|配对)$/,'navigate','打开设备协作',{page:'connections'}],
  [/^(?:开启|打开|切换到?|设为)?单曲循环(?:这首歌|播放|模式)?$/,'repeat-one','设置单曲循环'],[/^音量(?:调)?低一点$/,'volume-down','降低音量'],
  [/^歌词提前半秒$/,'lyrics-earlier','将当前歌曲歌词提前半秒'],
  [/^缓存(?:这张|当前)歌单$/,'cache-playlist','缓存当前歌单'],[/^只用缓存播放$/,'cache-only','仅使用缓存播放'],[/^(?:看看|查看|打开)(?:现在)?(?:有什么)?(?:网络|离线|缓存)任务$/,'network-tasks','查看网络任务'],
  [/^(?:进入|返回|回到|打开|去|到|前往|切到|切换到|看看|回)(?:我的)?(?:音乐)?空间$/,'space-open','打开音乐空间'],[/^保存当前空间位置$/,'space-save','保存当前空间位置'],
  [/^少听这种$/,'roam-reduce','减少当前歌曲在漫游中出现'],[/^暂时听一些轻音乐$/,'roam-light','临时探索三首轻音乐'],[/^回到刚才的漫游$/,'roam-return','返回原漫游路线'],
  [/^(?:看看|查看|打开|进入)(?:这周|本周)?(?:听歌情况|听歌统计|听歌报告|统计)$/,'week-stats','查看本周听歌情况'],[/^半小时后停止播放$/,'sleep','设置半小时睡眠定时',{minutes:30}],
  [/^把音乐接到电脑上$/,'handoff-pc','将播放接力到已配对电脑'],[/^把这首排到电脑下一首$/,'submit-pc','向已配对电脑提交下一首'],
  [/^备份歌单$/,'backup-playlists','导出歌单备份'],[/^检查更新$/,'update-check','检查软件更新'],
 ];
 for(const [pattern,action,reply,args] of definitions)if(pattern.test(text))return {kind:confidence>=.62?'action':'confirm',action,reply,args:args||{}};
 const zone=text.match(/^打开(.+?)分区$/);if(zone)return {kind:confidence>=.62?'action':'confirm',action:'space-zone',reply:`打开${zone[1]}分区`,args:{name:zone[1]}};
 return null;
}
