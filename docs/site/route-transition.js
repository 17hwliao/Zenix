(() => {
  "use strict";

  const COLS = 16;
  const ROWS = 10;
  const COVER_MS = 260;
  const HOLD_MS = 40;
  const REVEAL_MS = 250;
  const MAX_SWAP_WAIT_MS = 900;
  const DELAY_LEVELS = 8;
  const DELAY_STEP_MS = 8;

  let overlay = null;
  let cells = [];
  let running = false;
  let currentToken = null;
  let inertedElements = [];

  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const nextFrame = () => new Promise((resolve) => window.requestAnimationFrame(resolve));
  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function delayClass(direction, index) {
    const x = index % COLS;
    const y = Math.floor(index / COLS);
    const distance = direction === "in"
      ? x + y * 1.35
      : (COLS - 1 - x) + (ROWS - 1 - y) * 1.35;
    const level = Math.min(
      DELAY_LEVELS,
      Math.max(0, Math.round((distance * 2.4) / DELAY_STEP_MS))
    );
    return `pf-route-mask__cell--${direction}-${level}`;
  }

  function ensureOverlay() {
    if (overlay) return overlay;

    overlay = document.createElement("div");
    overlay.className = "pf-route-mask";
    overlay.setAttribute("aria-hidden", "true");

    const fragment = document.createDocumentFragment();
    cells = [];
    for (let index = 0; index < COLS * ROWS; index += 1) {
      const cell = document.createElement("span");
      cell.className = [
        "pf-route-mask__cell",
        delayClass("in", index),
        delayClass("out", index)
      ].join(" ");
      cells.push(cell);
      fragment.append(cell);
    }

    overlay.append(fragment);
    document.body.append(overlay);
    return overlay;
  }

  function blockScroll(event) {
    event.preventDefault();
  }

  function setInteractionBlocked(blocked) {
    if (!overlay) return;
    if (blocked) {
      overlay.addEventListener("wheel", blockScroll, { passive: false });
      overlay.addEventListener("touchmove", blockScroll, { passive: false });
    } else {
      overlay.removeEventListener("wheel", blockScroll);
      overlay.removeEventListener("touchmove", blockScroll);
    }
  }

  function setPageInert(blocked) {
    if (blocked) {
      inertedElements = [];
      document.documentElement.classList.add("pf-route-running");
      for (const child of document.body.children) {
        if (child === overlay || child.hasAttribute("inert")) continue;
        child.setAttribute("inert", "");
        inertedElements.push(child);
      }
      return;
    }

    for (const child of inertedElements) child.removeAttribute("inert");
    inertedElements = [];
    document.documentElement.classList.remove("pf-route-running");
  }

  function timeoutError() {
    const error = new Error(
      `PersonalFrontendTransition.play: swap did not settle within ${MAX_SWAP_WAIT_MS}ms`
    );
    error.name = "TransitionTimeoutError";
    return error;
  }

  async function settleSwap(result, controller) {
    let timer = null;
    try {
      return await Promise.race([
        Promise.resolve(result),
        new Promise((resolve, reject) => {
          timer = window.setTimeout(() => {
            controller.abort();
            reject(timeoutError());
          }, MAX_SWAP_WAIT_MS);
        })
      ]);
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  async function runSwap(swap, context, controller) {
    const result = swap(context);
    if (result && typeof result.then === "function") {
      await settleSwap(result, controller);
    }
    return result;
  }

  function focus(target) {
    const element = typeof target === "string" ? document.querySelector(target) : target;
    if (!(element instanceof HTMLElement)) return false;
    if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1");
    window.requestAnimationFrame(() => element.focus({ preventScroll: true }));
    return true;
  }

  async function play(swap) {
    if (typeof swap !== "function") {
      throw new TypeError("PersonalFrontendTransition.play requires a swap callback");
    }
    if (running) return false;

    const token = Symbol("pf-route-token");
    const controller = new AbortController();
    const context = Object.freeze({
      signal: controller.signal,
      isCurrent: () => currentToken === token && !controller.signal.aborted
    });
    currentToken = token;

    if (reduceMotion()) {
      running = true;
      try {
        await runSwap(swap, context, controller);
      } finally {
        if (currentToken === token) currentToken = null;
        running = false;
      }
      return true;
    }

    running = true;
    let mask = null;
    let swapError = null;

    try {
      mask = ensureOverlay();
      mask.classList.add("is-active");
      mask.classList.remove("is-leaving");
      setInteractionBlocked(true);
      setPageInert(true);
      await nextFrame();
      cells.forEach((cell) => cell.classList.add("is-on"));
      await wait(COVER_MS);

      try {
        await runSwap(swap, context, controller);
      } catch (error) {
        swapError = error;
      }

      await wait(HOLD_MS);
      mask.classList.add("is-leaving");
      cells.forEach((cell) => cell.classList.remove("is-on"));
      await wait(REVEAL_MS);
    } finally {
      if (mask) mask.classList.remove("is-active", "is-leaving");
      setInteractionBlocked(false);
      setPageInert(false);
      if (currentToken === token) currentToken = null;
      running = false;
    }

    if (swapError) throw swapError;
    return true;
  }

  window.PersonalFrontendTransition = Object.freeze({
    play,
    focus,
    isRunning: () => running
  });
})();
