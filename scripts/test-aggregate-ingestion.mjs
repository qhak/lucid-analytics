import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));

function prepare(sql) {
  const statement = db.prepare(sql);
  function bind(...bindings) {
    return {
      all: async () => ({ results: statement.all(...bindings) }),
      first: async () => statement.get(...bindings) ?? null,
      run: async () => statement.run(...bindings),
    };
  }
  return { bind, ...bind() };
}

const env = {
  DASH_PASSWORD: "local-test-only",
  DB: { prepare, batch: (statements) => Promise.all(statements.map((statement) => statement.all())) },
};
const domain = "example.test";
const origin = `https://${domain}`;
const auth = { Authorization: `Basic ${Buffer.from(`tester:${env.DASH_PASSWORD}`).toString("base64")}` };
const request = (path, options) => worker.fetch(new Request(`https://lucid.test${path}`, options), env, {});

const fresh = await request("/api/sites", { headers: auth });
assert.deepEqual(await fresh.json(), { sites: [] });
const site = await request("/api/sites", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({ domain }),
});
assert.equal(site.status, 200);

for (const name of ["pageview", "/sign_in_failed", "pageview"]) {
  const collected = await request("/event", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/143.0" },
    body: JSON.stringify({ d: domain, u: `${origin}/`, n: name }),
  });
  assert.equal(collected.status, 202);
  assert.deepEqual(await collected.json(), { ok: true, aggregateOnly: true });
}

const overview = await request("/api/sites", { headers: auth });
assert.equal((await overview.json()).sites[0].pageviewsToday, 2);
const report = await request(`/api/stats?site=${domain}`, { headers: auth });
const { totals, pages, sources, goals } = await report.json();
assert.deepEqual(totals, { pageviews: 2, actions: 1, revenueMinor: 0 });
assert.deepEqual(pages, [{ k: "/", v: 2 }]);
assert.deepEqual(sources, []);
assert.deepEqual(goals, [{ k: "/sign_in_failed", events: 1 }]);
db.close();
console.log("Aggregate ingestion and dashboard totals passed.");
