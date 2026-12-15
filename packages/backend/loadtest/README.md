# Load test (spec §17.1)

`chat.js` is a [k6](https://k6.io) script that drives the public chat API at the
spec's non-functional targets. It is **not** run in CI — it needs a deployed
instance (staging), a seeded workspace with a live widget key, an allowed
origin, and a provider profile pointed at a **fast mock** so the numbers reflect
*our* overhead rather than the upstream model's latency.

## Targets (§17.1)

| Metric | Target | Where asserted |
| --- | --- | --- |
| Server overhead | p95 ≤ 150 ms | `http_req_duration{name:message}` p95 < 150 (against a ~0 ms mock) |
| Concurrent conversations / instance | 200 | `vus: 200` sustained for 1 min at <1% errors |
| Search latency @ 50k chunks | p95 ≤ 300 ms | separate retrieval bench (seed 50k chunks, hit `search_knowledge`) |

## Run

```sh
k6 run \
  -e BASE=https://staging.example.com \
  -e WIDGET_KEY=wk_live_xxx \
  -e ORIGIN=https://test-site.example.com \
  chat.js
```

A green run means every threshold held. A failed threshold exits non-zero and
names the metric that missed.
