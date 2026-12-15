const config = window.PANDAZEN_CONFIG || {};
const SESSION_KEY = "pandazen:admin_token:v1";
const DEMO_ADMIN_KEY = "pandazen:admin_demo:v1";

const state = {
  endpointUrl: config.supabaseUrl ? `${config.supabaseUrl.replace(/\/+$/, "")}/functions/v1/pandazen-admin` : "",
  anonKey: config.supabaseAnonKey || "",
  token: "",
  demoMode: false,
  taskType: "link",
  selectedIcon: "📢",
  playerFilter: "all",
  playerSearch: "",
  searchTimer: 0,
  dashboard: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const numberFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function fmtNum(v) {
  return Number.isFinite(Number(v)) ? numberFmt.format(Number(v)) : "—";
}

function fmtRelativeTime(iso) {
  if (!iso) return "Unknown";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function showToast(msg, isError = false) {
  const el = $("#admin-toast");
  el.textContent = msg;
  el.classList.toggle("is-error", isError);
  el.hidden = false;
  window.clearTimeout(el._timer);
  el._timer = window.setTimeout(() => {
    el.hidden = true;
  }, 4000);
}

/* DEMO ADMIN DATA (when previewing without deployed backend) */
function defaultDemoDashboard() {
  const now = Date.now();
  return {
    stats: {
      total_users: 128,
      active_15m: 14,
      active_24h: 49,
      active_7d: 96,
      new_today: 7,
      daily_claims_today: 31,
      total_bamboo: 1_842_900,
      total_referrals: 22,
      total_link_claims: 84,
    },
    tasks: [
      { task_key: "daily_taps", title: "Wake up the panda", description: "Tap your panda 25 times today.", icon: "⚡", task_type: "daily_metric", metric_key: "taps", goal: 25, reward: 50, action_url: null, is_active: true, claim_count: 64 },
      { task_key: "daily_upgrade", title: "A little glow-up", description: "Pick up one dojo upgrade today.", icon: "↑", task_type: "daily_metric", metric_key: "upgrades", goal: 1, reward: 75, action_url: null, is_active: true, claim_count: 39 },
      { task_key: "daily_invite", title: "Panda pals", description: "Invite a friend to join your grove.", icon: "♡", task_type: "daily_metric", metric_key: "invites", goal: 1, reward: 100, action_url: null, is_active: true, claim_count: 19 },
      { task_key: "task_tg_chan", title: "Join Pandazen Announcements", description: "Join our Telegram channel for updates.", icon: "📢", task_type: "link", metric_key: null, goal: 1, reward: 250, action_url: "https://t.me/PandazenBot", is_active: true, claim_count: 84 },
    ],
    players: [
      { telegram_id: 1001, first_name: "RakibZen", username: "rakibzen", level: "Panda Master", bamboo: 214_500, tap_power: 9, passive_income_per_hour: 350, daily_streak: 6, last_active_at: new Date(now - 90_000).toISOString(), created_at: new Date(now - 9 * 86400_000).toISOString() },
      { telegram_id: 1002, first_name: "Mochi", username: "mochi_panda", level: "Kung Fu Panda", bamboo: 42_180, tap_power: 5, passive_income_per_hour: 150, daily_streak: 4, last_active_at: new Date(now - 720_000).toISOString(), created_at: new Date(now - 5 * 86400_000).toISOString() },
      { telegram_id: 1003, first_name: "Kuro", username: null, level: "Bamboo Eater", bamboo: 3_420, tap_power: 2, passive_income_per_hour: 25, daily_streak: 2, last_active_at: new Date(now - 3 * 3600_000).toISOString(), created_at: new Date(now - 2 * 86400_000).toISOString() },
    ],
  };
}

function loadDemoAdmin() {
  try {
    const raw = window.localStorage?.getItem(DEMO_ADMIN_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore storage issues.
  }
  return defaultDemoDashboard();
}

function saveDemoAdmin(data) {
  try {
    window.localStorage?.setItem(DEMO_ADMIN_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage issues.
  }
}

function runDemoAdmin(action, payload = {}) {
  const db = loadDemoAdmin();
  if (action === "create_task") {
    const key = `task_${Math.random().toString(36).slice(2, 10)}`;
    db.tasks.push({
      task_key: key,
      title: payload.title,
      description: payload.description || "",
      icon: payload.icon || "✦",
      task_type: payload.task_type,
      metric_key: payload.task_type === "daily_metric" ? payload.metric_key : null,
      goal: payload.task_type === "daily_metric" ? Number(payload.goal) || 1 : 1,
      reward: Number(payload.reward) || 100,
      action_url: payload.task_type === "link" ? payload.action_url : null,
      is_active: true,
      claim_count: 0,
    });
    saveDemoAdmin(db);
  } else if (action === "toggle_task") {
    const t = db.tasks.find((x) => x.task_key === payload.task_key);
    if (t) t.is_active = Boolean(payload.is_active);
    saveDemoAdmin(db);
  } else if (action === "delete_task") {
    db.tasks = db.tasks.filter((x) => x.task_key !== payload.task_key);
    saveDemoAdmin(db);
  }

  let players = [...db.players];
  if (payload.search) {
    const q = payload.search.toLowerCase();
    players = players.filter((p) =>
      p.first_name.toLowerCase().includes(q)
      || (p.username || "").toLowerCase().includes(q)
      || String(p.telegram_id).includes(q),
    );
  }
  if (payload.filter === "active_24h") {
    const cutoff = Date.now() - 86400_000;
    players = players.filter((p) => new Date(p.last_active_at).getTime() >= cutoff);
  } else if (payload.filter === "top") {
    players.sort((a, b) => b.bamboo - a.bamboo);
  }
  return { ...db, players };
}

async function callAdmin(action, body = {}) {
  if (state.demoMode) {
    return runDemoAdmin(action, body.payload || {});
  }
  if (!state.endpointUrl || !state.anonKey) {
    throw new Error("Supabase URL or anon key missing in config.js.");
  }
  const headers = {
    "Content-Type": "application/json",
    apikey: state.anonKey,
    Authorization: `Bearer ${state.anonKey}`,
  };
  if (state.token) headers["x-admin-token"] = state.token;

  const response = await fetch(state.endpointUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ action, ...body }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const msg = data?.error || `Request failed (${response.status}).`;
    if (response.status === 401 && action !== "login") {
      logoutAdmin("Session expired. Please sign in again.");
    }
    throw new Error(msg);
  }
  return data;
}

function renderDashboard(data) {
  state.dashboard = data;
  const s = data.stats || {};
  $("#stat-total-users").textContent = fmtNum(s.total_users);
  $("#stat-new-today").textContent = `+${fmtNum(s.new_today)} joined today`;
  $("#stat-active-15m").textContent = fmtNum(s.active_15m);
  $("#stat-active-24h").textContent = fmtNum(s.active_24h);
  $("#stat-daily-claims").textContent = `${fmtNum(s.daily_claims_today)} daily claims today`;
  $("#stat-active-7d").textContent = fmtNum(s.active_7d);
  $("#stat-referrals").textContent = `${fmtNum(s.total_referrals)} total referrals`;
  $("#stat-total-bamboo").textContent = fmtNum(s.total_bamboo);
  $("#stat-link-claims").textContent = `${fmtNum(s.total_link_claims)} link task claims`;
  $("#last-updated-text").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  const tasks = data.tasks || [];
  $("#tasks-count-pill").textContent = `${tasks.length} tasks`;
  const tasksEl = $("#admin-tasks-list");
  if (!tasks.length) {
    tasksEl.innerHTML = `<p class="empty-note">No tasks configured yet.</p>`;
  } else {
    tasksEl.replaceChildren(...tasks.map(createTaskRow));
  }

  const players = data.players || [];
  $("#players-count-pill").textContent = `${players.length} shown`;
  const playersEl = $("#admin-players-list");
  if (!players.length) {
    playersEl.innerHTML = `<p class="empty-note">No players match your current filter.</p>`;
  } else {
    playersEl.replaceChildren(...players.map(createPlayerRow));
  }
}

function createTaskRow(task) {
  const row = document.createElement("article");
  row.className = `admin-task-row${task.is_active ? "" : " is-paused"}`;

  const icon = document.createElement("span");
  icon.className = "task-row-icon";
  icon.textContent = task.icon || "✦";

  const meta = document.createElement("div");
  meta.className = "task-row-meta";
  const top = document.createElement("div");
  top.className = "task-row-top";
  const title = document.createElement("strong");
  title.textContent = task.title;
  const typeTag = document.createElement("span");
  typeTag.className = "tag";
  typeTag.textContent = task.task_type === "link"
    ? `Link · +${fmtNum(task.reward)} 🪙`
    : `Daily (${task.metric_key} ×${fmtNum(task.goal)}) · +${fmtNum(task.reward)} 🪙`;
  top.append(title, typeTag);

  if (!task.is_active) {
    const paused = document.createElement("span");
    paused.className = "tag tag-paused";
    paused.textContent = "Paused";
    top.append(paused);
  }

  const sub = document.createElement("div");
  sub.className = "task-row-sub";
  const urlText = task.action_url ? ` · ${task.action_url}` : "";
  sub.textContent = `${fmtNum(task.claim_count)} claims${urlText}`;
  meta.append(top, sub);

  const actions = document.createElement("div");
  actions.className = "task-row-actions";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "btn-ghost btn-sm";
  toggleBtn.textContent = task.is_active ? "Pause" : "Activate";
  toggleBtn.addEventListener("click", () => handleToggleTask(task.task_key, !task.is_active));
  actions.append(toggleBtn);

  const isCoreDaily = ["daily_taps", "daily_upgrade", "daily_invite"].includes(task.task_key);
  if (!isCoreDaily) {
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-danger-outline btn-sm";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => handleDeleteTask(task.task_key, task.title));
    actions.append(delBtn);
  }

  row.append(icon, meta, actions);
  return row;
}

function createPlayerRow(player) {
  const row = document.createElement("article");
  row.className = "player-row";
  const ageMs = Date.now() - new Date(player.last_active_at).getTime();

  const dot = document.createElement("span");
  dot.className = `activity-dot${ageMs <= 900_000 ? " is-now" : ageMs <= 86400_000 ? " is-today" : ""}`;
  dot.title = `Last active: ${fmtRelativeTime(player.last_active_at)}`;

  const main = document.createElement("div");
  main.className = "player-main";
  const name = document.createElement("strong");
  name.textContent = player.first_name || "Panda friend";
  const handle = document.createElement("span");
  handle.className = "player-handle";
  handle.textContent = player.username ? `@${player.username} · ID ${player.telegram_id}` : `ID ${player.telegram_id}`;
  const sub = document.createElement("div");
  sub.className = "player-sub";
  sub.textContent = `${player.level} · 🔥 ${fmtNum(player.daily_streak)}d · Active ${fmtRelativeTime(player.last_active_at)}`;
  main.append(name, handle, sub);

  const stats = document.createElement("div");
  stats.className = "player-stats";
  const bamboo = document.createElement("strong");
  bamboo.textContent = `${fmtNum(player.bamboo)} 🪙`;
  const rates = document.createElement("small");
  rates.textContent = `+${fmtNum(player.tap_power)}/tap · ${fmtNum(player.passive_income_per_hour)}/hr`;
  stats.append(bamboo, rates);

  row.append(dot, main, stats);
  return row;
}

async function refreshDashboard() {
  try {
    const data = await callAdmin("get_dashboard", {
      payload: {
        search: state.playerSearch,
        filter: state.playerFilter,
      },
    });
    renderDashboard(data);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function handleToggleTask(taskKey, isActive) {
  try {
    const data = await callAdmin("toggle_task", {
      payload: { task_key: taskKey, is_active: isActive },
    });
    renderDashboard(data);
    showToast(isActive ? "Task activated." : "Task paused.");
  } catch (err) {
    showToast(err.message, true);
  }
}

async function handleDeleteTask(taskKey, title) {
  try {
    const data = await callAdmin("delete_task", {
      payload: { task_key: taskKey },
    });
    renderDashboard(data);
    showToast(`Deleted "${title}".`);
  } catch (err) {
    showToast(err.message, true);
  }
}

function updateTaskPreview() {
  $("#preview-icon").textContent = state.selectedIcon;
  $("#preview-title").textContent = $("#task-title").value.trim() || "New Task Title";
  $("#preview-desc").textContent = $("#task-description").value.trim() || "Task instructions shown to players.";
  $("#preview-reward").textContent = `+${fmtNum($("#task-reward").value || 0)} 🪙`;
}

function setTaskType(type) {
  state.taskType = type;
  $$("[data-task-type]").forEach((btn) => btn.classList.toggle("active", btn.dataset.taskType === type));
  $("#link-fields").hidden = type !== "link";
  $("#quest-fields").hidden = type !== "daily_metric";
  $("#task-url").required = type === "link";
}

function showDashboardShell(isDemo) {
  state.demoMode = isDemo;
  $("#admin-login-view").hidden = true;
  $("#admin-dashboard-view").hidden = false;
  $("#admin-mode-pill").dataset.mode = isDemo ? "demo" : "live";
  $("#admin-mode-text").textContent = isDemo ? "Demo Preview" : "Live Supabase";
}

function logoutAdmin(message = "") {
  state.token = "";
  state.demoMode = false;
  try {
    window.sessionStorage?.removeItem(SESSION_KEY);
  } catch {
    // Ignore.
  }
  $("#admin-dashboard-view").hidden = true;
  $("#admin-login-view").hidden = false;
  $("#login-error").textContent = message;
}

async function init() {
  const fontLink = $("#google-fonts-css");
  if (fontLink) {
    if (fontLink.sheet) fontLink.media = "all";
    else fontLink.addEventListener("load", () => { fontLink.media = "all"; }, { once: true });
  }

  $("#toggle-password").addEventListener("click", () => {
    const input = $("#admin-secret-input");
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    $("#toggle-password").textContent = isHidden ? "Hide" : "Show";
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const secret = $("#admin-secret-input").value;
    const btn = $("#login-submit");
    $("#login-error").textContent = "";
    btn.disabled = true;
    btn.textContent = "Verifying…";
    try {
      const res = await callAdmin("login", { secret });
      state.token = res.token;
      try {
        window.sessionStorage?.setItem(SESSION_KEY, res.token);
      } catch {
        // Ignore.
      }
      $("#admin-secret-input").value = "";
      showDashboardShell(false);
      await refreshDashboard();
    } catch (err) {
      $("#login-error").textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = "Sign in to Admin";
    }
  });

  $("#enter-demo-admin").addEventListener("click", async () => {
    showDashboardShell(true);
    await refreshDashboard();
  });

  $("#logout-btn").addEventListener("click", () => logoutAdmin());
  $("#refresh-dashboard").addEventListener("click", refreshDashboard);

  $$("[data-task-type]").forEach((btn) => {
    btn.addEventListener("click", () => setTaskType(btn.dataset.taskType));
  });

  $$(".icon-opt").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedIcon = btn.dataset.icon;
      $$(".icon-opt").forEach((b) => b.classList.toggle("active", b === btn));
      updateTaskPreview();
    });
  });

  ["#task-title", "#task-description", "#task-reward"].forEach((sel) => {
    $(sel).addEventListener("input", updateTaskPreview);
  });

  $("#create-task-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#create-task-submit");
    btn.disabled = true;
    try {
      const payload = {
        task_type: state.taskType,
        title: $("#task-title").value.trim(),
        description: $("#task-description").value.trim(),
        icon: state.selectedIcon,
        reward: Number($("#task-reward").value),
        action_url: state.taskType === "link" ? $("#task-url").value.trim() : null,
        metric_key: state.taskType === "daily_metric" ? $("#task-metric").value : null,
        goal: state.taskType === "daily_metric" ? Number($("#task-goal").value) : 1,
      };
      const data = await callAdmin("create_task", { payload });
      renderDashboard(data);
      $("#task-title").value = "";
      $("#task-description").value = "";
      $("#task-url").value = "";
      updateTaskPreview();
      showToast("Task published! Players can see it in Missions.");
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $("#player-search").addEventListener("input", () => {
    state.playerSearch = $("#player-search").value.trim();
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(() => refreshDashboard(), 260);
  });

  $$("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.playerFilter = btn.dataset.filter;
      $$("[data-filter]").forEach((b) => b.classList.toggle("active", b === btn));
      void refreshDashboard();
    });
  });

  window.setInterval(() => {
    if (!$("#admin-dashboard-view").hidden && document.visibilityState === "visible") {
      void refreshDashboard();
    }
  }, 30_000);

  updateTaskPreview();

  try {
    const saved = window.sessionStorage?.getItem(SESSION_KEY);
    if (saved) {
      state.token = saved;
      showDashboardShell(false);
      await refreshDashboard();
    }
  } catch {
    // Ignore storage issues.
  }
}

init();
