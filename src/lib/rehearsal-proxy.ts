import { createHash, createHmac, randomBytes } from "node:crypto";

const maxRequestBytes = 4 * 1024 * 1024;
const proxiedPath = (path: string) =>
  /^\/(?:api|_serverFn|practice|admin|assets|fonts)(?:\/|$)/.test(path) ||
  ["/clinic-brand.png", "/clinic-favicon.png"].includes(path);

export function rehearsalProxyPath(path: string) {
  return proxiedPath(path) && path !== "/api/health/process";
}

export async function forwardRehearsalRequest(
  request: Request,
  targetPath: string,
): Promise<Response> {
  const hostname = process.env["DENTARA_PROXY_HOST"];
  const organizationId = process.env["DENTARA_PROXY_ORGANIZATION_ID"];
  const upstream = process.env["DENTARA_PROXY_UPSTREAM"];
  const secret = process.env["DENTARA_PROXY_SECRET"];
  const incomingHost =
    request.headers.get("host")?.toLowerCase() ?? new URL(request.url).host.toLowerCase();
  const allowedMethods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
  const railwayRuntime =
    process.env["DEMO_MODE"] === "true" &&
    process.env["RAILWAY_PROJECT_NAME"] === "dentara-v2-synthetic" &&
    process.env["RAILWAY_SERVICE_NAME"] === "dental-360-demo" &&
    process.env["RAILWAY_PUBLIC_DOMAIN"] === hostname &&
    typeof hostname === "string" &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.up\.railway\.app$/.test(
      hostname,
    );
  const vercelRuntime =
    process.env["VERCEL"] === "1" &&
    typeof hostname === "string" &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.vercel\.app$/.test(
      hostname,
    );
  if (
    (!vercelRuntime && !railwayRuntime) ||
    !hostname ||
    incomingHost !== hostname ||
    !organizationId ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(organizationId) ||
    !upstream ||
    !secret ||
    !rehearsalProxyPath(targetPath) ||
    !allowedMethods.has(request.method.toUpperCase())
  )
    return new Response("Clinic rehearsal unavailable", {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== `https://${hostname}`)
    return new Response("Request origin was not accepted.", {
      status: 403,
      headers: { "cache-control": "no-store" },
    });

  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(upstream);
    const allowedUpstream = vercelRuntime
      ? upstreamUrl.protocol === "https:"
      : upstreamUrl.protocol === "http:" &&
        upstreamUrl.hostname === "dentara-backend.railway.internal" &&
        upstreamUrl.port === "8080";
    if (
      !allowedUpstream ||
      upstreamUrl.username ||
      upstreamUrl.password ||
      upstreamUrl.search ||
      upstreamUrl.hash
    )
      throw new Error("Invalid upstream");
  } catch {
    return new Response("Clinic rehearsal unavailable", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
  const original = new URL(request.url);
  if (
    targetPath !== original.pathname ||
    !targetPath.startsWith("/") ||
    targetPath.startsWith("//")
  )
    return new Response("Invalid proxy target", {
      status: 400,
      headers: { "cache-control": "no-store" },
    });

  let body: Uint8Array | undefined;
  if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
    body = new Uint8Array(await request.clone().arrayBuffer());
    if (body.byteLength > maxRequestBytes)
      return new Response("This rehearsal proxy accepts request bodies up to 4 MiB.", {
        status: 413,
        headers: { "cache-control": "no-store" },
      });
  }
  const bytes = body ?? new Uint8Array();
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(24).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({
      v: 1,
      hostname,
      organizationId,
      timestamp,
      nonce,
      method: request.method.toUpperCase(),
      target: targetPath + original.search,
      bodySha256: createHash("sha256").update(bytes).digest("hex"),
    }),
  ).toString("base64url");
  const key = Buffer.from(secret, "base64url");
  if (key.length < 32)
    return new Response("Clinic rehearsal unavailable", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  const signature = createHmac("sha256", key).update(claims).digest("base64url");
  upstreamUrl.pathname = targetPath;
  upstreamUrl.search = original.search;
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (
      [
        "host",
        "content-length",
        "connection",
        "transfer-encoding",
        "x-forwarded-host",
        "x-forwarded-proto",
        "authorization",
        "x-dentara-rehearsal-assertion",
        "x-dentara-rehearsal-signature",
      ].includes(lower) ||
      lower.startsWith("x-vercel-")
    )
      continue;
    if (lower === "cookie") {
      const clinicCookies = value
        .split(";")
        .map((part) => part.trim())
        .filter((part) => /^(?:hello_erp|hello_erp_admin|hello_admin)=/.test(part));
      if (clinicCookies.length) headers.set("cookie", clinicCookies.join("; "));
    } else headers.set(name, value);
  }
  headers.set("x-dentara-rehearsal-assertion", claims);
  headers.set("x-dentara-rehearsal-signature", signature);
  headers.set("cache-control", "no-store");
  try {
    const response = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      ...(body ? { body: body as BodyInit } : {}),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    const resultHeaders = new Headers(response.headers);
    resultHeaders.set("cache-control", "private, no-store");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: resultHeaders,
    });
  } catch {
    return new Response("Clinic rehearsal backend unavailable", {
      status: 502,
      headers: { "cache-control": "no-store" },
    });
  }
}
