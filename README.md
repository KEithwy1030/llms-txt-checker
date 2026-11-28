# llms-txt-checker

Check whether a website publishes a usable `llms.txt` — from the command line, with no account and no server.

This is the standalone version of the `llms.txt` check in [GeoSeen's free scan](https://auditlab.site): the same rules the site's quick-check applies to every scanned site, split out so anyone can run it on its own. If you want the full scan (AI mention test, robots.txt, sitemap, and more), run it at <https://auditlab.site>.

## What it checks

Given a website URL, it fetches `<origin>/llms.txt` and reports:

| Check | Rule (same as GeoSeen's quick-check) |
| --- | --- |
| Exists | `/llms.txt` answers HTTP 200 (404 = missing, anything else = not usable) |
| Fetchable as text | The response is real text, not an HTML page (catches soft-404 / SPA fallbacks that serve the homepage instead) |
| Non-empty | At least 50 non-whitespace characters — a file shorter than that can't guide an AI |
| H1 title | The file opens with `# Project or Site Name`, as the llms.txt standard asks |

It also reports the file size as the **true UTF-8 byte count** (`Buffer.byteLength`), not the JavaScript string length. One CJK character is 1 character but 3 bytes, so counting characters under-reports — GeoSeen's own scan fixed exactly this bug (a Chinese site reported as 8,068 "bytes" was really 13,542). Files over the 200,000-character fetch cap are reported as "at least N bytes" (a lower bound, not an exact size).

## Install

Requires Node 18+ (uses the built-in `fetch`). No dependencies.

```sh
git clone https://github.com/KEithwy1030/llms-txt-checker.git
cd llms-txt-checker
# no install step — zero dependencies
```

Or just download the single file `llms-txt-checker.mjs` and run it with Node.

## Usage

```sh
node llms-txt-checker.mjs <url> [--json] [--timeout-ms 8000]
```

`<url>` can be a full URL or a bare domain (`example.com` works, `https://` is assumed).

Options:

- `--json` — print the full result as JSON instead of human-readable text.
- `--timeout-ms` — fetch timeout in milliseconds (default `8000`).
- `--help` — show usage.

Exit code: `0` = PASS, `1` = FAIL (the file was checked but is missing or unusable), `2` = usage error (no URL / bad URL).

## Output examples

A site with a good `llms.txt`:

```sh
$ node llms-txt-checker.mjs https://auditlab.site
llms.txt check: auditlab.site
  URL:     https://auditlab.site/llms.txt
  Status:  HTTP 200
  Size:    4976 bytes (true UTF-8 byte count)
  [PASS] llms.txt exists: /llms.txt answered HTTP 200.
  [PASS] llms.txt fetchable as text: Served as machine-readable text (text/plain; charset=utf-8).
  [PASS] llms.txt non-empty: 4976 bytes (true UTF-8 byte count).
  [PASS] H1 project title: H1 title present: "GeoSeen".
Verdict: PASS — llms.txt is published (4976 bytes) — AI can read your structured guidance directly.
```

A site without one:

```sh
$ node llms-txt-checker.mjs https://example.com
llms.txt check: example.com
  URL:     https://example.com/llms.txt
  Status:  HTTP 404
  Size:    —
  [FAIL] llms.txt exists: No llms.txt found (HTTP 404).
  [FAIL] llms.txt fetchable as text: Nothing was returned to read.
  [FAIL] llms.txt non-empty: Nothing was fetched to measure.
Verdict: FAIL — No llms.txt — AI crawlers can't get the structured guidance you wrote for them.
```

JSON output (`--json`) returns the same result as one object: `url`, `domain`, `status`, `bytes`, `verdict`, `reason`, and a `checks` array with one entry per check.

## How it relates to GeoSeen

The checks, thresholds (8 s timeout, 200,000-character cap, 50-character minimum), and byte-counting rule are taken directly from GeoSeen's quick-check (`apps/api/server.js`, `handleQuickCheck`) and its dedicated checker (`packages/audit-core/llms-checker.js`) in the [auditlab repo](https://github.com/KEithwy1030/auditlab) — read-only, nothing was changed there. This tool keeps only the `llms.txt` part: no scan account, no API key, no GeoSeen server involved.

## Tests

```sh
node --test test/checker.test.mjs
```

Tests run against a local HTTP fixture server (pass / 404 / empty / HTML soft-404 / CJK byte count) — no network needed.

## License

MIT. See [LICENSE](LICENSE).
