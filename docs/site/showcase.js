(() => {
  "use strict";

  const STORAGE_KEY_SCENE = "zenix.showcase.scene";
  const STORAGE_KEY_SOUND = "zenix.showcase.sound";
  const VALID_VIEWS = new Set(["overview", "features", "downloads", "compliance"]);
  const VALID_SCENES = new Set(["reading", "studio", "showcase"]);

  const soundState = {
    soundEnabled: true,
    hoverThrottleMs: 90,
    lastHoverAt: 0,
    lastTouchAt: 0,
    audioCtx: null,
    unlocked: false,
  };

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch {
      // Ignore private-mode storage denials
    }
  }

  function ensureAudioContext() {
    if (soundState.audioCtx) return soundState.audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    soundState.audioCtx = new Ctx();
    return soundState.audioCtx;
  }

  function unlockAudio() {
    soundState.unlocked = true;
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }

  // Exact CARD_HOVER synthesis per personal-frontend/references/button-sound.md:
  // Sine wave 1100Hz -> 500Hz exponential ramp over 0.018s, peak 0.12 -> 0.001, stop at 0.023s.
  function playCardHoverTick(kind) {
    if (!soundState.soundEnabled || document.hidden || !soundState.unlocked) return;
    const now = performance.now();
    if (kind === "hover") {
      if (now - soundState.lastTouchAt < 500) return;
      if (now - soundState.lastHoverAt < soundState.hoverThrottleMs) return;
      soundState.lastHoverAt = now;
    }
    const ctx = ensureAudioContext();
    if (!ctx || ctx.state !== "running") return;
    try {
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1100, t0);
      osc.frequency.exponentialRampToValueAtTime(500, t0 + 0.018);
      gain.gain.setValueAtTime(0.12, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.018);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.023);
    } catch {
      // Never block UI on audio failure
    }
  }

  function isSoundControl(el) {
    if (!(el instanceof Element)) return null;
    const target = el.closest("button, .pf-button, .pf-icon-button, [role='button']");
    if (!target || !target.isConnected) return null;
    if (target.hasAttribute("disabled") || target.getAttribute("aria-disabled") === "true") return null;
    if (target.hasAttribute("data-no-sound")) return null;
    return target;
  }

  function setStatus(message) {
    const live = document.getElementById("live-status");
    if (live) live.textContent = message;
  }

  function applyScene(scene, persist) {
    const safe = VALID_SCENES.has(scene) ? scene : "reading";
    document.documentElement.setAttribute("data-pf-scene", safe);
    document.querySelectorAll("[data-scene-btn]").forEach((btn) => {
      const active = btn.getAttribute("data-scene-btn") === safe;
      btn.setAttribute("aria-pressed", String(active));
    });
    if (persist) writeStorage(STORAGE_KEY_SCENE, safe);
    if (window.PersonalFrontendFold) window.PersonalFrontendFold.refresh(document);
  }

  function applySoundToggle(enabled, persist) {
    soundState.soundEnabled = Boolean(enabled);
    const btn = document.getElementById("sound-toggle");
    if (btn) {
      btn.setAttribute("aria-pressed", String(soundState.soundEnabled));
      btn.setAttribute(
        "aria-label",
        soundState.soundEnabled ? "关闭按钮轻触音效" : "开启按钮轻触音效"
      );
      btn.setAttribute(
        "title",
        soundState.soundEnabled ? "按钮轻触声：已开启" : "按钮轻触声：已静音"
      );
    }
    if (persist) writeStorage(STORAGE_KEY_SOUND, soundState.soundEnabled ? "on" : "off");
  }

  let currentView = "overview";

  function parseHashView() {
    const raw = (window.location.hash || "").replace(/^#/, "").trim().toLowerCase();
    return VALID_VIEWS.has(raw) ? raw : "overview";
  }

  function revealViewImmediate(nextView) {
    currentView = VALID_VIEWS.has(nextView) ? nextView : "overview";
    document.querySelectorAll("[data-view]").forEach((section) => {
      const active = section.getAttribute("data-view") === currentView;
      section.hidden = !active;
    });
    document.querySelectorAll("[data-nav-view]").forEach((btn) => {
      const active = btn.getAttribute("data-nav-view") === currentView;
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    if (window.PersonalFrontendFold) window.PersonalFrontendFold.refresh(document);
  }

  async function navigateTo(nextView, pushHash) {
    const target = VALID_VIEWS.has(nextView) ? nextView : "overview";
    if (target === currentView) {
      if (pushHash && window.location.hash !== `#${target}`) {
        window.history.replaceState(null, "", `#${target}`);
      }
      return;
    }

    const commit = () => {
      revealViewImmediate(target);
      if (pushHash) {
        window.history.pushState(null, "", `#${target}`);
      }
      window.scrollTo({ top: 0, behavior: "auto" });
    };

    if (window.PersonalFrontendTransition) {
      try {
        await window.PersonalFrontendTransition.play(({ isCurrent }) => {
          if (!isCurrent()) return;
          commit();
        });
        window.PersonalFrontendTransition.focus(`#view-${target} h2, #main-content`);
      } catch {
        commit();
      }
    } else {
      commit();
    }
  }

  function initPrismCardDemo() {
    const stage = document.getElementById("prism-demo-stage");
    const rotor = document.getElementById("prism-demo-rotor");
    const readout = document.getElementById("prism-demo-readout");
    const flipBtn = document.getElementById("prism-demo-flip");
    const resetBtn = document.getElementById("prism-demo-reset");
    if (!stage || !rotor) return;

    let rotX = -8;
    let rotY = 18;
    let dragging = false;
    let moved = false;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;

    function render() {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const normY = ((rotY % 360) + 360) % 360;
      const backFacing = normY > 90 && normY < 270;
      if (reduced) {
        rotor.style.transform = backFacing ? "rotateY(180deg)" : "none";
      } else {
        rotor.style.transform = `rotateX(${rotX.toFixed(1)}deg) rotateY(${rotY.toFixed(1)}deg)`;
      }
      if (readout) {
        const face = backFacing ? "背面（全息规格面）" : "正面（曲目棱镜面）";
        readout.textContent = `当前朝向：${face} · X ${Math.round(rotX)}° / Y ${Math.round(rotY)}°`;
      }
    }

    stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      activePointerId = event.pointerId;
      dragging = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      try {
        stage.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer fallback
      }
    });

    stage.addEventListener("pointermove", (event) => {
      if (!dragging || event.pointerId !== activePointerId) return;
      const rect = stage.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      startX = event.clientX;
      startY = event.clientY;
      rotY += dx * 0.9;
      rotX -= dy * 0.8;
      render();
    });

    function finishDrag(event) {
      if (!dragging || event.pointerId !== activePointerId) return;
      dragging = false;
      try {
        if (stage.hasPointerCapture(event.pointerId)) {
          stage.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }
      activePointerId = null;
      if (!moved) {
        rotY += 180;
        render();
      }
    }

    stage.addEventListener("pointerup", finishDrag);
    stage.addEventListener("pointercancel", finishDrag);

    if (flipBtn) {
      flipBtn.addEventListener("click", () => {
        rotY += 180;
        render();
        setStatus("已翻转 3D 棱镜演示卡片。");
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        rotX = -8;
        rotY = 18;
        render();
        setStatus("已重置 3D 棱镜演示角度。");
      });
    }

    render();
  }

  function initInteractiveActions() {
    document.querySelectorAll("[data-nav-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-nav-view") || "overview";
        navigateTo(next, true);
      });
    });

    document.querySelectorAll("[data-jump-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-jump-view") || "overview";
        navigateTo(next, true);
      });
    });

    document.querySelectorAll("[data-scene-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scene = btn.getAttribute("data-scene-btn") || "reading";
        applyScene(scene, true);
        setStatus(`已切换展示配色场景：${btn.textContent?.trim() || scene}`);
      });
    });

    const soundBtn = document.getElementById("sound-toggle");
    if (soundBtn) {
      soundBtn.addEventListener("click", () => {
        unlockAudio();
        applySoundToggle(!soundState.soundEnabled, true);
        setStatus(soundState.soundEnabled ? "已开启按钮轻触声。" : "已静音按钮轻触声。");
      });
    }

    const copyBtn = document.getElementById("copy-verify-cmd");
    const cmdCode = document.getElementById("verify-cmd-text");
    if (copyBtn && cmdCode) {
      copyBtn.addEventListener("click", async () => {
        const text = cmdCode.textContent?.trim() || "";
        if (!text) return;
        copyBtn.setAttribute("aria-busy", "true");
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            setStatus("已复制 SHA-256 校验命令到剪贴板。");
          } else {
            setStatus("当前环境不支持自动剪贴板写入，请手动选中命令复制。");
          }
        } catch {
          setStatus("剪贴板权限受限，请手动选中命令复制。");
        } finally {
          copyBtn.removeAttribute("aria-busy");
        }
      });
    }

    const dialog = document.getElementById("compliance-dialog");
    const openDialogBtn = document.getElementById("open-compliance-dialog");
    const closeDialogBtn = document.getElementById("close-compliance-dialog");
    let dialogTrigger = null;

    if (dialog instanceof HTMLDialogElement && openDialogBtn && closeDialogBtn) {
      openDialogBtn.addEventListener("click", () => {
        dialogTrigger = openDialogBtn;
        dialog.showModal();
      });
      closeDialogBtn.addEventListener("click", () => {
        dialog.close();
      });
      dialog.addEventListener("close", () => {
        if (dialogTrigger instanceof HTMLElement) dialogTrigger.focus();
      });
    }

    const resetPrefsBtn = document.getElementById("reset-local-prefs");
    if (resetPrefsBtn) {
      resetPrefsBtn.addEventListener("click", () => {
        writeStorage(STORAGE_KEY_SCENE, null);
        writeStorage(STORAGE_KEY_SOUND, null);
        applyScene("reading", false);
        applySoundToggle(true, false);
        setStatus("已清空本地展示页偏好（配色与静音设置），未改动应用内数据。");
      });
    }
  }

  function initGlobalSoundBindings() {
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (event.pointerType === "touch") soundState.lastTouchAt = performance.now();
        unlockAudio();
      },
      { passive: true }
    );

    document.addEventListener("pointerover", (event) => {
      if (event.pointerType === "touch") return;
      const ctrl = isSoundControl(event.target);
      if (!ctrl) return;
      if (event.relatedTarget instanceof Node && ctrl.contains(event.relatedTarget)) return;
      playCardHoverTick("hover");
    });

    document.addEventListener("click", (event) => {
      const ctrl = isSoundControl(event.target);
      if (!ctrl) return;
      unlockAudio();
      playCardHoverTick("click");
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const ctrl = isSoundControl(event.target);
      if (!ctrl) return;
      unlockAudio();
      playCardHoverTick("key");
    });
  }

  function bootstrap() {
    const savedScene = readStorage(STORAGE_KEY_SCENE);
    applyScene(savedScene || "reading", false);

    const savedSound = readStorage(STORAGE_KEY_SOUND);
    applySoundToggle(savedSound !== "off", false);

    revealViewImmediate(parseHashView());

    if (window.PersonalFrontendFold) {
      window.PersonalFrontendFold.mount(document);
    }

    initGlobalSoundBindings();
    initInteractiveActions();
    initPrismCardDemo();

    window.addEventListener("hashchange", () => {
      navigateTo(parseHashView(), false);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
