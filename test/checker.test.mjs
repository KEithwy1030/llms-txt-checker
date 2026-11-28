// Local fixture tests for llms-txt-checker.mjs — no network needed.
// Run: node --test test/checker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { checkLlmsTxt } from "../llms-txt-checker.mjs";

function serve(routes) {
  const server = http.createServer((req, res) => {
    const route = routes[req.url];
    if (!route) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(route.status, { "content-type": route.type });
    res.end(route.body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const GOOD = `# Example Site

> A short example site used to show what llms.txt looks like.

## Core URLs

- [Homepage](https://example.com/): The homepage.
`;

test("good llms.txt passes and reports true UTF-8 bytes", async () => {
  const { server, port } = await serve({ "/llms.txt": { status: 200, type: "text/markdown", body: GOOD } });
  try {
    const r = await checkLlmsTxt(`http://127.0.0.1:${port}`);
    assert.equal(r.verdict, "PASS");
    assert.equal(r.status, 200);
    assert.equal(r.exists, true);
    assert.equal(r.fetchable, true);
    // Buffer.byteLength, not .length: GOOD has no non-ASCII here, but the
    // byte count must still equal the UTF-8 length of the body.
    assert.equal(r.bytes, Buffer.byteLength(GOOD, "utf8"));
    assert.equal(r.h1, "Example Site");
    assert.equal(r.checks.every((c) => c.passed), true);
  } finally {
    server.close();
  }
});

test("CJK content counts bytes, not characters", async () => {
  const body = "# 测试站点\n\n> 这是一个中文测试站点，用来验证字节数。\n\n## 核心链接\n\n- [首页](https://example.com/): 首页说明文字。\n";
  const { server, port } = await serve({ "/llms.txt": { status: 200, type: "text/plain", body } });
  try {
    const r = await checkLlmsTxt(`http://127.0.0.1:${port}`);
    assert.equal(r.verdict, "PASS");
    assert.equal(r.bytes, Buffer.byteLength(body, "utf8"));
    assert.ok(r.bytes > body.length, `bytes (${r.bytes}) should exceed chars (${body.length}) for CJK text`);
  } finally {
    server.close();
  }
});

test("404 fails with exists=false", async () => {
  const { server, port } = await serve({});
  try {
    const r = await checkLlmsTxt(`http://127.0.0.1:${port}`);
    assert.equal(r.verdict, "FAIL");
    assert.equal(r.status, 404);
    assert.equal(r.exists, false);
    assert.equal(r.bytes, null);
  } finally {
    server.close();
  }
});

test("empty file fails the non-empty check", async () => {
  const { server, port } = await serve({ "/llms.txt": { status: 200, type: "text/plain", body: "   \n" } });
  try {
    const r = await checkLlmsTxt(`http://127.0.0.1:${port}`);
    assert.equal(r.verdict, "FAIL");
    assert.equal(r.exists, true);
    assert.equal(r.checks.find((c) => c.id === "non_empty").passed, false);
  } finally {
    server.close();
  }
});

test("HTML soft-404 fails the fetchable check", async () => {
  const html = "<!doctype html><html><head><title>Home</title></head><body><div id=\"root\"></div></body></html>";
  const { server, port } = await serve({ "/llms.txt": { status: 200, type: "text/html", body: html } });
  try {
    const r = await checkLlmsTxt(`http://127.0.0.1:${port}`);
    assert.equal(r.verdict, "FAIL");
    assert.equal(r.checks.find((c) => c.id === "fetchable").passed, false);
  } finally {
    server.close();
  }
});

test("bad URL throws (usage error, not a FAIL result)", async () => {
  await assert.rejects(() => checkLlmsTxt("not a url :::"), /URL|Invalid/);
});
