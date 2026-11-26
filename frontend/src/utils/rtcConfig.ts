import client from '../api/client';

export const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    { urls: 'stun:stun.relay.metered.ca:80' },
  ],
  iceCandidatePoolSize: 10,
};

let cachedConfig: RTCConfiguration | null = null;
let cachedAt = 0;
let inFlightFetch: Promise<RTCConfiguration> | null = null;
const CACHE_TTL_MS = 30 * 60 * 1000;

export const getCachedRtcConfig = (): RTCConfiguration => {
  return cachedConfig || DEFAULT_RTC_CONFIG;
};

export const getRtcConfig = async (): Promise<RTCConfiguration> => {
  if (cachedConfig && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedConfig;
  }

  if (inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    try {
      const res = await client.get('/meetings/ice-servers', { timeout: 3000 });
      const servers = res.data?.iceServers;
      if (Array.isArray(servers) && servers.length > 0) {
        cachedConfig = {
          iceServers: servers,
          iceCandidatePoolSize: 10,
        };
        cachedAt = Date.now();
        return cachedConfig;
      }
    } catch {
      // Fallback safely to public STUN config
    } finally {
      inFlightFetch = null;
    }
    return cachedConfig || DEFAULT_RTC_CONFIG;
  })();

  return inFlightFetch;
};

export const preloadRtcConfig = (): void => {
  getRtcConfig().catch(() => {});
};
