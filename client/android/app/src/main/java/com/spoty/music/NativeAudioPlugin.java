package com.spoty.music;

import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.res.AssetFileDescriptor;
import android.media.MediaScannerConnection;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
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
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativeAudio")
public class NativeAudioPlugin extends Plugin implements NativeAudioService.EventListener {
    private ListenableFuture<MediaController> controllerFuture;
    private MediaController mediaController;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService downloadExecutor = Executors.newFixedThreadPool(2);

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

    @PluginMethod
    public void downloadToPublicMusic(PluginCall call) {
        String urlStr = call.getString("url", "");
        String rawFileName = call.getString("fileName", "spoty_track");
        String title = call.getString("title", "Spoty Track");
        String artist = call.getString("artist", "Spoty Music");
        String trackId = call.getString("trackId", "");

        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("Missing download URL");
            return;
        }

        String cleanName = (rawFileName != null ? rawFileName : "spoty_track")
            .replaceAll("[\\\\/:*?\"<>|]", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (cleanName.isEmpty()) cleanName = "spoty_track_" + System.currentTimeMillis();
        if (cleanName.length() > 80) cleanName = cleanName.substring(0, 80).trim();
        final String displayName = cleanName + ".m4a";

        downloadExecutor.execute(() -> {
            HttpURLConnection conn = null;
            Uri insertedUri = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestProperty("User-Agent", "SpotyMusic/2.0 (Android)");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);
                conn.connect();

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("Download failed HTTP " + code);
                    return;
                }

                long totalLength = conn.getContentLengthLong();
                long downloadedBytes = 0;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContext().getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, displayName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, "audio/mp4");
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/Spoty");
                    values.put(MediaStore.Audio.Media.TITLE, title);
                    values.put(MediaStore.Audio.Media.ARTIST, artist);
                    values.put(MediaStore.Audio.Media.IS_MUSIC, 1);
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                    insertedUri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values);
                    if (insertedUri == null) {
                        call.reject("Could not create MediaStore audio entry");
                        return;
                    }

                    try (InputStream in = conn.getInputStream();
                         OutputStream out = resolver.openOutputStream(insertedUri)) {
                        if (out == null) {
                            resolver.delete(insertedUri, null, null);
                            call.reject("Could not open output stream");
                            return;
                        }
                        byte[] buf = new byte[16384];
                        int len;
                        long lastEmit = 0;
                        while ((len = in.read(buf)) != -1) {
                            out.write(buf, 0, len);
                            downloadedBytes += len;
                            long now = System.currentTimeMillis();
                            if (totalLength > 0 && now - lastEmit > 120) {
                                lastEmit = now;
                                int pct = (int) Math.min(99, (downloadedBytes * 100L) / totalLength);
                                JSObject prog = new JSObject();
                                prog.put("trackId", trackId);
                                prog.put("percent", pct);
                                prog.put("bytes", downloadedBytes);
                                prog.put("total", totalLength);
                                notifyListeners("downloadProgress", prog);
                            }
                        }
                        out.flush();
                    }

                    if (downloadedBytes < 1024) {
                        resolver.delete(insertedUri, null, null);
                        call.reject("Downloaded audio file was empty");
                        return;
                    }

                    ContentValues doneVals = new ContentValues();
                    doneVals.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(insertedUri, doneVals, null, null);

                    JSObject res = new JSObject();
                    res.put("uri", insertedUri.toString());
                    res.put("displayPath", "Music/Spoty/" + displayName);
                    res.put("fileSize", downloadedBytes);
                    call.resolve(res);
                } else {
                    File musicDir = new File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC),
                        "Spoty"
                    );
                    if (!musicDir.exists()) {
                        musicDir.mkdirs();
                    }
                    File outFile = new File(musicDir, displayName);
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[16384];
                        int len;
                        long lastEmit = 0;
                        while ((len = in.read(buf)) != -1) {
                            out.write(buf, 0, len);
                            downloadedBytes += len;
                            long now = System.currentTimeMillis();
                            if (totalLength > 0 && now - lastEmit > 120) {
                                lastEmit = now;
                                int pct = (int) Math.min(99, (downloadedBytes * 100L) / totalLength);
                                JSObject prog = new JSObject();
                                prog.put("trackId", trackId);
                                prog.put("percent", pct);
                                prog.put("bytes", downloadedBytes);
                                prog.put("total", totalLength);
                                notifyListeners("downloadProgress", prog);
                            }
                        }
                        out.flush();
                    }

                    if (downloadedBytes < 1024) {
                        outFile.delete();
                        call.reject("Downloaded audio file was empty");
                        return;
                    }

                    MediaScannerConnection.scanFile(
                        getContext(),
                        new String[]{outFile.getAbsolutePath()},
                        new String[]{"audio/mp4"},
                        null
                    );

                    JSObject res = new JSObject();
                    res.put("uri", Uri.fromFile(outFile).toString());
                    res.put("displayPath", "Music/Spoty/" + displayName);
                    res.put("fileSize", downloadedBytes);
                    call.resolve(res);
                }
            } catch (Exception e) {
                if (insertedUri != null) {
                    try { getContext().getContentResolver().delete(insertedUri, null, null); } catch (Exception ignored) {}
                }
                call.reject("Download error: " + e.getMessage());
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        });
    }

    @PluginMethod
    public void checkUriExists(PluginCall call) {
        String uriStr = call.getString("uri", "");
        JSObject res = new JSObject();
        if (uriStr == null || uriStr.isEmpty()) {
            res.put("exists", false);
            call.resolve(res);
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                File f = new File(uri.getPath());
                res.put("exists", f.exists() && f.length() > 0);
            } else {
                try (AssetFileDescriptor afd = getContext().getContentResolver().openAssetFileDescriptor(uri, "r")) {
                    res.put("exists", afd != null);
                }
            }
        } catch (Exception e) {
            res.put("exists", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void deleteMediaUri(PluginCall call) {
        String uriStr = call.getString("uri", "");
        try {
            if (uriStr != null && !uriStr.isEmpty()) {
                Uri uri = Uri.parse(uriStr);
                if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                    new File(uri.getPath()).delete();
                } else {
                    getContext().getContentResolver().delete(uri, null, null);
                }
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        downloadExecutor.shutdownNow();
        NativeAudioService.setEventListener(null);
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
            controllerFuture = null;
        }
        super.handleOnDestroy();
    }
}
