// Apex Horizon — Bulletproof Multi-Touch Pointer-ID & Keyboard Input Controller
// Zero stuck buttons: Pointer Events API with setPointerCapture + global failsafe resets.
(function () {
  "use strict";

  function createInputController(options) {
    const opts = options || {};
    const onChange = typeof opts.onChange === "function" ? opts.onChange : null;
    const onTouchDetected = typeof opts.onTouchDetected === "function" ? opts.onTouchDetected : null;

    // Map<number, { action: string, value: number, el: Element | null }>
    const activePointers = new Map();
    const activeKeys = new Set();

    // Normalized pre-allocated output snapshot (zero per-frame allocations)
    const inputs = {
      left: false,
      right: false,
      brake: false,
      nitro: false,
      handbrake: false,
      throttle: 0,
      brakeLevel: 0,
      steerAxis: 0,
      touchLeft: false,
      touchRight: false,
      touchBrake: false,
      touchNitro: false,
      touchDrift: false,
      touchThrottle: 0,
      touchSteerAxis: 0,
    };

    const cleanupFns = [];
    let touchDetected = false;

    function recompute() {
      let touchLeft = false;
      let touchRight = false;
      let touchSteerSum = 0;
      let touchSteerCount = 0;
      let touchGas = 0;
      let touchBrakeVal = 0;
      let touchDrift = false;
      let touchNitro = false;

      activePointers.forEach((entry) => {
        const act = entry.action;
        const val = entry.value;
        if (act === "left") {
          touchLeft = true;
          touchSteerSum -= 1;
          touchSteerCount += 1;
        } else if (act === "right") {
          touchRight = true;
          touchSteerSum += 1;
          touchSteerCount += 1;
        } else if (act === "steer") {
          const clamped = Math.max(-1, Math.min(1, Number(val) || 0));
          touchSteerSum += clamped;
          touchSteerCount += 1;
          if (clamped < -0.12) touchLeft = true;
          if (clamped > 0.12) touchRight = true;
        } else if (act === "gas" || act === "throttle") {
          touchGas = Math.max(touchGas, Math.max(0, Math.min(1, Number(val) || 0)));
        } else if (act === "brake") {
          touchBrakeVal = Math.max(touchBrakeVal, Math.max(0, Math.min(1, Number(val) || 1)));
        } else if (act === "drift") {
          touchDrift = true;
        } else if (act === "driftbrake") {
          touchDrift = true;
          touchBrakeVal = Math.max(touchBrakeVal, Math.max(0, Math.min(1, Number(val) || 0.24)));
        } else if (act === "nitro") {
          touchNitro = true;
        }
      });

      const kbLeft = activeKeys.has("KeyA") || activeKeys.has("ArrowLeft");
      const kbRight = activeKeys.has("KeyD") || activeKeys.has("ArrowRight");
      const kbThrottle = (activeKeys.has("KeyW") || activeKeys.has("ArrowUp")) ? 1 : 0;
      const kbBrake = (activeKeys.has("KeyS") || activeKeys.has("ArrowDown")) ? 1 : 0;
      const kbHandbrake = activeKeys.has("Space");
      const kbNitro = activeKeys.has("ShiftLeft") || activeKeys.has("ShiftRight");

      const touchSteerAxis = touchSteerCount > 0
        ? Math.max(-1, Math.min(1, touchSteerSum / touchSteerCount))
        : 0;

      inputs.touchLeft = touchLeft;
      inputs.touchRight = touchRight;
      inputs.touchBrake = touchBrakeVal > 0.05;
      inputs.touchNitro = touchNitro;
      inputs.touchDrift = touchDrift;
      inputs.touchThrottle = touchGas;
      inputs.touchSteerAxis = touchSteerAxis;

      inputs.left = kbLeft || touchLeft;
      inputs.right = kbRight || touchRight;
      inputs.brakeLevel = Math.max(kbBrake, touchBrakeVal);
      inputs.brake = inputs.brakeLevel > 0.05;
      inputs.handbrake = kbHandbrake || touchDrift;
      inputs.nitro = kbNitro || touchNitro;
      inputs.throttle = Math.max(kbThrottle, touchGas);
      inputs.steerAxis = touchSteerAxis;

      if (onChange) onChange(inputs);
      return inputs;
    }

    function releasePointer(pointerId, el) {
      const existed = activePointers.delete(pointerId);
      if (el && typeof el.hasPointerCapture === "function" && typeof el.releasePointerCapture === "function") {
        try {
          if (el.hasPointerCapture(pointerId)) {
            el.releasePointerCapture(pointerId);
          }
        } catch (_) {
          // Ignore synthetic or already-released capture errors
        }
      }
      if (existed) {
        recompute();
      }
      return existed;
    }

    function clearPointers() {
      if (activePointers.size > 0) {
        activePointers.forEach((entry, pid) => {
          const el = entry.el;
          if (el && typeof el.hasPointerCapture === "function" && typeof el.releasePointerCapture === "function") {
            try {
              if (el.hasPointerCapture(pid)) el.releasePointerCapture(pid);
            } catch (_) {
              // Ignore
            }
          }
        });
        activePointers.clear();
      }
      recompute();
    }

    function resetAll() {
      activeKeys.clear();
      if (activePointers.size > 0) {
        activePointers.forEach((entry, pid) => {
          const el = entry.el;
          if (el && typeof el.hasPointerCapture === "function" && typeof el.releasePointerCapture === "function") {
            try {
              if (el.hasPointerCapture(pid)) el.releasePointerCapture(pid);
            } catch (_) {
              // Ignore
            }
          }
        });
        activePointers.clear();
      }
      inputs.left = false;
      inputs.right = false;
      inputs.brake = false;
      inputs.nitro = false;
      inputs.handbrake = false;
      inputs.throttle = 0;
      inputs.brakeLevel = 0;
      inputs.steerAxis = 0;
      inputs.touchLeft = false;
      inputs.touchRight = false;
      inputs.touchBrake = false;
      inputs.touchNitro = false;
      inputs.touchDrift = false;
      inputs.touchThrottle = 0;
      inputs.touchSteerAxis = 0;
      if (onChange) onChange(inputs);
      return inputs;
    }

    function setKeyState(code, isDown) {
      if (!code) return inputs;
      if (isDown) {
        activeKeys.add(code);
      } else {
        activeKeys.delete(code);
      }
      return recompute();
    }

    function bindControl(el, action, evalFn) {
      if (!el || typeof el.addEventListener !== "function") return;

      const onContextMenu = (e) => {
        if (e && typeof e.preventDefault === "function") e.preventDefault();
        resetAll();
      };

      const onPointerDown = (e) => {
        if (e && typeof e.preventDefault === "function") e.preventDefault();
        if (e && e.pointerType === "touch" && !touchDetected) {
          touchDetected = true;
          if (onTouchDetected) onTouchDetected();
        }
        const pid = e && typeof e.pointerId === "number" ? e.pointerId : 0;
        if (typeof el.setPointerCapture === "function") {
          try {
            el.setPointerCapture(pid);
          } catch (_) {
            // Safe fallback for synthetic events in tests
          }
        }
        const val = typeof evalFn === "function" ? evalFn(el, e) : 1;
        activePointers.set(pid, { action, value: val, el });
        recompute();
      };

      const onPointerMove = (e) => {
        const pid = e && typeof e.pointerId === "number" ? e.pointerId : 0;
        const entry = activePointers.get(pid);
        if (!entry || entry.action !== action) return;
        if (e && typeof e.preventDefault === "function") e.preventDefault();
        entry.value = typeof evalFn === "function" ? evalFn(el, e) : 1;
        recompute();
      };

      const onPointerEnd = (e) => {
        const pid = e && typeof e.pointerId === "number" ? e.pointerId : 0;
        releasePointer(pid, el);
      };

      const onBlockZoom = (e) => {
        if (e && typeof e.preventDefault === "function") e.preventDefault();
      };

      el.addEventListener("contextmenu", onContextMenu);
      el.addEventListener("pointerdown", onPointerDown);
      el.addEventListener("pointermove", onPointerMove);
      el.addEventListener("pointerup", onPointerEnd);
      el.addEventListener("pointercancel", onPointerEnd);
      el.addEventListener("lostpointercapture", onPointerEnd);
      el.addEventListener("touchstart", onBlockZoom, { passive: false });
      el.addEventListener("touchmove", onBlockZoom, { passive: false });
      el.addEventListener("touchend", onBlockZoom, { passive: false });
      el.addEventListener("dblclick", onBlockZoom);
      el.addEventListener("gesturestart", onBlockZoom, { passive: false });
      el.addEventListener("gesturechange", onBlockZoom, { passive: false });
      el.addEventListener("gestureend", onBlockZoom, { passive: false });

      cleanupFns.push(() => {
        el.removeEventListener("contextmenu", onContextMenu);
        el.removeEventListener("pointerdown", onPointerDown);
        el.removeEventListener("pointermove", onPointerMove);
        el.removeEventListener("pointerup", onPointerEnd);
        el.removeEventListener("pointercancel", onPointerEnd);
        el.removeEventListener("lostpointercapture", onPointerEnd);
        el.removeEventListener("touchstart", onBlockZoom);
        el.removeEventListener("touchmove", onBlockZoom);
        el.removeEventListener("touchend", onBlockZoom);
        el.removeEventListener("dblclick", onBlockZoom);
        el.removeEventListener("gesturestart", onBlockZoom);
        el.removeEventListener("gesturechange", onBlockZoom);
        el.removeEventListener("gestureend", onBlockZoom);
      });
    }

    function attachWindowFailsafes(win, doc, canvasEl) {
      const targetWin = win || (typeof window !== "undefined" ? window : null);
      const targetDoc = doc || (typeof document !== "undefined" ? document : null);
      let lastTouchEndMs = 0;
      let lastTouchX = -999;
      let lastTouchY = -999;

      const isEditableTarget = (t) => Boolean(
        t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
      );

      const isPlayingSurface = (t) => {
        if (!t) return false;
        if (canvasEl && t === canvasEl) return true;
        if (typeof t.closest === "function") {
          if (t.closest("#touch-pad, #touch-steer-pad, .a9-touch-left, .a9-touch-right, .a9-right-action-stack")) {
            return true;
          }
        }
        return false;
      };

      const isPlayingState = () => Boolean(
        targetDoc && targetDoc.body && typeof targetDoc.body.getAttribute === "function" &&
        targetDoc.body.getAttribute("data-state") === "playing"
      );

      if (targetWin && typeof targetWin.addEventListener === "function") {
        const onBlur = () => resetAll();
        const onWinPointerCancel = () => resetAll();
        const onWinPointerUp = (e) => {
          const pid = e && typeof e.pointerId === "number" ? e.pointerId : 0;
          if (activePointers.has(pid)) {
            const entry = activePointers.get(pid);
            releasePointer(pid, entry ? entry.el : null);
          }
        };
        const onWinContextMenu = (e) => {
          const t = e && e.target;
          if (!isEditableTarget(t) && e && typeof e.preventDefault === "function") {
            e.preventDefault();
          }
          resetAll();
        };
        const onWinPointerDown = (e) => {
          if (e && e.pointerType === "touch" && !touchDetected) {
            touchDetected = true;
            if (onTouchDetected) onTouchDetected();
          }
        };
        const onPreventGesture = (e) => {
          if (e && typeof e.preventDefault === "function") e.preventDefault();
        };
        const onCtrlWheel = (e) => {
          if (e && e.ctrlKey && typeof e.preventDefault === "function") {
            e.preventDefault();
          }
        };

        targetWin.addEventListener("blur", onBlur);
        targetWin.addEventListener("pointercancel", onWinPointerCancel);
        targetWin.addEventListener("pointerup", onWinPointerUp);
        targetWin.addEventListener("contextmenu", onWinContextMenu);
        targetWin.addEventListener("pointerdown", onWinPointerDown, { passive: true });
        targetWin.addEventListener("gesturestart", onPreventGesture, { passive: false });
        targetWin.addEventListener("gesturechange", onPreventGesture, { passive: false });
        targetWin.addEventListener("gestureend", onPreventGesture, { passive: false });
        targetWin.addEventListener("wheel", onCtrlWheel, { passive: false });

        cleanupFns.push(() => {
          targetWin.removeEventListener("blur", onBlur);
          targetWin.removeEventListener("pointercancel", onWinPointerCancel);
          targetWin.removeEventListener("pointerup", onWinPointerUp);
          targetWin.removeEventListener("contextmenu", onWinContextMenu);
          targetWin.removeEventListener("pointerdown", onWinPointerDown);
          targetWin.removeEventListener("gesturestart", onPreventGesture);
          targetWin.removeEventListener("gesturechange", onPreventGesture);
          targetWin.removeEventListener("gestureend", onPreventGesture);
          targetWin.removeEventListener("wheel", onCtrlWheel);
        });
      }

      if (targetDoc && typeof targetDoc.addEventListener === "function") {
        const onVisibilityChange = () => {
          resetAll();
        };
        const onDocGesture = (e) => {
          if (e && typeof e.preventDefault === "function") e.preventDefault();
        };
        const onDocDblClick = (e) => {
          const t = e && e.target;
          if (!isEditableTarget(t) && e && typeof e.preventDefault === "function") {
            e.preventDefault();
          }
        };
        const onDocTouchStart = (e) => {
          if (!e) return;
          const touchesLen = e.touches ? e.touches.length : 0;
          const t = e.target;
          if (touchesLen > 1) {
            if (typeof e.preventDefault === "function") e.preventDefault();
            return;
          }
          if (!isEditableTarget(t) && (isPlayingSurface(t) || (isPlayingState() && t === canvasEl))) {
            if (typeof e.preventDefault === "function") e.preventDefault();
          }
        };
        const onDocTouchMove = (e) => {
          if (!e) return;
          const touchesLen = e.touches ? e.touches.length : 0;
          if (touchesLen > 1 || (typeof e.scale === "number" && e.scale !== 1)) {
            if (typeof e.preventDefault === "function") e.preventDefault();
          }
        };
        const onDocTouchEnd = (e) => {
          if (!e) return;
          const t = e.target;
          if (isEditableTarget(t)) return;
          const now = Date.now();
          const remaining = e.touches ? e.touches.length : 0;
          const changed = e.changedTouches && e.changedTouches[0];
          const cx = changed && typeof changed.clientX === "number" ? changed.clientX : lastTouchX;
          const cy = changed && typeof changed.clientY === "number" ? changed.clientY : lastTouchY;
          const dist = Math.hypot(cx - lastTouchX, cy - lastTouchY);
          const isRapidTap = (now - lastTouchEndMs) <= 380;

          if (remaining > 0 || isPlayingSurface(t) || (isRapidTap && (isPlayingState() || dist < 110))) {
            if (typeof e.preventDefault === "function") e.preventDefault();
          }
          lastTouchEndMs = now;
          lastTouchX = cx;
          lastTouchY = cy;
        };

        targetDoc.addEventListener("visibilitychange", onVisibilityChange);
        targetDoc.addEventListener("gesturestart", onDocGesture, { passive: false });
        targetDoc.addEventListener("gesturechange", onDocGesture, { passive: false });
        targetDoc.addEventListener("gestureend", onDocGesture, { passive: false });
        targetDoc.addEventListener("dblclick", onDocDblClick, { passive: false });
        targetDoc.addEventListener("touchstart", onDocTouchStart, { passive: false });
        targetDoc.addEventListener("touchmove", onDocTouchMove, { passive: false });
        targetDoc.addEventListener("touchend", onDocTouchEnd, { passive: false });

        cleanupFns.push(() => {
          targetDoc.removeEventListener("visibilitychange", onVisibilityChange);
          targetDoc.removeEventListener("gesturestart", onDocGesture);
          targetDoc.removeEventListener("gesturechange", onDocGesture);
          targetDoc.removeEventListener("gestureend", onDocGesture);
          targetDoc.removeEventListener("dblclick", onDocDblClick);
          targetDoc.removeEventListener("touchstart", onDocTouchStart);
          targetDoc.removeEventListener("touchmove", onDocTouchMove);
          targetDoc.removeEventListener("touchend", onDocTouchEnd);
        });
      }

      if (canvasEl && typeof canvasEl.addEventListener === "function") {
        const onCanvasContextMenu = (e) => {
          if (e && typeof e.preventDefault === "function") e.preventDefault();
          resetAll();
        };
        const onCanvasBlockZoom = (e) => {
          if (e && typeof e.preventDefault === "function") e.preventDefault();
        };
        canvasEl.addEventListener("contextmenu", onCanvasContextMenu);
        canvasEl.addEventListener("dblclick", onCanvasBlockZoom);
        canvasEl.addEventListener("gesturestart", onCanvasBlockZoom, { passive: false });
        canvasEl.addEventListener("gesturechange", onCanvasBlockZoom, { passive: false });
        cleanupFns.push(() => {
          canvasEl.removeEventListener("contextmenu", onCanvasContextMenu);
          canvasEl.removeEventListener("dblclick", onCanvasBlockZoom);
          canvasEl.removeEventListener("gesturestart", onCanvasBlockZoom);
          canvasEl.removeEventListener("gesturechange", onCanvasBlockZoom);
        });
      }
    }

    function dispose() {
      for (let i = 0; i < cleanupFns.length; i++) {
        cleanupFns[i]();
      }
      cleanupFns.length = 0;
      resetAll();
    }

    return {
      activePointers,
      activeKeys,
      inputs,
      bindControl,
      attachWindowFailsafes,
      setKeyState,
      recompute,
      clearPointers,
      resetAll,
      dispose,
    };
  }

  const api = {
    createInputController,
  };

  if (typeof window !== "undefined") {
    window.ApexInput = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
