    (function () {
      "use strict";

      /* =========================================================
1. 常數與安全儲存封裝（無痕模式自動降級）
         ========================================================= */
      const STORAGE_KEY = "quiet_pomodoro_v2_state";
      const PROFILE_ID_KEY = "quiet_pomodoro_profile_id";
      const HOST_SESSION_KEY = "quiet_pomodoro_host_room_session";
      const RING_CIRCUMFERENCE = 2 * Math.PI * 106; // ~666.02
      const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
      const SWITCH_GUARD_MSG = "目前尚有進行中的計時，確定要放棄本次進度並切換嗎？";
      const THOUGHT_MAX_LEN = 60;
      const MAX_FLOW_RECORD_SEC = 4 * 3600;
      const MAX_DAILY_LEDGER_SEC = 86400;
      const TIMEMARK_MAX_LEN = 1024;
      const MAX_FUTURE_TS_SKEW_MS = 5 * 60 * 1000;
      const RESERVED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]);

      const THEME_BASE_COLORS = {
        glass: "#e8eff7",
        paper: "#f2e6d4",
        midnight: "#0f172a",
        matcha: "#dcebe0"
      };

      const MODE_CONFIGS = {
        light: { label: "微光初啟", focus: 25, break: 5 },
        deep: { label: "深潛沉思", focus: 50, break: 12 },
        custom: { label: "自訂時長", focus: 25, break: 5 }
      };

      const PAUSE_REASONS = {
        focus: ["潤喉小憩", "片刻插曲", "理緒沉澱"],
        break: ["起身走動", "訊息輕覆", "瑣事小駐"]
      };

      const BREAK_GUIDES = [
        "遠眺六公尺外，放鬆雙眼",
        "起身轉動肩頸，舒展筋骨",
        "小口啜飲溫水，清澈身心",
        "深呼吸四秒，緩緩吐氣"
      ];

      const SafeStorage = (() => {
        let memoryFallback = {};
        let canUseLocal = false;
        try {
          const testKey = "__qp_test__";
          window.localStorage.setItem(testKey, "1");
          window.localStorage.removeItem(testKey);
          canUseLocal = true;
        } catch (e) {
          canUseLocal = false;
        }
        return {
          get(key) {
            try {
              return canUseLocal ? window.localStorage.getItem(key) : (memoryFallback[key] || null);
            } catch (e) {
              return memoryFallback[key] || null;
            }
          },
          set(key, val) {
            memoryFallback[key] = val;
            if (canUseLocal) {
              try {
                window.localStorage.setItem(key, val);
              } catch (e) {
                // Quota or privacy fallback silently handled
              }
            }
          },
          clear(key) {
            delete memoryFallback[key];
            if (canUseLocal) {
              try {
                window.localStorage.removeItem(key);
              } catch (e) {
                // Ignore
              }
            }
          }
        };
      })();

      const SafeSessionStorage = (() => {
        let memoryFallback = {};
        let canUseSession = false;
        try {
          const testKey = "__qp_stest__";
          window.sessionStorage.setItem(testKey, "1");
          window.sessionStorage.removeItem(testKey);
          canUseSession = true;
        } catch (e) {
          canUseSession = false;
        }
        return {
          get(key) {
            try {
              return canUseSession ? window.sessionStorage.getItem(key) : (memoryFallback[key] || null);
            } catch (e) {
              return memoryFallback[key] || null;
            }
          },
          set(key, val) {
            memoryFallback[key] = val;
            if (canUseSession) {
              try {
                window.sessionStorage.setItem(key, val);
              } catch (e) {
                // Ignore
              }
            }
          },
          clear(key) {
            delete memoryFallback[key];
            if (canUseSession) {
              try {
                window.sessionStorage.removeItem(key);
              } catch (e) {
                // Ignore
              }
            }
          }
        };
      })();

      /* =========================================================
2. 日期、剪貼簿與時間格式化工具
         ========================================================= */
      function pad2(num) {
        return String(num).padStart(2, "0");
      }

      function getDateStr(dateObj) {
        const d = dateObj || new Date();
        return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
      }

      function isValidDateStr(dateStr) {
        if (typeof dateStr !== "string" || !/^\d{4}\/\d{2}\/\d{2}$/.test(dateStr)) return false;
        const parts = dateStr.split("/").map(Number);
        const [y, m, day] = parts;
        const d = new Date(y, m - 1, day);
        return d.getFullYear() === y && d.getMonth() === m - 1 && d.getDate() === day;
      }

      function sanitizeDisplayText(rawStr, maxLen) {
        const cleaned = String(rawStr == null ? "" : rawStr)
          .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, "")
          .trim();
        return typeof maxLen === "number" && maxLen > 0 ? cleaned.slice(0, maxLen) : cleaned;
      }

      function isSafeProfileId(idStr) {
        return typeof idStr === "string" && /^[a-zA-Z0-9_-]{4,32}$/.test(idStr) && !RESERVED_OBJECT_KEYS.has(idStr);
      }

      function formatFullDateWithWeekday(dateStr) {
        const parts = dateStr.split("/").map(Number);
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        return `${dateStr}（星期${WEEKDAYS_ZH[d.getDay()]}）`;
      }

      function formatClock(totalSeconds) {
        const safe = Math.max(0, Math.floor(totalSeconds));
        const hours = Math.floor(safe / 3600);
        const mins = Math.floor((safe % 3600) / 60);
        const secs = safe % 60;
        if (hours > 0) {
          return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
        }
        return `${pad2(mins)}:${pad2(secs)}`;
      }

      function formatDurationZh(totalMinutes) {
        const m = Math.max(0, Math.floor(totalMinutes));
        const h = Math.floor(m / 60);
        const rem = m % 60;
        if (h > 0 && rem > 0) return `${h} 小時 ${rem} 分`;
        if (h > 0) return `${h} 小時`;
        return `${rem} 分鐘`;
      }

      function generateProfileId() {
        const chars = "abcdefghjkmnpqrstuvwxyz23456789";
        let id = "usr_";
        for (let i = 0; i < 8; i++) {
          id += chars[Math.floor(Math.random() * chars.length)];
        }
        return id;
      }

      function getOrCreatePermanentProfileId() {
        const saved = SafeStorage.get(PROFILE_ID_KEY);
        if (saved && /^[a-zA-Z0-9_-]{6,32}$/.test(saved)) {
          return saved;
        }
        const created = generateProfileId();
        SafeStorage.set(PROFILE_ID_KEY, created);
        return created;
      }

      function generateDefaultNickname() {
        const num = Math.floor(100 + Math.random() * 900);
        return `靜室旅人 #${num}`;
      }

      function generateUserId() {
        return getOrCreatePermanentProfileId();
      }

      function generateRoomCode() {
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        let code = "";
        for (let i = 0; i < 6; i++) {
          code += chars[Math.floor(Math.random() * chars.length)];
        }
        return code;
      }

      function getMonthWeekRange(dateStr) {
        const [y, m, day] = dateStr.split("/").map(Number);
        const d = new Date(y, m - 1, day);
        const dow = (d.getDay() + 6) % 7; // Monday = 0, Sunday = 6
        const daysInMonth = new Date(y, m, 0).getDate();
        const startDay = Math.max(1, day - dow);
        const endDay = Math.min(daysInMonth, day + (6 - dow));
        const key = `${pad2(m)}/${pad2(startDay)} – ${pad2(m)}/${pad2(endDay)}`;
        return { key, startDay, endDay };
      }

      function sanitizeMinutes(val) {
        const raw = String(val == null ? "" : val).trim();
        if (!raw) return 1;
        const num = Number(raw);
        if (Number.isFinite(num)) {
          if (num < 1) return 1;
          if (num > 180) return 180;
          return Math.floor(num);
        }
        const digits = raw.split(".")[0].replace(/[^0-9]/g, "");
        if (!digits) return 1;
        const parsed = parseInt(digits, 10);
        if (Number.isNaN(parsed) || parsed < 1) return 1;
        return Math.min(180, parsed);
      }

      function computeMarkChecksum(id, name, mins, ts) {
        const str = `${id}|${name}|${mins}|${ts}|qp077`;
        let hash = 2166136261;
        for (let i = 0; i < str.length; i++) {
          hash ^= str.charCodeAt(i);
          hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(36);
      }

      function fallbackCopyExecCommand(text) {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.top = "-9999px";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.focus();
          ta.select();
          ta.setSelectionRange(0, text.length);
          const ok = document.execCommand("copy");
          document.body.removeChild(ta);
          return Boolean(ok);
        } catch (e) {
          return false;
        }
      }

      function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          return navigator.clipboard.writeText(text)
            .then(() => true)
            .catch(() => fallbackCopyExecCommand(text));
        }
        return Promise.resolve(fallbackCopyExecCommand(text));
      }

      async function pasteToInput(inputEl, onFeedback, normalizeFn) {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
          inputEl.focus();
          onFeedback("請長按輸入框貼上", true);
          return;
        }
        try {
          const rawText = await navigator.clipboard.readText();
          if (!rawText || !rawText.trim()) {
            inputEl.focus();
            onFeedback("剪貼簿目前無文字，請長按輸入框貼上", true);
            return;
          }
          inputEl.value = typeof normalizeFn === "function" ? normalizeFn(rawText) : rawText.trim();
          inputEl.focus();
          onFeedback("已從剪貼簿貼上。", false);
        } catch (e) {
          inputEl.focus();
          onFeedback("請長按輸入框貼上", true);
        }
      }

      /* 更新按鈕文字而不破壞內建 .ripple-host 層 */
      function setButtonLabel(btn, text) {
        if (!btn) return;
        let label = btn.querySelector(":scope > .btn-label");
        if (!label) {
          label = document.createElement("span");
          label.className = "btn-label";
          btn.appendChild(label);
        }
        if (label.textContent !== text) {
          label.textContent = text;
        }
      }

      /* 為動態建立按鈕掛載標準 .ripple-host 與 .btn-label 雙層結構 */
      function initRippleButtonContent(btn, text) {
        const host = document.createElement("span");
        host.className = "ripple-host";
        host.setAttribute("aria-hidden", "true");
        const label = document.createElement("span");
        label.className = "btn-label";
        label.textContent = text;
        btn.appendChild(host);
        btn.appendChild(label);
      }

      /* =========================================================
3. 應用程式狀態建立與載入
         ========================================================= */
      function createDefaultState() {
        const today = getDateStr(new Date());
        const permanentProfileId = getOrCreatePermanentProfileId();
        return {
          profileId: permanentProfileId,
          userId: permanentProfileId,
          nickname: generateDefaultNickname(),
          nicknameCustomized: false,
          theme: "glass",
          mode: "light", // light | deep | custom
          customFocus: 25,
          customBreak: 5,
          phase: "focus", // focus | break
          status: "idle", // idle | running | paused | awaitingChoice | flow
          totalDurationSec: 25 * 60,
          remainingSec: 25 * 60,
          endTimestamp: null,
          flowStartTimestamp: null,
          pauseStartTimestamp: null,
          pauseReason: PAUSE_REASONS.focus[0],
          pauseNudgeTriggered: false,
          soundMode: "silent", // silent | hearth | rain
          volume: 45,
          lastActiveDate: today,
          tasks: [],
          activeTaskId: null,
          thoughts: [],
          ledger: {}, // { "YYYY/MM/DD": { seconds: number, sessions: number } }
          companions: {} // { [profileIdOrNameKey]: { profileId, id, name, mins, ts, source: "room" | "manual" } }
        };
      }

      function loadState() {
        const fallback = createDefaultState();
        const raw = SafeStorage.get(STORAGE_KEY);
        if (!raw) return fallback;
        try {
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object") return fallback;
          const merged = Object.assign(fallback, parsed);
          const permanentProfileId = getOrCreatePermanentProfileId();
          merged.profileId = permanentProfileId;
          merged.userId = permanentProfileId;
          if (typeof parsed.nicknameCustomized === "boolean") {
            merged.nicknameCustomized = parsed.nicknameCustomized;
          } else {
            merged.nicknameCustomized = Boolean(
              typeof parsed.nickname === "string" &&
              parsed.nickname.trim() &&
              parsed.nickname.trim() !== "靜室旅人"
            );
          }
          const cleanedNickname = typeof merged.nickname === "string" ? sanitizeDisplayText(merged.nickname, 16) : "";
          if (
            !cleanedNickname ||
            (!merged.nicknameCustomized && cleanedNickname === "靜室旅人")
          ) {
            merged.nickname = generateDefaultNickname();
          } else {
            merged.nickname = cleanedNickname;
          }
          if (!["glass", "paper", "midnight", "matcha"].includes(merged.theme)) merged.theme = "glass";
          if (!["light", "deep", "custom"].includes(merged.mode)) merged.mode = "light";
          if (!["focus", "break"].includes(merged.phase)) merged.phase = "focus";
          if (!["idle", "running", "paused", "awaitingChoice", "flow"].includes(merged.status)) merged.status = "idle";
          if (merged.status === "awaitingChoice") {
            merged.status = "flow";
            merged.flowStartTimestamp = Date.now();
          }
          if (!["silent", "hearth", "rain"].includes(merged.soundMode)) merged.soundMode = "silent";
          merged.customFocus = parsed.customFocus != null ? sanitizeMinutes(parsed.customFocus) : 25;
          merged.customBreak = parsed.customBreak != null ? sanitizeMinutes(parsed.customBreak) : 5;
          const parsedVol = (parsed.volume === "" || parsed.volume === null || parsed.volume === undefined)
            ? NaN
            : Number(parsed.volume);
          merged.volume = Number.isFinite(parsedVol) ? Math.max(0, Math.min(100, Math.round(parsedVol))) : 45;
          const defaultDurationSec = (merged.mode === "custom"
            ? (merged.phase === "focus" ? merged.customFocus : merged.customBreak)
            : ((MODE_CONFIGS[merged.mode] || MODE_CONFIGS.light)[merged.phase])) * 60;
          const parsedTotalSec = Number(merged.totalDurationSec);
          merged.totalDurationSec = Number.isFinite(parsedTotalSec) && parsedTotalSec >= 60 && parsedTotalSec <= 180 * 60
            ? Math.floor(parsedTotalSec)
            : defaultDurationSec;
          const parsedRemSec = (typeof merged.remainingSec === "number")
            ? merged.remainingSec
            : NaN;
          merged.remainingSec = Number.isFinite(parsedRemSec) && parsedRemSec >= 0 && parsedRemSec <= merged.totalDurationSec
            ? Math.floor(parsedRemSec)
            : merged.totalDurationSec;
          merged.endTimestamp = (typeof merged.endTimestamp === "number" && Number.isFinite(merged.endTimestamp) && merged.endTimestamp > 0)
            ? merged.endTimestamp
            : null;
          merged.flowStartTimestamp = (typeof merged.flowStartTimestamp === "number" && Number.isFinite(merged.flowStartTimestamp) && merged.flowStartTimestamp > 0)
            ? merged.flowStartTimestamp
            : null;
          merged.pauseStartTimestamp = (typeof merged.pauseStartTimestamp === "number" && Number.isFinite(merged.pauseStartTimestamp) && merged.pauseStartTimestamp > 0)
            ? merged.pauseStartTimestamp
            : null;
          if (merged.status === "running") {
            if (!merged.endTimestamp) {
              merged.status = "idle";
              merged.remainingSec = merged.totalDurationSec;
            } else if (merged.endTimestamp - Date.now() > merged.totalDurationSec * 1000) {
              merged.endTimestamp = Date.now() + merged.totalDurationSec * 1000;
            }
          } else if (merged.status === "flow" && !merged.flowStartTimestamp) {
            merged.flowStartTimestamp = Date.now();
          } else if (merged.status === "paused" && !merged.pauseStartTimestamp) {
            merged.pauseStartTimestamp = Date.now();
          }
          merged.pauseNudgeTriggered = Boolean(merged.pauseNudgeTriggered);
          if (!isValidDateStr(merged.lastActiveDate)) {
            merged.lastActiveDate = getDateStr(new Date());
          }
          const allowedReasons = PAUSE_REASONS[merged.phase] || PAUSE_REASONS.focus;
          if (!allowedReasons.includes(merged.pauseReason)) {
            merged.pauseReason = allowedReasons[0];
          }
          if (!Array.isArray(merged.tasks)) {
            merged.tasks = [];
          } else {
            merged.tasks = merged.tasks
              .filter((t) => t && typeof t === "object" && typeof t.text === "string")
              .map((t, idx) => ({
                id: typeof t.id === "string" && t.id.trim() ? t.id.trim() : `tk_rec_${idx}_${Date.now()}`,
                text: sanitizeDisplayText(t.text, 50),
                done: Boolean(t.done)
              }))
              .filter((t) => t.text.length > 0);
          }
          if (!merged.tasks.some((t) => t.id === merged.activeTaskId)) {
            merged.activeTaskId = null;
          }
          if (!Array.isArray(merged.thoughts)) {
            merged.thoughts = [];
          } else {
            merged.thoughts = merged.thoughts
              .filter((th) => th && typeof th === "object" && typeof th.text === "string")
              .map((th, idx) => ({
                id: typeof th.id === "string" && th.id.trim() ? th.id.trim() : `th_rec_${idx}_${Date.now()}`,
                text: sanitizeDisplayText(th.text, THOUGHT_MAX_LEN)
              }))
              .filter((th) => th.text.length > 0);
          }
          const cleanLedger = {};
          if (merged.ledger && typeof merged.ledger === "object" && !Array.isArray(merged.ledger)) {
            Object.keys(merged.ledger).forEach((k) => {
              if (!isValidDateStr(k) || RESERVED_OBJECT_KEYS.has(k)) return;
              const entry = merged.ledger[k];
              if (!entry || typeof entry !== "object") return;
              const sec = (typeof entry.seconds === "number") ? entry.seconds : NaN;
              const sess = (typeof entry.sessions === "number") ? entry.sessions : NaN;
              if (!Number.isFinite(sec) || sec < 0 || !Number.isFinite(sess) || sess < 0) return;
              cleanLedger[k] = {
                seconds: Math.min(MAX_DAILY_LEDGER_SEC, Math.floor(sec)),
                sessions: Math.min(1000, Math.floor(sess))
              };
            });
          }
          merged.ledger = cleanLedger;
          const cleanCompanions = {};
          if (merged.companions && typeof merged.companions === "object" && !Array.isArray(merged.companions)) {
            Object.keys(merged.companions).forEach((k) => {
              if (RESERVED_OBJECT_KEYS.has(k)) return;
              const c = merged.companions[k];
              if (!c || typeof c !== "object") return;
              const mins = (typeof c.mins === "number") ? c.mins : NaN;
              if (!Number.isFinite(mins) || mins < 0 || mins > 5000000) return;
              const ts = (typeof c.ts === "number") ? c.ts : NaN;
              cleanCompanions[k] = {
                profileId: typeof c.profileId === "string" && !RESERVED_OBJECT_KEYS.has(c.profileId) ? c.profileId : "",
                id: typeof c.id === "string" && !RESERVED_OBJECT_KEYS.has(c.id) ? c.id : k,
                name: typeof c.name === "string" && sanitizeDisplayText(c.name, 16) ? sanitizeDisplayText(c.name, 16) : "同行夥伴",
                mins: Math.floor(mins),
                ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
                source: c.source === "room" ? "room" : "manual"
              };
            });
          }
          merged.companions = cleanCompanions;
          return merged;
        } catch (e) {
          return fallback;
        }
      }

      let state = loadState();

      function saveState() {
        try {
          const persistedCompanions = {};
          if (state.companions && typeof state.companions === "object" && !Array.isArray(state.companions)) {
            Object.keys(state.companions).forEach((k) => {
              if (RESERVED_OBJECT_KEYS.has(k)) return;
              const c = state.companions[k];
              if (c && typeof c === "object" && c.source !== "room") {
                persistedCompanions[k] = c;
              }
            });
          }
          const toPersist = Object.assign({}, state, { companions: persistedCompanions });
          SafeStorage.set(STORAGE_KEY, JSON.stringify(toPersist));
        } catch (e) {
          // Ignore serialization edge cases
        }
      }

      function getModeMinutes(mode, phase) {
        if (mode === "custom") {
          return phase === "focus" ? state.customFocus : state.customBreak;
        }
        const cfg = MODE_CONFIGS[mode] || MODE_CONFIGS.light;
        return phase === "focus" ? cfg.focus : cfg.break;
      }

      function getTotalSelfMinutes() {
        let totalSec = 0;
        Object.keys(state.ledger).forEach((k) => {
          const entry = state.ledger[k];
          if (entry && typeof entry.seconds === "number" && Number.isFinite(entry.seconds) && entry.seconds > 0) {
            totalSec += entry.seconds;
          }
        });
        return Math.floor(totalSec / 60);
      }

      function addFocusRecord(seconds, incrementSession) {
        if (seconds <= 0 && !incrementSession) return;
        const today = getDateStr(new Date());
        if (!state.ledger[today]) {
          state.ledger[today] = { seconds: 0, sessions: 0 };
        }
        state.ledger[today].seconds += Math.max(0, Math.floor(seconds));
        if (incrementSession) {
          state.ledger[today].sessions += 1;
        }
        saveState();
        renderLeaderboard();
        renderLedgerTree();
        sendPeerSync();
      }

      /* =========================================================
4. DOM 參照集中綁定
         ========================================================= */
      const els = {
        metaThemeColor: document.getElementById("metaThemeColor"),
        ambientScenes: document.querySelectorAll("[data-ambient]"),
        dateDisplay: document.getElementById("dateDisplay"),
        themeBtns: document.querySelectorAll("[data-theme-btn]"),
        openDrawerBtn: document.getElementById("openDrawerBtn"),
        closeDrawerBtn: document.getElementById("closeDrawerBtn"),
        drawerBackdrop: document.getElementById("drawerBackdrop"),
        sideDrawer: document.getElementById("sideDrawer"),
        mainCard: document.getElementById("mainCard"),
        currentFocusBar: document.getElementById("currentFocusBar"),
        currentFocusText: document.getElementById("currentFocusText"),
        modeTabs: document.querySelectorAll("[data-mode]"),
        customPanel: document.getElementById("customPanel"),
        customSubLabel: document.getElementById("customSubLabel"),
        customFocusInput: document.getElementById("customFocusInput"),
        customBreakInput: document.getElementById("customBreakInput"),
        applyCustomBtn: document.getElementById("applyCustomBtn"),
        phaseFocusBtn: document.getElementById("phaseFocusBtn"),
        phaseBreakBtn: document.getElementById("phaseBreakBtn"),
        modeConfirmBar: document.getElementById("modeConfirmBar"),
        modeConfirmText: document.getElementById("modeConfirmText"),
        cancelSwitchBtn: document.getElementById("cancelSwitchBtn"),
        confirmSwitchBtn: document.getElementById("confirmSwitchBtn"),
        ringProgress: document.getElementById("ringProgress"),
        timerBadge: document.getElementById("timerBadge"),
        timerDisplay: document.getElementById("timerDisplay"),
        statusText: document.getElementById("statusText"),
        breakGuideBox: document.getElementById("breakGuideBox"),
        breakGuideText: document.getElementById("breakGuideText"),
        flowChoiceBox: document.getElementById("flowChoiceBox"),
        enterBreakBtn: document.getElementById("enterBreakBtn"),
        enterFlowBtn: document.getElementById("enterFlowBtn"),
        flowPanel: document.getElementById("flowPanel"),
        flowElapsedDisplay: document.getElementById("flowElapsedDisplay"),
        pausePanel: document.getElementById("pausePanel"),
        pauseElapsedDisplay: document.getElementById("pauseElapsedDisplay"),
        pauseReasonsContainer: document.getElementById("pauseReasonsContainer"),
        startBtn: document.getElementById("startBtn"),
        startBtnLabel: document.getElementById("startBtnLabel"),
        resetBtn: document.getElementById("resetBtn"),
        thoughtForm: document.getElementById("thoughtForm"),
        thoughtInput: document.getElementById("thoughtInput"),
        thoughtCharCount: document.getElementById("thoughtCharCount"),
        thoughtCountText: document.getElementById("thoughtCountText"),
        toggleThoughtListBtn: document.getElementById("toggleThoughtListBtn"),
        thoughtList: document.getElementById("thoughtList"),
        nicknameInput: document.getElementById("nicknameInput"),
        saveNicknameBtn: document.getElementById("saveNicknameBtn"),
        peerControls: document.getElementById("peerControls"),
        createRoomBtn: document.getElementById("createRoomBtn"),
        disconnectPartnerBtn: document.getElementById("disconnectPartnerBtn"),
        leaveRoomBtn: document.getElementById("leaveRoomBtn"),
        joinRoomRow: document.getElementById("joinRoomRow"),
        joinCodeInput: document.getElementById("joinCodeInput"),
        pasteJoinCodeBtn: document.getElementById("pasteJoinCodeBtn"),
        joinRoomBtn: document.getElementById("joinRoomBtn"),
        peerStatusBanner: document.getElementById("peerStatusBanner"),
        peerPartnerCard: document.getElementById("peerPartnerCard"),
        partnerNameText: document.getElementById("partnerNameText"),
        partnerStateText: document.getElementById("partnerStateText"),
        partnerTimerText: document.getElementById("partnerTimerText"),
        partnerTotalText: document.getElementById("partnerTotalText"),
        leaderboardList: document.getElementById("leaderboardList"),
        toggleMarkPanelBtn: document.getElementById("toggleMarkPanelBtn"),
        markExchangePanel: document.getElementById("markExchangePanel"),
        copyMarkBtn: document.getElementById("copyMarkBtn"),
        importMarkRow: document.getElementById("importMarkRow"),
        importMarkInput: document.getElementById("importMarkInput"),
        pasteMarkBtn: document.getElementById("pasteMarkBtn"),
        importMarkBtn: document.getElementById("importMarkBtn"),
        markFeedback: document.getElementById("markFeedback"),
        ledgerSummaryBadge: document.getElementById("ledgerSummaryBadge"),
        ledgerTree: document.getElementById("ledgerTree"),
        soundBtns: document.querySelectorAll("[data-sound]"),
        soundStatusText: document.getElementById("soundStatusText"),
        volumeSlider: document.getElementById("volumeSlider"),
        volumeValue: document.getElementById("volumeValue"),
        testChimeBtn: document.getElementById("testChimeBtn"),
        taskForm: document.getElementById("taskForm"),
        taskInput: document.getElementById("taskInput"),
        taskList: document.getElementById("taskList"),
        fullResetBtn: document.getElementById("fullResetBtn")
      };

      /* =========================================================
5. 獨立常駐光波層 (.ripple-host) 兩段式光波推演、45ms/6px 捲動分離與長按防選字
         ========================================================= */
      (() => {
        const SCROLL_DEFER_MS = 45;
        const SCROLL_THRESHOLD_PX = 6;
        const QUICK_TAP_THRESHOLD_MS = 140;
        const QUICK_TAP_PUSH_MS = 600;
        const QUICK_TAP_TOTAL_MS = 950;
        const HOLD_CHARGE_DURATION_MS = 1600;
        const HOLD_RELEASE_DURATION_MS = 650;
        const CANCEL_FADE_DURATION_MS = 350;
        const TOUCH_GUARD_SELECTOR = "button, .spring-btn, .mode-tab, .theme-pill, .reason-chip";
        const activeRipples = new Map();
        let activeTouchHoldCount = 0;

        function ensureRippleHost(btn) {
          let host = btn.querySelector(":scope > .ripple-host");
          if (!host) {
            host = document.createElement("span");
            host.className = "ripple-host";
            host.setAttribute("aria-hidden", "true");
            btn.insertBefore(host, btn.firstChild);
          }
          return host;
        }

        function removeWaveNode(wave) {
          if (wave && wave.parentNode) {
            wave.parentNode.removeChild(wave);
          }
        }

        function readLiveVisualState(wave, fallbackScale, fallbackOpacity) {
          let scale = fallbackScale;
          let opacity = fallbackOpacity;
          try {
            const cs = window.getComputedStyle(wave);
            const tf = cs.transform;
            if (tf && tf !== "none") {
              const m = tf.match(/matrix\(([^)]+)\)/);
              if (m) {
                const nums = m[1].split(",").map(Number);
                if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
                  scale = Math.hypot(nums[0], nums[1]);
                }
              }
            }
            const op = parseFloat(cs.opacity);
            if (Number.isFinite(op)) opacity = op;
          } catch (e) {
            // Fallback values retained
          }
          return {
            scale: Math.max(0.02, Math.min(1.06, scale)),
            opacity: Math.max(0.08, Math.min(1, opacity))
          };
        }

        function spawnWaveForEntry(entry) {
          if (entry.spawned) return true;
          const { btn, clientX, clientY, pointerId, pointerType } = entry;
          if (!btn || !btn.isConnected || btn.disabled) return false;

          const rect = btn.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;

          const x = clientX - rect.left;
          const y = clientY - rect.top;
          const coverRadius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
          const diameter = Math.max(coverRadius * 2, 24);

          const host = ensureRippleHost(btn);
          const wave = document.createElement("span");
          wave.className = "btn-glow-wave";
          wave.style.width = `${diameter}px`;
          wave.style.height = `${diameter}px`;
          wave.style.left = `${x - diameter / 2}px`;
          wave.style.top = `${y - diameter / 2}px`;
          host.appendChild(wave);

          entry.wave = wave;
          entry.spawned = true;
          entry.waveStartTime = performance.now();

          if (typeof wave.animate !== "function") {
            setTimeout(() => removeWaveNode(wave), QUICK_TAP_TOTAL_MS);
            return true;
          }

          /* 蓄力階段（最長 1600ms）：沉穩推開至 88%，透明度由 0.16 凝聚至 0.44 */
          entry.chargeAnim = wave.animate(
            [
              { transform: "scale(0)", opacity: 0.16 },
              { transform: "scale(0.88)", opacity: 0.44 }
            ],
            {
              duration: HOLD_CHARGE_DURATION_MS,
              easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
              fill: "forwards"
            }
          );

          const elapsed = performance.now() - entry.downTime;
          const remainHold = Math.max(0, QUICK_TAP_THRESHOLD_MS - elapsed);
          entry.holdTimer = setTimeout(() => {
            if (activeRipples.has(pointerId)) {
              btn.classList.add("is-holding");
            }
          }, remainHold);

          if (pointerType === "touch" || pointerType === "pen") {
            const remainGuard = Math.max(0, 150 - elapsed);
            entry.touchGuardTimer = setTimeout(() => {
              if (activeRipples.has(pointerId)) {
                entry.isTouchGuarded = true;
                activeTouchHoldCount += 1;
                try {
                  const sel = window.getSelection && window.getSelection();
                  if (sel && sel.rangeCount > 0) sel.removeAllRanges();
                } catch (err) {}
              }
            }, remainGuard);
          }

          entry.onLeave = (leaveEvt) => {
            if (leaveEvt.pointerId !== pointerId) return;
            const item = detachEntry(pointerId);
            if (item && item.spawned) finishWithAnimation(item, "cancel");
          };
          btn.addEventListener("pointerleave", entry.onLeave, { passive: true });
          return true;
        }

        function detachEntry(pointerId) {
          const entry = activeRipples.get(pointerId);
          if (!entry) return null;
          activeRipples.delete(pointerId);
          if (entry.deferTimer) {
            clearTimeout(entry.deferTimer);
            entry.deferTimer = null;
          }
          if (entry.holdTimer) {
            clearTimeout(entry.holdTimer);
            entry.holdTimer = null;
          }
          if (entry.touchGuardTimer) {
            clearTimeout(entry.touchGuardTimer);
            entry.touchGuardTimer = null;
          }
          if (entry.isTouchGuarded) {
            entry.isTouchGuarded = false;
            activeTouchHoldCount = Math.max(0, activeTouchHoldCount - 1);
          }
          entry.btn.classList.remove("is-holding");
          if (entry.onLeave) {
            entry.btn.removeEventListener("pointerleave", entry.onLeave);
          }
          return entry;
        }

        function finishWithAnimation(entry, mode) {
          const { wave, downTime, waveStartTime, chargeAnim } = entry;
          if (!wave) return;

          const totalElapsed = performance.now() - downTime;
          const animElapsed = performance.now() - (waveStartTime || downTime);
          const progressRatio = Math.min(1, animElapsed / HOLD_CHARGE_DURATION_MS);
          const approxScale = progressRatio * 0.88;
          const approxOpacity = 0.16 + progressRatio * (0.44 - 0.16);
          const live = readLiveVisualState(wave, approxScale, approxOpacity);

          if (chargeAnim) {
            try { chargeAnim.cancel(); } catch (e) {}
          }

          if (typeof wave.animate !== "function") {
            removeWaveNode(wave);
            return;
          }

          let finalAnim;
          if (mode === "cancel") {
            finalAnim = wave.animate(
              [
                { transform: `scale(${live.scale})`, opacity: live.opacity },
                { transform: `scale(${live.scale})`, opacity: 0 }
              ],
              {
                duration: CANCEL_FADE_DURATION_MS,
                easing: "ease-out",
                fill: "forwards"
              }
            );
          } else if (totalElapsed < QUICK_TAP_THRESHOLD_MS) {
            /* 快速輕點 (< 140ms)：0ms→600ms 維持 0.38 高辨識推滿 100%，600ms→950ms 柔和淡出 */
            const pushOffset = QUICK_TAP_PUSH_MS / QUICK_TAP_TOTAL_MS;
            finalAnim = wave.animate(
              [
                { offset: 0, transform: `scale(${live.scale})`, opacity: 0.38, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" },
                { offset: pushOffset, transform: "scale(1.02)", opacity: 0.38, easing: "ease-out" },
                { offset: 1, transform: "scale(1.02)", opacity: 0 }
              ],
              {
                duration: QUICK_TAP_TOTAL_MS,
                fill: "forwards"
              }
            );
          } else {
            /* 慢速按壓放開 (>= 140ms)：無縫接續當前比例與透明度，推滿最後 12% 並於 650ms 優雅消散 */
            finalAnim = wave.animate(
              [
                { offset: 0, transform: `scale(${live.scale})`, opacity: live.opacity, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" },
                { offset: 0.34, transform: "scale(1.02)", opacity: Math.max(live.opacity, 0.38), easing: "ease-out" },
                { offset: 1, transform: "scale(1.02)", opacity: 0 }
              ],
              {
                duration: HOLD_RELEASE_DURATION_MS,
                fill: "forwards"
              }
            );
          }

          const cleanup = () => removeWaveNode(wave);
          finalAnim.onfinish = cleanup;
          finalAnim.oncancel = cleanup;
        }

        /* 攔截觸控長按超過 150ms 的系統選字彈窗與右鍵選單 */
        document.addEventListener("contextmenu", (e) => {
          if (e.target && e.target.closest && e.target.closest(TOUCH_GUARD_SELECTOR)) {
            e.preventDefault();
          }
        });

        document.addEventListener("selectstart", (e) => {
          if (activeTouchHoldCount > 0 || (e.target && e.target.closest && e.target.closest(TOUCH_GUARD_SELECTOR))) {
            e.preventDefault();
          }
        });

        document.addEventListener("pointerdown", (e) => {
          if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
          const btn = e.target.closest(TOUCH_GUARD_SELECTOR);
          if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;

          const pointerId = e.pointerId;
          const isTouchLike = e.pointerType === "touch" || e.pointerType === "pen";
          const entry = {
            btn,
            pointerId,
            pointerType: e.pointerType || "mouse",
            clientX: e.clientX,
            clientY: e.clientY,
            downTime: performance.now(),
            waveStartTime: 0,
            spawned: false,
            wave: null,
            chargeAnim: null,
            deferTimer: null,
            holdTimer: null,
            touchGuardTimer: null,
            isTouchGuarded: false,
            onLeave: null
          };

          activeRipples.set(pointerId, entry);

          if (isTouchLike) {
            /* 觸控裝置延遲 45ms 才建立光波與呼叫 getBoundingClientRect()，滑動起手零阻力跟手 */
            entry.deferTimer = setTimeout(() => {
              entry.deferTimer = null;
              if (!activeRipples.has(pointerId)) return;
              spawnWaveForEntry(entry);
            }, SCROLL_DEFER_MS);
          } else {
            spawnWaveForEntry(entry);
          }
        }, { passive: true });

        document.addEventListener("pointermove", (e) => {
          const entry = activeRipples.get(e.pointerId);
          if (!entry) return;
          if (!entry.spawned) {
            /* 45ms 觀察窗內垂直位移超過 6px：判定為頁面滑動，直接取消光波建立、零同步重排 */
            if (Math.abs(e.clientY - entry.clientY) > SCROLL_THRESHOLD_PX) {
              detachEntry(e.pointerId);
            }
          } else if ((entry.pointerType === "touch" || entry.pointerType === "pen") && Math.abs(e.clientY - entry.clientY) > 14) {
            const item = detachEntry(e.pointerId);
            if (item && item.spawned) finishWithAnimation(item, "cancel");
          }
        }, { passive: true });

        document.addEventListener("pointerup", (e) => {
          const item = detachEntry(e.pointerId);
          if (!item) return;
          if (!item.spawned) {
            /* 45ms 內的乾淨快速輕點（無垂直滑動）：補發完整光波推演 */
            if (Math.abs(e.clientY - item.clientY) <= SCROLL_THRESHOLD_PX) {
              if (spawnWaveForEntry(item)) {
                finishWithAnimation(item, "release");
              }
            }
            return;
          }
          finishWithAnimation(item, "release");
        }, { passive: true });

        document.addEventListener("pointercancel", (e) => {
          const item = detachEntry(e.pointerId);
          if (item && item.spawned) finishWithAnimation(item, "cancel");
        }, { passive: true });
      })();

      document.querySelectorAll("input").forEach((inputEl) => {
        if (inputEl.type === "range") return;
        inputEl.addEventListener("focus", () => {
          const isMobileViewport = window.innerWidth <= 900 || window.matchMedia("(pointer: coarse)").matches;
          if (!isMobileViewport) return;
          setTimeout(() => {
            try {
              inputEl.scrollIntoView({ behavior: "smooth", block: "center" });
            } catch (e) {
              inputEl.scrollIntoView(true);
            }
          }, 260);
        });
      });

      /* =========================================================
6. 四款主題根畫布無縫切換與系統狀態列同步（450ms 節流鎖）
         ========================================================= */
      let isThemeLocked = false;
      let themeLockTimer = null;

      function syncThemeChrome(themeName) {
        const baseColor = THEME_BASE_COLORS[themeName] || THEME_BASE_COLORS.glass;
        document.documentElement.setAttribute("data-theme", themeName);
        document.body.setAttribute("data-theme", themeName);
        document.documentElement.style.backgroundColor = baseColor;
        if (els.metaThemeColor) {
          els.metaThemeColor.setAttribute("content", baseColor);
        }
      }

      function syncAmbientScene(themeName) {
        els.ambientScenes.forEach((scene) => {
          scene.classList.toggle("is-active", scene.dataset.ambient === themeName);
        });
      }

      function applyThemeImmediate(themeName) {
        syncThemeChrome(themeName);
        syncAmbientScene(themeName);
        els.themeBtns.forEach((b) => {
          b.classList.toggle("active", b.dataset.themeBtn === themeName);
        });
      }

      function switchTheme(themeName) {
        if (themeName === state.theme || isThemeLocked) return;
        isThemeLocked = true;
        clearTimeout(themeLockTimer);

        state.theme = themeName;
        syncThemeChrome(themeName);
        syncAmbientScene(themeName);
        els.themeBtns.forEach((b) => {
          b.classList.toggle("active", b.dataset.themeBtn === themeName);
        });
        saveState();

        themeLockTimer = setTimeout(() => {
          isThemeLocked = false;
        }, 450);
      }

      els.themeBtns.forEach((btn) => {
        btn.addEventListener("click", () => switchTheme(btn.dataset.themeBtn));
      });

      /* =========================================================
7. 雙軌環境聲景引擎（AudioEngine：真實 MP3 無縫硬體循環 ＋ 4000ms 逾時保護 ＋ 顆粒化白噪音離線自動備援）
         ========================================================= */
      const AudioEngine = (() => {
        const TRACK_URLS = {
          hearth: "./hearth.mp3",
          rain: "./rain.mp3"
        };
        const LOAD_TIMEOUT_MS = 4000;

        let ctx = null;
        let currentNodes = null;
        let playToken = 0;
        let activeFetchController = null;
        let cachedNoiseBuffers = null;
        const bufferCache = new Map();

        function setStatusText(msg) {
          if (els.soundStatusText) {
            els.soundStatusText.textContent = msg || "";
          }
        }

        function ensureContext() {
          if (!ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return null;
            ctx = new AudioCtx();
          }
          if (ctx.state === "suspended") {
            ctx.resume().catch(() => {});
          }
          return ctx;
        }

        function unlockAudio() {
          const audioCtx = ensureContext();
          if (!audioCtx) return;
          if (audioCtx.state === "suspended") {
            audioCtx.resume().catch(() => {});
          }
          try {
            const silentBuf = audioCtx.createBuffer(1, 1, 22050);
            const src = audioCtx.createBufferSource();
            src.buffer = silentBuf;
            src.connect(audioCtx.destination);
            src.start(0);
          } catch (e) {
            // Ignore unlock edge cases
          }
        }

        function unlockOnFirstGesture() {
          const handler = () => {
            unlockAudio();
            if (state.soundMode !== "silent" && !currentNodes) {
              setSoundscape(state.soundMode, state.volume);
            }
            window.removeEventListener("pointerdown", handler);
            window.removeEventListener("keydown", handler);
          };
          window.addEventListener("pointerdown", handler, { passive: true });
          window.addEventListener("keydown", handler, { passive: true });
        }

        function getNoiseBuffers(audioCtx) {
          if (cachedNoiseBuffers && cachedNoiseBuffers.sampleRate === audioCtx.sampleRate) {
            return cachedNoiseBuffers;
          }
          const sampleRate = audioCtx.sampleRate;

          /* 4 秒布朗噪音緩衝（暖爐 95Hz 餘燼低頻暖底） */
          const brownLen = sampleRate * 4;
          const brown = audioCtx.createBuffer(1, brownLen, sampleRate);
          const bData = brown.getChannelData(0);
          let lastOut = 0;
          for (let i = 0; i < brownLen; i++) {
            const white = Math.random() * 2 - 1;
            lastOut = (lastOut + 0.02 * white) / 1.02;
            bData[i] = lastOut * 3.1;
          }

          /* 4 秒粉紅噪音緩衝（雨聲 650Hz 低通柔雨幕 ＋ 隨機濾波雨滴顆粒） */
          const pinkLen = sampleRate * 4;
          const pink = audioCtx.createBuffer(1, pinkLen, sampleRate);
          const pData = pink.getChannelData(0);
          let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
          for (let i = 0; i < pinkLen; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
            b6 = white * 0.115926;
          }

          /* 1.5 秒白噪音緩衝（暖爐 3200Hz～7500Hz 高頻瞬態火星劈啪） */
          const whiteLen = Math.floor(sampleRate * 1.5);
          const whiteBuf = audioCtx.createBuffer(1, whiteLen, sampleRate);
          const wData = whiteBuf.getChannelData(0);
          for (let i = 0; i < whiteLen; i++) {
            wData[i] = Math.random() * 2 - 1;
          }

          cachedNoiseBuffers = { sampleRate, brown, pink, white: whiteBuf };
          return cachedNoiseBuffers;
        }

        function createPanner(audioCtx, panValue) {
          if (typeof audioCtx.createStereoPanner === "function") {
            const panner = audioCtx.createStereoPanner();
            panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panValue)), audioCtx.currentTime);
            return panner;
          }
          return audioCtx.createGain();
        }

        function randRange(min, max) {
          return min + Math.random() * (max - min);
        }

        function registerTimer(session, fn, delayMs) {
          const id = setTimeout(() => {
            session.timers.delete(id);
            if (session.token !== playToken || !currentNodes || currentNodes.token !== session.token) return;
            fn();
          }, delayMs);
          session.timers.add(id);
          return id;
        }

        function cancelInFlightFetch() {
          if (activeFetchController) {
            try { activeFetchController.abort(); } catch (e) {}
            activeFetchController = null;
          }
        }

        function stopCurrent(fadeSec) {
          if (!currentNodes || !ctx) {
            currentNodes = null;
            return;
          }
          const dying = currentNodes;
          currentNodes = null;

          /* 完整清理所有顆粒定時器與音源節點 */
          dying.timers.forEach((id) => clearTimeout(id));
          dying.timers.clear();

          const now = ctx.currentTime;
          const fade = fadeSec != null ? fadeSec : 0.2;
          try {
            dying.masterGain.gain.cancelScheduledValues(now);
            dying.masterGain.gain.setValueAtTime(Math.max(0.0001, dying.masterGain.gain.value), now);
            dying.masterGain.gain.linearRampToValueAtTime(0.0001, now + fade);
          } catch (e) {
            // Ignore
          }
          setTimeout(() => {
            dying.sources.forEach((s) => {
              try { s.stop(); } catch (e) {}
              try { s.disconnect(); } catch (e) {}
            });
            dying.nodes.forEach((n) => {
              try { n.disconnect(); } catch (e) {}
            });
            try { dying.masterGain.disconnect(); } catch (e) {}
          }, Math.ceil(fade * 1000) + 45);
        }

        function decodeAudioDataCompat(audioCtx, arrayBuffer) {
          return new Promise((resolve, reject) => {
            try {
              const maybePromise = audioCtx.decodeAudioData(
                arrayBuffer,
                (decoded) => resolve(decoded),
                (err) => reject(err || new Error("decodeAudioData failed"))
              );
              if (maybePromise && typeof maybePromise.then === "function") {
                maybePromise.then(resolve, reject);
              }
            } catch (err) {
              reject(err);
            }
          });
        }

        async function loadTrackBuffer(audioCtx, mode) {
          if (bufferCache.has(mode)) {
            return bufferCache.get(mode);
          }
          const url = TRACK_URLS[mode];
          if (!url) throw new Error("Unknown track");

          cancelInFlightFetch();
          const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
          activeFetchController = controller;

          let timeoutId = null;
          const timeoutPromise = new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              if (controller) {
                try { controller.abort(); } catch (e) {}
              }
              reject(new Error("Audio load timeout"));
            }, LOAD_TIMEOUT_MS);
          });

          try {
            const fetchPromise = (async () => {
              const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const arrBuf = await res.arrayBuffer();
              if (!arrBuf || arrBuf.byteLength === 0) throw new Error("Empty audio buffer");
              return await decodeAudioDataCompat(audioCtx, arrBuf);
            })();

            const decoded = await Promise.race([fetchPromise, timeoutPromise]);
            bufferCache.set(mode, decoded);
            return decoded;
          } finally {
            if (timeoutId) clearTimeout(timeoutId);
            if (activeFetchController === controller) {
              activeFetchController = null;
            }
          }
        }

        /* 軌一：真實 MP3 AudioBufferSourceNode 零接縫硬體循環播放 */
        function startRealAudioLoop(audioCtx, mode, audioBuffer, volPercent, myToken) {
          if (myToken !== playToken) return;
          stopCurrent(0.18);

          const masterGain = audioCtx.createGain();
          const gainScale = 0.88;
          const targetVol = volPercent <= 0 ? 0.0001 : Math.max(0.0001, (volPercent / 100) * gainScale);
          const now = audioCtx.currentTime;

          masterGain.gain.setValueAtTime(0.0001, now);
          masterGain.gain.linearRampToValueAtTime(targetVol, now + 0.25);
          masterGain.connect(audioCtx.destination);

          const source = audioCtx.createBufferSource();
          source.buffer = audioBuffer;
          source.loop = true;
          source.connect(masterGain);
          source.start(now);

          currentNodes = {
            token: myToken,
            mode,
            isSynth: false,
            gainScale,
            masterGain,
            sources: [source],
            nodes: [],
            timers: new Set()
          };
          setStatusText("真實環境音循環播放中");
        }

        /* 備援顆粒 1：暖爐高頻瞬態火星劈啪（3200Hz～7500Hz 瞬態帶通，嚴禁正弦波與連續嘶嘶聲） */
        function triggerSparkCrackle(audioCtx, buffers, masterGain) {
          const now = audioCtx.currentTime;
          const dur = randRange(0.004, 0.016);
          const centerFreq = randRange(3200, 7500);
          const qVal = randRange(1.6, 3.8);
          const peakAmp = Math.pow(Math.random(), 1.5) * 0.42 + 0.09;
          const pan = randRange(-0.65, 0.65);

          const src = audioCtx.createBufferSource();
          src.buffer = buffers.white;
          const offset = randRange(0, Math.max(0.05, buffers.white.duration - dur - 0.02));

          const bp = audioCtx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.setValueAtTime(centerFreq, now);
          bp.Q.setValueAtTime(qVal, now);

          const env = audioCtx.createGain();
          env.gain.setValueAtTime(0.0001, now);
          env.gain.linearRampToValueAtTime(peakAmp, now + 0.0015);
          env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

          const panner = createPanner(audioCtx, pan);

          src.connect(bp);
          bp.connect(env);
          env.connect(panner);
          panner.connect(masterGain);

          src.onended = () => {
            try { src.disconnect(); } catch (e) {}
            try { bp.disconnect(); } catch (e) {}
            try { env.disconnect(); } catch (e) {}
            try { panner.disconnect(); } catch (e) {}
          };

          src.start(now, offset, dur + 0.005);
        }

        /* 備援顆粒 2：雨聲隨機濾波粉紅噪音顆粒（嚴禁正弦波音高滑音與高頻嘶嘶白噪音） */
        function triggerRainPinkGrain(audioCtx, buffers, masterGain) {
          const now = audioCtx.currentTime;
          const dur = randRange(0.014, 0.036);
          const centerFreq = randRange(820, 2150);
          const qVal = randRange(1.3, 2.8);
          const peakAmp = randRange(0.08, 0.24);
          const pan = randRange(-0.75, 0.75);

          const src = audioCtx.createBufferSource();
          src.buffer = buffers.pink;
          const offset = randRange(0, Math.max(0.05, buffers.pink.duration - dur - 0.02));

          const bp = audioCtx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.setValueAtTime(centerFreq, now);
          bp.Q.setValueAtTime(qVal, now);

          const lp = audioCtx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.setValueAtTime(2600, now);
          lp.Q.setValueAtTime(0.6, now);

          const env = audioCtx.createGain();
          env.gain.setValueAtTime(0.0001, now);
          env.gain.linearRampToValueAtTime(peakAmp, now + 0.003);
          env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

          const panner = createPanner(audioCtx, pan);

          src.connect(bp);
          bp.connect(lp);
          lp.connect(env);
          env.connect(panner);
          panner.connect(masterGain);

          src.onended = () => {
            try { src.disconnect(); } catch (e) {}
            try { bp.disconnect(); } catch (e) {}
            try { lp.disconnect(); } catch (e) {}
            try { env.disconnect(); } catch (e) {}
            try { panner.disconnect(); } catch (e) {}
          };

          src.start(now, offset, dur + 0.006);
        }

        /* 軌二：離線／缺檔自動備援（純噪音顆粒化白噪音合成器） */
        function startGranularFallback(audioCtx, mode, volPercent, myToken) {
          if (myToken !== playToken) return;
          stopCurrent(0.18);

          const buffers = getNoiseBuffers(audioCtx);
          const masterGain = audioCtx.createGain();
          const gainScale = mode === "hearth" ? 0.58 : 0.56;
          const targetVol = volPercent <= 0 ? 0.0001 : Math.max(0.0001, (volPercent / 100) * gainScale);
          const now = audioCtx.currentTime;

          masterGain.gain.setValueAtTime(0.0001, now);
          masterGain.gain.linearRampToValueAtTime(targetVol, now + 0.25);
          masterGain.connect(audioCtx.destination);

          const session = {
            token: myToken,
            mode,
            isSynth: true,
            gainScale,
            masterGain,
            sources: [],
            nodes: [],
            timers: new Set()
          };
          currentNodes = session;

          if (mode === "hearth") {
            /* 暖爐備援：95Hz 餘燼低頻穩態暖底 ＋ 3200Hz～7500Hz 高頻瞬態火星劈啪 */
            const emberSrc = audioCtx.createBufferSource();
            emberSrc.buffer = buffers.brown;
            emberSrc.loop = true;

            const emberLp = audioCtx.createBiquadFilter();
            emberLp.type = "lowpass";
            emberLp.frequency.setValueAtTime(95, now);
            emberLp.Q.setValueAtTime(0.75, now);

            const emberWarm = audioCtx.createBiquadFilter();
            emberWarm.type = "peaking";
            emberWarm.frequency.setValueAtTime(80, now);
            emberWarm.Q.setValueAtTime(0.9, now);
            emberWarm.gain.setValueAtTime(3.6, now);

            const emberGain = audioCtx.createGain();
            emberGain.gain.setValueAtTime(0.54, now);

            emberSrc.connect(emberLp);
            emberLp.connect(emberWarm);
            emberWarm.connect(emberGain);
            emberGain.connect(masterGain);
            emberSrc.start(now);
            session.sources.push(emberSrc);
            session.nodes.push(emberLp, emberWarm, emberGain);

            const scheduleSpark = () => {
              triggerSparkCrackle(audioCtx, buffers, masterGain);
              if (Math.random() < 0.28) {
                registerTimer(session, () => {
                  triggerSparkCrackle(audioCtx, buffers, masterGain);
                }, randRange(28, 86));
              }
              registerTimer(session, scheduleSpark, randRange(240, 860));
            };
            registerTimer(session, scheduleSpark, randRange(110, 300));
          } else if (mode === "rain") {
            /* 雨聲備援：650Hz 低通柔雨幕 ＋ 隨機濾波粉紅噪音顆粒 */
            const curtainSrc = audioCtx.createBufferSource();
            curtainSrc.buffer = buffers.pink;
            curtainSrc.loop = true;

            const curtainHp = audioCtx.createBiquadFilter();
            curtainHp.type = "highpass";
            curtainHp.frequency.setValueAtTime(85, now);
            curtainHp.Q.setValueAtTime(0.5, now);

            const curtainLp = audioCtx.createBiquadFilter();
            curtainLp.type = "lowpass";
            curtainLp.frequency.setValueAtTime(650, now);
            curtainLp.Q.setValueAtTime(0.6, now);

            const curtainGain = audioCtx.createGain();
            curtainGain.gain.setValueAtTime(0.32, now);

            curtainSrc.connect(curtainHp);
            curtainHp.connect(curtainLp);
            curtainLp.connect(curtainGain);
            curtainGain.connect(masterGain);
            curtainSrc.start(now);
            session.sources.push(curtainSrc);
            session.nodes.push(curtainHp, curtainLp, curtainGain);

            const scheduleRainGrain = () => {
              triggerRainPinkGrain(audioCtx, buffers, masterGain);
              if (Math.random() < 0.32) {
                registerTimer(session, () => {
                  triggerRainPinkGrain(audioCtx, buffers, masterGain);
                }, randRange(32, 95));
              }
              registerTimer(session, scheduleRainGrain, randRange(75, 230));
            };
            registerTimer(session, scheduleRainGrain, randRange(40, 140));
          }

          setStatusText("已啟用離線合成聲景");
        }

        async function setSoundscape(mode, volPercent) {
          playToken += 1;
          const myToken = playToken;
          cancelInFlightFetch();

          if (mode === "silent") {
            stopCurrent(0.2);
            setStatusText("");
            return;
          }

          const audioCtx = ensureContext();
          if (!audioCtx) {
            setStatusText("");
            return;
          }

          if (audioCtx.state === "suspended") {
            try {
              await audioCtx.resume();
            } catch (e) {
              // Ignore resume error; still attempt playback
            }
          }
          if (myToken !== playToken) return;

          stopCurrent(0.18);

          if (bufferCache.has(mode)) {
            startRealAudioLoop(audioCtx, mode, bufferCache.get(mode), state.volume, myToken);
            return;
          }

          setStatusText("正在載入真實環境音…");

          try {
            const decodedBuffer = await loadTrackBuffer(audioCtx, mode);
            if (myToken !== playToken) return;
            startRealAudioLoop(audioCtx, mode, decodedBuffer, state.volume, myToken);
          } catch (err) {
            if (myToken !== playToken) return;
            startGranularFallback(audioCtx, mode, state.volume, myToken);
          }
        }

        function updateVolume(volPercent) {
          if (!currentNodes || !ctx) return;
          const now = ctx.currentTime;
          const scale = currentNodes.gainScale || 0.6;
          const targetVol = volPercent <= 0 ? 0.0001 : Math.max(0.0001, (volPercent / 100) * scale);
          currentNodes.masterGain.gain.cancelScheduledValues(now);
          currentNodes.masterGain.gain.setTargetAtTime(targetVol, now, 0.05);
        }

        function playChime(gentleSingle) {
          const audioCtx = ensureContext();
          if (!audioCtx) return;
          const now = audioCtx.currentTime;
          const notes = gentleSingle
            ? [{ freq: 528, delay: 0, dur: 1.2, amp: 0.1 }]
            : [
                { freq: 528, delay: 0, dur: 1.8, amp: 0.16 },
                { freq: 1056, delay: 0.02, dur: 1.2, amp: 0.05 },
                { freq: 660, delay: 0.42, dur: 1.9, amp: 0.14 },
                { freq: 1320, delay: 0.44, dur: 1.1, amp: 0.04 }
              ];

          notes.forEach((n) => {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(n.freq, now + n.delay);
            gain.gain.setValueAtTime(0.0001, now + n.delay);
            gain.gain.linearRampToValueAtTime(n.amp, now + n.delay + 0.035);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start(now + n.delay);
            osc.stop(now + n.delay + n.dur + 0.05);
          });
        }

        unlockOnFirstGesture();
        return {
          unlockAudio,
          setSoundscape,
          updateVolume,
          playChime,
          stopAll: () => {
            playToken += 1;
            cancelInFlightFetch();
            stopCurrent(0.1);
            setStatusText("");
          }
        };
      })();

      /* =========================================================
8. 全站共用「二次確認視窗」狀態機（openConfirmDialog / closeConfirmDialog）
         ========================================================= */
      let pendingConfirmCallback = null;
      let pendingCancelCallback = null;

      function closeConfirmDialog(isConfirmed) {
        const cancelFn = isConfirmed ? null : pendingCancelCallback;
        pendingConfirmCallback = null;
        pendingCancelCallback = null;
        els.modeConfirmBar.classList.remove("is-open");
        if (typeof cancelFn === "function") cancelFn();
      }

      function openConfirmDialog(options) {
        const opts = options || {};
        pendingConfirmCallback = null;
        pendingCancelCallback = null;
        els.modeConfirmBar.classList.remove("is-open");
        els.modeConfirmText.textContent = opts.message || SWITCH_GUARD_MSG;
        setButtonLabel(els.cancelSwitchBtn, opts.cancelText || "取消");
        setButtonLabel(els.confirmSwitchBtn, opts.confirmText || "確認");
        pendingConfirmCallback = typeof opts.onConfirm === "function" ? opts.onConfirm : null;
        pendingCancelCallback = typeof opts.onCancel === "function" ? opts.onCancel : null;
        els.modeConfirmBar.classList.add("is-open");
      }

      els.cancelSwitchBtn.addEventListener("click", () => closeConfirmDialog(false));
      els.modeConfirmBar.addEventListener("click", (e) => {
        if (e.target === els.modeConfirmBar) closeConfirmDialog(false);
      });
      els.confirmSwitchBtn.addEventListener("click", () => {
        const fn = pendingConfirmCallback;
        closeConfirmDialog(true);
        if (typeof fn === "function") fn();
      });

      /* =========================================================
9. 計時核心（時間戳計算、與光波解耦之輕量時間更新、自動心流延展、暫停輕喚）
         ========================================================= */
      let tickInterval = null;
      let breakGuideInterval = null;
      let breakGuideIndex = 0;
      let titleFlashInterval = null;
      let titleFlashToggle = false;
      let renderedPausePhase = null;
      let lastPausedElapsedSec = -1;
      let lastRenderedRunningSec = -1;
      let lastRenderedFlowSec = -1;
      let pausedRemainingMs = null;

      function stopTitleFlash() {
        if (titleFlashInterval) {
          clearInterval(titleFlashInterval);
          titleFlashInterval = null;
          titleFlashToggle = false;
        }
      }

      function startTitleFlash(labelA, labelB) {
        stopTitleFlash();
        titleFlashToggle = false;
        document.title = labelA;
        titleFlashInterval = setInterval(() => {
          titleFlashToggle = !titleFlashToggle;
          document.title = titleFlashToggle ? labelB : labelA;
        }, 900);
      }

      function updateTopDate() {
        const today = getDateStr(new Date());
        els.dateDisplay.textContent = formatFullDateWithWeekday(today);
      }

      function checkMidnightRollover() {
        const today = getDateStr(new Date());
        if (state.lastActiveDate !== today) {
          state.lastActiveDate = today;
          updateTopDate();
          saveState();
          renderLedgerTree();
        }
      }

      function stopBreakGuideRotation() {
        if (breakGuideInterval) {
          clearInterval(breakGuideInterval);
          breakGuideInterval = null;
        }
      }

      function startBreakGuideRotation() {
        stopBreakGuideRotation();
        els.breakGuideText.textContent = BREAK_GUIDES[breakGuideIndex % BREAK_GUIDES.length];
        breakGuideInterval = setInterval(() => {
          breakGuideIndex = (breakGuideIndex + 1) % BREAK_GUIDES.length;
          els.breakGuideText.textContent = BREAK_GUIDES[breakGuideIndex];
        }, 18000);
      }

      function getClampedFlowSeconds() {
        if (!state.flowStartTimestamp) return 0;
        return Math.max(0, Math.min(MAX_FLOW_RECORD_SEC, Math.floor((Date.now() - state.flowStartTimestamp) / 1000)));
      }

      function getCurrentDisplaySeconds() {
        if (state.status === "running" && state.endTimestamp) {
          const maxSec = Math.max(1, state.totalDurationSec);
          return Math.max(0, Math.min(maxSec, Math.ceil((state.endTimestamp - Date.now()) / 1000)));
        }
        if (state.status === "flow" && state.flowStartTimestamp) {
          return getClampedFlowSeconds();
        }
        return Math.max(0, Math.floor(state.remainingSec));
      }

      function getElapsedSeconds() {
        if (state.status === "flow" && state.flowStartTimestamp) {
          return Math.max(0, Math.floor((Date.now() - state.flowStartTimestamp) / 1000));
        }
        if (state.status === "running" || state.status === "paused") {
          return Math.max(0, state.totalDurationSec - getCurrentDisplaySeconds());
        }
        return 0;
      }

      function isSwitchGuardActive() {
        if (state.status === "flow") return true;
        if (state.status === "running" || state.status === "paused") {
          return getElapsedSeconds() > 10;
        }
        return false;
      }

      function syncPauseReasonActiveState() {
        const chips = els.pauseReasonsContainer.querySelectorAll(".reason-chip");
        chips.forEach((chip) => {
          chip.classList.toggle("active", chip.dataset.reason === state.pauseReason);
        });
      }

      function renderPauseReasons() {
        const reasons = PAUSE_REASONS[state.phase] || PAUSE_REASONS.focus;
        if (!reasons.includes(state.pauseReason)) {
          state.pauseReason = reasons[0];
        }
        if (renderedPausePhase === state.phase && els.pauseReasonsContainer.children.length === reasons.length) {
          syncPauseReasonActiveState();
          return;
        }
        renderedPausePhase = state.phase;
        els.pauseReasonsContainer.textContent = "";
        reasons.forEach((reason) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = `reason-chip${state.pauseReason === reason ? " active" : ""}`;
          chip.dataset.reason = reason;
          initRippleButtonContent(chip, reason);
          chip.addEventListener("click", () => {
            if (state.pauseReason === reason) return;
            state.pauseReason = reason;
            saveState();
            syncPauseReasonActiveState();
            els.statusText.textContent = `暫停中 · ${state.pauseReason}`;
          });
          els.pauseReasonsContainer.appendChild(chip);
        });
      }

      function updatePausedElapsedOnly() {
        if (state.status !== "paused" || !state.pauseStartTimestamp) return;
        const pausedSec = Math.max(0, Math.floor((Date.now() - state.pauseStartTimestamp) / 1000));
        if (pausedSec === lastPausedElapsedSec) return;
        lastPausedElapsedSec = pausedSec;

        const elapsedStr = formatClock(pausedSec);
        els.pauseElapsedDisplay.textContent = elapsedStr;

        if (!titleFlashInterval) {
          if (pausedSec >= 180) {
            document.title = `✨ 輕喚回神 · 已暫停 ${elapsedStr}`;
          } else {
            document.title = `${formatClock(getCurrentDisplaySeconds())} 已暫停 · 靜謐時光`;
          }
        }
      }

      /* 倒數進行中專屬輕量刷新：僅更新時間與圓環進度，絕不覆寫 #startBtn 類別、結構或內層元素 */
      function updateRunningTimerOnly() {
        if (state.status !== "running") return;
        const sec = getCurrentDisplaySeconds();
        if (sec === lastRenderedRunningSec) return;
        lastRenderedRunningSec = sec;

        const formatted = formatClock(sec);
        els.timerDisplay.textContent = formatted;

        const total = Math.max(1, state.totalDurationSec);
        const progress = Math.max(0, Math.min(1, 1 - sec / total));
        els.ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));

        if (!titleFlashInterval) {
          const isBreak = state.phase === "break";
          document.title = `${formatted} ${isBreak ? "小憩中" : "專注中"} · 靜謐時光`;
        }
      }

      /* 心流延展專屬輕量刷新：僅更新正向累加時間、純淨心流狀態框與標題，絕不干擾按鍵光波層 */
      function updateFlowTimerOnly() {
        if (state.status !== "flow") return;
        const sec = getCurrentDisplaySeconds();
        if (sec === lastRenderedFlowSec) return;
        lastRenderedFlowSec = sec;

        const rawClock = formatClock(sec);
        const formatted = `+${rawClock}`;
        els.timerDisplay.textContent = formatted;
        els.flowElapsedDisplay.textContent = rawClock;
        if (!titleFlashInterval) {
          document.title = `${formatted} 心流延展 · 靜謐時光`;
        }
      }

      function renderTimerUI() {
        const modeLabel = MODE_CONFIGS[state.mode].label;
        const sec = getCurrentDisplaySeconds();
        const isBreak = state.phase === "break";
        const isFlow = state.status === "flow";

        els.ringProgress.classList.toggle("is-break", !isFlow && isBreak);
        els.ringProgress.classList.toggle("is-flow", isFlow);
        els.timerBadge.classList.toggle("is-break", !isFlow && isBreak);
        els.timerBadge.classList.toggle("is-flow", isFlow);
        els.startBtn.classList.toggle("is-break-btn", !isFlow && isBreak);
        els.startBtn.classList.toggle("is-flow-btn", isFlow);

        if (isFlow) {
          lastRenderedFlowSec = sec;
          lastRenderedRunningSec = -1;
          els.timerBadge.textContent = "心流延展 · 餘韻累加";
          els.ringProgress.style.strokeDashoffset = "0";
          const rawClock = formatClock(sec);
          const formatted = `+${rawClock}`;
          els.timerDisplay.textContent = formatted;
          els.flowElapsedDisplay.textContent = rawClock;
          els.statusText.textContent = "思緒清澈流動，從容延續";
          if (!titleFlashInterval) document.title = `${formatted} 心流延展 · 靜謐時光`;
          setButtonLabel(els.startBtn, "結束延展並進入小憩");
          els.startBtn.disabled = false;
          els.resetBtn.disabled = false;
        } else {
          lastRenderedFlowSec = -1;
          els.timerBadge.textContent = `${modeLabel} · ${isBreak ? "小憩" : "專注"}`;
          const formatted = formatClock(sec);
          els.timerDisplay.textContent = formatted;

          const total = Math.max(1, state.totalDurationSec);
          const progress = Math.max(0, Math.min(1, 1 - sec / total));
          els.ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));

          if (state.status === "running") {
            lastRenderedRunningSec = sec;
            els.statusText.textContent = isBreak ? "放慢呼吸，輕輕舒展身心" : "此刻安靜前行，不必急躁";
            if (!titleFlashInterval) document.title = `${formatted} ${isBreak ? "小憩中" : "專注中"} · 靜謐時光`;
            setButtonLabel(els.startBtn, "暫停");
            els.startBtn.disabled = false;
            els.resetBtn.disabled = false;
          } else if (state.status === "paused") {
            lastRenderedRunningSec = -1;
            const pausedSec = state.pauseStartTimestamp
              ? Math.max(0, Math.floor((Date.now() - state.pauseStartTimestamp) / 1000))
              : 0;
            const reasons = PAUSE_REASONS[state.phase] || PAUSE_REASONS.focus;
            if (!reasons.includes(state.pauseReason)) {
              state.pauseReason = reasons[0];
            }
            lastPausedElapsedSec = pausedSec;
            els.pauseElapsedDisplay.textContent = formatClock(pausedSec);
            els.statusText.textContent = `暫停中 · ${state.pauseReason}`;
            if (!titleFlashInterval) {
              if (pausedSec >= 180) {
                document.title = `✨ 輕喚回神 · 已暫停 ${formatClock(pausedSec)}`;
              } else {
                document.title = `${formatted} 已暫停 · 靜謐時光`;
              }
            }
            setButtonLabel(els.startBtn, "繼續計時");
            els.startBtn.disabled = false;
            els.resetBtn.disabled = false;
          } else {
            lastRenderedRunningSec = -1;
            els.statusText.textContent = isBreak ? "放慢呼吸，迎接小憩" : "靜心準備，隨時啟程";
            if (!titleFlashInterval) document.title = `${formatted} · 靜謐時光`;
            setButtonLabel(els.startBtn, isBreak ? "開始小憩" : "開始專注");
            els.startBtn.disabled = false;
            els.resetBtn.disabled = true;
          }
        }

        els.flowChoiceBox.classList.toggle("is-open", false);
        els.flowPanel.classList.toggle("is-open", isFlow);
        els.pausePanel.classList.toggle("is-open", state.status === "paused");
        if (state.status === "paused") {
          renderPauseReasons();
        } else {
          lastPausedElapsedSec = -1;
        }
        const showBreakGuide = state.phase === "break" && (state.status === "running" || state.status === "paused");
        els.breakGuideBox.classList.toggle("is-open", showBreakGuide);
        if (showBreakGuide && !breakGuideInterval) {
          startBreakGuideRotation();
        } else if (!showBreakGuide && breakGuideInterval) {
          stopBreakGuideRotation();
        }

        els.phaseFocusBtn.classList.toggle("active-focus", state.phase === "focus");
        els.phaseBreakBtn.classList.toggle("active-break", state.phase === "break");
        els.modeTabs.forEach((tab) => {
          const active = tab.dataset.mode === state.mode;
          tab.classList.toggle("active", active);
          tab.setAttribute("aria-selected", String(active));
        });
        els.customPanel.classList.toggle("is-open", state.mode === "custom");
        els.customSubLabel.textContent = `${state.customFocus}分 · ${state.customBreak}分`;
      }

      function handleCountdownFinished() {
        const finishedPhase = state.phase;
        state.endTimestamp = null;
        state.remainingSec = 0;
        AudioEngine.playChime(false);

        if (navigator.vibrate) {
          try {
            navigator.vibrate([200, 100, 200]);
          } catch (e) {
            // Ignore vibration restriction
          }
        }

        if (finishedPhase === "focus") {
          addFocusRecord(state.totalDurationSec, true);
          state.status = "flow";
          state.flowStartTimestamp = Date.now();
          state.pauseStartTimestamp = null;
          state.pauseNudgeTriggered = false;
          startTitleFlash("🔔 專注完成 · 心流延展中", "✨ 持續專注 · 靜謐時光");
        } else {
          state.status = "idle";
          state.phase = "focus";
          const nextSec = getModeMinutes(state.mode, "focus") * 60;
          state.totalDurationSec = nextSec;
          state.remainingSec = nextSec;
          startTitleFlash("🔔 小憩結束 · 靜謐時光", "✨ 準備啟程 · 靜謐時光");
        }
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function runTick() {
        checkMidnightRollover();

        if (state.status === "running" && state.endTimestamp) {
          const nowMs = Date.now();
          let diffMs = state.endTimestamp - nowMs;
          const maxMs = Math.max(1, state.totalDurationSec) * 1000;
          if (diffMs > maxMs) {
            const safeRemSec = Math.min(state.totalDurationSec, Math.max(1, state.remainingSec));
            state.endTimestamp = nowMs + safeRemSec * 1000;
            diffMs = state.endTimestamp - nowMs;
            saveState();
          }
          if (diffMs <= 0) {
            handleCountdownFinished();
            return;
          }
          state.remainingSec = Math.ceil(diffMs / 1000);
          updateRunningTimerOnly();
        } else if (state.status === "flow" && state.flowStartTimestamp) {
          if (state.flowStartTimestamp > Date.now() + 5000) {
            state.flowStartTimestamp = Date.now();
            saveState();
          }
          updateFlowTimerOnly();
        } else if (state.status === "paused" && state.pauseStartTimestamp) {
          if (state.pauseStartTimestamp > Date.now() + 5000) {
            state.pauseStartTimestamp = Date.now();
            saveState();
          }
          const pausedSec = Math.max(0, Math.floor((Date.now() - state.pauseStartTimestamp) / 1000));
          if (pausedSec >= 180 && !state.pauseNudgeTriggered) {
            state.pauseNudgeTriggered = true;
            saveState();
            els.mainCard.classList.remove("gentle-nudge");
            void els.mainCard.offsetWidth;
            els.mainCard.classList.add("gentle-nudge");
            AudioEngine.playChime(true);
          }
          updatePausedElapsedOnly();
        }

        tickPartnerDisplay();
      }

      function startTickLoop() {
        if (tickInterval) clearInterval(tickInterval);
        tickInterval = setInterval(runTick, 250);
      }

      function startTimer() {
        stopTitleFlash();
        closeConfirmDialog(true);
        AudioEngine.unlockAudio();
        els.mainCard.classList.remove("gentle-nudge");

        if (state.status === "flow") {
          finishFlowAndEnterBreak();
          return;
        }
        if (state.status === "running") {
          pauseTimer();
          return;
        }

        if (state.status === "awaitingChoice" || state.remainingSec <= 0) {
          const sec = getModeMinutes(state.mode, state.phase) * 60;
          state.totalDurationSec = sec;
          state.remainingSec = sec;
          pausedRemainingMs = null;
        }

        const resumeMs = (state.status === "paused" && pausedRemainingMs !== null && pausedRemainingMs > 0)
          ? pausedRemainingMs
          : state.remainingSec * 1000;
        pausedRemainingMs = null;

        state.status = "running";
        state.endTimestamp = Date.now() + resumeMs;
        state.pauseStartTimestamp = null;
        state.pauseNudgeTriggered = false;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function pauseTimer() {
        stopTitleFlash();
        if (state.status !== "running") return;
        const diffMs = state.endTimestamp ? (state.endTimestamp - Date.now()) : 0;
        if (diffMs <= 0) {
          handleCountdownFinished();
          return;
        }
        const maxMs = Math.max(1, state.totalDurationSec) * 1000;
        const clampedMs = Math.min(maxMs, diffMs);
        pausedRemainingMs = clampedMs;
        state.remainingSec = Math.ceil(clampedMs / 1000);
        state.endTimestamp = null;
        state.status = "paused";
        state.pauseStartTimestamp = Date.now();
        state.pauseNudgeTriggered = false;
        lastPausedElapsedSec = -1;
        const reasons = PAUSE_REASONS[state.phase] || PAUSE_REASONS.focus;
        if (!reasons.includes(state.pauseReason)) {
          state.pauseReason = reasons[0];
        }
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function resetTimer() {
        stopTitleFlash();
        closeConfirmDialog(true);
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");
        if (state.status === "flow" && state.flowStartTimestamp) {
          const extraSec = getClampedFlowSeconds();
          if (extraSec >= 10) {
            addFocusRecord(extraSec, false);
          }
        }
        const sec = getModeMinutes(state.mode, state.phase) * 60;
        state.status = "idle";
        state.totalDurationSec = sec;
        state.remainingSec = sec;
        state.endTimestamp = null;
        state.flowStartTimestamp = null;
        state.pauseStartTimestamp = null;
        state.pauseNudgeTriggered = false;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function enterFlowMode() {
        stopTitleFlash();
        AudioEngine.unlockAudio();
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");
        state.status = "flow";
        state.flowStartTimestamp = Date.now();
        state.endTimestamp = null;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function finishFlowAndEnterBreak() {
        stopTitleFlash();
        AudioEngine.unlockAudio();
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");
        if (state.status === "flow" && state.flowStartTimestamp) {
          const extraSec = getClampedFlowSeconds();
          if (extraSec > 0) {
            addFocusRecord(extraSec, false);
          }
        }
        state.flowStartTimestamp = null;
        state.phase = "break";
        state.pauseReason = PAUSE_REASONS.break[0];
        const breakSec = getModeMinutes(state.mode, "break") * 60;
        state.totalDurationSec = breakSec;
        state.remainingSec = breakSec;
        state.status = "running";
        state.endTimestamp = Date.now() + breakSec * 1000;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function enterBreakFromChoice() {
        stopTitleFlash();
        AudioEngine.unlockAudio();
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");
        state.phase = "break";
        state.pauseReason = PAUSE_REASONS.break[0];
        const breakSec = getModeMinutes(state.mode, "break") * 60;
        state.totalDurationSec = breakSec;
        state.remainingSec = breakSec;
        state.status = "running";
        state.endTimestamp = Date.now() + breakSec * 1000;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      /* 進行中切換防呆確認鎖 */
      function requestGuardedSwitch(actionFn, onCancelFn) {
        if (isSwitchGuardActive()) {
          openConfirmDialog({
            message: SWITCH_GUARD_MSG,
            cancelText: "繼續目前",
            confirmText: "確認切換",
            onConfirm: actionFn,
            onCancel: onCancelFn
          });
        } else {
          actionFn();
        }
      }

      function applyMode(newMode) {
        stopTitleFlash();
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");
        if (state.status === "flow" && state.flowStartTimestamp) {
          const extraSec = getClampedFlowSeconds();
          if (extraSec > 0) addFocusRecord(extraSec, false);
        }
        state.mode = newMode;
        state.phase = "focus";
        state.pauseReason = PAUSE_REASONS.focus[0];
        state.status = "idle";
        const sec = getModeMinutes(newMode, "focus") * 60;
        state.totalDurationSec = sec;
        state.remainingSec = sec;
        state.endTimestamp = null;
        state.flowStartTimestamp = null;
        state.pauseStartTimestamp = null;
        state.pauseNudgeTriggered = false;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      function applyPhase(newPhase) {
        stopTitleFlash();
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");
        if (state.status === "flow" && state.flowStartTimestamp) {
          const extraSec = getClampedFlowSeconds();
          if (extraSec > 0) addFocusRecord(extraSec, false);
        }
        state.phase = newPhase;
        state.pauseReason = (PAUSE_REASONS[newPhase] || PAUSE_REASONS.focus)[0];
        state.status = "idle";
        const sec = getModeMinutes(state.mode, newPhase) * 60;
        state.totalDurationSec = sec;
        state.remainingSec = sec;
        state.endTimestamp = null;
        state.flowStartTimestamp = null;
        state.pauseStartTimestamp = null;
        state.pauseNudgeTriggered = false;
        saveState();
        renderTimerUI();
        sendPeerSync();
      }

      els.modeTabs.forEach((tab) => {
        tab.addEventListener("click", () => {
          const target = tab.dataset.mode;
          if (target === state.mode) return;
          requestGuardedSwitch(() => applyMode(target));
        });
      });

      els.phaseFocusBtn.addEventListener("click", () => {
        if (state.phase === "focus" && state.status !== "flow") return;
        requestGuardedSwitch(() => applyPhase("focus"));
      });

      els.phaseBreakBtn.addEventListener("click", () => {
        if (state.phase === "break") return;
        requestGuardedSwitch(() => applyPhase("break"));
      });

      [els.customFocusInput, els.customBreakInput].forEach((inp) => {
        inp.addEventListener("input", () => {
          const cleaned = inp.value.replace(/[^0-9]/g, "");
          if (inp.value !== cleaned) inp.value = cleaned;
        });
        inp.addEventListener("blur", () => {
          inp.value = String(sanitizeMinutes(inp.value));
        });
      });

      els.applyCustomBtn.addEventListener("click", () => {
        const f = sanitizeMinutes(els.customFocusInput.value);
        const b = sanitizeMinutes(els.customBreakInput.value);
        els.customFocusInput.value = String(f);
        els.customBreakInput.value = String(b);
        requestGuardedSwitch(
          () => {
            state.customFocus = f;
            state.customBreak = b;
            applyMode("custom");
          },
          () => {
            els.customFocusInput.value = String(state.customFocus);
            els.customBreakInput.value = String(state.customBreak);
          }
        );
      });

      els.startBtn.addEventListener("click", startTimer);
      els.resetBtn.addEventListener("click", resetTimer);
      els.enterFlowBtn.addEventListener("click", enterFlowMode);
      els.enterBreakBtn.addEventListener("click", enterBreakFromChoice);

      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
          stopTitleFlash();
          runTick();
          if (peerConn && peerConn.open) {
            heartbeatGraceUntil = Date.now() + HEARTBEAT_WAKE_GRACE_MS;
            try {
              peerConn.send({ type: "ping", ts: Date.now() });
            } catch (e) {}
            sendPeerSync(false);
          }
          if (peerRoomState === "hosting" && peerInstance && peerInstance.disconnected && !peerInstance.destroyed) {
            try {
              peerInstance.reconnect();
            } catch (e) {}
          }
        }
      });

      window.addEventListener("focus", () => {
        stopTitleFlash();
        if (state.status === "paused") {
          updatePausedElapsedOnly();
        } else if (state.status === "running") {
          updateRunningTimerOnly();
        } else if (state.status === "flow") {
          updateFlowTimerOnly();
        } else {
          renderTimerUI();
        }
      });

      /* =========================================================
10. 思緒寄存處（主畫面防分心、60 字即時統計與上限微震防呆）
         ========================================================= */
      let thoughtsOpen = false;
      let lastShakeAt = 0;
      let thoughtShakeTimer = null;

      function updateThoughtCharCounter() {
        const len = els.thoughtInput.value.length;
        els.thoughtCharCount.textContent = `${len} / ${THOUGHT_MAX_LEN}`;
        els.thoughtCharCount.classList.toggle("is-warn", len >= 51 && len < THOUGHT_MAX_LEN);
        els.thoughtCharCount.classList.toggle("is-limit", len >= THOUGHT_MAX_LEN);
      }

      function triggerThoughtShake() {
        const now = Date.now();
        if (now - lastShakeAt < 180) return;
        lastShakeAt = now;
        if (thoughtShakeTimer) clearTimeout(thoughtShakeTimer);
        els.thoughtInput.classList.remove("is-limit-shake");
        void els.thoughtInput.offsetWidth;
        els.thoughtInput.classList.add("is-limit-shake");
        thoughtShakeTimer = setTimeout(() => {
          els.thoughtInput.classList.remove("is-limit-shake");
        }, 260);
      }

      function hasNoSelection(inputEl) {
        return inputEl.selectionStart === inputEl.selectionEnd;
      }

      els.thoughtInput.addEventListener("input", updateThoughtCharCounter);

      els.thoughtInput.addEventListener("beforeinput", (e) => {
        if (!e.inputType || !e.inputType.startsWith("insert")) return;
        if (els.thoughtInput.value.length >= THOUGHT_MAX_LEN && hasNoSelection(els.thoughtInput)) {
          triggerThoughtShake();
        }
      });

      els.thoughtInput.addEventListener("keydown", (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
        if (e.key && e.key.length === 1 && els.thoughtInput.value.length >= THOUGHT_MAX_LEN && hasNoSelection(els.thoughtInput)) {
          triggerThoughtShake();
        }
      });

      els.thoughtInput.addEventListener("paste", (e) => {
        const pasted = (e.clipboardData || window.clipboardData)?.getData("text") || "";
        const selectedLen = Math.abs((els.thoughtInput.selectionEnd || 0) - (els.thoughtInput.selectionStart || 0));
        if (els.thoughtInput.value.length - selectedLen + pasted.length > THOUGHT_MAX_LEN) {
          triggerThoughtShake();
        }
      });

      function renderThoughts() {
        const count = state.thoughts.length;
        els.thoughtCountText.textContent = count > 0 ? `已寄存 ${count} 則思緒，休息時再從容處理` : "目前無寄存思緒";
        els.toggleThoughtListBtn.style.display = count > 0 ? "inline-flex" : "none";
        setButtonLabel(els.toggleThoughtListBtn, thoughtsOpen ? "收起清單" : "展開檢視");
        els.thoughtList.classList.toggle("is-open", thoughtsOpen && count > 0);
        els.thoughtList.textContent = "";

        state.thoughts.forEach((item) => {
          const row = document.createElement("div");
          row.className = "thought-item";

          const span = document.createElement("span");
          span.className = "thought-item-text";
          span.textContent = item.text;

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "icon-del-btn";
          delBtn.setAttribute("aria-label", "移除此則思緒");
          initRippleButtonContent(delBtn, "×");
          delBtn.addEventListener("click", () => {
            state.thoughts = state.thoughts.filter((t) => t.id !== item.id);
            saveState();
            renderThoughts();
          });

          row.appendChild(span);
          row.appendChild(delBtn);
          els.thoughtList.appendChild(row);
        });
      }

      els.thoughtForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = sanitizeDisplayText(els.thoughtInput.value, THOUGHT_MAX_LEN);
        if (!text) return;
        state.thoughts.unshift({ id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text });
        els.thoughtInput.value = "";
        updateThoughtCharCounter();
        saveState();
        renderThoughts();
      });

      els.toggleThoughtListBtn.addEventListener("click", () => {
        thoughtsOpen = !thoughtsOpen;
        renderThoughts();
      });

      /* =========================================================
11. 側滑抽屜開關（桌面端保留捲動軸、零 paddingRight 補償、零畫面水平跳動）
         ========================================================= */
      function openDrawer() {
        document.body.classList.add("drawer-open");
        els.drawerBackdrop.classList.add("is-open");
        els.sideDrawer.classList.add("is-open");
        els.sideDrawer.setAttribute("aria-hidden", "false");
        els.openDrawerBtn.setAttribute("aria-expanded", "true");
      }

      function closeDrawer() {
        if (document.activeElement && els.sideDrawer.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        document.body.classList.remove("drawer-open");
        els.drawerBackdrop.classList.remove("is-open");
        els.sideDrawer.classList.remove("is-open");
        els.sideDrawer.setAttribute("aria-hidden", "true");
        els.openDrawerBtn.setAttribute("aria-expanded", "false");
      }

      els.openDrawerBtn.addEventListener("click", openDrawer);
      els.closeDrawerBtn.addEventListener("click", closeDrawer);
      els.drawerBackdrop.addEventListener("click", closeDrawer);
      els.currentFocusBar.addEventListener("click", openDrawer);

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (els.modeConfirmBar.classList.contains("is-open")) {
            closeConfirmDialog(false);
          } else if (els.sideDrawer.classList.contains("is-open")) {
            closeDrawer();
          }
        }
      });

      /* =========================================================
12. 今日心緒手札管理（純 textContent 渲染防 XSS + 取消完成自動恢復主畫面焦點 + 切換防呆鎖）
         ========================================================= */
      let lastCompletedActiveTaskId = null;

      function renderCurrentFocusBar() {
        const active = state.tasks.find((t) => t.id === state.activeTaskId && !t.done);
        els.currentFocusText.textContent = active ? active.text : "安放思緒，靜享眼前這一刻";
      }

      function renderTasks() {
        renderCurrentFocusBar();
        els.taskList.textContent = "";
        if (state.tasks.length === 0) {
          const empty = document.createElement("div");
          empty.className = "section-sub";
          empty.textContent = "尚無手札項目，寫下一件今天想溫柔完成的事吧。";
          els.taskList.appendChild(empty);
          return;
        }

        state.tasks.forEach((task) => {
          const item = document.createElement("div");
          item.className = `task-item${task.id === state.activeTaskId ? " is-selected" : ""}`;

          const checkBtn = document.createElement("button");
          checkBtn.type = "button";
          checkBtn.className = `task-check${task.done ? " is-done" : ""}`;
          checkBtn.setAttribute("aria-label", task.done ? "標記為未完成" : "標記為已完成");
          initRippleButtonContent(checkBtn, task.done ? "✓" : "");
          checkBtn.addEventListener("click", () => {
            task.done = !task.done;
            if (task.done) {
              if (state.activeTaskId === task.id) {
                lastCompletedActiveTaskId = task.id;
                const next = state.tasks.find((t) => !t.done);
                state.activeTaskId = next ? next.id : null;
              }
            } else {
              if (lastCompletedActiveTaskId === task.id || !state.activeTaskId) {
                state.activeTaskId = task.id;
                lastCompletedActiveTaskId = null;
              }
            }
            saveState();
            renderTasks();
          });

          const textBtn = document.createElement("button");
          textBtn.type = "button";
          textBtn.className = `task-text-btn${task.done ? " is-done" : ""}`;
          initRippleButtonContent(textBtn, task.text);
          textBtn.addEventListener("click", () => {
            if (task.done || state.activeTaskId === task.id) return;
            if (isSwitchGuardActive()) {
              requestGuardedSwitch(() => {
                lastCompletedActiveTaskId = null;
                state.activeTaskId = task.id;
                resetTimer();
                renderTasks();
              });
            } else {
              lastCompletedActiveTaskId = null;
              state.activeTaskId = task.id;
              saveState();
              renderTasks();
            }
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "icon-del-btn";
          delBtn.setAttribute("aria-label", "刪除項目");
          initRippleButtonContent(delBtn, "×");
          delBtn.addEventListener("click", () => {
            state.tasks = state.tasks.filter((t) => t.id !== task.id);
            if (lastCompletedActiveTaskId === task.id) {
              lastCompletedActiveTaskId = null;
            }
            if (state.activeTaskId === task.id) {
              const next = state.tasks.find((t) => !t.done);
              state.activeTaskId = next ? next.id : null;
            }
            saveState();
            renderTasks();
          });

          item.appendChild(checkBtn);
          item.appendChild(textBtn);
          item.appendChild(delBtn);
          els.taskList.appendChild(item);
        });
      }

      els.taskForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = sanitizeDisplayText(els.taskInput.value, 50);
        if (!text) return;
        const newTask = { id: `tk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text, done: false };
        state.tasks.unshift(newTask);
        if (!state.activeTaskId) state.activeTaskId = newTask.id;
        els.taskInput.value = "";
        saveState();
        renderTasks();
      });

      /* =========================================================
13. 環境聲景 UI 綁定
         ========================================================= */
      function renderSoundUI() {
        els.soundBtns.forEach((btn) => {
          btn.classList.toggle("active", btn.dataset.sound === state.soundMode);
        });
        els.volumeSlider.value = String(state.volume);
        els.volumeValue.textContent = `${state.volume}%`;
      }

      els.soundBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          AudioEngine.unlockAudio();
          state.soundMode = btn.dataset.sound;
          saveState();
          renderSoundUI();
          AudioEngine.setSoundscape(state.soundMode, state.volume);
        });
      });

      els.volumeSlider.addEventListener("input", () => {
        state.volume = Number(els.volumeSlider.value);
        els.volumeValue.textContent = `${state.volume}%`;
        saveState();
        AudioEngine.updateVolume(state.volume);
      });

      els.testChimeBtn.addEventListener("click", () => {
        AudioEngine.unlockAudio();
        AudioEngine.playChime(false);
      });

      /* =========================================================
14. 光陰足跡：四層動態懶加載折疊帳本
         ========================================================= */
      function buildLedgerHierarchy() {
        const years = {};
        let grandSeconds = 0;
        let grandSessions = 0;

        Object.keys(state.ledger).forEach((dateStr) => {
          if (!isValidDateStr(dateStr)) return;
          const rec = state.ledger[dateStr];
          if (!rec || typeof rec.seconds !== "number" || !Number.isFinite(rec.seconds) || typeof rec.sessions !== "number" || !Number.isFinite(rec.sessions)) return;
          if (rec.seconds <= 0 && rec.sessions <= 0) return;
          const parts = dateStr.split("/");
          if (parts.length !== 3) return;
          const [year, month] = parts;
          const wk = getMonthWeekRange(dateStr);

          grandSeconds += rec.seconds;
          grandSessions += rec.sessions;

          if (!years[year]) years[year] = { seconds: 0, sessions: 0, months: {} };
          years[year].seconds += rec.seconds;
          years[year].sessions += rec.sessions;

          if (!years[year].months[month]) years[year].months[month] = { seconds: 0, sessions: 0, weeks: {} };
          years[year].months[month].seconds += rec.seconds;
          years[year].months[month].sessions += rec.sessions;

          if (!years[year].months[month].weeks[wk.key]) {
            years[year].months[month].weeks[wk.key] = { seconds: 0, sessions: 0, startDay: wk.startDay, days: {} };
          }
          years[year].months[month].weeks[wk.key].seconds += rec.seconds;
          years[year].months[month].weeks[wk.key].sessions += rec.sessions;
          years[year].months[month].weeks[wk.key].days[dateStr] = rec;
        });

        return { years, grandSeconds, grandSessions };
      }

      function createTreeNode(label, seconds, sessions, defaultOpen, renderChildrenFn) {
        const node = document.createElement("div");
        node.className = "tree-node";

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "tree-toggle";

        const left = document.createElement("span");
        left.className = "tree-left";
        const caret = document.createElement("span");
        caret.className = "tree-caret";
        caret.textContent = "▸";
        const text = document.createElement("span");
        text.textContent = label;
        left.appendChild(caret);
        left.appendChild(text);

        const right = document.createElement("span");
        right.className = "tree-right";
        right.textContent = `${formatDurationZh(Math.floor(seconds / 60))} · ${sessions} 輪`;

        toggleBtn.appendChild(left);
        toggleBtn.appendChild(right);
        node.appendChild(toggleBtn);

        let childrenContainer = null;
        let isOpen = false;

        function setOpen(open) {
          isOpen = open;
          toggleBtn.classList.toggle("is-expanded", isOpen);
          if (isOpen) {
            if (!childrenContainer) {
              childrenContainer = document.createElement("div");
              childrenContainer.className = "tree-children";
              renderChildrenFn(childrenContainer);
              node.appendChild(childrenContainer);
            }
          } else if (childrenContainer) {
            node.removeChild(childrenContainer);
            childrenContainer = null;
          }
        }

        toggleBtn.addEventListener("click", () => setOpen(!isOpen));
        if (defaultOpen) setOpen(true);

        return node;
      }

      function renderLedgerTree() {
        const { years, grandSeconds } = buildLedgerHierarchy();
        els.ledgerSummaryBadge.textContent = `總計 ${formatDurationZh(Math.floor(grandSeconds / 60))}`;
        els.ledgerTree.textContent = "";

        const yearKeys = Object.keys(years).sort((a, b) => Number(b) - Number(a));
        if (yearKeys.length === 0) {
          const empty = document.createElement("div");
          empty.className = "section-sub";
          empty.textContent = "完成第一輪專注後，光陰足跡將在此溫柔留存。";
          els.ledgerTree.appendChild(empty);
          return;
        }

        const today = getDateStr(new Date());
        const [curYear, curMonth] = today.split("/");
        const curWeekKey = getMonthWeekRange(today).key;

        yearKeys.forEach((yKey) => {
          const yData = years[yKey];
          const isCurYear = yKey === curYear;
          const yNode = createTreeNode(`${yKey} 年`, yData.seconds, yData.sessions, isCurYear, (yContainer) => {
            const monthKeys = Object.keys(yData.months).sort((a, b) => Number(b) - Number(a));
            monthKeys.forEach((mKey) => {
              const mData = yData.months[mKey];
              const isCurMonth = isCurYear && mKey === curMonth;
              const mNode = createTreeNode(`${Number(mKey)} 月`, mData.seconds, mData.sessions, isCurMonth, (mContainer) => {
                const weekKeys = Object.keys(mData.weeks).sort((a, b) => mData.weeks[b].startDay - mData.weeks[a].startDay);
                weekKeys.forEach((wKey) => {
                  const wData = mData.weeks[wKey];
                  const isCurWeek = isCurMonth && wKey === curWeekKey;
                  const wNode = createTreeNode(wKey, wData.seconds, wData.sessions, isCurWeek, (wContainer) => {
                    const dayKeys = Object.keys(wData.days).sort((a, b) => b.localeCompare(a));
                    dayKeys.forEach((dKey) => {
                      const dRec = wData.days[dKey];
                      const row = document.createElement("div");
                      row.className = "tree-day-row";
                      const dLeft = document.createElement("span");
                      dLeft.textContent = formatFullDateWithWeekday(dKey);
                      const dRight = document.createElement("span");
                      dRight.textContent = `${formatDurationZh(Math.floor(dRec.seconds / 60))} · ${dRec.sessions} 輪`;
                      row.appendChild(dLeft);
                      row.appendChild(dRight);
                      wContainer.appendChild(row);
                    });
                  });
                  mContainer.appendChild(wNode);
                });
              });
              yContainer.appendChild(mNode);
            });
          });
          els.ledgerTree.appendChild(yNode);
        });
      }

      /* =========================================================
15. 同行時光錄 & 時光印記（永久 profileId 去重 + source 分流自動淨空 + 二次確認移除 + 折疊收合 + TMK1 前綴正規化）
         ========================================================= */
      let markExchangeOpen = false;

      function setMarkPanelOpen(open) {
        markExchangeOpen = Boolean(open);
        els.markExchangePanel.classList.toggle("is-open", markExchangeOpen);
        els.toggleMarkPanelBtn.setAttribute("aria-expanded", String(markExchangeOpen));
        setButtonLabel(
          els.toggleMarkPanelBtn,
          markExchangeOpen ? "收起離線時光印記 ▴" : "離線交換時光印記 ▾"
        );
      }

      els.toggleMarkPanelBtn.addEventListener("click", () => {
        setMarkPanelOpen(!markExchangeOpen);
      });

      function normalizeTimeMarkInput(rawStr) {
        const raw = String(rawStr || "").replace(/[\r\n\u200B-\u200D\uFEFF]/g, "").trim();
        const prefixFixed = raw.replace(/^[\s\u3000]*tmk1/i, "TMK1");
        return prefixFixed.replace(/^TMK1\s*([:\-.：])\s*/, (_, sep) => `TMK1${sep === "：" ? ":" : sep}`);
      }

      function encodeTimeMark() {
        const pid = state.profileId || getOrCreatePermanentProfileId();
        const name = sanitizeDisplayText(state.nickname, 16) || generateDefaultNickname();
        const mins = getTotalSelfMinutes();
        const ts = Date.now();
        const payload = {
          v: 1,
          profileId: pid,
          id: pid,
          name,
          mins,
          ts,
          c: computeMarkChecksum(pid, name, mins, ts)
        };
        const json = JSON.stringify(payload);
        const bytes = new TextEncoder().encode(json);
        let bin = "";
        bytes.forEach((b) => { bin += String.fromCharCode(b); });
        return "TMK1:" + btoa(bin);
      }

      function decodeTimeMark(rawStr) {
        const rawInput = String(rawStr || "");
        if (rawInput.length > TIMEMARK_MAX_LEN * 2) {
          return { ok: false, error: "時光印記長度異常，已攔截匯入。" };
        }
        const normalized = normalizeTimeMarkInput(rawInput);
        if (normalized.length > TIMEMARK_MAX_LEN) {
          return { ok: false, error: "時光印記長度異常，已攔截匯入。" };
        }
        const match = normalized.match(/^TMK1[:\-.](.+)$/);
        if (!normalized || !match) {
          return { ok: false, error: "時光印記格式錯誤，請確認是否完整複製（應以 TMK1:、TMK1- 或 TMK1. 開頭）。" };
        }
        try {
          const b64 = match[1].replace(/\s+/g, "");
          if (!/^[A-Za-z0-9+/=]+$/.test(b64)) {
            return { ok: false, error: "時光印記格式錯誤，包含無效字元。" };
          }
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const json = new TextDecoder().decode(bytes);
          const obj = JSON.parse(json);

          if (!obj || obj.v !== 1) {
            return { ok: false, error: "印記版本或格式無效，無法匯入。" };
          }
          const hasProfileId = obj.profileId !== undefined && obj.profileId !== "";
          const hasLegacyId = obj.id !== undefined && obj.id !== "";
          const validProfileId = isSafeProfileId(obj.profileId) ? obj.profileId : "";
          const validLegacyId = isSafeProfileId(obj.id) ? obj.id : "";
          if ((hasProfileId && !validProfileId) || (hasLegacyId && !validLegacyId)) {
            return { ok: false, error: "印記格式錯誤或唯一識別碼無效，無法匯入。" };
          }
          const cleanName = typeof obj.name === "string" ? sanitizeDisplayText(obj.name, 16) : "";
          if (!validProfileId && !validLegacyId && !cleanName) {
            return { ok: false, error: "印記格式錯誤或唯一識別碼無效，無法匯入。" };
          }
          if (!cleanName) {
            return { ok: false, error: "印記缺少夥伴暱稱資訊，格式無效。" };
          }
          if (typeof obj.mins !== "number" || !Number.isFinite(obj.mins) || obj.mins < 0 || obj.mins > 5000000) {
            return { ok: false, error: "印記中的時數數值異常，已攔截匯入。" };
          }
          if (typeof obj.ts !== "number" || !Number.isFinite(obj.ts) || obj.ts <= 0) {
            return { ok: false, error: "印記缺少有效時間戳，已攔截匯入。" };
          }
          if (obj.ts > Date.now() + MAX_FUTURE_TS_SKEW_MS) {
            return { ok: false, error: "印記時間戳異常（超前過多），已攔截匯入。" };
          }
          const cleanMins = Math.floor(obj.mins);
          if (typeof obj.c !== "string" || !obj.c) {
            return { ok: false, error: "時光印記缺少校驗碼，已攔截匯入。" };
          }
          const checksumId = validLegacyId || validProfileId;
          const expected = computeMarkChecksum(checksumId, cleanName, cleanMins, obj.ts);
          if (obj.c !== expected) {
            return { ok: false, error: "時光印記校驗失敗，內容可能已遭截斷或竄改。" };
          }
          return {
            ok: true,
            data: {
              profileId: validProfileId,
              id: validProfileId || validLegacyId,
              name: cleanName,
              mins: cleanMins,
              ts: obj.ts,
              source: "manual"
            }
          };
        } catch (e) {
          return { ok: false, error: "時光印記格式錯誤，無法解析這段字串。" };
        }
      }

      /* 清除所有靜室即時連線產生（source === "room"）之夥伴紀錄，完整保留離線手動匯入（source === "manual"） */
      function purgeRoomCompanions() {
        let removedAny = false;
        Object.keys(state.companions).forEach((k) => {
          const c = state.companions[k];
          if (c && c.source === "room") {
            delete state.companions[k];
            removedAny = true;
          }
        });
        if (removedAny) {
          saveState();
          renderLeaderboard();
        }
      }

      /* 以 profileId 為主鍵（無 profileId 之舊版資料退回暱稱比對）覆蓋更新夥伴，並依來源分流保留／升級 source */
      function upsertCompanion(incoming, allowOlder) {
        const incomingSource = incoming.source === "room" ? "room" : "manual";
        const cleanPid = isSafeProfileId(incoming.profileId) ? incoming.profileId : "";
        const cleanLegacyId = isSafeProfileId(incoming.id) ? incoming.id : "";
        const cleanName = typeof incoming.name === "string" && sanitizeDisplayText(incoming.name, 16)
          ? sanitizeDisplayText(incoming.name, 16)
          : "同行夥伴";
        const cleanMins = typeof incoming.mins === "number" && Number.isFinite(incoming.mins)
          ? Math.min(5000000, Math.max(0, Math.floor(incoming.mins)))
          : 0;
        const rawTs = (typeof incoming.ts === "number" && Number.isFinite(incoming.ts) && incoming.ts > 0)
          ? incoming.ts
          : Date.now();
        const incomingTs = Math.min(rawTs, Date.now() + MAX_FUTURE_TS_SKEW_MS);

        if ((cleanPid && cleanPid === state.profileId) || (!cleanPid && cleanLegacyId && cleanLegacyId === state.profileId)) {
          return { status: "self" };
        }

        let targetKey = "";
        let existing = null;
        let hasManualSource = false;
        const duplicateKeys = [];

        if (cleanPid) {
          targetKey = cleanPid;
          Object.keys(state.companions).forEach((k) => {
            const c = state.companions[k];
            if (!c) return;
            const samePid = k === cleanPid || c.profileId === cleanPid;
            const legacySameId = !c.profileId && cleanLegacyId && (k === cleanLegacyId || c.id === cleanLegacyId);
            const legacySameName = (incomingSource === "manual" || c.source === "room") && !c.profileId && c.name === cleanName;
            if (samePid || legacySameId || legacySameName) {
              if (c.source !== "room") hasManualSource = true;
              if (!existing || (Number(c.ts) || 0) >= (Number(existing.ts) || 0)) {
                existing = c;
              }
              if (k !== targetKey) {
                duplicateKeys.push(k);
              }
            }
          });
        } else {
          Object.keys(state.companions).forEach((k) => {
            const c = state.companions[k];
            if (!c) return;
            if (incomingSource === "room" && c.source !== "room") return;
            if (c.name === cleanName) {
              if (c.source !== "room") hasManualSource = true;
              if (!targetKey) {
                targetKey = k;
                existing = c;
              } else {
                if ((Number(c.ts) || 0) > (Number(existing.ts) || 0)) {
                  existing = c;
                }
                duplicateKeys.push(k);
              }
            }
          });
          if (!targetKey) {
            targetKey = `name:${cleanName}`;
          }
        }

        const resolvedSource = incomingSource === "manual"
          ? "manual"
          : (hasManualSource ? "manual" : "room");

        if (incomingSource === "room" && hasManualSource) {
          return { status: "protected_manual", key: targetKey, existing };
        }

        if (!allowOlder && existing) {
          const existingTs = Number(existing.ts) || 0;
          if (incomingTs < existingTs) {
            if (incomingSource === "manual" && existing.source !== "manual") {
              duplicateKeys.forEach((dupKey) => {
                delete state.companions[dupKey];
              });
              existing.source = "manual";
              state.companions[targetKey] = existing;
              saveState();
              renderLeaderboard();
              return { status: "upgraded", existing };
            }
            return { status: "stale", existing };
          }
          if (incomingTs === existingTs && existing.mins === cleanMins && existing.name === cleanName) {
            if (incomingSource === "manual" && existing.source !== "manual") {
              duplicateKeys.forEach((dupKey) => {
                delete state.companions[dupKey];
              });
              existing.source = "manual";
              state.companions[targetKey] = existing;
              saveState();
              renderLeaderboard();
              return { status: "upgraded", existing };
            }
            return { status: "unchanged", existing };
          }
        }

        duplicateKeys.forEach((dupKey) => {
          delete state.companions[dupKey];
        });

        const record = {
          profileId: cleanPid || (existing && existing.profileId) || "",
          id: cleanPid || cleanLegacyId || targetKey,
          name: cleanName,
          mins: cleanMins,
          ts: incomingTs,
          source: resolvedSource
        };
        state.companions[targetKey] = record;
        saveState();
        renderLeaderboard();
        return {
          status: existing ? "updated" : "added",
          key: targetKey,
          record
        };
      }

      function isCompanionLiveConnected(entry) {
        if (!entry || entry.isSelf || !partnerLive) return false;
        if (entry.profileId && partnerLive.profileId) {
          return entry.profileId === partnerLive.profileId;
        }
        if (!entry.profileId && !partnerLive.profileId) {
          return entry.name === partnerLive.name;
        }
        return entry.key === partnerLive.profileId;
      }

      function removeCompanionByEntry(entry) {
        if (!entry || entry.isSelf) return;
        const isConnectedPartner = isCompanionLiveConnected(entry);
        delete state.companions[entry.key];
        if (entry.profileId) {
          Object.keys(state.companions).forEach((k) => {
            const c = state.companions[k];
            if (k === entry.profileId || (c && c.profileId === entry.profileId)) {
              delete state.companions[k];
            }
          });
        }
        saveState();

        if (isConnectedPartner) {
          if (peerRoomState === "hosting") {
            const closingConn = peerConn;
            if (closingConn && closingConn.peer) {
              kickedPeerIds.add(closingConn.peer);
            }
            if (partnerLive && partnerLive.profileId) {
              kickedProfileIds.add(partnerLive.profileId);
            }
            try {
              if (closingConn && closingConn.open) closingConn.send({ type: "kicked" });
            } catch (e) {}
            clearActiveConnectionOnly(closingConn);
            syncPeerControlsUI();
            setPeerBanner("已移除該夥伴並中斷連線，靜室仍維持開啟，可等待其他夥伴加入：", hostedRoomCode);
          } else if (peerRoomState === "joined") {
            clearPeerResources(true);
            setPeerBanner("已移除該夥伴並中斷共讀連線。", null);
          }
        }

        renderLeaderboard();
      }

      function setMarkFeedback(msg, isError) {
        els.markFeedback.textContent = msg;
        els.markFeedback.classList.toggle("is-error", Boolean(isError));
      }

      function renderLeaderboard() {
        const selfMins = getTotalSelfMinutes();
        const list = [
          {
            key: state.profileId,
            profileId: state.profileId,
            id: state.profileId,
            name: `${state.nickname || "靜室旅人"}（我）`,
            mins: selfMins,
            isSelf: true
          }
        ];

        Object.keys(state.companions).forEach((cid) => {
          const c = state.companions[cid];
          if (!c || typeof c.mins !== "number" || !Number.isFinite(c.mins) || c.mins < 0) return;
          if (cid === state.profileId || c.profileId === state.profileId) return;
          list.push({
            key: cid,
            profileId: c.profileId || "",
            id: c.id || cid,
            name: c.name || "同行夥伴",
            mins: Math.floor(c.mins),
            isSelf: false
          });
        });

        list.sort((a, b) => b.mins - a.mins);
        const topMins = Math.max(1, list[0].mins);

        els.leaderboardList.textContent = "";
        list.forEach((entry, idx) => {
          const item = document.createElement("div");
          item.className = "lb-item";

          const row = document.createElement("div");
          row.className = "lb-row";

          const nameSpan = document.createElement("span");
          nameSpan.className = "lb-name";
          nameSpan.textContent = `${idx + 1}. ${entry.name}`;

          const rightWrap = document.createElement("div");
          rightWrap.className = "lb-row-right";

          const statSpan = document.createElement("span");
          statSpan.className = "lb-stat";
          let diffText = "";
          if (list.length > 1) {
            if (idx === 0) {
              const lead = entry.mins - list[1].mins;
              diffText = lead > 0 ? ` · 領先 ${lead} 分` : " · 並肩同行";
            } else {
              const behind = list[0].mins - entry.mins;
              diffText = behind > 0 ? ` · 距榜首 ${behind} 分` : " · 並肩同行";
            }
          }
          statSpan.textContent = `${formatDurationZh(entry.mins)}${diffText}`;
          rightWrap.appendChild(statSpan);

          if (!entry.isSelf) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "lb-del-btn";
            delBtn.setAttribute("aria-label", `移除夥伴 ${entry.name}`);
            delBtn.title = "移除此夥伴";
            initRippleButtonContent(delBtn, "×");
            delBtn.addEventListener("click", () => {
              const liveNow = isCompanionLiveConnected(entry);
              openConfirmDialog({
                message: liveNow
                  ? `確定要移除「${entry.name}」的同行時光錄嗎？移除後將一併中斷目前的靜室共讀連線。`
                  : `確定要移除「${entry.name}」的同行時光錄嗎？移除後若需恢復，須重新連線或交換時光印記。`,
                cancelText: "取消",
                confirmText: "確認移除",
                onConfirm: () => removeCompanionByEntry(entry)
              });
            });
            rightWrap.appendChild(delBtn);
          }

          row.appendChild(nameSpan);
          row.appendChild(rightWrap);

          const track = document.createElement("div");
          track.className = "lb-bar-track";
          const fill = document.createElement("div");
          fill.className = `lb-bar-fill${entry.isSelf ? "" : " is-partner"}`;
          const pct = entry.mins === 0 ? 4 : Math.max(6, Math.round((entry.mins / topMins) * 100));
          fill.style.width = `${pct}%`;
          track.appendChild(fill);

          item.appendChild(row);
          item.appendChild(track);
          els.leaderboardList.appendChild(item);
        });
      }

      els.copyMarkBtn.addEventListener("click", () => {
        const mark = encodeTimeMark();
        copyTextToClipboard(mark).then((ok) => {
          if (ok) {
            setMarkFeedback("已複製你的時光印記，快分享給同行夥伴吧。", false);
          } else {
            setMarkFeedback("瀏覽器限制自動複製，請手動複製印記。", true);
          }
        });
      });

      els.pasteMarkBtn.addEventListener("click", () => {
        pasteToInput(els.importMarkInput, setMarkFeedback, normalizeTimeMarkInput);
      });

      els.importMarkInput.addEventListener("paste", (e) => {
        const pasted = (e.clipboardData || window.clipboardData)?.getData("text");
        if (typeof pasted === "string" && pasted.trim()) {
          e.preventDefault();
          els.importMarkInput.value = normalizeTimeMarkInput(pasted);
        }
      });

      els.importMarkBtn.addEventListener("click", () => {
        const normalizedInput = normalizeTimeMarkInput(els.importMarkInput.value);
        els.importMarkInput.value = normalizedInput;
        const result = decodeTimeMark(normalizedInput);
        if (!result.ok) {
          setMarkFeedback(result.error, true);
          return;
        }
        const incoming = result.data;
        const outcome = upsertCompanion(incoming, false);
        if (outcome.status === "self") {
          setMarkFeedback("這是你自己的時光印記，無需重複匯入", true);
          return;
        }
        if (outcome.status === "upgraded") {
          els.importMarkInput.value = "";
          setMarkFeedback(`已保留「${outcome.existing.name}」較新的時光紀錄，並設為永久離線印記。`, false);
          return;
        }
        if (outcome.status === "stale") {
          els.importMarkInput.value = "";
          setMarkFeedback(`已保留「${outcome.existing.name}」較新的時光紀錄，未覆蓋舊印記。`, false);
          return;
        }
        if (outcome.status === "unchanged") {
          els.importMarkInput.value = "";
          setMarkFeedback(`已收錄過「${outcome.existing.name}」的這份時光印記，目前已是最新紀錄，無需重複更新。`, false);
          return;
        }

        els.importMarkInput.value = "";
        setMarkFeedback(
          outcome.status === "updated"
            ? `已更新夥伴「${incoming.name}」的最新時光印記（${formatDurationZh(incoming.mins)}）。`
            : `已收錄夥伴「${incoming.name}」的時光印記（${formatDurationZh(incoming.mins)}）。`,
          false
        );
      });

      /* =========================================================
16. 靜室共讀（PeerJS P2P 三態互斥、瞬間快照同步、房主 sessionStorage 恢復、二次確認退出與 10s/25s 心跳偵測）
         ========================================================= */
      const PEER_PREFIX = "quiet-pomodoro-room-077-";
      const PEER_TIMEOUT_MS = 8000;
      const HEARTBEAT_INTERVAL_MS = 10000;
      const HEARTBEAT_TIMEOUT_MS = 25000;
      const HEARTBEAT_WAKE_GRACE_MS = 8000;
      const PEER_SYNC_MIN_INTERVAL_MS = 800;
      const PEER_PING_MIN_INTERVAL_MS = 2000;
      const MAX_PEER_REMAINING_SEC = 24 * 3600;
      let peerRoomState = "idle"; // "idle" | "hosting" | "joined"
      let peerBusy = false;
      let hostedRoomCode = null;
      let peerInstance = null;
      let peerConn = null;
      let peerTimeoutTimer = null;
      let connOpenTimer = null;
      let hostRestoreRetryTimer = null;
      let hostReconnectTimer = null;
      let hostReconnectAttempts = 0;
      let pendingConnStartedAt = 0;
      let peerSyncInterval = null;
      let heartbeatSendInterval = null;
      let heartbeatWatchInterval = null;
      let heartbeatGraceUntil = 0;
      let lastPeerActivityAt = 0;
      let activeConnBoundProfileId = null;
      let lastInboundSyncAt = 0;
      let lastInboundPingAt = 0;
      const kickedPeerIds = new Set();
      const kickedProfileIds = new Set();
      let partnerLive = null;

      function saveHostedRoomSession(code) {
        if (!code) return;
        SafeSessionStorage.set(
          HOST_SESSION_KEY,
          JSON.stringify({ role: "hosting", roomCode: code, ts: Date.now() })
        );
      }

      function clearHostedRoomSession() {
        SafeSessionStorage.clear(HOST_SESSION_KEY);
      }

      function readHostedRoomSession() {
        const raw = SafeSessionStorage.get(HOST_SESSION_KEY);
        if (!raw) return null;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.role === "hosting" && typeof parsed.roomCode === "string" && /^[A-Z0-9]{4,12}$/.test(parsed.roomCode)) {
            return parsed;
          }
        } catch (e) {
          // Ignore corrupted session data
        }
        return null;
      }

      function syncPeerControlsUI() {
        const peerAvailable = typeof Peer !== "undefined";
        const inRoom = peerRoomState === "hosting" || peerRoomState === "joined";
        const hostHasPartner = peerRoomState === "hosting" && Boolean(peerConn && (peerConn.open || partnerLive));

        els.createRoomBtn.style.display = inRoom ? "none" : "";
        els.disconnectPartnerBtn.style.display = hostHasPartner ? "" : "none";
        els.disconnectPartnerBtn.style.flex = hostHasPartner ? "1" : "";
        els.leaveRoomBtn.style.display = inRoom ? "" : "none";
        els.leaveRoomBtn.style.flex = inRoom ? "1" : "";
        els.joinRoomRow.style.display = inRoom ? "none" : "";

        els.createRoomBtn.disabled = !peerAvailable || peerBusy;
        els.joinRoomBtn.disabled = !peerAvailable || peerBusy;
        els.pasteJoinCodeBtn.disabled = !peerAvailable || peerBusy;
        els.joinCodeInput.disabled = !peerAvailable || peerBusy;
      }

      function checkPeerAvailability() {
        syncPeerControlsUI();
        if (typeof Peer === "undefined") {
          els.peerStatusBanner.textContent = "目前處於離線靜謐狀態或連線元件未能載入，靜室共讀暫時休眠；單機專注與所有紀錄皆可正常使用。";
          return false;
        }
        return true;
      }

      function setPeerBanner(text, roomCode) {
        els.peerStatusBanner.textContent = "";
        const msgNode = document.createElement("div");
        msgNode.textContent = text;
        els.peerStatusBanner.appendChild(msgNode);

        if (roomCode) {
          const codeRow = document.createElement("div");
          codeRow.className = "peer-code-row";

          const badge = document.createElement("div");
          badge.className = "peer-room-code";
          badge.textContent = `靜室密語：${roomCode}`;

          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "btn-drawer btn-drawer-soft";
          copyBtn.setAttribute("aria-label", "複製靜室密語");
          initRippleButtonContent(copyBtn, "複製");

          let copyRevertTimer = null;
          copyBtn.addEventListener("click", () => {
            copyTextToClipboard(roomCode).then((ok) => {
              if (copyRevertTimer) clearTimeout(copyRevertTimer);
              setButtonLabel(copyBtn, ok ? "已複製" : "複製失敗");
              copyRevertTimer = setTimeout(() => {
                setButtonLabel(copyBtn, "複製");
                copyRevertTimer = null;
              }, 1500);
            });
          });

          codeRow.appendChild(badge);
          codeRow.appendChild(copyBtn);
          els.peerStatusBanner.appendChild(codeRow);
        }
      }

      function stopHeartbeatMonitors() {
        if (heartbeatSendInterval) {
          clearInterval(heartbeatSendInterval);
          heartbeatSendInterval = null;
        }
        if (heartbeatWatchInterval) {
          clearInterval(heartbeatWatchInterval);
          heartbeatWatchInterval = null;
        }
        heartbeatGraceUntil = 0;
        lastPeerActivityAt = 0;
      }

      function handleHeartbeatTimeout(staleConn) {
        if (peerConn !== staleConn) return;
        if (peerRoomState === "hosting") {
          clearActiveConnectionOnly(staleConn);
          syncPeerControlsUI();
          setPeerBanner("夥伴暫時離線（超過 25 秒未收到回應），靜室仍維持開啟，等待夥伴隨時重連：", hostedRoomCode);
        } else {
          clearPeerResources(true);
          setPeerBanner("夥伴暫時離線（超過 25 秒未收到回應），已清理失效連線，可稍後重新加入。", null);
        }
      }

      function startHeartbeatMonitors(conn) {
        stopHeartbeatMonitors();
        lastPeerActivityAt = Date.now();
        heartbeatSendInterval = setInterval(() => {
          if (peerConn !== conn || !conn.open) return;
          try {
            conn.send({ type: "ping", ts: Date.now() });
          } catch (e) {
            // Ignore transient ping error; watchdog will handle timeout
          }
        }, HEARTBEAT_INTERVAL_MS);

        heartbeatWatchInterval = setInterval(() => {
          if (peerConn !== conn || !lastPeerActivityAt) return;
          if (Date.now() < heartbeatGraceUntil) return;
          if (Date.now() - lastPeerActivityAt > HEARTBEAT_TIMEOUT_MS) {
            handleHeartbeatTimeout(conn);
          }
        }, 2000);
      }

      /* 僅清理單筆 DataConnection，絕不銷毀房主持久化的 Peer 監聽實體，並自動淨空即時夥伴印記 */
      function clearActiveConnectionOnly(targetConn) {
        if (targetConn && peerConn && targetConn !== peerConn) return;
        if (connOpenTimer) {
          clearTimeout(connOpenTimer);
          connOpenTimer = null;
        }
        pendingConnStartedAt = 0;
        activeConnBoundProfileId = null;
        lastInboundSyncAt = 0;
        lastInboundPingAt = 0;
        if (peerSyncInterval) {
          clearInterval(peerSyncInterval);
          peerSyncInterval = null;
        }
        stopHeartbeatMonitors();
        const closingConn = targetConn || peerConn;
        peerConn = null;
        if (closingConn) {
          try { closingConn.close(); } catch (e) {}
        }
        partnerLive = null;
        els.peerPartnerCard.classList.remove("is-open");
        purgeRoomCompanions();
      }

      /* 完整釋放連線與 Peer 實體，退回 idle 狀態並自動淨空即時夥伴印記 */
      function clearPeerResources(keepBannerText) {
        if (peerTimeoutTimer) {
          clearTimeout(peerTimeoutTimer);
          peerTimeoutTimer = null;
        }
        if (hostRestoreRetryTimer) {
          clearTimeout(hostRestoreRetryTimer);
          hostRestoreRetryTimer = null;
        }
        if (hostReconnectTimer) {
          clearTimeout(hostReconnectTimer);
          hostReconnectTimer = null;
        }
        hostReconnectAttempts = 0;
        pendingConnStartedAt = 0;
        kickedPeerIds.clear();
        kickedProfileIds.clear();
        clearActiveConnectionOnly(null);
        if (peerInstance) {
          const oldPeer = peerInstance;
          peerInstance = null;
          try { oldPeer.destroy(); } catch (e) {}
        }
        peerRoomState = "idle";
        peerBusy = false;
        hostedRoomCode = null;
        purgeRoomCompanions();
        syncPeerControlsUI();
        if (!keepBannerText) {
          setPeerBanner("尚未連線，隨時可建立或加入靜室。", null);
        }
      }

      function statusToZh(status, phase) {
        if (status === "running") return phase === "break" ? "小憩中" : "專注中";
        if (status === "paused") return "暫停中";
        if (status === "flow") return "心流延展";
        if (status === "awaitingChoice") return "本輪完成";
        return "靜候開始";
      }

      function buildStateSnapshotPayload(isSnapshot) {
        return {
          type: "sync",
          snapshot: Boolean(isSnapshot),
          profileId: state.profileId,
          userId: state.profileId,
          nickname: sanitizeDisplayText(state.nickname, 16) || generateDefaultNickname(),
          status: state.status,
          phase: state.phase,
          remainingSeconds: getCurrentDisplaySeconds(),
          totalMinutes: getTotalSelfMinutes(),
          ts: Date.now()
        };
      }

      function sendPeerSync(isSnapshot) {
        if (!peerConn || !peerConn.open) return;
        try {
          peerConn.send(buildStateSnapshotPayload(isSnapshot));
        } catch (e) {
          // Ignore transient send error
        }
      }

      function tickPartnerDisplay() {
        if (!partnerLive) return;
        const elapsedSinceSync = Math.max(0, Math.floor((Date.now() - partnerLive.syncedAt) / 1000));
        let displaySec = partnerLive.remainingSeconds;
        if (partnerLive.status === "running") {
          displaySec = Math.max(0, partnerLive.remainingSeconds - elapsedSinceSync);
        } else if (partnerLive.status === "flow") {
          displaySec = partnerLive.remainingSeconds + elapsedSinceSync;
        }

        els.partnerNameText.textContent = partnerLive.name;
        els.partnerStateText.textContent = statusToZh(partnerLive.status, partnerLive.phase);
        els.partnerTimerText.textContent = partnerLive.status === "flow"
          ? `心流 +${formatClock(displaySec)}`
          : `剩餘 ${formatClock(displaySec)}`;
        els.partnerTotalText.textContent = `累積 ${formatDurationZh(partnerLive.totalMinutes)}`;
      }

      function rejectIncomingConnWithReason(conn, reasonType) {
        if (!conn) return;
        let finished = false;
        let fallbackTimer = null;
        const closeNow = () => {
          if (finished) return;
          finished = true;
          if (fallbackTimer) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          try { conn.close(); } catch (e) {}
        };
        const sendAndClose = () => {
          if (finished) return;
          try {
            if (conn.open) conn.send({ type: reasonType });
          } catch (e) {}
          setTimeout(closeNow, 150);
        };
        fallbackTimer = setTimeout(closeNow, 2000);
        if (conn.open) {
          sendAndClose();
        } else if (typeof conn.on === "function") {
          let sent = false;
          conn.on("open", () => {
            if (sent) return;
            sent = true;
            sendAndClose();
          });
        }
      }

      function bindConnection(conn, role) {
        peerConn = conn;
        pendingConnStartedAt = Date.now();
        if (connOpenTimer) {
          clearTimeout(connOpenTimer);
          connOpenTimer = null;
        }

        /* 單次 DataConnection 8000ms 逾時保護（房主端僅清理該筆失敗嘗試，不銷毀房主 Peer） */
        if (role === "host") {
          connOpenTimer = setTimeout(() => {
            if (peerConn === conn && !conn.open) {
              clearActiveConnectionOnly(conn);
              syncPeerControlsUI();
              if (peerRoomState === "hosting" && hostedRoomCode) {
                setPeerBanner("夥伴連線逾時，靜室仍維持開啟，可再次輸入密語重試：", hostedRoomCode);
              }
            }
          }, PEER_TIMEOUT_MS);
        }

        conn.on("open", () => {
          if (peerConn !== conn) return;
          pendingConnStartedAt = 0;
          if (connOpenTimer) {
            clearTimeout(connOpenTimer);
            connOpenTimer = null;
          }
          if (peerTimeoutTimer) {
            clearTimeout(peerTimeoutTimer);
            peerTimeoutTimer = null;
          }

          if (role === "joiner") {
            peerBusy = false;
            peerRoomState = "joined";
            els.joinCodeInput.value = "";
            syncPeerControlsUI();
            setPeerBanner("已與夥伴連線共讀，彼此的專注節奏正溫柔同步。", null);
          } else {
            syncPeerControlsUI();
            setPeerBanner("已與夥伴連線共讀，彼此的專注節奏正溫柔同步。", hostedRoomCode);
          }

          els.peerPartnerCard.classList.add("is-open");
          startHeartbeatMonitors(conn);
          /* 進房瞬間立即互傳一次完整狀態快照 */
          sendPeerSync(true);
          if (peerSyncInterval) clearInterval(peerSyncInterval);
          peerSyncInterval = setInterval(() => sendPeerSync(false), 2500);
        });

        conn.on("data", (data) => {
          if (peerConn !== conn || !data || typeof data !== "object") return;
          const now = Date.now();
          lastPeerActivityAt = now;

          if (data.type === "ping") {
            if (lastInboundPingAt && (now - lastInboundPingAt < PEER_PING_MIN_INTERVAL_MS)) return;
            lastInboundPingAt = now;
            try {
              if (conn.open) conn.send({ type: "pong", ts: now });
            } catch (e) {}
            return;
          }
          if (data.type === "pong") {
            return;
          }
          if (data.type === "room_full") {
            clearPeerResources(true);
            setPeerBanner("該靜室目前已有夥伴共讀中（已滿員），請稍後再試或另開靜室。", null);
            return;
          }
          if (data.type === "kicked") {
            clearPeerResources(true);
            setPeerBanner("房主已結束本次共讀連線。", null);
            return;
          }
          if (data.type !== "sync") return;

          if (lastInboundSyncAt && (now - lastInboundSyncAt < PEER_SYNC_MIN_INTERVAL_MS)) return;
          lastInboundSyncAt = now;

          const partnerPid = isSafeProfileId(data.profileId)
            ? data.profileId
            : (isSafeProfileId(data.userId) ? data.userId : "");

          if (peerRoomState === "hosting" && partnerPid && kickedProfileIds.has(partnerPid)) {
            try {
              if (conn.open) conn.send({ type: "kicked" });
            } catch (e) {}
            clearActiveConnectionOnly(conn);
            syncPeerControlsUI();
            setPeerBanner("已阻擋先前移除的夥伴重新連線，靜室仍維持開啟：", hostedRoomCode);
            return;
          }

          if (activeConnBoundProfileId === null) {
            activeConnBoundProfileId = partnerPid;
          } else if (partnerPid !== activeConnBoundProfileId) {
            return;
          }

          const name = typeof data.nickname === "string" && sanitizeDisplayText(data.nickname, 16)
            ? sanitizeDisplayText(data.nickname, 16)
            : "同行夥伴";
          const mins = typeof data.totalMinutes === "number" && Number.isFinite(data.totalMinutes)
            ? Math.min(5000000, Math.max(0, Math.floor(data.totalMinutes)))
            : 0;
          const remSec = typeof data.remainingSeconds === "number" && Number.isFinite(data.remainingSeconds)
            ? Math.min(MAX_PEER_REMAINING_SEC, Math.max(0, Math.floor(data.remainingSeconds)))
            : 0;
          const safeStatus = ["idle", "running", "paused", "awaitingChoice", "flow"].includes(data.status)
            ? data.status
            : "idle";
          const safePhase = ["focus", "break"].includes(data.phase) ? data.phase : "focus";
          const safeTs = (typeof data.ts === "number" && Number.isFinite(data.ts) && data.ts > 0)
            ? Math.min(data.ts, now + MAX_FUTURE_TS_SKEW_MS)
            : now;

          partnerLive = {
            profileId: partnerPid,
            name,
            status: safeStatus,
            phase: safePhase,
            remainingSeconds: remSec,
            totalMinutes: mins,
            syncedAt: now
          };
          els.peerPartnerCard.classList.add("is-open");
          syncPeerControlsUI();
          tickPartnerDisplay();

          upsertCompanion({
            profileId: partnerPid,
            id: partnerPid,
            name,
            mins,
            ts: safeTs,
            source: "room"
          }, false);
        });

        conn.on("close", () => {
          if (peerConn !== conn) return;
          if (peerRoomState === "hosting") {
            clearActiveConnectionOnly(conn);
            syncPeerControlsUI();
            setPeerBanner("夥伴已離開靜室，房間仍持續開放，可再次輸入密語加入：", hostedRoomCode);
          } else {
            clearPeerResources(true);
            setPeerBanner("夥伴已離開靜室，期待下次再同行。", null);
          }
        });

        conn.on("error", () => {
          if (peerConn !== conn) return;
          if (peerRoomState === "hosting") {
            clearActiveConnectionOnly(conn);
            syncPeerControlsUI();
            setPeerBanner("夥伴連線中斷，靜室仍維持開啟，可再次輸入密語加入：", hostedRoomCode);
          } else {
            clearPeerResources(true);
            setPeerBanner("共讀連線中斷，已恢復單機專注模式。", null);
          }
        });
      }

      function startHostingRoom(preferredCode, isAutoRestore, retryAttempt) {
        if (!checkPeerAvailability()) return;
        if (peerBusy && !isAutoRestore) return;
        clearPeerResources(true);
        const code = preferredCode || generateRoomCode();
        const attempt = retryAttempt || 0;
        peerBusy = true;
        syncPeerControlsUI();
        setPeerBanner(
          isAutoRestore ? `正在恢復原靜室密語 ${code}⋯⋯` : "正在開啟靜室，請稍候⋯⋯",
          null
        );

        peerTimeoutTimer = setTimeout(() => {
          clearPeerResources(true);
          if (isAutoRestore) clearHostedRoomSession();
          setPeerBanner(
            isAutoRestore
              ? "恢復原靜室逾時（8 秒），可重新點擊「建立靜室」。"
              : "建立靜室逾時（8 秒），請確認網路狀態後再試。",
            null
          );
        }, PEER_TIMEOUT_MS);

        try {
          const hostPeer = new Peer(PEER_PREFIX + code);
          peerInstance = hostPeer;

          hostPeer.on("open", () => {
            if (peerInstance !== hostPeer) return;
            if (peerTimeoutTimer) {
              clearTimeout(peerTimeoutTimer);
              peerTimeoutTimer = null;
            }
            if (hostReconnectTimer) {
              clearTimeout(hostReconnectTimer);
              hostReconnectTimer = null;
            }
            hostReconnectAttempts = 0;
            peerBusy = false;
            peerRoomState = "hosting";
            hostedRoomCode = code;
            saveHostedRoomSession(hostedRoomCode);
            syncPeerControlsUI();
            setPeerBanner(
              isAutoRestore
                ? "已自動恢復靜室監聽，原密語持續有效，等待夥伴加入："
                : "靜室已備好，將下方密語傳給夥伴即可共讀：",
              hostedRoomCode
            );
          });

          hostPeer.on("connection", (conn) => {
            if (peerInstance !== hostPeer || peerRoomState !== "hosting") {
              try { conn.close(); } catch (e) {}
              return;
            }
            if (conn.peer && kickedPeerIds.has(conn.peer)) {
              rejectIncomingConnWithReason(conn, "kicked");
              return;
            }
            if (peerConn && peerConn.open) {
              rejectIncomingConnWithReason(conn, "room_full");
              return;
            }
            if (peerConn && !peerConn.open) {
              if (pendingConnStartedAt && (Date.now() - pendingConnStartedAt < 3000)) {
                rejectIncomingConnWithReason(conn, "room_full");
                return;
              }
              clearActiveConnectionOnly(peerConn);
            }
            bindConnection(conn, "host");
          });

          hostPeer.on("disconnected", () => {
            if (peerInstance !== hostPeer || peerRoomState !== "hosting") return;
            if (hostReconnectAttempts < 2) {
              hostReconnectAttempts += 1;
              setPeerBanner("靜室信令短暫中斷，正在嘗試自動恢復監聽⋯⋯（原密語保留）", hostedRoomCode);
              if (hostReconnectTimer) clearTimeout(hostReconnectTimer);
              hostReconnectTimer = setTimeout(() => {
                hostReconnectTimer = null;
                if (peerInstance === hostPeer && !hostPeer.destroyed && hostPeer.disconnected) {
                  try { hostPeer.reconnect(); } catch (e) {}
                }
              }, 1500 * hostReconnectAttempts);
              return;
            }
            clearHostedRoomSession();
            clearPeerResources(true);
            setPeerBanner("與共讀伺服器連線中斷，原靜室已關閉，請重新點擊「建立靜室」。", null);
          });

          hostPeer.on("close", () => {
            if (peerInstance === hostPeer && peerRoomState === "hosting") {
              clearHostedRoomSession();
              clearPeerResources(true);
              setPeerBanner("靜室已中斷關閉，請重新點擊「建立靜室」。", null);
            }
          });

          hostPeer.on("error", (err) => {
            if (peerInstance !== hostPeer) return;
            const errType = err && err.type ? err.type : "";
            /* 房主房間尚未建立成功時，若是重整恢復遇到 unavailable-id 則漸進退避重試最多 3 次 */
            if (peerRoomState !== "hosting") {
              if (isAutoRestore && errType === "unavailable-id" && attempt < 3) {
                const retryDelayMs = 1500 + attempt * 1000;
                clearPeerResources(true);
                setPeerBanner(`正在重新釋放並恢復原靜室 ${code}⋯⋯`, null);
                hostRestoreRetryTimer = setTimeout(() => {
                  hostRestoreRetryTimer = null;
                  startHostingRoom(code, true, attempt + 1);
                }, retryDelayMs);
                return;
              }
              clearPeerResources(true);
              if (isAutoRestore) clearHostedRoomSession();
              setPeerBanner(
                isAutoRestore
                  ? "無法恢復原靜室密語，請重新建立靜室；單機專注不受影響。"
                  : "目前無法連接共讀伺服器，單機專注不受影響。",
                null
              );
              return;
            }
            if (errType === "network" || errType === "server-error" || errType === "socket-error" || errType === "socket-closed") {
              setPeerBanner("共讀伺服器短暫波動，靜室密語仍保留，稍候可請夥伴重試：", hostedRoomCode);
            }
          });
        } catch (e) {
          clearPeerResources(true);
          if (isAutoRestore) clearHostedRoomSession();
          setPeerBanner("靜室初始化失敗，已維持單機專注模式。", null);
        }
      }

      function tryRestoreHostedRoom() {
        const savedSession = readHostedRoomSession();
        if (!savedSession) return;
        if (typeof Peer === "undefined") return;
        startHostingRoom(savedSession.roomCode, true, 0);
      }

      els.pasteJoinCodeBtn.addEventListener("click", () => {
        pasteToInput(
          els.joinCodeInput,
          (msg) => {
            if (peerRoomState === "idle") {
              setPeerBanner(msg, null);
            }
          },
          (raw) => raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12)
        );
      });

      els.createRoomBtn.addEventListener("click", () => {
        startHostingRoom(null, false, 0);
      });

      els.disconnectPartnerBtn.addEventListener("click", () => {
        if (peerRoomState !== "hosting") return;
        openConfirmDialog({
          message: "確定要中斷與目前夥伴的共讀連線嗎？中斷後靜室仍維持開啟，且本次即時產生的夥伴印記將自動移除。",
          cancelText: "取消",
          confirmText: "確認中斷",
          onConfirm: () => {
            if (peerRoomState !== "hosting") return;
            clearActiveConnectionOnly(peerConn);
            syncPeerControlsUI();
            setPeerBanner("已中斷夥伴連線，靜室仍維持開啟且原密語有效，可等待其他夥伴加入：", hostedRoomCode);
          }
        });
      });

      els.joinRoomBtn.addEventListener("click", () => {
        if (!checkPeerAvailability()) return;
        if (peerBusy) return;
        const code = els.joinCodeInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (code.length < 4) {
          setPeerBanner("請輸入完整的夥伴靜室密語。", null);
          return;
        }
        clearHostedRoomSession();
        clearPeerResources(true);
        peerBusy = true;
        syncPeerControlsUI();
        setPeerBanner(`正在前往靜室 ${code}⋯⋯`, null);

        peerTimeoutTimer = setTimeout(() => {
          clearPeerResources(true);
          setPeerBanner("連線逾時（8 秒），請確認密語是否正確或夥伴是否仍在線。", null);
        }, PEER_TIMEOUT_MS);

        try {
          const joinerPeer = new Peer();
          peerInstance = joinerPeer;

          joinerPeer.on("open", () => {
            if (peerInstance !== joinerPeer) return;
            const conn = joinerPeer.connect(PEER_PREFIX + code, { reliable: true });
            bindConnection(conn, "joiner");
          });

          joinerPeer.on("error", (err) => {
            if (peerInstance !== joinerPeer) return;
            const errType = err && err.type ? err.type : "";
            const isSignalingFlap = ["network", "server-error", "socket-error", "socket-closed", "disconnected"].includes(errType);
            if (peerRoomState === "joined" && peerConn && peerConn.open && isSignalingFlap) {
              return;
            }
            clearPeerResources(true);
            setPeerBanner(
              errType === "peer-unavailable"
                ? "找不到此靜室，請確認密語是否正確或房主是否已開啟靜室。"
                : "未能連上該靜室，請確認密語或網路環境後再試一次。",
              null
            );
          });
        } catch (e) {
          clearPeerResources(true);
          setPeerBanner("加入靜室失敗，已維持單機專注模式。", null);
        }
      });

      els.leaveRoomBtn.addEventListener("click", () => {
        if (peerRoomState !== "hosting" && peerRoomState !== "joined") return;
        const isHosting = peerRoomState === "hosting";
        openConfirmDialog({
          message: isHosting
            ? "確定要解散並離開目前的靜室嗎？離開後房間密語將失效，且本次即時共讀夥伴紀錄將一併清除。"
            : "確定要離開目前的靜室嗎？離開後將中斷共讀連線，且本次即時共讀夥伴紀錄將一併清除。",
          cancelText: "取消",
          confirmText: isHosting ? "確認解散並離開" : "確認離開",
          onConfirm: () => {
            clearHostedRoomSession();
            clearPeerResources(false);
          }
        });
      });

      els.saveNicknameBtn.addEventListener("click", () => {
        const val = sanitizeDisplayText(els.nicknameInput.value, 16);
        if (val) {
          state.nickname = val;
          state.nicknameCustomized = true;
        } else {
          state.nickname = generateDefaultNickname();
          state.nicknameCustomized = false;
        }
        els.nicknameInput.value = state.nickname;
        saveState();
        renderLeaderboard();
        sendPeerSync(false);
      });

      /* =========================================================
17. 兩段式全站快速重製管線
         ========================================================= */
      let resetConfirmPending = false;
      let resetConfirmTimer = null;

      function revertResetBtn() {
        resetConfirmPending = false;
        if (resetConfirmTimer) {
          clearTimeout(resetConfirmTimer);
          resetConfirmTimer = null;
        }
        setButtonLabel(els.fullResetBtn, "重製所有紀錄");
        els.fullResetBtn.classList.remove("is-confirming");
      }

      function executeFullResetPipeline() {
        if (tickInterval) { clearInterval(tickInterval); tickInterval = null; }
        stopBreakGuideRotation();
        stopTitleFlash();
        revertResetBtn();
        closeConfirmDialog(true);
        if (themeLockTimer) {
          clearTimeout(themeLockTimer);
          themeLockTimer = null;
        }
        isThemeLocked = false;
        if (thoughtShakeTimer) {
          clearTimeout(thoughtShakeTimer);
          thoughtShakeTimer = null;
        }
        els.thoughtInput.classList.remove("is-limit-shake");
        breakGuideIndex = 0;
        pausedRemainingMs = null;
        els.mainCard.classList.remove("gentle-nudge");

        AudioEngine.stopAll();
        clearHostedRoomSession();
        clearPeerResources(false);
        SafeStorage.clear(STORAGE_KEY);

        state = createDefaultState();
        state.companions = {};
        thoughtsOpen = false;
        lastCompletedActiveTaskId = null;
        setMarkPanelOpen(false);
        renderedPausePhase = null;
        lastPausedElapsedSec = -1;
        lastRenderedRunningSec = -1;
        lastRenderedFlowSec = -1;
        els.thoughtInput.value = "";
        els.taskInput.value = "";
        els.joinCodeInput.value = "";
        els.importMarkInput.value = "";
        updateThoughtCharCounter();
        saveState();
        hydrateUI();
        startTickLoop();
      }

      els.fullResetBtn.addEventListener("click", () => {
        if (!resetConfirmPending) {
          resetConfirmPending = true;
          setButtonLabel(els.fullResetBtn, "再次點擊確認清空所有紀錄");
          els.fullResetBtn.classList.add("is-confirming");
          resetConfirmTimer = setTimeout(revertResetBtn, 3000);
        } else {
          executeFullResetPipeline();
        }
      });

      /* =========================================================
18. 初始化還原與啟動
         ========================================================= */
      function hydrateUI() {
        applyThemeImmediate(state.theme);
        updateTopDate();
        els.customFocusInput.value = String(state.customFocus);
        els.customBreakInput.value = String(state.customBreak);
        els.nicknameInput.value = state.nickname || "靜室旅人";
        els.markFeedback.textContent = "";
        updateThoughtCharCounter();

        /* 啟動時自動清除前次異常重整或關閉分頁殘留的即時靜室夥伴紀錄 */
        purgeRoomCompanions();

        if (state.status === "running" && state.endTimestamp && state.endTimestamp <= Date.now()) {
          handleCountdownFinished();
        } else {
          renderTimerUI();
        }

        renderThoughts();
        renderTasks();
        renderSoundUI();
        setMarkPanelOpen(markExchangeOpen);
        renderLeaderboard();
        renderLedgerTree();
        checkPeerAvailability();
      }

      window.addEventListener("storage", (e) => {
        if (e.key !== STORAGE_KEY || !e.newValue) return;
        const fresh = loadState();
        const mergedCompanions = Object.assign({}, fresh.companions);
        Object.keys(state.companions).forEach((k) => {
          if (RESERVED_OBJECT_KEYS.has(k)) return;
          const c = state.companions[k];
          if (c && c.source === "room" && !mergedCompanions[k]) {
            mergedCompanions[k] = c;
          }
        });
        state.ledger = fresh.ledger;
        state.tasks = fresh.tasks;
        state.activeTaskId = fresh.activeTaskId;
        state.thoughts = fresh.thoughts;
        state.nickname = fresh.nickname;
        state.nicknameCustomized = fresh.nicknameCustomized;
        state.theme = fresh.theme;
        state.customFocus = fresh.customFocus;
        state.customBreak = fresh.customBreak;
        state.companions = mergedCompanions;
        applyThemeImmediate(state.theme);
        els.nicknameInput.value = state.nickname;
        els.customFocusInput.value = String(state.customFocus);
        els.customBreakInput.value = String(state.customBreak);
        renderTasks();
        renderThoughts();
        renderLeaderboard();
        renderLedgerTree();
      });

      window.addEventListener("pagehide", () => {
        if (peerConn) {
          try { peerConn.close(); } catch (e) {}
        }
        if (peerInstance) {
          try { peerInstance.destroy(); } catch (e) {}
        }
      });

      hydrateUI();
      startTickLoop();
      tryRestoreHostedRoom();
    })();
