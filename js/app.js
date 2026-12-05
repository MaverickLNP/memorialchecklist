import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getDatabase, ref, get, set, update, remove, onValue
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-database.js";
import {
  copyTextToClipboard, buildWhatsAppMessage, generateMonthlyReport,
  renderAnnualDashboard, exportOfficialExcel, exportOfficialPdf
} from "./reports.js";

const firebaseConfig = {
  apiKey: "AIzaSyAYXfoOYAVTo0DsvOz-k0Q3ErHgj79U6BU",
  authDomain: "memorial-e67bc.firebaseapp.com",
  databaseURL: "https://memorial-e67bc-default-rtdb.firebaseio.com",
  projectId: "memorial-e67bc",
  storageBucket: "memorial-e67bc.firebasestorage.app",
  messagingSenderId: "5330628690",
  appId: "1:5330628690:web:d3a4fc08aada357f182f8b",
  measurementId: "G-QZ72J7EGZR"
};

const fbApp = initializeApp(firebaseConfig);
const fbAuth = getAuth(fbApp);
const fbDb = getDatabase(fbApp);

const MAX_TEAM_ACCOUNTS = 11;
const DAY_NAMES = ['Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];
const SPORADIC_META = [
  { key: 'mon', label: 'Segunda-feira', offset: -3 },
  { key: 'tue', label: 'Terça-feira', offset: -2 },
  { key: 'wed', label: 'Quarta-feira', offset: -1 }
];
const QUICK_OBS_TAGS = ['Feriado', 'Evento Especial', 'Chuva / Baixo Fluxo'];

const KEYS = {
  CURRENT: 'memorial_visitacao_atual_v2',
  HISTORY: 'memorial_visitacao_historico_v2',
  USERS: 'memorial_visitacao_users_v2',
  LAST_EMAIL: 'memorial_visitacao_last_email_v2',
  OFFLINE_DIRTY: 'memorial_offline_pending_sync_v1',
  SUNDAY_REMINDER: 'memorial_sunday_reminder_enabled_v1',
  CACHED_PROFILE: 'memorial_cached_profile_v1',
  LAST_ACTIVITY: 'memorial_last_activity_v1',
  WA_MODE: 'memorial_whatsapp_mode_v1',
  DAILY_CLOSURES: 'memorial_daily_closures_v1'
};
const INACTIVITY_LIMIT_MS = 60 * 60 * 1000;

let isFirebaseConnected = false;
let currentUserProfile = null;
let teamUsers = [];
let historyState = [];
let activeVisitBuilder = null;
let waMessageMode = localStorage.getItem(KEYS.WA_MODE) || 'full';
let dailyClosuresState = {};
let pendingClosureTarget = null;
let unsubscribeSelectedWeekListener = null;
let listenedThursdayISO = null;

// ================= DATAS E ESTADOS PADRÃO =================
const parseLocalDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12, 0, 0); };
const formatISO = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const formatDDMM = (dt) => `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
const formatDDMMYYYY = (dt) => `${formatDDMM(dt)}/${dt.getFullYear()}`;
const addDays = (dt, days) => { const c = new Date(dt.getTime()); c.setDate(c.getDate() + days); return c; };
const isLastSundayOfMonth = (sun) => addDays(sun, 7).getMonth() !== sun.getMonth();
const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function getTrueCurrentThursdayISO() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
  const dow = today.getDay();
  return formatISO(addDays(today, dow === 0 ? -3 : (4 - dow)));
}

function createDefaultSporadicDays() {
  return {
    mon: { active: false, visitors: 0, obs: '', done: false },
    tue: { active: false, visitors: 0, obs: '', done: false },
    wed: { active: false, visitors: 0, obs: '', done: false }
  };
}

function createDefaultCurrentState(thursdayStr = getTrueCurrentThursdayISO()) {
  return {
    thursdayDate: thursdayStr,
    reportSent: false,
    lastUpdatedBy: '',
    lastUpdatedAt: '',
    sporadicDays: createDefaultSporadicDays(),
    days: Array.from({ length: 4 }, () => ({ visitors: 0, obs: '', done: false }))
  };
}

let currentState = createDefaultCurrentState();

function getCurrentBrasiliaTimestamp() {
  const now = new Date();
  const d = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(now);
  const t = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  return `${d} às ${t}`;
}

const getWeekDates = (thuIso) => [0, 1, 2, 3].map(o => addDays(parseLocalDate(thuIso || getTrueCurrentThursdayISO()), o));

function getOrderedWeekEntries() {
  const baseThu = parseLocalDate(currentState.thursdayDate || getTrueCurrentThursdayISO());
  const sporadic = currentState.sporadicDays || {};
  const entries = [];

  SPORADIC_META.forEach(meta => {
    const s = sporadic[meta.key];
    if (s?.active) {
      entries.push({ type: 'sporadic', key: meta.key, dayName: meta.label, dateObj: addDays(baseThu, meta.offset), visitors: Number(s.visitors) || 0, obs: s.obs || '', done: Boolean(s.done) });
    }
  });

  DAY_NAMES.forEach((name, idx) => {
    const d = currentState.days?.[idx] || { visitors: 0, obs: '', done: false };
    entries.push({ type: 'regular', idx, dayName: name, dateObj: addDays(baseThu, idx), visitors: Number(d.visitors) || 0, obs: d.obs || '', done: Boolean(d.done) });
  });

  return entries;
}

function getActivePeriodString() {
  const entries = getOrderedWeekEntries();
  return `${formatDDMM(entries[0].dateObj)} a ${formatDDMMYYYY(entries[entries.length - 1].dateObj)}`;
}

let toastTimeout = null;
function showToast(msg) {
  const toast = document.getElementById('toast');
  document.getElementById('toastMessage').textContent = msg;
  toast.classList.remove('hidden', 'toast-enter');
  void toast.offsetWidth;
  toast.classList.add('toast-enter');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.add('hidden'), 2800);
}

const userCanEdit = () => Boolean(currentUserProfile && (currentUserProfile.role === 'admin' || currentUserProfile.canEdit));

// ================= SINCRONIZAÇÃO ISOLADA POR SEMANA =================
function subscribeToSelectedWeek(thuISO) {
  if (!thuISO || listenedThursdayISO === thuISO) return;
  if (typeof unsubscribeSelectedWeekListener === 'function') {
    unsubscribeSelectedWeekListener();
    unsubscribeSelectedWeekListener = null;
  }
  listenedThursdayISO = thuISO;

  unsubscribeSelectedWeekListener = onValue(ref(fbDb, `memorial/weeks/${thuISO}`), (snap) => {
    if (hasOfflinePendingChanges()) return;
    if (currentState.thursdayDate !== thuISO) return;
    const val = snap.val();
    if (val && val.thursdayDate === thuISO && Array.isArray(val.days)) {
      currentState = val;
      if (!currentState.sporadicDays) currentState.sporadicDays = createDefaultSporadicDays();
      localStorage.setItem(KEYS.CURRENT, JSON.stringify(currentState));
      applyPermissionsUI();
      const activeEl = document.activeElement;
      const isTyping = activeEl?.closest('#daysContainer') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);
      if (!isTyping) renderDays();
      updateSummaryAndPreview();
    }
  });
}

// ================= SELETOR DE MÊS E SEMANAS =================
function getOperationalWeeksForMonth(year, month1Based) {
  const weeks = [];
  const lastDay = new Date(year, month1Based, 0, 12, 0, 0).getDate();
  for (let d = 1; d <= lastDay; d++) {
    const dt = new Date(year, month1Based - 1, d, 12, 0, 0);
    if (dt.getDay() === 0) {
      const thu = addDays(dt, -3);
      weeks.push({
        weekNumber: weeks.length + 1,
        thursdayDate: formatISO(thu),
        thuObj: thu,
        sunObj: dt,
        shortRange: `${formatDDMM(thu)} a ${formatDDMM(dt)}`,
        isLastSunday: isLastSundayOfMonth(dt)
      });
    }
  }
  return weeks;
}

function getActiveMonthKeyFromCurrentState() {
  const sun = getWeekDates(currentState.thursdayDate)[3];
  return `${sun.getFullYear()}-${String(sun.getMonth() + 1).padStart(2, '0')}`;
}

async function selectWeekByThursdayISO(targetThuISO, showFeedback = true) {
  if (targetThuISO === currentState.thursdayDate) return;
  activeVisitBuilder = null;

  let loadedFromCloud = null;
  if (navigator.onLine && isFirebaseConnected) {
    try {
      const snap = await get(ref(fbDb, `memorial/weeks/${targetThuISO}`));
      const val = snap.val();
      if (val && val.thursdayDate === targetThuISO && Array.isArray(val.days)) {
        loadedFromCloud = val;
        if (!loadedFromCloud.sporadicDays) loadedFromCloud.sporadicDays = createDefaultSporadicDays();
      }
    } catch {}
  }

  if (loadedFromCloud) {
    currentState = loadedFromCloud;
  } else {
    const found = historyState.find(item => item.thursdayDate === targetThuISO);
    currentState = found ? restoreStateFromHistoryItem(found) : createDefaultCurrentState(targetThuISO);
  }

  localStorage.setItem(KEYS.CURRENT, JSON.stringify(currentState));
  subscribeToSelectedWeek(targetThuISO);
  if (showFeedback) showToast(`Semana selecionada: ${getActivePeriodString()}`);

  applyPermissionsUI();
  renderDays();
  updateSummaryAndPreview();
}

function renderMonthAndWeekSelector() {
  const yearSelect = document.getElementById('yearSelectorInput');
  const monthSelect = document.getElementById('monthSelectorInput');
  const buttonsContainer = document.getElementById('monthWeekButtonsContainer');
  const lastSundayHint = document.getElementById('lastSundayWeekHint');
  if (!yearSelect || !monthSelect || !buttonsContainer) return;

  const [activeYearStr, activeMonthStr] = getActiveMonthKeyFromCurrentState().split('-');
  const activeYear = Number(activeYearStr);
  const activeMonth = Number(activeMonthStr);

  const yearsSet = new Set([2026, 2027, 2028, 2029, 2030, activeYear, new Date().getFullYear()]);
  historyState.forEach(h => { if (h.thursdayDate) yearsSet.add(Number(h.thursdayDate.slice(0, 4))); });
  yearSelect.innerHTML = Array.from(yearsSet).sort((a, b) => a - b)
    .map(yr => `<option value="${yr}" ${yr === activeYear ? 'selected' : ''}>${yr}</option>`).join('');

  const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  monthSelect.innerHTML = monthNames.map((label, idx) => {
    const key = `${activeYear}-${String(idx + 1).padStart(2, '0')}`;
    return `<option value="${key}" ${key === `${activeYearStr}-${activeMonthStr}` ? 'selected' : ''}>${label}</option>`;
  }).join('');

  const monthWeeks = getOperationalWeeksForMonth(activeYear, activeMonth);
  const lastWeekObj = monthWeeks[monthWeeks.length - 1];
  if (lastSundayHint && lastWeekObj) lastSundayHint.textContent = `Último dom.: ${formatDDMM(lastWeekObj.sunObj)}`;

  buttonsContainer.className = monthWeeks.length === 5 ? 'grid grid-cols-2 sm:grid-cols-5 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 gap-2';
  buttonsContainer.innerHTML = monthWeeks.map(w => {
    const isSelected = w.thursdayDate === currentState.thursdayDate;
    const histMatch = historyState.find(h => h.thursdayDate === w.thursdayDate);
    const hasRecords = histMatch && (Number(histMatch.total) > 0 || histMatch.reportSent || (histMatch.days || []).some(d => d.done || d.obs));
    return `
      <button type="button" data-select-week-thu="${w.thursdayDate}"
        class="p-2.5 rounded-xl border text-left transition active:scale-[0.98] flex flex-col justify-between gap-1 ${
          isSelected ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md'
            : hasRecords ? 'bg-slate-850 hover:bg-slate-800 text-slate-100 border-emerald-500/35'
            : 'bg-slate-950/80 hover:bg-slate-850 text-slate-300 border-slate-800'
        }">
        <div class="flex items-center justify-between gap-1 w-full">
          <span class="text-xs font-extrabold">Semana ${w.weekNumber}</span>
          ${w.isLastSunday ? `<span class="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${isSelected ? 'bg-slate-950/20 text-slate-950' : 'bg-amber-500/15 text-amber-300'}">Última</span>` : ''} </div> <div class="text-[11px] font-semibold ${isSelected ? 'text-slate-900' : 'text-slate-400'}">${w.shortRange}</div> <div class="text-[10px] font-bold ${isSelected ? 'text-slate-950/80' : hasRecords ? 'text-emerald-400' : 'text-slate-500'}"> ${isSelected ? '● Selecionada' : histMatch ? `${histMatch.total} vis.` : 'Vazia'}
        </div>
      </button>
    `;
  }).join('');
}

// ================= PENDÊNCIA DE CONCLUSÃO DO DIA (APÓS 18:00) =================
function getBrasiliaDateParts(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(dateObj);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const hour = Number(map.hour) % 24;
  const localMidday = parseLocalDate(isoDate);
  return { isoDate, hour, dow: localMidday.getDay(), localMidday };
}

function getTrueThursdayForDate(localMidday) {
  const dow = localMidday.getDay();
  return formatISO(addDays(localMidday, dow === 0 ? -3 : (4 - dow)));
}

function findDayStatusForISO(targetISO) {
  const targetMidday = parseLocalDate(targetISO);
  const dow = targetMidday.getDay(); // 0=Dom, 1=Seg, 2=Ter, 3=Qua, 4=Qui, 5=Sex, 6=Sab
  const targetThuISO = getTrueThursdayForDate(targetMidday);

  const weekSource = currentState.thursdayDate === targetThuISO
    ? currentState
    : historyState.find(h => h.thursdayDate === targetThuISO);

  const dayLabelMap = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const dayLabel = dayLabelMap[dow];
  const ddmm = formatDDMM(targetMidday);

  if ([4, 5, 6, 0].includes(dow)) {
    const regIdx = dow === 0 ? 3 : dow - 4;
    let isDone = false;
    if (weekSource && Array.isArray(weekSource.days) && weekSource.days[regIdx]) {
      isDone = Boolean(weekSource.days[regIdx].done);
    }
    return { isOperational: true, isDone, dayLabel, ddmm, targetThuISO, regIdx, sporadicKey: null };
  }

  const spKey = dow === 1 ? 'mon' : dow === 2 ? 'tue' : 'wed';
  if (weekSource?.sporadicDays?.[spKey]?.active) {
    return {
      isOperational: true,
      isDone: Boolean(weekSource.sporadicDays[spKey].done),
      dayLabel,
      ddmm,
      targetThuISO,
      regIdx: null,
      sporadicKey: spKey
    };
  }

  const histDay = (weekSource?.days || []).find(d => d.dayName === dayLabel && d.isSporadic);
  if (histDay) {
    return {
      isOperational: true,
      isDone: Boolean(histDay.done),
      dayLabel,
      ddmm,
      targetThuISO,
      regIdx: null,
      sporadicKey: spKey
    };
  }

  return { isOperational: false, isDone: true, dayLabel, ddmm, targetThuISO, regIdx: null, sporadicKey: null };
}

function evaluateDailyClosurePending() {
  const banner = document.getElementById('dailyClosureBanner');
  const textEl = document.getElementById('dailyClosureBannerText');
  const btnEl = document.getElementById('btnConfirmDailyClosure');
  if (!banner || !textEl || !btnEl) return;

  if (!currentUserProfile) {
    pendingClosureTarget = null;
    banner.classList.add('hidden');
    return;
  }

  const { isoDate: todayISO, hour, localMidday } = getBrasiliaDateParts();
  const yesterdayMidday = addDays(localMidday, -1);
  const yesterdayISO = formatISO(yesterdayMidday);

  let foundPending = null;

  const yStatus = findDayStatusForISO(yesterdayISO);
  const yConfirmed = Boolean(dailyClosuresState?.[yesterdayISO]?.concluido) || yStatus.isDone;
  if (yStatus.isOperational && !yConfirmed) {
    foundPending = { isoDate: yesterdayISO, ...yStatus, isYesterday: true };
  }

  if (!foundPending && hour >= 18) {
    const tStatus = findDayStatusForISO(todayISO);
    const tConfirmed = Boolean(dailyClosuresState?.[todayISO]?.concluido) || tStatus.isDone;
    if (tStatus.isOperational && !tConfirmed) {
      foundPending = { isoDate: todayISO, ...tStatus, isYesterday: false };
    }
  }

  if (!foundPending) {
    pendingClosureTarget = null;
    banner.classList.add('hidden');
    return;
  }

  pendingClosureTarget = foundPending;
  textEl.textContent = `Tem uma pendência de conclusão do dia (${foundPending.dayLabel}, ${foundPending.ddmm}). Selecione ao lado após concluir o dia.`;
  btnEl.disabled = false;
  btnEl.textContent = 'Concluir Pendência';
  banner.classList.remove('hidden');
}

async function confirmDailyClosurePending() {
  if (!pendingClosureTarget || !currentUserProfile) return;
  const target = { ...pendingClosureTarget };
  const btnEl = document.getElementById('btnConfirmDailyClosure');
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Concluindo...';
  }

  const payload = {
    concluido: true,
    dayName: target.dayLabel,
    dateShort: target.ddmm,
    confirmedBy: currentUserProfile.name || currentUserProfile.email,
    confirmedUid: currentUserProfile.uid,
    confirmedAt: getCurrentBrasiliaTimestamp(),
    timestamp: Date.now()
  };

  dailyClosuresState[target.isoDate] = payload;
  localStorage.setItem(KEYS.DAILY_CLOSURES, JSON.stringify(dailyClosuresState));

  if (userCanEdit()) {
    if (currentState.thursdayDate === target.targetThuISO) {
      if (target.regIdx !== null && currentState.days?.[target.regIdx]) {
        currentState.days[target.regIdx].done = true;
      } else if (target.sporadicKey && currentState.sporadicDays?.[target.sporadicKey]) {
        currentState.sporadicDays[target.sporadicKey].done = true;
      }
      await persistCurrentWeek(true);
      renderDays();
      updateSummaryAndPreview();
    } else {
      const histIdx = historyState.findIndex(h => h.thursdayDate === target.targetThuISO);
      if (histIdx >= 0 && Array.isArray(historyState[histIdx].days)) {
        const dMatch = historyState[histIdx].days.find(d => d.dayName === target.dayLabel);
        if (dMatch) {
          dMatch.done
