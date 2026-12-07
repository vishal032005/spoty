import React, { useState, useEffect } from 'react';
import { Download, Play, Pause, Trash2, HardDrive, WifiOff } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { useAudio } from '../context/AudioContext';
import { API_BASE } from '../config';
import { matchSmartAudioStream } from '../utils/saavnDecrypt';

const DOWNLOADS_KEY = 'spoty_downloaded_tracks';
const WEB_CACHE_NAME = 'spoty-offline-audio-v1';

export function getDownloadedTracks() {
  try {
    const saved = localStorage.getItem(DOWNLOADS_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch {
    return [];
  }
}

export async function resolveOfflinePlaybackUrl(track) {
  if (!track?.id) return null;
  const existing = getDownloadedTracks().find(t => t.id === track.id);
  if (!existing) return null;

  if (Capacitor.isNativePlatform() && existing.localPath) {
    try {
      await Filesystem.stat({ path: existing.localPath, directory: Directory.Data });
      const uriRes = await Filesystem.getUri({ path: existing.localPath, directory: Directory.Data });
      return uriRes.uri || existing.localUri || null;
    } catch {
      return null;
    }
  }

  if ('caches' in window && existing.previewUrl) {
    try {
      const cache = await caches.open(WEB_CACHE_NAME);
      const cached = await cache.match(existing.previewUrl);
      if (cached) {
        const blob = await cached.blob();
        return URL.createObjectURL(blob);
      }
    } catch {}
  }

  return null;
}

export async function downloadTrack(track, onProgress, onDone, onError) {
  if (!track) {
    onError?.('Invalid track.');
    return;
  }

  let downloadUrl = track.previewUrl || '';
  const isYT = track.id?.startsWith('yt_') ||
               downloadUrl.startsWith('youtube:') ||
               downloadUrl.startsWith('/api/stream/youtube') ||
               downloadUrl.includes('youtube.com');

  if (isYT || !downloadUrl || downloadUrl.startsWith('youtube:') || downloadUrl.startsWith('/api/')) {
    onProgress?.(5);
    const matched = await matchSmartAudioStream(track);
    if (matched?.audioUrl) {
      downloadUrl = matched.audioUrl;
    } else if (downloadUrl.startsWith('/api/')) {
      downloadUrl = `${API_BASE}${downloadUrl}`;
    } else if (downloadUrl.startsWith('youtube:')) {
      const vid = downloadUrl.replace('youtube:', '');
      downloadUrl = `${API_BASE}/api/stream/youtube?id=${encodeURIComponent(vid)}`;
    } else {
      onError?.('Audio stream unavailable for this video. Search song name directly for 320kbps download.');
      return;
    }
  }

  const safeId = (track.id || `trk_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
  const relativePath = `offline_tracks/${safeId}.mp4`;

  try {
    onProgress?.(10);

    if (Capacitor.isNativePlatform()) {
      try {
        await Filesystem.mkdir({ path: 'offline_tracks', directory: Directory.Data, recursive: true });
      } catch {}

      let listenerHandle = null;
      try {
        listenerHandle = await Filesystem.addListener('progress', (prog) => {
          if (prog.url === downloadUrl && prog.contentLength > 0) {
            const pct = Math.min(99, Math.round((prog.bytes / prog.contentLength) * 100));
            onProgress?.(pct);
          }
        });

        await Filesystem.downloadFile({
          url: downloadUrl,
          path: relativePath,
          directory: Directory.Data,
          progress: true,
          recursive: true
        });
      } finally {
        try { await listenerHandle?.remove(); } catch {}
      }

      const uriRes = await Filesystem.getUri({ path: relativePath, directory: Directory.Data });
      const statRes = await Filesystem.stat({ path: relativePath, directory: Directory.Data }).catch(() => ({ size: 0 }));

      if (!statRes.size || statRes.size < 1024) {
        try { await Filesystem.deleteFile({ path: relativePath, directory: Directory.Data }); } catch {}
        throw new Error('Downloaded file was empty or blocked by server');
      }

      const existing = getDownloadedTracks().filter(t => t.id !== track.id);
      const toSave = {
        id: track.id,
        title: track.title,
        subtitle: track.subtitle,
        image: track.image,
        tag: isYT ? 'Offline 320kbps (Smart Match)' : track.tag,
        duration: track.duration,
        previewUrl: downloadUrl,
        localPath: relativePath,
        localUri: uriRes.uri,
        fileSize: statRes.size || 0,
        offlineReady: true,
        downloadedAt: Date.now()
      };
      localStorage.setItem(DOWNLOADS_KEY, JSON.stringify([toSave, ...existing].slice(0, 200)));

      onProgress?.(100);
      onDone?.();
      return;
    }

    const response = await fetch(downloadUrl);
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
        onProgress?.(Math.min(99, Math.round((received / total) * 100)));
      }
    }

    const blob = new Blob(chunks, { type: 'audio/mp4' });
    if (blob.size < 1024) throw new Error('Empty audio stream');

    if ('caches' in window) {
      try {
        const cache = await caches.open(WEB_CACHE_NAME);
        await cache.put(downloadUrl, new Response(blob, { headers: { 'Content-Type': 'audio/mp4' } }));
      } catch {}
    }

    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = (track.title || 'track').replace(/[^a-zA-Z0-9\u0900-\u097F\s\-_]/g, '').trim();
    a.download = `${safeTitle || 'track'}.mp4`;
    a.href = blobUrl;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);

    const existing = getDownloadedTracks().filter(t => t.id !== track.id);
    const toSave = {
      id: track.id,
      title: track.title,
      subtitle: track.subtitle,
      image: track.image,
      tag: isYT ? 'Offline 320kbps (Smart Match)' : track.tag,
      duration: track.duration,
      previewUrl: downloadUrl,
      fileSize: blob.size,
      offlineReady: true,
      downloadedAt: Date.now()
    };
    localStorage.setItem(DOWNLOADS_KEY, JSON.stringify([toSave, ...existing].slice(0, 200)));

    onProgress?.(100);
    onDone?.();
  } catch (err) {
    console.error('[Download] Error:', err);
    onError?.('Download failed for this track. Try playing or searching song title.');
  }
}

export default function DownloadedSongsPage() {
  const { currentTrack, isPlaying, playTrack, togglePlayPause } = useAudio();
  const [downloads, setDownloads] = useState([]);

  const refresh = () => setDownloads(getDownloadedTracks());

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 2000);
    return () => clearInterval(interval);
  }, []);

  const handleDelete = async (track) => {
    if (Capacitor.isNativePlatform() && track.localPath) {
      try {
        await Filesystem.deleteFile({ path: track.localPath, directory: Directory.Data });
      } catch {}
    }
    if ('caches' in window && track.previewUrl) {
      try {
        const cache = await caches.open(WEB_CACHE_NAME);
        await cache.delete(track.previewUrl);
      } catch {}
    }
    const updated = getDownloadedTracks().filter(t => t.id !== track.id);
    localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(updated));
    setDownloads(updated);
  };

  const formatTime = (secs) => {
    if (!secs || isNaN(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const formatSize = (bytes) => {
    if (!bytes) return '';
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="liked-songs-page">
      <div className="liked-songs-header" style={{ background: 'linear-gradient(135deg, #1a4a3a 0%, #121212 100%)' }}>
        <div className="liked-header-icon" style={{ background: '#1ed760' }}>
          <Download size={48} color="#000" />
        </div>
        <div className="liked-header-info">
          <span className="liked-header-type">OFFLINE LIBRARY</span>
          <h1 className="liked-header-title">Downloads</h1>
          <p className="liked-header-sub">
            {downloads.length} song{downloads.length !== 1 ? 's' : ''} saved locally on device &bull; Plays without internet
          </p>
        </div>
      </div>

      <div className="liked-songs-list">
        {downloads.length === 0 ? (
          <div className="search-empty-state" style={{ padding: '60px 24px', textAlign: 'center' }}>
            <WifiOff size={48} color="#535353" style={{ marginBottom: 16 }} />
            <h3>No offline downloads yet</h3>
            <p>Tap the <strong>⬇</strong> button on any song to save it directly on your phone for offline playback.</p>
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
                  <button
                    className="row-play-btn"
                    onClick={e => {
                      e.stopPropagation();
                      isCurrent ? togglePlayPause() : playTrack(track, downloads);
                    }}
                  >
                    {isCurrent && isPlaying ? <Pause size={14} fill="#fff" /> : <Play size={14} fill="#fff" />}
                  </button>
                </div>
                <img
                  src={track.image}
                  alt={track.title}
                  className="row-thumb"
                  onError={e => { e.target.style.background = '#333'; }}
                />
                <div className="liked-row-info">
                  <span className={`row-title ${isCurrent ? 'text-accent' : ''}`}>{track.title}</span>
                  <span className="row-artist">{track.subtitle}</span>
                </div>
                <span className="row-tag-badge" style={{ color: '#1ed760', border: '1px solid #1ed760', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <HardDrive size={11} />
                  {track.fileSize ? `Offline (${formatSize(track.fileSize)})` : 'Offline'}
                </span>
                <span className="row-duration">{formatTime(track.duration)}</span>
                <button
                  className="row-like-btn"
                  title="Delete offline file"
                  onClick={e => { e.stopPropagation(); handleDelete(track); }}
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
