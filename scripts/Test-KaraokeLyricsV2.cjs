const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {lyricMatch,applyLyricEvidence,LYRIC_MODEL}=require('../src/features/karaoke/lyrics-score.ts');
const {createReference,withScoreProfile}=require('../src/features/karaoke/reference.ts');
const {recognizeKaraokeLyrics}=require('../electron/runtime/karaoke-lyrics.cjs');
const evidence=(text,language='en')=>({text,language,modelVersion:LYRIC_MODEL,independent:true,startMs:0,endMs:1000});
test('independent lyric matching penalizes substitutions, omissions, repetitions and humming',()=>{
  assert.equal(lyricMatch('one two three',evidence('one two three')),100);
  assert.ok(lyricMatch('one two three',evidence('one wrong three'))<70);
  assert.ok(lyricMatch('one two three',evidence('one'))<35);
  assert.equal(lyricMatch('one two',evidence('one two one two')),0);
  assert.equal(lyricMatch('one two',evidence('')),0);
  assert.equal(lyricMatch('你好世界',evidence('你好世界','zh')),100);
  assert.equal(lyricMatch('こんにちは',evidence('こんにちは','ja')),100);
  assert.throws(()=>lyricMatch('one', {...evidence('one'),independent:false}));
});
test('lyric profile has fixed weights, rejects wrong timing/model/language, and cannot award a silent capture',()=>{
  const line={index:0,startMs:0,endMs:1000,text:'one two',notes:[{startMs:0,endMs:1000,midi:69}]};
  const pitch={lineIndex:0,startMs:0,endMs:1000,pitch:100,rhythm:null,lyrics:0,completeness:100,breath:0,total:100,feedback:[]};
  assert.equal(applyLyricEvidence(pitch,line,evidence('one two')).total,100);
  assert.equal(applyLyricEvidence(pitch,line,evidence('')).total,85);
  assert.equal(applyLyricEvidence({...pitch,pitch:0,completeness:0,total:0},line,evidence('one two')).total,0);
  assert.throws(()=>applyLyricEvidence(pitch,line,{...evidence('one two'),endMs:2000}));
  assert.throws(()=>applyLyricEvidence(pitch,line,{...evidence('one two'),modelVersion:'different'}));
  assert.throws(()=>applyLyricEvidence(pitch,line,evidence('one two','ja')));
});
test('room profile is hashed with its model and synthetic pitch sections cannot masquerade as real lyrics',async()=>{
  const track={id:'001',source:'local',duration:1,size:100,modifiedAt:1};
  const descriptor={durationMs:1000,pitchTrack:{schema:1,source:'manual',lines:[{index:0,startMs:0,endMs:1000,text:'one two',notes:[{startMs:0,endMs:1000,midi:69}]}]}};
  const base=await createReference(track,descriptor),lyrics=await withScoreProfile(base,'lyrics-v2');
  assert.notEqual(lyrics.id,base.id);assert.equal(lyrics.lyricModelVersion,LYRIC_MODEL);
  const back=await withScoreProfile(lyrics,'pitch-coverage-v2');assert.equal(back.id,base.id);
  await assert.rejects(()=>withScoreProfile({...base,lines:[{...base.lines[0],text:'音高段 1'}]},'lyrics-v2'));
});
test('complete digital silence returns an empty independent transcript without running a model',async()=>{
  const result=await recognizeKaraokeLyrics({folder:'not-used-for-digital-silence',requestId:crypto.randomUUID(),language:'ja',pcmBase64:Buffer.alloc(16000*2).toString('base64'),signal:new AbortController().signal});
  assert.equal(result.text,'');
});
