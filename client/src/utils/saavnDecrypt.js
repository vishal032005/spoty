import CryptoJS from 'crypto-js';
import { Capacitor } from '@capacitor/core';
import { nativeFetchJson, nativeFetchText } from './nativeHttp';

const DES_KEY = CryptoJS.enc.Utf8.parse('38346591');

export function decryptSaavnUrl(encryptedUrl) {
  if (!encryptedUrl) return '';
  try {
    const decrypted = CryptoJS.DES.decrypt(
      { ciphertext: CryptoJS.enc.Base64.parse(encryptedUrl.trim()) },
      DES_KEY,
      {
        mode: CryptoJS.mode.ECB,
        padding: CryptoJS.pad.Pkcs7
      }
    );
    const raw = decrypted.toString(CryptoJS.enc.Utf8);
    if (!raw) return '';
    return raw.replace(/_96\.mp4$/, '_320.mp4').replace(/_160\.mp4$/, '_320.mp4');
  } catch (err) {
    console.warn('Saavn decrypt error:', err);
    return '';
  }
}

export function formatSaavnTitle(str) {
  if (!str) return 'Unknown Title';
  return str
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

export function cleanQueryTitle(rawTitle) {
  return (rawTitle || '')
    .replace(/^(full\s+)?(video|song|audio|lyric(al)?\s+video)\s*[:|-]\s*/i, '')
    .replace(/\s*[\(\[](official|video|audio|lyric|lyrics|full\s+song|hd|4k|remix|from|teaser|trailer|song).*?[\)\]]/gi, '')
    .replace(/\|\s*.*$/g, '')
    .replace(/-\s*.*$/g, '')
    .replace(/[^\w\s\u0900-\u097F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fetches tracks directly from JioSaavn search API using CORS-free native HTTP on Android.
 */
export async function searchJioSaavnDirect(q, page = 1, limit = 25, signal) {
  try {
    const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=${limit}&p=${page}&q=${encodeURIComponent(q)}`;
    const data = await nativeFetchJson(url, { signal, timeoutMs: 6000 });
    const songs = data?.results || [];
    if (!Array.isArray(songs)) return [];

    const results = [];
    for (const song of songs) {
      const audioUrl = decryptSaavnUrl(song.more_info?.encrypted_media_url);
      if (!audioUrl) continue;

      results.push({
        type: 'track',
        title: formatSaavnTitle(song.title),
        image: (song.image || '').replace('150x150', '500x500'),
        subtitle: formatSaavnTitle(song.subtitle || song.more_info?.music || 'Various Artists'),
        id: `saavn_${song.id}`,
        tag: 'JioSaavn (Full 320kbps)',
        previewUrl: audioUrl,
        duration: parseInt(song.more_info?.duration, 10) || 240
      });
    }
    return results;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      console.warn('[searchJioSaavnDirect] Notice:', err?.message || err);
    }
    return [];
  }
}

/**
 * Searches YouTube directly from device on native Android (bypasses Render cold-start).
 */
export async function searchYouTubeDirect(q, limit = 15, signal) {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const html = await nativeFetchText(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      {
        headers: {
          'Accept-Language': 'en-US,en;q=0.9'
        },
        signal,
        timeoutMs: 6500
      }
    );
    const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
    if (!match) return [];
    const data = JSON.parse(match[1]);
    const contents =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];

    const results = [];
    for (const item of contents) {
      const vr = item.videoRenderer;
      if (!vr || !vr.videoId) continue;
      const videoId = vr.videoId;
      const title = vr.title?.runs?.map(r => r.text).join('') || 'Unknown Title';
      const artist = vr.ownerText?.runs?.map(r => r.text).join('') || 'YouTube';
      const thumb = vr.thumbnail?.thumbnails?.slice(-1)[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      let durationSec = 180;
      const durationText = vr.lengthText?.simpleText;
      if (durationText) {
        const parts = durationText.split(':').map(Number);
        if (parts.length === 2) durationSec = parts[0] * 60 + parts[1];
        else if (parts.length === 3) durationSec = parts[0] * 3600 + parts[1] * 60 + parts[2];
      }

      results.push({
        type: 'track',
        title,
        image: thumb,
        subtitle: artist,
        id: `yt_${videoId}`,
        tag: 'YouTube (Smart Audio)',
        previewUrl: `/api/stream/youtube?id=${videoId}`,
        duration: durationSec
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Resolves a YouTube or ambiguous track to a direct 320kbps stream via JioSaavn match.
 */
export async function matchSmartAudioStream(track) {
  if (!track) return null;
  const cleanTitle = cleanQueryTitle(track.title);
  if (!cleanTitle) return null;

  const songs = await searchJioSaavnDirect(cleanTitle, 1, 5);
  if (songs.length > 0 && songs[0].previewUrl) {
    return {
      audioUrl: songs[0].previewUrl,
      duration: songs[0].duration || track.duration || 240,
      image: songs[0].image || track.image
    };
  }
  return null;
}
