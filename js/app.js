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
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

    const val = snap.val();
    if (val && val.thursdayDate === thuISO && Array.isArray(val.days)) {
      currentState = val;
      if (!currentState.sporadicDays) currentState.sporadicDays = createDefaultSporadicDays();
      localStorage.setItem(KEYS.CURRENT, JSON.stringify(currentState));
      applyPermissionsUI();
      patchDaysUI();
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
          dMatch.done = true;
          await persistHistoryList();
          renderHistory();
        }
      }
    }
  }

  if (navigator.onLine && isFirebaseConnected) {
    try {
      await set(ref(fbDb, `memorial/dailyClosures/${target.isoDate}`), payload);
    } catch {
      setOfflinePendingFlag(true);
    }
  } else {
    setOfflinePendingFlag(true);
  }

  evaluateDailyClosurePending();
  showToast(`Pendência de ${target.dayLabel} (${target.ddmm}) concluída!`);
}
// ================= PERSISTÊNCIA & FILA OFFLINE =================
const hasOfflinePendingChanges = () => localStorage.getItem(KEYS.OFFLINE_DIRTY) === '1';

function setOfflinePendingFlag(isPending) {
  isPending ? localStorage.setItem(KEYS.OFFLINE_DIRTY, '1') : localStorage.removeItem(KEYS.OFFLINE_DIRTY);
  document.getElementById('offlinePendingBanner')?.classList.toggle('hidden', !hasOfflinePendingChanges());
}

async function flushOfflineQueueIfNeeded() {
  if (!isFirebaseConnected || !hasOfflinePendingChanges()) return;
  try {
    const curRaw = localStorage.getItem(KEYS.CURRENT);
    if (curRaw) {
      const parsedCur = JSON.parse(curRaw);
      if (parsedCur?.thursdayDate) {
        await set(ref(fbDb, `memorial/weeks/${parsedCur.thursdayDate}`), parsedCur);
        if (parsedCur.thursdayDate === getTrueCurrentThursdayISO()) {
          await set(ref(fbDb, 'memorial/currentWeek'), parsedCur);
        }
      }
    }
    const hist = localStorage.getItem(KEYS.HISTORY);
    if (hist) await set(ref(fbDb, 'memorial/history'), JSON.parse(hist));
    const closures = localStorage.getItem(KEYS.DAILY_CLOSURES);
    if (closures) await set(ref(fbDb, 'memorial/dailyClosures'), JSON.parse(closures));
    setOfflinePendingFlag(false);
    showToast('Dados offline sincronizados com o Firebase!');
  } catch (err) {
    console.warn('Falha ao sincronizar fila offline:', err);
  }
}

function loadLocalCacheStorage() {
  try {
    const rawCur = localStorage.getItem(KEYS.CURRENT);
    currentState = rawCur ? JSON.parse(rawCur) : createDefaultCurrentState();
    if (!currentState.sporadicDays) currentState.sporadicDays = createDefaultSporadicDays();
    const rawHist = localStorage.getItem(KEYS.HISTORY);
    historyState = rawHist ? JSON.parse(rawHist) : [];
    const rawClosures = localStorage.getItem(KEYS.DAILY_CLOSURES);
    dailyClosuresState = rawClosures ? JSON.parse(rawClosures) : {};
  } catch (e) {
    console.error(e);
  }
}

function syncCurrentWeekIntoHistoryMemory() {
  const entries = getOrderedWeekEntries();
  const total = entries.reduce((sum, d) => sum + (Number(d.visitors) || 0), 0);
  const existingIndex = historyState.findIndex(item => item.thursdayDate === currentState.thursdayDate);
  const hasAnyData = total > 0 || Boolean(currentState.reportSent) || entries.some(d => d.done || d.obs?.trim());
  if (existingIndex === -1 && !hasAnyData) return false;

  const entry = {
    id: existingIndex >= 0 ? historyState[existingIndex].id : `hist_${currentState.thursdayDate.replace(/-/g, '_')}`,
    thursdayDate: currentState.thursdayDate,
    periodLabel: getActivePeriodString(),
    total,
    reportSent: Boolean(currentState.reportSent),
    savedAt: `${currentState.lastUpdatedAt || formatDDMMYYYY(new Date())} (${currentState.lastUpdatedBy || currentUserProfile?.name || 'Equipe'})`,
    days: entries.map(d => ({
      dayName: d.dayName,
      dateShort: formatDDMM(d.dateObj),
      visitors: Number(d.visitors) || 0,
      obs: (d.obs || '').trim(),
      done: Boolean(d.done),
      isSporadic: d.type === 'sporadic'
    }))
  };

  if (existingIndex >= 0) historyState[existingIndex] = entry;
  else {
    historyState.unshift(entry);
    historyState.sort((a, b) => (b.thursdayDate || '').localeCompare(a.thursdayDate || ''));
  }
  localStorage.setItem(KEYS.HISTORY, JSON.stringify(historyState));
  return true;
}

async function persistCurrentWeek(touchAudit = true) {
  if (touchAudit && currentUserProfile) {
    currentState.lastUpdatedBy = currentUserProfile.name;
    currentState.lastUpdatedAt = getCurrentBrasiliaTimestamp();
  }
  localStorage.setItem(KEYS.CURRENT, JSON.stringify(currentState));
  const historyUpdated = touchAudit ? syncCurrentWeekIntoHistoryMemory() : false;

  if (!navigator.onLine || !isFirebaseConnected) {
    setOfflinePendingFlag(true);
    return;
  }
  try {
    await set(ref(fbDb, `memorial/weeks/${currentState.thursdayDate}`), currentState);
    if (currentState.thursdayDate === getTrueCurrentThursdayISO()) {
      await set(ref(fbDb, 'memorial/currentWeek'), currentState);
    }
    if (historyUpdated) await set(ref(fbDb, 'memorial/history'), historyState);
    setOfflinePendingFlag(false);
  } catch {
    setOfflinePendingFlag(true);
  }
}

async function persistHistoryList() {
  localStorage.setItem(KEYS.HISTORY, JSON.stringify(historyState));
  if (!navigator.onLine || !isFirebaseConnected) {
    setOfflinePendingFlag(true);
    return;
  }
  try {
    await set(ref(fbDb, 'memorial/history'), historyState);
    setOfflinePendingFlag(false);
  } catch {
    setOfflinePendingFlag(true);
  }
}

// ================= AUTENTICAÇÃO & EQUIPE =================
async function syncTeamCountBeforeAuth() {
  if (navigator.onLine) {
    try {
      const snap = await get(ref(fbDb, 'memorial/users'));
      teamUsers = snap.val() ? Object.values(snap.val()) : [];
      localStorage.setItem(KEYS.USERS, JSON.stringify(teamUsers));
    } catch {}
  }
  const count = teamUsers.length;
  const remaining = Math.max(0, MAX_TEAM_ACCOUNTS - count);
  document.getElementById('authSlotsLabel').textContent = `${count} de ${MAX_TEAM_ACCOUNTS} contas criadas`;
  const remBadge = document.getElementById('remainingSlotsTabBadge');
  if (remBadge) remBadge.textContent = remaining;

  const lastEmail = localStorage.getItem(KEYS.LAST_EMAIL);
  const loginEmailEl = document.getElementById('loginEmail');
  if (lastEmail && loginEmailEl && !loginEmailEl.value) loginEmailEl.value = lastEmail;

  const btnRegTab = document.getElementById('btnShowRegisterTab');
  const roleHint = document.getElementById('registerRoleHint');
  if (count >= MAX_TEAM_ACCOUNTS) {
    btnRegTab.classList.add('hidden');
    toggleAuthSubTab('login');
  } else {
    btnRegTab.classList.remove('hidden');
    roleHint.innerHTML = count === 0
      ? 'O <strong>1º cadastro</strong> assume automaticamente o perfil <strong>Admin</strong>.'
      : `Vaga <strong>${count + 1} de ${MAX_TEAM_ACCOUNTS}</strong>: cadastro criado como perfil <strong>User</strong>.`;
    if (count === 0) toggleAuthSubTab('register');
  }
}

function toggleAuthSubTab(tab) {
  const isReg = tab === 'register';
  if (isReg && teamUsers.length >= MAX_TEAM_ACCOUNTS) return showToast(`Limite de ${MAX_TEAM_ACCOUNTS} contas atingido.`);
  document.getElementById('registerForm').classList.toggle('hidden', !isReg);
  document.getElementById('loginForm').classList.toggle('hidden', isReg);
  document.getElementById('btnShowLoginTab').className = `py-2 rounded-lg text-xs sm:text-sm font-bold transition ${!isReg ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'}`;
  document.getElementById('btnShowRegisterTab').className = `py-2 rounded-lg text-xs sm:text-sm font-bold transition ${isReg ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'}`;
}

function onAuthenticatedSuccess(profile) {
  currentUserProfile = profile;
  localStorage.setItem(KEYS.LAST_EMAIL, profile.email);
  localStorage.setItem(KEYS.CACHED_PROFILE, JSON.stringify(profile));
  if (!localStorage.getItem(KEYS.LAST_ACTIVITY)) localStorage.setItem(KEYS.LAST_ACTIVITY, String(Date.now()));

  loadLocalCacheStorage();
  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appMainContent').classList.remove('hidden');
  document.getElementById('mainNavTabs').classList.remove('hidden');
  document.getElementById('btnLogout').classList.remove('hidden');
  document.getElementById('headerUserBadge').textContent = `${profile.name} (${profile.role === 'admin' ? 'Admin' : 'User'})`;
  document.getElementById('tabTeam').classList.toggle('hidden', profile.role !== 'admin');

  const syncModeText = document.getElementById('syncModeText');
  const syncStatusDot = document.getElementById('syncStatusDot');
  syncStatusDot.classList.remove('hidden');

  onValue(ref(fbDb, '.info/connected'), async (snap) => {
    isFirebaseConnected = snap.val() === true;
    syncModeText.textContent = isFirebaseConnected ? 'Firebase Online' : 'Offline (Local)';
    syncModeText.className = isFirebaseConnected ? 'text-emerald-300 font-medium' : 'text-amber-300 font-medium';
    syncStatusDot.className = `w-2 h-2 rounded-full shrink-0 ${isFirebaseConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`;
    if (isFirebaseConnected) await flushOfflineQueueIfNeeded();
    document.getElementById('offlinePendingBanner')?.classList.toggle('hidden', !hasOfflinePendingChanges());
  });

  onValue(ref(fbDb, 'memorial/users'), (snap) => {
    const val = snap.val();
    if (!val) return;
    teamUsers = Object.values(val);
    localStorage.setItem(KEYS.USERS, JSON.stringify(teamUsers));
    if (currentUserProfile && val[currentUserProfile.uid]) {
      currentUserProfile = val[currentUserProfile.uid];
      localStorage.setItem(KEYS.CACHED_PROFILE, JSON.stringify(currentUserProfile));
    } else if (currentUserProfile && !val[currentUserProfile.uid]) {
      handleLogout();
      return showToast('Seu acesso foi removido pelo Administrador.');
    }
    renderTeamAdmin();
    applyPermissionsUI();
    renderDays();
    updateSummaryAndPreview();
  });

  subscribeToSelectedWeek(currentState.thursdayDate);

  onValue(ref(fbDb, 'memorial/history'), (snap) => {
    if (hasOfflinePendingChanges()) return;
    const val = snap.val();
    historyState = Array.isArray(val) ? [...val].sort((a, b) => (b.thursdayDate || '').localeCompare(a.thursdayDate || '')) : [];
    localStorage.setItem(KEYS.HISTORY, JSON.stringify(historyState));
    renderHistory();
    updateSummaryAndPreview();
  });

  onValue(ref(fbDb, 'memorial/dailyClosures'), (snap) => {
    if (hasOfflinePendingChanges()) return;
    dailyClosuresState = snap.val() || {};
    localStorage.setItem(KEYS.DAILY_CLOSURES, JSON.stringify(dailyClosuresState));
    evaluateDailyClosurePending();
  });

  updateWaModeToggleUI();
  renderTeamAdmin();
  applyPermissionsUI();
  renderDays();
  updateSummaryAndPreview();
  renderHistory();
  setupSundayReminderUI();
}

function applyPermissionsUI() {
  const editable = userCanEdit();
  document.getElementById('readOnlyBanner').classList.toggle('hidden', editable);
  ['btnNextWeek', 'chkReportSent'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = !editable;
  });
  ['yearSelectorInput', 'monthSelectorInput'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = false;
  });

  const sporadicMenu = document.getElementById('adminSporadicMenu');
  if (sporadicMenu) {
    const isAdmin = currentUserProfile?.role === 'admin';
    sporadicMenu.classList.toggle('hidden', !isAdmin);
    if (isAdmin) {
      const sp = currentState.sporadicDays || createDefaultSporadicDays();
      document.getElementById('chkSporadicMon').checked = Boolean(sp.mon?.active);
      document.getElementById('chkSporadicTue').checked = Boolean(sp.tue?.active);
      document.getElementById('chkSporadicWed').checked = Boolean(sp.wed?.active);
    }
  }
}

async function handleLogout() {
  currentUserProfile = null;
  activeVisitBuilder = null;
  if (typeof unsubscribeSelectedWeekListener === 'function') {
    unsubscribeSelectedWeekListener();
    unsubscribeSelectedWeekListener = null;
  }
  listenedThursdayISO = null;
  localStorage.removeItem(KEYS.CACHED_PROFILE);
  localStorage.removeItem(KEYS.LAST_ACTIVITY);
  try { await signOut(fbAuth); } catch {}
  ['appMainContent', 'mainNavTabs', 'btnLogout', 'syncStatusDot', 'dailyClosureBanner'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
  document.getElementById('authView').classList.remove('hidden');
  document.getElementById('loginCredential').value = '';
  document.getElementById('headerUserBadge').textContent = 'Desconectado';
  document.getElementById('syncModeText').textContent = 'Modo Local';
  await syncTeamCountBeforeAuth();
}

function renderTeamAdmin() {
  document.getElementById('teamCountBadge').textContent = `${teamUsers.length}/${MAX_TEAM_ACCOUNTS}`;
  document.getElementById('adminSlotsCounter').textContent = `${teamUsers.length} / ${MAX_TEAM_ACCOUNTS} vagas`;

  document.getElementById('teamMembersContainer').innerHTML = teamUsers.map(m => {
    const isFounder = Boolean(m.isFounder);
    const isAdmin = isFounder || m.role === 'admin';
    const isSelf = currentUserProfile && m.uid === currentUserProfile.uid;
    const canEdit = isAdmin ? true : Boolean(m.canEdit);

    return `
      <div class="bg-slate-900 border ${isAdmin ? 'border-amber-500/40' : 'border-slate-800'} rounded-2xl p-4 space-y-3 shadow">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-sm sm:text-base font-bold text-white">${escapeHtml(m.name)}</span>
          ${isSelf ? '<span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">Você</span>' : ''}
          <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${isFounder ? 'bg-amber-400 text-slate-950' : isAdmin ? 'bg-amber-500/90 text-slate-950' : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'}">
            ${isFounder ? 'Admin Fundador' : isAdmin ? 'Admin' : 'User'}
          </span>
          ${!isAdmin ? `<span class="text-[10px] px-2 py-0.5 rounded-full ${canEdit ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'}">${canEdit ? 'Pode Editar' : 'Somente Leitura'}</span>` : ''}
        </div>
        <p class="text-xs text-slate-400">${escapeHtml(m.roleTitle || 'Equipe Memorial')} • <span class="text-slate-300">${escapeHtml(m.email)}</span></p>
        <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
          ${(!isFounder || isSelf) ? `<button type="button" data-team-action="edit" data-uid="${m.uid}" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700">Editar</button>` : ''}
          ${(!isSelf && !isFounder) ? `<button type="button" data-team-action="toggle-admin" data-uid="${m.uid}" class="px-3 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-semibold">${isAdmin ? 'Rebaixar User' : 'Tornar Admin'}</button>` : ''}
          ${!isAdmin ? `<button type="button" data-team-action="toggle-perm" data-uid="${m.uid}" class="px-3 py-1.5 rounded-lg bg-sky-500/15 text-sky-300 text-xs font-semibold border border-sky-500/30">${canEdit ? 'Somente Leitura' : 'Liberar Edição'}</button>` : ''}
          ${(!isFounder || isSelf) ? `<button type="button" data-team-action="reset-pass" data-uid="${m.uid}" class="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 text-xs font-semibold border border-amber-500/30">Resetar Senha</button>` : ''}
          ${(!isSelf && !isFounder) ? `<button type="button" data-team-action="remove" data-uid="${m.uid}" class="px-3 py-1.5 rounded-lg bg-rose-500/10 text-rose-300 text-xs font-semibold border border-rose-500/25 ml-auto">Remover</button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

// ================= CARDS DOS DIAS & BUILDER DE VISITA =================
function buildElaboratedObservationText(tipo, categoria, nome, quantidade, horario) {
  const modalLabel = tipo === 'Mediada' ? 'Visita Mediada' : 'Visita Escolar';
  const cat = categoria || 'Escola';
  const nomeClean = (nome || '').trim();
  const qtdNum = parseInt(quantidade, 10) || 0;
  const horaClean = (horario || '').trim();

  let sujeito = cat;
  if (nomeClean) {
    if (cat === 'Grupo') sujeito = `Grupo ${nomeClean}`;
    else if (cat === 'Universidade') {
      sujeito = /^(universidade|faculdade)/i.test(nomeClean) ? nomeClean : `Universidade ${nomeClean}`;
    } else {
      sujeito = nomeClean;
    }
  }

  const detalhes = [];
  if (qtdNum > 0) detalhes.push(qtdNum === 1 ? '1 visitante' : `${qtdNum} visitantes`);
  if (horaClean) detalhes.push(`às ${horaClean}`);

  return detalhes.length > 0 ? `${modalLabel}: ${sujeito} (${detalhes.join(', ')})` : `${modalLabel}: ${sujeito}`;
}

function patchDaysUI() {
  const container = document.getElementById('daysContainer');
  const entries = getOrderedWeekEntries();
  if (!container || container.children.length !== entries.length) {
    renderDays();
    return;
  }

  entries.forEach((entry, idx) => {
    const card = container.children[idx];
    if (!card) return;
    const activeEl = document.activeElement;
    const isFocusedInsideCard = activeEl && card.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);

    const count = Number(entry.visitors) || 0;
    const isDone = Boolean(entry.done);
    const isSporadic = entry.type === 'sporadic';

    const chkDone = card.querySelector('input[data-action="toggle-done"]');
    if (chkDone && chkDone.checked !== isDone) chkDone.checked = isDone;

    const visInput = card.querySelector('input[data-action="input-visitors"]');
    if (visInput && activeEl !== visInput) {
      const nextVal = count === 0 ? '' : String(count);
      if (visInput.value !== nextVal) visInput.value = nextVal;
    }

    const obsInput = card.querySelector('input[data-action="input-obs"]');
    if (obsInput && activeEl !== obsInput) {
      const nextObs = entry.obs || '';
      if (obsInput.value !== nextObs) obsInput.value = nextObs;
    }

    if (!isFocusedInsideCard) {
      card.className = `rounded-2xl border p-4 transition-all ${
        isDone ? 'bg-slate-900/90 border-emerald-500/40' : isSporadic ? 'bg-slate-900 border-amber-500/35' : 'bg-slate-900 border-slate-800'
      }`;
      const statusBadge = card.querySelector('span.rounded-full');
      if (statusBadge && !statusBadge.closest('label')) {
        statusBadge.textContent = isDone ? 'Concluído' : 'Pendente';
        statusBadge.className = `text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
          isDone ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'
        }`;
      }
    }
  });
}

function renderDays() {
  const container = document.getElementById('daysContainer');
  const entries = getOrderedWeekEntries();
  const editable = userCanEdit();
  container.innerHTML = '';

  entries.forEach((entry) => {
    const dateStr = formatDDMM(entry.dateObj);
    const isDone = Boolean(entry.done);
    const count = Number(entry.visitors) || 0;
    const isSporadic = entry.type === 'sporadic';
    const targetId = isSporadic ? `sporadic_${entry.key}` : `regular_${entry.idx}`;
    const dataTargetAttrs = isSporadic ? `data-entry-type="sporadic" data-key="${entry.key}"` : `data-entry-type="regular" data-idx="${entry.idx}"`;

    const isBuilderOpen = editable && activeVisitBuilder?.targetId === targetId;
    const builderType = isBuilderOpen ? activeVisitBuilder.tipo : 'Escolar';
    const defaultCat = builderType === 'Mediada' ? 'Grupo' : 'Escola';
    const isMediada = builderType === 'Mediada';

    const builderPanelHtml = isBuilderOpen ? `
      <div class="mt-2.5 bg-slate-950 border ${isMediada ? 'border-purple-500/45' : 'border-sky-500/45'} rounded-xl p-3 space-y-2.5 shadow-lg panel-enter" data-builder-box="1">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${isMediada ? 'bg-purple-500/15 text-purple-300 border-purple-500/35' : 'bg-sky-500/15 text-sky-300 border-sky-500/35'}">
            Registrar Visita ${builderType}
          </span>
          <button type="button" data-action="close-visit-builder" class="text-xs text-slate-400 hover:text-white px-1.5 py-0.5">✕</button>
        </div>
        <div class="grid grid-cols-12 gap-2">
          <select data-builder-field="categoria" class="col-span-5 sm:col-span-4 bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-xs font-semibold text-slate-100 focus:outline-none">
            <option value="Escola" ${defaultCat === 'Escola' ? 'selected' : ''}>Escola</option>
            <option value="Universidade" ${defaultCat === 'Universidade' ? 'selected' : ''}>Universidade</option>
            <option value="Grupo" ${defaultCat === 'Grupo' ? 'selected' : ''}>Grupo</option>
          </select>
          <input type="text" data-builder-field="nome" placeholder="${defaultCat === 'Grupo' ? 'Nome do grupo / instituição' : 'Nome da escola'}"
            class="col-span-7 sm:col-span-8 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none" />
          <input type="number" inputmode="numeric" min="1" data-builder-field="quantidade" placeholder="Qtd. pessoas"
            class="col-span-6 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none" />
          <input type="time" data-builder-field="horario" aria-label="Horário"
            class="col-span-6 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none" />
        </div>
        <div class="flex items-center justify-end gap-2 pt-0.5">
          <button type="button" data-action="close-visit-builder" class="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold">Cancelar</button>
          <button type="button" data-action="confirm-visit-builder" ${dataTargetAttrs} class="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow">Confirmar e Inserir</button>
        </div>
      </div>
    ` : '';

    const quickChipsHtml = editable ? `
      <div class="flex items-center gap-1.5 flex-wrap pt-2">
        <button type="button" data-action="open-visit-builder" data-visit-type="Escolar" data-target-id="${targetId}"
          class="text-[11px] font-semibold px-2.5 py-1 rounded-full border transition ${
            isBuilderOpen && builderType === 'Escolar' ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
              : (entry.obs || '').includes('Visita Escolar') ? 'bg-sky-500/20 text-sky-300 border-sky-500/45'
              : 'bg-slate-850 hover:bg-slate-800 text-sky-300/90 border-sky-500/30'
          }">+ Visita Escolar</button>
        <button type="button" data-action="open-visit-builder" data-visit-type="Mediada" data-target-id="${targetId}"
          class="text-[11px] font-semibold px-2.5 py-1 rounded-full border transition ${
            isBuilderOpen && builderType === 'Mediada' ? 'bg-purple-500 text-slate-950 border-purple-400 font-bold'
              : (entry.obs || '').includes('Visita Mediada') ? 'bg-purple-500/20 text-purple-300 border-purple-500/45'
              : 'bg-slate-850 hover:bg-slate-800 text-purple-300/90 border-purple-500/30'
          }">+ Visita Mediada</button>
        ${QUICK_OBS_TAGS.map(tag => {
          const sel = (entry.obs || '').includes(tag);
          return `<button type="button" data-action="quick-tag" data-tag="${escapeHtml(tag)}" ${dataTargetAttrs}
            class="text-[11px] font-medium px-2.5 py-1 rounded-full border transition ${sel ? 'bg-sky-500/20 text-sky-300 border-sky-500/40' : 'bg-slate-850 text-slate-400 border-slate-800'}">+ ${escapeHtml(tag)}</button>`;
        }).join('')}
      </div>
    ` : '';

    const card = document.createElement('div');
    card.className = `rounded-2xl border p-4 transition-all ${
      isDone ? 'bg-slate-900/90 border-emerald-500/40' : isSporadic ? 'bg-slate-900 border-amber-500/35' : 'bg-slate-900 border-slate-800'
    }`;

    card.innerHTML = `
      <div class="flex items-center justify-between gap-3 mb-3.5">
        <label class="flex items-center gap-3 cursor-pointer select-none flex-wrap">
          <input type="checkbox" data-action="toggle-done" ${dataTargetAttrs} ${isDone ? 'checked' : ''} ${!editable ? 'disabled' : ''} class="w-5 h-5 rounded-md accent-emerald-500 cursor-pointer shrink-0" />
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-sm sm:text-base font-bold ${isDone ? 'text-emerald-300' : 'text-white'}">${entry.dayName}</span>
            <span class="text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700/70">${dateStr}</span>
            ${isSporadic ? '<span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">Esporádico</span>' : ''}
          </div>
        </label>
        <span class="text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${isDone ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'}">
          ${isDone ? 'Concluído' : 'Pendente'}
        </span>
      </div>
      <div class="flex items-center gap-2 mb-3">
        <button type="button" data-action="step" data-delta="-1" ${dataTargetAttrs} ${!editable ? 'disabled' : ''} class="w-11 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-lg border border-slate-700 shrink-0 disabled:opacity-40">-1</button>
        <div class="relative flex-1">
          <input type="number" inputmode="numeric" min="0" data-action="input-visitors" ${dataTargetAttrs} ${!editable ? 'disabled' : ''} value="${count === 0 ? '' : count}" placeholder="0"
            class="w-full h-12 bg-slate-950/90 border border-slate-700 focus:border-amber-400 rounded-xl text-center text-xl font-extrabold text-white focus:outline-none" />
          <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-500">vis.</span>
        </div>
        <button type="button" data-action="step" data-delta="1" ${dataTargetAttrs} ${!editable ? 'disabled' : ''} class="w-11 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-lg border border-slate-700 shrink-0 disabled:opacity-40">+1</button>
        <button type="button" data-action="step" data-delta="10" ${dataTargetAttrs} ${!editable ? 'disabled' : ''} class="w-12 h-12 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 font-bold text-sm border border-amber-500/30 shrink-0 disabled:opacity-40">+10</button>
      </div>
      <div>
        <input type="text" data-action="input-obs" ${dataTargetAttrs} ${!editable ? 'disabled' : ''} value="${escapeHtml(entry.obs || '')}" placeholder="Observação opcional (ex.: Visita Escolar: CIEP 496...)"
          class="w-full bg-slate-850/90 border border-slate-800 focus:border-sky-400 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-200 placeholder-slate-500 focus:outline-none" />
        ${quickChipsHtml}
        ${builderPanelHtml}
      </div>
    `;
    container.appendChild(card);
  });
}

function updateWaModeToggleUI() {
  const btnFull = document.getElementById('btnWaModeFull');
  const btnSum = document.getElementById('btnWaModeSummary');
  if (!btnFull || !btnSum) return;
  const isSummary = waMessageMode === 'summary';
  btnFull.className = `px-2.5 py-1 rounded-lg transition ${!isSummary ? 'font-bold bg-emerald-500 text-slate-950' : 'font-semibold text-slate-400 hover:text-white'}`;
  btnSum.className = `px-2.5 py-1 rounded-lg transition ${isSummary ? 'font-bold bg-emerald-500 text-slate-950' : 'font-semibold text-slate-400 hover:text-white'}`;
}

function updateSummaryAndPreview() {
  const weekDates = getWeekDates(currentState.thursdayDate);
  const entries = getOrderedWeekEntries();
  const period = getActivePeriodString();

  renderMonthAndWeekSelector();
  document.getElementById('periodLabel').textContent = period;

  const doneCount = entries.filter(d => d.done).length;
  document.getElementById('progressText').textContent = `${doneCount} de ${entries.length} dias concluídos`;
  document.getElementById('progressBar').style.width = `${entries.length ? (doneCount / entries.length) * 100 : 0}%`;

  const total = entries.reduce((sum, d) => sum + (Number(d.visitors) || 0), 0);
  document.getElementById('totalVisitorsDisplay').textContent = total;

  const peakBadge = document.getElementById('peakDayBadge');
  if (total > 0) {
    let maxVal = -1;
    let peakLabels = [];
    entries.forEach(d => {
      const val = Number(d.visitors) || 0;
      if (val > maxVal) { maxVal = val; peakLabels = [`${d.dayName.split('-')[0]} (${formatDDMM(d.dateObj)}) — ${val}`]; }
      else if (val === maxVal && val > 0) peakLabels.push(`${d.dayName.split('-')[0]} (${formatDDMM(d.dateObj)}) — ${val}`);
    });
    document.getElementById('peakDayText').textContent = peakLabels.join(' / ');
    peakBadge.classList.remove('hidden');
  } else {
    peakBadge.classList.add('hidden');
  }

  const obsBox = document.getElementById('observationsSummaryBox');
  const activeNotes = entries
    .map(d => ({ day: `${d.dayName} (${formatDDMM(d.dateObj)})`, text: (d.obs || '').trim() }))
    .filter(item => item.text.length > 0);

  if (activeNotes.length > 0) {
    document.getElementById('observationsSummaryList').innerHTML = activeNotes
      .map(n => `<li><strong class="text-slate-100">${n.day}:</strong> ${escapeHtml(n.text)}</li>`).join('');
    obsBox.classList.remove('hidden');
  } else {
    obsBox.classList.add('hidden');
  }

  document.getElementById('lastAuditInfo').textContent = currentState.lastUpdatedBy && currentState.lastUpdatedAt
    ? `Última atualização por: ${currentState.lastUpdatedBy} em ${currentState.lastUpdatedAt}`
    : 'Nenhuma alteração registrada nesta semana';

  document.getElementById('lastSundayMonthlyBox')?.classList.toggle('hidden', !isLastSundayOfMonth(weekDates[3]));

  const waMessage = buildWhatsAppMessage({ entries, period, formatDDMM, mode: waMessageMode });
  document.getElementById('whatsappPreview').textContent = waMessage;
  document.getElementById('btnSendWhatsApp').href = `https://api.whatsapp.com/send?text=${encodeURIComponent(waMessage)}`;

  document.getElementById('chkReportSent').checked = Boolean(currentState.reportSent);
  document.getElementById('sentBadge').classList.toggle('hidden', !currentState.reportSent);
  document.getElementById('historyCountBadge').textContent = historyState.length;
  evaluateDailyClosurePending();
}

// ================= HISTÓRICO & RESTAURAÇÃO =================
function getAllConsolidatedWeeks() {
  const entries = getOrderedWeekEntries();
  const currentTotal = entries.reduce((sum, d) => sum + (Number(d.visitors) || 0), 0);
  const currentEntry = {
    id: `cur_${currentState.thursdayDate}`,
    thursdayDate: currentState.thursdayDate,
    periodLabel: getActivePeriodString(),
    total: currentTotal,
    reportSent: Boolean(currentState.reportSent),
    savedAt: currentState.lastUpdatedAt || 'Semana Atual',
    days: entries.map(d => ({
      dayName: d.dayName, dateShort: formatDDMM(d.dateObj), visitors: Number(d.visitors) || 0,
      obs: (d.obs || '').trim(), done: Boolean(d.done), isSporadic: d.type === 'sporadic'
    }))
  };

  const combined = [...historyState];
  const idx = combined.findIndex(w => w.thursdayDate === currentState.thursdayDate);
  if (idx >= 0) combined[idx] = currentEntry;
  else if (currentTotal > 0 || entries.some(d => d.done)) combined.push(currentEntry);
  return combined.sort((a, b) => (a.thursdayDate || '').localeCompare(b.thursdayDate || ''));
}

function renderHistory() {
  renderAnnualDashboard(getAllConsolidatedWeeks());
  const container = document.getElementById('historyListContainer');
  const editable = userCanEdit();

  if (!historyState.length) {
    container.innerHTML = `<div class="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-slate-400 text-sm">Nenhuma semana salva no histórico ainda.</div>`;
    return;
  }

  container.innerHTML = historyState.map(item => `
    <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 shadow">
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="flex items-center gap-2">
            <span class="text-sm sm:text-base font-bold text-white">${item.periodLabel}</span>
            ${item.reportSent ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">Enviado</span>' : ''}
          </div>
          <span class="text-[11px] text-slate-400">Salvo em ${escapeHtml(item.savedAt || '—')}</span>
        </div>
        <div class="text-right">
          <span class="block text-[11px] uppercase text-slate-400 font-semibold">Total</span>
          <span class="text-xl font-extrabold text-amber-400">${item.total}</span>
        </div>
      </div>
      <div class="bg-slate-950/60 rounded-xl p-3 border border-slate-800/80">
        ${item.days.map(d => `
          <div class="flex items-center justify-between text-xs py-1.5 border-b border-slate-800/70 last:border-none gap-2">
            <div>
              <span class="font-semibold text-slate-200">${d.dayName} (${d.dateShort})</span>
              ${d.isSporadic ? '<span class="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">Esporádico</span>' : ''}
              ${d.obs ? `<span class="block text-[11px] text-amber-300/90 mt-0.5">Obs.: ${escapeHtml(d.obs)}</span>` : ''}
            </div>
            <span class="font-bold text-slate-100 shrink-0">${d.visitors} vis.</span>
          </div>
        `).join('')}
      </div>
      ${editable ? `
        <div class="flex items-center justify-end gap-2 pt-1">
          <button type="button" data-history-action="load" data-id="${item.id}" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-semibold border border-slate-700">Carregar no Editor</button>
          <button type="button" data-history-action="delete" data-id="${item.id}" class="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold border border-rose-500/25">Excluir</button>
        </div>
      ` : ''}
    </div>
  `).join('');
}

function restoreStateFromHistoryItem(item) {
  const spRestored = createDefaultSporadicDays();
  const regularRestored = Array.from({ length: 4 }, () => ({ visitors: 0, obs: '', done: false }));

  (item.days || []).forEach(d => {
    const spMeta = SPORADIC_META.find(m => m.label === d.dayName);
    if (spMeta) {
      spRestored[spMeta.key] = { active: true, visitors: Number(d.visitors) || 0, obs: d.obs || '', done: Boolean(d.done) };
    } else {
      const regIdx = DAY_NAMES.indexOf(d.dayName);
      if (regIdx >= 0) regularRestored[regIdx] = { visitors: Number(d.visitors) || 0, obs: d.obs || '', done: Boolean(d.done) };
    }
  });

  return {
    thursdayDate: item.thursdayDate,
    reportSent: Boolean(item.reportSent),
    lastUpdatedBy: currentUserProfile?.name || '',
    lastUpdatedAt: getCurrentBrasiliaTimestamp(),
    sporadicDays: spRestored,
    days: regularRestored
  };
}

// ================= NOTIFICAÇÕES & ATUALIZADOR APK =================
const SUNDAY_REMINDER_ID = 7017;
async function toggleSundayNotification(enable) {
  const cap = window.Capacitor;
  if (!cap?.Plugins?.LocalNotifications) return false;
  try {
    await cap.Plugins.LocalNotifications.cancel({ notifications: [{ id: SUNDAY_REMINDER_ID }] });
    if (!enable || currentState.reportSent) return true;
    const perm = await cap.Plugins.LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') return false;

    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0, 0, 0);
    const day = now.getDay();
    target.setDate(target.getDate() + (day === 0 ? (now >= target ? 7 : 0) : (7 - day)));

    await cap.Plugins.LocalNotifications.schedule({
      notifications: [{
        id: SUNDAY_REMINDER_ID,
        title: 'Memorial às Vítimas do Holocausto',
        body: 'Fechamento semanal: lembre-se de enviar o balanço de visitação para a Diretoria!',
        schedule: { at: target, repeats: true, every: 'week' }
      }]
    });
    return true;
  } catch { return false; }
}

function setupSundayReminderUI() {
  const box = document.getElementById('sundayReminderBox');
  if (!box || !window.Capacitor?.isNativePlatform?.()) return;
  box.classList.remove('hidden');
  const enabled = localStorage.getItem(KEYS.SUNDAY_REMINDER) === '1';
  const btn = document.getElementById('btnToggleSundayReminder');
  btn.textContent = enabled ? 'Alerta Ativo' : 'Ativar Alerta';
  btn.className = enabled
    ? 'px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-xs font-bold shrink-0'
    : 'px-3 py-1.5 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 text-xs font-bold shrink-0';
  document.getElementById('sundayReminderStatus').textContent = enabled ? 'Notificação agendada para domingos às 17h' : 'Alerta local no celular se o envio estiver pendente';
  if (enabled) toggleSundayNotification(true);
}

let latestApkAssetUrl = null;
let latestApkTagName = null;

async function checkForApkUpdate() {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.()) return;
  try {
    const { version } = await cap.Plugins.App.getInfo();
    const res = await fetch('https://api.github.com/repos/MaverickLNP/memorialchecklist/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return;
    const release = await res.json();
    const remoteTag = (release.tag_name || '').replace(/^v/i, '');
    const apkAsset = (release.assets || []).find(a => a.name?.endsWith('.apk'));
    if (!apkAsset) return;

    const r = remoteTag.split('.').map(n => parseInt(n, 10) || 0);
    const l = String(version).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const isNewer = r.some((val, i) => val > (l[i] || 0) && r.slice(0, i).every((v, j) => v === (l[j] || 0)));
    if (!isNewer) return;

    latestApkAssetUrl = apkAsset.browser_download_url;
    latestApkTagName = `v${remoteTag}`;
    document.getElementById('apkNewVersionBadge').textContent = latestApkTagName;
    document.getElementById('apkCurrentVersionText').textContent = `Versão instalada: v${version}`;
    if (release.body) document.getElementById('apkReleaseNotes').textContent = release.body;
    document.getElementById('apkUpdateModal').classList.remove('hidden');
  } catch {}
}

async function downloadAndInstallApkInApp() {
  if (!latestApkAssetUrl) return;
  const cap = window.Capacitor;
  const btnDownload = document.getElementById('btnStartApkDownload');
  const progressBox = document.getElementById('apkDownloadProgressBox');
  btnDownload.disabled = true;
  progressBox.classList.remove('hidden');

  try {
    const response = await fetch(latestApkAssetUrl);
    const contentLength = Number(response.headers.get('content-length')) || 0;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (contentLength > 0) {
        const pct = Math.min(100, Math.round((received / contentLength) * 100));
        document.getElementById('apkDownloadProgressBar').style.width = `${pct}%`;
        document.getElementById('apkDownloadPercentText').textContent = `${pct}%`;
      }
    }

    const base64Data = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onloadend = () => resolve(fr.result.split(',')[1]);
      fr.onerror = reject;
      fr.readAsDataURL(new Blob(chunks, { type: 'application/vnd.android.package-archive' }));
    });

    const savedFile = await cap.Plugins.Filesystem.writeFile({ path: `MemorialVisitacao-${latestApkTagName}.apk`, data: base64Data, directory: 'CACHE' });
    await cap.Plugins.FileOpener.open({ filePath: savedFile.uri, contentType: 'application/vnd.android.package-archive' });
    document.getElementById('apkUpdateModal').classList.add('hidden');
  } catch {
    window.open(latestApkAssetUrl, '_blank');
  } finally {
    btnDownload.disabled = false;
  }
}

// ================= EVENTOS =================
function initEvents() {
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) document.getElementById(closeBtn.dataset.closeModal)?.classList.add('hidden');
  });

  document.querySelectorAll('[data-wa-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      waMessageMode = btn.dataset.waMode;
      localStorage.setItem(KEYS.WA_MODE, waMessageMode);
      updateWaModeToggleUI();
      updateSummaryAndPreview();
    });
  });

  document.getElementById('btnConfirmDailyClosure')?.addEventListener('click', confirmDailyClosurePending);
  document.getElementById('btnStartApkDownload')?.addEventListener('click', downloadAndInstallApkInApp);
  document.getElementById('btnForceSyncOffline')?.addEventListener('click', async () => {
    await flushOfflineQueueIfNeeded();
    if (hasOfflinePendingChanges()) showToast('Ainda sem conexão com o Firebase.');
  });
  window.addEventListener('online', flushOfflineQueueIfNeeded);

  document.getElementById('btnToggleSundayReminder')?.addEventListener('click', async () => {
    const enabled = localStorage.getItem(KEYS.SUNDAY_REMINDER) === '1';
    if (enabled) {
      localStorage.removeItem(KEYS.SUNDAY_REMINDER);
      await toggleSundayNotification(false);
      setupSundayReminderUI();
      showToast('Lembrete desativado.');
    } else if (await toggleSundayNotification(true)) {
      localStorage.setItem(KEYS.SUNDAY_REMINDER, '1');
      setupSundayReminderUI();
      showToast('Lembrete agendado para domingos às 17h!');
    } else {
      showToast('Permissão de notificação necessária no Android.');
    }
  });

  document.getElementById('btnShowLoginTab').addEventListener('click', () => toggleAuthSubTab('login'));
  document.getElementById('btnShowRegisterTab').addEventListener('click', () => toggleAuthSubTab('register'));

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!navigator.onLine) return showToast('Sem conexão com a internet.');
    const email = document.getElementById('loginEmail').value.trim().toLowerCase();
    const password = document.getElementById('loginCredential').value;
    try {
      const cred = await signInWithEmailAndPassword(fbAuth, email, password);
      const profile = (await get(ref(fbDb, `memorial/users/${cred.user.uid}`))).val();
      if (!profile) { await signOut(fbAuth); return showToast('Conta sem perfil ativo.'); }
      localStorage.setItem(KEYS.LAST_ACTIVITY, String(Date.now()));
      onAuthenticatedSuccess(profile);
      showToast(`Bem-vindo(a), ${profile.name}!`);
    } catch {
      showToast('E-mail ou senha inválidos.');
    }
  });

  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (teamUsers.length >= MAX_TEAM_ACCOUNTS) return showToast(`Limite de ${MAX_TEAM_ACCOUNTS} contas atingido.`);
    if (!navigator.onLine) return showToast('Sem conexão com a internet.');

    const name = document.getElementById('regName').value.trim();
    const roleTitle = document.getElementById('regRoleTitle').value.trim();
    const email = document.getElementById('regEmail').value.trim().toLowerCase();
    const password = document.getElementById('regPassword').value;

    if (teamUsers.some(u => (u.email || '').toLowerCase() === email)) return showToast('E-mail já cadastrado.');
    const isFirst = teamUsers.length === 0;

    try {
      const cred = await createUserWithEmailAndPassword(fbAuth, email, password);
      const profile = { uid: cred.user.uid, name, roleTitle, email, role: isFirst ? 'admin' : 'user', isFounder: isFirst, canEdit: true, createdAt: formatDDMMYYYY(new Date()) };
      await set(ref(fbDb, `memorial/users/${cred.user.uid}`), profile);
      onAuthenticatedSuccess(profile);
      showToast('Conta criada com sucesso!');
    } catch {
      showToast('Não foi possível criar a conta.');
    }
  });

  document.getElementById('btnLogout').addEventListener('click', handleLogout);

  // Ações do Painel Admin
  document.getElementById('teamMembersContainer').addEventListener('click', async (e) => {
    if (currentUserProfile?.role !== 'admin') return;
    const btn = e.target.closest('button[data-team-action]');
    if (!btn) return;
    const { teamAction: action, uid } = btn.dataset;
    const member = teamUsers.find(m => m.uid === uid);
    if (!member) return;
    const isFounder = Boolean(member.isFounder);

    if (action === 'edit') {
      if (isFounder && uid !== currentUserProfile.uid) return showToast('Admin Fundador protegido.');
      document.getElementById('editMemberUid').value = uid;
      document.getElementById('editMemberName').value = member.name;
      document.getElementById('editMemberRoleTitle').value = member.roleTitle || '';
      document.getElementById('editMemberModal').classList.remove('hidden');
    } else if (action === 'toggle-admin' && !isFounder && uid !== currentUserProfile.uid) {
      const nextRole = member.role === 'admin' ? 'user' : 'admin';
      await update(ref(fbDb, `memorial/users/${uid}`), { role: nextRole, canEdit: true });
      showToast(`${member.name} agora é ${nextRole === 'admin' ? 'Admin' : 'User'}!`);
    } else if (action === 'toggle-perm' && !isFounder) {
      await update(ref(fbDb, `memorial/users/${uid}`), { canEdit: !member.canEdit });
      showToast(`Permissão atualizada.`);
    } else if (action === 'reset-pass') {
      await sendPasswordResetEmail(fbAuth, member.email);
      showToast(`E-mail de redefinição enviado para ${member.email}!`);
    } else if (action === 'remove' && !isFounder && uid !== currentUserProfile.uid) {
      await remove(ref(fbDb, `memorial/users/${uid}`));
      showToast(`${member.name} removido.`);
    }
  });

  document.getElementById('editMemberForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const uid = document.getElementById('editMemberUid').value;
    await update(ref(fbDb, `memorial/users/${uid}`), {
      name: document.getElementById('editMemberName').value.trim(),
      roleTitle: document.getElementById('editMemberRoleTitle').value.trim()
    });
    document.getElementById('editMemberModal').classList.add('hidden');
    showToast('Dados atualizados!');
  });

  // Navegação de Ano / Mês / Semanas (local por usuário)
  document.getElementById('yearSelectorInput').addEventListener('change', async (e) => {
    const mo = Number(document.getElementById('monthSelectorInput').value.split('-')[1]) || 1;
    const weeks = getOperationalWeeksForMonth(Number(e.target.value), mo);
    if (weeks.length) await selectWeekByThursdayISO(weeks[0].thursdayDate);
  });

  document.getElementById('monthSelectorInput').addEventListener('change', async (e) => {
    const [yr, mo] = e.target.value.split('-').map(Number);
    const weeks = getOperationalWeeksForMonth(yr, mo);
    if (weeks.length) await selectWeekByThursdayISO(weeks[0].thursdayDate);
  });

  document.getElementById('monthWeekButtonsContainer').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-select-week-thu]');
    if (btn) await selectWeekByThursdayISO(btn.dataset.selectWeekThu);
  });

  document.getElementById('adminSporadicMenu').addEventListener('change', async (e) => {
    if (currentUserProfile?.role !== 'admin' || !e.target.dataset.sporadicKey) return;
    const key = e.target.dataset.sporadicKey;
    if (!currentState.sporadicDays) currentState.sporadicDays = createDefaultSporadicDays();
    currentState.sporadicDays[key].active = e.target.checked;
    await persistCurrentWeek(true);
    renderDays();
    updateSummaryAndPreview();
  });

  // Interações nos cards dos dias
  const daysContainer = document.getElementById('daysContainer');
  const getTargetDayObject = (el) => el.dataset.entryType === 'sporadic'
    ? (currentState.sporadicDays ||= createDefaultSporadicDays())[el.dataset.key]
    : currentState.days[Number(el.dataset.idx)];

  daysContainer.addEventListener('click', async (e) => {
    if (!userCanEdit()) return;

    const stepBtn = e.target.closest('button[data-action="step"]');
    if (stepBtn) {
      const dayObj = getTargetDayObject(stepBtn);
      dayObj.visitors = Math.max(0, (Number(dayObj.visitors) || 0) + Number(stepBtn.dataset.delta));
      if (dayObj.visitors > 0 && !dayObj.done) dayObj.done = true;
      await persistCurrentWeek(true);
      renderDays();
      updateSummaryAndPreview();
      return;
    }

    const openBuilderBtn = e.target.closest('button[data-action="open-visit-builder"]');
    if (openBuilderBtn) {
      const { targetId, visitType: tipo } = openBuilderBtn.dataset;
      activeVisitBuilder = (activeVisitBuilder?.targetId === targetId && activeVisitBuilder?.tipo === tipo) ? null : { targetId, tipo };
      renderDays();
      if (activeVisitBuilder) {
        const box = daysContainer.querySelector('[data-builder-box="1"]');
        box?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        box?.querySelector('[data-builder-field="nome"]')?.focus();
      }
      return;
    }

    if (e.target.closest('button[data-action="close-visit-builder"]')) {
      activeVisitBuilder = null;
      renderDays();
      return;
    }

    const confirmBuilderBtn = e.target.closest('button[data-action="confirm-visit-builder"]');
    if (confirmBuilderBtn) {
      const dayObj = getTargetDayObject(confirmBuilderBtn);
      const box = confirmBuilderBtn.closest('[data-builder-box="1"]');
      const formatted = buildElaboratedObservationText(
        activeVisitBuilder?.tipo || 'Escolar',
        box.querySelector('[data-builder-field="categoria"]')?.value,
        box.querySelector('[data-builder-field="nome"]')?.value,
        box.querySelector('[data-builder-field="quantidade"]')?.value,
        box.querySelector('[data-builder-field="horario"]')?.value
      );
      const cur = (dayObj.obs || '').trim();
      dayObj.obs = cur ? `${cur} • ${formatted}` : formatted;
      activeVisitBuilder = null;
      await persistCurrentWeek(true);
      renderDays();
      updateSummaryAndPreview();
      showToast('Visita adicionada nas observações!');
      return;
    }

    const tagBtn = e.target.closest('button[data-action="quick-tag"]');
    if (tagBtn) {
      const dayObj = getTargetDayObject(tagBtn);
      const tag = tagBtn.dataset.tag;
      const cur = (dayObj.obs || '').trim();
      dayObj.obs = cur.includes(tag) ? cur.split(' • ').filter(p => p !== tag).join(' • ') : (cur ? `${cur} • ${tag}` : tag);
      await persistCurrentWeek(true);
      renderDays();
      updateSummaryAndPreview();
    }
  });

  daysContainer.addEventListener('change', async (e) => {
    if (!userCanEdit()) return;
    if (e.target.dataset.builderField === 'categoria') {
      const nomeInput = e.target.closest('[data-builder-box="1"]')?.querySelector('[data-builder-field="nome"]');
      if (nomeInput) nomeInput.placeholder = e.target.value === 'Universidade' ? 'Nome da universidade' : e.target.value === 'Grupo' ? 'Nome do grupo / instituição' : 'Nome da escola';
      return;
    }
    if (e.target.dataset.action === 'toggle-done') {
      getTargetDayObject(e.target).done = e.target.checked;
      await persistCurrentWeek(true);
      renderDays();
      updateSummaryAndPreview();
    }
  });

  let typingSaveTimer = null;
  daysContainer.addEventListener('input', (e) => {
    if (!userCanEdit() || e.target.dataset.builderField) return;
    const dayObj = getTargetDayObject(e.target);
    if (!dayObj) return;

    if (e.target.dataset.action === 'input-visitors') dayObj.visitors = Math.max(0, parseInt(e.target.value, 10) || 0);
    else if (e.target.dataset.action === 'input-obs') dayObj.obs = e.target.value;

    syncCurrentWeekIntoHistoryMemory();
    updateSummaryAndPreview();
    clearTimeout(typingSaveTimer);
    typingSaveTimer = setTimeout(() => persistCurrentWeek(true), 600);
  });

  daysContainer.addEventListener('focusout', () => {
    if (userCanEdit() && typingSaveTimer) {
      clearTimeout(typingSaveTimer);
      typingSaveTimer = null;
      persistCurrentWeek(true);
    }
  });

  // WhatsApp, Relatórios e Próxima Semana
  document.getElementById('chkReportSent').addEventListener('change', async (e) => {
    if (!userCanEdit()) return;
    currentState.reportSent = e.target.checked;
    await persistCurrentWeek(true);
    updateSummaryAndPreview();
    if (localStorage.getItem(KEYS.SUNDAY_REMINDER) === '1') await toggleSundayNotification(!e.target.checked);
    if (e.target.checked) showToast('Relatório marcado como enviado!');
  });

  document.getElementById('btnCopyMessage').addEventListener('click', () => {
    const text = buildWhatsAppMessage({ entries: getOrderedWeekEntries(), period: getActivePeriodString(), formatDDMM, mode: waMessageMode });
    copyTextToClipboard(text, showToast);
    const btnText = document.getElementById('copyBtnText');
    btnText.textContent = 'Copiado!';
    setTimeout(() => { btnText.textContent = 'Copiar Mensagem'; }, 2000);
  });

  const triggerMonthly = () => generateMonthlyReport({ currentState, getWeekDates, formatISO, getAllConsolidatedWeeks, showToast });
  document.getElementById('btnMonthlyReport').addEventListener('click', triggerMonthly);
  document.getElementById('btnLastSundayMonthlyReport')?.addEventListener('click', triggerMonthly);

  document.getElementById('dashYearSelect')?.addEventListener('change', () => renderAnnualDashboard(getAllConsolidatedWeeks()));
  document.getElementById('btnExportExcel')?.addEventListener('click', () => exportOfficialExcel(getAllConsolidatedWeeks(), showToast));
  document.getElementById('btnExportPdf')?.addEventListener('click', () => exportOfficialPdf({ allWeeks: getAllConsolidatedWeeks(), currentUserProfile, formatDDMMYYYY, escapeHtml, showToast }));

  document.getElementById('btnNextWeek').addEventListener('click', () => {
    if (userCanEdit()) document.getElementById('nextWeekModal').classList.remove('hidden');
  });

  document.getElementById('btnConfirmOnlyNext').addEventListener('click', async () => {
    const nextThuISO = formatISO(addDays(parseLocalDate(currentState.thursdayDate), 7));
    await selectWeekByThursdayISO(nextThuISO, false);
    document.getElementById('nextWeekModal').classList.add('hidden');
    showToast(`Semana carregada: ${getActivePeriodString()}`);
  });

  // Abas Principais
  const activeTabClass = 'flex-1 py-2 px-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-1.5 bg-amber-500 text-slate-950 shadow-sm';
  const inactiveTabClass = 'flex-1 py-2 px-2.5 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-1.5 bg-slate-800/80 text-slate-300 hover:bg-slate-800 border border-slate-700/60';

  function switchMainTab(target) {
    ['viewCurrent', 'viewHistory', 'viewTeam'].forEach(id => document.getElementById(id).classList.add('hidden'));
    ['tabCurrent', 'tabHistory', 'tabTeam'].forEach(id => document.getElementById(id).className = inactiveTabClass);

    if (target === 'current') {
      document.getElementById('viewCurrent').classList.remove('hidden');
      document.getElementById('tabCurrent').className = activeTabClass;
    } else if (target === 'history') {
      renderHistory();
      document.getElementById('viewHistory').classList.remove('hidden');
      document.getElementById('tabHistory').className = activeTabClass;
    } else if (target === 'team' && currentUserProfile?.role === 'admin') {
      renderTeamAdmin();
      document.getElementById('viewTeam').classList.remove('hidden');
      document.getElementById('tabTeam').className = activeTabClass;
    }
  }

  document.getElementById('tabCurrent').addEventListener('click', async () => {
    const trueThu = getTrueCurrentThursdayISO();
    if (currentState.thursdayDate !== trueThu) await selectWeekByThursdayISO(trueThu);
    switchMainTab('current');
  });
  document.getElementById('tabHistory').addEventListener('click', () => switchMainTab('history'));
  document.getElementById('tabTeam').addEventListener('click', () => switchMainTab('team'));

  document.getElementById('historyListContainer').addEventListener('click', async (e) => {
    if (!userCanEdit()) return;
    const btn = e.target.closest('button[data-history-action]');
    if (!btn) return;
    const idx = historyState.findIndex(item => item.id === btn.dataset.id);
    if (idx === -1) return;

    if (btn.dataset.historyAction === 'delete') {
      historyState.splice(idx, 1);
      await persistHistoryList();
      renderHistory();
      updateSummaryAndPreview();
      showToast('Registro removido do histórico.');
    } else if (btn.dataset.historyAction === 'load') {
      const item = historyState[idx];
      await selectWeekByThursdayISO(item.thursdayDate, false);
      switchMainTab('current');
      showToast(`Semana ${item.periodLabel} carregada.`);
    }
  });
}

// ================= RELÓGIO, INATIVIDADE E INICIALIZAÇÃO =================
function startLiveClock() {
  const timeEl = document.getElementById('liveClockTime');
  const dateEl = document.getElementById('liveClockDate');
  const timeFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const dateFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: 'long', year: 'numeric' });
  let lastRenderedHour = -1;

  const tick = () => {
    const now = new Date();
    timeEl.textContent = timeFmt.format(now);
    dateEl.textContent = dateFmt.format(now).replace(/\./g, '');
    if (now.getHours() !== lastRenderedHour) {
      lastRenderedHour = now.getHours();
      if (currentUserProfile) updateSummaryAndPreview();
    }
    if (currentUserProfile) evaluateDailyClosurePending();
  };
  tick();
  setInterval(tick, 1000);
}

let lastActivityWriteTs = 0;
['click', 'touchstart', 'keydown', 'input', 'scroll'].forEach(evt => {
  window.addEventListener(evt, () => {
    const now = Date.now();
    if (now - lastActivityWriteTs > 5000) {
      lastActivityWriteTs = now;
      localStorage.setItem(KEYS.LAST_ACTIVITY, String(now));
    }
  }, { passive: true });
});

async function checkSessionInactivityTimeout() {
  if (!currentUserProfile) return;
  const lastAct = Number(localStorage.getItem(KEYS.LAST_ACTIVITY) || 0);
  if (lastAct && Date.now() - lastAct >= INACTIVITY_LIMIT_MS && navigator.onLine && !hasOfflinePendingChanges()) {
    await handleLogout();
    showToast('Sessão encerrada após 1 hora sem interação.');
  }
}

setInterval(checkSessionInactivityTimeout, 15000);

window.addEventListener('DOMContentLoaded', async () => {
  startLiveClock();
  checkForApkUpdate();
  initEvents();

  const cachedRaw = localStorage.getItem(KEYS.CACHED_PROFILE);
  const lastAct = Number(localStorage.getItem(KEYS.LAST_ACTIVITY) || 0);
  if (!navigator.onLine && cachedRaw) {
    try {
      const cachedProfile = JSON.parse(cachedRaw);
      if (!(lastAct > 0 && Date.now() - lastAct >= INACTIVITY_LIMIT_MS) || hasOfflinePendingChanges()) {
        onAuthenticatedSuccess(cachedProfile);
        return showToast('Modo Offline: sessão restaurada.');
      }
    } catch {}
  }

  onAuthStateChanged(fbAuth, async (user) => {
    if (user) {
      const lastActCheck = Number(localStorage.getItem(KEYS.LAST_ACTIVITY) || 0);
      if (lastActCheck > 0 && Date.now() - lastActCheck >= INACTIVITY_LIMIT_MS && navigator.onLine && !hasOfflinePendingChanges()) {
        await handleLogout();
        return showToast('Sessão expirada após 1 hora de inatividade.');
      }
      if (!navigator.onLine && cachedRaw) return onAuthenticatedSuccess(JSON.parse(cachedRaw));

      try {
        const profile = (await get(ref(fbDb, `memorial/users/${user.uid}`))).val();
        if (profile) return onAuthenticatedSuccess(profile);
      } catch {
        if (cachedRaw) return onAuthenticatedSuccess(JSON.parse(cachedRaw));
      }
    }
    await syncTeamCountBeforeAuth();
  });
});