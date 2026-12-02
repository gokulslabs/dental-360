import { createServer, request } from "node:http";

const clinicHost = "dental360.localhost:4357";
const publicApp = 4361;
const sharedApp = 4360;
const sharedPaths = /^\/(?:api|_serverFn|book|practice|admin|assets)(?:\/|$)/;

function endToEnd(headers) {
  const result = { ...headers };
  const nominated = String(result.connection ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase());
  for (const name of [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "forwarded",
    ...nominated,
  ]) {
    delete result[name];
  }
  for (const name of Object.keys(result)) {
    if (name.startsWith("x-forwarded-")) delete result[name];
  }
  return result;
}

createServer((incoming, outgoing) => {
  if (
    incoming.headers.host !== clinicHost ||
    !incoming.url?.startsWith("/") ||
    incoming.url.startsWith("//") ||
    incoming.url.includes("\\")
  ) {
    outgoing.writeHead(421).end();
    return;
  }
  const pathname = new URL(incoming.url, `http://${clinicHost}`).pathname;
  const port =
    sharedPaths.test(pathname) || pathname === "/clinic-favicon.png" ? sharedApp : publicApp;
  const upstream = request(
    {
      hostname: "127.0.0.1",
      port,
      method: incoming.method,
      path: incoming.url,
      headers: { ...endToEnd(incoming.headers), host: clinicHost },
      timeout: 15_000,
    },
    (response) => {
      outgoing.writeHead(response.statusCode ?? 502, endToEnd(response.headers));
      response.on("error", () => outgoing.destroy());
      response.pipe(outgoing);
    },
  );
  upstream.on("timeout", () => upstream.destroy());
  upstream.on("error", () => {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502).end("Local upstream unavailable");
  });
  outgoing.on("close", () => upstream.destroy());
  incoming.pipe(upstream);
}).listen(4357, "127.0.0.1", () => console.log(`Local rehearsal at http://${clinicHost}`));
