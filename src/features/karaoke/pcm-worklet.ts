const loaded=new WeakMap<AudioContext,Promise<void>>();
export function captureWorklet(context:AudioContext):Promise<void>{
  let promise=loaded.get(context);
  if(!promise){
    promise=context.audioWorklet.addModule(new URL('./karaoke-pcm-worklet.js',document.baseURI));
    loaded.set(context,promise);void promise.catch(()=>loaded.delete(context));
  }
  return promise;
}
