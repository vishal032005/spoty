import React, { useState, useEffect, useRef } from 'react';
import { X, Music } from 'lucide-react';
import { useAudio } from '../context/AudioContext';
import { API_BASE } from '../config';

function cleanTrackMeta(title, artist) {
  const cleanTitle = (title || '')
    .replace(/^(full\s+)?(video|song|audio|lyric(al)?\s+video)\s*[:|-]\s*/i, '')
    .replace(/\s*[\(\[](from|feat\.|ft\.|official|video|audio|lyric|lyrics|full\s+song|hd|4k|remix).*?[\)\]]/gi, '')
    .replace(/\|\s*.*$/g, '')
    .trim();
  const primaryArtist = (artist || '').split(',')[0].split('&')[0].trim();
  return { cleanTitle: cleanTitle || title, primaryArtist };
}

async function fetchLrclibDirect(title, artist, duration) {
  const { cleanTitle, primaryArtist } = cleanTrackMeta(title, artist);

  // 1. Exact get on cleaned title + primary artist
  try {
    const res = await fetch(
      `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}&duration=${Math.round(duration || 0)}`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.syncedLyrics || data.plainLyrics) {
        return { plain: data.plainLyrics || null, synced: data.syncedLyrics || null };
      }
    }
  } catch {}

  // 2. Fuzzy search fallback on lrclib.net/api/search
  try {
    const q = `${cleanTitle} ${primaryArtist}`.trim();
    const res = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) {
        const best = list.find(item => item.syncedLyrics) || list.find(item => item.plainLyrics);
        if (best) {
          return { plain: best.plainLyrics || null, synced: best.syncedLyrics || null };
        }
      }
    }
  } catch {}

  return null;
}

export default function LyricsPanel({ isOpen, onClose }) {
  const { currentTrack, currentTime, seek } = useAudio();
  const [lyrics, setLyrics] = useState(null);
  const [loading, setLoading] = useState(false);
  const [activeLine, setActiveLine] = useState(-1);
  const lyricsRef = useRef(null);

  useEffect(() => {
    if (!currentTrack || !isOpen) return;
    let cancelled = false;
    setLoading(true);
    setLyrics(null);

    const { title, subtitle: artist, duration } = currentTrack;

    fetchLrclibDirect(title, artist, duration).then(direct => {
      if (cancelled) return;
      if (direct) {
        setLyrics(direct);
        setLoading(false);
        return;
      }
      const { cleanTitle, primaryArtist } = cleanTrackMeta(title, artist);
      fetch(`${API_BASE}/api/lyrics?title=${encodeURIComponent(cleanTitle)}&artist=${encodeURIComponent(primaryArtist)}&duration=${Math.round(duration || 0)}`)
        .then(r => r.json())
        .then(data => {
          if (!cancelled) {
            setLyrics(data.lyrics || null);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLyrics(null);
            setLoading(false);
          }
        });
    });

    return () => { cancelled = true; };
  }, [currentTrack?.id, isOpen]);

  const parsedLines = React.useMemo(() => {
    if (!lyrics?.synced) return null;
    return lyrics.synced.split('\n').map(line => {
      const match = line.match(/^\[(\d+):(\d+\.\d+)\]\s*(.*)/);
      if (!match) return null;
      const time = parseInt(match[1], 10) * 60 + parseFloat(match[2]);
      return { time, text: match[3] };
    }).filter(Boolean);
  }, [lyrics]);

  useEffect(() => {
    if (!parsedLines) return;
    let idx = -1;
    for (let i = 0; i < parsedLines.length; i++) {
      if (parsedLines[i].time <= currentTime) idx = i;
      else break;
    }
    setActiveLine(idx);
  }, [currentTime, parsedLines]);

  useEffect(() => {
    if (activeLine < 0 || !lyricsRef.current) return;
    const el = lyricsRef.current.querySelector(`[data-idx="${activeLine}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLine]);

  return (
    <div className={`lyrics-panel ${isOpen ? 'open' : ''}`}>
      <div className="lyrics-panel-header">
        <div>
          <h3 className="lyrics-panel-title">Synced Lyrics</h3>
          {currentTrack && (
            <p className="lyrics-panel-track">
              {currentTrack.title} &mdash; {currentTrack.subtitle}
            </p>
          )}
        </div>
        <button className="lyrics-close-btn" onClick={onClose}><X size={20} /></button>
      </div>

      <div className="lyrics-content" ref={lyricsRef}>
        {!currentTrack && (
          <div className="lyrics-placeholder">
            <Music size={48} />
            <p>Play a song to see lyrics</p>
          </div>
        )}
        {currentTrack && loading && (
          <div className="lyrics-loading">
            <div className="pulsing-loader"></div>
            <p>Fetching synced lyrics...</p>
          </div>
        )}
        {currentTrack && !loading && !lyrics && (
          <div className="lyrics-placeholder">
            <Music size={48} />
            <p>No lyrics found for this track</p>
          </div>
        )}
        {parsedLines && (
          <div className="synced-lyrics">
            {parsedLines.map((line, i) => (
              <p
                key={i}
                data-idx={i}
                onClick={() => seek(line.time)}
                className={`lyric-line clickable-lyric ${i === activeLine ? 'active-lyric' : ''}`}
                title="Tap to jump to this line"
              >
                {line.text || '\u00A0'}
              </p>
            ))}
          </div>
        )}
        {!parsedLines && lyrics?.plain && (
          <div className="plain-lyrics">
            {lyrics.plain.split('\n').map((line, i) => (
              <p key={i} className="lyric-line">{line || '\u00A0'}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
