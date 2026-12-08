import { Platform } from 'react-native';

import { apiFetch } from '@/src/api/http';
import type { PlaceSemanticTag } from '@/src/types/context';

/**
 * Client for the Amap-backed location endpoints.
 *
 * All Amap traffic goes through the backend so the Web service key never ships
 * inside the APK. The phone only sends a coordinate; the server does geocoding,
 * POI lookup and route estimation.
 */

export type ResolvedLocation = {
  found: boolean;
  address?: string;
  city?: string;
  district?: string;
  poiName?: string;
  adcode?: string;
  placeTag?: PlaceSemanticTag;
  tagReason?: string;
};

/**
 * Coordinate system bridge.
 *
 * expo-location returns WGS-84 on Android and GCJ-02 on iOS, while Amap expects
 * GCJ-02. Passing `crs=wgs84` tells the server to convert, so the two platforms
 * agree on where the user is.
 */
function crsParam(): string {
  return Platform.OS === 'android' ? '&crs=wgs84' : '';
}

export async function resolveLocation(input: {
  lat: number;
  lng: number;
}): Promise<ResolvedLocation | null> {
  try {
    return await apiFetch<ResolvedLocation>(
      `/v1/location/resolve?lat=${input.lat}&lng=${input.lng}${crsParam()}`,
      { timeoutMs: 12_000 },
    );
  } catch (error) {
    console.warn('[amap] resolve failed', error);
    return null;
  }
}

export type NearbyPlace = {
  id: string;
  name: string;
  type: string;
  address: string;
  distance: number;
  lat: number;
  lng: number;
  tel?: string;
};

export async function searchNearby(input: {
  lat: number;
  lng: number;
  keywords?: string;
  category?: string;
  radius?: number;
  limit?: number;
}): Promise<NearbyPlace[]> {
  const params = new URLSearchParams({
    lat: String(input.lat),
    lng: String(input.lng),
    radius: String(input.radius ?? 2000),
    limit: String(input.limit ?? 10),
  });
  if (input.keywords) params.set('q', input.keywords);
  if (input.category) params.set('category', input.category);

  try {
    const payload = await apiFetch<{ results?: NearbyPlace[] }>(
      `/v1/location/nearby?${params.toString()}${crsParam()}`,
      { timeoutMs: 12_000 },
    );
    return payload.results ?? [];
  } catch (error) {
    console.warn('[amap] nearby failed', error);
    return [];
  }
}

export type RouteEstimate = {
  found: boolean;
  target?: { address?: string; lat: number; lng: number };
  route?: { summary: string; distanceMeters: number; durationSeconds: number; mode: string };
};

export async function estimateRoute(input: {
  lat: number;
  lng: number;
  destination: string;
  mode?: 'driving' | 'walking';
}): Promise<RouteEstimate | null> {
  const params = new URLSearchParams({
    lat: String(input.lat),
    lng: String(input.lng),
    to: input.destination,
    mode: input.mode ?? 'driving',
  });
  try {
    return await apiFetch<RouteEstimate>(
      `/v1/location/route?${params.toString()}${crsParam()}`,
      { timeoutMs: 15_000 },
    );
  } catch (error) {
    console.warn('[amap] route failed', error);
    return null;
  }
}

/** Local weather for the current city, as a one-line description. */
export async function localWeather(input?: { city?: string; adcode?: string }): Promise<string | null> {
  const params = new URLSearchParams();
  if (input?.city) params.set('city', input.city);
  if (input?.adcode) params.set('adcode', input.adcode);

  try {
    const payload = await apiFetch<{
      found?: boolean;
      weather?: { city: string; weather: string; temperature: string; windDirection: string; windPower: string };
    }>(`/v1/location/weather?${params.toString()}`, { timeoutMs: 12_000 });

    const weather = payload.weather;
    if (!weather) return null;
    return `${weather.city} ${weather.weather} ${weather.temperature}℃ ${weather.windDirection}风${weather.windPower}级`;
  } catch {
    return null;
  }
}
