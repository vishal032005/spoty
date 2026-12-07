package com.spoty.music;

import android.app.PendingIntent;
import android.content.Intent;
import android.media.audiofx.BassBoost;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.CacheWriter;
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@OptIn(markerClass = UnstableApi.class)
public class NativeAudioService extends MediaSessionService {
    private static final String TAG = "SpotyNativeAudio";
    private static final long MAX_CACHE_BYTES = 150L * 1024L * 1024L; // 150 MB LRU stream cache
    private static final long PRELOAD_BYTES = 384L * 1024L; // 384 KB preload per upcoming track

    public interface EventListener {
        void onStateChanged(boolean isPlaying, boolean isBuffering, double currentTime, double duration, String trackId);
        void onTimeUpdate(double currentTime, double duration, double bufferedPosition, String trackId);
        void onTrackEnded(String trackId);
        void onPlaybackError(String message, String trackId);
        void onRemoteControl(String action);
    }

    private static volatile NativeAudioService instance;
    private static volatile EventListener eventListener;
    private static SimpleCache sharedCache;

    private ExoPlayer exoPlayer;
    private MediaSession mediaSession;
    private DataSource.Factory upstreamDataSourceFactory;
    private CacheDataSource.Factory cacheDataSourceFactory;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService preloadExecutor = Executors.newSingleThreadExecutor();

    private String currentTrackId = "";
    private float targetVolume = 0.8f;
    private boolean isMuted = false;

    private Equalizer equalizer;
    private BassBoost bassBoost;
    private boolean eqEnabled = false;
    private short[] pendingBandLevels = null;
    private short pendingBassStrength = 0;

    private final Runnable progressRunnable = new Runnable() {
        @Override
        public void run() {
            if (exoPlayer != null && eventListener != null && exoPlayer.isPlaying()) {
                double pos = Math.max(0, exoPlayer.getCurrentPosition() / 1000.0);
                long durMs = exoPlayer.getDuration();
                double dur = (durMs == C.TIME_UNSET || durMs < 0) ? 0.0 : durMs / 1000.0;
                double buf = Math.max(0, exoPlayer.getBufferedPosition() / 1000.0);
                eventListener.onTimeUpdate(pos, dur, buf, currentTrackId);
            }
            mainHandler.postDelayed(this, 250);
        }
    };

    public static NativeAudioService getInstance() {
        return instance;
    }

    public static void setEventListener(EventListener listener) {
        eventListener = listener;
    }

    private static synchronized SimpleCache getOrCreateCache(android.content.Context context, StandaloneDatabaseProvider dbProvider) {
        if (sharedCache == null) {
            File cacheDir = new File(context.getCacheDir(), "spoty_media_cache");
            sharedCache = new SimpleCache(cacheDir, new LeastRecentlyUsedCacheEvictor(MAX_CACHE_BYTES), dbProvider);
        }
        return sharedCache;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setUserAgent("SpotyMusic/2.0 (Android; Media3)")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(10000)
            .setReadTimeoutMs(15000);

        upstreamDataSourceFactory = new DefaultDataSource.Factory(this, httpFactory);
        StandaloneDatabaseProvider dbProvider = new StandaloneDatabaseProvider(this);
        SimpleCache cache = getOrCreateCache(getApplicationContext(), dbProvider);

        cacheDataSourceFactory = new CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(upstreamDataSourceFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(12000, 45000, 1200, 2500)
            .build();

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        exoPlayer = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(cacheDataSourceFactory))
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();

        exoPlayer.setVolume(targetVolume);
        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                emitState();
                if (playbackState == Player.STATE_ENDED) {
                    if (eventListener != null) {
                        eventListener.onTrackEnded(currentTrackId);
                    }
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                emitState();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                Log.w(TAG, "ExoPlayer error for " + currentTrackId + ": " + error.getMessage());
                if (eventListener != null) {
                    eventListener.onPlaybackError(error.getMessage() != null ? error.getMessage() : "Playback error", currentTrackId);
                }
            }

            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                if (audioSessionId != C.AUDIO_SESSION_ID_UNSET && audioSessionId > 0) {
                    initAudioEffects(audioSessionId);
                }
            }
        });

        ForwardingPlayer forwardingPlayer = new ForwardingPlayer(exoPlayer) {
            @NonNull
            @Override
            public Player.Commands getAvailableCommands() {
                return super.getAvailableCommands().buildUpon()
                    .add(COMMAND_SEEK_TO_NEXT)
                    .add(COMMAND_SEEK_TO_PREVIOUS)
                    .add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                    .add(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                    .build();
            }

            @Override
            public boolean isCommandAvailable(int command) {
                if (command == COMMAND_SEEK_TO_NEXT ||
                    command == COMMAND_SEEK_TO_PREVIOUS ||
                    command == COMMAND_SEEK_TO_NEXT_MEDIA_ITEM ||
                    command == COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM) {
                    return true;
                }
                return super.isCommandAvailable(command);
            }

            @Override
            public void seekToNext() {
                if (eventListener != null) {
                    eventListener.onRemoteControl("nextTrack");
                }
            }

            @Override
            public void seekToNextMediaItem() {
                if (eventListener != null) {
                    eventListener.onRemoteControl("nextTrack");
                }
            }

            @Override
            public void seekToPrevious() {
                if (eventListener != null) {
                    eventListener.onRemoteControl("prevTrack");
                }
            }

            @Override
            public void seekToPreviousMediaItem() {
                if (eventListener != null) {
                    eventListener.onRemoteControl("prevTrack");
                }
            }
        };

        Intent activityIntent = new Intent(this, MainActivity.class);
        activityIntent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent sessionActivity = PendingIntent.getActivity(
            this,
            0,
            activityIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        DefaultMediaNotificationProvider notificationProvider =
            new DefaultMediaNotificationProvider.Builder(this)
                .setChannelId("spoty_media3_playback")
                .setChannelName(R.string.app_name)
                .build();
        notificationProvider.setSmallIcon(android.R.drawable.ic_media_play);
        setMediaNotificationProvider(notificationProvider);

        mediaSession = new MediaSession.Builder(this, forwardingPlayer)
            .setSessionActivity(sessionActivity)
            .build();

        mainHandler.post(progressRunnable);
    }

    private void emitState() {
        if (exoPlayer == null || eventListener == null) return;
        int state = exoPlayer.getPlaybackState();
        boolean isPlaying = exoPlayer.isPlaying();
        boolean isBuffering = state == Player.STATE_BUFFERING;
        double pos = Math.max(0, exoPlayer.getCurrentPosition() / 1000.0);
        long durMs = exoPlayer.getDuration();
        double dur = (durMs == C.TIME_UNSET || durMs < 0) ? 0.0 : durMs / 1000.0;
        eventListener.onStateChanged(isPlaying, isBuffering, pos, dur, currentTrackId);
    }

    private void initAudioEffects(int sessionId) {
        try {
            if (equalizer != null) {
                try { equalizer.release(); } catch (Exception ignored) {}
                equalizer = null;
            }
            if (bassBoost != null) {
                try { bassBoost.release(); } catch (Exception ignored) {}
                bassBoost = null;
            }
            equalizer = new Equalizer(0, sessionId);
            equalizer.setEnabled(eqEnabled);
            if (pendingBandLevels != null) {
                short numBands = equalizer.getNumberOfBands();
                for (short i = 0; i < Math.min(numBands, pendingBandLevels.length); i++) {
                    equalizer.setBandLevel(i, pendingBandLevels[i]);
                }
            }
            bassBoost = new BassBoost(0, sessionId);
            if (bassBoost.getStrengthSupported()) {
                bassBoost.setEnabled(eqEnabled && pendingBassStrength > 0);
                bassBoost.setStrength(pendingBassStrength);
            }
        } catch (Exception e) {
            Log.w(TAG, "AudioEffect init skipped: " + e.getMessage());
        }
    }

    public void playMedia(String url, String trackId, String title, String artist, String album, String artworkUrl, long startPosMs) {
        mainHandler.post(() -> {
            if (exoPlayer == null) return;
            currentTrackId = trackId != null ? trackId : "";

            MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
                .setTitle(title != null && !title.isEmpty() ? title : "Spoty Track")
                .setArtist(artist != null && !artist.isEmpty() ? artist : "Spoty Music")
                .setAlbumTitle(album != null && !album.isEmpty() ? album : "Spoty");

            if (artworkUrl != null && !artworkUrl.isEmpty()) {
                try {
                    metaBuilder.setArtworkUri(Uri.parse(artworkUrl));
                } catch (Exception ignored) {}
            }

            MediaItem item = new MediaItem.Builder()
                .setUri(Uri.parse(url))
                .setMediaId(currentTrackId)
                .setMediaMetadata(metaBuilder.build())
                .build();

            if (url.startsWith("file:") || url.startsWith("content:")) {
                exoPlayer.setMediaSource(new ProgressiveMediaSource.Factory(upstreamDataSourceFactory).createMediaSource(item));
            } else {
                exoPlayer.setMediaItem(item);
            }
            if (startPosMs > 0) {
                exoPlayer.seekTo(startPosMs);
            }
            exoPlayer.prepare();
            fadeInPlay();
        });
    }

    private void fadeInPlay() {
        if (exoPlayer == null) return;
        float finalVol = isMuted ? 0f : targetVolume;
        exoPlayer.setVolume(Math.min(0.15f, finalVol));
        exoPlayer.play();
        if (finalVol <= 0.15f) {
            exoPlayer.setVolume(finalVol);
            return;
        }
        mainHandler.postDelayed(() -> {
            if (exoPlayer != null && exoPlayer.isPlaying()) {
                exoPlayer.setVolume(finalVol * 0.55f);
            }
        }, 60);
        mainHandler.postDelayed(() -> {
            if (exoPlayer != null && exoPlayer.isPlaying()) {
                exoPlayer.setVolume(isMuted ? 0f : targetVolume);
            }
        }, 140);
    }

    public void pauseMedia() {
        mainHandler.post(() -> {
            if (exoPlayer != null) {
                exoPlayer.pause();
            }
        });
    }

    public void resumeMedia() {
        mainHandler.post(() -> {
            if (exoPlayer != null) {
                fadeInPlay();
            }
        });
    }

    public void stopMedia() {
        mainHandler.post(() -> {
            if (exoPlayer != null) {
                exoPlayer.stop();
                exoPlayer.clearMediaItems();
            }
        });
    }

    public void seekToSeconds(double seconds) {
        mainHandler.post(() -> {
            if (exoPlayer != null) {
                long ms = Math.max(0L, Math.round(seconds * 1000.0));
                exoPlayer.seekTo(ms);
                emitState();
            }
        });
    }

    public void setVolumeLevel(float volume) {
        targetVolume = Math.max(0f, Math.min(1f, volume));
        mainHandler.post(() -> {
            if (exoPlayer != null && !isMuted) {
                exoPlayer.setVolume(targetVolume);
            }
        });
    }

    public void setMutedState(boolean muted) {
        isMuted = muted;
        mainHandler.post(() -> {
            if (exoPlayer != null) {
                exoPlayer.setVolume(isMuted ? 0f : targetVolume);
            }
        });
    }

    public void preloadUrl(String url) {
        if (url == null || url.isEmpty() || !url.startsWith("http") || cacheDataSourceFactory == null) return;
        preloadExecutor.execute(() -> {
            try {
                DataSpec dataSpec = new DataSpec.Builder()
                    .setUri(Uri.parse(url))
                    .setPosition(0)
                    .setLength(PRELOAD_BYTES)
                    .build();
                CacheWriter writer = new CacheWriter(
                    cacheDataSourceFactory.createDataSourceForDownloading(),
                    dataSpec,
                    null,
                    null
                );
                writer.cache();
                Log.d(TAG, "Preloaded stream header: " + url);
            } catch (Exception e) {
                Log.d(TAG, "Preload skipped/error: " + e.getMessage());
            }
        });
    }

    public void configureEqualizer(boolean enabled, short[] bandLevels, short bassStrength) {
        eqEnabled = enabled;
        pendingBandLevels = bandLevels;
        pendingBassStrength = bassStrength;
        mainHandler.post(() -> {
            try {
                if (equalizer != null) {
                    equalizer.setEnabled(enabled);
                    if (bandLevels != null) {
                        short numBands = equalizer.getNumberOfBands();
                        short[] range = equalizer.getBandLevelRange();
                        for (short i = 0; i < Math.min(numBands, bandLevels.length); i++) {
                            short clamped = (short) Math.max(range[0], Math.min(range[1], bandLevels[i]));
                            equalizer.setBandLevel(i, clamped);
                        }
                    }
                }
                if (bassBoost != null && bassBoost.getStrengthSupported()) {
                    bassBoost.setEnabled(enabled && bassStrength > 0);
                    bassBoost.setStrength((short) Math.max(0, Math.min(1000, bassStrength)));
                }
            } catch (Exception e) {
                Log.w(TAG, "Equalizer update error: " + e.getMessage());
            }
        });
    }

    public Equalizer getEqualizer() {
        return equalizer;
    }

    public double getCurrentPositionSec() {
        return exoPlayer != null ? Math.max(0, exoPlayer.getCurrentPosition() / 1000.0) : 0.0;
    }

    public double getDurationSec() {
        if (exoPlayer == null) return 0.0;
        long d = exoPlayer.getDuration();
        return (d == C.TIME_UNSET || d < 0) ? 0.0 : d / 1000.0;
    }

    public boolean isCurrentlyPlaying() {
        return exoPlayer != null && exoPlayer.isPlaying();
    }

    public String getCurrentTrackId() {
        return currentTrackId;
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        Player player = mediaSession != null ? mediaSession.getPlayer() : null;
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(progressRunnable);
        preloadExecutor.shutdownNow();
        if (equalizer != null) {
            try { equalizer.release(); } catch (Exception ignored) {}
            equalizer = null;
        }
        if (bassBoost != null) {
            try { bassBoost.release(); } catch (Exception ignored) {}
            bassBoost = null;
        }
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        if (exoPlayer != null) {
            exoPlayer.release();
            exoPlayer = null;
        }
        instance = null;
        super.onDestroy();
    }
}
