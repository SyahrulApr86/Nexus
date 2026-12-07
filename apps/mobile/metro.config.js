// Expo's Metro config, plus a development-only proxy for the web target: requests to /api/* on the
// Metro server go to the Nexus server in NEXUS_DEV_SERVER (default http://localhost:3000), so the
// browser build talks to it same-origin (the Nexus server sends no CORS headers, on purpose).
const http = require("node:http");
const https = require("node:https");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const target = new URL(process.env.NEXUS_DEV_SERVER || "http://localhost:3000");

config.server = {
  ...config.server,
  enhanceMiddleware: (middleware) => (req, res, next) => {
    if (!req.url || !req.url.startsWith("/api/")) return middleware(req, res, next);
    const client = target.protocol === "https:" ? https : http;
    const headers = { ...req.headers, host: target.host };
    // The browser's Origin is Metro's; the proxied request is same-origin from the server's view.
    if (headers.origin) headers.origin = target.origin;
    delete headers.referer;
    const upstream = client.request(
      { protocol: target.protocol, hostname: target.hostname, port: target.port, path: req.url, method: req.method, headers },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", () => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `No Nexus server at ${target.origin}` }));
    });
    req.pipe(upstream);
  },
};

module.exports = config;
