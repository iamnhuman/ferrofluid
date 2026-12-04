import { readEmbeddedFile } from "./embedded-file.js";
import { attachTrackSeek } from "./track-seek.js";

const peakBandEdges = [30, 75, 155, 330, 700, 1600, 4300, 14000];

function bandLevel(spectrum, binWidth, low, high, peakWeight = 0.52) {
  const first = Math.ceil(low / binWidth);
  const end = Math.min(Math.ceil(high / binWidth), spectrum.length);
  let peak = 0;
  let squares = 0;

  for (let i = first; i < end; i++) {
    peak = Math.max(peak, spectrum[i]);
    squares += spectrum[i] * spectrum[i];
  }

  return (peakWeight*peak + (1-peakWeight)*Math.sqrt(squares/Math.max(1,end-first))) / 255;
}

export function createTrackPlayer() {
  const choose = document.querySelector("#choose-track");
  const input = document.querySelector("#track-file");
  const audio = document.querySelector("#track-audio");
  const play = document.querySelector("#track-play");
  const resetSeek = attachTrackSeek(audio, document.querySelector("#track-position"),
    document.querySelector("#track-ring"), document.querySelector("#track-progress"), startPlayback);
  const message = document.querySelector("#track-message");

  let objectURL;
  let context;
  let analyser;
  let spectrum;
  let waveform;
  let wakeScene = () => {};

  function showMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function syncPlayback() {
    const paused = audio.paused || audio.ended;
    play.toggleAttribute("data-paused", paused);
    play.setAttribute("aria-label", paused ? "Воспроизвести трек" : "Приостановить трек");
    wakeScene();
  }

  function selectTrack(file) {
    const nextURL = URL.createObjectURL(file);
    resetSeek();
    audio.pause();
    audio.src = nextURL;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = nextURL;
    play.title = file.name;
    play.disabled = false;
    showMessage("");
    syncPlayback();
  }

  function createAnalyser() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    context = new AudioContext();
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.20;
    analyser.minDecibels = -78;
    analyser.maxDecibels = -12;
    context.createMediaElementSource(audio).connect(analyser);
    analyser.connect(context.destination);
    spectrum = new Uint8Array(analyser.frequencyBinCount);
    waveform = new Float32Array(analyser.fftSize);
    context.addEventListener("statechange", () => wakeScene());
  }

  async function startPlayback() {
    const requestedURL = objectURL;
    showMessage("");

    try {
      if (!context) createAnalyser();
      await Promise.all([context.resume(), audio.play()]);
      wakeScene();
    } catch (error) {
      if (objectURL !== requestedURL || error.name === "AbortError") return;
      audio.pause();
      showMessage("Не удалось воспроизвести трек. Попробуйте открыть MP3 или WAV.");
    }
  }

  play.addEventListener("click", () => {
    if (!audio.paused && !audio.ended) audio.pause();
    else return startPlayback();
  });

  choose.hidden = false;
  choose.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files[0];
    if (!file) return;
    selectTrack(file);
    input.value = "";
  });

  for (const type of ["play", "playing", "pause", "ended", "seeked"]) {
    audio.addEventListener(type, syncPlayback);
  }

  audio.addEventListener("error", () => {
    showMessage("Этот аудиофайл не открылся. Попробуйте MP3 или WAV.");
    syncPlayback();
  });

  const defaultTrack = readEmbeddedFile("default-track");
  if (defaultTrack) selectTrack(defaultTrack);

  return {
    onPlaybackChange(callback) {
      wakeScene = callback;
    },
    readSpectrum(levels, peakBands) {
      if (!spectrum || context.state !== "running" || audio.paused || audio.ended || audio.seeking) {
        levels.set(0, 0, 0, 0);
        if (peakBands) peakBands.fill(0);
        return false;
      }

      analyser.getByteFrequencyData(spectrum);
      analyser.getFloatTimeDomainData(waveform);
      let sum = 0;
      for (const sample of waveform) sum += sample * sample;
      const binWidth = context.sampleRate / analyser.fftSize;
      levels.set(
        bandLevel(spectrum, binWidth, 32, 165),
        bandLevel(spectrum, binWidth, 165, 1500),
        bandLevel(spectrum, binWidth, 1500, 8500),
        Math.sqrt(sum / waveform.length),
      );
      if (peakBands) {
        for (let band = 0; band < peakBands.length; band++) {
          // In a wide upper register one clear note can occupy only a few bins.
          peakBands[band] = bandLevel(spectrum,binWidth,peakBandEdges[band],peakBandEdges[band+1],0.69+0.014*band);
        }
      }
      return true;
    },
  };
}
