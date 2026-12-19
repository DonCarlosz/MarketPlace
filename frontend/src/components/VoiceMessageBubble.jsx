import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { Play, Pause, Mic, Loader2 } from 'lucide-react';
import { resolveMediaUrl } from '../services/api';
import { setAudioSessionType, AUDIO_SESSION_PLAYBACK } from '../utils/audioSession';
import {
  prefetchVoiceNote,
  getVoiceNoteObjectUrl,
  getVoiceNoteState,
  subscribeVoiceNote,
  retainVoiceObjectUrl,
  releaseVoiceObjectUrl,
} from '../utils/voiceCache';
import MessageTicks from './chat/MessageTicks';
import { formatVoiceDuration, normalizeWaveformBars } from './chat/chatUtils';

// Global tracker so only ONE voice message can play at a time across the entire chat
let activeVoiceAudio = null;
const PLAYBACK_RATES = [1, 1.5, 2];

export default function VoiceMessageBubble({
  messageId = null,
  voice,
  isMe,
  timestamp = '',
  tickStatus = null,
  isSending = false,
  isPlayed = false,
  wasListenedByPartner = false,
  onPlayed,
  bubbleRadiusClass = '',
}) {
  const audioRef = useRef(null);
  const playedNotifiedRef = useRef(false);

  // Store mutable props in refs so parent re-renders, speed changes, or listened acks NEVER tear down/pause audio
  const playbackRateRef = useRef(1);
  const isMeRef = useRef(isMe);
  const isPlayedRef = useRef(isPlayed);
  const onPlayedRef = useRef(onPlayed);
  const messageIdRef = useRef(messageId);

  isMeRef.current = isMe;
  isPlayedRef.current = isPlayed;
  onPlayedRef.current = onPlayed;
  messageIdRef.current = messageId;

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(Number(voice?.duration) || 0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loadError, setLoadError] = useState(false);

  playbackRateRef.current = playbackRate;

  const rawUrl = voice?.url || '';
  const isLocalBlob = rawUrl.startsWith('blob:');
  const remoteSrc = isLocalBlob ? rawUrl : resolveMediaUrl(rawUrl);

  // WhatsApp-style: voice notes are downloaded ahead of time and played from a local blob: URL
  const [cachedUrl, setCachedUrl] = useState(() => (isLocalBlob ? '' : getVoiceNoteObjectUrl(rawUrl)));
  const [downloadStatus, setDownloadStatus] = useState(() =>
    isLocalBlob ? 'ready' : getVoiceNoteState(rawUrl).status
  );
  const [waitingToPlay, setWaitingToPlay] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const pendingSrcRef = useRef('');
  const wantsPlayRef = useRef(false);
  const retainedRef = useRef('');
  const appliedSrcRef = useRef('');
  const restoreTimeRef = useRef(0);

  const retainLocal = (blobUrl) => {
    if (retainedRef.current === blobUrl) return;
    if (retainedRef.current) releaseVoiceObjectUrl(retainedRef.current);
    retainedRef.current = blobUrl || '';
    if (blobUrl) retainVoiceObjectUrl(blobUrl);
  };

  // src actually bound to the <audio> element (never swapped while playing)
  const [src, setSrc] = useState(() => cachedUrl || remoteSrc);
  const srcRef = useRef(src);
  srcRef.current = src;

  const syncAudioSrc = (audio, nextSrc) => {
    if (!audio) return;
    const normalized = nextSrc || '';
    if (appliedSrcRef.current === normalized) return;
    appliedSrcRef.current = normalized;
    if (normalized) {
      audio.src = normalized;
    } else {
      audio.removeAttribute('src');
      audio.load();
    }
  };

  // When a deferred local source is waiting and playback stops, swap to the local blob URL
  // while preserving paused seek position so resuming continues from the exact timestamp.
  const applyPendingSrc = (preservePosition = false) => {
    if (pendingSrcRef.current) {
      const next = pendingSrcRef.current;
      pendingSrcRef.current = '';
      const audio = audioRef.current;
      restoreTimeRef.current =
        preservePosition && audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0
          ? audio.currentTime
          : 0;
      srcRef.current = next;
      setSrc(next);
    }
  };

  // Reset visual/playback state ONLY when switching to a different voice note (rawUrl changes)
  useEffect(() => {
    wantsPlayRef.current = false;
    pendingSrcRef.current = '';
    restoreTimeRef.current = 0;
    setWaitingToPlay(false);
    setLoadError(false);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(Number(voice?.duration) || 0);
    playedNotifiedRef.current = false;

    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
    }

    if (isLocalBlob || !rawUrl) {
      setCachedUrl('');
      setDownloadStatus('ready');
      srcRef.current = remoteSrc;
      setSrc(remoteSrc);
      return undefined;
    }
    const applyReady = (objectUrl) => {
      if (!objectUrl) return;
      retainLocal(objectUrl);
      setCachedUrl(objectUrl);
      const el = audioRef.current;
      const busy = el && (!el.paused || wantsPlayRef.current);
      if (busy && srcRef.current !== objectUrl) {
        // Already playing (or about to play) the remote URL: switch after playback stops
        pendingSrcRef.current = objectUrl;
      } else if (srcRef.current !== objectUrl) {
        pendingSrcRef.current = '';
        restoreTimeRef.current =
          el && Number.isFinite(el.currentTime) && el.currentTime > 0 ? el.currentTime : 0;
        srcRef.current = objectUrl;
        setSrc(objectUrl);
      }
    };

    const initial = getVoiceNoteObjectUrl(rawUrl);
    if (initial) {
      setDownloadStatus('ready');
      applyReady(initial);
    } else {
      setCachedUrl('');
      srcRef.current = remoteSrc;
      setSrc(remoteSrc);
      setDownloadStatus(getVoiceNoteState(rawUrl).status);
    }

    const unsubscribe = subscribeVoiceNote(rawUrl, ({ status, objectUrl }) => {
      setDownloadStatus(status);
      if (status === 'ready' && objectUrl) applyReady(objectUrl);
      if (status === 'error' && wantsPlayRef.current) {
        wantsPlayRef.current = false;
        setWaitingToPlay(false);
        setLoadError(true);
      }
    });

    if (!initial) {
      prefetchVoiceNote(rawUrl, { priority: 'high' }).catch(() => {});
    }

    return () => {
      unsubscribe();
      if (retainedRef.current) {
        releaseVoiceObjectUrl(retainedRef.current);
        retainedRef.current = '';
      }
    };
  }, [rawUrl]);

  // Apply src changes to <audio> without resetting already-started playback when togglePlay set it imperatively
  useLayoutEffect(() => {
    setLoadError(false);
    syncAudioSrc(audioRef.current, src);
  }, [src]);

  const waveformBars = useMemo(
    () => normalizeWaveformBars(voice?.waveform, `${rawUrl}-${voice?.duration || 0}`, 28),
    [voice?.waveform, rawUrl, voice?.duration]
  );

  // Sync updated metadata duration without disturbing active playback
  useEffect(() => {
    const incomingDur = Number(voice?.duration);
    if (Number.isFinite(incomingDur) && incomingDur > 0) {
      setDuration((prev) => (prev > 0 ? prev : incomingDur));
    }
  }, [voice?.duration]);

  // Update playback rate smoothly without re-binding listeners or pausing audio
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      audio.playbackRate = playbackRate;
    } catch {
      // Ignore unsupported rate error
    }
  }, [playbackRate]);

  // Bind HTML5 <audio> listeners once for component lifetime so blob URL upgrades never pause playback
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;

    const syncDuration = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      if (restoreTimeRef.current > 0) {
        const target = restoreTimeRef.current;
        restoreTimeRef.current = 0;
        const clamped =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? Math.min(target, Math.max(0, audio.duration - 0.05))
            : target;
        try {
          audio.currentTime = clamped;
          setCurrentTime(clamped);
        } catch {
          // Non-blocking
        }
      }
    };
    const onTimeUpdate = () => {
      if (Number.isFinite(audio.currentTime)) {
        setCurrentTime(audio.currentTime);
      }
    };
    const onEnded = () => {
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      restoreTimeRef.current = 0;
      setPlaying(false);
      setBuffering(false);
      setCurrentTime(0);
      applyPendingSrc(false);
    };
    const onPause = () => {
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlaying(false);
      setBuffering(false);
      applyPendingSrc(true);
    };
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => {
      setBuffering(false);
      setWaitingToPlay(false);
    };
    const onPlay = () => {
      if (activeVoiceAudio && activeVoiceAudio !== audio) {
        activeVoiceAudio.pause();
      }
      activeVoiceAudio = audio;
      try {
        audio.muted = false;
        audio.volume = 1;
        audio.playbackRate = playbackRateRef.current;
      } catch {
        // Non-blocking
      }
      setLoadError(false);
      setPlaying(true);

      if (!isMeRef.current && !isPlayedRef.current && !playedNotifiedRef.current) {
        playedNotifiedRef.current = true;
        onPlayedRef.current?.(messageIdRef.current);
      }
    };
    const onError = () => {
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlaying(false);
      setBuffering(false);
      setWaitingToPlay(false);
      setLoadError(true);
    };

    audio.addEventListener('loadedmetadata', syncDuration);
    audio.addEventListener('durationchange', syncDuration);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('error', onError);

    return () => {
      if (activeVoiceAudio === audio) {
        audio.pause();
        activeVoiceAudio = null;
      }
      audio.removeEventListener('loadedmetadata', syncDuration);
      audio.removeEventListener('durationchange', syncDuration);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('error', onError);
    };
  }, []);

  // Keep audio.play() synchronous inside the user tap gesture (mandatory for iOS Safari / PWA)
  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !src) return;

    if (!audio.paused) {
      audio.pause();
      return;
    }

    if (waitingToPlay) {
      // Second tap while waiting for the download cancels the pending auto-play
      wantsPlayRef.current = false;
      setWaitingToPlay(false);
      return;
    }

    // Not downloaded yet: download with high priority, then play the local copy as soon as it arrives.
    if (!isLocalBlob && !cachedUrl && downloadStatus !== 'ready') {
      wantsPlayRef.current = true;
      setWaitingToPlay(true);
      setLoadError(false);
      setAudioSessionType(AUDIO_SESSION_PLAYBACK);
      prefetchVoiceNote(rawUrl, { priority: 'high' })
        .then((objectUrl) => {
          if (!wantsPlayRef.current) return;
          wantsPlayRef.current = false;
          const el = audioRef.current;
          if (!el || !objectUrl) {
            setWaitingToPlay(false);
            return;
          }
          retainLocal(objectUrl);
          if (srcRef.current !== objectUrl) {
            srcRef.current = objectUrl;
            pendingSrcRef.current = '';
            restoreTimeRef.current = 0;
            syncAudioSrc(el, objectUrl);
            setSrc(objectUrl);
          }
          try {
            el.muted = false;
            el.volume = 1;
            el.playbackRate = playbackRateRef.current;
          } catch {
            // Non-blocking
          }
          const p = el.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {
              setWaitingToPlay(false);
              setPlaying(false);
            });
          }
        })
        .catch(() => {
          // Download failed (flaky connection): show retry, next tap tries the download again
          wantsPlayRef.current = false;
          setWaitingToPlay(false);
          setLoadError(true);
        });
      return;
    }

    if (activeVoiceAudio && activeVoiceAudio !== audio) {
      activeVoiceAudio.pause();
    }
    activeVoiceAudio = audio;

    // Recover cleanly if a previous network hiccup or cold start left the audio element errored
    if (audio.error || loadError) {
      setLoadError(false);
      audio.load();
    }

    const effectiveDur =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;

    if (audio.ended || (effectiveDur > 0 && audio.currentTime >= effectiveDur - 0.05)) {
      audio.currentTime = 0;
      setCurrentTime(0);
    }

    try {
      audio.muted = false;
      audio.volume = 1;
      audio.playbackRate = playbackRateRef.current;
    } catch {
      // Non-blocking
    }

    // iOS Safari: make sure the session is in playback mode (not left in record mode after recording)
    setAudioSessionType(AUDIO_SESSION_PLAYBACK);

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (activeVoiceAudio === audio) activeVoiceAudio = null;
        setPlaying(false);
      });
    }
  };

  const handleSeek = (e) => {
    const audio = audioRef.current;
    if (!audio) return;
    const effectiveDur =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    if (!Number.isFinite(effectiveDur) || effectiveDur <= 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetTime = ratio * effectiveDur;
    if (Number.isFinite(targetTime)) {
      try {
        audio.currentTime = targetTime;
        setCurrentTime(targetTime);
      } catch {
        // Ignore seek before metadata ready
      }
    }
  };

  const cycleSpeed = (e) => {
    e.stopPropagation();
    const idx = PLAYBACK_RATES.indexOf(playbackRate);
    const nextRate = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    playbackRateRef.current = nextRate;
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      try {
        audioRef.current.playbackRate = nextRate;
      } catch {
        // Non-blocking
      }
    }
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const displayedSeconds = playing || currentTime > 0 ? currentTime : duration;
  const radius =
    bubbleRadiusClass || (isMe ? 'rounded-2xl rounded-br-sm' : 'rounded-2xl rounded-bl-sm');

  return (
    <div
      className={`w-[242px] sm:w-[272px] px-3 py-2.5 flex items-center gap-2.5 border select-none ${radius} ${
        isMe
          ? 'bg-brand-50 text-slate-900 border-brand-200/90'
          : 'bg-white text-slate-900 border-slate-200'
      }`}
    >
      <audio
        ref={audioRef}
        preload="auto"
        playsInline
        className="hidden"
      />

      {/* Play / Pause / Uploading Button */}
      <button
        type="button"
        onClick={togglePlay}
        disabled={isSending && !src}
        aria-label={waitingToPlay ? 'Downloading voice message' : playing ? 'Pause voice message' : 'Play voice message'}
        className={`relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
          isMe
            ? 'bg-brand-600 text-white hover:bg-brand-700'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
        }`}
      >
        {isSending || waitingToPlay || (playing && buffering) ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : playing ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current ml-0.5" />
        )}
        {/* Unlistened dot on incoming voice notes */}
        {!isMe && !isPlayed && !playing && (
          <span
            className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white"
            title="Unplayed voice note"
          />
        )}
      </button>

      {/* Waveform Scrubber + Footer Row */}
      <div className="flex-1 min-w-0 space-y-1.5">
        <div
          onClick={handleSeek}
          role="slider"
          aria-label="Voice message waveform"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          className="h-7 flex items-center gap-[2px] cursor-pointer py-0.5"
        >
          {waveformBars.map((amp, idx) => {
            const barPos = (idx + 0.5) / waveformBars.length;
            const filled = barPos <= progress;
            const heightPct = Math.max(22, Math.round(amp * 100));
            return (
              <span
                key={idx}
                style={{ height: `${heightPct}%` }}
                className={`flex-1 rounded-full transition-colors duration-75 ${
                  filled
                    ? isMe
                      ? 'bg-brand-600'
                      : 'bg-slate-700'
                    : isMe
                      ? 'bg-brand-200/95'
                      : 'bg-slate-200'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px] font-semibold tabular-nums">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`inline-flex items-center gap-1 ${
                isMe
                  ? wasListenedByPartner
                    ? 'text-sky-600'
                    : 'text-brand-800'
                  : isPlayed
                    ? 'text-slate-400'
                    : 'text-emerald-700'
              }`}
            >
              <Mic className="w-3 h-3 shrink-0" />
              <span>
                {isSending
                  ? 'Sending...'
                  : loadError
                    ? 'Tap to retry'
                    : formatVoiceDuration(displayedSeconds)}
              </span>
            </span>

            {/* Playback Speed Pill (1x / 1.5x / 2x) */}
            {!isSending && !loadError && (
              <button
                type="button"
                onClick={cycleSpeed}
                title="Change playback speed"
                className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold leading-none transition cursor-pointer ${
                  playbackRate > 1
                    ? isMe
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-800 text-white'
                    : isMe
                      ? 'bg-brand-100 text-brand-800 hover:bg-brand-200/80'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {playbackRate}x
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 text-[10px] text-slate-400 font-medium">
            {timestamp && <span>{timestamp}</span>}
            {isMe && <MessageTicks status={tickStatus} />}
          </div>
        </div>
      </div>
    </div>
  );
}
