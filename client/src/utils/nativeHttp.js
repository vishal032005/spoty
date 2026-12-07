import { Capacitor, CapacitorHttp } from '@capacitor/core';

/**
 * Performs a CORS-free GET/POST request returning parsed JSON.
 * Uses native Android HttpURLConnection via CapacitorHttp when running on device,
 * avoiding WebView CORS blocks on APIs like jiosaavn.com and lrclib.net.
 */
export async function nativeFetchJson(url, options = {}) {
  const { method = 'GET', headers = {}, body = null, timeoutMs = 6000 } = options;

  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: body,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'text'
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    if (typeof res.data === 'string') {
      return JSON.parse(res.data);
    }
    return res.data;
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    signal: options.signal || AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

/**
 * Performs a CORS-free GET request returning raw text/HTML on native Android.
 */
export async function nativeFetchText(url, options = {}) {
  const { headers = {}, timeoutMs = 6500 } = options;

  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url,
      method: 'GET',
      headers,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'text'
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  const res = await fetch(url, {
    headers,
    signal: options.signal || AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}
