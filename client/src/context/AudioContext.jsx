import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react';
import { API_BASE } from '../config';
import { decryptSaavnUrl } from '../utils/saavnDecrypt';
import { NativeAudio, isNativeAndroid } from '../utils/nativeAudio';
import { resolveOfflinePlaybackUrl } from '../components/DownloadedSongsPage';

const AudioContext = createContext(null);

const LAST_STATE_KEY = 'spoty_last_playback_state';
const EQ_STATE_KEY = 'spoty_eq_settings';

function loadSavedPlaybackState() {
  try {
    const raw = localStorage.getItem(LAST_STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function loadSavedEqSettings() {
  try {
    const raw = localStorage.getItem(EQ_STATE_KEY);
    return raw ? JSON.parse(raw) : { enabled: false, preset: 'Flat', bands: [0, 0, 0, 0, 0], bassBoost: 0 };
  } catch {
    return { enabled: false, preset: 'Flat', bands: [0, 0, 0, 0, 0], bassBoost: 0 };
  }
}

export function AudioProvider({ children }) {
  const savedState = useRef(loadSavedPlaybackState()).current;

  const audioRef = useRef(new Audio());
  const ytPlayerRef = useRef(null);
  const ytPlayerReadyRef = useRef(false);
  const isYouTubeRef = useRef(false);
  const usingNativeRef = useRef(false);
  const pendingVideoIdRef = useRef(null);
  const playbackIdRef = useRef(0);
  const resumePositionRef = useRef(savedState?.position || 0);
  const hasLoadedCurrentIntoEngineRef = useRef(false);
  const preloadedStreamsRef = useRef(new Map());

  const [currentTrack, setCurrentTrack] = useState(savedState?.track || null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(savedState?.position || 0);
  const [duration, setDuration] = useState(savedState?.track?.duration || 0);
  const [volume, setVolumeState] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [queue, setQueue] = useState(savedState?.queue || []);
  const [queueIndex, setQueueIndex] = useState(savedState?.queueIndex ?? -1);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState('off'); // 'off' | 'all' | 'one'
  const [eqSettings, setEqSettings] = useState(loadSavedEqSettings);
  const [likedTrackIds, setLikedTrackIds] = useState(() => {
    try {
      const saved = localStorage.getItem('spoty_liked_tracks');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [errorNotice, setErrorNotice] = useState(null);

  const queueRef = useRef(queue);
  const queueIndexRef = useRef(queueIndex);
  const isShuffleRef = useRef(isShuffle);
  const repeatModeRef = useRef(repeatMode);
  const isPlayingRef = useRef(isPlaying);
  const currentTrackRef = useRef(currentTrack);
  const currentTimeRef = useRef(currentTime);
  const userPausedRef = useRef(false);
  const keepAliveAudioRef = useRef(null);
  const webAudioKeepAliveRef = useRef(null);
  const lastSaveTsRef = useRef(0);

  const SILENT_AUDIO = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { queueIndexRef.current = queueIndex; }, [queueIndex]);
  useEffect(() => { isShuffleRef.current = isShuffle; }, [isShuffle]);
  useEffect(() => { repeatModeRef.current = repeatMode; }, [repeatMode]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { currentTrackRef.current = currentTrack; }, [currentTrack]);
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);

  const persistPlaybackState = useCallback((track, q, idx, pos, force = false) => {
    const now = Date.now();
    if (!force && now - lastSaveTsRef.current < 2500) return;
    lastSaveTsRef.current = now;
    try {
      if (!track) return;
      localStorage.setItem(LAST_STATE_KEY, JSON.stringify({
        track,
        queue: (q || []).slice(0, 40),
        queueIndex: idx,
        position: pos || 0
      }));
    } catch {}
  }, []);

  const updateEqualizer = useCallback((nextSettings) => {
    setEqSettings(nextSettings);
    try {
      localStorage.setItem(EQ_STATE_KEY, JSON.stringify(nextSettings));
    } catch {}
    NativeAudio.setEqualizer(nextSettings).catch(() => {});
  }, []);

  // Apply saved equalizer & volume on mount for Native Android
  useEffect(() => {
    if (isNativeAndroid()) {
      NativeAudio.setVolume(volume).catch(() => {});
      NativeAudio.setEqualizer(eqSettings).catch(() => {});
    }
  }, []);

  // Web/YouTube fallback keep-alive (not needed when ExoPlayer Media3 handles audio natively)
  const startKeepAliveAudio = () => {
    if (usingNativeRef.current) return;
    try {
      if (!webAudioKeepAliveRef.current) {
        const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
        if (AudioCtxClass) {
          const ctx = new AudioCtxClass();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0.0001;
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          webAudioKeepAliveRef.current = { ctx, osc, gain };
        }
      } else if (webAudioKeepAliveRef.current.ctx.state === 'suspended') {
        webAudioKeepAliveRef.current.ctx.resume();
      }
    } catch {}

    try {
      if (keepAliveAudioRef.current) {
        keepAliveAudioRef.current.play().catch(() => {});
      }
    } catch {}
  };

  const stopKeepAliveAudio = () => {
    try {
      if (webAudioKeepAliveRef.current?.ctx?.state === 'running') {
        webAudioKeepAliveRef.current.ctx.suspend();
      }
    } catch {}

    try {
      if (keepAliveAudioRef.current) {
        keepAliveAudioRef.current.pause();
      }
    } catch {}
  };

  // Smart Audio Engine: Match YouTube track title/artist with 320kbps JioSaavn background stream
  const matchSmartAudioStream = async (track) => {
    if (!track) return null;
    if (preloadedStreamsRef.current.has(track.id)) {
      return preloadedStreamsRef.current.get(track.id);
    }

    try {
      const cleanTitle = (track.title || '')
        .replace(/^(full\s+)?(video|song|audio|lyric(al)?\s+video)\s*[:|-]\s*/i, '')
        .replace(/\s*[\(\[](official|video|audio|lyric|lyrics|full\s+song|hd|4k|remix|from|teaser|trailer|song).*?[\)\]]/gi, '')
        .replace(/\|\s*.*$/g, '')
        .replace(/-\s*.*$/g, '')
        .replace(/[^\w\s\u0900-\u097F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (!cleanTitle) return null;

      const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=5&p=1&q=${encodeURIComponent(cleanTitle)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) return null;
      const data = await res.json();
      const songs = data.results || [];
      if (!Array.isArray(songs) || songs.length === 0) return null;

      for (const s of songs) {
        const audioUrl = decryptSaavnUrl(s.more_info?.encrypted_media_url);
        if (audioUrl) {
          const matched = {
            audioUrl,
            duration: parseInt(s.more_info?.duration, 10) || track.duration || 240,
            image: (s.image || track.image || '').replace('150x150', '500x500')
          };
          if (preloadedStreamsRef.current.size > 25) {
            const firstKey = preloadedStreamsRef.current.keys().next().value;
            preloadedStreamsRef.current.delete(firstKey);
          }
          preloadedStreamsRef.current.set(track.id, matched);
          return matched;
        }
      }
      return null;
    } catch {
      return null;
    }
  };

  // SoundCloud-style Preloader: silently resolves & caches next track audio header
  const preloadUpcomingTrack = useCallback(async (q, activeIdx) => {
    if (!q || q.length < 2) return;
    const nextIdx = activeIdx + 1 < q.length ? activeIdx + 1 : 0;
    const nextT = q[nextIdx];
    if (!nextT) return;

    try {
      const offlineUrl = await resolveOfflinePlaybackUrl(nextT);
      if (offlineUrl) return; // Already on disk

      const isYT = nextT.id?.startsWith('yt_') ||
                   nextT.previewUrl?.startsWith('youtube:') ||
                   nextT.previewUrl?.includes('youtube.com') ||
                   nextT.tag?.toLowerCase().includes('youtube');

      let urlToWarm = nextT.previewUrl || '';
      if (isYT) {
        const matched = await matchSmartAudioStream(nextT);
        if (matched?.audioUrl) urlToWarm = matched.audioUrl;
      } else if (urlToWarm.startsWith('/api/')) {
        urlToWarm = `${API_BASE}${urlToWarm}`;
      }

      if (urlToWarm && urlToWarm.startsWith('http')) {
        NativeAudio.preload(urlToWarm);
      }
    } catch {}
  }, []);

  const handleTrackEndedRef = useRef(null);
  const nextTrackRef = useRef(null);
  const prevTrackRef = useRef(null);

  const playViaYouTubeIframe = (track) => {
    if (!track) return;
    usingNativeRef.current = false;
    isYouTubeRef.current = true;
    NativeAudio.pause().catch(() => {});
    try { audioRef.current.pause(); } catch {}
    startKeepAliveAudio();

    const cleanUrl = track.previewUrl || '';
    let videoId = track.id?.replace(/^yt_/, '') || '';
    if (cleanUrl.includes('youtube?id=')) {
      videoId = cleanUrl.split('youtube?id=')[1]?.split('&')[0] || videoId;
    } else if (cleanUrl.startsWith('youtube:')) {
      videoId = cleanUrl.replace('youtube:', '');
    }

    setDuration(track.duration || 180);
    setCurrentTime(0);

    if (ytPlayerReadyRef.current && ytPlayerRef.current?.loadVideoById) {
      try {
        ytPlayerRef.current.loadVideoById(videoId);
        ytPlayerRef.current.playVideo();
        setIsPlaying(true);
        isPlayingRef.current = true;
        setErrorNotice(null);
      } catch (err) {
        console.warn('YT fallback error:', err);
      }
    } else {
      pendingVideoIdRef.current = videoId;
    }
  };

  const startDirectStreamPlayback = async (track, audioUrl, startPosSec, thisId) => {
    if (playbackIdRef.current !== thisId) return;
    hasLoadedCurrentIntoEngineRef.current = true;

    if (isNativeAndroid()) {
      usingNativeRef.current = true;
      isYouTubeRef.current = false;
      stopKeepAliveAudio();
      try { audioRef.current.pause(); } catch {}
      try { ytPlayerRef.current?.stopVideo(); } catch {}

      try {
        await NativeAudio.play({
          url: audioUrl,
          trackId: track.id || '',
          title: track.title || 'Spoty Track',
          artist: track.subtitle || 'Spoty Music',
          album: track.tag || 'Spoty',
          artwork: track.image || '',
          startPosition: startPosSec || 0
        });
        if (playbackIdRef.current !== thisId) return;
        setIsPlaying(true);
        isPlayingRef.current = true;
        setErrorNotice(null);
        return;
      } catch (err) {
        console.warn('[NativeAudio] Play failed, falling back to HTML5 audio:', err);
        usingNativeRef.current = false;
      }
    }

    // Web / HTML5 fallback
    usingNativeRef.current = false;
    isYouTubeRef.current = false;
    startKeepAliveAudio();
    const audio = audioRef.current;
    audio.src = audioUrl;
    if (startPosSec > 0) {
      try { audio.currentTime = startPosSec; } catch {}
    }
    audio.play().then(() => {
      if (playbackIdRef.current !== thisId) {
        audio.pause();
        return;
      }
      setIsPlaying(true);
      isPlayingRef.current = true;
      setErrorNotice(null);
    }).catch(err => {
      if (playbackIdRef.current !== thisId) return;
      console.warn('Playback error or blocked:', err.message);
      setIsPlaying(false);
    });
  };

  const playTrack = useCallback(async (track, newQueue = null, startPosSec = 0) => {
    if (!track) return;

    const thisId = ++playbackIdRef.current;
    userPausedRef.current = false;
    isPlayingRef.current = true;
    resumePositionRef.current = startPosSec || 0;
    setCurrentTime(startPosSec || 0);
    setCurrentTrack(track);
    setErrorNotice(null);

    try {
      audioRef.current.pause();
      audioRef.current.src = '';
    } catch {}
    if (isYouTubeRef.current) {
      try { ytPlayerRef.current?.stopVideo(); } catch {}
      isYouTubeRef.current = false;
    }

    let activeQueue = queueRef.current;
    let targetIndex = queueIndexRef.current;
    if (newQueue && Array.isArray(newQueue) && newQueue.length > 0) {
      if (newQueue !== queueRef.current) {
        setQueue(newQueue);
        queueRef.current = newQueue;
        activeQueue = newQueue;
      }
      const index = activeQueue.findIndex(t => t.id === track.id);
      targetIndex = index !== -1 ? index : 0;
      setQueueIndex(targetIndex);
      queueIndexRef.current = targetIndex;
    } else if (activeQueue.length > 0) {
      const idx = activeQueue.findIndex(t => t.id === track.id);
      if (idx !== -1) {
        targetIndex = idx;
        setQueueIndex(idx);
        queueIndexRef.current = idx;
      }
    }

    persistPlaybackState(track, activeQueue, targetIndex, startPosSec || 0, true);

    if (track.duration) {
      setDuration(track.duration);
    }

    // 1. Offline-first check: Play local device file immediately (no internet needed!)
    const offlineUrl = await resolveOfflinePlaybackUrl(track);
    if (playbackIdRef.current !== thisId) return;
    if (offlineUrl) {
      await startDirectStreamPlayback(track, offlineUrl, startPosSec, thisId);
      preloadUpcomingTrack(activeQueue, targetIndex);
      return;
    }

    // 2. Smart Audio Engine for YouTube items -> resolves 320kbps JioSaavn stream
    const isYT = track.id?.startsWith('yt_') ||
                 track.previewUrl?.startsWith('youtube:') ||
                 track.previewUrl?.includes('youtube.com') ||
                 track.tag?.toLowerCase().includes('youtube');

    if (isYT) {
      const matched = await matchSmartAudioStream(track);
      if (playbackIdRef.current !== thisId) return;

      if (matched && matched.audioUrl) {
        if (matched.duration) setDuration(matched.duration);
        await startDirectStreamPlayback(track, matched.audioUrl, startPosSec, thisId);
        preloadUpcomingTrack(activeQueue, targetIndex);
      } else {
        NativeAudio.pause().catch(() => {});
        playViaYouTubeIframe(track);
        preloadUpcomingTrack(activeQueue, targetIndex);
      }
      return;
    }

    // 3. Direct High-Fidelity Streams (JioSaavn 320kbps, Archive, etc.)
    let audioUrl = track.previewUrl || '';
    if (audioUrl.startsWith('/api/')) {
      audioUrl = `${API_BASE}${audioUrl}`;
    }

    if (!audioUrl) {
      setErrorNotice('No audio stream URL available for this item.');
      handleTrackEndedRef.current?.();
      return;
    }

    await startDirectStreamPlayback(track, audioUrl, startPosSec, thisId);
    preloadUpcomingTrack(activeQueue, targetIndex);
  }, [persistPlaybackState, preloadUpcomingTrack]);

  const handleTrackEnded = useCallback(() => {
    if (repeatModeRef.current === 'one') {
      if (usingNativeRef.current) {
        NativeAudio.seekTo(0).then(() => NativeAudio.resume()).catch(() => {});
      } else if (isYouTubeRef.current) {
        ytPlayerRef.current?.seekTo(0, true);
        ytPlayerRef.current?.playVideo();
      } else {
        const audio = audioRef.current;
        audio.currentTime = 0;
        audio.play().catch(console.error);
      }
      return;
    }

    const currentQueue = queueRef.current;
    if (!currentQueue || currentQueue.length === 0) return;

    let nextIdx;
    if (isShuffleRef.current) {
      nextIdx = Math.floor(Math.random() * currentQueue.length);
    } else {
      nextIdx = queueIndexRef.current + 1;
      if (nextIdx >= currentQueue.length) {
        nextIdx = 0;
      }
    }

    const nextT = currentQueue[nextIdx];
    if (nextT) {
      setQueueIndex(nextIdx);
      queueIndexRef.current = nextIdx;
      playTrack(nextT, currentQueue);
    }
  }, [playTrack]);

  const nextTrack = useCallback(() => {
    handleTrackEnded();
  }, [handleTrackEnded]);

  const prevTrack = useCallback(() => {
    if (currentTimeRef.current > 3) {
      seek(0);
      return;
    }

    const currentQueue = queueRef.current;
    if (!currentQueue || currentQueue.length === 0) return;

    let prevIdx = queueIndexRef.current - 1;
    if (prevIdx < 0) {
      prevIdx = currentQueue.length - 1;
    }

    const prevT = currentQueue[prevIdx];
    if (prevT) {
      setQueueIndex(prevIdx);
      queueIndexRef.current = prevIdx;
      playTrack(prevT, currentQueue);
    }
  }, [playTrack]);

  useEffect(() => { handleTrackEndedRef.current = handleTrackEnded; }, [handleTrackEnded]);
  useEffect(() => { nextTrackRef.current = nextTrack; }, [nextTrack]);
  useEffect(() => { prevTrackRef.current = prevTrack; }, [prevTrack]);

  // Native Media3 ExoPlayer event listeners
  useEffect(() => {
    if (!isNativeAndroid()) return;

    const subState = NativeAudio.addListener('stateChange', (ev) => {
      if (!usingNativeRef.current) return;
      setIsPlaying(Boolean(ev.isPlaying));
      isPlayingRef.current = Boolean(ev.isPlaying);
      if (typeof ev.duration === 'number' && ev.duration > 0) {
        setDuration(ev.duration);
      }
      if (typeof ev.currentTime === 'number') {
        setCurrentTime(ev.currentTime);
      }
    });

    const subTime = NativeAudio.addListener('timeUpdate', (ev) => {
      if (!usingNativeRef.current) return;
      if (typeof ev.currentTime === 'number') {
        setCurrentTime(ev.currentTime);
        persistPlaybackState(currentTrackRef.current, queueRef.current, queueIndexRef.current, ev.currentTime, false);
      }
      if (typeof ev.duration === 'number' && ev.duration > 0) {
        setDuration(ev.duration);
      }
    });

    const subEnd = NativeAudio.addListener('trackEnded', () => {
      if (!usingNativeRef.current) return;
      handleTrackEndedRef.current?.();
    });

    const subErr = NativeAudio.addListener('playbackError', (ev) => {
      if (!usingNativeRef.current) return;
      console.warn('[NativeAudio] Playback error:', ev.message);
      const activeTrack = currentTrackRef.current;
      if (activeTrack && (activeTrack.id?.startsWith('yt_') || activeTrack.previewUrl?.includes('youtube'))) {
        playViaYouTubeIframe(activeTrack);
        return;
      }
      handleTrackEndedRef.current?.();
    });

    const subRemote = NativeAudio.addListener('remoteControl', (ev) => {
      if (ev.action === 'nextTrack') {
        nextTrackRef.current?.();
      } else if (ev.action === 'prevTrack') {
        prevTrackRef.current?.();
      }
    });

    return () => {
      subState.remove?.();
      subTime.remove?.();
      subEnd.remove?.();
      subErr.remove?.();
      subRemote.remove?.();
    };
  }, [persistPlaybackState]);

  // Initialize YouTube Iframe Player (last-resort fallback)
  useEffect(() => {
    function initYT() {
      if (window.YT && window.YT.Player && !ytPlayerRef.current) {
        try {
          ytPlayerRef.current = new window.YT.Player('spoty-yt-iframe', {
            height: '200',
            width: '200',
            playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0 },
            events: {
              onReady: () => {
                ytPlayerReadyRef.current = true;
                if (pendingVideoIdRef.current) {
                  const vid = pendingVideoIdRef.current;
                  pendingVideoIdRef.current = null;
                  ytPlayerRef.current.loadVideoById(vid);
                  ytPlayerRef.current.playVideo();
                  setIsPlaying(true);
                  isPlayingRef.current = true;
                }
              },
              onStateChange: (event) => {
                if (event.data === window.YT.PlayerState.PLAYING) {
                  setIsPlaying(true);
                  isPlayingRef.current = true;
                  userPausedRef.current = false;
                  setErrorNotice(null);
                  startKeepAliveAudio();
                } else if (event.data === window.YT.PlayerState.PAUSED) {
                  if (isPlayingRef.current && !userPausedRef.current) {
                    setTimeout(() => {
                      if (!userPausedRef.current) {
                        try { ytPlayerRef.current?.playVideo(); } catch {}
                      }
                    }, 50);
                  } else {
                    setIsPlaying(false);
                    isPlayingRef.current = false;
                    stopKeepAliveAudio();
                  }
                } else if (event.data === window.YT.PlayerState.ENDED) {
                  handleTrackEndedRef.current?.();
                }
              },
              onError: () => {
                handleTrackEndedRef.current?.();
              }
            }
          });
        } catch (e) {
          console.warn('YT player initialization error:', e);
        }
      }
    }

    if (window.YT && window.YT.Player) {
      initYT();
    } else {
      window.onYouTubeIframeAPIReady = initYT;
    }
  }, []);

  // Track elapsed time for YouTube fallback
  useEffect(() => {
    const timer = setInterval(() => {
      if (isYouTubeRef.current && ytPlayerRef.current && isPlaying) {
        try {
          const curr = ytPlayerRef.current.getCurrentTime();
          const dur = ytPlayerRef.current.getDuration();
          if (typeof curr === 'number' && !isNaN(curr)) setCurrentTime(curr);
          if (typeof dur === 'number' && !isNaN(dur) && dur > 0) setDuration(dur);
        } catch {}
      }
    }, 250);
    return () => clearInterval(timer);
  }, [isPlaying]);

  // Setup HTML5 Audio element event listeners (Web fallback)
  useEffect(() => {
    const audio = audioRef.current;
    audio.volume = volume;

    const onPlay = () => { if (!usingNativeRef.current) setIsPlaying(true); };
    const onPause = () => { if (!usingNativeRef.current) setIsPlaying(false); };
    const onTimeUpdate = () => {
      if (!isYouTubeRef.current && !usingNativeRef.current) {
        setCurrentTime(audio.currentTime);
        persistPlaybackState(currentTrackRef.current, queueRef.current, queueIndexRef.current, audio.currentTime, false);
      }
    };
    const onLoadedMetadata = () => {
      if (!isYouTubeRef.current && !usingNativeRef.current) {
        setDuration(audio.duration || 0);
        setErrorNotice(null);
      }
    };
    const onError = () => {
      if (!isYouTubeRef.current && !usingNativeRef.current) {
        const activeTrack = currentTrackRef.current;
        if (activeTrack && (activeTrack.id?.startsWith('yt_') || activeTrack.previewUrl?.includes('youtube'))) {
          playViaYouTubeIframe(activeTrack);
          return;
        }
        if (activeTrack && activeTrack.id?.startsWith('saavn_')) {
          handleTrackEndedRef.current?.();
          return;
        }
        setIsPlaying(false);
        setErrorNotice('Unable to play audio stream from this source. Trying next track...');
        setTimeout(() => {
          setErrorNotice(null);
          handleTrackEndedRef.current?.();
        }, 2000);
      }
    };
    const onEnded = () => {
      if (!isYouTubeRef.current && !usingNativeRef.current) {
        handleTrackEndedRef.current?.();
      }
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [persistPlaybackState]);

  useEffect(() => {
    try {
      localStorage.setItem('spoty_liked_tracks', JSON.stringify(likedTrackIds));
    } catch {}
  }, [likedTrackIds]);

  const togglePlayPause = () => {
    if (!currentTrack) {
      if (queueRef.current.length > 0) {
        playTrack(queueRef.current[0], queueRef.current);
      }
      return;
    }

    // If restored from previous session and never loaded into engine yet, start playing from saved position
    if (!hasLoadedCurrentIntoEngineRef.current) {
      playTrack(currentTrack, queueRef.current, resumePositionRef.current || 0);
      return;
    }

    if (usingNativeRef.current) {
      if (isPlaying) {
        userPausedRef.current = true;
        NativeAudio.pause().catch(() => {});
        setIsPlaying(false);
        isPlayingRef.current = false;
        persistPlaybackState(currentTrack, queueRef.current, queueIndexRef.current, currentTimeRef.current, true);
      } else {
        userPausedRef.current = false;
        NativeAudio.resume().catch(() => {});
        setIsPlaying(true);
        isPlayingRef.current = true;
      }
      return;
    }

    if (isYouTubeRef.current) {
      if (isPlaying) {
        userPausedRef.current = true;
        try { ytPlayerRef.current?.pauseVideo(); } catch {}
        stopKeepAliveAudio();
        setIsPlaying(false);
        isPlayingRef.current = false;
      } else {
        userPausedRef.current = false;
        try { ytPlayerRef.current?.playVideo(); } catch {}
        startKeepAliveAudio();
        setIsPlaying(true);
        isPlayingRef.current = true;
      }
    } else {
      const audio = audioRef.current;
      if (audio.paused) {
        userPausedRef.current = false;
        audio.play().catch(console.error);
        startKeepAliveAudio();
        setIsPlaying(true);
        isPlayingRef.current = true;
      } else {
        userPausedRef.current = true;
        audio.pause();
        stopKeepAliveAudio();
        setIsPlaying(false);
        isPlayingRef.current = false;
        persistPlaybackState(currentTrack, queueRef.current, queueIndexRef.current, audio.currentTime, true);
      }
    }
  };

  const seek = (timeInSeconds) => {
    const clamped = Math.max(0, Math.min(timeInSeconds, duration || 180));
    setCurrentTime(clamped);
    resumePositionRef.current = clamped;

    if (usingNativeRef.current) {
      NativeAudio.seekTo(clamped).catch(() => {});
    } else if (isYouTubeRef.current) {
      try { ytPlayerRef.current?.seekTo(clamped, true); } catch {}
    } else {
      audioRef.current.currentTime = clamped;
    }
  };

  const setVolume = (val) => {
    const clamped = Math.max(0, Math.min(val, 1));
    audioRef.current.volume = clamped;
    setVolumeState(clamped);
    NativeAudio.setVolume(clamped).catch(() => {});

    if (ytPlayerRef.current?.setVolume) {
      try { ytPlayerRef.current.setVolume(clamped * 100); } catch {}
    }

    if (clamped > 0 && isMuted) {
      setIsMuted(false);
      audioRef.current.muted = false;
      NativeAudio.setMuted(false).catch(() => {});
      try { ytPlayerRef.current?.unMute(); } catch {}
    }
  };

  const toggleMute = () => {
    const newMuted = !isMuted;
    setIsMuted(newMuted);
    audioRef.current.muted = newMuted;
    NativeAudio.setMuted(newMuted).catch(() => {});

    if (newMuted) {
      try { ytPlayerRef.current?.mute(); } catch {}
    } else {
      try { ytPlayerRef.current?.unMute(); } catch {}
    }
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowRight' && e.shiftKey) {
        seek(Math.min(currentTime + 5, duration));
      } else if (e.code === 'ArrowLeft' && e.shiftKey) {
        seek(Math.max(currentTime - 5, 0));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentTime, duration, currentTrack, isPlaying]);

  // Browser MediaSession fallback (only when not on Native Media3, since Media3 runs its own MediaSession)
  useEffect(() => {
    if (isNativeAndroid() || !('mediaSession' in navigator) || !currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title || 'Spoty Track',
        artist: currentTrack.subtitle || 'Spoty Music',
        album: currentTrack.tag || 'Spoty Keyless',
        artwork: [
          { src: currentTrack.image, sizes: '256x256', type: 'image/jpeg' },
          { src: currentTrack.image, sizes: '512x512', type: 'image/jpeg' }
        ]
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
      navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
      navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
      navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime !== undefined) seek(details.seekTime);
      });
    } catch {}
  }, [currentTrack, isPlaying]);

  const toggleLike = (id, trackObj = null) => {
    setLikedTrackIds(prev => {
      const isCurrentlyLiked = prev.includes(id);
      const updated = isCurrentlyLiked ? prev.filter(item => item !== id) : [...prev, id];
      try {
        const saved = localStorage.getItem('spoty_liked_tracks_objects');
        const objects = saved ? JSON.parse(saved) : [];
        if (isCurrentlyLiked) {
          localStorage.setItem('spoty_liked_tracks_objects', JSON.stringify(objects.filter(item => item.id !== id)));
        } else {
          const toSave = trackObj || (currentTrack && currentTrack.id === id ? currentTrack : null);
          if (toSave) {
            const deduped = objects.filter(item => item.id !== id);
            localStorage.setItem('spoty_liked_tracks_objects', JSON.stringify([toSave, ...deduped]));
          }
        }
      } catch {}
      return updated;
    });
  };

  const toggleShuffle = () => setIsShuffle(prev => !prev);

  const toggleRepeat = () => {
    setRepeatMode(prev => {
      if (prev === 'off') return 'all';
      if (prev === 'all') return 'one';
      return 'off';
    });
  };

  return (
    <AudioContext.Provider value={{
      currentTrack,
      isPlaying,
      currentTime,
      duration,
      volume,
      isMuted,
      queue,
      queueIndex,
      isShuffle,
      repeatMode,
      likedTrackIds,
      errorNotice,
      eqSettings,
      updateEqualizer,
      playTrack,
      togglePlayPause,
      nextTrack,
      prevTrack,
      seek,
      setVolume,
      toggleMute,
      toggleLike,
      toggleShuffle,
      toggleRepeat,
      clearError: () => setErrorNotice(null)
    }}>
      {children}
      <div
        id="spoty-yt-iframe"
        style={{
          position: 'fixed',
          bottom: 0,
          right: 0,
          width: 1,
          height: 1,
          opacity: 0.01,
          pointerEvents: 'none',
          zIndex: -1
        }}
      />
      <audio
        ref={keepAliveAudioRef}
        loop
        playsInline
        src={SILENT_AUDIO}
        style={{
          position: 'fixed',
          width: 0,
          height: 0,
          opacity: 0,
          pointerEvents: 'none'
        }}
      />
    </AudioContext.Provider>
  );
}

export function useAudio() {
  const context = useContext(AudioContext);
  if (!context) {
    throw new Error('useAudio must be used within an AudioProvider');
  }
  return context;
}
