import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const configFile = "wrangler.self-host.json";
const configPath = new URL(`../${configFile}`, import.meta.url);
const wranglerPath = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const requiredScopes = ["account:read", "workers:write", "d1:write"];
const loginScopes = [...requiredScopes, "user:read", "workers_scripts:write"];

function wrangler(args, { capture = false, useConfig = true, input } = {}) {
  const command = useConfig ? [...args, "--config", configFile] : args;
  const output = capture ? "pipe" : "inherit";
  let stdin = capture ? "ignore" : "inherit";
  if (input !== undefined) stdin = "pipe";
  const result = spawnSync(process.execPath, [wranglerPath, ...command], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    input,
    stdio: [stdin, output, output],
  });
  if (result.error) throw result.error;
  return result;
}

function run(args, options) {
  const result = wrangler(args, options);
  if (result.status === 0) return result.stdout;
  if (result.stderr) console.error(result.stderr.trim());
  throw new Error(`Wrangler ${args.slice(0, 2).join(" ")} failed.`);
}

async function selectAccount(accounts) {
  if (accounts.length === 0) throw new Error("No Cloudflare accounts are available to this login.");
  if (accounts.length === 1) return accounts[0];

  console.log("Choose the Cloudflare account that will own this Lucid instance.");
  accounts.forEach((account, index) => console.log(`${index + 1}. ${account.name} (${account.id})`));
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const choice = Number(await prompt.question(`Account number (1–${accounts.length}): `));
    if (!Number.isInteger(choice) || choice < 1 || choice > accounts.length) {
      throw new Error("Enter one of the listed account numbers when you run setup again.");
    }
    return accounts[choice - 1];
  } finally {
    prompt.close();
  }
}

async function loadConfig() {
  const options = { capture: true, useConfig: false };
  const identity = wrangler(["whoami", "--json"], options);
  if (identity.status !== 0) {
    console.log("Sign in to Cloudflare in your browser.");
    run(["login", "--scopes", ...loginScopes], { useConfig: false });
  }
  const { accounts, authType, tokenPermissions } = JSON.parse(
    identity.status === 0 ? identity.stdout : run(["whoami", "--json"], options),
  );
  if (authType === "OAuth Token" && Array.isArray(tokenPermissions)) {
    const missing = requiredScopes.filter((scope) => !tokenPermissions.includes(scope));
    if (missing.length) {
      throw new Error(`Your Wrangler login is missing ${missing.join(", ")}. Run \`npx wrangler login --scopes ${loginScopes.join(" ")}\` to authorize Lucid.`);
    }
  }
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;

  if (existsSync(configPath)) {
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    if (!accounts.some(({ id }) => id === config.account_id) || (accountId && accountId !== config.account_id)) {
      throw new Error(`Sign in to the Cloudflare account listed in ${configFile} and check CLOUDFLARE_ACCOUNT_ID.`);
    }
    return config;
  }

  const account = accountId ? accounts.find(({ id }) => id === accountId) : await selectAccount(accounts);
  if (!account) throw new Error("CLOUDFLARE_ACCOUNT_ID is unavailable to the current Cloudflare login.");
  const name = `lucid-analytics-${randomBytes(6).toString("hex")}`;
  const config = {
    $schema: "node_modules/wrangler/config-schema.json",
    name,
    account_id: account.id,
    main: "src/worker.js",
    compatibility_date: "2026-08-01",
    workers_dev: true,
    preview_urls: false,
    assets: { directory: "public", binding: "ASSETS", run_worker_first: true },
    d1_databases: [{ binding: "DB", database_name: `${name}-db` }],
    r2_buckets: [{ binding: "REPLAYS", bucket_name: `${name}-replays` }],
    triggers: { crons: ["17 3 * * *"] },
  };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { flag: "wx" });
  return config;
}

async function setup() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run npm run setup in an interactive terminal to sign in and see your dashboard password.");
  }
  if (!existsSync(wranglerPath)) throw new Error("Run npm ci first to install Wrangler.");

  const config = await loadConfig();
  console.log(`\nDeploying ${config.name}. Wrangler will print your dashboard URL below.`);
  run(["deploy"]);

  // This is the final index created by the fresh schema. Existing installs keep their data.
  const [schema] = JSON.parse(run([
    "d1", "execute", "DB", "--remote", "--json", "--command",
    "SELECT name FROM sqlite_schema WHERE type = 'index' AND name = 'idx_replay_sessions_last'",
  ], { capture: true }));
  if (schema.results.length === 0) {
    console.log("\nInitializing the analytics database.");
    run(["d1", "execute", "DB", "--remote", "--file", "schema.sql", "--yes"]);
  }

  const secrets = JSON.parse(run(["secret", "list", "--format", "json"], { capture: true }));
  if (!secrets.some(({ name }) => name === "DASH_PASSWORD")) {
    const password = randomBytes(24).toString("base64url");
    run(["secret", "put", "DASH_PASSWORD"], { input: password });
    console.log(`\nDashboard password: ${password}`);
    console.log("Save it now. Setup only prints the password when it creates it.");
  }

  console.log("\nLucid is ready. Open the workers.dev URL printed above and sign in with any username and your dashboard password.");
  console.log("Choose Add website in the dashboard to get your tracking snippet.");
}

try {
  await setup();
} catch (error) {
  console.error(`\nLucid setup stopped. ${error.message}`);
  console.error("After fixing the error, run npm run setup again from this clone to resume.");
  process.exitCode = 1;
}
