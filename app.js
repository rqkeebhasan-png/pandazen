const config = window.PANDAZEN_CONFIG || {};
const MAX_TAP_BATCH_SIZE = 50;
const AUTO_SYNC_INTERVAL_MS = 15_000;
const CACHE_PREFIX = "pandazen:cache:v1:";
const UPGRADE_BASE_COSTS = {
  tap_power: 100,
  max_energy: 100,
  energy_regen: 150,
  passive_income: 200,
};
const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");

const state = {
  endpointUrl: null,
  anonKey: null,
  serverGame: null,
  game: null,
  loading: false,
  activeTab: "home",
  pendingActions: new Set(),
  pendingOps: [],
  nextOpId: 1,
  lastSyncAt: 0,
  sessionOffline: null,
  tapQueue: 0,
  tapInFlight: 0,
  tapAnimation: null,
  suppressNextClick: false,
  backendChain: Promise.resolve(),
  socialDirty: false,
  energySnapshot: null,
  balanceSnapshot: null,
  levelSnapshot: null,
  badgeSnapshot: null,
  renderKeys: {
    missions: null,
    upgrades: null,
    friends: null,
    leaderboard: null,
  },
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
let cachedDom = null;

function dom() {
  if (!cachedDom) {
    cachedDom = {
      mainContent: $("#main-content"),
      views: $$(".view"),
      navItems: $$(".nav-item"),
      connectionPanel: $("#connection-panel"),
      connectionTitle: $("#connection-title"),
      connectionMessage: $("#connection-message"),
      connectionIcon: $("#connection-icon"),
      retryButton: $("#retry-button"),
      playerName: $("#player-name"),
      playerLevel: $("#player-level"),
      streakCount: $("#streak-count"),
      profileInitial: $("#profile-initial"),
      bambooBalance: $("#bamboo-balance"),
      shopBalance: $("#shop-balance"),
      tapButton: $("#tap-button"),
      tapError: $("#tap-error"),
      energyCount: $("#energy-count"),
      energyFill: $("#energy-fill"),
      energyTrack: $(".energy-track"),
      energyRate: $("#energy-rate"),
      tapPowerValue: $("#tap-power-value"),
      passiveRate: $("#passive-rate"),
      offlineEarnings: $("#offline-earnings"),
      offlineNote: $("#offline-note"),
      dailyDescription: $("#daily-description"),
      dailyButtonLabel: $("#daily-button-label"),
      dailyButton: $("#daily-button"),
      missionList: $("#mission-list"),
      missionCount: $("#mission-count"),
      missionProgress: $("#mission-progress"),
      missionSummaryText: $("#mission-summary-text"),
      missionBadge: $("#mission-badge"),
      upgradeList: $("#upgrade-list"),
      inviteLink: $("#invite-link"),
      copyInvite: $("#copy-invite"),
      friendCount: $("#friend-count"),
      friendBonus: $("#friend-bonus"),
      friendsListCard: $("#friends-list-card"),
      friendsList: $("#friends-list"),
      friendsEmpty: $("#friends-empty"),
      leaderboardList: $("#leaderboard-list"),
    };
  }
  return cachedDom;
}

function formatNumber(value) {
  return Number.isFinite(Number(value)) ? numberFormat.format(Number(value)) : "—";
}

function showConnection(title, message, status = "loading") {
  const els = dom();
  els.connectionPanel.hidden = status === "ready";
  els.connectionPanel.dataset.status = status;
  els.connectionTitle.textContent = title;
  els.connectionMessage.textContent = message;
  els.connectionIcon.textContent = status === "error" ? "!" : status === "ready" ? "✓" : "✧";
  els.retryButton.hidden = status !== "error";
}

function showEmptyState(container, message) {
  const empty = document.createElement("p");
  empty.className = "empty-state";
  empty.textContent = message;
  container.replaceChildren(empty);
}

function setTab(tab) {
  const els = dom();
  state.activeTab = tab;
  els.views.forEach((view) => view.classList.toggle("active", view.id === `${tab}-view`));
  els.navItems.forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  els.mainContent.focus({ preventScroll: true });
  if (window.scrollY > 0) window.scrollTo(0, 0);
  if ((tab === "missions" || tab === "upgrade") && state.game && (state.tapQueue > 0 || state.tapInFlight > 0)) {
    renderCurrentGame();
  }
  if ((tab === "leaderboard" || tab === "friends") && state.socialDirty && state.endpointUrl && !state.loading) {
    void loadGame({ silent: true });
  }
}

function enqueueBackend(task) {
  const run = state.backendChain.then(task, task);
  state.backendChain = run.catch(() => {});
  return run;
}

function getAvailableEnergy() {
  const player = state.game?.player;
  if (!player) return 0;
  const elapsedMinutes = state.lastSyncAt > 0 ? Math.max(0, (Date.now() - state.lastSyncAt) / 60_000) : 0;
  const regenerated = Math.min(
    player.max_energy,
    Math.floor(player.energy + elapsedMinutes * player.energy_regen_per_minute),
  );
  const reserved = (state.tapQueue + state.tapInFlight) * player.tap_power;
  return Math.max(0, regenerated - reserved);
}

function updateEnergyUI() {
  const els = dom();
  const player = state.game?.player;
  if (!player) {
    if (!els.tapButton.disabled) els.tapButton.disabled = true;
    state.energySnapshot = null;
    return;
  }
  const availableEnergy = getAvailableEnergy();
  const tapDisabled = availableEnergy < player.tap_power;
  const snap = state.energySnapshot;
  if (
    snap
    && snap.available === availableEnergy
    && snap.max === player.max_energy
    && snap.disabled === tapDisabled
  ) {
    return;
  }
  state.energySnapshot = { available: availableEnergy, max: player.max_energy, disabled: tapDisabled };
  els.energyCount.textContent = `${formatNumber(availableEnergy)} / ${formatNumber(player.max_energy)}`;
  const energyPercent = player.max_energy > 0
    ? Math.max(0, Math.min(100, (availableEnergy / player.max_energy) * 100))
    : 0;
  els.energyFill.style.width = `${energyPercent}%`;
  els.energyTrack.setAttribute("aria-valuenow", String(Math.round(energyPercent)));
  els.tapButton.disabled = tapDisabled;
}

function getLevelName(bamboo) {
  const value = Number(bamboo) || 0;
  if (value >= 1_000_000) return "Panda King";
  if (value >= 100_000) return "Panda Master";
  if (value >= 10_000) return "Kung Fu Panda";
  if (value >= 1_000) return "Bamboo Eater";
  return "Baby Panda";
}

function getUpgradeCost(key, level) {
  const baseCost = UPGRADE_BASE_COSTS[key];
  if (!baseCost) return 0;
  return Math.ceil(Number((baseCost * Math.pow(1.65, Number(level) || 0)).toFixed(6)));
}

function getPendingTapCount() {
  return state.tapQueue + state.tapInFlight;
}

function getOptimisticBamboo() {
  const player = state.game?.player;
  if (!player) return 0;
  const pending = getPendingTapCount() * (Number(player.tap_power) || 0);
  return (Number(player.bamboo) || 0) + pending;
}

function getOptimisticMissions(missions = [], pendingTaps = getPendingTapCount()) {
  if (!pendingTaps || !missions.length) return missions;
  return missions.map((mission) => {
    if (mission.id !== "daily_taps" || mission.claimed) return mission;
    const goal = Number(mission.goal) || 25;
    const progress = Math.min(goal, (Number(mission.progress) || 0) + pendingTaps);
    if (progress === mission.progress) return mission;
    return {
      ...mission,
      progress,
      progress_percent: Math.floor(Math.min(100, (progress / goal) * 100)),
      completed: progress >= goal,
    };
  });
}

function getOptimisticUpgrades(upgrades = [], bamboo = getOptimisticBamboo()) {
  if (!upgrades.length) return upgrades;
  return upgrades.map((upgrade) => {
    const affordable = bamboo >= Number(upgrade.cost);
    return affordable === Boolean(upgrade.affordable) ? upgrade : { ...upgrade, affordable };
  });
}

function updateBalanceUI() {
  const els = dom();
  const player = state.game?.player;
  if (!player) {
    state.balanceSnapshot = null;
    return;
  }
  const bamboo = getOptimisticBamboo();
  if (state.balanceSnapshot === bamboo) return;
  state.balanceSnapshot = bamboo;
  const formatted = formatNumber(bamboo);
  els.bambooBalance.textContent = formatted;
  els.shopBalance.textContent = formatted;
}

function updateLevelUI() {
  const els = dom();
  const player = state.game?.player;
  if (!player) {
    state.levelSnapshot = null;
    return;
  }
  const level = getPendingTapCount() > 0 ? getLevelName(getOptimisticBamboo()) : player.level;
  if (state.levelSnapshot === level) return;
  state.levelSnapshot = level;
  els.playerLevel.textContent = level;
}

function updateMissionBadgeUI() {
  const els = dom();
  const missions = state.game?.missions;
  if (!missions) {
    state.badgeSnapshot = null;
    return;
  }
  const pendingTaps = getPendingTapCount();
  const hasReady = missions.some((mission) => {
    if (mission.claimed) return false;
    if (mission.completed) return true;
    return mission.id === "daily_taps" && (Number(mission.progress) || 0) + pendingTaps >= (Number(mission.goal) || 25);
  });
  const hidden = !hasReady;
  if (state.badgeSnapshot === hidden) return;
  state.badgeSnapshot = hidden;
  els.missionBadge.hidden = hidden;
}

function updateTapUI() {
  updateEnergyUI();
  updateBalanceUI();
  updateLevelUI();
  updateMissionBadgeUI();
}

function applyOptimisticOp(game, op) {
  if (!game?.player) return game;
  const player = game.player;
  const missions = game.missions || [];
  const upgrades = game.upgrades || [];

  if (op.rpcName === "upgrade_game") {
    const key = op.args?.upgrade_key;
    const target = upgrades.find((u) => u.key === key);
    if (!target) return game;
    const cost = Number(target.cost);
    if (Number(player.bamboo) < cost) return game;

    const newBamboo = Number(player.bamboo) - cost;
    const nextLevel = Number(target.level) + 1;
    const nextPlayer = {
      ...player,
      bamboo: newBamboo,
      level: getLevelName(newBamboo),
      tap_power: Number(player.tap_power) + (key === "tap_power" ? 1 : 0),
      max_energy: Number(player.max_energy) + (key === "max_energy" ? 250 : 0),
      energy_regen_per_minute: Number(player.energy_regen_per_minute) + (key === "energy_regen" ? 1 : 0),
      passive_income_per_hour: Number(player.passive_income_per_hour) + (key === "passive_income" ? 25 : 0),
    };
    const nextUpgrades = upgrades.map((u) => {
      const level = u.key === key ? nextLevel : u.level;
      const uCost = u.key === key ? getUpgradeCost(key, nextLevel) : u.cost;
      return {
        ...u,
        level,
        cost: uCost,
        affordable: newBamboo >= Number(uCost),
      };
    });
    const nextMissions = missions.map((m) => (
      m.id === "daily_upgrade"
        ? { ...m, progress: 1, progress_percent: 100, completed: true }
        : m
    ));
    return { ...game, player: nextPlayer, upgrades: nextUpgrades, missions: nextMissions };
  }

  if (op.rpcName === "claim_mission") {
    const missionId = op.args?.mission_id;
    const target = missions.find((m) => m.id === missionId);
    if (!target || !target.completed || target.claimed) return game;

    const newBamboo = Number(player.bamboo) + Number(target.reward);
    const nextPlayer = {
      ...player,
      bamboo: newBamboo,
      level: getLevelName(newBamboo),
    };
    const nextMissions = missions.map((m) => (m.id === missionId ? { ...m, claimed: true } : m));
    const nextUpgrades = upgrades.map((u) => ({ ...u, affordable: newBamboo >= Number(u.cost) }));
    return { ...game, player: nextPlayer, missions: nextMissions, upgrades: nextUpgrades };
  }

  if (op.rpcName === "claim_daily_reward") {
    if (!player.daily_reward?.available) return game;
    const newBamboo = Number(player.bamboo) + Number(player.daily_reward.amount);
    const nextPlayer = {
      ...player,
      bamboo: newBamboo,
      level: getLevelName(newBamboo),
      daily_streak: player.daily_reward.streak_day,
      daily_reward: { ...player.daily_reward, available: false },
    };
    const nextUpgrades = upgrades.map((u) => ({ ...u, affordable: newBamboo >= Number(u.cost) }));
    return { ...game, player: nextPlayer, upgrades: nextUpgrades };
  }

  return game;
}

function deriveGame(serverGame, pendingOps) {
  if (!serverGame) return null;
  let derived = serverGame;
  for (const op of pendingOps) {
    derived = applyOptimisticOp(derived, op);
  }
  return derived;
}

function getCacheKey() {
  try {
    const telegram = window.Telegram?.WebApp;
    let userId = telegram?.initDataUnsafe?.user?.id;
    if (!userId && telegram?.initData) {
      const userJson = new URLSearchParams(telegram.initData).get("user");
      if (userJson) userId = JSON.parse(userJson)?.id;
    }
    return userId ? `${CACHE_PREFIX}${userId}` : null;
  } catch {
    return null;
  }
}

function saveCachedGame() {
  if (!state.serverGame) return;
  try {
    const key = getCacheKey();
    if (!key || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify({
      game: state.serverGame,
      lastSyncAt: state.lastSyncAt,
      sessionOffline: state.sessionOffline,
    }));
  } catch {
    // Storage quota or privacy mode should never block gameplay.
  }
}

function hydrateFromCache() {
  try {
    const key = getCacheKey();
    if (!key || !window.localStorage) return false;
    const raw = window.localStorage.getItem(key);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed?.game?.player || !parsed?.game?.offline_earnings) return false;
    state.serverGame = parsed.game;
    state.lastSyncAt = Number(parsed.lastSyncAt) || 0;
    state.sessionOffline = parsed.sessionOffline || { ...parsed.game.offline_earnings };
    renderCurrentGame();
    showConnection("Your grove is ready", "Syncing latest progress…", "ready");
    return true;
  } catch {
    return false;
  }
}

function applyOfflineSnapshot(data, isFullLoad) {
  if (isFullLoad) {
    state.sessionOffline = { ...data.offline_earnings };
    return;
  }
  if (Number(data.offline_earnings?.amount) > 0) {
    const prev = state.sessionOffline || { amount: 0, hours: 0 };
    state.sessionOffline = {
      amount: Number(prev.amount || 0) + Number(data.offline_earnings.amount || 0),
      hours: Math.max(Number(prev.hours || 0), Number(data.offline_earnings.hours || 0)),
    };
  }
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
  if (complete && !claimed) action.addEventListener("click", () => claimMission(mission.id));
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
  button.addEventListener("click", () => buyUpgrade(upgrade.key));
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

function createFriendRow(friend) {
  const row = document.createElement("div");
  row.className = "friend-row";
  const avatar = document.createElement("span");
  avatar.className = "friend-avatar";
  avatar.textContent = "🐼";
  avatar.setAttribute("aria-hidden", "true");
  const identity = document.createElement("span");
  identity.className = "friend-identity";
  const name = document.createElement("strong");
  name.textContent = friend.name || "Panda friend";
  const level = document.createElement("small");
  level.textContent = friend.level || "Baby Panda";
  identity.append(name, level);
  const reward = document.createElement("strong");
  reward.className = "friend-reward";
  reward.textContent = `+${formatNumber(friend.reward)} ✧`;
  row.append(avatar, identity, reward);
  return row;
}

function commitServerGame(rawGame) {
  const hasSocial = rawGame.friends != null && rawGame.leaderboard != null;
  state.socialDirty = !hasSocial;
  state.serverGame = {
    ...rawGame,
    friends: rawGame.friends ?? state.serverGame?.friends ?? { count: 0, bamboo_earned: 0, list: [] },
    leaderboard: rawGame.leaderboard ?? state.serverGame?.leaderboard ?? [],
  };
  saveCachedGame();
  renderCurrentGame();
}

function renderCurrentGame() {
  const els = dom();
  const game = deriveGame(state.serverGame, state.pendingOps);
  if (!game) return;
  state.game = game;
  const player = game.player;
  const pendingTaps = getPendingTapCount();
  const optimisticBamboo = getOptimisticBamboo();

  els.playerName.textContent = player.display_name;
  els.streakCount.textContent = formatNumber(player.daily_streak);
  els.profileInitial.textContent = player.avatar_emoji || "🐼";
  updateBalanceUI();
  updateLevelUI();
  els.energyRate.textContent = `+${formatNumber(player.energy_regen_per_minute)} / min`;
  updateEnergyUI();
  els.tapPowerValue.textContent = formatNumber(player.tap_power);
  els.passiveRate.textContent = `${formatNumber(player.passive_income_per_hour)} ✧`;

  const offline = state.sessionOffline || game.offline_earnings;
  els.offlineEarnings.textContent = `+${formatNumber(offline.amount)} ✧`;
  els.offlineNote.textContent = Number(offline.hours) > 0
    ? `While you were away · ${Number(offline.hours).toFixed(1)}h (max 3h)`
    : "Offline earnings are collected when you return · max 3h.";

  els.dailyDescription.textContent = player.daily_reward.available
    ? `Your ${formatNumber(player.daily_reward.streak_day)}-day streak has a little bonus waiting.`
    : "Come back each day for a bamboo bonus.";
  els.dailyButtonLabel.textContent = player.daily_reward.available ? `Claim ${formatNumber(player.daily_reward.amount)} ✧` : "Come back tomorrow";
  els.dailyButton.disabled = !player.daily_reward.available || state.pendingActions.has("daily");

  const pendingKeys = [...state.pendingActions];
  const missions = getOptimisticMissions(game.missions || [], pendingTaps);
  const missionsKey = `${JSON.stringify(missions)}|${pendingKeys.filter((k) => k.startsWith("mission:")).join(",")}`;
  if (missionsKey !== state.renderKeys.missions) {
    state.renderKeys.missions = missionsKey;
    if (missions.length) els.missionList.replaceChildren(...missions.map(createMissionCard));
    else showEmptyState(els.missionList, "No missions are available right now.");
    const completedMissions = missions.filter((mission) => mission.completed && !mission.claimed).length;
    const doneMissions = missions.filter((mission) => mission.completed || mission.claimed).length;
    els.missionCount.textContent = `${doneMissions} / ${missions.length}`;
    els.missionProgress.style.width = missions.length ? `${(doneMissions / missions.length) * 100}%` : "0%";
    els.missionSummaryText.textContent = completedMissions
      ? `${completedMissions} little ${completedMissions === 1 ? "win is" : "wins are"} ready to collect.`
      : "Your next little win is waiting.";
  }
  updateMissionBadgeUI();

  const upgrades = getOptimisticUpgrades(game.upgrades || [], optimisticBamboo);
  const upgradesKey = `${JSON.stringify(upgrades)}|${pendingKeys.filter((k) => k.startsWith("upgrade:")).join(",")}`;
  if (upgradesKey !== state.renderKeys.upgrades) {
    state.renderKeys.upgrades = upgradesKey;
    if (upgrades.length) els.upgradeList.replaceChildren(...upgrades.map(createUpgradeCard));
    else showEmptyState(els.upgradeList, "No upgrades are available right now.");
  }

  els.inviteLink.textContent = player.referral_link || "Your invite link will appear here.";
  els.copyInvite.disabled = !player.referral_link;
  const friendCount = Number(game.friends.count) || 0;
  const friendsList = Array.isArray(game.friends.list) ? game.friends.list : [];
  els.friendCount.textContent = formatNumber(friendCount);
  els.friendBonus.textContent = `${formatNumber(game.friends.bamboo_earned)} ✧`;
  const friendsKey = `${friendCount}|${JSON.stringify(friendsList)}`;
  if (friendsKey !== state.renderKeys.friends) {
    state.renderKeys.friends = friendsKey;
    els.friendsListCard.hidden = friendsList.length === 0;
    els.friendsEmpty.hidden = friendCount > 0 || friendsList.length > 0;
    if (friendsList.length) {
      els.friendsList.replaceChildren(...friendsList.map(createFriendRow));
    } else {
      els.friendsList.replaceChildren();
    }
  }

  const leaderboard = game.leaderboard || [];
  const leaderboardKey = JSON.stringify(leaderboard);
  if (leaderboardKey !== state.renderKeys.leaderboard) {
    state.renderKeys.leaderboard = leaderboardKey;
    if (leaderboard.length) els.leaderboardList.replaceChildren(...leaderboard.map(createLeaderboardRow));
    else showEmptyState(els.leaderboardList, "The grove leaderboard is waiting for its first pandas.");
  }
}

function validateGame(game) {
  if (!game || !game.player || !game.offline_earnings) {
    throw new Error("The game server returned an incomplete game state.");
  }
}

async function callBackend(action, payload = {}, { keepalive = false } = {}) {
  const telegram = window.Telegram?.WebApp;
  if (!telegram?.initData) {
    throw new Error("Open Pandazen from Telegram to connect your player account.");
  }
  const response = await fetch(state.endpointUrl, {
    method: "POST",
    keepalive,
    headers: {
      "Content-Type": "application/json",
      apikey: state.anonKey,
      Authorization: `Bearer ${state.anonKey}`,
    },
    body: JSON.stringify({
      action,
      init_data: telegram.initData,
      payload,
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (body && typeof body.error === "string") throw new Error(body.error);
    throw new Error(`Game request failed (${response.status}).`);
  }
  return body;
}

async function loadGame({ silent = false } = {}) {
  if (!state.endpointUrl || state.loading) return;
  state.loading = true;
  if (!silent) {
    showConnection("Checking in with your grove…", "Loading your latest game data.", "loading");
  }
  try {
    await flushTaps();
    const data = await enqueueBackend(() => callBackend("get_game_state"));
    validateGame(data);
    state.lastSyncAt = Date.now();
    applyOfflineSnapshot(data, true);
    commitServerGame(data);
    showConnection("Your grove is ready", "Game progress is synced with the server.", "ready");
  } catch (error) {
    console.error("Could not load Pandazen game state:", error);
    if (!silent || !state.game) {
      showConnection("Couldn’t load your grove", error.message || "Please check your connection and try again.", "error");
    }
  } finally {
    state.loading = false;
  }
}

function flushTaps({ keepalive = false } = {}) {
  if (!state.endpointUrl || state.tapQueue <= 0) return Promise.resolve();

  const batchCount = Math.min(MAX_TAP_BATCH_SIZE, state.tapQueue);
  state.tapQueue -= batchCount;
  state.tapInFlight += batchCount;

  const requestPromise = enqueueBackend(async () => {
    let settled = false;
    try {
      const data = await callBackend("tap_bamboo", { tap_count: batchCount, include_social: false }, { keepalive });
      state.tapInFlight = Math.max(0, state.tapInFlight - batchCount);
      settled = true;
      validateGame(data);
      state.lastSyncAt = Date.now();
      applyOfflineSnapshot(data, false);
      commitServerGame(data);
      showConnection("Your grove is ready", "Game progress is synced with the server.", "ready");
    } catch (error) {
      console.error("Pandazen action failed (tap_bamboo):", error);
      showConnection("That didn’t go through", error.message || "Your game data was not changed. Please try again.", "error");
      $("#tap-error").textContent = "Tap didn’t register — your bamboo is safe. Try again.";
    } finally {
      if (!settled) {
        state.tapInFlight = Math.max(0, state.tapInFlight - batchCount);
        state.tapQueue = 0;
      }
      if (state.game) updateTapUI();
      if (settled && state.tapQueue > 0 && state.tapInFlight === 0) {
        void flushTaps({ keepalive });
      }
    }
  });

  if (state.tapQueue > 0) {
    return Promise.all([requestPromise, flushTaps({ keepalive })]);
  }
  return requestPromise;
}

async function runAction(actionKey, rpcName, args, { lockKey = true } = {}) {
  if (!state.endpointUrl || (lockKey && state.pendingActions.has(actionKey))) return;
  if (lockKey) state.pendingActions.add(actionKey);
  const op = { id: state.nextOpId++, rpcName, args };
  state.pendingOps.push(op);
  renderCurrentGame();

  try {
    await flushTaps();
    const data = await enqueueBackend(() => callBackend(rpcName, args));
    validateGame(data);
    state.pendingOps = state.pendingOps.filter((item) => item.id !== op.id);
    if (lockKey) state.pendingActions.delete(actionKey);
    state.lastSyncAt = Date.now();
    applyOfflineSnapshot(data, false);
    commitServerGame(data);
    showConnection("Your grove is ready", "Game progress is synced with the server.", "ready");
  } catch (error) {
    state.pendingOps = state.pendingOps.filter((item) => item.id !== op.id);
    if (lockKey) state.pendingActions.delete(actionKey);
    console.error(`Pandazen action failed (${rpcName}):`, error);
    showConnection("That didn’t go through", error.message || "Your game data was not changed. Please try again.", "error");
    if (state.serverGame) renderCurrentGame();
  }
}

function claimMission(missionId) {
  void runAction(`mission:${missionId}`, "claim_mission", { mission_id: missionId });
}

function buyUpgrade(upgradeKey) {
  void runAction(`upgrade:${upgradeKey}`, "upgrade_game", { upgrade_key: upgradeKey }, { lockKey: false });
}

function tapPanda() {
  const els = dom();
  const button = els.tapButton;
  if (!state.game || button.disabled) return;
  if (getAvailableEnergy() < state.game.player.tap_power) {
    updateTapUI();
    return;
  }

  els.tapError.textContent = "";
  if (!reducedMotionQuery?.matches && typeof button.animate === "function") {
    if (state.tapAnimation) state.tapAnimation.cancel();
    state.tapAnimation = button.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(0.92)", offset: 0.35 },
        { transform: "scale(1)" },
      ],
      { duration: 110, easing: "ease-out" },
    );
  }
  try {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.("light");
  } catch {
    // Haptic feedback is optional outside Telegram mobile clients.
  }

  state.tapQueue += 1;
  updateTapUI();

  if (
    state.tapInFlight === 0
    || state.tapQueue >= MAX_TAP_BATCH_SIZE
    || getAvailableEnergy() < state.game.player.tap_power
  ) {
    void flushTaps();
  }
}

function claimDaily() {
  void runAction("daily", "claim_daily_reward", {});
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
  const tapButton = $("#tap-button");
  tapButton.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    state.suppressNextClick = true;
    tapPanda();
    setTimeout(() => {
      state.suppressNextClick = false;
    }, 350);
  });
  tapButton.addEventListener("click", () => {
    if (state.suppressNextClick) {
      state.suppressNextClick = false;
      return;
    }
    tapPanda();
  });
  $("#daily-button").addEventListener("click", claimDaily);
  $("#copy-invite").addEventListener("click", copyInvite);
  $("#refresh-button").addEventListener("click", () => loadGame());
  $("#retry-button").addEventListener("click", () => loadGame());
  $("#profile-button").addEventListener("click", () => setTab("home"));

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void flushTaps({ keepalive: true });
    } else if (
      document.visibilityState === "visible"
      && state.endpointUrl
      && state.game
      && !state.loading
      && Date.now() - state.lastSyncAt > AUTO_SYNC_INTERVAL_MS
    ) {
      void loadGame({ silent: true });
    }
  });
  window.addEventListener("pagehide", () => {
    void flushTaps({ keepalive: true });
  });

  setInterval(() => {
    if (state.game && document.visibilityState !== "hidden") updateEnergyUI();
  }, 1000);

  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    showEmptyState($("#mission-list"), "Connect Supabase to load your missions.");
    showEmptyState($("#upgrade-list"), "Connect Supabase to load your upgrades.");
    showEmptyState($("#leaderboard-list"), "Connect Supabase to see the grove leaderboard.");
    showConnection("Your grove is almost ready", "Add your Supabase project URL and public anon key in config.js.", "error");
    return;
  }

  try {
    state.endpointUrl = `${config.supabaseUrl.replace(/\/+$/, "")}/functions/v1/pandazen-api`;
    state.anonKey = config.supabaseAnonKey;
    const hydrated = hydrateFromCache();
    await loadGame({ silent: hydrated });
  } catch (error) {
    console.error("Could not initialize Pandazen API:", error);
    showConnection("Couldn’t connect to Supabase", "Check your project URL, anon key, and network connection.", "error");
  }
}

initialize();
