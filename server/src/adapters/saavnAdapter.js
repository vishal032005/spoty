const BaseAdapter = require('./baseAdapter');

class SaavnAdapter extends BaseAdapter {
  constructor() {
    super('saavn', 'JioSaavn (Full 320kbps)');
  }

  async search(query, options = {}) {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    try {
      // Fetch multiple pages to get more results (each page returns ~5 songs)
      const pages = [1, 2, 3, 4];
      const pageResults = await Promise.allSettled(
        pages.map(p =>
          fetch(`https://saavnapi-nine.vercel.app/result/?query=${encodeURIComponent(cleanQuery)}&page=${p}`, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(6000)
          }).then(r => r.ok ? r.json() : []).catch(() => [])
        )
      );

      const allSongs = [];
      const seenIds = new Set();
      for (const r of pageResults) {
        if (r.status === 'fulfilled' && Array.isArray(r.value)) {
          for (const song of r.value) {
            const sid = song.id || song.song;
            if (sid && !seenIds.has(sid)) {
              seenIds.add(sid);
              allSongs.push(song);
            }
          }
        }
      }

      return allSongs.map(song => {
        const audioUrl = song.media_url || song.media_preview_url || '';
        const title = (song.song || 'Unknown Title')
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&#039;/g, "'");
        const artist = song.primary_artists || song.singers || song.music || 'Various Artists';
        const image = song.image || '';

        return this.formatItem({
          type: 'track',
          title,
          image,
          subtitle: artist,
          id: `saavn_${song.id || Math.random().toString(36).substring(7)}`,
          tag: 'JioSaavn (Full 320kbps)',
          previewUrl: audioUrl,
          duration: parseInt(song.duration, 10) || 240
        });
      }).filter(s => Boolean(s.previewUrl));
    } catch (err) {
      console.warn('[SaavnAdapter] Search error:', err.message);
      return [];
    }
  }
}

module.exports = SaavnAdapter;
