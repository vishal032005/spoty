import { Capacitor, registerPlugin } from '@capacitor/core';

const NativeAudioPlugin = registerPlugin('NativeAudio');

export const isNativeAndroid = () => {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
};

export const NativeAudio = {
  async play(options) {
    if (!isNativeAndroid()) return false;
    await NativeAudioPlugin.play(options);
    return true;
  },
  async pause() {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.pause();
  },
  async resume() {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.resume();
  },
  async stop() {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.stop();
  },
  async seekTo(position) {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.seekTo({ position });
  },
  async setVolume(volume) {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.setVolume({ volume });
  },
  async setMuted(muted) {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.setMuted({ muted });
  },
  async preload(url) {
    if (!isNativeAndroid() || !url) return;
    try {
      await NativeAudioPlugin.preload({ url });
    } catch {}
  },
  async setEqualizer(options) {
    if (!isNativeAndroid()) return;
    await NativeAudioPlugin.setEqualizer(options);
  },
  async getEqualizerInfo() {
    if (!isNativeAndroid()) {
      return { available: false, minLevel: -1500, maxLevel: 1500, centerFreqsHz: [60, 230, 910, 3600, 14000] };
    }
    return await NativeAudioPlugin.getEqualizerInfo();
  },
  async getState() {
    if (!isNativeAndroid()) return null;
    return await NativeAudioPlugin.getState();
  },
  async downloadToPublicMusic(options) {
    if (!isNativeAndroid()) return null;
    return await NativeAudioPlugin.downloadToPublicMusic(options);
  },
  async checkUriExists(uri) {
    if (!isNativeAndroid() || !uri) return false;
    try {
      const res = await NativeAudioPlugin.checkUriExists({ uri });
      return Boolean(res?.exists);
    } catch {
      return false;
    }
  },
  async deleteMediaUri(uri) {
    if (!isNativeAndroid() || !uri) return;
    try {
      await NativeAudioPlugin.deleteMediaUri({ uri });
    } catch {}
  },
  addListener(eventName, cb) {
    if (!isNativeAndroid()) return { remove: () => {} };
    return NativeAudioPlugin.addListener(eventName, cb);
  }
};
