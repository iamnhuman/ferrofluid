function clock(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export function attachTrackSeek(audio, range, ring, progress, resumePlayback) {
  let duration = 0;
  let drag = null;

  function paint(seconds) {
    range.value = String(seconds);
    ring.style.setProperty("--turn", (duration ? seconds / duration : 0) + "turn");
    const label = duration ? clock(seconds) + " из " + clock(duration) : "";
    if (progress.textContent !== label) {
      progress.textContent = label;
      range.setAttribute("aria-valuetext", label);
    }
  }

  function sync() {
    if (!drag) paint(duration ? Math.min(duration, audio.currentTime) : 0);
  }

  function release() {
    if (!drag) return;
    const id = drag.id;
    drag = null;
    ring.removeAttribute("data-dragging");
    if (ring.hasPointerCapture(id)) ring.releasePointerCapture(id);
  }

  function setDuration(seconds) {
    duration = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    if (!duration) {
      release();
      ring.removeAttribute("data-preview");
    }
    range.disabled = !duration;
    range.max = String(duration);
    sync();
  }

  function seek(seconds) {
    const target = Math.max(0, Math.min(duration, seconds));
    if (duration && target !== audio.currentTime) audio.currentTime = target;
    paint(target);
  }

  function pointerTurn(event, rimOnly = false) {
    const box = ring.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const x = (event.clientX - box.left) * 2 / box.width - 1;
    const y = (event.clientY - box.top) * 2 / box.height - 1;
    const radius = Math.hypot(x, y);
    if (radius < (rimOnly ? 0.55 : 0.30) || (rimOnly && radius > 1)) return null;
    return (Math.atan2(x, -y) / (Math.PI * 2) + 1) % 1;
  }

  function preview(event) {
    if (!event.isPrimary || drag) return;
    const turn = duration && event.pointerType !== "touch" ? pointerTurn(event, true) : null;
    if (turn === null) {
      ring.removeAttribute("data-preview");
      return;
    }
    ring.style.setProperty("--preview-turn", turn + "turn");
    ring.setAttribute("data-preview", "");
  }

  // Unwrap the angle across twelve o'clock so the ends act like a linear slider.
  const shortArc = (delta) => delta - Math.round(delta);

  function dragTo(event, final) {
    const turn = pointerTurn(event);
    if (turn !== null) {
      drag.fraction = Math.max(0, Math.min(1, drag.fraction + shortArc(turn - drag.last)));
      drag.last = turn;
    }
    const time = drag.fraction * duration;
    // Show every pointer move, but let an outstanding decoder seek finish first.
    drag.pending = null;
    if (final || (!audio.seeking && (time < duration || audio.paused))) {
      seek(time);
    } else {
      if (time < duration) drag.pending = time;
      paint(time);
    }
  }

  ring.addEventListener("pointerdown", (event) => {
    if (!duration || drag || !event.isPrimary || event.button !== 0) return;
    const turn = pointerTurn(event, true);
    if (turn === null) return;
    event.preventDefault();
    ring.removeAttribute("data-preview");
    range.focus({ preventScroll: true });
    const current = audio.currentTime / duration;
    const onThumb = Math.abs(shortArc(turn - current)) < 0.04;
    drag = { id: event.pointerId, last: turn, fraction: onThumb ? current : turn,
      pending: null, wasPlaying: !audio.paused, ended: false };
    ring.setPointerCapture(event.pointerId);
    ring.setAttribute("data-dragging", "");
    dragTo(event, false);
  });
  ring.addEventListener("pointerenter", preview);
  ring.addEventListener("pointerleave", () => ring.removeAttribute("data-preview"));
  ring.addEventListener("pointermove", (event) => {
    if (drag?.id === event.pointerId) dragTo(event, false);
    else preview(event);
  });
  ring.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    dragTo(event, true);
    const resume = drag.wasPlaying && drag.ended && drag.fraction < 1 && audio.paused;
    release();
    preview(event);
    if (resume) resumePlayback();
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    ring.addEventListener(type, (event) => {
      if (type === "pointercancel" && event.isPrimary) ring.removeAttribute("data-preview");
      if (drag?.id !== event.pointerId) return;
      release();
      sync();
    });
  }

  range.addEventListener("input", () => seek(range.valueAsNumber));
  range.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[event.key];
    if (!step) return; // Home and End are native range actions.
    event.preventDefault();
    seek(audio.currentTime + step);
  });
  for (const type of ["loadedmetadata", "durationchange"]) {
    audio.addEventListener(type, () => setDuration(audio.duration));
  }
  audio.addEventListener("seeked", () => {
    if (drag && drag.pending !== null && !audio.seeking) {
      const time = drag.pending;
      drag.pending = null;
      seek(time);
    } else {
      sync();
    }
  });
  audio.addEventListener("ended", () => {
    if (drag) drag.ended = true;
    sync();
  });
  audio.addEventListener("timeupdate", sync);
  for (const type of ["emptied", "error"]) audio.addEventListener(type, () => setDuration(0));
  return () => setDuration(0);
}
