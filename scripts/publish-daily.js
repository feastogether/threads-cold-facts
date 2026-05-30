const fs = require("node:fs/promises");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const STORE_PATH = path.join(ROOT, "data", "store.json");
const GRAPH_BASE = "https://graph.threads.net/v1.0";

async function main() {
  const store = JSON.parse(await fs.readFile(STORE_PATH, "utf8"));
  const fact = store.facts.find((item) => !item.postedAt);

  if (!fact) {
    store.history.push(historyEntry("github-actions", "skipped", "No pending facts."));
    await writeStore(store);
    console.log("No pending facts.");
    return;
  }

  try {
    const result = await publishToThreads(fact.text);
    fact.postedAt = new Date().toISOString();
    store.history.push(historyEntry("github-actions", "success", fact.text, result));
    await writeStore(store);
    console.log(`Published: ${fact.id}`);
  } catch (error) {
    store.history.push(historyEntry("github-actions", "error", fact.text, { error: error.message }));
    await writeStore(store);
    throw error;
  }
}

async function publishToThreads(text) {
  const dryRun = String(process.env.DRY_RUN || "false").toLowerCase() === "true";
  if (dryRun) {
    return {
      dryRun: true,
      message: "DRY_RUN=true, Threads API was not called.",
      preview: text
    };
  }

  const userId = process.env.THREADS_USER_ID;
  const accessToken = process.env.THREADS_ACCESS_TOKEN;
  if (!userId || !accessToken) {
    throw new Error("Missing THREADS_USER_ID or THREADS_ACCESS_TOKEN.");
  }

  const container = await threadsPost(`/${userId}/threads`, {
    media_type: "TEXT",
    text,
    access_token: accessToken
  });

  if (!container.id) throw new Error("Threads API did not return a creation id.");

  return threadsPost(`/${userId}/threads_publish`, {
    creation_id: container.id,
    access_token: accessToken
  });
}

async function threadsPost(endpoint, params) {
  const response = await fetch(`${GRAPH_BASE}${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Threads API HTTP ${response.status}`);
  }
  return payload;
}

function historyEntry(trigger, status, text, result = {}) {
  return {
    id: `run-${Date.now()}`,
    trigger,
    status,
    text,
    result,
    createdAt: new Date().toISOString()
  };
}

async function writeStore(store) {
  await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2) + "\n", "utf8");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
