import { createFerrofluid } from "./ferrofluid.js";
import { createTrackPlayer } from "./track.js";

const stage = document.querySelector("#stage");
const canvas = document.querySelector("#field");
const status = document.querySelector("#status");
const modeInputs = Array.from(document.querySelectorAll('input[name="mode"]'));

const clamp = (value) => Math.max(-1, Math.min(1, value));
const showStatus = (message) => {
  status.textContent = message;
  status.hidden = !message;
};

function attachControls(field) {
  let heldPointer = null;
  const touches = new Map();
  let pinching = false;
  let lastSpan = 0;
  let gestureScale = 0;
  let keyboardActive = false;
  let keyboardX = 0;
  let keyboardY = 0;

  function setMode(input) {
    input.checked = true;
    field.setMode(input.value);
  }

  function movePointer(event) {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    field.move(clamp(x * 2 - 1), clamp(1 - y * 2));
    return x >= 0 && x <= 1 && y >= 0 && y <= 1;
  }

  function setPressed(active) {
    stage.toggleAttribute("data-pulling", active);
    field.setPressed(active);
  }

  function touchSpan() {
    if (touches.size !== 2) return 0;
    const [a,b] = touches.values();
    return Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
  }

  function finishPointer(event) {
    if (touches.delete(event.pointerId) && pinching) {
      lastSpan = touchSpan();
      pinching = touches.size > 0;
      return;
    }
    if (event.pointerId !== heldPointer) return;
    heldPointer = null;
    setPressed(false);
    if (event.type !== "pointerup" || event.pointerType !== "mouse" || !movePointer(event)) {
      field.release({ cancelImpulse: event.type !== "pointerup" });
    }
  }

  stage.addEventListener("pointermove", (event) => {
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId,event);
      if (pinching) {
        const span = touchSpan();
        if (span && lastSpan) field.setZoom(field.zoom*span/lastSpan);
        lastSpan = span;
        return;
      }
    }
    if (pinching || !event.isPrimary || (heldPointer !== null && event.pointerId !== heldPointer)) return;
    movePointer(event);
  });

  stage.addEventListener("pointerleave", () => {
    if (heldPointer === null && !pinching) field.release();
  });

  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") {
      touches.set(event.pointerId,event);
      stage.setPointerCapture(event.pointerId);
      if (touches.size >= 2) {
        if (!pinching) {
          heldPointer = null;
          setPressed(false);
          field.release({ cancelImpulse: true });
        }
        pinching = true;
        lastSpan = touchSpan();
        return;
      }
    }
    if (pinching || !event.isPrimary || event.button !== 0 || heldPointer !== null) return;
    heldPointer = event.pointerId;
    keyboardActive = false;
    if (event.pointerType !== "touch") stage.setPointerCapture(event.pointerId);
    movePointer(event);
    setPressed(true);
  });

  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(event, finishPointer);
  }

  stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (pinching || gestureScale) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    const delta = Math.max(-240,Math.min(240,event.deltaY*unit));
    field.setZoom(field.zoom*Math.exp(-delta*(event.ctrlKey ? 0.009 : 0.0012)));
  }, { passive: false });

  // Desktop Safari delivers trackpad pinches as gestures. Touchscreens use
  // the two captured pointers above, including when a finger leaves the stage.
  for (const type of ["gesturestart","gesturechange","gestureend"]) {
    stage.addEventListener(type, (event) => {
      event.preventDefault();
      if (type === "gestureend" || touches.size) {
        gestureScale = 0;
      } else if (type === "gesturestart") {
        gestureScale = event.scale;
      } else if (gestureScale && event.scale > 0) {
        field.setZoom(field.zoom*event.scale/gestureScale);
        gestureScale = event.scale;
      }
    }, { passive: false });
  }

  const arrows = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  };

  stage.addEventListener("keydown", (event) => {
    if (heldPointer !== null || pinching || event.altKey || event.metaKey || event.ctrlKey) return;
    if (["+", "=", "-", "0"].includes(event.key)) {
      event.preventDefault();
      field.setZoom(event.key === "0" ? 1 : field.zoom*(event.key === "-" ? 1/1.08 : 1.08));
      return;
    }
    const direction = arrows[event.key];
    if (!direction && event.code !== "Space") return;

    event.preventDefault();
    keyboardActive = true;
    if (direction) {
      keyboardX = clamp(keyboardX + direction[0] * 0.13);
      keyboardY = clamp(keyboardY + direction[1] * 0.13);
    } else {
      setPressed(true);
    }
    field.move(keyboardX, keyboardY);
  });

  stage.addEventListener("keyup", (event) => {
    if (keyboardActive && event.code === "Space") setPressed(false);
  });

  stage.addEventListener("blur", () => {
    if (!keyboardActive) return;
    keyboardActive = false;
    setPressed(false);
    field.release();
  });

  for (const input of modeInputs) {
    input.disabled = false;
    input.addEventListener("change", () => setMode(input));
  }

  const quality = document.querySelector("#quality-hd");
  quality.disabled = false;
  quality.addEventListener("click", () => {
    const enabled = quality.getAttribute("aria-pressed") !== "true";
    field.setHD(enabled);
    stage.toggleAttribute("data-hd", enabled);
    quality.setAttribute("aria-pressed", String(enabled));
  });

  window.addEventListener("keydown", (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey || !/^[1-3]$/.test(event.key)) return;
    setMode(modeInputs[Number(event.key) - 1]);
  });
}

try {
  const track = createTrackPlayer();
  const field = createFerrofluid(canvas, {
    readSpectrum: track.readSpectrum,
    onStatus: showStatus,
  });
  track.onPlaybackChange(field.requestFrame);
  attachControls(field);
} catch (error) {
  console.error(error);
  showStatus("Для запуска эффекта откройте страницу в браузере с поддержкой WebGL 2.");
}
