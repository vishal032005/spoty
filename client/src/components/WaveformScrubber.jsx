import React, { useMemo, useRef, useState } from 'react';

function generateWaveformBars(seedStr, count = 52) {
  let h = 2166136261;
  const s = seedStr || 'spoty_default';
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars = [];
  for (let i = 0; i < count; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const rand = (h >>> 0) / 4294967295;
    // Musical intro/chorus/outro envelope blended with per-bar variation
    const pos = i / count;
    const envelope = 0.45 + 0.55 * Math.sin(pos * Math.PI);
    const height = Math.max(0.18, Math.min(1, (0.35 + rand * 0.65) * envelope));
    bars.push(height);
  }
  return bars;
}

export default function WaveformScrubber({ trackId, currentTime, duration, onSeek }) {
  const containerRef = useRef(null);
  const [hoverPercent, setHoverPercent] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const bars = useMemo(() => generateWaveformBars(trackId, 52), [trackId]);
  const safeDuration = duration && duration > 0 ? duration : 30;
  const progress = Math.max(0, Math.min(1, currentTime / safeDuration));

  const seekFromClientX = (clientX) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const handlePointerDown = (e) => {
    setIsDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0) {
      setHoverPercent(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
    }
    if (isDragging) {
      seekFromClientX(e.clientX);
    }
  };

  const handlePointerUp = () => {
    setIsDragging(false);
  };

  return (
    <div
      ref={containerRef}
      className="waveform-scrubber"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => { setHoverPercent(null); setIsDragging(false); }}
      role="slider"
      aria-label="Audio waveform seek bar"
      aria-valuemin={0}
      aria-valuemax={Math.round(safeDuration)}
      aria-valuenow={Math.round(currentTime)}
    >
      {bars.map((val, idx) => {
        const barRatio = (idx + 0.5) / bars.length;
        const isPlayed = barRatio <= progress;
        const isHovered = hoverPercent !== null && barRatio <= hoverPercent && !isPlayed;
        return (
          <span
            key={idx}
            className={`waveform-bar ${isPlayed ? 'played' : ''} ${isHovered ? 'hovered' : ''}`}
            style={{ height: `${Math.round(val * 100)}%` }}
          />
        );
      })}
    </div>
  );
}
