import React, { useEffect, useState } from 'react';
import { Play, Pause, Heart, Download, CheckCircle, Flame, Headphones } from 'lucide-react';
import { useAudio } from '../context/AudioContext';
import { searchJioSaavnDirect } from '../utils/saavnDecrypt';
import { downloadTrack, getDownloadedTracks } from './DownloadedSongsPage';
import WaveformScrubber from './WaveformScrubber';

const FEATURED_MOODS = [
  { label: 'Bollywood Hits', query: 'bollywood hits 2025', color: '#ff5500' },
  { label: 'Arijit Singh', query: 'arijit singh hits', color: '#d35400' },
  { label: 'Punjabi Beats', query: 'punjabi top hits', color: '#c0392b' },
  { label: 'Lofi & Chill', query: 'hindi lofi beats', color: '#1e3a5f' },
  { label: 'Atif Aslam', query: 'atif aslam romantic', color: '#8e44ad' },
  { label: 'English Pop', query: 'top pop hits', color: '#1a6b4a' }
];

export default function HomePage({ onSelectMood }) {
  const { currentTrack, isPlaying, currentTime, duration, playTrack, togglePlayPause, seek, likedTrackIds, toggleLike } = useAudio();
  const [feedTracks, setFeedTracks] = useState([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [downloadingIds, setDownloadingIds] = useState({});
  const [downloadedIds, setDownloadedIds] = useState(() => new Set(getDownloadedTracks().map(t => t.id)));
  const [dlNotice, setDlNotice] = useState(null);

  useEffect(() => {
    let cancelled = false;
    searchJioSaavnDirect('hindi top hits', 1, 15).then(tracks => {
      if (!cancelled) {
        setFeedTracks(tracks);
        setLoadingFeed(false);
      }
    }).catch(() => {
      if (!cancelled) setLoadingFeed(false);
    });
    return () => { cancelled = true; };
  }, []);

  const handleDownload = async (e, track) => {
    e.stopPropagation();
    if (downloadingIds[track.id] !== undefined) return;
    setDlNotice(null);
    setDownloadingIds(prev => ({ ...prev, [track.id]: 0 }));
    await downloadTrack(
      track,
      (pct) => setDownloadingIds(prev => ({ ...prev, [track.id]: pct })),
      () => {
        setDownloadingIds(prev => { const n = { ...prev }; delete n[track.id]; return n; });
        setDownloadedIds(prev => new Set([...prev, track.id]));
        setDlNotice(`Saved "${track.title}" to Downloads!`);
        setTimeout(() => setDlNotice(null), 3000);
      },
      (err) => {
        setDownloadingIds(prev => { const n = { ...prev }; delete n[track.id]; return n; });
        setDlNotice(err || 'Download failed.');
        setTimeout(() => setDlNotice(null), 3500);
      }
    );
  };

  return (
    <div className="home-page sc-home-page">
      {/* SoundCloud-style Hero Header */}
      <div className="sc-hero-banner">
        <div className="sc-brand-pill">
          <Flame size={16} color="#ff5500" />
          <span>SPOTY STREAM</span>
        </div>
        <h1 className="home-greeting">Discover &amp; Stream</h1>
        <p className="home-subtext">320kbps Background Play &bull; Lock Screen Controls &bull; Offline Downloads</p>
      </div>

      {/* Horizontal Vibes / Stations Row */}
      <section className="home-section">
        <h2 className="home-section-title">Explore Vibes</h2>
        <div className="sc-vibes-scroll">
          {FEATURED_MOODS.map(mood => (
            <div
              key={mood.label}
              className="sc-vibe-card"
              style={{ background: `linear-gradient(135deg, ${mood.color}dd, #181818)` }}
              onClick={() => onSelectMood(mood.query)}
            >
              <Headphones size={20} style={{ opacity: 0.8 }} />
              <span className="sc-vibe-title">{mood.label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* SoundCloud-style Vertical Stream Feed with Embedded Waveforms */}
      <section className="home-section">
        <div className="sc-feed-header">
          <h2 className="home-section-title" style={{ margin: 0 }}>Trending Stream</h2>
          <span className="sc-feed-badge">320kbps Full</span>
        </div>

        {dlNotice && (
          <div style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(255, 85, 0, 0.16)', border: '1px solid #ff5500', color: '#fff', fontSize: '0.82rem', marginBottom: 10 }}>
            {dlNotice}
          </div>
        )}

        {loadingFeed ? (
          <div className="sc-feed-loading">
            <div className="pulsing-loader"></div>
            <p>Loading trending tracks...</p>
          </div>
        ) : (
          <div className="sc-stream-feed">
            {feedTracks.map(track => {
              const isCurrent = currentTrack?.id === track.id;
              const isLiked = likedTrackIds.includes(track.id);
              const isDl = downloadedIds.has(track.id);
              const dlPct = downloadingIds[track.id];

              return (
                <div
                  key={track.id}
                  className={`sc-stream-card ${isCurrent ? 'active' : ''}`}
                  onClick={() => isCurrent ? togglePlayPause() : playTrack(track, feedTracks)}
                >
                  <div className="sc-card-top">
                    <div className="sc-card-art-wrap">
                      <img src={track.image} alt={track.title} className="sc-card-art" />
                      <button
                        className="sc-card-play-overlay"
                        onClick={(e) => {
                          e.stopPropagation();
                          isCurrent ? togglePlayPause() : playTrack(track, feedTracks);
                        }}
                      >
                        {isCurrent && isPlaying ? <Pause size={18} fill="#fff" /> : <Play size={18} fill="#fff" />}
                      </button>
                    </div>

                    <div className="sc-card-meta">
                      <div className={`sc-card-title ${isCurrent ? 'sc-accent' : ''}`}>{track.title}</div>
                      <div className="sc-card-artist">{track.subtitle}</div>
                    </div>

                    <div className="sc-card-actions" onClick={e => e.stopPropagation()}>
                      <button
                        className="sc-action-btn"
                        onClick={(e) => handleDownload(e, track)}
                        style={{ color: isDl ? '#ff5500' : dlPct !== undefined ? '#f39c12' : undefined }}
                        title={isDl ? 'Saved Offline' : 'Download Offline'}
                      >
                        {isDl ? <CheckCircle size={18} /> : dlPct !== undefined ? <span style={{ fontSize: 10, fontWeight: 700 }}>{dlPct}%</span> : <Download size={18} />}
                      </button>
                      <button
                        className="sc-action-btn"
                        onClick={() => toggleLike(track.id, track)}
                        title="Like"
                      >
                        <Heart size={18} fill={isLiked ? '#ff5500' : 'none'} color={isLiked ? '#ff5500' : 'currentColor'} />
                      </button>
                    </div>
                  </div>

                  {/* SoundCloud-style waveform inside each feed card */}
                  <div className="sc-card-waveform" onClick={e => e.stopPropagation()}>
                    <WaveformScrubber
                      trackId={track.id}
                      currentTime={isCurrent ? currentTime : 0}
                      duration={isCurrent ? (duration || track.duration || 200) : (track.duration || 200)}
                      onSeek={(sec) => {
                        if (isCurrent) seek(sec);
                        else playTrack(track, feedTracks, sec);
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="home-section">
        <h2 className="home-section-title">Popular Artists</h2>
        <div className="trending-chips">
          {['Arijit Singh', 'Atif Aslam', 'Shreya Ghoshal', 'Diljit Dosanjh', 'A.R. Rahman', 'The Weeknd', 'Taylor Swift', 'Coldplay'].map(a => (
            <button key={a} className="trending-chip" onClick={() => onSelectMood(a)}>
              {a}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
