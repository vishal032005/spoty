const BaseAdapter = require('./baseAdapter');
const CryptoJS = require('crypto-js');

const DES_KEY = CryptoJS.enc.Utf8.parse('38346591');

function decryptSaavnUrl(encryptedUrl) {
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
  } catch {
    return '';
  }
}

function formatTitle(str) {
  if (!str) return 'Unknown Title';
  return str
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

class SaavnAdapter extends BaseAdapter {
  constructor() {
    super('saavn', 'JioSaavn (Full 320kbps)');
  }

  async search(query, options = {}) {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const limit = Math.min(parseInt(options.limit, 10) || 25, 40);
    const page = Math.floor((parseInt(options.offset, 10) || 0) / limit) + 1;

    try {
      const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=${limit}&p=${page}&q=${encodeURIComponent(cleanQuery)}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        },
        signal: AbortSignal.timeout(6000)
      });

      if (!res.ok) {
        throw new Error(`JioSaavn API HTTP ${res.status}`);
      }

      const data = await res.json();
      const songs = data.results || [];
      if (!Array.isArray(songs)) return [];

      const results = [];
      for (const song of songs) {
        const encryptedUrl = song.more_info?.encrypted_media_url;
        const audioUrl = decryptSaavnUrl(encryptedUrl);
        if (!audioUrl) continue;

        const title = formatTitle(song.title);
        const artist = formatTitle(song.subtitle || song.more_info?.music || 'Various Artists');
        const image = (song.image || '').replace('150x150', '500x500');

        results.push(this.formatItem({
          type: 'track',
          title,
          image,
          subtitle: artist,
          id: `saavn_${song.id}`,
          tag: 'JioSaavn (Full 320kbps)',
          previewUrl: audioUrl,
          duration: parseInt(song.more_info?.duration, 10) || 240
        }));
      }

      return results;
    } catch (err) {
      console.warn('[SaavnAdapter] Search error:', err.message);
      return [];
    }
  }
}

module.exports = SaavnAdapter;
