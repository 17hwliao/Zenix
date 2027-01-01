const {setTimeout: delay} = require('node:timers/promises');

// A resize can discard Chromium's old compositor surface before the replacement
// is painted. Retry the capture once, without rerunning or skipping assertions.
module.exports = async function captureOffscreen(page) {
  const capture = () => page.capturePage(undefined, {stayHidden:true, stayAwake:true});
  const image = await capture().catch(async error => {
    if (!String(error).includes('UnknownVizError')) throw error;
    page.invalidate();
    await delay(350);
    return capture();
  });
  if (image.isEmpty()) throw Error('Empty offscreen screenshot');
  return image.toPNG();
};
