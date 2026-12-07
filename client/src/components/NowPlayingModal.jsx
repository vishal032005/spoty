import React from 'react';
import {
  ChevronDown,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  Sliders,
  Mic2,
  ListMusic,
  ListPlus,
  Download,
  CheckCircle
} from 'lucide-react';
import { useAudio } from '../context/AudioContext';
import WaveformScrubber from './WaveformScrubber';

export default function NowPlayingModal({
  isOpen,
  onClose,
  onToggleLyrics,
  onToggleQueue,
  onOpenEqualizer,
  onOpenAddToPlaylist,
  isDownloaded,
  downloadProgress,
  onDownload
}) {
  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    isShuffle,
    repeatMode,
    likedTrackIds,
    eqSettings,
    togglePlayPause,
    nextTrack,
    prevTrack,
    seek,
    toggleLike,
    toggleShuffle,
    toggleRepeat
  } = useAudio();

  if (!isOpen || !currentTrack) return null;

  const isLiked = likedTrackIds.includes(currentTrack.id);
  const canDownload = Boolean(currentTrack?.id);

  const formatTime = (time) => {
    if (!time || isNaN(time)) return '0:00';
    const mins = Math.floor(time / 60);
    const secs = Math.floor(time % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  return (
    <div className="now-playing-overlay">
      <div
        className="now-playing-bg-blur"
        style={{ backgroundImage: currentTrack.image ? `url(${currentTrack.image})` : 'none' }}
      />
      <div className="now-playing-header">
        <button className="np-icon-btn" onClick={onClose} title="Collapse">
          <ChevronDown size={26} />
        </button>
        <div className="np-header-meta">
          <span className="np-header-label">PLAYING FROM SPOTY</span>
          <span className="np-header-source">{currentTrack.tag || 'High Quality Audio'}</span>
        </div>
        <button className="np-icon-btn" onClick={() => { onClose(); onToggleQueue(); }} title="Queue">
          <ListMusic size={22} />
        </button>
      </div>

      <div className="now-playing-art-wrap">
        <img
          src={currentTrack.image}
          alt={currentTrack.title}
          className="now-playing-artwork"
        />
      </div>

      <div className="now-playing-info-row">
        <div className="now-playing-titles">
          <h2 className="np-title">{currentTrack.title}</h2>
          <p className="np-artist">{currentTrack.subtitle}</p>
        </div>
        <div className="np-quick-actions">
          {canDownload && (
            <button
              className="np-icon-btn"
              onClick={onDownload}
              title="Download offline"
              style={{ color: isDownloaded ? '#1ed760' : undefined }}
            >
              {isDownloaded ? (
                <CheckCircle size={22} />
              ) : downloadProgress !== undefined ? (
                <span style={{ fontSize: 12, fontWeight: 700, color: '#f39c12' }}>{downloadProgress}%</span>
              ) : (
                <Download size={22} />
              )}
            </button>
          )}
          <button
            className="np-icon-btn"
            onClick={() => toggleLike(currentTrack.id, currentTrack)}
            title="Like"
          >
            <Heart size={24} fill={isLiked ? '#1ed760' : 'none'} color={isLiked ? '#1ed760' : 'currentColor'} />
          </button>
        </div>
      </div>

      <div className="now-playing-waveform-box">
        <WaveformScrubber
          trackId={currentTrack.id}
          currentTime={currentTime}
          duration={duration || 30}
          onSeek={seek}
        />
        <div className="np-time-row">
          <span>{formatTime(currentTime)}</span>
          <span>{formatTime(duration || 30)}</span>
        </div>
      </div>

      <div className="now-playing-controls">
        <button
          className={`np-ctrl-btn ${isShuffle ? 'active-control' : ''}`}
          onClick={toggleShuffle}
          title="Shuffle"
        >
          <Shuffle size={22} />
        </button>

        <button className="np-ctrl-btn" onClick={prevTrack} title="Previous">
          <SkipBack size={28} fill="currentColor" />
        </button>

        <button className="np-play-circle" onClick={togglePlayPause} title={isPlaying ? 'Pause' : 'Play'}>
          {isPlaying ? <Pause size={30} fill="#000" /> : <Play size={30} fill="#000" style={{ marginLeft: 3 }} />}
        </button>

        <button className="np-ctrl-btn" onClick={nextTrack} title="Next">
          <SkipForward size={28} fill="currentColor" />
        </button>

        <button
          className={`np-ctrl-btn ${repeatMode !== 'off' ? 'active-control' : ''}`}
          onClick={toggleRepeat}
          title="Repeat"
        >
          {repeatMode === 'one' ? <Repeat1 size={22} /> : <Repeat size={22} />}
        </button>
      </div>

      <div className="now-playing-footer-actions">
        <button
          className={`np-pill-btn ${eqSettings?.enabled ? 'active' : ''}`}
          onClick={onOpenEqualizer}
        >
          <Sliders size={16} />
          <span>{eqSettings?.enabled ? `EQ: ${eqSettings.preset}` : 'Equalizer'}</span>
        </button>

        <button className="np-pill-btn" onClick={() => { onClose(); onToggleLyrics(); }}>
          <Mic2 size={16} />
          <span>Lyrics</span>
        </button>

        {onOpenAddToPlaylist && (
          <button className="np-pill-btn" onClick={() => onOpenAddToPlaylist(currentTrack)}>
            <ListPlus size={16} />
            <span>Playlist</span>
          </button>
        )}
      </div>
    </div>
  );
}
