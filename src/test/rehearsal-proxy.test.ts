import { afterEach, describe, expect, it, vi } from "vitest";
import { rehearsalProxyPath, forwardRehearsalRequest } from "../lib/rehearsal-proxy";

const host = "dental-360-kcvje57gw-gokulslabs-3343s-projects.vercel.app";
const railwayHost = "dental-360-demo-production.up.railway.app";
const key = Buffer.alloc(32, 12);
let captured: { url: string; init?: RequestInit } | undefined;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  captured = undefined;
});

describe("Dental 360 Vercel rehearsal proxy", () => {
  it("limits forwarding to clinic routes and signs exact requests server-side", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("DENTARA_PROXY_HOST", host);
    vi.stubEnv("DENTARA_PROXY_ORGANIZATION_ID", "d49a68a9-f372-4eb7-a2f5-6b67bd64923e");
    vi.stubEnv("DENTARA_PROXY_SECRET", key.toString("base64url"));
    vi.stubEnv("DENTARA_PROXY_UPSTREAM", "https://backend.example");
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      captured = { url: url.toString(), init };
      return new Response("ok", { status: 200 });
    });

    for (const path of [
      "/api/appointments",
      "/practice",
      "/admin",
      "/_serverFn/test",
      "/assets/erp.js",
      "/fonts/sans.ttf",
    ])
      expect(rehearsalProxyPath(path)).toBe(true);
    expect(rehearsalProxyPath("/")).toBe(false);
    expect(rehearsalProxyPath("/api/health/process")).toBe(false);

    const response = await forwardRehearsalRequest(
      new Request(`https://${host}/api/appointments?branch=synthetic`, {
        method: "POST",
        headers: {
          host,
          origin: `https://${host}`,
          cookie: "hello_erp=synthetic; __vercel_protection_bypass=must-not-forward",
          authorization: "Bearer untrusted",
          "x-forwarded-host": "attacker.test",
        },
        body: '{"patient":"Synthetic"}',
      }),
      "/api/appointments",
    );
    expect(response.status).toBe(200);
    expect(captured?.url).toBe("https://backend.example/api/appointments?branch=synthetic");
    expect(new Headers(captured?.init?.headers).get("origin")).toBe(`https://${host}`);
    expect(new Headers(captured?.init?.headers).get("cookie")).toBe("hello_erp=synthetic");
    expect(new Headers(captured?.init?.headers).get("authorization")).toBeNull();
    expect(new Headers(captured?.init?.headers).get("x-forwarded-host")).toBeNull();
    expect(new Headers(captured?.init?.headers).get("x-dentara-rehearsal-signature")).toBeTruthy();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("fails closed for a wrong host, absent secrets and payloads over 4 MiB", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("DENTARA_PROXY_HOST", host);
    vi.stubEnv("DENTARA_PROXY_UPSTREAM", "https://backend.example");
    const wrong = await forwardRehearsalRequest(
      new Request("https://attacker.test/practice"),
      "/practice",
    );
    expect(wrong.status).toBe(404);
    vi.stubEnv("DENTARA_PROXY_ORGANIZATION_ID", "d49a68a9-f372-4eb7-a2f5-6b67bd64923e");
    vi.stubEnv("DENTARA_PROXY_SECRET", key.toString("base64url"));
    const large = new Request(`https://${host}/api/files`, {
      method: "POST",
      headers: { host },
      body: new Uint8Array(4 * 1024 * 1024 + 1),
    });
    expect((await forwardRehearsalRequest(large, "/api/files")).status).toBe(413);
    const foreignOrigin = new Request(`https://${host}/api/appointments`, {
      headers: { host, origin: "https://attacker.test" },
    });
    expect((await forwardRehearsalRequest(foreignOrigin, "/api/appointments")).status).toBe(403);
  });
});

describe("Dental 360 Railway synthetic rehearsal proxy", () => {
  it("uses only the private backend and exact Railway service/host identity", async () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("DEMO_MODE", "true");
    vi.stubEnv("RAILWAY_PROJECT_NAME", "dentara-v2-synthetic");
    vi.stubEnv("RAILWAY_SERVICE_NAME", "dental-360-demo");
    vi.stubEnv("RAILWAY_PUBLIC_DOMAIN", railwayHost);
    vi.stubEnv("DENTARA_PROXY_HOST", railwayHost);
    vi.stubEnv("DENTARA_PROXY_ORGANIZATION_ID", "d49a68a9-f372-4eb7-a2f5-6b67bd64923e");
    vi.stubEnv("DENTARA_PROXY_SECRET", key.toString("base64url"));
    vi.stubEnv("DENTARA_PROXY_UPSTREAM", "http://dentara-backend.railway.internal:8080");
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      captured = { url: url.toString(), init };
      return new Response("synthetic ERP", {
        status: 200,
        headers: {
          "set-cookie": "hello_erp=synthetic; Path=/api/erp; HttpOnly; Secure; SameSite=Strict",
        },
      });
    });

    const response = await forwardRehearsalRequest(
      new Request(`https://${railwayHost}/api/erp/session`, {
        headers: {
          host: railwayHost,
          origin: `https://${railwayHost}`,
          cookie: "hello_erp=synthetic; unwanted=secret",
        },
      }),
      "/api/erp/session",
    );
    expect(response.status).toBe(200);
    expect(captured?.url).toBe("http://dentara-backend.railway.internal:8080/api/erp/session");
    expect(new Headers(captured?.init?.headers).get("cookie")).toBe("hello_erp=synthetic");
    expect(new Headers(captured?.init?.headers).get("x-dentara-rehearsal-signature")).toBeTruthy();
    expect(response.headers.get("cache-control")).toBe("private, no-store");

    vi.stubEnv("DENTARA_PROXY_UPSTREAM", "https://dentara-backend-production.up.railway.app");
    expect(
      (
        await forwardRehearsalRequest(
          new Request(`https://${railwayHost}/api/erp/session`, { headers: { host: railwayHost } }),
          "/api/erp/session",
        )
      ).status,
    ).toBe(503);
    vi.stubEnv("DEMO_MODE", "false");
    expect(
      (
        await forwardRehearsalRequest(
          new Request(`https://${railwayHost}/api/erp/session`, { headers: { host: railwayHost } }),
          "/api/erp/session",
        )
      ).status,
    ).toBe(404);
  });
});
