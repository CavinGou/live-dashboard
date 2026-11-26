import { describe, expect, test } from "bun:test";

import {
  handleCurrentEvents,
  publishCurrentUpdate,
  publishPerformanceUpdate,
} from "./current-events";

describe("current events", () => {
  test("streams report updates over SSE", async () => {
    const abortController = new AbortController();
    const response = handleCurrentEvents(
      new Request("http://localhost/api/events", {
        signal: abortController.signal,
      }),
    );
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let output = "";

    output += decoder.decode((await reader.read()).value);
    output += decoder.decode((await reader.read()).value);

    publishCurrentUpdate("test");
    output += decoder.decode((await reader.read()).value);

    abortController.abort();
    await reader.cancel();

    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(output).toContain("event: ready");
    expect(output).toContain("event: current");
    expect(output).toContain('"reason":"test"');
  });

  test("streams performance snapshots over SSE", async () => {
    const abortController = new AbortController();
    const response = handleCurrentEvents(
      new Request("http://localhost/api/events", {
        signal: abortController.signal,
      }),
    );
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let output = "";

    output += decoder.decode((await reader.read()).value);
    output += decoder.decode((await reader.read()).value);

    publishPerformanceUpdate("pc-one", {
      cpu_percent: 42.5,
      memory_percent: 61,
      memory_used_bytes: 16_000_000_000,
      memory_total_bytes: 32_000_000_000,
      gpu_percent: 77,
      gpu_memory_percent: 48,
      sampled_at: "2026-10-29T12:00:00.000Z",
      received_at: "2026-10-29T12:00:00.100Z",
    });
    output += decoder.decode((await reader.read()).value);

    abortController.abort();
    await reader.cancel();

    expect(output).toContain("event: performance");
    expect(output).toContain('"device_id":"pc-one"');
    expect(output).toContain('"cpu_percent":42.5');
  });
});
