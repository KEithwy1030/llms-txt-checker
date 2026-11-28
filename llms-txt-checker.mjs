#!/usr/bin/env node
/**
 * llms-txt-checker — check whether a site publishes a usable llms.txt.
 *
 * Standalone version of the llms.txt check in GeoSeen's free scan
 * (https://auditlab.site). Same rules as the site's quick-check:
 *
 *   - fetch <origin>/llms.txt (8s timeout, redirects followed)
 *   - pass only if it answers HTTP 200, is not empty / trivial
 *     (>= 50 non-whitespace characters, the site's threshold),
 *     and is real text, not an HTML soft-404 page
 *   - size is the true UTF-8 byte count (Buffer.byteLength), never
 *     the JS string length — one CJK character is 1 char but 3 bytes,
 *     so .length under-reports. If the file exceeds the fetch cap
 *     (200,000 chars, same as the site), the count is a lower bound
 *     and is reported as "at least N bytes".
 *
 * Zero dependencies. Requires Node 18+ (global fetch).
 *
 * Usage:
 *   node llms-txt-checker.mjs <url> [--json] [--timeout-ms 8000]
 *   npx llms-txt-checker <url>
 *
 * Exit code: 0 = PASS, 1 = FAIL (checked, but the file is missing or
 * unusable), 2 = usage error (no URL / bad URL).
 */

const USER_AGENT = "llms-txt-checker/1.0 (+https://auditlab.site)";
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_CHARS = 200_000;
const MIN_NON_TRIVIAL_CHARS = 50;

function normalizeTarget(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("A website URL is required.");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  const url = new URL(withScheme);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http(s) URLs are supported, got "${url.protocol}".`);
  }
  return url;
}

function looksLikeHtml(contentType, body) {
  return (
    /text\/html/i.test(contentType || "") ||
    /<!doctype\s+html/i.test(body) ||
    /<html\b/i.test(body) ||
    /<div\s+id=["']root["']/i.test(body)
  );
}

function firstH1(body) {
  for (const line of String(body || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("# ")) return trimmed.replace(/^#\s+/, "").trim();
  }
  return null;
}

/**
 * Check one site. Returns a plain result object (also used by the tests).
 * Never throws for a fetch failure — an unreachable file is a FAIL result,
 * not a crash. Only a bad input URL throws.
 */
export async function checkLlmsTxt(input, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const target = normalizeTarget(input);
  const llmsUrl = new URL("/llms.txt", `${target.protocol}//${target.host}`);

  const checkedAt = new Date().toISOString();
  const base = { url: llmsUrl.href, domain: target.host, checkedAt };

  let response;
  try {
    response = await fetch(llmsUrl, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": USER_AGENT, accept: "text/plain, text/html, */*" },
    });
  } catch (err) {
    return {
      ...base,
      status: 0,
      exists: false,
      fetchable: false,
      bytes: null,
      verdict: "FAIL",
      reason: `Could not fetch /llms.txt (${err.name === "TimeoutError" ? `no response in ${timeoutMs} ms` : err.message || "network error"}).`,
      checks: [
        { id: "exists", label: "llms.txt exists", passed: false, detail: "No response from the server." },
        { id: "fetchable", label: "llms.txt fetchable", passed: false, detail: "The request failed before any HTTP status was returned." },
        { id: "non_empty", label: "llms.txt non-empty", passed: false, detail: "Nothing was fetched to measure." },
      ],
    };
  }

  const rawText = response.ok ? await response.text().catch(() => "") : "";
  const text = String(rawText || "");
  const truncated = text.length > maxChars;
  const body = truncated ? text.slice(0, maxChars) : text;
  const contentType = response.headers.get("content-type") || "";
  // True UTF-8 byte count — NOT body.length (that counts UTF-16 code
  // units; one CJK character is 1 unit but 3 bytes). Same fix as the
  // site's quick-check (2026-11-27): Buffer.byteLength(text, "utf8").
  // No body was fetched (non-200) -> null, not 0.
  const bytes = response.ok ? Buffer.byteLength(body, "utf8") : null;
  const nonWhitespaceChars = body.trim().length;
  const isHtml = response.ok && looksLikeHtml(contentType, body);
  const h1 = response.ok && !isHtml ? firstH1(body) : null;

  const exists = response.ok;
  const fetchable = response.ok && !isHtml;
  const nonEmpty = fetchable && nonWhitespaceChars >= MIN_NON_TRIVIAL_CHARS;

  const checks = [
    {
      id: "exists",
      label: "llms.txt exists",
      passed: exists,
      detail: response.ok
        ? `/llms.txt answered HTTP ${response.status}.`
        : response.status === 404
          ? "No llms.txt found (HTTP 404)."
          : `llms.txt not reachable (HTTP ${response.status}).`,
    },
    {
      id: "fetchable",
      label: "llms.txt fetchable as text",
      passed: fetchable,
      detail: !response.ok
        ? "Nothing was returned to read."
        : isHtml
          ? "Server returned an HTML page instead of text (soft-404 / SPA fallback) — AI crawlers cannot read it."
          : `Served as machine-readable text (${contentType || "text/plain"}).`,
    },
    {
      id: "non_empty",
      label: "llms.txt non-empty",
      passed: nonEmpty,
      detail: !response.ok
        ? "Nothing was fetched to measure."
        : nonWhitespaceChars === 0
          ? "The file is empty."
          : nonWhitespaceChars < MIN_NON_TRIVIAL_CHARS
            ? `Only ${nonWhitespaceChars} non-whitespace characters — too short to guide an AI (needs at least ${MIN_NON_TRIVIAL_CHARS}).`
            : truncated
              ? `At least ${bytes} bytes (file exceeds the ${maxChars.toLocaleString("en-US")}-character fetch cap, so this is a lower bound).`
              : `${bytes} bytes (true UTF-8 byte count).`,
    },
  ];
  if (response.ok && !isHtml && nonWhitespaceChars > 0) {
    checks.push({
      id: "h1_title",
      label: "H1 project title",
      passed: Boolean(h1),
      detail: h1 ? `H1 title present: "${h1}".` : "No H1 title — the llms.txt standard opens with '# Project or Site Name'.",
    });
  }

  const verdict = nonEmpty ? "PASS" : "FAIL";
  const reason =
    verdict === "PASS"
      ? `llms.txt is published (${truncated ? `at least ${bytes}` : bytes} bytes) — AI can read your structured guidance directly.`
      : !response.ok
        ? response.status === 404
          ? "No llms.txt — AI crawlers can't get the structured guidance you wrote for them."
          : `llms.txt is not usable (HTTP ${response.status}) — AI crawlers can't read your structured guidance.`
        : isHtml
          ? "llms.txt returns HTML instead of text — AI crawlers can't read your structured guidance."
          : nonWhitespaceChars === 0
            ? "llms.txt exists but is empty."
            : "llms.txt exists but is too short to be useful.";

  return {
    ...base,
    status: response.status,
    finalUrl: response.url || llmsUrl.href,
    contentType: contentType || null,
    exists,
    fetchable,
    bytes,
    bytesTruncated: truncated,
    chars: body.length,
    nonWhitespaceChars,
    h1,
    verdict,
    reason,
    checks,
  };
}

function printHuman(result) {
  const icon = (ok) => (ok ? "PASS" : "FAIL");
  console.log(`llms.txt check: ${result.domain}`);
  console.log(`  URL:     ${result.url}`);
  console.log(`  Status:  ${result.status === 0 ? "no response" : `HTTP ${result.status}`}`);
  console.log(`  Size:    ${result.bytes === null ? "—" : result.bytesTruncated ? `at least ${result.bytes} bytes` : `${result.bytes} bytes (true UTF-8 byte count)`}`);
  for (const c of result.checks) {
    console.log(`  [${icon(c.passed)}] ${c.label}: ${c.detail}`);
  }
  console.log(`Verdict: ${result.verdict} — ${result.reason}`);
}

function printHelp() {
  console.log(`llms-txt-checker — check whether a site publishes a usable llms.txt.

Usage:
  node llms-txt-checker.mjs <url> [--json] [--timeout-ms 8000]

  <url>          Website to check (e.g. https://example.com or example.com).
  --json         Print the full result as JSON instead of human-readable text.
  --timeout-ms   Fetch timeout in milliseconds (default 8000).
  --help         Show this help.

Exit code: 0 = PASS, 1 = FAIL (checked, but the file is missing or unusable),
2 = usage error.

This is the standalone version of the llms.txt check in GeoSeen's free
scan: https://auditlab.site — same rules, no account, no server needed.`);
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const args = process.argv.slice(2);
  const wantJson = args.includes("--json");
  const wantHelp = args.includes("--help") || args.includes("-h");
  const timeoutArg = args.find((a) => a.startsWith("--timeout-ms="));
  const positional = args.filter((a) => !a.startsWith("--"));
  if (wantHelp || positional.length === 0) {
    printHelp();
    process.exit(wantHelp ? 0 : 2);
  }
  if (positional.length > 1) {
    console.error("Error: pass exactly one URL.");
    printHelp();
    process.exit(2);
  }
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (timeoutArg) {
    timeoutMs = Number(timeoutArg.split("=")[1]);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      console.error("Error: --timeout-ms must be a positive number.");
      process.exit(2);
    }
  }
  try {
    const result = await checkLlmsTxt(positional[0], { timeoutMs });
    if (wantJson) console.log(JSON.stringify(result, null, 2));
    else printHuman(result);
    process.exit(result.verdict === "PASS" ? 0 : 1);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(2);
  }
}
