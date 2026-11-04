import React, { useState, useEffect } from 'react';
import { Download, Play, Pause, Trash2, Music } from 'lucide-react';
import { useAudio } from '../context/AudioContext';

// --- Download Manager Utility ---
// Saves audio file to device using anchor click + blob URL
// Metadata stored in localStorage for offline listing
const DOWNLOADS_KEY = 'spoty_downloaded_tracks';

export function getDownloadedTracks() {
  try {
    const saved = localStorage.getItem(DOWNLOADS_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch {
    return [];
  }
}

export async function downloadTrack(track, onProgress, onDone, onError) {
  if (!track?.previewUrl || track.previewUrl.startsWith('youtube:') || track.previewUrl.startsWith('/api/')) {
    onError?.('This track cannot be downloaded (YouTube-only stream).');
    return;
  }

  try {
    onProgress?.(0);

    const response = await fetch(track.previewUrl);
    if (!response.ok) throw new Error('Failed to fetch audio');

    const contentLength = response.headers.get('content-length');
    const total = contentLength ? parseInt(contentLength, 10) : 0;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (total > 0) {
        onProgress?.(Math.round((received / total) * 100));
      }
    }

    const blob = new Blob(chunks, { type: 'audio/mp4' });
    const blobUrl = URL.createObjectURL(blob);

    // Trigger download
    const a = document.createElement('a');
    const safeTitle = (track.title || 'track').replace(/[^a-zA-Z0-9\u0900-\u097F\s\-_]/g, '').trim();
    a.download = `${safeTitle}.mp4`;
    a.href = blobUrl;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);

    // Save metadata to localStorage
    const existing = getDownloadedTracks();
    const alreadySaved = existing.some(t => t.id === track.id);
    if (!alreadySaved) {
      const toSave = {
        id: track.id,
        title: track.title,
        subtitle: track.subtitle,
        image: track.image,
        tag: track.tag,
        duration: track.duration,
        previewUrl: track.previewUrl, // CDN URL — still needed to replay from cache
        downloadedAt: Date.now()
      };
      localStorage.setItem(DOWNLOADS_KEY, JSON.stringify([toSave, ...existing].slice(0, 100)));
    }

    onProgress?.(100);
    onDone?.();
  } catch (err) {
    console.error('[Download] Error:', err);
    onError?.('Download failed. Check your connection and try again.');
  }
}

// --- Downloads Page Component ---
export default function DownloadedSongsPage() {
  const { currentTrack, isPlaying, playTrack, togglePlayPause } = useAudio();
  const [downloads, setDownloads] = useState([]);

  const refresh = () => setDownloads(getDownloadedTracks());

  useEffect(() => {
    refresh();
    // Poll localStorage so changes from other tabs also reflect
    const interval = setInterval(refresh, 2000);
    return () => clearInterval(interval);
  }, []);

  const handleDelete = (trackId) => {
    const updated = getDownloadedTracks().filter(t => t.id !== trackId);
    localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(updated));
    setDownloads(updated);
  };

  const formatTime = (secs) => {
    if (!secs || isNaN(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className="liked-songs-page">
      <div className="liked-songs-header" style={{ background: 'linear-gradient(135deg, #1a4a3a 0%, #121212 100%)' }}>
        <div className="liked-header-icon" style={{ background: '#1ed760' }}>
          <Download size={48} color="#000" />
        </div>
        <div className="liked-header-info">
          <span className="liked-header-type">PLAYLIST</span>
          <h1 className="liked-header-title">Downloads</h1>
          <p className="liked-header-sub">
            {downloads.length} song{downloads.length !== 1 ? 's' : ''} saved for offline listening
          </p>
        </div>
      </div>

      <div className="liked-songs-list">
        {downloads.length === 0 ? (
          <div className="search-empty-state" style={{ padding: '60px 24px', textAlign: 'center' }}>
            <Download size={48} color="#535353" style={{ marginBottom: 16 }} />
            <h3>No downloads yet</h3>
            <p>Tap the <strong>⬇</strong> button on any JioSaavn song to save it for offline listening.</p>
          </div>
        ) : (
          downloads.map((track, idx) => {
            const isCurrent = currentTrack?.id === track.id;
            return (
              <div
                key={track.id}
                className={`liked-track-row ${isCurrent ? 'active' : ''}`}
                onClick={() => {
                  if (isCurrent) togglePlayPause();
                  else playTrack(track, downloads);
                }}
              >
                <div className="liked-row-index">
                  <span className="track-number">{idx + 1}</span>
                  <button className="row-play-btn" onClick={e => { e.stopPropagation(); isCurrent ? togglePlayPause() : playTrack(track, downloads); }}>
                    {isCurrent && isPlaying ? <Pause size={14} fill="#fff" /> : <Play size={14} fill="#fff" />}
                  </button>
                </div>
                <img src={track.image} alt={track.title} className="row-thumb" onError={e => { e.target.src = ''; e.target.style.background = '#333'; }} />
                <div className="liked-row-info">
                  <span className={`row-title ${isCurrent ? 'text-accent' : ''}`}>{track.title}</span>
                  <span className="row-artist">{track.subtitle}</span>
                </div>
                <span className="row-tag-badge" style={{ color: '#1ed760', border: '1px solid #1ed760' }}>
                  <Download size={10} style={{ display: 'inline', marginRight: 3 }} />
                  Offline
                </span>
                <span className="row-duration">{formatTime(track.duration)}</span>
                <button
                  className="row-like-btn"
                  title="Remove download"
                  onClick={e => { e.stopPropagation(); handleDelete(track.id); }}
                  style={{ color: '#ff4444' }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

