class LyricsAdapter {
  async getLyrics(title, artist, duration) {
    const cleanTitle = (title || '')
      .replace(/\s*[\(\[](from|feat\.|ft\.|official|video|audio|lyric|lyrics|full\s+song|hd|4k|remix).*?[\)\]]/gi, '')
      .trim();
    const primaryArtist = (artist || '').split(',')[0].split('&')[0].trim();

    try {
      const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle || title)}&artist_name=${encodeURIComponent(primaryArtist)}&duration=${duration || 0}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        if (data.plainLyrics || data.syncedLyrics) {
          return {
            plain: data.plainLyrics || null,
            synced: data.syncedLyrics || null
          };
        }
      }
    } catch {}

    try {
      const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${cleanTitle || title} ${primaryArtist}`.trim())}`;
      const res = await fetch(searchUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length > 0) {
          const best = list.find(item => item.syncedLyrics) || list.find(item => item.plainLyrics);
          if (best) {
            return {
              plain: best.plainLyrics || null,
              synced: best.syncedLyrics || null
            };
          }
        }
      }
    } catch {}

    return null;
  }
}

module.exports = new LyricsAdapter();
