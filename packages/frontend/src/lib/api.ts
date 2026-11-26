import type { DashboardSettings, DashboardSettingsResponse } from "./dashboard-settings";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

export interface PerformanceSnapshot {
  cpu_percent: number | null;
  memory_percent: number | null;
  memory_used_bytes: number | null;
  memory_total_bytes: number | null;
  gpu_percent: number | null;
  gpu_memory_percent: number | null;
  sampled_at: string;
  received_at: string;
}

export interface DeviceState {
  device_id: string;
  device_name: string;
  platform: string;
  app_id: string;
  app_name: string;
  display_title?: string;
  last_seen_at: string;
  is_online: number;
  performance?: PerformanceSnapshot | null;
  extra?: {
    battery_percent?: number;
    battery_charging?: boolean;
    app_icon?: string;
    music?: {
      title?: string;
      artist?: string;
      app?: string;
      cover?: string;
    };
  };
}

export interface ActivityRecord {
  id: number;
  device_id: string;
  device_name: string;
  platform: string;
  app_id: string;
  app_name: string;
  display_title?: string;
  started_at: string;
}

export interface TimelineSegment {
  app_name: string;
  app_id: string;
  display_title?: string;
  started_at: string;
  ended_at: string | null;
  duration_minutes: number;
  duration_seconds?: number;
  device_id: string;
  device_name: string;
}

export interface CurrentResponse {
  devices: DeviceState[];
  recent_activities: ActivityRecord[];
  server_time: string;
  viewer_count: number;
}

export interface TimelineResponse {
  date: string;
  segments: TimelineSegment[];
  summary: Record<string, Record<string, number>>;
}

export interface SiteConfig {
  displayName: string;
  siteTitle: string;
  siteDescription: string;
  siteFavicon: string;
}

export interface DashboardRequestOptions {
  baseUrl?: string;
  dashboardId?: string;
}

export interface BackgroundResponse {
  source: "activity" | "infinity" | "bing" | "fallback" | "custom";
  url: string | null;
  device_id: string;
  app_id: string;
  app_name: string;
  display_title: string;
  title: string;
  copyright: string;
  refresh_after_ms?: number;
}

export interface CurrentEventPayload {
  version: number;
  reason: string;
  updated_at: string;
}

export interface PerformanceEventPayload {
  version: number;
  device_id: string;
  performance: PerformanceSnapshot;
}

export async function fetchCurrent(signal?: AbortSignal, _options?: DashboardRequestOptions): Promise<CurrentResponse> {
  const res = await fetch(`${API_BASE}/api/current`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchTimeline(date: string, signal?: AbortSignal, _options?: DashboardRequestOptions): Promise<TimelineResponse> {
  const tz = new Date().getTimezoneOffset(); // e.g. -480 for UTC+8
  const url = `${API_BASE}/api/timeline?date=${encodeURIComponent(date)}&tz=${tz}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchConfig(signal?: AbortSignal): Promise<SiteConfig> {
  const res = await fetch(`${API_BASE}/api/config`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchBackground(
  deviceId: string,
  signal?: AbortSignal,
): Promise<BackgroundResponse> {
  const url = `${API_BASE}/api/background?device_id=${encodeURIComponent(deviceId)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchDashboardSettings(signal?: AbortSignal): Promise<DashboardSettingsResponse> {
  const res = await fetch(`${API_BASE}/api/settings`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Remote wallpapers load through our own proxy: several image CDNs reject
 * hotlinked requests, and browsers then drop the response (opaque response blocking).
 */
export function backgroundSrc(url: string): string {
  if (!url) return "";
  if (url.startsWith("data:") || url.startsWith("blob:")) return url;
  return `${API_BASE}/api/app-background?url=${encodeURIComponent(url)}`;
}

export async function putDashboardSettings(
  settings: DashboardSettings,
  token: string,
): Promise<DashboardSettingsResponse> {
  const res = await fetch(`${API_BASE}/api/settings`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(settings),
  });

  if (!res.ok) {
    if (res.status === 401) throw new Error("管理口令不正确");
    if (res.status === 503) throw new Error("服务端未配置写入口令");
    throw new Error(`HTTP ${res.status}`);
  }

  return res.json();
}

export function subscribeCurrentEvents(
  onChange: (event: CurrentEventPayload) => void,
  onConnectionChange?: (connected: boolean) => void,
  onSettingsChange?: () => void,
  onPerformanceChange?: (event: PerformanceEventPayload) => void,
): () => void {
  if (typeof EventSource === "undefined") {
    onConnectionChange?.(false);
    return () => {};
  }

  const source = new EventSource(`${API_BASE}/api/events`);
  let disconnectTimer: number | undefined;

  const markConnected = () => {
    if (disconnectTimer !== undefined) {
      window.clearTimeout(disconnectTimer);
      disconnectTimer = undefined;
    }
    onConnectionChange?.(true);
  };

  const markDisconnected = () => {
    if (disconnectTimer !== undefined) {
      window.clearTimeout(disconnectTimer);
    }
    disconnectTimer = window.setTimeout(() => {
      if (source.readyState !== EventSource.OPEN) {
        onConnectionChange?.(false);
      }
    }, 1_500);
  };

  const handleCurrent = (event: MessageEvent<string>) => {
    markConnected();
    try {
      onChange(JSON.parse(event.data) as CurrentEventPayload);
    } catch {
      // Ignore malformed event payloads and keep the stream alive.
    }
  };

  const handlePerformance = (event: MessageEvent<string>) => {
    markConnected();
    try {
      onPerformanceChange?.(JSON.parse(event.data) as PerformanceEventPayload);
    } catch {
      // Ignore malformed event payloads and keep the stream alive.
    }
  };

  source.addEventListener("current", handleCurrent as EventListener);
  source.addEventListener("performance", handlePerformance as EventListener);
  source.addEventListener("settings", () => onSettingsChange?.());
  source.addEventListener("ready", markConnected);
  source.addEventListener("open", markConnected);
  source.addEventListener("error", markDisconnected);

  return () => {
    if (disconnectTimer !== undefined) {
      window.clearTimeout(disconnectTimer);
    }
    source.close();
  };
}
