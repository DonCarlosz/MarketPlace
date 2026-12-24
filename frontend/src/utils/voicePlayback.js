// Voice note playback engine.
//
// Android Chrome treats sound played through an HTML <audio> element (longer than a few
// seconds) as full media playback: it takes audio focus from other apps (Spotify, Boomplay)
// and replaces their media notification with its own. Web Audio output does not do that,
// so at normal speed voice notes play through a shared AudioContext instead. The music
// keeps playing underneath and its media card stays put.
//
// iOS Safari exposes navigator.audioSession. There we keep the <audio> element and use the
// "transient-solo" session type, which pauses other audio and lets it resume afterwards.
// Web Audio on iOS is silenced by the hardware ring/silent switch, so it is not used there.
//
// At 1.5x / 2x the <audio> element is used everywhere, because AudioBufferSourceNode
// playbackRate changes pitch (the element keeps pitch with preservesPitch).

import { setAudioSessionType, AUDIO_SESSION_TRANSIENT_SOLO } from './audioSession';

const MAX_DECODED_BUFFERS = 8;
const decodedBuffers = new Map(); // src -> AudioBuffer (LRU, most recent last)
const decodingBuffers = new Map(); // src -> Promise<AudioBuffer>
const failedDecodes = new Set(); // src values that could not be decoded

let sharedCtx = null;
let silentUnlockDone = false;

const getAudioContextCtor = () => {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
};

export const supportsAudioSessionApi = () => {
  try {
    return typeof navigator !== 'undefined' && 'audioSession' in navigator && !!navigator.audioSession;
  } catch {
    return false;
  }
};

const isIOSDevice = () => {
  try {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    // iPadOS reports itself as a Mac but is touch capable
    return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  } catch {
    return false;
  }
};

/** True when voice notes should stay on the <audio> element (+ transient-solo on iOS). */
export const prefersMediaElementPlayback = () => supportsAudioSessionApi() || isIOSDevice();

export const isWebAudioPlaybackSupported = () =>
  !!getAudioContextCtor() && !prefersMediaElementPlayback();

/** Pick the engine for a given playback speed. */
export const chooseVoiceEngine = (rate = 1) => {
  if (Number(rate) !== 1) return 'element';
  return isWebAudioPlaybackSupported() ? 'webaudio' : 'element';
};

export const getVoiceAudioContext = () => {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new Ctor();
      silentUnlockDone = false;
    }
  } catch {
    return null;
  }
  return sharedCtx;
};

/**
 * Call synchronously inside a user tap. Resumes the shared context and, on older iOS,
 * plays a silent buffer once so later programmatic starts are allowed.
 */
export const unlockVoiceAudioContext = () => {
  const ctx = getVoiceAudioContext();
  if (!ctx) return null;
  try {
    if (ctx.state !== 'running' && typeof ctx.resume === 'function') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    if (!silentUnlockDone) {
      silentUnlockDone = true;
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // Ignore unlock failures
  }
  return ctx;
};

const rememberBuffer = (src, buffer) => {
  decodedBuffers.delete(src);
  decodedBuffers.set(src, buffer);
  while (decodedBuffers.size > MAX_DECODED_BUFFERS) {
    const oldest = decodedBuffers.keys().next().value;
    decodedBuffers.delete(oldest);
  }
};

export const getDecodedVoiceBuffer = (src) => {
  if (!src || !decodedBuffers.has(src)) return null;
  const buf = decodedBuffers.get(src);
  decodedBuffers.delete(src);
  decodedBuffers.set(src, buf);
  return buf;
};

/** Fetch and decode a voice note into the LRU buffer cache. Rejects if it cannot be decoded. */
export const decodeVoiceSource = (src) => {
  if (!src) return Promise.reject(new Error('No source'));
  const cached = getDecodedVoiceBuffer(src);
  if (cached) return Promise.resolve(cached);
  if (decodingBuffers.has(src)) return decodingBuffers.get(src);
  const ctx = getVoiceAudioContext();
  if (!ctx) return Promise.reject(new Error('Web Audio unavailable'));

  const task = (async () => {
    const res = await fetch(src);
    if (!res.ok && !src.startsWith('blob:') && !src.startsWith('data:')) {
      throw new Error('Voice fetch failed');
    }
    const bytes = await res.arrayBuffer();
    // decodeAudioData detaches its input on some browsers, so hand it a copy
    const buffer = await new Promise((resolve, reject) => {
      const ret = ctx.decodeAudioData(bytes.slice(0), resolve, reject);
      if (ret && typeof ret.then === 'function') ret.then(resolve, reject);
    });
    if (!buffer || !Number.isFinite(buffer.duration) || buffer.duration <= 0) {
      throw new Error('Empty audio buffer');
    }
    rememberBuffer(src, buffer);
    failedDecodes.delete(src);
    return buffer;
  })();

  decodingBuffers.set(src, task);
  task
    .catch(() => {
      failedDecodes.add(src);
    })
    .finally(() => {
      decodingBuffers.delete(src);
    });
  return task;
};

/** Decode ahead of time so the first tap can start synchronously. Never throws. */
export const predecodeVoiceSource = (src) => {
  if (!src || !isWebAudioPlaybackSupported() || failedDecodes.has(src)) return;
  decodeVoiceSource(src).catch(() => {});
};

// ---------------------------------------------------------------------------
// Single active voice note across the whole chat (both engines, bubbles + preview)
// ---------------------------------------------------------------------------

let activePlayer = null;

export const claimVoicePlayback = (player) => {
  if (activePlayer && activePlayer !== player) {
    try {
      activePlayer.pause();
    } catch {
      // Ignore
    }
  }
  activePlayer = player;
};

export const releaseVoicePlayback = (player) => {
  if (activePlayer === player) activePlayer = null;
};

// ---------------------------------------------------------------------------
// Media Session card for the <audio> path
// ---------------------------------------------------------------------------

const MEDIA_ARTWORK = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
];

let mediaSessionOwner = null;

const getMediaSession = () => {
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) return navigator.mediaSession;
  } catch {
    // Ignore
  }
  return null;
};

const setAction = (ms, action, handler) => {
  try {
    ms.setActionHandler(action, handler);
  } catch {
    // Unsupported action
  }
};

export const showVoiceMediaSession = (owner, { play, pause }) => {
  const ms = getMediaSession();
  if (!ms) return;
  mediaSessionOwner = owner;
  try {
    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({ title: 'Voice note', artist: 'oBuy', artwork: MEDIA_ARTWORK });
    }
    ms.playbackState = 'playing';
  } catch {
    // Ignore
  }
  setAction(ms, 'play', () => {
    try {
      play?.();
    } catch {
      // Ignore
    }
  });
  setAction(ms, 'pause', () => {
    try {
      pause?.();
    } catch {
      // Ignore
    }
  });
  setAction(ms, 'stop', () => {
    try {
      pause?.();
    } catch {
      // Ignore
    }
  });
};

export const clearVoiceMediaSession = (owner) => {
  if (owner && mediaSessionOwner && mediaSessionOwner !== owner) return;
  mediaSessionOwner = null;
  const ms = getMediaSession();
  if (!ms) return;
  try {
    ms.metadata = null;
    ms.playbackState = 'none';
  } catch {
    // Ignore
  }
  ['play', 'pause', 'stop'].forEach((a) => setAction(ms, a, null));
};

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

/**
 * One voice note player that can switch between Web Audio and an <audio> element.
 *
 * options:
 *  - getAudioElement(): returns the <audio> element (may be null before mount)
 *  - onPlay, onPause, onEnded, onTime(t), onDuration(d), onWaiting, onPlaying, onError
 */
export const createVoiceNotePlayer = (options = {}) => {
  const player = {
    src: '',
    rate: 1,
    engine: null, // engine currently playing or holding the paused position
    position: 0, // paused/seek position for the Web Audio engine
    webPlaying: false,
    webLoading: false,
    endedFlag: false,
    duration: 0,
    source: null,
    startedAtCtxTime: 0,
    startedFromOffset: 0,
    suspendedAtCtxTime: 0,
    ctxListenerAttached: false,
    rafId: 0,
    playToken: 0,
    destroyed: false,
    boundAudio: null,
    pendingElementSeek: 0,
    switchingEngine: false,
  };

  const emit = (name, ...args) => {
    const fn = options[name];
    if (typeof fn === 'function') {
      try {
        fn(...args);
      } catch {
        // Listener errors must not break playback
      }
    }
  };

  const audioEl = () => {
    const el = options.getAudioElement?.() || null;
    if (el && player.boundAudio !== el) bindAudio(el);
    return el;
  };

  const elementIsPlaying = () => {
    const el = player.boundAudio;
    return !!el && !el.paused && !el.ended;
  };

  // Position on the audio timeline. The context clock keeps running while the context is
  // suspended (phone call, tab in background), so suspended time is not counted.
  const webClock = () => {
    const ctx = sharedCtx;
    if (!ctx) return 0;
    if (ctx.state !== 'running' && player.suspendedAtCtxTime > 0) return player.suspendedAtCtxTime;
    return ctx.currentTime;
  };

  const webPosition = () => {
    if (!player.webPlaying || !sharedCtx) return player.position;
    const t = player.startedFromOffset + (webClock() - player.startedAtCtxTime);
    const dur = player.duration || Infinity;
    return Math.max(0, Math.min(t, dur));
  };

  const stopTicking = () => {
    if (player.rafId) {
      cancelAnimationFrame(player.rafId);
      player.rafId = 0;
    }
  };

  const tick = () => {
    player.rafId = 0;
    if (!player.webPlaying) return;
    emit('onTime', webPosition());
    player.rafId = requestAnimationFrame(tick);
  };

  const stopSource = () => {
    const src = player.source;
    player.source = null;
    if (!src) return;
    src.onended = null;
    try {
      src.stop();
    } catch {
      // Already stopped
    }
    try {
      src.disconnect();
    } catch {
      // Ignore
    }
  };

  // Pause the Web Audio note if the context gets suspended underneath it (interruption),
  // so the button does not stay stuck on "pause" with a frozen progress bar.
  function attachCtxListener(ctx) {
    if (player.ctxListenerAttached || typeof ctx.addEventListener !== 'function') return;
    player.ctxListenerAttached = true;
    ctx.addEventListener('statechange', () => {
      if (!player.webPlaying) return;
      if (ctx.state === 'running') {
        player.suspendedAtCtxTime = 0;
        return;
      }
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        if (!player.suspendedAtCtxTime) player.suspendedAtCtxTime = ctx.currentTime;
        pauseWeb();
      }
    });
  }

  const finishWeb = () => {
    player.webPlaying = false;
    player.position = 0;
    player.endedFlag = true;
    stopTicking();
    stopSource();
    releaseVoicePlayback(api);
    emit('onTime', 0);
    emit('onEnded');
  };

  const startWebSource = (buffer, offset) => {
    const ctx = getVoiceAudioContext();
    if (!ctx) throw new Error('Web Audio unavailable');
    stopSource();
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    const start = Math.max(0, Math.min(offset || 0, Math.max(0, buffer.duration - 0.01)));
    node.onended = () => {
      if (player.source !== node) return;
      player.source = null;
      finishWeb();
    };
    player.source = node;
    player.engine = 'webaudio';
    player.duration = buffer.duration;
    player.startedFromOffset = start;
    player.startedAtCtxTime = ctx.currentTime;
    player.suspendedAtCtxTime = 0;
    attachCtxListener(ctx);
    player.webPlaying = true;
    player.endedFlag = false;
    node.start(0, start);
    emit('onDuration', buffer.duration);
    claimVoicePlayback(api);
    emit('onPlay');
    emit('onPlaying');
    stopTicking();
    player.rafId = requestAnimationFrame(tick);
  };

  const playElement = (offset) => {
    const el = audioEl();
    if (!el) return Promise.reject(new Error('No audio element'));
    player.engine = 'element';
    setAudioSessionType(AUDIO_SESSION_TRANSIENT_SOLO);
    try {
      el.muted = false;
      el.volume = 1;
      el.playbackRate = player.rate;
      el.preservesPitch = true;
      el.webkitPreservesPitch = true;
    } catch {
      // Ignore
    }
    if (Number.isFinite(offset) && offset > 0) {
      try {
        el.currentTime = offset;
      } catch {
        // Seek may fail before metadata loads; loadedmetadata handler restores it
        player.pendingElementSeek = offset;
      }
    }
    claimVoicePlayback(api);
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      return p.catch((err) => {
        releaseVoicePlayback(api);
        throw err;
      });
    }
    return Promise.resolve();
  };

  // Start playback from a position, choosing the engine for the current speed.
  const startFrom = (offset) => {
    const token = ++player.playToken;
    const engine = chooseVoiceEngine(player.rate);
    const src = player.src;

    if (engine === 'webaudio' && src && !failedDecodes.has(src)) {
      const buffer = getDecodedVoiceBuffer(src);
      unlockVoiceAudioContext();
      if (buffer) {
        try {
          startWebSource(buffer, offset);
          return Promise.resolve();
        } catch {
          failedDecodes.add(src);
        }
      } else {
        player.webLoading = true;
        emit('onWaiting');
        return decodeVoiceSource(src).then(
          (buf) => {
            if (player.destroyed || token !== player.playToken) return undefined;
            player.webLoading = false;
            if (chooseVoiceEngine(player.rate) !== 'webaudio') return playElement(offset);
            try {
              startWebSource(buf, offset);
              return undefined;
            } catch {
              failedDecodes.add(src);
              return playElement(offset);
            }
          },
          () => {
            if (player.destroyed || token !== player.playToken) return undefined;
            player.webLoading = false;
            // Decoding failed (unsupported codec, CORS, etc): silently use <audio>
            return playElement(offset);
          }
        );
      }
    }
    return playElement(offset);
  };

  const pauseWeb = () => {
    if (!player.webPlaying) return;
    player.position = webPosition();
    player.webPlaying = false;
    stopTicking();
    stopSource();
    releaseVoicePlayback(api);
    emit('onTime', player.position);
    emit('onPause');
  };

  // ---- <audio> element events -------------------------------------------------

  const handlers = {
    loadedmetadata: () => {
      const el = player.boundAudio;
      if (!el || player.engine === 'webaudio') return;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        player.duration = el.duration;
        emit('onDuration', el.duration);
      }
      const restore = player.pendingElementSeek || 0;
      if (restore > 0) {
        player.pendingElementSeek = 0;
        const clamped =
          Number.isFinite(el.duration) && el.duration > 0
            ? Math.min(restore, Math.max(0, el.duration - 0.05))
            : restore;
        try {
          el.currentTime = clamped;
          emit('onTime', clamped);
        } catch {
          // Non-blocking
        }
      }
    },
    timeupdate: () => {
      const el = player.boundAudio;
      if (!el || player.engine === 'webaudio') return;
      if (Number.isFinite(el.currentTime)) emit('onTime', el.currentTime);
    },
    play: () => {
      const el = player.boundAudio;
      if (!el) return;
      player.engine = 'element';
      player.endedFlag = false;
      claimVoicePlayback(api);
      try {
        el.muted = false;
        el.volume = 1;
        el.playbackRate = player.rate;
      } catch {
        // Non-blocking
      }
      showVoiceMediaSession(api, {
        play: () => api.play(),
        pause: () => api.pause(),
      });
      emit('onPlay');
    },
    playing: () => {
      if (player.engine === 'webaudio') return;
      emit('onPlaying');
    },
    waiting: () => {
      if (player.engine === 'webaudio') return;
      emit('onWaiting');
    },
    pause: () => {
      const el = player.boundAudio;
      if (!el || player.engine === 'webaudio') return;
      if (el.ended) return; // 'ended' handles the reset
      if (player.switchingEngine) {
        // Paused only to hand over to the Web Audio engine
        player.switchingEngine = false;
        return;
      }
      releaseVoicePlayback(api);
      clearVoiceMediaSession(api);
      player.position = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      emit('onPause');
    },
    ended: () => {
      const el = player.boundAudio;
      if (player.engine === 'webaudio') return;
      releaseVoicePlayback(api);
      clearVoiceMediaSession(api);
      player.position = 0;
      player.endedFlag = true;
      if (el) {
        try {
          el.currentTime = 0;
        } catch {
          // Ignore
        }
      }
      emit('onTime', 0);
      emit('onEnded');
    },
    error: () => {
      if (player.engine === 'webaudio') return;
      releaseVoicePlayback(api);
      clearVoiceMediaSession(api);
      emit('onError');
    },
  };

  function bindAudio(el) {
    if (player.boundAudio) unbindAudio();
    player.boundAudio = el;
    Object.entries(handlers).forEach(([name, fn]) => el.addEventListener(name, fn));
    if (player.src) applyElementSrc(el, player.src);
  }

  function unbindAudio() {
    const el = player.boundAudio;
    if (!el) return;
    Object.entries(handlers).forEach(([name, fn]) => el.removeEventListener(name, fn));
    player.boundAudio = null;
  }

  function applyElementSrc(el, src) {
    if (!el) return;
    const current = el.getAttribute('src') || '';
    if (current === (src || '')) return;
    if (src) {
      el.src = src;
    } else {
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        // Ignore
      }
    }
  }

  const api = {
    /** Current engine in use ('webaudio' | 'element' | null). */
    getEngine: () => player.engine,

    isPlaying: () => player.webPlaying || elementIsPlaying(),

    isLoading: () => player.webLoading,

    getCurrentTime: () => {
      if (player.engine === 'webaudio') return webPosition();
      const el = player.boundAudio;
      if (el && Number.isFinite(el.currentTime) && player.engine === 'element') return el.currentTime;
      return player.position || 0;
    },

    getDuration: () => {
      if (player.engine === 'webaudio' && player.duration > 0) return player.duration;
      const el = player.boundAudio;
      if (el && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
      return player.duration || 0;
    },

    hasError: () => {
      const el = player.boundAudio;
      return !!(el && el.error);
    },

    getSrc: () => player.src,

    /** Set the media source. preservePosition keeps the paused timestamp across a swap. */
    setSrc: (src, { preservePosition = false } = {}) => {
      const next = src || '';
      if (next === player.src) return;
      const pos = preservePosition ? api.getCurrentTime() : 0;
      const wasPlaying = api.isPlaying();
      player.src = next;
      const el = audioEl();
      if (wasPlaying) api.pause();
      if (player.engine === 'webaudio') {
        player.position = pos;
      }
      player.pendingElementSeek = pos;
      if (el) {
        applyElementSrc(el, next);
        if (pos > 0 && player.engine !== 'webaudio') {
          try {
            el.currentTime = pos;
          } catch {
            // restored on loadedmetadata
          }
        }
      }
      if (!preservePosition) {
        player.position = 0;
        player.endedFlag = false;
      }
      predecodeVoiceSource(next);
    },

    /** Unlock audio inside the tap without starting playback (used before a download wait). */
    prepare: () => {
      if (chooseVoiceEngine(player.rate) === 'webaudio') unlockVoiceAudioContext();
      else setAudioSessionType(AUDIO_SESSION_TRANSIENT_SOLO);
    },

    play: () => {
      if (api.isPlaying()) return Promise.resolve();
      let offset = api.getCurrentTime();
      const dur = api.getDuration();
      const el = player.boundAudio;
      const elementEnded = player.engine === 'element' && el && el.ended;
      if (player.endedFlag || elementEnded || (dur > 0 && offset >= dur - 0.05)) {
        offset = 0;
        player.position = 0;
        emit('onTime', 0);
      }
      player.endedFlag = false;
      return startFrom(offset);
    },

    pause: () => {
      player.playToken++;
      if (player.webLoading) {
        player.webLoading = false;
        emit('onPause');
      }
      if (player.webPlaying) {
        pauseWeb();
        return;
      }
      const el = player.boundAudio;
      if (el && !el.paused) {
        el.pause();
      }
    },

    seek: (time) => {
      if (!Number.isFinite(time) || time < 0) return;
      const dur = api.getDuration();
      const target = dur > 0 ? Math.min(time, dur) : time;
      player.endedFlag = false;
      if (player.engine === 'webaudio') {
        if (player.webPlaying) {
          const buffer = getDecodedVoiceBuffer(player.src);
          if (buffer) {
            try {
              startWebSource(buffer, target);
            } catch {
              // Ignore
            }
          }
        } else {
          player.position = target;
        }
        emit('onTime', target);
        return;
      }
      const el = audioEl();
      player.position = target;
      if (el) {
        try {
          el.currentTime = target;
        } catch {
          player.pendingElementSeek = target;
        }
      }
      emit('onTime', target);
    },

    setRate: (rate) => {
      const next = Number(rate) || 1;
      if (next === player.rate) return;
      const wasPlaying = api.isPlaying();
      const pos = api.getCurrentTime();
      const prevEngine = player.engine;
      player.rate = next;
      const nextEngine = chooseVoiceEngine(next);

      if (prevEngine === 'element') {
        const el = player.boundAudio;
        if (el) {
          try {
            el.playbackRate = next;
          } catch {
            // Non-blocking
          }
        }
      }

      if (!wasPlaying) {
        // Move the paused position to whichever engine will play next
        if (nextEngine === 'webaudio' && prevEngine === 'element') {
          player.position = pos;
          player.engine = 'webaudio';
          predecodeVoiceSource(player.src);
        } else if (nextEngine === 'element' && prevEngine === 'webaudio') {
          player.engine = 'element';
          player.pendingElementSeek = pos;
          const el = audioEl();
          if (el) {
            try {
              el.currentTime = pos;
            } catch {
              // restored on loadedmetadata
            }
          }
        }
        return;
      }

      if (prevEngine === nextEngine || !prevEngine) return;

      // Switch engines mid-playback from the same position
      if (prevEngine === 'webaudio') {
        player.webPlaying = false;
        stopTicking();
        stopSource();
        player.position = pos;
        playElement(pos).catch(() => emit('onError'));
      } else {
        const el = player.boundAudio;
        if (el && !el.paused) {
          player.switchingEngine = true;
          el.pause();
        }
        clearVoiceMediaSession(api);
        player.position = pos;
        const token = ++player.playToken;
        unlockVoiceAudioContext();
        decodeVoiceSource(player.src).then(
          (buf) => {
            if (player.destroyed || token !== player.playToken) return;
            try {
              startWebSource(buf, pos);
            } catch {
              playElement(pos).catch(() => emit('onError'));
            }
          },
          () => {
            if (player.destroyed || token !== player.playToken) return;
            playElement(pos).catch(() => emit('onError'));
          }
        );
      }
    },

    /** Reload the <audio> element after an error. */
    reloadElement: () => {
      const el = player.boundAudio;
      if (el) {
        try {
          el.load();
        } catch {
          // Ignore
        }
      }
    },

    destroy: () => {
      player.destroyed = true;
      player.playToken++;
      if (player.webPlaying) {
        player.webPlaying = false;
        stopTicking();
        stopSource();
      }
      stopTicking();
      releaseVoicePlayback(api);
      clearVoiceMediaSession(api);
      const el = player.boundAudio;
      if (el && !el.paused) {
        try {
          el.pause();
        } catch {
          // Ignore
        }
      }
      unbindAudio();
    },
  };

  return api;
};
