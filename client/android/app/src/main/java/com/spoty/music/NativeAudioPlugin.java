package com.spoty.music;

import android.content.ComponentName;
import android.media.audiofx.Equalizer;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

@CapacitorPlugin(name = "NativeAudio")
public class NativeAudioPlugin extends Plugin implements NativeAudioService.EventListener {
    private ListenableFuture<MediaController> controllerFuture;
    private MediaController mediaController;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        super.load();
        NativeAudioService.setEventListener(this);
        ensureServiceConnected(null);
    }

    private void ensureServiceConnected(Runnable onReady) {
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null) {
            if (onReady != null) onReady.run();
            return;
        }
        mainHandler.post(() -> {
            if (NativeAudioService.getInstance() != null) {
                if (onReady != null) onReady.run();
                return;
            }
            if (controllerFuture == null) {
                SessionToken token = new SessionToken(
                    getContext(),
                    new ComponentName(getContext(), NativeAudioService.class)
                );
                controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
                controllerFuture.addListener(() -> {
                    try {
                        mediaController = controllerFuture.get();
                    } catch (Exception e) {
                        controllerFuture = null;
                    }
                    if (onReady != null) onReady.run();
                }, ContextCompat.getMainExecutor(getContext()));
            } else {
                controllerFuture.addListener(() -> {
                    if (onReady != null) onReady.run();
                }, ContextCompat.getMainExecutor(getContext()));
            }
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.reject("Missing audio URL");
            return;
        }
        String trackId = call.getString("trackId", "");
        String title = call.getString("title", "Spoty Track");
        String artist = call.getString("artist", "Spoty Music");
        String album = call.getString("album", "Spoty");
        String artwork = call.getString("artwork", "");
        Double startPosSec = call.getDouble("startPosition", 0.0);
        long startPosMs = startPosSec != null && startPosSec > 0 ? Math.round(startPosSec * 1000.0) : 0L;

        ensureServiceConnected(() -> {
            NativeAudioService service = NativeAudioService.getInstance();
            if (service != null) {
                service.playMedia(url, trackId, title, artist, album, artwork, startPosMs);
                call.resolve();
            } else {
                call.reject("NativeAudioService unavailable");
            }
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null) service.pauseMedia();
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        ensureServiceConnected(() -> {
            NativeAudioService service = NativeAudioService.getInstance();
            if (service != null) service.resumeMedia();
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null) service.stopMedia();
        call.resolve();
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        Double pos = call.getDouble("position", 0.0);
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null && pos != null) {
            service.seekToSeconds(pos);
        }
        call.resolve();
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        Double vol = call.getDouble("volume", 0.8);
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null && vol != null) {
            service.setVolumeLevel(vol.floatValue());
        }
        call.resolve();
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        Boolean muted = call.getBoolean("muted", false);
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null && muted != null) {
            service.setMutedState(muted);
        }
        call.resolve();
    }

    @PluginMethod
    public void preload(PluginCall call) {
        String url = call.getString("url", "");
        ensureServiceConnected(() -> {
            NativeAudioService service = NativeAudioService.getInstance();
            if (service != null && url != null && !url.isEmpty()) {
                service.preloadUrl(url);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setEqualizer(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", false);
        Integer bassStrength = call.getInt("bassBoost", 0);
        JSArray bandsArr = call.getArray("bands");

        short[] bandLevels = null;
        if (bandsArr != null) {
            bandLevels = new short[bandsArr.length()];
            for (int i = 0; i < bandsArr.length(); i++) {
                try {
                    bandLevels[i] = (short) bandsArr.getInt(i);
                } catch (Exception e) {
                    bandLevels[i] = 0;
                }
            }
        }

        final short[] finalBands = bandLevels;
        ensureServiceConnected(() -> {
            NativeAudioService service = NativeAudioService.getInstance();
            if (service != null) {
                service.configureEqualizer(
                    Boolean.TRUE.equals(enabled),
                    finalBands,
                    bassStrength != null ? bassStrength.shortValue() : 0
                );
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getEqualizerInfo(PluginCall call) {
        JSObject res = new JSObject();
        NativeAudioService service = NativeAudioService.getInstance();
        Equalizer eq = service != null ? service.getEqualizer() : null;
        if (eq != null) {
            try {
                short numBands = eq.getNumberOfBands();
                short[] range = eq.getBandLevelRange();
                JSArray freqs = new JSArray();
                JSArray levels = new JSArray();
                for (short i = 0; i < numBands; i++) {
                    freqs.put(eq.getCenterFreq(i) / 1000); // Hz
                    levels.put((int) eq.getBandLevel(i));
                }
                res.put("available", true);
                res.put("minLevel", (int) range[0]);
                res.put("maxLevel", (int) range[1]);
                res.put("centerFreqsHz", freqs);
                res.put("levels", levels);
                call.resolve(res);
                return;
            } catch (Exception ignored) {}
        }
        res.put("available", false);
        res.put("minLevel", -1500);
        res.put("maxLevel", 1500);
        JSArray defaultFreqs = new JSArray();
        defaultFreqs.put(60);
        defaultFreqs.put(230);
        defaultFreqs.put(910);
        defaultFreqs.put(3600);
        defaultFreqs.put(14000);
        res.put("centerFreqsHz", defaultFreqs);
        call.resolve(res);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        JSObject res = new JSObject();
        NativeAudioService service = NativeAudioService.getInstance();
        if (service != null) {
            res.put("isPlaying", service.isCurrentlyPlaying());
            res.put("currentTime", service.getCurrentPositionSec());
            res.put("duration", service.getDurationSec());
            res.put("trackId", service.getCurrentTrackId());
        } else {
            res.put("isPlaying", false);
            res.put("currentTime", 0.0);
            res.put("duration", 0.0);
            res.put("trackId", "");
        }
        call.resolve(res);
    }

    @Override
    public void onStateChanged(boolean isPlaying, boolean isBuffering, double currentTime, double duration, String trackId) {
        JSObject data = new JSObject();
        data.put("isPlaying", isPlaying);
        data.put("isBuffering", isBuffering);
        data.put("currentTime", currentTime);
        data.put("duration", duration);
        data.put("trackId", trackId);
        notifyListeners("stateChange", data);
    }

    @Override
    public void onTimeUpdate(double currentTime, double duration, double bufferedPosition, String trackId) {
        JSObject data = new JSObject();
        data.put("currentTime", currentTime);
        data.put("duration", duration);
        data.put("bufferedPosition", bufferedPosition);
        data.put("trackId", trackId);
        notifyListeners("timeUpdate", data);
    }

    @Override
    public void onTrackEnded(String trackId) {
        JSObject data = new JSObject();
        data.put("trackId", trackId);
        notifyListeners("trackEnded", data);
    }

    @Override
    public void onPlaybackError(String message, String trackId) {
        JSObject data = new JSObject();
        data.put("message", message);
        data.put("trackId", trackId);
        notifyListeners("playbackError", data);
    }

    @Override
    public void onRemoteControl(String action) {
        JSObject data = new JSObject();
        data.put("action", action);
        notifyListeners("remoteControl", data);
    }

    @Override
    protected void handleOnDestroy() {
        NativeAudioService.setEventListener(null);
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
            controllerFuture = null;
        }
        super.handleOnDestroy();
    }
}
