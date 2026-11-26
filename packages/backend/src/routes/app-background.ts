const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

interface CachedImage {
  body: ArrayBuffer;
  type: string;
  expires: number;
}

const cache = new Map<string, CachedImage>();

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "[::1]") return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  return false;
}

function imageResponse(image: CachedImage): Response {
  return new Response(image.body, {
    headers: {
      "Content-Type": image.type,
      "Cache-Control": "public, max-age=86400",
      "Content-Length": String(image.body.byteLength),
    },
  });
}

function rememberImage(url: string, image: Omit<CachedImage, "expires">): CachedImage {
  const entry: CachedImage = { ...image, expires: Date.now() + CACHE_TTL_MS };
  cache.set(url, entry);

  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }

  return entry;
}

/**
 * Same-origin proxy for owner-provided wallpapers.
 * Some image CDNs reject hotlinked requests with a non-image error page, which
 * browsers then drop via opaque response blocking — proxying keeps them working.
 */
export async function handleAppBackground(requestUrl: URL): Promise<Response> {
  const raw = requestUrl.searchParams.get("url");
  if (!raw) {
    return Response.json({ error: "Missing url" }, { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return Response.json({ error: "Invalid url" }, { status: 400 });
  }

  if (target.protocol !== "https:" && target.protocol !== "http:") {
    return Response.json({ error: "Unsupported protocol" }, { status: 400 });
  }

  if (isPrivateHost(target.hostname)) {
    return Response.json({ error: "Forbidden host" }, { status: 403 });
  }

  const cached = cache.get(target.toString());
  if (cached && cached.expires > Date.now()) {
    return imageResponse(cached);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetch(target, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; LiveDashboard/1.0)",
        Accept: "image/*,*/*;q=0.8",
      },
    });

    if (!upstream.ok) {
      return Response.json({ error: `Upstream ${upstream.status}` }, { status: 502 });
    }

    const type = (upstream.headers.get("content-type") || "").split(";")[0].trim();
    if (!type.startsWith("image/")) {
      return Response.json({ error: "Upstream is not an image" }, { status: 415 });
    }

    const declaredLength = Number(upstream.headers.get("content-length") || 0);
    if (declaredLength > MAX_IMAGE_BYTES) {
      return Response.json({ error: "Image too large" }, { status: 413 });
    }

    const body = await upstream.arrayBuffer();
    if (body.byteLength > MAX_IMAGE_BYTES) {
      return Response.json({ error: "Image too large" }, { status: 413 });
    }

    return imageResponse(rememberImage(target.toString(), { body, type }));
  } catch {
    return Response.json({ error: "Upstream fetch failed" }, { status: 504 });
  } finally {
    clearTimeout(timer);
  }
}
