import { useEffect, useRef, useState } from "react";
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatTime } from "../utils/format";
import { Tooltip } from "./Tooltip";

interface WaveformPlayerProps {
  audioUrl: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  playbackRate: number;
  darkMode: boolean;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onSkip: (deltaSeconds: number) => void;
  onChangeRate: (rate: number) => void;
  onVolumeChange: (volume: number) => void;
}

const RATES = [0.75, 1, 1.25, 1.5, 2];
const BAR_COUNT = 140;
const peaksCache = new Map<string, number[]>();

export function WaveformPlayer({
  audioUrl,
  currentTime,
  duration,
  isPlaying,
  playbackRate,
  darkMode,
  onTogglePlay,
  onSeek,
  onSkip,
  onChangeRate,
  onVolumeChange,
}: WaveformPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(
    () => peaksCache.get(audioUrl) ?? null
  );
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);

  // Decode audio peaks client-side for a real studio waveform
  useEffect(() => {
    const cached = peaksCache.get(audioUrl);
    if (cached) {
      setPeaks(cached);
      return;
    }

    let cancelled = false;
    setPeaks(null);

    const controller = new AbortController();
    fetch(audioUrl, { signal: controller.signal })
      .then((r) => r.arrayBuffer())
      .then(async (buf) => {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(buf);
          const channel = decoded.getChannelData(0);
          const blockSize = Math.max(1, Math.floor(channel.length / BAR_COUNT));
          const computed: number[] = [];
          let maxVal = 0.01;

          for (let i = 0; i < BAR_COUNT; i++) {
            const start = i * blockSize;
            const end = Math.min(channel.length, start + blockSize);
            let sum = 0;
            // Sample every 8th frame for speed on long 30-min MP3s
            const step = Math.max(1, Math.floor((end - start) / 120));
            let count = 0;
            for (let j = start; j < end; j += step) {
              sum += Math.abs(channel[j]);
              count++;
            }
            const avg = count > 0 ? sum / count : 0;
            if (avg > maxVal) maxVal = avg;
            computed.push(avg);
          }

          const normalized = computed.map((v) =>
            Math.max(0.1, Math.pow(v / maxVal, 0.72))
          );
          if (!cancelled) {
            peaksCache.set(audioUrl, normalized);
            setPeaks(normalized);
          }
        } finally {
          ctx.close().catch(() => {});
        }
      })
      .catch(() => {
        // Fallback waveform will render cleanly if decode fails
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [audioUrl]);

  // Draw crisp HiDPI waveform on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const width = container.clientWidth;
    const height = 44;
    if (width <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const bars =
      peaks ??
      Array.from({ length: BAR_COUNT }, (_, i) => {
        const wave = Math.sin(i * 0.25) * 0.25 + Math.cos(i * 0.11) * 0.15;
        return Math.max(0.16, 0.42 + wave);
      });

    const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
    const gap = 2;
    const barWidth = Math.max(1.5, (width - gap * (bars.length - 1)) / bars.length);

    const playedColor = darkMode ? "#ee6340" : "#d94e2a";
    const hoverColor = darkMode ? "#858279" : "#b8b4a8";
    const unplayedColor = darkMode ? "#4c4b44" : "#d8d5cb";

    bars.forEach((amp, i) => {
      const ratio = i / bars.length;
      const x = i * (barWidth + gap);
      const barHeight = Math.max(4, amp * (height - 8));
      const y = (height - barHeight) / 2;

      if (ratio <= progress) {
        ctx.fillStyle = playedColor;
      } else if (hoverRatio != null && ratio <= hoverRatio) {
        ctx.fillStyle = hoverColor;
      } else {
        ctx.fillStyle = unplayedColor;
      }

      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barHeight, 1.5);
      ctx.fill();
    });

    // Playhead hairline
    if (duration > 0) {
      const px = Math.min(width - 1, Math.max(0, progress * width));
      ctx.fillStyle = playedColor;
      ctx.fillRect(px, 2, 1.5, height - 4);
    }
  }, [peaks, currentTime, duration, hoverRatio, darkMode]);

  const getRatioFromClientX = (clientX: number): number | null => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handlePointerSeek = (clientX: number) => {
    const ratio = getRatioFromClientX(clientX);
    if (ratio == null || duration <= 0) return;
    setHoverRatio(ratio);
    onSeek(ratio * duration);
  };

  const cycleRate = () => {
    const idx = RATES.indexOf(playbackRate);
    const next = RATES[(idx + 1) % RATES.length];
    onChangeRate(next);
  };

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      onVolumeChange(volume || 1);
    } else {
      setMuted(true);
      onVolumeChange(0);
    }
  };

  return (
    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-4 py-3 backdrop-blur-md sm:px-6">
      <div className="mx-auto flex max-w-4xl items-center gap-3 sm:gap-4">
        {/* Transport controls */}
        <div className="flex shrink-0 items-center gap-1">
          <Tooltip label="Back 10 seconds (←)" position="top" align="left">
            <button
              onClick={() => onSkip(-10)}
              className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1.5 text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              aria-label="Skip back 10 seconds"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="font-mono-tabular text-[10.5px] font-medium">10</span>
            </button>
          </Tooltip>

          <Tooltip label={isPlaying ? "Pause (Space)" : "Play (Space)"} position="top">
            <button
              onClick={onTogglePlay}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--bg-surface)] shadow-sm transition-transform hover:scale-[1.03] active:scale-[0.97]"
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              )}
            </button>
          </Tooltip>

          <Tooltip label="Forward 10 seconds (→)" position="top">
            <button
              onClick={() => onSkip(10)}
              className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1.5 text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              aria-label="Skip forward 10 seconds"
            >
              <span className="font-mono-tabular text-[10.5px] font-medium">10</span>
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>

        {/* Current time */}
        <span className="font-mono-tabular hidden w-12 shrink-0 text-right text-[12px] text-[var(--ink-secondary)] sm:inline">
          {formatTime(currentTime)}
        </span>

        {/* Interactive Canvas Waveform (click or drag to scrub) */}
        <div
          ref={containerRef}
          onPointerDown={(e) => {
            if (e.button !== 0 || duration <= 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setIsDragging(true);
            handlePointerSeek(e.clientX);
          }}
          onPointerMove={(e) => {
            const ratio = getRatioFromClientX(e.clientX);
            if (ratio == null) return;
            setHoverRatio(ratio);
            if (isDragging && duration > 0) {
              onSeek(ratio * duration);
            }
          }}
          onPointerUp={(e) => {
            if (!isDragging) return;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            setIsDragging(false);
          }}
          onPointerCancel={(e) => {
            if (!isDragging) return;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            setIsDragging(false);
          }}
          onPointerLeave={() => {
            if (!isDragging) setHoverRatio(null);
          }}
          className={`relative flex h-11 flex-1 touch-none select-none items-center ${
            isDragging ? "cursor-grabbing" : "cursor-pointer"
          }`}
          role="slider"
          aria-label="Audio playback progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
        >
          <canvas ref={canvasRef} className="block w-full" />
          {hoverRatio != null && duration > 0 && (
            <div
              className="font-mono-tabular pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-[var(--ink-primary)] px-1.5 py-0.5 text-[10.5px] text-[var(--bg-surface)] shadow-sm"
              style={{ left: `${hoverRatio * 100}%` }}
            >
              {formatTime(hoverRatio * duration)}
            </div>
          )}
        </div>

        {/* Duration */}
        <span className="font-mono-tabular hidden w-12 shrink-0 text-[12px] text-[var(--ink-muted)] sm:inline">
          {formatTime(duration)}
        </span>

        {/* Speed & Volume */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip label="Playback speed" position="top">
            <button
              onClick={cycleRate}
              className="font-mono-tabular rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
            >
              {playbackRate}×
            </button>
          </Tooltip>

          <div className="hidden items-center gap-1 md:flex">
            <Tooltip label={muted ? "Unmute audio" : "Mute audio"} position="top" align="right">
              <button
                onClick={toggleMute}
                className="rounded-md p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                aria-label={muted ? "Unmute" : "Mute"}
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
            </Tooltip>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                setMuted(v === 0);
                onVolumeChange(v);
              }}
              className="h-1 w-16 cursor-pointer accent-[var(--accent)]"
              aria-label="Volume"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
