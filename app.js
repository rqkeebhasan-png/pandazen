const config = window.PANDAZEN_CONFIG || {};
const state = {
  client: null,
  game: null,
  loading: false,
  activeTab: "home",
  pendingActions: new Set(),
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function formatNumber(value) {
  return Number.isFinite(Number(value)) ? numberFormat.format(Number(value)) : "—";
}

function showConnection(title, message, status = "loading") {
  const panel = $("#connection-panel");
  panel.hidden = status === "ready";
  panel.dataset.status = status;
  $("#connection-title").textContent = title;
  $("#connection-message").textContent = message;
  $("#connection-icon").textContent = status === "error" ? "!" : status === "ready" ? "✓" : "✧";
  $("#retry-button").hidden = status !== "error";
}

function setBusy(button, busy, label) {
  button.disabled = busy;
  button.classList.toggle("is-busy", busy);
  if (label) button.setAttribute("aria-label", label);
}

function showEmptyState(container, message) {
  const empty = document.createElement("p");
  empty.className = "empty-state";
  empty.textContent = message;
  container.replaceChildren(empty);
}

function setTab(tab) {
  state.activeTab = tab;
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === `${tab}-view`));
  $$(".nav-item").forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $("#main-content").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function createMissionCard(mission) {
  const item = document.createElement("article");
  item.className = "mission-card panel";
  const complete = Boolean(mission.completed);
  const claimed = Boolean(mission.claimed);
  const progress = Math.max(0, Math.min(100, Number(mission.progress_percent) || 0));
  const icon = document.createElement("span");
  icon.className = "mission-icon";
  icon.textContent = mission.icon || "✧";
  icon.setAttribute("aria-hidden", "true");
  const details = document.createElement("div");
  details.className = "mission-details";
  const title = document.createElement("h3");
  title.textContent = mission.title;
  const description = document.createElement("p");
  description.textContent = mission.description;
  const progressWrap = document.createElement("div");
  progressWrap.className = "mission-progress-row";
  const progressTrack = document.createElement("span");
  progressTrack.className = "mission-progress-track";
  const progressFill = document.createElement("span");
  progressFill.style.width = `${progress}%`;
  progressTrack.append(progressFill);
  const progressLabel = document.createElement("span");
  progressLabel.textContent = `${formatNumber(mission.progress)} / ${formatNumber(mission.goal)}`;
  progressWrap.append(progressTrack, progressLabel);
  details.append(title, description, progressWrap);

  const action = document.createElement("button");
  action.className = `button mission-action${claimed ? " is-claimed" : complete ? " button-purple" : ""}`;
  action.type = "button";
  action.textContent = claimed ? "Collected" : complete ? `Claim · ${formatNumber(mission.reward)} ✧` : `+${formatNumber(mission.reward)} ✧`;
  action.disabled = !complete || claimed || state.pendingActions.has(`mission:${mission.id}`);
  if (complete && !claimed) action.addEventListener("click", () => claimMission(mission.id, action));
  item.append(icon, details, action);
  return item;
}

function createUpgradeCard(upgrade) {
  const item = document.createElement("article");
  item.className = "upgrade-card panel";
  const icons = { tap_power: "✧", max_energy: "ϟ", energy_regen: "⌁", passive_income: "↗" };
  const icon = document.createElement("span");
  icon.className = "upgrade-icon";
  icon.textContent = icons[upgrade.key] || "✧";
  icon.setAttribute("aria-hidden", "true");
  const details = document.createElement("div");
  details.className = "upgrade-details";
  const titleRow = document.createElement("div");
  titleRow.className = "upgrade-title-row";
  const title = document.createElement("h3");
  title.textContent = upgrade.name;
  const level = document.createElement("span");
  level.className = "upgrade-level";
  level.textContent = `LVL ${formatNumber(upgrade.level)}`;
  titleRow.append(title, level);
  const description = document.createElement("p");
  description.textContent = upgrade.description;
  const effect = document.createElement("span");
  effect.className = "upgrade-effect";
  effect.textContent = upgrade.effect_label;
  details.append(titleRow, description, effect);
  const button = document.createElement("button");
  button.className = "button upgrade-buy button-purple";
  button.type = "button";
  button.textContent = `${formatNumber(upgrade.cost)} ✧`;
  button.disabled = !upgrade.affordable || state.pendingActions.has(`upgrade:${upgrade.key}`);
  button.setAttribute("aria-label", `Upgrade ${upgrade.name} for ${formatNumber(upgrade.cost)} bamboo`);
  button.addEventListener("click", () => buyUpgrade(upgrade.key, button));
  item.append(icon, details, button);
  return item;
}

function createLeaderboardRow(player, index) {
  const row = document.createElement("div");
  row.className = `leader-row${player.is_you ? " is-you" : ""}`;
  const rank = document.createElement("span");
  rank.className = `leader-rank${index < 3 ? ` rank-${index + 1}` : ""}`;
  rank.textContent = String(player.rank ?? index + 1).padStart(2, "0");
  const avatar = document.createElement("span");
  avatar.className = "leader-avatar";
  avatar.textContent = player.avatar_emoji || "🐼";
  avatar.setAttribute("aria-hidden", "true");
  const identity = document.createElement("span");
  identity.className = "leader-identity";
  const name = document.createElement("strong");
  name.textContent = player.name;
  const level = document.createElement("small");
  level.textContent = player.level;
  identity.append(name, level);
  const score = document.createElement("strong");
  score.className = "leader-score";
  score.textContent = `${formatNumber(player.bamboo)} ✧`;
  row.append(rank, avatar, identity, score);
  return row;
}

function render(game) {
  state.game = game;
  const player = game.player;
  $("#player-name").textContent = player.display_name;
  $("#player-level").textContent = player.level;
  $("#streak-count").textContent = formatNumber(player.daily_streak);
  $("#profile-initial").textContent = player.avatar_emoji || "🐼";
  $("#bamboo-balance").textContent = formatNumber(player.bamboo);
  $("#shop-balance").textContent = formatNumber(player.bamboo);
  $("#energy-count").textContent = `${formatNumber(player.energy)} / ${formatNumber(player.max_energy)}`;
  $("#energy-rate").textContent = `+${formatNumber(player.energy_regen_per_minute)} / min`;
  const energyPercent = player.max_energy > 0 ? Math.max(0, Math.min(100, (player.energy / player.max_energy) * 100)) : 0;
  $("#energy-fill").style.width = `${energyPercent}%`;
  $(".energy-track").setAttribute("aria-valuenow", String(Math.round(energyPercent)));
  $("#tap-power").innerHTML = `${formatNumber(player.tap_power)} <small>/ tap</small>`;
  $("#passive-rate").textContent = `${formatNumber(player.passive_income_per_hour)} ✧`;
  $("#offline-earnings").textContent = `+${formatNumber(game.offline_earnings.amount)} ✧`;
  $("#offline-note").textContent = game.offline_earnings.hours > 0
    ? `While you were away · ${Number(game.offline_earnings.hours).toFixed(1)}h (max 3h)`
    : "Offline earnings are collected when you return · max 3h.";
  $("#daily-description").textContent = player.daily_reward.available
    ? `Your ${formatNumber(player.daily_reward.streak_day)}-day streak has a little bonus waiting.`
    : "Come back each day for a bamboo bonus.";
  $("#daily-button-label").textContent = player.daily_reward.available ? `Claim ${formatNumber(player.daily_reward.amount)} ✧` : "Come back tomorrow";
  $("#daily-button").disabled = !player.daily_reward.available || state.pendingActions.has("daily");
  $("#tap-button").disabled = player.energy < player.tap_power || state.pendingActions.has("tap");

  const missions = game.missions || [];
  if (missions.length) $("#mission-list").replaceChildren(...missions.map(createMissionCard));
  else showEmptyState($("#mission-list"), "No missions are available right now.");
  const completedMissions = missions.filter((mission) => mission.completed && !mission.claimed).length;
  const doneMissions = missions.filter((mission) => mission.completed || mission.claimed).length;
  $("#mission-count").textContent = `${doneMissions} / ${missions.length}`;
  $("#mission-progress").style.width = missions.length ? `${(doneMissions / missions.length) * 100}%` : "0%";
  $("#mission-summary-text").textContent = completedMissions
    ? `${completedMissions} little ${completedMissions === 1 ? "win is" : "wins are"} ready to collect.`
    : "Your next little win is waiting.";
  $("#mission-badge").hidden = completedMissions === 0;

  const upgrades = game.upgrades || [];
  if (upgrades.length) $("#upgrade-list").replaceChildren(...upgrades.map(createUpgradeCard));
  else showEmptyState($("#upgrade-list"), "No upgrades are available right now.");
  $("#invite-link").textContent = player.referral_link || "Your invite link will appear here.";
  $("#copy-invite").disabled = !player.referral_link;
  $("#friend-count").textContent = formatNumber(game.friends.count);
  $("#friend-bonus").textContent = `${formatNumber(game.friends.bamboo_earned)} ✧`;
  const leaderboard = game.leaderboard || [];
  if (leaderboard.length) $("#leaderboard-list").replaceChildren(...leaderboard.map(createLeaderboardRow));
  else showEmptyState($("#leaderboard-list"), "The grove leaderboard is waiting for its first pandas.");
}

function validateGame(game) {
  if (!game || !game.player || !game.offline_earnings || !game.friends) {
    throw new Error("The game server returned an incomplete game state.");
  }
}

async function callBackend(action, payload = {}) {
  const telegram = window.Telegram?.WebApp;
  if (!telegram?.initData) {
    throw new Error("Open Pandazen from Telegram to connect your player account.");
  }
  const { data, error } = await state.client.functions.invoke("pandazen-api", {
    body: {
      action,
      init_data: telegram.initData,
      payload,
    },
  });
  if (error) {
    const response = error.context;
    if (response && typeof response.clone === "function") {
      const body = await response.clone().json().catch(() => null);
      if (body && typeof body.error === "string") throw new Error(body.error);
    }
    throw error;
  }
  return data;
}

async function loadGame() {
  if (!state.client || state.loading) return;
  state.loading = true;
  showConnection("Checking in with your grove…", "Loading your latest game data.", "loading");
  try {
    const data = await callBackend("get_game_state");
    validateGame(data);
    render(data);
    showConnection("Your grove is ready", "Game progress is synced with the server.", "ready");
  } catch (error) {
    console.error("Could not load Pandazen game state:", error);
    showConnection("Couldn’t load your grove", error.message || "Please check your connection and try again.", "error");
  } finally {
    state.loading = false;
  }
}

async function runAction(actionKey, rpcName, args, button, onSuccess) {
  if (!state.client || state.pendingActions.has(actionKey)) return;
  state.pendingActions.add(actionKey);
  if (button) setBusy(button, true);
  try {
    const data = await callBackend(rpcName, args);
    validateGame(data);
    render(data);
    if (onSuccess) onSuccess(data);
    showConnection("Your grove is ready", "Game progress is synced with the server.", "ready");
  } catch (error) {
    console.error(`Pandazen action failed (${rpcName}):`, error);
    showConnection("That didn’t go through", error.message || "Your game data was not changed. Please try again.", "error");
    $("#tap-error").textContent = rpcName === "tap_bamboo" ? "Tap didn’t register — your bamboo is safe. Try again." : "";
  } finally {
    state.pendingActions.delete(actionKey);
    if (button) setBusy(button, false);
    if (state.game) render(state.game);
  }
}

function claimMission(missionId, button) {
  runAction(`mission:${missionId}`, "claim_mission", { mission_id: missionId }, button);
}

function buyUpgrade(upgradeKey, button) {
  runAction(`upgrade:${upgradeKey}`, "upgrade_game", { upgrade_key: upgradeKey }, button);
}

function tapPanda() {
  const button = $("#tap-button");
  if (!state.game || button.disabled) return;
  $("#tap-error").textContent = "";
  button.classList.remove("tap-pop");
  void button.offsetWidth;
  button.classList.add("tap-pop");
  runAction("tap", "tap_bamboo", {}, null);
}

function claimDaily() {
  runAction("daily", "claim_daily_reward", {}, $("#daily-button"));
}

async function copyInvite() {
  const link = state.game?.player?.referral_link;
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    $("#invite-feedback").textContent = "Invite link copied. Go grow together!";
  } catch (error) {
    console.error("Could not copy invite link:", error);
    $("#invite-feedback").textContent = "Couldn’t copy automatically — select and copy your invite link.";
  }
}

async function initialize() {
  const telegram = window.Telegram?.WebApp;
  if (telegram) {
    telegram.ready();
    telegram.expand();
    if (telegram.themeParams?.bg_color) {
      document.documentElement.style.setProperty("--telegram-bg", telegram.themeParams.bg_color);
    }
  }

  $$(".nav-item").forEach((button) => button.addEventListener("click", () => setTab(button.dataset.tab)));
  $$("[data-tab-link]").forEach((button) => button.addEventListener("click", (event) => {
    event.preventDefault();
    setTab(button.dataset.tabLink);
  }));
  $("#tap-button").addEventListener("click", tapPanda);
  $("#daily-button").addEventListener("click", claimDaily);
  $("#copy-invite").addEventListener("click", copyInvite);
  $("#refresh-button").addEventListener("click", loadGame);
  $("#retry-button").addEventListener("click", loadGame);
  $("#profile-button").addEventListener("click", () => setTab("home"));

  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    showEmptyState($("#mission-list"), "Connect Supabase to load your missions.");
    showEmptyState($("#upgrade-list"), "Connect Supabase to load your upgrades.");
    showEmptyState($("#leaderboard-list"), "Connect Supabase to see the grove leaderboard.");
    showConnection("Your grove is almost ready", "Add your Supabase project URL and public anon key in config.js.", "error");
    return;
  }

  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
    state.client = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    await loadGame();
  } catch (error) {
    console.error("Could not initialize Supabase:", error);
    showConnection("Couldn’t connect to Supabase", "Check your project URL, anon key, and network connection.", "error");
  }
}

initialize();
