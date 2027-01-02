(() => {
  "use strict";
  const frames = new Map();
  const dirtySet = new Set();
  const shapes = new Set(["bubble-left", "bubble-right", "panel", "ribbon"]);
  const svgNode = name => document.createElementNS("http://www.w3.org/2000/svg", name);
  let frameId = null;

  // Coordinates use the measured border box. Keep the tip 24px from its root.
  function outline(w, h, shape, variant) {
    const ridge = w * [0.44, 0.62, 0.51][variant];
    let points;
    if (shape === "ribbon") {
      points = [[2,5],[ridge,2],[w-2,4],[w-11,h/2],[w-3,h-3],
        [ridge,h-5],[ridge-6,h-2],[2,h-4],[10,h/2]];
    } else if (shape === "panel") {
      points = [[2,7],[ridge,2],[w-3,6],[w-6,h*0.42],[w-2,h-5],
        [ridge,h-2],[7,h-7],[2,h*0.64],[6,h*0.39]];
    } else {
      const y = Math.min(20, Math.max(8, h * 0.22));
      const span = Math.max(12, Math.min(32, h - y - 10));
      const tail = [
        [[26, y + span], [2, y + span * 0.75], [14, y + span * 0.5], [4, y + span * 0.25], [26, y]],
        [[26, y + span * 0.94], [2, y + span * 0.5], [26, y + span * 0.1]],
        [[26, y + span], [7, y + span * 0.84], [15, y + span * 0.56], [2, y + span * 0.31], [26, y]]
      ][variant];
      points = [[26,variant === 1 ? 3 : 8],[ridge,variant === 1 ? 7 : 2],
        [w-2,variant === 1 ? 2 : 5],[w-7,h*0.52],[w-2,h-4],
        [w-ridge,h-2],[27,h-8],...tail];
      if (shape === "bubble-right") points = points.map(([x, y]) => [w-x,y]);
    }
    return "M" + points.map(pair => pair.join(" ")).join(" L") + " Z";
  }

  function flush() {
    frameId = null;
    const writes = [];
    for (const element of dirtySet) {
      const state = frames.get(element);
      if (!state) continue;
      if (!element.isConnected) {
        unmount(element);
        continue;
      }
      const {width: w, height: h} = element.getBoundingClientRect();
      const shape = element.dataset.pfFold;
      const variant = [1, 2].includes(+element.dataset.pfFoldVariant) ? +element.dataset.pfFoldVariant : 0;
      if (!w || !h || !shapes.has(shape)) continue;
      if (state.lastW === w && state.lastH === h && state.shape === shape && state.variant === variant) continue;
      writes.push({state, w, h, shape, variant});
    }
    dirtySet.clear();
    for (const {state, w, h, shape, variant} of writes) {
      const d = outline(w, h, shape, variant);
      state.svg.setAttribute("viewBox", "0 0 " + w + " " + h);
      state.shadow.setAttribute("transform", "translate(" + (shape === "bubble-right" ? -4 : 4) + " 4)");
      state.shadow.setAttribute("d", d);
      state.face.setAttribute("d", d);
      Object.assign(state, {lastW: w, lastH: h, shape, variant});
    }
  }

  function queue(element) {
    if (!frames.has(element)) return;
    dirtySet.add(element);
    if (frameId === null) frameId = requestAnimationFrame(flush);
  }
  const observer = new ResizeObserver(entries => {
    for (const {target} of entries) queue(target);
  });

  function mount(root = document) {
    function register(element) {
      if (!shapes.has(element.dataset.pfFold)) return;
      if (!frames.has(element)) {
        const svg = svgNode("svg");
        svg.setAttribute("class", "pf-fold");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        const shadow = svgNode("path");
        const face = svgNode("path");
        face.setAttribute("vector-effect", "non-scaling-stroke");
        svg.append(shadow, face);
        element.prepend(svg);
        frames.set(element, {svg, shadow, face});
        observer.observe(element, {box: "border-box"});
      }
      queue(element);
    }
    if (root.matches?.("[data-pf-fold]")) register(root);
    root.querySelectorAll("[data-pf-fold]").forEach(register);
  }
  function refresh(root = document) {
    for (const element of frames.keys()) {
      if (root === element || root.contains(element)) queue(element);
    }
  }
  function unmount(element) {
    const state = frames.get(element);
    if (!state) return;
    observer.unobserve(element);
    dirtySet.delete(element);
    state.svg.remove();
    frames.delete(element);
  }
  function destroy() {
    observer.disconnect();
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    dirtySet.clear();
    for (const {svg} of frames.values()) svg.remove();
    frames.clear();
  }
  window.PersonalFrontendFold = Object.freeze({mount, refresh, unmount, destroy});
})();
