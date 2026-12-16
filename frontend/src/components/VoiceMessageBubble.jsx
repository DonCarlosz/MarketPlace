import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Play, Pause, Mic, Loader2 } from 'lucide-react';
import { resolveMediaUrl } from '../services/api';
import { setAudioSessionType, AUDIO_SESSION_PLAYBACK } from '../utils/audioSession';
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
  const src = rawUrl.startsWith('blob:') ? rawUrl : resolveMediaUrl(rawUrl);

  const waveformBars = useMemo(
    () => normalizeWaveformBars(voice?.waveform, `${rawUrl}-${voice?.duration || 0}`, 28),
    [voice?.waveform, rawUrl, voice?.duration]
  );

  // Reset playback visual state ONLY when the audio source URL actually changes
  useEffect(() => {
    setLoadError(false);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(Number(voice?.duration) || 0);
    playedNotifiedRef.current = false;
  }, [src]);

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

  // Bind HTML5 <audio> listeners strictly to [src] so re-renders NEVER pause playback
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;

    const syncDuration = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => {
      if (Number.isFinite(audio.currentTime)) {
        setCurrentTime(audio.currentTime);
      }
    };
    const onEnded = () => {
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlaying(false);
      setCurrentTime(0);
    };
    const onPause = () => {
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
      setPlaying(false);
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
      setLoadError(true);
    };

    audio.addEventListener('loadedmetadata', syncDuration);
    audio.addEventListener('durationchange', syncDuration);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);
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
      audio.removeEventListener('error', onError);
    };
  }, [src]);

  // Keep audio.play() synchronous inside the user tap gesture (mandatory for iOS Safari / PWA)
  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !src) return;

    if (!audio.paused) {
      audio.pause();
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
        src={src}
        preload="metadata"
        playsInline
        className="hidden"
      />

      {/* Play / Pause / Uploading Button */}
      <button
        type="button"
        onClick={togglePlay}
        disabled={isSending && !src}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition cursor-pointer ${
          isMe
            ? 'bg-brand-600 text-white hover:bg-brand-700'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
        }`}
      >
        {isSending ? (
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
