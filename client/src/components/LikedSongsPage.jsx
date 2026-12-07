import React from 'react';
import { Heart, Play, Pause } from 'lucide-react';
import { useAudio } from '../context/AudioContext';

export default function LikedSongsPage({ likedTracks }) {
  const { currentTrack, isPlaying, playTrack, togglePlayPause } = useAudio();

  if (!likedTracks || likedTracks.length === 0) {
    return (
      <div className="liked-empty-state">
        <Heart size={56} className="liked-empty-icon" />
        <h2>Songs you like will appear here</h2>
        <p>Tap the heart icon on any track while browsing.</p>
      </div>
    );
  }

  return (
    <div className="sc-home-page">
      <div className="sc-hero-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="sc-brand-pill">
            <Heart size={14} fill="#ff5500" color="#ff5500" />
            <span>LIKED TRACKS</span>
          </div>
          <h1 className="home-greeting" style={{ marginBottom: 4 }}>Liked Songs</h1>
          <p className="home-subtext">
            {likedTracks.length} song{likedTracks.length !== 1 ? 's' : ''} in your favorites
          </p>
        </div>

        <button
          className="sc-dl-play-all-btn"
          onClick={() => playTrack(likedTracks[0], likedTracks)}
          title="Play Liked Songs"
        >
          <Play size={22} fill="#fff" />
        </button>
      </div>

      <div className="sc-stream-feed">
        {likedTracks.map((track) => {
          const isCurrent = currentTrack?.id === track.id;
          return (
            <div
              key={track.id}
              className={`sc-stream-card ${isCurrent ? 'active' : ''}`}
              onClick={() => isCurrent ? togglePlayPause() : playTrack(track, likedTracks)}
            >
              <div className="sc-card-top">
                <div className="sc-card-art-wrap">
                  <img src={track.image} alt={track.title} className="sc-card-art" />
                  <button
                    className="sc-card-play-overlay"
                    onClick={e => {
                      e.stopPropagation();
                      isCurrent ? togglePlayPause() : playTrack(track, likedTracks);
                    }}
                  >
                    {isCurrent && isPlaying ? <Pause size={18} fill="#fff" /> : <Play size={18} fill="#fff" />}
                  </button>
                </div>

                <div className="sc-card-meta">
                  <div className={`sc-card-title ${isCurrent ? 'sc-accent' : ''}`}>{track.title}</div>
                  <div className="sc-card-artist">{track.subtitle}</div>
                </div>

                <div className="sc-card-actions">
                  <Heart size={18} fill="#ff5500" color="#ff5500" />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
