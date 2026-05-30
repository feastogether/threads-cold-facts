const state = {
  data: null,
  staticMode: false
};

const els = {
  nextRun: document.querySelector("#nextRun"),
  pendingCount: document.querySelector("#pendingCount"),
  credentialState: document.querySelector("#credentialState"),
  publishNow: document.querySelector("#publishNow"),
  settingsForm: document.querySelector("#settingsForm"),
  postTime: document.querySelector("#postTime"),
  timeZone: document.querySelector("#timeZone"),
  dryRun: document.querySelector("#dryRun"),
  factForm: document.querySelector("#factForm"),
  factText: document.querySelector("#factText"),
  charCount: document.querySelector("#charCount"),
  factList: document.querySelector("#factList"),
  historyList: document.querySelector("#historyList"),
  toast: document.querySelector("#toast")
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error || "操作失敗");
    error.payload = payload;
    throw error;
  }
  return payload;
}

async function loadState() {
  try {
    state.data = await api("api/state");
    state.staticMode = false;
  } catch {
    const response = await fetch("data/store.json", { cache: "no-store" });
    const store = await response.json();
    state.data = {
      settings: store.settings,
      facts: store.facts,
      history: [...(store.history || [])].slice(-30).reverse(),
      env: {
        hasThreadsUserId: false,
        hasThreadsAccessToken: false
      },
      nextRun: getStaticNextRun(store.settings)
    };
    state.staticMode = true;
  }
  render();
}

function render() {
  const data = state.data;
  const pending = data.facts.filter((fact) => !fact.postedAt).length;
  els.nextRun.textContent = formatDate(data.nextRun);
  els.pendingCount.textContent = String(pending);
  els.credentialState.textContent = state.staticMode ? "Secrets" : data.env.hasThreadsUserId && data.env.hasThreadsAccessToken ? "已設定" : "未完整";
  els.postTime.value = data.settings.postTime;
  els.timeZone.value = data.settings.timeZone;
  els.dryRun.checked = data.settings.dryRun;
  els.factList.innerHTML = data.facts.map(renderFact).join("") || empty("還沒有冷知識。");
  els.historyList.innerHTML = data.history.map(renderHistory).join("") || empty("尚無發文紀錄。");
}

function requireServerMode() {
  if (!state.staticMode) return true;
  showToast("GitHub Pages 是唯讀展示；排程發文由 GitHub Actions 執行。");
  return false;
}

function getStaticNextRun(settings) {
  const [hour, minute] = String(settings?.postTime || "09:00").split(":").map(Number);
  const next = new Date();
  next.setHours(hour || 0, minute || 0, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function renderFact(fact) {
  const posted = Boolean(fact.postedAt);
  return `
    <article class="fact-item ${posted ? "posted" : ""}">
      <div class="fact-text">${escapeHtml(fact.text)}</div>
      <div class="fact-actions">
        <span class="fact-meta">${posted ? `已發：${formatDate(fact.postedAt)}` : "待發"}</span>
        <span>
          ${posted ? `<button data-reset="${fact.id}">重設</button>` : ""}
          <button data-delete="${fact.id}">刪除</button>
        </span>
      </div>
    </article>
  `;
}

function renderHistory(item) {
  const result = item.result?.error || item.result?.message || item.result?.id || "";
  return `
    <article class="history-item ${item.status}">
      <div class="fact-text">${escapeHtml(item.text)}</div>
      <div class="history-meta">${item.status} · ${item.trigger} · ${formatDate(item.createdAt)} ${result ? `· ${escapeHtml(result)}` : ""}</div>
    </article>
  `;
}

function empty(text) {
  return `<div class="fact-item"><span class="fact-meta">${text}</span></div>`;
}

function formatDate(value) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-TW", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => els.toast.classList.remove("visible"), 2800);
}

els.factText.addEventListener("input", () => {
  els.charCount.textContent = `${els.factText.value.length} / 500`;
});

els.factForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireServerMode()) return;
  const text = els.factText.value.trim();
  if (!text) return;
  state.data = await api("api/facts", {
    method: "POST",
    body: JSON.stringify({ text })
  });
  els.factText.value = "";
  els.charCount.textContent = "0 / 500";
  showToast("已加入冷知識清單");
  render();
});

els.settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireServerMode()) return;
  state.data = await api("api/settings", {
    method: "PUT",
    body: JSON.stringify({
      postTime: els.postTime.value,
      timeZone: els.timeZone.value,
      dryRun: els.dryRun.checked
    })
  });
  showToast("排程已更新");
  render();
});

els.publishNow.addEventListener("click", async () => {
  if (!requireServerMode()) return;
  els.publishNow.disabled = true;
  els.publishNow.textContent = "發文中...";
  try {
    const payload = await api("api/publish-now", { method: "POST" });
    state.data = payload.state;
    showToast(payload.entry.status === "success" ? "已完成試發" : "已記錄結果");
    render();
  } catch (error) {
    if (error.payload?.state) {
      state.data = error.payload.state;
      render();
    }
    showToast(error.message);
  } finally {
    els.publishNow.disabled = false;
    els.publishNow.textContent = "試發下一則";
  }
});

els.factList.addEventListener("click", async (event) => {
  const deleteId = event.target.dataset.delete;
  const resetId = event.target.dataset.reset;
  if (deleteId) {
    if (!requireServerMode()) return;
    state.data = await api(`api/facts/${encodeURIComponent(deleteId)}`, { method: "DELETE" });
    showToast("已刪除");
    render();
  }
  if (resetId) {
    if (!requireServerMode()) return;
    state.data = await api(`api/facts/${encodeURIComponent(resetId)}`, {
      method: "PATCH",
      body: JSON.stringify({ postedAt: null })
    });
    showToast("已重設為待發");
    render();
  }
});

loadState().catch((error) => showToast(error.message));
