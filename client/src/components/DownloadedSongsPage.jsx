import React, { useState, useEffect } from 'react';
import { Download, Play, Pause, Trash2, HardDrive, WifiOff, FolderOpen } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { useAudio } from '../context/AudioContext';
import { API_BASE } from '../config';
import { matchSmartAudioStream } from '../utils/saavnDecrypt';
import { NativeAudio, isNativeAndroid } from '../utils/nativeAudio';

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

  if (isNativeAndroid()) {
    const uriToCheck = existing.contentUri || existing.localUri;
    if (uriToCheck) {
      const ok = await NativeAudio.checkUriExists(uriToCheck);
      if (ok) return uriToCheck;
    }
    if (existing.localPath) {
      try {
        await Filesystem.stat({ path: existing.localPath, directory: Directory.Data });
        const uriRes = await Filesystem.getUri({ path: existing.localPath, directory: Directory.Data });
        return uriRes.uri || existing.localUri || null;
      } catch {}
    }
    return null;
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

  try {
    onProgress?.(10);

    if (isNativeAndroid()) {
      const safeFileTitle = (track.title || 'Spoty Track')
        .replace(/[^\w\s\u0900-\u097F-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      let listenerHandle = null;
      let result = null;
      try {
        listenerHandle = await NativeAudio.addListener('downloadProgress', (prog) => {
          if (prog.trackId === track.id && typeof prog.percent === 'number') {
            onProgress?.(prog.percent);
          }
        });

        result = await NativeAudio.downloadToPublicMusic({
          url: downloadUrl,
          fileName: safeFileTitle || `spoty_${Date.now()}`,
          title: track.title || 'Spoty Track',
          artist: track.subtitle || 'Spoty Music',
          trackId: track.id || ''
        });
      } finally {
        try { await listenerHandle?.remove(); } catch {}
      }

      if (!result?.uri) {
        throw new Error('Failed to save to phone Music storage');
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
        contentUri: result.uri,
        localUri: result.uri,
        displayPath: result.displayPath || `Music/Spoty/${safeFileTitle}.m4a`,
        fileSize: result.fileSize || 0,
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
    a.download = `${safeTitle || 'track'}.m4a`;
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
    if (isNativeAndroid()) {
      const uriToDelete = track.contentUri || track.localUri;
      if (uriToDelete) {
        await NativeAudio.deleteMediaUri(uriToDelete);
      }
      if (track.localPath) {
        try {
          await Filesystem.deleteFile({ path: track.localPath, directory: Directory.Data });
        } catch {}
      }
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
    if (!bytes) return 'Offline';
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="sc-home-page">
      <div className="sc-hero-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="sc-brand-pill">
            <HardDrive size={14} color="#ff5500" />
            <span>PHONE STORAGE &bull; MUSIC/SPOTY</span>
          </div>
          <h1 className="home-greeting" style={{ marginBottom: 4 }}>Downloads</h1>
          <p className="home-subtext">
            {downloads.length} track{downloads.length !== 1 ? 's' : ''} saved in Music/Spoty &bull; Plays offline
          </p>
        </div>

        {downloads.length > 0 && (
          <button
            className="sc-dl-play-all-btn"
            onClick={() => playTrack(downloads[0], downloads)}
            title="Play All Offline"
          >
            <Play size={22} fill="#fff" />
          </button>
        )}
      </div>

      {downloads.length === 0 ? (
        <div className="liked-empty-state">
          <WifiOff size={56} className="liked-empty-icon" />
          <h2>No offline downloads yet</h2>
          <p>Tap the <strong>⬇</strong> button on any song card to save it directly to your phone&apos;s <strong>Music/Spoty</strong> folder.</p>
        </div>
      ) : (
        <div className="sc-stream-feed">
          {downloads.map((track) => {
            const isCurrent = currentTrack?.id === track.id;
            return (
              <div
                key={track.id}
                className={`sc-stream-card ${isCurrent ? 'active' : ''}`}
                onClick={() => {
                  if (isCurrent) togglePlayPause();
                  else playTrack(track, downloads);
                }}
              >
                <div className="sc-card-top">
                  <div className="sc-card-art-wrap">
                    <img
                      src={track.image}
                      alt={track.title}
                      className="sc-card-art"
                      onError={e => { e.target.style.background = '#333'; }}
                    />
                    <button
                      className="sc-card-play-overlay"
                      onClick={e => {
                        e.stopPropagation();
                        isCurrent ? togglePlayPause() : playTrack(track, downloads);
                      }}
                    >
                      {isCurrent && isPlaying ? <Pause size={18} fill="#fff" /> : <Play size={18} fill="#fff" />}
                    </button>
                  </div>

                  <div className="sc-card-meta">
                    <div className={`sc-card-title ${isCurrent ? 'sc-accent' : ''}`}>{track.title}</div>
                    <div className="sc-card-artist">{track.subtitle}</div>
                    <div className="sc-dl-submeta">
                      <span className="sc-dl-pill">{formatSize(track.fileSize)}</span>
                      <span>{formatTime(track.duration)}</span>
                      {track.displayPath && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <FolderOpen size={11} />
                          Music/Spoty
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="sc-card-actions" onClick={e => e.stopPropagation()}>
                    <button
                      className="sc-action-btn"
                      title="Delete from phone storage"
                      onClick={() => handleDelete(track)}
                      style={{ color: '#ff5252' }}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
