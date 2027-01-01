const assert = require('node:assert/strict');

module.exports = async function checkStickerControls(evaluate, current) {
  const layout = await evaluate(`(() => {
    const card = document.querySelector('.yz-sticker.is-expanded');
    const rect = node => node.getBoundingClientRect().toJSON();
    const items = [...card.querySelectorAll('.track-versions-trigger,.yz-sticker-corner-actions button,.yz-sticker-focus-controls input')];
    const toggle = card.querySelector('.yz-pure-lyrics-toggle');
    return {
      titleClear: !toggle || rect(toggle).bottom <= rect(card.querySelector('h1')).top,
      viewport: [innerWidth, innerHeight], card:rect(card),
      items:items.map(node => {
        const box = rect(node);
        const hit = document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
        return {name:node.className || node.tagName,box,hit:node.contains(hit),target:hit?.className};
      })
    };
  })()`);
  const {card,items} = layout;
  const detail = JSON.stringify(layout);
  assert.ok(layout.titleClear,detail);
  assert.equal(items.length,current ? 4 : 2,detail);
  for (const [index,{box,hit}] of items.entries()) {
    assert.ok(hit && box.width>0 && box.height>0,detail);
    assert.ok(box.left>=0 && box.right<=layout.viewport[0] && box.top>=0 && box.bottom<=layout.viewport[1],detail);
    assert.ok(box.left>=card.left && box.right<=card.right && box.top>=card.top && box.bottom<=card.bottom,detail);
    for (const {box:other} of items.slice(0,index)) {
      assert.ok(box.right<=other.left || box.left>=other.right || box.bottom<=other.top || box.top>=other.bottom,detail);
    }
  }
};
