import { canReportActivity, upsertDevicePerformance } from "../db";
import { authenticateToken } from "../middleware/auth";
import { publishPerformanceUpdate } from "../services/current-events";
import type { PerformanceSnapshot } from "../types";

const MAX_BYTES = 9_007_199_254_740_991;

function optionalPercent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function optionalBytes(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(MAX_BYTES, Math.round(value)));
}

function validTimestamp(value: unknown): string {
  if (typeof value !== "string" || !value) return new Date().toISOString();
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return new Date().toISOString();
  if (Math.abs(timestamp.getTime() - Date.now()) > 5 * 60 * 1000) {
    return new Date().toISOString();
  }
  return timestamp.toISOString();
}

export async function handlePerformance(req: Request): Promise<Response> {
  const device = authenticateToken(req.headers.get("authorization"));
  if (!device) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!canReportActivity(device.device_id)) {
    return Response.json(
      { error: "Consent required: activity_reporting" },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const cpuPercent = optionalPercent(body.cpu_percent);
  const memoryPercent = optionalPercent(body.memory_percent);
  const memoryUsedBytes = optionalBytes(body.memory_used_bytes);
  const memoryTotalBytes = optionalBytes(body.memory_total_bytes);
  const gpuPercent = optionalPercent(body.gpu_percent);
  const gpuMemoryPercent = optionalPercent(body.gpu_memory_percent);

  if (
    cpuPercent === null &&
    memoryPercent === null &&
    memoryUsedBytes === null &&
    gpuPercent === null &&
    gpuMemoryPercent === null
  ) {
    return Response.json({ error: "No performance metrics supplied" }, { status: 400 });
  }

  const snapshot: PerformanceSnapshot = {
    cpu_percent: cpuPercent,
    memory_percent: memoryPercent,
    memory_used_bytes: memoryUsedBytes,
    memory_total_bytes: memoryTotalBytes,
    gpu_percent: gpuPercent,
    gpu_memory_percent: gpuMemoryPercent,
    sampled_at: validTimestamp(body.timestamp),
    received_at: new Date().toISOString(),
  };

  try {
    upsertDevicePerformance.run(
      device.device_id,
      snapshot.cpu_percent,
      snapshot.memory_percent,
      snapshot.memory_used_bytes,
      snapshot.memory_total_bytes,
      snapshot.gpu_percent,
      snapshot.gpu_memory_percent,
      snapshot.sampled_at,
      snapshot.received_at,
    );
  } catch (error) {
    console.error("[performance] DB update error:", error);
    return Response.json({ error: "Internal error" }, { status: 500 });
  }

  publishPerformanceUpdate(device.device_id, snapshot);
  return Response.json({ ok: true });
}
