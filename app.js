const config = window.PANDAZEN_CONFIG || {};
const MAX_TAP_BATCH_SIZE = 50;
const TAP_FLUSH_DEBOUNCE_MS = 180;
const AUTO_SYNC_INTERVAL_MS = 15_000;
const CACHE_PREFIX = "pandazen:cache:v2:";
const PREFS_KEY = "pandazen:prefs:v1";
const DEMO_KEY = "pandazen:demo:v3";
const VISITED_LINKS_KEY = "pandazen:visited_links:v1";

const UPGRADE_BASE_COSTS = {
  tap_power: 100,
  max_energy: 100,
  energy_regen: 150,
  passive_income: 200,
};

const UPGRADE_ICONS = {
  tap_power: "⚡",
  max_energy: "🔋",
  energy_regen: "✨",
  passive_income: "🎋",
};

const RANKS = [
  { stage: 0, visualStage: 0, name: "Baby Panda", min: 0, icon: "🌱", color: "#34d399", perk: "Fresh sprout aura" },
  { stage: 1, visualStage: 0, name: "Dewdrop Cub", min: 150, icon: "💧", color: "#34d399", perk: "Morning mist blessing" },
  { stage: 2, visualStage: 0, name: "Sprout Seeker", min: 400, icon: "🌿", color: "#2dd4bf", perk: "Nimble bamboo paws" },
  { stage: 3, visualStage: 0, name: "Grove Explorer", min: 700, icon: "🧭", color: "#2dd4bf", perk: "Lantern pathfinder" },
  { stage: 4, visualStage: 1, name: "Bamboo Eater", min: 1_000, icon: "🎋", color: "#38bdf8", perk: "Jade scarf & bamboo snack" },
  { stage: 5, visualStage: 1, name: "Jade Nibbler", min: 2_000, icon: "💚", color: "#38bdf8", perk: "Emerald grove charm" },
  { stage: 6, visualStage: 1, name: "Dojo Initiate", min: 3_500, icon: "🏮", color: "#60a5fa", perk: "Moonlit shrine spark" },
  { stage: 7, visualStage: 1, name: "Bamboo Acolyte", min: 6_000, icon: "🎐", color: "#60a5fa", perk: "Wind chime harmony" },
  { stage: 8, visualStage: 2, name: "Kung Fu Panda", min: 10_000, icon: "🥋", color: "#f59e0b", perk: "Warrior belt & headband" },
  { stage: 9, visualStage: 2, name: "Iron Paw", min: 16_000, icon: "🐾", color: "#f59e0b", perk: "Focused strike cadence" },
  { stage: 10, visualStage: 2, name: "Shadow Striker", min: 25_000, icon: "🌙", color: "#fb923c", perk: "Crescent cloak flow" },
  { stage: 11, visualStage: 2, name: "Moonlight Monk", min: 40_000, icon: "🕯️", color: "#fb923c", perk: "Serene dojo spirit" },
  { stage: 12, visualStage: 3, name: "Zen Guardian", min: 65_000, icon: "🛡️", color: "#a855f7", perk: "Mystic barrier rune" },
  { stage: 13, visualStage: 3, name: "Panda Master", min: 100_000, icon: "✨", color: "#a855f7", perk: "Mystic robe & rune halo" },
  { stage: 14, visualStage: 3, name: "Astral Sensei", min: 160_000, icon: "🔮", color: "#c084fc", perk: "Starlight meditation" },
  { stage: 15, visualStage: 3, name: "Grand Sensei", min: 250_000, icon: "⚡", color: "#c084fc", perk: "Thunder bamboo surge" },
  { stage: 16, visualStage: 4, name: "Lotus Sovereign", min: 380_000, icon: "🪷", color: "#f472b6", perk: "Imperial lotus crest" },
  { stage: 17, visualStage: 4, name: "Celestial Sage", min: 550_000, icon: "☄️", color: "#fb7185", perk: "Nebula crown radiance" },
  { stage: 18, visualStage: 4, name: "Imperial Panda", min: 750_000, icon: "🏆", color: "#facc15", perk: "Golden sanctuary seal" },
  { stage: 19, visualStage: 4, name: "Panda King", min: 1_000_000, icon: "👑", color: "#fbbf24", perk: "Royal crown & golden scepter" },
];

const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");

const state = {
  endpointUrl: null,
  anonKey: null,
  demoMode: false,
  serverGame: null,
  game: null,
  loading: false,
  activeTab: "home",
  quickUpgradeIndex: 0,
  pendingActions: new Set(),
  pendingOps: [],
  nextOpId: 1,
  lastSyncAt: 0,
  sessionOffline: null,
  shownOfflineModal: false,
  tapQueue: 0,
  tapInFlight: 0,
  tapFlushTimer: 0,
  tapAnimation: null,
  stageRect: null,
  tapSmileTimer: 0,
  suppressNextClick: false,
  backendChain: Promise.resolve(),
  socialDirty: false,
  visitedLinks: new Set(),
  flowCount: 0,
  flowLastTapAt: 0,
  flowDecayTimer: 0,
  energySnapshot: null,
  balanceSnapshot: null,
  levelSnapshot: null,
  rankStage: null,
  badgeSnapshot: null,
  unlockedMilestoneIds: null,
  justUnlockedMilestoneId: null,
  lastUpgradedKey: null,
  audioCtx: null,
  prefs: {
    theme: "dojo",
    sound: true,
    haptics: true,
    fx: true,
  },
  renderKeys: {
    missions: null,
    missionsSummary: null,
    milestones: null,
    upgrades: null,
    evolution: null,
    friends: null,
    leaderboard: null,
    daily: null,
    quickUpgrade: null,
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
      navCenterPaw: $(".nav-center-paw"),
      connectionPanel: $("#connection-panel"),
      connectionTitle: $("#connection-title"),
      connectionMessage: $("#connection-message"),
      connectionIcon: $("#connection-icon"),
      demoButton: $("#demo-button"),
      retryButton: $("#retry-button"),
      dismissBanner: $("#dismiss-banner"),
      syncBadge: $("#sync-badge"),
      syncBadgeText: $("#sync-badge-text"),
      hudProfileBtn: $("#hud-profile-btn"),
      profilePhoto: $("#profile-photo"),
      profileInitial: $("#profile-initial"),
      playerName: $("#player-name"),
      hudLevelTag: $("#hud-level-tag"),
      hudXpFill: $("#hud-xp-fill"),
      bambooBalance: $("#bamboo-balance"),
      energyCount: $("#energy-count"),
      resourceCoinsPill: $(".resource-coins"),
      resourceEnergyPill: $(".resource-energy"),
      heroBambooBalance: $("#hero-bamboo-balance"),
      heroTapPower: $("#hero-tap-power"),
      heroPassiveRate: $("#hero-passive-rate"),
      heroRankIcon: $("#hero-rank-icon"),
      heroRankTitle: $("#hero-rank-title"),
      heroRankPct: $("#hero-rank-pct"),
      heroRankFill: $("#hero-rank-fill"),
      heroRankNext: $("#hero-rank-next"),
      heroRankRemaining: $("#hero-rank-remaining"),
      arenaQuickReward: $("#arena-quick-reward"),
      quickRewardIcon: $("#quick-reward-icon"),
      quickRewardTitle: $("#quick-reward-title"),
      quickRewardSub: $("#quick-reward-sub"),
      quickRewardBtn: $("#quick-reward-btn"),
      soundToggle: $("#sound-toggle"),
      settingsButton: $("#settings-button"),
      levelIcon: $("#level-icon"),
      playerLevel: $("#player-level"),
      refreshButton: $("#refresh-button"),
      openDailyModal: $("#open-daily-modal"),
      dailyRailBadge: $("#daily-rail-badge"),
      dailyRailMeta: $("#daily-rail-meta"),
      missionsRailBadge: $("#missions-rail-badge"),
      missionsRailMeta: $("#missions-rail-meta"),
      speechText: $("#speech-text"),
      pandaStage: $("#panda-stage"),
      floatingLayer: $("#floating-layer"),
      tapButton: $("#tap-button"),
      pandaSvg: $("#panda-svg"),
      flowPill: $("#flow-pill"),
      flowLabel: $("#flow-label"),
      energyCountdown: $("#energy-countdown"),
      energyArenaReadout: $("#energy-arena-readout"),
      energyRate: $("#energy-rate"),
      energyFill: $("#energy-fill"),
      energyTrack: $(".energy-track"),
      tapError: $("#tap-error"),
      quickUpgradeCard: $("#quick-upgrade-card"),
      quickUpTabs: $$(".quick-up-tab"),
      quickUpName: $("#quick-up-name"),
      quickUpPrev: $("#quick-up-prev"),
      quickUpNext: $("#quick-up-next"),
      quickUpLevels: $("#quick-up-levels"),
      quickUpEffect: $("#quick-up-effect"),
      quickUpBtn: $("#quick-up-btn"),
      quickUpCost: $("#quick-up-cost"),
      tapPowerValue: $("#tap-power-value"),
      passiveRate: $("#passive-rate"),
      offlineEarnings: $("#offline-earnings"),
      offlineNote: $("#offline-note"),
      shopBalance: $("#shop-balance"),
      shopAffordableCount: $("#shop-affordable-count"),
      shopTapPower: $("#shop-tap-power"),
      shopMaxEnergy: $("#shop-max-energy"),
      shopEnergyRegen: $("#shop-energy-regen"),
      shopPassiveRate: $("#shop-passive-rate"),
      upgradeList: $("#upgrade-list"),
      upgradeBadge: $("#upgrade-badge"),
      rankProgressTitle: $("#rank-progress-title"),
      rankProgressLabel: $("#rank-progress-label"),
      rankProgressFill: $("#rank-progress-fill"),
      rankProgressPct: $("#rank-progress-pct"),
      rankProgressRemaining: $("#rank-progress-remaining"),
      evolutionGrid: $("#evolution-grid"),
      missionResetTimer: $("#mission-reset-timer"),
      missionSummaryText: $("#mission-summary-text"),
      missionNextReward: $("#mission-next-reward"),
      claimAllMissions: $("#claim-all-missions"),
      missionCount: $("#mission-count"),
      missionProgress: $("#mission-progress"),
      missionList: $("#mission-list"),
      linkTasksSection: $("#link-tasks-section"),
      linkTaskList: $("#link-task-list"),
      milestoneCount: $("#milestone-count"),
      milestoneList: $("#milestone-list"),
      missionBadge: $("#mission-badge"),
      inviteLink: $("#invite-link"),
      shareInvite: $("#share-invite"),
      copyInvite: $("#copy-invite"),
      inviteFeedback: $("#invite-feedback"),
      friendCount: $("#friend-count"),
      friendBonus: $("#friend-bonus"),
      friendsListCard: $("#friends-list-card"),
      friendsList: $("#friends-list"),
      friendsEmpty: $("#friends-empty"),
      leaderboardPodium: $("#leaderboard-podium"),
      yourRankBanner: $("#your-rank-banner"),
      yourRankText: $("#your-rank-text"),
      leaderboardList: $("#leaderboard-list"),
      profileHeroAvatar: $("#profile-hero-avatar"),
      profileHeroName: $("#profile-hero-name"),
      profileHeroRank: $("#profile-hero-rank"),
      profileHeroLv: $("#profile-hero-lv"),
      streakCount: $("#streak-count"),
      profBamboo: $("#prof-bamboo"),
      profTap: $("#prof-tap"),
      profPassive: $("#prof-passive"),
      profFriends: $("#prof-friends"),
      openSettingsFromProfile: $("#open-settings-from-profile"),
      dailyModal: $("#daily-modal"),
      closeDailyModal: $("#close-daily-modal"),
      dailyDescription: $("#daily-description"),
      streakDots: $("#streak-dots"),
      dailyButton: $("#daily-button"),
      dailyButtonLabel: $("#daily-button-label"),
      profileModal: $("#profile-modal"),
      closeProfileModal: $("#close-profile-modal"),
      modalAvatar: $("#modal-avatar"),
      modalProfileTitle: $("#modal-profile-title"),
      modalRankTag: $("#modal-rank-tag"),
      prefSound: $("#pref-sound"),
      prefHaptics: $("#pref-haptics"),
      prefFx: $("#pref-fx"),
      demoResetWrap: $("#demo-reset-wrap"),
      resetDemoButton: $("#reset-demo-button"),
      offlineModal: $("#offline-modal"),
      offlineModalValue: $("#offline-modal-value"),
      offlineModalDesc: $("#offline-modal-desc"),
      closeOfflineModal: $("#close-offline-modal"),
      fxToastStack: $("#fx-toast-stack"),
    };
  }
  return cachedDom;
}

function formatNumber(value) {
  return Number.isFinite(Number(value)) ? numberFormat.format(Number(value)) : "—";
}

function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.ceil(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(rem).padStart(2, "0")}s`;
  return `${rem}s`;
}

function loadPrefs() {
  try {
    const raw = window.localStorage?.getItem(PREFS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (["dojo", "jade", "sakura"].includes(parsed.theme)) state.prefs.theme = parsed.theme;
      if (typeof parsed.sound === "boolean") state.prefs.sound = parsed.sound;
      if (typeof parsed.haptics === "boolean") state.prefs.haptics = parsed.haptics;
      if (typeof parsed.fx === "boolean") state.prefs.fx = parsed.fx;
    }
  } catch {
    // Ignore storage issues.
  }
}

function savePrefs() {
  try {
    window.localStorage?.setItem(PREFS_KEY, JSON.stringify(state.prefs));
  } catch {
    // Ignore storage issues.
  }
}

function applyPrefsToUI() {
  const els = dom();
  document.documentElement.dataset.theme = state.prefs.theme;
  const themeColors = { dojo: "#080714", jade: "#06100c", sakura: "#120813" };
  const metaTheme = $('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", themeColors[state.prefs.theme] || "#080714");

  $$("[data-theme-choice]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeChoice === state.prefs.theme);
  });

  els.prefSound.checked = state.prefs.sound;
  els.prefHaptics.checked = state.prefs.haptics;
  els.prefFx.checked = state.prefs.fx;

  els.soundToggle.setAttribute("aria-pressed", String(state.prefs.sound));
  const soundOnIcon = $(".icon-sound-on", els.soundToggle);
  const soundOffIcon = $(".icon-sound-off", els.soundToggle);
  if (soundOnIcon) {
    soundOnIcon.toggleAttribute?.("hidden", !state.prefs.sound);
    soundOnIcon.style.display = state.prefs.sound ? "block" : "none";
  }
  if (soundOffIcon) {
    soundOffIcon.toggleAttribute?.("hidden", state.prefs.sound);
    soundOffIcon.style.display = state.prefs.sound ? "none" : "block";
  }
}

function playSound(kind) {
  if (!state.prefs.sound) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!state.audioCtx) state.audioCtx = new AudioCtx();
    const ctx = state.audioCtx;
    if (ctx.state === "suspended") void ctx.resume();

    const now = ctx.currentTime;
    const playTone = (freq, startOffset, duration, type = "triangle", gainPeak = 0.08) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === "tap") {
      const pitchShift = Math.min(8, Math.floor(state.flowCount / 4)) * 22;
      playTone(390 + pitchShift, 0, 0.075, "triangle", 0.07);
    } else if (kind === "upgrade") {
      playTone(440, 0, 0.1, "sine", 0.08);
      playTone(587.3, 0.06, 0.14, "sine", 0.08);
    } else if (kind === "reward") {
      playTone(523.25, 0, 0.11, "triangle", 0.09);
      playTone(659.25, 0.07, 0.12, "triangle", 0.09);
      playTone(783.99, 0.14, 0.18, "triangle", 0.1);
    }
  } catch {
    // Web Audio is optional enhancement.
  }
}

function triggerHaptic(style = "light") {
  if (!state.prefs.haptics) return;
  try {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.(style);
  } catch {
    // Optional outside Telegram mobile.
  }
}

function triggerNotificationHaptic(type = "success") {
  if (!state.prefs.haptics) return;
  try {
    window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.(type);
  } catch {
    // Optional outside Telegram mobile.
  }
}

function pulseElement(el, className = "is-bumped", duration = 300) {
  if (!el || reducedMotionQuery?.matches) return;
  window.clearTimeout(el._pulseTimer);
  el.classList.remove(className);
  window.requestAnimationFrame(() => {
    el.classList.add(className);
    el._pulseTimer = window.setTimeout(() => el.classList.remove(className), duration);
  });
}

function showCelebrationToast(title, subtitle = "", icon = "🎁", isMilestone = false) {
  const stack = dom().fxToastStack;
  if (!stack) return;
  const toast = document.createElement("div");
  toast.className = `fx-toast${isMilestone ? " is-milestone" : ""}`;
  const iconEl = document.createElement("span");
  iconEl.className = "fx-toast-icon";
  iconEl.setAttribute("aria-hidden", "true");
  iconEl.textContent = icon || "🎁";
  const copy = document.createElement("div");
  copy.className = "fx-toast-copy";
  const strong = document.createElement("strong");
  strong.textContent = title;
  const sub = document.createElement("span");
  sub.textContent = subtitle;
  copy.append(strong, sub);
  toast.append(iconEl, copy);
  stack.append(toast);
  while (stack.childElementCount > 3) {
    stack.firstElementChild?.remove();
  }
  window.setTimeout(() => toast.remove(), 3200);
}

function spawnBurstAtElement(el, colors = ["#fde047", "#34d399", "#c084fc", "#38bdf8"]) {
  if (!state.prefs.fx || reducedMotionQuery?.matches || !el) return;
  const rect = el.getBoundingClientRect();
  if (!rect.width && !rect.height) return;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  for (let i = 0; i < 10; i += 1) {
    const p = document.createElement("span");
    p.className = "fx-burst-particle";
    const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.4;
    const dist = 36 + Math.random() * 44;
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    p.style.background = colors[i % colors.length];
    p.style.setProperty("--bx", `${Math.cos(angle) * dist}px`);
    p.style.setProperty("--by", `${Math.sin(angle) * dist}px`);
    document.body.append(p);
    window.setTimeout(() => p.remove(), 700);
  }
}

function showConnection(title, message, status = "loading", { showDemoBtn = false, dismissible = false } = {}) {
  const els = dom();
  els.connectionPanel.hidden = status === "ready";
  els.connectionPanel.dataset.status = status;
  els.connectionTitle.textContent = title;
  els.connectionMessage.textContent = message;
  els.connectionIcon.textContent = status === "error" ? "!" : status === "demo" ? "✦" : status === "ready" ? "✓" : "✧";
  els.retryButton.hidden = status !== "error";
  els.demoButton.hidden = !showDemoBtn;
  els.dismissBanner.hidden = !dismissible;

  els.syncBadge.dataset.state = status === "demo" ? "demo" : status;
  els.syncBadgeText.textContent = status === "ready"
    ? "Live"
    : status === "demo"
      ? "Demo"
      : status === "error"
        ? "Offline"
        : "Syncing";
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
  state.stageRect = null;
  els.views.forEach((view) => view.classList.toggle("active", view.id === `${tab}-view`));
  els.navItems.forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  els.navCenterPaw.classList.toggle("active", tab === "evolution");

  els.mainContent.focus({ preventScroll: true });
  if (window.scrollY > 0) window.scrollTo(0, 0);
  if (state.game) {
    renderCurrentGame();
  }
  if (!state.demoMode && (tab === "leaderboard" || tab === "friends" || tab === "profile") && state.socialDirty && state.endpointUrl && !state.loading) {
    void loadGame({ silent: true });
  }
}

function openModal(modalEl) {
  if (modalEl === dom().dailyModal && state.game?.player) {
    modalEl.hidden = false;
    renderDailyCalendar(state.game.player);
    return;
  }
  modalEl.hidden = false;
}

function closeModal(modalEl) {
  modalEl.hidden = true;
}

function enqueueBackend(task) {
  const run = state.backendChain.then(task, task);
  state.backendChain = run.catch(() => {});
  return run;
}

function getRankMeta(bamboo) {
  const value = Number(bamboo) || 0;
  let current = RANKS[0];
  let next = RANKS[1];
  for (let i = RANKS.length - 1; i >= 0; i -= 1) {
    if (value >= RANKS[i].min) {
      current = RANKS[i];
      next = RANKS[i + 1] || null;
      break;
    }
  }
  const progress = next
    ? Math.max(0, Math.min(100, ((value - current.min) / (next.min - current.min)) * 100))
    : 100;
  return { current, next, progress };
}

function getLevelName(bamboo) {
  return getRankMeta(bamboo).current.name;
}

function getPlayerLevelNumber(game) {
  const upgrades = game?.upgrades || [];
  const totalUpgradeLevels = upgrades.reduce((sum, u) => sum + (Number(u.level) || 0), 0);
  return 1 + totalUpgradeLevels;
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
  const missingEnergy = Math.max(0, player.max_energy - availableEnergy);
  const secondsToFull = player.energy_regen_per_minute > 0
    ? Math.ceil((missingEnergy / player.energy_regen_per_minute) * 60)
    : 0;

  const snap = state.energySnapshot;
  if (
    snap
    && snap.available === availableEnergy
    && snap.max === player.max_energy
    && snap.disabled === tapDisabled
    && snap.secondsToFull === secondsToFull
  ) {
    return;
  }
  state.energySnapshot = {
    available: availableEnergy,
    max: player.max_energy,
    disabled: tapDisabled,
    secondsToFull,
  };

  els.energyCount.textContent = `${formatNumber(availableEnergy)} / ${formatNumber(player.max_energy)}`;
  els.energyArenaReadout.textContent = `⚡ ${formatNumber(availableEnergy)} / ${formatNumber(player.max_energy)}`;
  const energyPercent = player.max_energy > 0
    ? Math.max(0, Math.min(100, (availableEnergy / player.max_energy) * 100))
    : 0;
  els.energyFill.style.width = `${energyPercent}%`;
  els.energyTrack.setAttribute("aria-valuenow", String(Math.round(energyPercent)));
  els.tapButton.disabled = tapDisabled;
  els.energyCountdown.textContent = missingEnergy <= 0
    ? "Fully charged ✦"
    : `Full in ${formatDuration(secondsToFull)}`;

  if (tapDisabled) {
    els.speechText.textContent = "Energy recharging — catch your breath!";
  } else if (state.flowCount === 0) {
    els.speechText.textContent = `Tap Panda for +${formatNumber(player.tap_power)} Bamboo!`;
  }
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
  const increased = state.balanceSnapshot !== null && bamboo > state.balanceSnapshot;
  els.bambooBalance.textContent = formatted;
  els.heroBambooBalance.textContent = formatted;
  els.shopBalance.textContent = formatted;
  els.profBamboo.textContent = formatted;
  if (increased) {
    pulseElement(els.heroBambooBalance, "is-popping", 260);
    pulseElement(els.resourceCoinsPill, "is-bumped", 300);
  }
}

function updateLevelUI() {
  const els = dom();
  const player = state.game?.player;
  if (!player) {
    state.levelSnapshot = null;
    return;
  }
  const bamboo = getOptimisticBamboo();
  const { current, next, progress } = getRankMeta(bamboo);
  const lvNum = getPlayerLevelNumber(state.game);
  const snapKey = `${current.stage}|${Math.round(progress)}|${lvNum}|${bamboo}`;
  if (state.levelSnapshot === snapKey) return;
  state.levelSnapshot = snapKey;

  if (state.rankStage !== null && current.stage > state.rankStage) {
    playSound("reward");
    triggerNotificationHaptic("success");
    showCelebrationToast(`Rank ${current.stage + 1} Reached: ${current.name}!`, current.perk, current.icon, true);
  }
  state.rankStage = current.stage;

  els.playerLevel.textContent = current.name;
  els.levelIcon.textContent = current.icon;
  els.hudLevelTag.textContent = `Lv. ${lvNum}`;
  els.hudXpFill.style.width = `${progress}%`;
  els.pandaSvg.dataset.stage = String(current.visualStage);
  els.modalRankTag.textContent = `${current.icon} ${current.name} · Rank ${current.stage + 1}/${RANKS.length}`;
  els.profileHeroRank.textContent = `${current.icon} ${current.name}`;
  els.profileHeroLv.textContent = `Rank ${current.stage + 1}/${RANKS.length} · Lv. ${lvNum}`;

  const pctRounded = Math.round(progress);
  els.heroRankIcon.textContent = current.icon;
  els.heroRankTitle.textContent = `Rank ${current.stage + 1}/${RANKS.length} · ${current.name}`;
  els.heroRankPct.textContent = `${pctRounded}%`;
  els.heroRankFill.style.width = `${progress}%`;

  if (next) {
    const remaining = Math.max(0, next.min - bamboo);
    els.heroRankNext.textContent = `Next: ${next.icon} ${next.name}`;
    els.heroRankRemaining.textContent = `${formatNumber(remaining)} 🎋 away`;
    els.rankProgressTitle.textContent = `Rank ${current.stage + 1}: ${current.name} → ${next.name}`;
    els.rankProgressLabel.textContent = `${formatNumber(bamboo)} / ${formatNumber(next.min)} 🪙`;
    els.rankProgressPct.textContent = `${pctRounded}% complete`;
    els.rankProgressRemaining.textContent = `${formatNumber(remaining)} 🎋 to ${next.name}`;
  } else {
    els.heroRankNext.textContent = "Highest dojo rank";
    els.heroRankRemaining.textContent = "Max Rank 👑";
    els.rankProgressTitle.textContent = `Rank ${RANKS.length}: ${current.name} (Max Evolution!)`;
    els.rankProgressLabel.textContent = `${formatNumber(bamboo)} 🪙`;
    els.rankProgressPct.textContent = "100% complete";
    els.rankProgressRemaining.textContent = "All 20 ranks mastered 👑";
  }
  els.rankProgressFill.style.width = `${progress}%`;
}

function updateMissionBadgeUI() {
  const els = dom();
  const missions = state.game?.missions;
  if (!missions) {
    state.badgeSnapshot = null;
    return;
  }
  const pendingTaps = getPendingTapCount();
  let readyCount = 0;
  for (const mission of missions) {
    if (mission.claimed) continue;
    if (mission.task_type === "link") {
      if (state.visitedLinks.has(mission.id)) readyCount += 1;
      continue;
    }
    const isTapReady = mission.id === "daily_taps"
      && (Number(mission.progress) || 0) + pendingTaps >= (Number(mission.goal) || 25);
    if (mission.completed || isTapReady) readyCount += 1;
  }
  const hidden = readyCount === 0;
  if (state.badgeSnapshot === readyCount) return;
  state.badgeSnapshot = readyCount;
  els.missionBadge.hidden = hidden;
  els.missionsRailBadge.hidden = hidden;
  els.missionsRailBadge.textContent = readyCount > 1 ? String(readyCount) : "!";
}

function updateTapUI() {
  updateEnergyUI();
  updateBalanceUI();
  updateLevelUI();
  updateMissionBadgeUI();
  renderQuickUpgrade();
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

function getMilestones(game, bamboo) {
  const player = game.player;
  const upgrades = game.upgrades || [];
  const totalLevels = upgrades.reduce((sum, u) => sum + (Number(u.level) || 0), 0);
  const friends = Number(game.friends?.count) || 0;
  return [
    {
      id: "first_upgrade",
      icon: "🛠️",
      title: "First Dojo Upgrade",
      desc: "Buy any upgrade in the shop",
      unlocked: totalLevels >= 1,
    },
    {
      id: "bamboo_1k",
      icon: "🎋",
      title: "Bamboo Eater",
      desc: "Reach 1,000 Bamboo coins",
      unlocked: bamboo >= 1_000,
    },
    {
      id: "streak_3",
      icon: "🔥",
      title: "Dedicated Monk",
      desc: "Hold a 3-day login streak",
      unlocked: (Number(player.daily_streak) || 0) >= 3,
    },
    {
      id: "passive_50",
      icon: "🌙",
      title: "Moonlight Harvest",
      desc: "Reach 50+ Bamboo/hr idle income",
      unlocked: (Number(player.passive_income_per_hour) || 0) >= 50,
    },
    {
      id: "kung_fu",
      icon: "🥋",
      title: "Kung Fu Apprentice",
      desc: "Reach 10,000 Bamboo coins",
      unlocked: bamboo >= 10_000,
    },
    {
      id: "pal_1",
      icon: "🤝",
      title: "Dojo Ally",
      desc: "Invite 1 Panda Pal",
      unlocked: friends >= 1,
    },
  ];
}

function loadVisitedLinks() {
  try {
    const raw = window.localStorage?.getItem(VISITED_LINKS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) state.visitedLinks = new Set(arr.map(String));
    }
  } catch {
    // Ignore storage issues.
  }
}

function markLinkVisited(taskId) {
  state.visitedLinks.add(String(taskId));
  try {
    window.localStorage?.setItem(VISITED_LINKS_KEY, JSON.stringify([...state.visitedLinks]));
  } catch {
    // Ignore storage issues.
  }
}

function openTaskLink(mission) {
  const url = mission.action_url;
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    const telegram = window.Telegram?.WebApp;
    if (url.startsWith("https://t.me/") && telegram?.openTelegramLink) {
      telegram.openTelegramLink(url);
    } else if (telegram?.openLink) {
      telegram.openLink(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }
  markLinkVisited(mission.id);
  state.renderKeys.missions = null;
  renderCurrentGame();
}

function createMissionCard(mission) {
  const item = document.createElement("article");
  item.className = "mission-card panel";
  const isLink = mission.task_type === "link";
  const visited = isLink && state.visitedLinks.has(mission.id);
  const complete = isLink ? visited : Boolean(mission.completed);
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
  description.textContent = mission.description || (isLink ? "Open the link and return to claim your reward." : "");
  details.append(title, description);

  if (!isLink) {
    const progressWrap = document.createElement("div");
    progressWrap.className = "mission-progress-row";
    const progressTrack = document.createElement("span");
    progressTrack.className = `mission-progress-track${complete ? " is-done" : ""}`;
    const progressFill = document.createElement("span");
    progressFill.style.width = `${progress}%`;
    progressTrack.append(progressFill);
    const progressLabel = document.createElement("span");
    progressLabel.textContent = `${formatNumber(mission.progress)} / ${formatNumber(mission.goal)} (${progress}%)`;
    progressWrap.append(progressTrack, progressLabel);
    details.append(progressWrap);

    if (!claimed) {
      const remaining = Math.max(0, (Number(mission.goal) || 0) - (Number(mission.progress) || 0));
      const distance = document.createElement("div");
      distance.className = "mission-distance-note";
      distance.innerHTML = complete
        ? `<strong>Reward ready!</strong> Claim +${formatNumber(mission.reward)} 🎋`
        : `${formatNumber(remaining)} more to earn <strong>+${formatNumber(mission.reward)} 🎋</strong>`;
      details.append(distance);
    }
  } else if (!claimed) {
    const distance = document.createElement("div");
    distance.className = "mission-distance-note";
    distance.innerHTML = visited
      ? `<strong>Reward ready!</strong> Claim +${formatNumber(mission.reward)} 🎋`
      : `Open link to unlock <strong>+${formatNumber(mission.reward)} 🎋</strong>`;
    details.append(distance);
  }

  const action = document.createElement("button");
  action.type = "button";
  if (claimed) {
    action.className = "button mission-action is-claimed";
    action.textContent = "Collected ✓";
    action.disabled = true;
  } else if (isLink && !visited) {
    action.className = "button mission-action button-primary";
    action.textContent = `Open ↗ · +${formatNumber(mission.reward)}`;
    action.addEventListener("click", () => {
      triggerHaptic("light");
      openTaskLink(mission);
    });
  } else if (complete) {
    action.className = "button mission-action button-primary";
    action.textContent = `Claim +${formatNumber(mission.reward)}`;
    action.disabled = state.pendingActions.has(`mission:${mission.id}`);
    action.addEventListener("click", () => claimMission(mission.id, action));
  } else {
    action.className = "button mission-action";
    action.textContent = `+${formatNumber(mission.reward)} 🪙`;
    action.disabled = true;
  }

  item.append(icon, details, action);
  return item;
}

function createUpgradeCard(upgrade, bamboo) {
  const item = document.createElement("article");
  const isJustUpgraded = state.lastUpgradedKey === upgrade.key;
  item.className = `upgrade-card panel${upgrade.affordable ? " is-affordable" : ""}${isJustUpgraded ? " is-upgraded" : ""}`;

  const icon = document.createElement("span");
  icon.className = "upgrade-icon";
  icon.textContent = UPGRADE_ICONS[upgrade.key] || "✧";
  icon.setAttribute("aria-hidden", "true");

  const details = document.createElement("div");
  details.className = "upgrade-details";
  const titleRow = document.createElement("div");
  titleRow.className = "upgrade-title-row";
  const title = document.createElement("h3");
  title.textContent = upgrade.name;
  const level = document.createElement("span");
  level.className = "upgrade-level";
  level.textContent = `Lv. ${formatNumber(upgrade.level)} → ${formatNumber(Number(upgrade.level) + 1)}`;
  titleRow.append(title, level);

  if (upgrade.affordable) {
    const readyTag = document.createElement("span");
    readyTag.className = "upgrade-tag-ready";
    readyTag.textContent = "Ready";
    titleRow.append(readyTag);
  }

  const description = document.createElement("p");
  description.textContent = upgrade.description;
  const effect = document.createElement("span");
  effect.className = "upgrade-effect";
  effect.textContent = upgrade.effect_label;
  details.append(titleRow, description, effect);

  if (!upgrade.affordable) {
    const needed = Math.max(0, Number(upgrade.cost) - bamboo);
    const pct = Number(upgrade.cost) > 0 ? Math.min(99, Math.floor((bamboo / Number(upgrade.cost)) * 100)) : 0;
    const note = document.createElement("div");
    note.className = "upgrade-progress-note";
    const text = document.createElement("span");
    text.textContent = `${pct}% saved · need ${formatNumber(needed)} 🎋 more`;
    const miniTrack = document.createElement("div");
    miniTrack.className = "upgrade-mini-track";
    const miniFill = document.createElement("span");
    miniFill.style.width = `${pct}%`;
    miniTrack.append(miniFill);
    note.append(text, miniTrack);
    details.append(note);
  }

  const button = document.createElement("button");
  button.className = "gold-pill-btn gold-pill-sm upgrade-buy";
  button.type = "button";
  button.textContent = `🪙 ${formatNumber(upgrade.cost)}`;
  button.disabled = !upgrade.affordable || state.pendingActions.has(`upgrade:${upgrade.key}`);
  button.setAttribute("aria-label", `Upgrade ${upgrade.name} for ${formatNumber(upgrade.cost)} bamboo`);
  button.addEventListener("click", () => buyUpgrade(upgrade.key, button));

  item.append(icon, details, button);
  return item;
}

function renderQuickUpgrade() {
  const els = dom();
  const game = state.game;
  if (!game?.upgrades?.length) return;
  const upgrades = getOptimisticUpgrades(game.upgrades, getOptimisticBamboo());
  const idx = ((state.quickUpgradeIndex % upgrades.length) + upgrades.length) % upgrades.length;
  const up = upgrades[idx];
  const pending = state.pendingActions.has(`upgrade:${up.key}`);
  const snapKey = `${idx}|${up.key}|${up.level}|${up.cost}|${up.affordable}|${pending}`;
  if (state.renderKeys.quickUpgrade === snapKey) return;
  state.renderKeys.quickUpgrade = snapKey;

  const nextLv = Number(up.level) + 1;
  els.quickUpTabs.forEach((tab, tabIdx) => {
    tab.classList.toggle("active", tabIdx === idx);
  });
  els.quickUpName.textContent = up.name;
  els.quickUpLevels.innerHTML = `Lv. ${formatNumber(up.level)} <span aria-hidden="true">→</span> <strong>Lv. ${formatNumber(nextLv)}</strong>`;
  els.quickUpEffect.textContent = up.effect_label;
  els.quickUpCost.textContent = formatNumber(up.cost);
  els.quickUpBtn.disabled = !up.affordable || pending;
  els.quickUpBtn.dataset.upgradeKey = up.key;
}

function renderEvolutionGrid(bamboo) {
  const els = dom();
  const { current } = getRankMeta(bamboo);
  const key = `${current.stage}`;
  if (state.renderKeys.evolution === key) return;
  state.renderKeys.evolution = key;

  const templateSvg = els.pandaSvg;
  const cards = RANKS.map((rank) => {
    const unlocked = bamboo >= rank.min;
    const isCurrent = rank.stage === current.stage;
    const card = document.createElement("article");
    card.className = `evo-card${isCurrent ? " is-current" : ""}${unlocked ? "" : " is-locked"}`;

    const ring = document.createElement("div");
    ring.className = "evo-ring";
    ring.style.setProperty("--evo-color", rank.color);
    const svg = templateSvg.cloneNode(true);
    svg.removeAttribute("id");
    svg.dataset.stage = String(rank.visualStage);
    ring.append(svg);

    const badge = document.createElement("span");
    badge.className = "evo-stage-badge";
    badge.textContent = `${rank.icon} Rank ${rank.stage + 1} / ${RANKS.length}`;

    const title = document.createElement("h3");
    title.textContent = rank.name;

    const threshold = document.createElement("div");
    threshold.className = "evo-threshold";
    threshold.textContent = rank.min === 0 ? "Starter Rank" : `${formatNumber(rank.min)} 🪙`;

    const status = document.createElement("div");
    status.className = "evo-status";
    status.textContent = isCurrent ? "Current Rank ✦" : unlocked ? `Unlocked · ${rank.perk}` : `Unlocks ${rank.perk}`;

    card.append(ring, badge, title, threshold, status);
    return card;
  });

  els.evolutionGrid.replaceChildren(...cards);
}

function renderDailyCalendar(player) {
  const els = dom();
  const reward = player.daily_reward || { available: false, streak_day: 1, amount: 100 };
  const activeDay = Math.min(7, Number(reward.streak_day) || 1);
  const key = `${activeDay}|${reward.available}|${player.daily_streak}|${state.pendingActions.has("daily")}`;
  if (state.renderKeys.daily === key) return;
  state.renderKeys.daily = key;

  const tiles = [];
  for (let day = 1; day <= 7; day += 1) {
    const amount = 100 + (day - 1) * 25;
    const tile = document.createElement("div");
    const isClaimed = reward.available ? day < activeDay : day <= (Number(player.daily_streak) || 0);
    const isNext = reward.available && day === activeDay;
    tile.className = `streak-day-tile${isClaimed ? " is-claimed" : ""}${isNext ? " is-next" : ""}`;
    tile.innerHTML = `<span>Day ${day}</span><strong>+${amount}</strong><span>${isClaimed ? "✓" : isNext ? "Ready" : "🪙"}</span>`;
    tiles.push(tile);
  }
  els.streakDots.replaceChildren(...tiles);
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
  name.textContent = player.is_you ? `${player.name} (You)` : player.name;
  const level = document.createElement("small");
  level.textContent = player.level;
  identity.append(name, level);
  const score = document.createElement("strong");
  score.className = "leader-score";
  score.textContent = `🪙 ${formatNumber(player.bamboo)}`;
  row.append(rank, avatar, identity, score);
  return row;
}

function renderLeaderboard(leaderboard) {
  const els = dom();
  const key = JSON.stringify(leaderboard);
  if (key === state.renderKeys.leaderboard) return;
  state.renderKeys.leaderboard = key;

  if (!leaderboard.length) {
    els.leaderboardPodium.replaceChildren();
    els.yourRankBanner.hidden = true;
    showEmptyState(els.leaderboardList, "The sanctuary leaderboard is waiting for its first pandas.");
    return;
  }

  const medals = ["🥇", "🥈", "🥉"];
  const top3 = leaderboard.slice(0, 3).map((player, idx) => {
    const card = document.createElement("article");
    card.className = `podium-card podium-${idx + 1}`;
    card.innerHTML = `<span class="podium-medal" aria-hidden="true">${medals[idx]}</span>`;
    const name = document.createElement("strong");
    name.textContent = player.is_you ? `${player.name} (You)` : player.name;
    const rank = document.createElement("small");
    rank.textContent = player.level;
    const score = document.createElement("span");
    score.className = "podium-score";
    score.textContent = `🪙 ${formatNumber(player.bamboo)}`;
    card.append(name, rank, score);
    return card;
  });
  els.leaderboardPodium.replaceChildren(...top3);

  const youIndex = leaderboard.findIndex((p) => p.is_you);
  if (youIndex >= 0) {
    const you = leaderboard[youIndex];
    els.yourRankBanner.hidden = false;
    if (youIndex === 0) {
      els.yourRankText.textContent = `#1 in the Grove · Leading the sanctuary!`;
    } else {
      const above = leaderboard[youIndex - 1];
      const gap = Math.max(1, Number(above.bamboo) - Number(you.bamboo));
      els.yourRankText.textContent = `#${you.rank ?? youIndex + 1} · ${formatNumber(gap)} 🪙 behind ${above.name}`;
    }
  } else {
    els.yourRankBanner.hidden = true;
  }

  els.leaderboardList.replaceChildren(...leaderboard.map(createLeaderboardRow));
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
  reward.textContent = `+${formatNumber(friend.reward)} 🪙`;
  row.append(avatar, identity, reward);
  return row;
}

function applyTelegramProfilePhoto() {
  const els = dom();
  const photoUrl = window.Telegram?.WebApp?.initDataUnsafe?.user?.photo_url;
  if (typeof photoUrl === "string" && photoUrl.startsWith("https://")) {
    els.profilePhoto.src = photoUrl;
    els.profilePhoto.hidden = false;
    els.profileInitial.hidden = true;

    const heroImg = document.createElement("img");
    heroImg.src = photoUrl;
    heroImg.alt = "";
    els.profileHeroAvatar.replaceChildren(heroImg);

    const modalImg = heroImg.cloneNode();
    els.modalAvatar.replaceChildren(modalImg);
  }
}

function commitServerGame(rawGame) {
  const hasSocial = rawGame.friends != null && rawGame.leaderboard != null;
  state.socialDirty = !hasSocial;
  state.serverGame = {
    ...rawGame,
    friends: rawGame.friends ?? state.serverGame?.friends ?? { count: 0, bamboo_earned: 0, list: [] },
    leaderboard: rawGame.leaderboard ?? state.serverGame?.leaderboard ?? [],
  };
  if (!state.demoMode) saveCachedGame();
  else saveDemoGame();
  renderCurrentGame();
}

function maybeShowOfflineModal(offline) {
  if (state.shownOfflineModal) return;
  if (!offline || Number(offline.amount) <= 0) return;
  state.shownOfflineModal = true;
  const els = dom();
  els.offlineModalValue.textContent = formatNumber(offline.amount);
  els.offlineModalDesc.textContent = Number(offline.hours) > 0
    ? `Harvested over ${Number(offline.hours).toFixed(1)}h while you were away (max 3h).`
    : "Harvested automatically while you were away.";
  openModal(els.offlineModal);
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
  els.profileHeroName.textContent = player.display_name;
  els.modalProfileTitle.textContent = player.display_name;
  els.streakCount.textContent = formatNumber(player.daily_streak);

  updateBalanceUI();
  updateLevelUI();
  els.energyRate.textContent = `+${formatNumber(player.energy_regen_per_minute)} / min`;
  updateEnergyUI();

  els.tapPowerValue.textContent = formatNumber(player.tap_power);
  els.heroTapPower.textContent = formatNumber(player.tap_power);
  els.passiveRate.textContent = `${formatNumber(player.passive_income_per_hour)} / hr`;
  els.heroPassiveRate.textContent = formatNumber(player.passive_income_per_hour);
  els.profTap.textContent = `+${formatNumber(player.tap_power)}`;
  els.profPassive.textContent = `${formatNumber(player.passive_income_per_hour)}/h`;
  els.shopTapPower.textContent = `+${formatNumber(player.tap_power)}`;
  els.shopMaxEnergy.textContent = formatNumber(player.max_energy);
  els.shopEnergyRegen.textContent = `+${formatNumber(player.energy_regen_per_minute)}/m`;
  els.shopPassiveRate.textContent = `${formatNumber(player.passive_income_per_hour)}/h`;

  const offline = state.sessionOffline || game.offline_earnings;
  els.offlineEarnings.textContent = `+${formatNumber(offline.amount)} 🪙`;
  els.offlineNote.textContent = Number(offline.hours) > 0
    ? `Last offline harvest: ${Number(offline.hours).toFixed(1)}h (max 3h)`
    : "Offline harvest accrues automatically (max 3h).";

  const dailyAvail = Boolean(player.daily_reward?.available);
  els.dailyRailBadge.hidden = !dailyAvail;
  els.dailyRailMeta.textContent = dailyAvail
    ? `+${formatNumber(player.daily_reward.amount)} ready`
    : `Streak ${formatNumber(player.daily_streak)}d`;
  els.dailyDescription.textContent = dailyAvail
    ? `Day ${formatNumber(player.daily_reward.streak_day)} streak bonus is ready to collect!`
    : "You already claimed today's reward. Come back tomorrow!";
  els.dailyButtonLabel.textContent = dailyAvail
    ? `Claim +${formatNumber(player.daily_reward.amount)} 🪙`
    : "Come back tomorrow";
  els.dailyButton.disabled = !dailyAvail || state.pendingActions.has("daily");
  if (!els.dailyModal.hidden) {
    renderDailyCalendar(player);
  }

  const pendingKeys = [...state.pendingActions];
  const missions = getOptimisticMissions(game.missions || [], pendingTaps);
  const visitedKey = [...state.visitedLinks].sort().join(",");
  const missionsKey = `${JSON.stringify(missions)}|${visitedKey}|${pendingKeys.filter((k) => k.startsWith("mission:")).join(",")}`;
  const isMissionsTab = state.activeTab === "missions";
  const missionsDomKey = isMissionsTab ? `${missionsKey}|dom` : null;
  if (missionsKey !== state.renderKeys.missionsSummary) {
    state.renderKeys.missionsSummary = missionsKey;
    const readyMissions = missions.filter((m) => !m.claimed && (m.task_type === "link" ? state.visitedLinks.has(m.id) : m.completed));
    const doneMissions = missions.filter((m) => m.claimed || (m.task_type === "link" ? state.visitedLinks.has(m.id) : m.completed)).length;
    els.missionCount.textContent = `${doneMissions} / ${missions.length}`;
    els.missionsRailMeta.textContent = `${doneMissions} / ${missions.length}`;
    els.missionProgress.style.width = missions.length ? `${(doneMissions / missions.length) * 100}%` : "0%";
    els.claimAllMissions.hidden = readyMissions.length < 2;
    els.missionSummaryText.textContent = readyMissions.length
      ? `${readyMissions.length} ${readyMissions.length === 1 ? "reward is" : "rewards are"} ready to claim!`
      : "Complete daily tasks to earn bonus Bamboo.";

    const unclaimedPool = missions.filter((m) => !m.claimed).reduce((sum, m) => sum + (Number(m.reward) || 0), 0);
    const nextIncomplete = missions
      .filter((m) => !m.claimed && m.task_type !== "link" && !m.completed)
      .sort((a, b) => (Number(b.progress_percent) || 0) - (Number(a.progress_percent) || 0))[0];
    if (readyMissions.length) {
      const readyTotal = readyMissions.reduce((sum, m) => sum + (Number(m.reward) || 0), 0);
      els.missionNextReward.textContent = `+${formatNumber(readyTotal)} 🎋 ready to collect right now!`;
    } else if (nextIncomplete) {
      const left = Math.max(1, (Number(nextIncomplete.goal) || 1) - (Number(nextIncomplete.progress) || 0));
      els.missionNextReward.textContent = `Closest: ${formatNumber(left)} more on "${nextIncomplete.title}" (+${formatNumber(nextIncomplete.reward)} 🎋)`;
    } else if (unclaimedPool > 0) {
      els.missionNextReward.textContent = `+${formatNumber(unclaimedPool)} 🎋 still up for grabs in tasks below.`;
    } else {
      els.missionNextReward.textContent = "All daily & social rewards collected! 🌟";
    }
  }
  if (isMissionsTab && missionsDomKey !== state.renderKeys.missions) {
    state.renderKeys.missions = missionsDomKey;
    const dailyMissions = missions.filter((m) => m.task_type !== "link");
    const linkMissions = missions.filter((m) => m.task_type === "link");

    if (dailyMissions.length) els.missionList.replaceChildren(...dailyMissions.map(createMissionCard));
    else showEmptyState(els.missionList, "No daily missions are available right now.");

    els.linkTasksSection.hidden = linkMissions.length === 0;
    if (linkMissions.length) els.linkTaskList.replaceChildren(...linkMissions.map(createMissionCard));
    else els.linkTaskList.replaceChildren();
  }
  updateMissionBadgeUI();

  // Inline ready-reward banner on Home reduces unnecessary page switching.
  const firstReadyMission = missions.find((m) => !m.claimed && (m.task_type === "link" ? state.visitedLinks.has(m.id) : m.completed));
  if (dailyAvail) {
    els.arenaQuickReward.hidden = false;
    els.quickRewardIcon.textContent = "🎁";
    els.quickRewardTitle.textContent = `Day ${formatNumber(player.daily_reward.streak_day)} Daily Gift Ready!`;
    els.quickRewardSub.textContent = `Collect +${formatNumber(player.daily_reward.amount)} 🎋 right here`;
    els.quickRewardBtn.textContent = `Claim +${formatNumber(player.daily_reward.amount)}`;
    els.quickRewardBtn.disabled = state.pendingActions.has("daily");
    els.quickRewardBtn.dataset.quickRewardType = "daily";
  } else if (firstReadyMission) {
    els.arenaQuickReward.hidden = false;
    els.quickRewardIcon.textContent = firstReadyMission.icon || "🎯";
    els.quickRewardTitle.textContent = `${firstReadyMission.title} completed!`;
    els.quickRewardSub.textContent = `Mission reward ready to collect (+${formatNumber(firstReadyMission.reward)} 🎋)`;
    els.quickRewardBtn.textContent = `Claim +${formatNumber(firstReadyMission.reward)}`;
    els.quickRewardBtn.disabled = state.pendingActions.has(`mission:${firstReadyMission.id}`);
    els.quickRewardBtn.dataset.quickRewardType = `mission:${firstReadyMission.id}`;
  } else {
    els.arenaQuickReward.hidden = true;
  }

  const milestones = getMilestones(game, optimisticBamboo);
  const unlockedSet = new Set(milestones.filter((m) => m.unlocked).map((m) => m.id));
  if (state.unlockedMilestoneIds === null) {
    state.unlockedMilestoneIds = unlockedSet;
  } else {
    for (const m of milestones) {
      if (m.unlocked && !state.unlockedMilestoneIds.has(m.id)) {
        state.unlockedMilestoneIds.add(m.id);
        state.justUnlockedMilestoneId = m.id;
        playSound("reward");
        triggerNotificationHaptic("success");
        showCelebrationToast(`Milestone Unlocked: ${m.title}`, m.desc, m.icon || "🏆", true);
      }
    }
  }
  if (isMissionsTab) {
    const milestoneKey = `${JSON.stringify(milestones)}|${state.justUnlockedMilestoneId || ""}`;
    if (milestoneKey !== state.renderKeys.milestones) {
      state.renderKeys.milestones = milestoneKey;
      const unlockedCount = milestones.filter((m) => m.unlocked).length;
      els.milestoneCount.textContent = `${unlockedCount} / ${milestones.length} UNLOCKED`;
      els.milestoneList.replaceChildren(...milestones.map((m) => {
        const card = document.createElement("article");
        const justUnlocked = state.justUnlockedMilestoneId === m.id;
        card.className = `milestone-card${m.unlocked ? " is-unlocked" : ""}${justUnlocked ? " is-just-unlocked" : ""}`;
        card.innerHTML = `<span class="milestone-icon" aria-hidden="true">${m.icon}</span><div class="milestone-copy"><strong>${m.title}</strong><small>${m.unlocked ? "Unlocked ✓" : m.desc}</small></div>`;
        return card;
      }));
    }
  }

  const upgrades = getOptimisticUpgrades(game.upgrades || [], optimisticBamboo);
  const affordableCount = upgrades.filter((u) => u.affordable).length;
  els.shopAffordableCount.textContent = `${affordableCount} affordable`;
  els.upgradeBadge.hidden = affordableCount === 0;
  if (state.activeTab === "upgrade") {
    const upgradesKey = `${JSON.stringify(upgrades)}|${optimisticBamboo}|${pendingKeys.filter((k) => k.startsWith("upgrade:")).join(",")}`;
    if (upgradesKey !== state.renderKeys.upgrades) {
      state.renderKeys.upgrades = upgradesKey;
      if (upgrades.length) {
        els.upgradeList.replaceChildren(...upgrades.map((u) => createUpgradeCard(u, optimisticBamboo)));
      } else {
        showEmptyState(els.upgradeList, "No upgrades are available right now.");
      }
    }
  }
  renderQuickUpgrade();
  if (state.activeTab === "evolution") {
    renderEvolutionGrid(optimisticBamboo);
  }

  const friendCount = Number(game.friends.count) || 0;
  els.profFriends.textContent = formatNumber(friendCount);
  if (state.activeTab === "friends") {
    els.inviteLink.textContent = player.referral_link || "Your invite link will appear here.";
    els.copyInvite.disabled = !player.referral_link;
    els.shareInvite.disabled = !player.referral_link;
    const friendsList = Array.isArray(game.friends.list) ? game.friends.list : [];
    els.friendCount.textContent = formatNumber(friendCount);
    els.friendBonus.textContent = `${formatNumber(game.friends.bamboo_earned)} 🪙`;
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
  }

  if (state.activeTab === "leaderboard") {
    renderLeaderboard(game.leaderboard || []);
  }
}

/* CACHE & DEMO MODE */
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
  if (!state.serverGame || state.demoMode) return;
  try {
    const key = getCacheKey();
    if (!key || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify({
      game: state.serverGame,
      lastSyncAt: state.lastSyncAt,
      sessionOffline: state.sessionOffline,
    }));
  } catch {
    // Ignore storage issues.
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
    showConnection("Your sanctuary is ready", "Syncing latest progress…", "ready");
    return true;
  } catch {
    return false;
  }
}

function buildUpgradeObjects(levels, bamboo) {
  const specs = [
    { key: "tap_power", name: "Tap Power", description: "Earn more bamboo with every tap.", effect_label: "+1 bamboo per tap", level: levels.tap_power },
    { key: "max_energy", name: "Max Energy", description: "Expand your stamina reservoir.", effect_label: "+250 max energy", level: levels.max_energy },
    { key: "energy_regen", name: "Zen Recharge", description: "Refill energy faster between combos.", effect_label: "+1 energy per minute", level: levels.energy_regen },
    { key: "passive_income", name: "Bamboo Breeze", description: "Harvest bamboo automatically while away.", effect_label: "+25 bamboo per hour", level: levels.passive_income },
  ];
  return specs.map((s) => {
    const cost = getUpgradeCost(s.key, s.level);
    return { ...s, cost, affordable: bamboo >= cost };
  });
}

function createDefaultDemoState() {
  const bamboo = 360;
  const levels = { tap_power: 1, max_energy: 0, energy_regen: 1, passive_income: 1 };
  return {
    player: {
      display_name: "Zen Demo Panda",
      avatar_emoji: "🐼",
      level: getLevelName(bamboo),
      bamboo,
      energy: 480,
      max_energy: 500,
      tap_power: 2,
      energy_regen_per_minute: 3,
      passive_income_per_hour: 25,
      daily_streak: 2,
      daily_reward: { available: true, streak_day: 3, amount: 150 },
      referral_code: "DEMO2026",
      referral_link: "https://t.me/PandazenBot?startapp=DEMO2026",
    },
    offline_earnings: { amount: 42, hours: 1.7 },
    missions: [
      { id: "daily_taps", title: "Wake up the panda", description: "Tap your panda 25 times today.", icon: "⚡", task_type: "daily_metric", progress: 8, goal: 25, progress_percent: 32, reward: 50, completed: false, claimed: false },
      { id: "daily_upgrade", title: "A little glow-up", description: "Pick up one dojo upgrade today.", icon: "↑", task_type: "daily_metric", progress: 0, goal: 1, progress_percent: 0, reward: 75, completed: false, claimed: false },
      { id: "daily_invite", title: "Panda pals", description: "Invite a friend to join your grove.", icon: "♡", task_type: "daily_metric", progress: 0, goal: 1, progress_percent: 0, reward: 100, completed: false, claimed: false },
      { id: "task_tg_chan", title: "Join Pandazen Announcements", description: "Open our Telegram channel to claim bonus bamboo.", icon: "📢", task_type: "link", action_url: "https://t.me/PandazenBot", progress: 0, goal: 1, progress_percent: 0, reward: 250, completed: true, claimed: false },
    ],
    upgrades: buildUpgradeObjects(levels, bamboo),
    friends: {
      count: 1,
      bamboo_earned: 100,
      list: [{ name: "Mochi", level: "Bamboo Eater", reward: 100 }],
    },
    leaderboard: [
      { rank: 1, name: "Master Bao", level: getLevelName(1_240_500), bamboo: 1_240_500, avatar_emoji: "🐼", is_you: false },
      { rank: 2, name: "Luna Bamboo", level: getLevelName(218_900), bamboo: 218_900, avatar_emoji: "🐼", is_you: false },
      { rank: 3, name: "Kuro Dojo", level: getLevelName(42_150), bamboo: 42_150, avatar_emoji: "🐼", is_you: false },
      { rank: 4, name: "Zen Demo Panda", level: getLevelName(bamboo), bamboo, avatar_emoji: "🐼", is_you: true },
    ],
  };
}

function loadDemoGame() {
  try {
    const raw = window.localStorage?.getItem(DEMO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.player) return parsed;
    }
  } catch {
    // Ignore parse errors.
  }
  return createDefaultDemoState();
}

function saveDemoGame() {
  if (!state.demoMode || !state.serverGame) return;
  try {
    window.localStorage?.setItem(DEMO_KEY, JSON.stringify(state.serverGame));
  } catch {
    // Ignore storage issues.
  }
}

function runDemoAction(action, payload = {}) {
  const cur = structuredClone(state.serverGame || loadDemoGame());
  cur.offline_earnings = { amount: 0, hours: 0 };
  const p = cur.player;
  const elapsedMin = state.lastSyncAt > 0 ? Math.max(0, (Date.now() - state.lastSyncAt) / 60_000) : 0;
  p.energy = Math.min(p.max_energy, Math.floor(p.energy + elapsedMin * p.energy_regen_per_minute));

  if (action === "tap_bamboo") {
    const count = Math.min(Number(payload.tap_count) || 1, Math.floor(p.energy / p.tap_power));
    if (count <= 0) throw new Error("Not enough energy to tap");
    p.bamboo += count * p.tap_power;
    p.energy -= count * p.tap_power;
    const tapMission = cur.missions.find((m) => m.id === "daily_taps");
    if (tapMission) {
      tapMission.progress = Math.min(tapMission.goal, tapMission.progress + count);
      tapMission.progress_percent = Math.floor((tapMission.progress / tapMission.goal) * 100);
      tapMission.completed = tapMission.progress >= tapMission.goal;
    }
  } else if (action === "upgrade_game") {
    const up = cur.upgrades.find((u) => u.key === payload.upgrade_key);
    if (!up) throw new Error("Unknown upgrade");
    if (p.bamboo < up.cost) throw new Error("Not enough bamboo for this upgrade");
    p.bamboo -= up.cost;
    up.level += 1;
    if (up.key === "tap_power") p.tap_power += 1;
    if (up.key === "max_energy") p.max_energy += 250;
    if (up.key === "energy_regen") p.energy_regen_per_minute += 1;
    if (up.key === "passive_income") p.passive_income_per_hour += 25;
    const upMission = cur.missions.find((m) => m.id === "daily_upgrade");
    if (upMission) {
      upMission.progress = 1;
      upMission.progress_percent = 100;
      upMission.completed = true;
    }
  } else if (action === "claim_mission") {
    const m = cur.missions.find((item) => item.id === payload.mission_id);
    if (!m || !m.completed || m.claimed) throw new Error("Mission reward unavailable");
    m.claimed = true;
    p.bamboo += m.reward;
  } else if (action === "claim_daily_reward") {
    if (!p.daily_reward?.available) throw new Error("Today's daily gift has already been collected");
    p.bamboo += p.daily_reward.amount;
    p.daily_streak = p.daily_reward.streak_day;
    p.daily_reward = { ...p.daily_reward, available: false };
  }

  p.level = getLevelName(p.bamboo);
  cur.upgrades = cur.upgrades.map((u) => {
    const cost = getUpgradeCost(u.key, u.level);
    return { ...u, cost, affordable: p.bamboo >= cost };
  });
  cur.leaderboard = cur.leaderboard
    .map((entry) => (entry.is_you ? { ...entry, bamboo: p.bamboo, level: p.level } : entry))
    .sort((a, b) => b.bamboo - a.bamboo)
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

  return cur;
}

function enableDemoMode() {
  const els = dom();
  state.demoMode = true;
  state.lastSyncAt = Date.now();
  const demoGame = loadDemoGame();
  state.sessionOffline = { ...demoGame.offline_earnings };
  commitServerGame(demoGame);
  els.demoResetWrap.hidden = false;
  showConnection(
    "Interactive Demo Mode",
    "Previewing locally in browser. Open Pandazen in Telegram to sync your real cloud account.",
    "demo",
    { dismissible: true },
  );
}

/* BACKEND & GAME ACTIONS */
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

function validateGame(game) {
  if (!game || !game.player || !game.offline_earnings) {
    throw new Error("The game server returned an incomplete game state.");
  }
}

async function callBackend(action, payload = {}, { keepalive = false } = {}) {
  if (state.demoMode) {
    return runDemoAction(action, payload);
  }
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
  if (state.demoMode) {
    enableDemoMode();
    return;
  }
  if (!state.endpointUrl || state.loading) return;
  state.loading = true;
  if (!silent) {
    showConnection("Checking in with your sanctuary…", "Loading your latest game data.", "loading");
  }
  try {
    await flushTaps();
    const includeSocial = state.activeTab === "friends" || state.activeTab === "leaderboard" || state.activeTab === "profile";
    const data = await enqueueBackend(() => callBackend("get_game_state", { include_social: includeSocial }));
    validateGame(data);
    state.lastSyncAt = Date.now();
    applyOfflineSnapshot(data, true);
    commitServerGame(data);
    maybeShowOfflineModal(data.offline_earnings);
    showConnection("Sanctuary synced", "Connected to Telegram cloud save.", "ready");
  } catch (error) {
    console.error("Could not load Pandazen game state:", error);
    const hasInitData = Boolean(window.Telegram?.WebApp?.initData);
    if (!hasInitData && !state.game) {
      enableDemoMode();
      return;
    }
    if (!silent || !state.game) {
      showConnection(
        "Couldn’t load your sanctuary",
        error.message || "Please check your connection and try again.",
        "error",
        { showDemoBtn: !hasInitData },
      );
    }
  } finally {
    state.loading = false;
  }
}

function flushTaps({ keepalive = false } = {}) {
  if (state.tapFlushTimer) {
    window.clearTimeout(state.tapFlushTimer);
    state.tapFlushTimer = 0;
  }
  if ((!state.endpointUrl && !state.demoMode) || state.tapQueue <= 0) return Promise.resolve();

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
      if (!state.demoMode) showConnection("Sanctuary synced", "Connected.", "ready");
    } catch (error) {
      console.error("Pandazen action failed (tap_bamboo):", error);
      if (!state.demoMode) {
        showConnection("Sync interrupted", error.message || "Your bamboo is safe. Try again.", "error");
      }
      dom().tapError.textContent = "Tap didn’t register — your bamboo is safe. Try again.";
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

async function runAction(
  actionKey,
  rpcName,
  args,
  { lockKey = true, sound = null, triggerEl = null, onSuccess = null } = {},
) {
  if ((!state.endpointUrl && !state.demoMode) || (lockKey && state.pendingActions.has(actionKey))) return;
  if (lockKey) state.pendingActions.add(actionKey);
  const op = { id: state.nextOpId++, rpcName, args };
  state.pendingOps.push(op);
  renderCurrentGame();

  try {
    await flushTaps();
    const includeSocial = state.activeTab === "friends" || state.activeTab === "leaderboard" || state.activeTab === "profile";
    const data = await enqueueBackend(() => callBackend(rpcName, { include_social: includeSocial, ...args }));
    validateGame(data);
    state.pendingOps = state.pendingOps.filter((item) => item.id !== op.id);
    if (lockKey) state.pendingActions.delete(actionKey);
    state.lastSyncAt = Date.now();
    applyOfflineSnapshot(data, false);
    if (onSuccess) onSuccess(data, triggerEl);
    commitServerGame(data);
    if (sound) playSound(sound);
    if (rpcName === "claim_mission" || rpcName === "claim_daily_reward") {
      triggerNotificationHaptic("success");
    } else {
      triggerHaptic("medium");
    }
    if (!state.demoMode) showConnection("Sanctuary synced", "Connected.", "ready");
  } catch (error) {
    state.pendingOps = state.pendingOps.filter((item) => item.id !== op.id);
    if (lockKey) state.pendingActions.delete(actionKey);
    console.error(`Pandazen action failed (${rpcName}):`, error);
    showConnection("Action didn’t go through", error.message || "Please try again.", "error", { dismissible: true });
    if (state.serverGame) renderCurrentGame();
  }
}

function claimMission(missionId, triggerEl = null) {
  const target = state.game?.missions?.find((m) => m.id === missionId);
  const reward = Number(target?.reward) || 0;
  const title = target?.title || "Mission";
  if (triggerEl) spawnBurstAtElement(triggerEl);
  void runAction(`mission:${missionId}`, "claim_mission", { mission_id: missionId }, {
    sound: "reward",
    triggerEl,
    onSuccess: () => {
      showCelebrationToast(`+${formatNumber(reward)} 🎋 Claimed!`, title, target?.icon || "🎯");
    },
  });
}

function claimAllReadyMissions() {
  const missions = getOptimisticMissions(state.game?.missions || [], getPendingTapCount());
  for (const m of missions) {
    const ready = !m.claimed && (m.task_type === "link" ? state.visitedLinks.has(m.id) : m.completed);
    if (ready) claimMission(m.id, dom().claimAllMissions);
  }
}

function buyUpgrade(upgradeKey, triggerEl = null) {
  const target = state.game?.upgrades?.find((u) => u.key === upgradeKey);
  state.lastUpgradedKey = upgradeKey;
  if (triggerEl) spawnBurstAtElement(triggerEl, ["#34d399", "#38bdf8", "#fde047"]);
  pulseElement(dom().quickUpgradeCard, "is-upgraded", 550);
  void runAction(`upgrade:${upgradeKey}`, "upgrade_game", { upgrade_key: upgradeKey }, {
    lockKey: false,
    sound: "upgrade",
    triggerEl,
    onSuccess: (data) => {
      const updated = data?.upgrades?.find((u) => u.key === upgradeKey);
      const lv = updated ? `Lv. ${formatNumber(updated.level)}` : "";
      showCelebrationToast(`${target?.name || "Upgrade"} ${lv}`, target?.effect_label || "Dojo power increased!", UPGRADE_ICONS[upgradeKey] || "⚡");
      window.setTimeout(() => {
        if (state.lastUpgradedKey === upgradeKey) state.lastUpgradedKey = null;
      }, 650);
    },
  });
}

function claimDaily(triggerEl = dom().dailyButton) {
  const amount = Number(state.game?.player?.daily_reward?.amount) || 100;
  const day = Number(state.game?.player?.daily_reward?.streak_day) || 1;
  if (triggerEl) spawnBurstAtElement(triggerEl);
  void runAction("daily", "claim_daily_reward", {}, {
    sound: "reward",
    triggerEl,
    onSuccess: () => {
      showCelebrationToast(`+${formatNumber(amount)} 🎋 Daily Bonus!`, `Day ${formatNumber(day)} streak collected`, "🎁");
    },
  });
}

/* TAP INTERACTION & VISUAL FX */
function updateFlowUI() {
  const els = dom();
  let tier = 0;
  let label = "Calm paws";
  if (state.flowCount >= 24) {
    tier = 3;
    label = `Bamboo Storm · ${state.flowCount}x`;
  } else if (state.flowCount >= 12) {
    tier = 2;
    label = `Zen Rush · ${state.flowCount}x`;
  } else if (state.flowCount >= 4) {
    tier = 1;
    label = `In Flow · ${state.flowCount}x`;
  }
  els.flowPill.dataset.tier = String(tier);
  els.flowLabel.textContent = label;

  if (state.game?.player && getAvailableEnergy() >= state.game.player.tap_power) {
    if (tier === 3) els.speechText.textContent = "Unstoppable Panda energy! ⚡";
    else if (tier === 2) els.speechText.textContent = "Keep that rhythm going! ✨";
    else if (tier === 1) els.speechText.textContent = `Nice flow! +${formatNumber(state.game.player.tap_power)} per tap`;
    else els.speechText.textContent = `Tap Panda for +${formatNumber(state.game.player.tap_power)} Bamboo!`;
  }
}

function bumpTapFlow() {
  const now = Date.now();
  if (now - state.flowLastTapAt > 1400) state.flowCount = 0;
  state.flowCount += 1;
  state.flowLastTapAt = now;
  updateFlowUI();
  window.clearTimeout(state.flowDecayTimer);
  state.flowDecayTimer = window.setTimeout(() => {
    state.flowCount = 0;
    updateFlowUI();
  }, 1500);
}

function spawnTapFeedback(clientX, clientY, amount) {
  if (!state.prefs.fx || reducedMotionQuery?.matches) return;
  const els = dom();
  const rect = state.stageRect || (state.stageRect = els.pandaStage.getBoundingClientRect());
  const x = Number.isFinite(clientX) && clientX > 0 ? clientX - rect.left : rect.width / 2;
  const y = Number.isFinite(clientY) && clientY > 0 ? clientY - rect.top : rect.height * 0.42;

  const popup = document.createElement("span");
  popup.className = `floating-popup${state.flowCount >= 12 ? " is-combo" : ""}`;
  popup.textContent = `+${formatNumber(amount)} 🎋`;
  popup.style.left = `${x + (Math.random() * 26 - 13)}px`;
  popup.style.top = `${y - 12}px`;
  popup.style.setProperty("--drift", `${Math.round(Math.random() * 34 - 17)}px`);
  els.floatingLayer.append(popup);
  window.setTimeout(() => popup.remove(), 780);

  for (let i = 0; i < 2; i += 1) {
    const spark = document.createElement("span");
    spark.className = "tap-spark";
    const angle = Math.PI * i + Math.random() * 1.4;
    const dist = 28 + Math.random() * 24;
    spark.style.left = `${x}px`;
    spark.style.top = `${y}px`;
    spark.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    spark.style.setProperty("--dy", `${Math.sin(angle) * dist}px`);
    els.floatingLayer.append(spark);
    window.setTimeout(() => spark.remove(), 560);
  }

  while (els.floatingLayer.childElementCount > 18) {
    els.floatingLayer.firstElementChild?.remove();
  }
}

function tapPanda(clientX, clientY) {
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
        { transform: "scale(0.93)", offset: 0.35 },
        { transform: "scale(1)" },
      ],
      { duration: 110, easing: "ease-out" },
    );
  }
  button.classList.add("is-tapped");
  window.clearTimeout(state.tapSmileTimer);
  state.tapSmileTimer = window.setTimeout(() => button.classList.remove("is-tapped"), 140);

  bumpTapFlow();
  playSound("tap");
  triggerHaptic("light");
  spawnTapFeedback(clientX, clientY, state.game.player.tap_power);

  state.tapQueue += 1;
  updateTapUI();

  if (
    state.tapQueue >= MAX_TAP_BATCH_SIZE
    || getAvailableEnergy() < state.game.player.tap_power
  ) {
    void flushTaps();
  } else {
    window.clearTimeout(state.tapFlushTimer);
    state.tapFlushTimer = window.setTimeout(() => {
      state.tapFlushTimer = 0;
      void flushTaps();
    }, TAP_FLUSH_DEBOUNCE_MS);
  }
}

function updateResetCountdown() {
  const now = new Date();
  const nextUtcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  const secondsLeft = Math.max(0, Math.floor((nextUtcMidnight - now.getTime()) / 1000));
  const hrs = Math.floor(secondsLeft / 3600);
  const mins = Math.floor((secondsLeft % 3600) / 60);
  dom().missionResetTimer.textContent = `Resets in ${hrs}h ${String(mins).padStart(2, "0")}m`;
}

async function copyInvite() {
  const link = state.game?.player?.referral_link;
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    dom().inviteFeedback.textContent = "Invite link copied — go earn +100 🪙 each!";
  } catch (error) {
    console.error("Could not copy invite link:", error);
    dom().inviteFeedback.textContent = "Select and copy your invite link above.";
  }
}

async function shareInvite() {
  const link = state.game?.player?.referral_link;
  if (!link) return;
  const text = "Join me in Pandazen and start with +100 Bamboo bonus!";
  const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  const telegram = window.Telegram?.WebApp;
  if (telegram?.openTelegramLink) {
    telegram.openTelegramLink(telegramShareUrl);
    return;
  }
  if (navigator.share) {
    try {
      await navigator.share({ title: "Pandazen", text, url: link });
      return;
    } catch {
      // User cancelled or unsupported.
    }
  }
  window.open(telegramShareUrl, "_blank", "noopener,noreferrer");
}

async function initialize() {
  const fontLink = document.getElementById("google-fonts-css");
  if (fontLink) {
    if (fontLink.sheet) fontLink.media = "all";
    else fontLink.addEventListener("load", () => { fontLink.media = "all"; }, { once: true });
  }
  loadPrefs();
  loadVisitedLinks();
  applyPrefsToUI();

  const telegram = window.Telegram?.WebApp;
  if (telegram) {
    telegram.ready();
    telegram.expand();
    if (telegram.themeParams?.bg_color) {
      document.documentElement.style.setProperty("--telegram-bg", telegram.themeParams.bg_color);
    }
  }
  applyTelegramProfilePhoto();

  const els = dom();
  $$(".nav-item, .nav-center-paw").forEach((button) => {
    button.addEventListener("click", () => {
      triggerHaptic("light");
      setTab(button.dataset.tab);
    });
  });
  $$("[data-tab-link]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      triggerHaptic("light");
      setTab(button.dataset.tabLink);
    });
  });

  els.tapButton.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    state.suppressNextClick = true;
    tapPanda(event.clientX, event.clientY);
    window.setTimeout(() => {
      state.suppressNextClick = false;
    }, 350);
  });
  els.tapButton.addEventListener("click", () => {
    if (state.suppressNextClick) {
      state.suppressNextClick = false;
      return;
    }
    tapPanda();
  });

  els.quickUpTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      triggerHaptic("light");
      state.quickUpgradeIndex = Number(tab.dataset.quickIdx) || 0;
      renderQuickUpgrade();
    });
  });
  els.quickUpPrev.addEventListener("click", () => {
    triggerHaptic("light");
    state.quickUpgradeIndex -= 1;
    renderQuickUpgrade();
  });
  els.quickUpNext.addEventListener("click", () => {
    triggerHaptic("light");
    state.quickUpgradeIndex += 1;
    renderQuickUpgrade();
  });
  els.quickUpBtn.addEventListener("click", () => {
    const key = els.quickUpBtn.dataset.upgradeKey;
    if (key) buyUpgrade(key, els.quickUpBtn);
  });
  els.quickRewardBtn.addEventListener("click", () => {
    const rewardType = els.quickRewardBtn.dataset.quickRewardType || "";
    if (rewardType === "daily") {
      claimDaily(els.quickRewardBtn);
    } else if (rewardType.startsWith("mission:")) {
      claimMission(rewardType.slice(8), els.quickRewardBtn);
    }
  });

  els.soundToggle.addEventListener("click", () => {
    state.prefs.sound = !state.prefs.sound;
    savePrefs();
    applyPrefsToUI();
  });

  els.hudProfileBtn.addEventListener("click", () => setTab("profile"));
  els.settingsButton.addEventListener("click", () => openModal(els.profileModal));
  els.openSettingsFromProfile.addEventListener("click", () => openModal(els.profileModal));
  els.closeProfileModal.addEventListener("click", () => closeModal(els.profileModal));

  els.openDailyModal.addEventListener("click", () => openModal(els.dailyModal));
  els.closeDailyModal.addEventListener("click", () => closeModal(els.dailyModal));
  els.closeOfflineModal.addEventListener("click", () => closeModal(els.offlineModal));

  [els.dailyModal, els.profileModal, els.offlineModal].forEach((backdrop) => {
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closeModal(backdrop);
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      [els.dailyModal, els.profileModal, els.offlineModal].forEach(closeModal);
    }
  });

  $$("[data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.prefs.theme = btn.dataset.themeChoice;
      savePrefs();
      applyPrefsToUI();
    });
  });

  els.prefSound.addEventListener("change", () => {
    state.prefs.sound = els.prefSound.checked;
    savePrefs();
    applyPrefsToUI();
  });
  els.prefHaptics.addEventListener("change", () => {
    state.prefs.haptics = els.prefHaptics.checked;
    savePrefs();
  });
  els.prefFx.addEventListener("change", () => {
    state.prefs.fx = els.prefFx.checked;
    savePrefs();
  });

  els.resetDemoButton.addEventListener("click", () => {
    try {
      window.localStorage?.removeItem(DEMO_KEY);
      window.localStorage?.removeItem(VISITED_LINKS_KEY);
    } catch {
      // Ignore.
    }
    state.visitedLinks.clear();
    state.pendingOps = [];
    state.tapQueue = 0;
    window.clearTimeout(state.tapFlushTimer);
    state.tapFlushTimer = 0;
    state.unlockedMilestoneIds = null;
    state.justUnlockedMilestoneId = null;
    state.rankStage = null;
    state.lastUpgradedKey = null;
    enableDemoMode();
    closeModal(els.profileModal);
  });

  els.dailyButton.addEventListener("click", () => claimDaily(els.dailyButton));
  els.claimAllMissions.addEventListener("click", claimAllReadyMissions);
  els.copyInvite.addEventListener("click", copyInvite);
  els.shareInvite.addEventListener("click", shareInvite);
  els.refreshButton.addEventListener("click", () => loadGame());
  els.retryButton.addEventListener("click", () => loadGame());
  els.demoButton.addEventListener("click", enableDemoMode);
  els.dismissBanner.addEventListener("click", () => {
    els.connectionPanel.hidden = true;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void flushTaps({ keepalive: true });
    } else if (
      document.visibilityState === "visible"
      && !state.demoMode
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
  window.addEventListener("resize", () => {
    state.stageRect = null;
  }, { passive: true });

  updateResetCountdown();
  window.setInterval(() => {
    if (state.game && document.visibilityState !== "hidden") {
      updateEnergyUI();
    }
    updateResetCountdown();
  }, 1000);

  if (!telegram?.initData) {
    enableDemoMode();
    return;
  }

  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    showEmptyState(els.missionList, "Connect Supabase to load your missions.");
    showEmptyState(els.upgradeList, "Connect Supabase to load your upgrades.");
    showEmptyState(els.leaderboardList, "Connect Supabase to see the leaderboard.");
    showConnection(
      "Sanctuary config missing",
      "Add your Supabase project URL and public anon key in config.js.",
      "error",
      { showDemoBtn: true },
    );
    return;
  }

  try {
    state.endpointUrl = `${config.supabaseUrl.replace(/\/+$/, "")}/functions/v1/pandazen-api`;
    state.anonKey = config.supabaseAnonKey;
    const hydrated = hydrateFromCache();
    await loadGame({ silent: hydrated });
  } catch (error) {
    console.error("Could not initialize Pandazen API:", error);
    showConnection(
      "Couldn’t connect to Supabase",
      "Check your project URL, anon key, and network connection.",
      "error",
      { showDemoBtn: true },
    );
  }
}

initialize();
