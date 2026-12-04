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

  function finishPointer(event) {
    if (event.pointerId !== heldPointer) return;
    heldPointer = null;
    setPressed(false);
    if (event.type !== "pointerup" || event.pointerType !== "mouse" || !movePointer(event)) field.release();
  }

  stage.addEventListener("pointermove", (event) => {
    if (!event.isPrimary || (heldPointer !== null && event.pointerId !== heldPointer)) return;
    movePointer(event);
  });

  stage.addEventListener("pointerleave", () => {
    if (heldPointer === null) field.release();
  });

  stage.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || heldPointer !== null) return;
    heldPointer = event.pointerId;
    keyboardActive = false;
    stage.setPointerCapture(event.pointerId);
    movePointer(event);
    setPressed(true);
  });

  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(event, finishPointer);
  }

  const arrows = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  };

  stage.addEventListener("keydown", (event) => {
    if (heldPointer !== null || event.altKey || event.metaKey || event.ctrlKey) return;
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
