// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const config = readFileSync(fileURLToPath(new URL("../../nginx.conf", import.meta.url)), "utf8");

/** The body of the first `location <match> { ... }` block for a path. */
function location(match: string): string {
  const start = config.indexOf(`location ${match} {`);
  if (start < 0) throw new Error(`nginx.conf has no location ${match}`);
  return config.slice(start, config.indexOf("\n  }", start));
}

test("API requests reuse kept-alive HTTP/1.1 connections to the API", () => {
  expect(config).toMatch(/upstream api_backend \{\s*server api:8000;\s*keepalive \d+;/);
  // Idle connections close before uvicorn's 5 second keep-alive does.
  const idle = Number(/keepalive_timeout (\d+)s;/.exec(config)?.[1]);
  expect(idle).toBeGreaterThan(0);
  expect(idle).toBeLessThan(5);
  for (const [match, path] of [["/api/", "/api/"], ["/v1/", "/v1/"], ["/scim/v2/", "/scim/v2/"], ["= /health", "/health"]]) {
    const body = location(match);
    expect(body).toContain(`proxy_pass http://api_backend${path};`);
    expect(body).toContain("proxy_http_version 1.1;");
    expect(body).toContain('proxy_set_header Connection "";');
    expect(body).toContain("proxy_set_header Host $host;");
    expect(body).toContain("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;");
    expect(body).toContain("proxy_set_header X-Forwarded-Proto $scheme;");
  }
  expect(config).not.toMatch(/proxy_pass http:\/\/api:8000/);
});

test("the app shell is never cached, so a deploy shows at once", () => {
  expect(location("/")).toContain('add_header Cache-Control "no-store, no-cache, must-revalidate";');
  expect(location("/")).toContain("try_files $uri /index.html;");
});

test("shipped files with fixed names are cached briefly and checked again, never forever", () => {
  for (const match of ["^~ /brand/", "^~ /training/", "^~ /docs/", "= /favicon.svg"]) {
    const body = location(match);
    expect(body).toContain('add_header Cache-Control "public, max-age=3600, must-revalidate";');
    expect(body).not.toContain("immutable");
    // A missing file still opens the app, as every unknown path did before.
    expect(body).toContain("try_files $uri /index.html;");
  }
});

test("hashed build files stay cached for a year", () => {
  expect(location("/assets/")).toContain('add_header Cache-Control "public, max-age=31536000, immutable";');
});

test("text, script, font, and manifest responses are compressed; the chat stream is not", () => {
  const types = /gzip_types\s+([^;]+);/.exec(config)?.[1]?.split(/\s+/) ?? [];
  for (const type of ["application/json", "application/javascript", "text/javascript", "text/css", "image/svg+xml", "text/plain", "application/wasm", "application/manifest+json", "application/xml", "font/ttf", "font/otf"]) {
    expect(types).toContain(type);
  }
  expect(types).not.toContain("text/event-stream");
});

test("timeouts and upload size are unchanged", () => {
  expect(config).toContain("client_max_body_size 2g;");
  expect(config).toContain("proxy_connect_timeout 60s;");
  expect(config).toContain("proxy_send_timeout 75m;");
  expect(config).toContain("proxy_read_timeout 75m;");
});
