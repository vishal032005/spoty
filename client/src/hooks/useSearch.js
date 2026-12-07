import { useState, useEffect, useRef, useCallback } from 'react';
import { API_BASE } from '../config';
import { searchJioSaavnDirect, searchYouTubeDirect } from '../utils/saavnDecrypt';

export function useSearch() {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [results, setResults] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState(null);
  const [source, setSource] = useState('all'); // 'all' | 'piped' | 'saavn' | 'archive'
  const [filterType, setFilterType] = useState('all'); // 'all' | 'track' | 'artist' | 'album'
  const [recentSearches, setRecentSearches] = useState(() => {
    try {
      const saved = localStorage.getItem('spoty_recent_searches');
      return saved ? JSON.parse(saved) : ['Arijit Singh', 'Atif Aslam', 'Lofi Beats', 'Coldplay'];
    } catch {
      return ['Arijit Singh', 'Atif Aslam', 'Lofi Beats'];
    }
  });

  const abortControllerRef = useRef(null);
  const offsetRef = useRef(0);
  const saavnPageRef = useRef(1);
  const LIMIT = 25;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 280);
    return () => clearTimeout(timer);
  }, [query]);

  const addRecentSearch = useCallback((term) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setRecentSearches(prev => {
      const filtered = prev.filter(s => s.toLowerCase() !== trimmed.toLowerCase());
      const updated = [trimmed, ...filtered].slice(0, 10);
      try {
        localStorage.setItem('spoty_recent_searches', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }, []);

  const removeRecentSearch = useCallback((term) => {
    setRecentSearches(prev => {
      const updated = prev.filter(s => s !== term);
      try {
        localStorage.setItem('spoty_recent_searches', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    localStorage.removeItem('spoty_recent_searches');
  }, []);

  useEffect(() => {
    if (!debouncedQuery) {
      setResults([]);
      setIsLoading(false);
      setHasMore(false);
      offsetRef.current = 0;
      saavnPageRef.current = 1;
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    setError(null);
    offsetRef.current = 0;
    saavnPageRef.current = 1;

    const url = `${API_BASE}/api/search?q=${encodeURIComponent(debouncedQuery)}&source=${source}&type=${filterType}&limit=${LIMIT}&offset=0`;

    const backendPromise = fetch(url, { signal: controller.signal })
      .then(res => res.ok ? res.json() : { results: [] })
      .then(data => data.results || [])
      .catch(() => []);

    const saavnPromise = (source === 'all' || source === 'saavn')
      ? searchJioSaavnDirect(debouncedQuery, 1, LIMIT, controller.signal)
      : Promise.resolve([]);

    const ytPromise = (source === 'all' || source === 'piped')
      ? searchYouTubeDirect(debouncedQuery, 15, controller.signal)
      : Promise.resolve([]);

    Promise.all([saavnPromise, ytPromise, backendPromise])
      .then(([saavnResults, ytDirectResults, backendResults]) => {
        if (controller.signal.aborted) return;

        const cleanBackend = backendResults.filter(r => !r.tag?.toLowerCase().includes('itunes'));
        const combined = [];
        const seenIds = new Set();

        const addUnique = (item) => {
          const normTitle = (item.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
          if (!seenIds.has(item.id) && !seenIds.has(normTitle)) {
            seenIds.add(item.id);
            seenIds.add(normTitle);
            combined.push(item);
          }
        };

        saavnResults.forEach(addUnique);
        ytDirectResults.forEach(addUnique);
        cleanBackend.forEach(addUnique);

        setResults(combined);
        setHasMore(saavnResults.length >= 10 || cleanBackend.length >= 10);
        setIsLoading(false);
        addRecentSearch(debouncedQuery);
      })
      .catch(err => {
        if (err.name === 'AbortError') return;
        console.error('Search fetch failed:', err);
        setError('Failed to load search results.');
        setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [debouncedQuery, source, filterType, addRecentSearch]);

  const loadMore = useCallback(() => {
    if (isLoadingMore || !hasMore || !debouncedQuery) return;

    const nextOffset = offsetRef.current + LIMIT;
    offsetRef.current = nextOffset;
    const nextPage = saavnPageRef.current + 1;
    saavnPageRef.current = nextPage;
    setIsLoadingMore(true);

    const url = `${API_BASE}/api/search?q=${encodeURIComponent(debouncedQuery)}&source=${source}&type=${filterType}&limit=${LIMIT}&offset=${nextOffset}`;

    const backendMore = fetch(url)
      .then(res => res.ok ? res.json() : { results: [] })
      .then(data => (data.results || []).filter(r => !r.tag?.toLowerCase().includes('itunes')))
      .catch(() => []);

    const saavnMore = (source === 'all' || source === 'saavn')
      ? searchJioSaavnDirect(debouncedQuery, nextPage, LIMIT)
      : Promise.resolve([]);

    Promise.all([saavnMore, backendMore])
      .then(([saavnItems, backendItems]) => {
        const newItems = [...saavnItems, ...backendItems];
        if (newItems.length === 0) {
          setHasMore(false);
        } else {
          setResults(prev => {
            const existingIds = new Set(prev.map(p => p.id));
            const uniqueNew = newItems.filter(item => !existingIds.has(item.id));
            return [...prev, ...uniqueNew];
          });
          setHasMore(saavnItems.length >= 10 || backendItems.length >= 10);
        }
        setIsLoadingMore(false);
      })
      .catch(() => {
        setIsLoadingMore(false);
      });
  }, [isLoadingMore, hasMore, debouncedQuery, source, filterType]);

  return {
    query,
    setQuery,
    debouncedQuery,
    results,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    source,
    setSource,
    filterType,
    setFilterType,
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    clearRecentSearches,
    loadMore
  };
}
