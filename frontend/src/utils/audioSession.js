// iOS Safari 16.4+ exposes navigator.audioSession. After microphone capture the
// session can stay in a record-oriented mode, which routes playback to the quiet
// earpiece or leaves it silent. Switching the type explicitly avoids that.
// Every call is a safe no-op on browsers that do not support the API.
export const setAudioSessionType = (type) => {
  try {
    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      navigator.audioSession.type = type;
    }
  } catch {
    // Unsupported value or read-only session: ignore
  }
};

export const AUDIO_SESSION_RECORD = 'play-and-record';
export const AUDIO_SESSION_PLAYBACK = 'playback';
// Short sounds: pauses other apps' audio while playing and lets them resume afterwards
// (the type WhatsApp-style voice note playback wants).
export const AUDIO_SESSION_TRANSIENT_SOLO = 'transient-solo';
