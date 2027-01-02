const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
test('late pointer cancellation cannot cancel speech already released for recognition',()=>{
  const text=fs.readFileSync(path.join(__dirname,'../src/features/assistant/AssistantConversation.tsx'),'utf8');
  const file=ts.createSourceFile('AssistantConversation.tsx',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let expression;
  const visit=node=>{if(ts.isJsxOpeningElement(node)&&node.attributes.properties.some(attr=>ts.isJsxAttribute(attr)&&attr.name.getText(file)==='className'&&attr.initializer?.getText(file)==='"assistant-hold-voice"')){
    const attribute=node.attributes.properties.find(attr=>ts.isJsxAttribute(attr)&&attr.name.getText(file)==='onPointerCancel');expression=attribute.initializer.expression.getText(file);
  }ts.forEachChild(node,visit);};visit(file);assert(expression);
  const active={current:{source:'pointer',held:false}},exports={};let cancelled=0;
  vm.runInNewContext(ts.transpileModule('exports.handler=('+expression+');',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,active,cancel:()=>cancelled++,setBottomDockOpen:()=>{}});
  exports.handler({});assert.equal(cancelled,0,'finger release has committed recognition; late pointercancel does not own it');
  active.current.held=true;exports.handler({});assert.equal(cancelled,1,'an interrupted active hold must still cancel');
});
test('releasing a PK microphone revokes member readiness exactly once',()=>{
  const refs=[],reports=[],released=[];
  const react={useRef:current=>{const ref={current};refs.push(ref);return ref;},useState:value=>[value,()=>{}],useCallback:callback=>callback,useEffect(){}};
  const mocks={react,'../../mobile/native':{},'./contracts':{},'./adapter':{releaseKaraokeCapture:owner=>released.push(owner)},'./round-track':{},'./solo-score':{},'./reference':{},'./capture-analysis':{},'./lyric-capture':{},'./lyrics-score':{},'./capture-preflight':{},'./microphone-permission':{}};
  const exports={},source=fs.readFileSync(path.join(__dirname,'../src/features/karaoke/useKaraokeRound.ts'),'utf8');
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert(name in mocks,name);return mocks[name];},document:{hidden:false}});
  const round=exports.useKaraokeRound({mobile:false,tracks:[],sources:[],readLyrics:async()=>null,submit(){},clockOffsetMs:0,closed:false,reportCapture:value=>reports.push(value)});
  const microphone=refs.find(ref=>ref.current===null);assert(microphone);
  let closed=0;microphone.current={stream:{},context:{},source:{},analyser:{},lyrics:{close(){closed++;}}};
  round.disableMicrophone();round.disableMicrophone();
  assert.deepEqual(reports,[false],'released capture cannot remain ready for the next round');assert.equal(closed,1);assert.equal(released.length,1);
});
