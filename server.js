const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { URL } = require("node:url");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const STORE_PATH = path.join(ROOT, "data", "store.json");

loadEnv(path.join(ROOT, ".env"));

const PORT = Number(process.env.PORT || 4173);
const GRAPH_BASE = "https://graph.threads.net/v1.0";

let schedulerTimer = null;
let lastSchedulerKey = "";

function loadEnv(filePath) {
  try {
    const text = require("node:fs").readFileSync(filePath, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // .env is optional; defaults keep the app usable in dry-run mode.
  }
}

async function readStore() {
  const text = await fs.readFile(STORE_PATH, "utf8");
  const store = JSON.parse(text);
  store.facts ||= [];
  store.history ||= [];
  store.settings ||= {};
  store.settings.postTime ||= process.env.POST_TIME || "09:00";
  store.settings.timeZone ||= process.env.TIME_ZONE || "Asia/Taipei";
  store.settings.dryRun = toBool(store.settings.dryRun, toBool(process.env.DRY_RUN, true));
  return store;
}

async function writeStore(store) {
  await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2) + "\n", "utf8");
}

function toBool(value, fallback) {
  if (typeof value === "boolean") return value;
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function publicConfig(store) {
  return {
    settings: store.settings,
    facts: store.facts,
    history: store.history.slice(-30).reverse(),
    env: {
      hasThreadsUserId: Boolean(process.env.THREADS_USER_ID),
      hasThreadsAccessToken: Boolean(process.env.THREADS_ACCESS_TOKEN)
    },
    nextRun: getNextRun(store.settings)
  };
}

function getNextRun(settings) {
  const now = new Date();
  const [hour, minute] = String(settings.postTime || "09:00").split(":").map(Number);
  const next = new Date(now);
  next.setHours(hour || 0, minute || 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function currentScheduleParts(settings) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: settings.timeZone || "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type)?.value || "";
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    time: `${value("hour")}:${value("minute")}`
  };
}

async function startScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(async () => {
    try {
      const store = await readStore();
      const { date, time } = currentScheduleParts(store.settings);
      const key = `${date}|${time}`;
      if (time !== store.settings.postTime || key === lastSchedulerKey) return;
      lastSchedulerKey = key;
      await publishNextFact("schedule");
    } catch (error) {
      console.error("scheduler failed", error);
    }
  }, 30 * 1000);
}

function pickNextFact(store) {
  return store.facts.find((fact) => !fact.postedAt) || store.facts[0] || null;
}

async function publishNextFact(trigger) {
  const store = await readStore();
  const fact = pickNextFact(store);
  if (!fact) {
    const entry = historyEntry(trigger, "skipped", "沒有可發佈的冷知識。");
    store.history.push(entry);
    await writeStore(store);
    return entry;
  }

  try {
    const result = await publishToThreads(fact.text, store.settings);
    fact.postedAt = new Date().toISOString();
    const entry = historyEntry(trigger, "success", fact.text, result);
    store.history.push(entry);
    await writeStore(store);
    return entry;
  } catch (error) {
    const entry = historyEntry(trigger, "error", fact.text, {
      error: error.message
    });
    store.history.push(entry);
    await writeStore(store);
    throw error;
  }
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

async function publishToThreads(text, settings) {
  const dryRun = toBool(settings.dryRun, true);
  if (dryRun) {
    return {
      dryRun: true,
      message: "DRY_RUN=true，未呼叫 Threads API。",
      preview: text
    };
  }

  const userId = process.env.THREADS_USER_ID;
  const accessToken = process.env.THREADS_ACCESS_TOKEN;
  if (!userId || !accessToken) {
    throw new Error("缺少 THREADS_USER_ID 或 THREADS_ACCESS_TOKEN。");
  }

  const container = await threadsPost(`/${userId}/threads`, {
    media_type: "TEXT",
    text,
    access_token: accessToken
  });

  const creationId = container.id;
  if (!creationId) throw new Error("Threads API 未回傳 creation id。");

  return threadsPost(`/${userId}/threads_publish`, {
    creation_id: creationId,
    access_token: accessToken
  });
}

async function threadsPost(endpoint, params) {
  const response = await fetch(`${GRAPH_BASE}${endpoint}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(params)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Threads API HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload;
}

async function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const body = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    const type = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8"
    }[ext] || "application/octet-stream";
    res.writeHead(200, { "content-type": type });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

async function handleApi(req, res, url) {
  const store = await readStore();

  if (req.method === "GET" && url.pathname === "/api/state") {
    return json(res, 200, publicConfig(store));
  }

  if (req.method === "PUT" && url.pathname === "/api/settings") {
    const body = await readRequestBody(req);
    if (!/^\d{2}:\d{2}$/.test(body.postTime || "")) {
      return json(res, 400, { error: "postTime 必須是 HH:mm 格式。" });
    }
    store.settings.postTime = body.postTime;
    store.settings.timeZone = body.timeZone || "Asia/Taipei";
    store.settings.dryRun = Boolean(body.dryRun);
    await writeStore(store);
    return json(res, 200, publicConfig(store));
  }

  if (req.method === "POST" && url.pathname === "/api/facts") {
    const body = await readRequestBody(req);
    const text = String(body.text || "").trim();
    if (!text) return json(res, 400, { error: "冷知識內容不可空白。" });
    if (text.length > 500) return json(res, 400, { error: "Threads 文字建議控制在 500 字以內。" });
    store.facts.unshift({
      id: `fact-${Date.now()}`,
      text,
      postedAt: null
    });
    await writeStore(store);
    return json(res, 201, publicConfig(store));
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/facts/")) {
    const id = decodeURIComponent(url.pathname.split("/").pop());
    const body = await readRequestBody(req);
    const fact = store.facts.find((item) => item.id === id);
    if (!fact) return json(res, 404, { error: "找不到冷知識。" });
    if (typeof body.text === "string") fact.text = body.text.trim();
    if (typeof body.postedAt !== "undefined") fact.postedAt = body.postedAt;
    await writeStore(store);
    return json(res, 200, publicConfig(store));
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/api/facts/")) {
    const id = decodeURIComponent(url.pathname.split("/").pop());
    store.facts = store.facts.filter((item) => item.id !== id);
    await writeStore(store);
    return json(res, 200, publicConfig(store));
  }

  if (req.method === "POST" && url.pathname === "/api/publish-now") {
    try {
      const entry = await publishNextFact("manual");
      const nextStore = await readStore();
      return json(res, 200, { entry, state: publicConfig(nextStore) });
    } catch (error) {
      const nextStore = await readStore();
      return json(res, 500, { error: error.message, state: publicConfig(nextStore) });
    }
  }

  return json(res, 404, { error: "API not found" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    await serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    json(res, 500, { error: error.message });
  }
});

server.listen(PORT, async () => {
  await startScheduler();
  console.log(`Threads cold facts poster running at http://localhost:${PORT}`);
});
