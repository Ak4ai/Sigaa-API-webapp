// Importa a função de exportação do boletim
// <script src="boletim.js"></script> deve estar incluído no index.html antes de script.js para garantir que a função esteja disponível

// URL base da API — em desenvolvimento local o server.js injeta window.API_BASE_URL via index.html
const API_BASE = window.API_BASE_URL || window.location.origin;
let __logoutInProgress = false;
let __sessionVersion = 0;
let __loginFormState = null;
let __csrfToken = null;
let __sessionBootstrap = null;
for (const storage of [localStorage, sessionStorage]) {
  storage.removeItem('sigaa_token');
  storage.removeItem('sigaa_token_info');
}

function restoreLoginForm(fresh = false) {
  let form = document.getElementById('sigaa-form') || __loginFormState?.form;
  if (!form) return null;
  if (fresh) {
    clearLoginFields(form);
    const replacement = form.cloneNode(true);
    replacement.querySelectorAll('[data-bound]').forEach(element => delete element.dataset.bound);
    replacement.addEventListener('submit', handleLoginSubmit);
    replacement.querySelector('#cancel-account-login').addEventListener('click', () => closeProfileLogin());
    if (__loginFormState) {
      __loginFormState.form = replacement;
    } else {
      form.replaceWith(replacement);
    }
    form = replacement;
  }
  if (__loginFormState) {
    __loginFormState.placeholder.replaceWith(__loginFormState.form);
    __loginFormState = null;
  }
  if (fresh) {
    initSelectPerfisSalvos();
    initHomeModeSwitcher();
  }
  return form;
}

function clearLoginFields(form) {
  form?.querySelectorAll('#user, #pass').forEach(input => {
    input.value = '';
    input.defaultValue = '';
  });
}

function detachLoginForm(form = document.getElementById('sigaa-form')) {
  if (!form?.isConnected) return;
  const placeholder = document.createComment('login-form');
  __loginFormState = { form, placeholder };
  form.replaceWith(placeholder);
}

async function notifySuccessfulLogin(user, pass) {
  const form = document.getElementById('sigaa-form');
  if (form) {
    history.replaceState(history.state, '', window.location.href);
    detachLoginForm(form);
  }
  try {
    if (window.isSecureContext && window.PasswordCredential && navigator.credentials?.store) {
      await navigator.credentials.store(new window.PasswordCredential({ id: user, password: pass }));
    }
  } catch (error) {
    // A escolha do gerenciador de senhas não interfere no acesso ao aplicativo.
  } finally {
    clearLoginFields(form);
  }
}

function openProfileLogin(user = '') {
  if (!user && getSavedProfiles().length >= MAX_SAVED_PROFILES) return;
  const form = restoreLoginForm(true);
  if (!form) return;
  document.body.classList.add('adding-account');
  document.getElementById('user').value = user;
  document.getElementById('pass').value = '';
  document.getElementById('error').textContent = '';
  document.getElementById('cancel-account-login').hidden = false;
  const overlay = document.getElementById('loading-overlay');
  if (overlay) overlay.style.display = 'none';
  document.getElementById('home-mode-select').value = getAppMode();
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById(user ? 'pass' : 'user').focus({ preventScroll: true });
  requestAnimationFrame(() => { ajustarAlturaNovidades(); ajustarAlturaCalendarioResponsavel(); });
}

function closeProfileLogin(preservePassword = false) {
  document.body.classList.remove('adding-account');
  const button = document.getElementById('cancel-account-login');
  if (button) button.hidden = true;
  const passwordInput = document.getElementById('pass');
  if (passwordInput && !preservePassword) passwordInput.value = '';
  if (!preservePassword && !document.body.classList.contains('sem-dados')) {
    const form = document.getElementById('sigaa-form');
    clearLoginFields(form);
    detachLoginForm(form);
  }
  requestAnimationFrame(() => { ajustarAlturaNovidades(); ajustarAlturaCalendarioResponsavel(); });
}

async function fetchApi(endpoint, options) {
  const url = new URL(`${API_BASE}${endpoint}`, window.location.href);
  const isLoopback = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  const isLocalDevelopment = url.protocol === 'http:' &&
    isLoopback(url.hostname) && isLoopback(window.location.hostname);
  if (url.protocol !== 'https:' && !isLocalDevelopment) {
    throw new Error('A conexão com o servidor precisa usar HTTPS.');
  }
  const method = (options?.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(method) && !__csrfToken) await loadBrowserSession();
  const headers = { ...(options?.headers || {}) };
  const publicCalendar = endpoint.startsWith('/api/calendario/eventos') && method === 'GET' && options?.credentials === 'omit';
  if (endpoint.startsWith('/api/calendario/eventos') && !publicCalendar && typeof getSelectedProfileUser === 'function') {
    const profile = getSelectedProfileUser();
    if (profile) headers['X-Profile-User'] = profile;
  }
  if (!['GET', 'HEAD'].includes(method)) headers['X-CSRF-Token'] = __csrfToken;
  return fetch(url.href, { ...options, headers, credentials: publicCalendar ? 'omit' : 'include', redirect: 'error' });
}

async function loadBrowserSession() {
  if (__sessionBootstrap) return __sessionBootstrap;
  __sessionBootstrap = (async () => {
    const response = await fetchApi('/api/session');
    if (!response.ok) throw new Error('Não foi possível verificar a sessão. Tente novamente.');
    const info = await response.json();
    __csrfToken = info.csrf;
    if (!__csrfToken) throw new Error('Verificação de segurança indisponível. Atualize a página.');
    if (info.loggedIn) saveSessionInfo(info);
    else clearStoredTokenInfo();
    return info;
  })();
  try { return await __sessionBootstrap; }
  finally { __sessionBootstrap = null; }
}

const STORAGE_LAST_CONSULTA = 'sigaaUltimaConsulta';
const STORAGE_SAVED_PROFILES = 'sigaaPerfisSalvos';
const STORAGE_SELECTED_PROFILE = 'sigaaPerfilSelecionado';
const STORAGE_COMPARISON_MODE = 'sigaaComparisonMode';
const STORAGE_SKIP_SCHEDULE = 'sigaaSkipSchedule';
const STORAGE_HOME_MODE = 'sigaaHomeMode';
const MAX_SAVED_PROFILES = 2;
const DEBUG_LOG_MAX_ENTRIES = 250;
const HOME_MODES = new Set(['graduacao', 'tecnico', 'responsavel']);
const HOME_MODE_LAYOUTS = {
  graduacao: {
    showHomeAviso: true,
    showHomeLists: true,
    showNovidades: true,
    showAtividades: true,
    showToggle: true
  },
  tecnico: {
    showHomeAviso: true,
    showHomeLists: true,
    showNovidades: false,
    showAtividades: true,
    showToggle: false
  },
  responsavel: {
    showHomeAviso: true,
    showHomeLists: true,
    showNovidades: false,
    showAtividades: false,
    showToggle: false
  }
};

const debugConsoleState = {
  initialized: false,
  entries: []
};

const originalConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console)
};

function formatDebugConsoleArg(value) {
  if (value instanceof Error) {
    return value.stack || `${value.name}: ${value.message}`;
  }

  if (typeof value === 'string') {
    return value;
  }

  try {
    return JSON.stringify(value);
  } catch (e) {
    return String(value);
  }
}

function appendDebugConsoleEntry(level, args) {
  const timestamp = new Date().toLocaleTimeString('pt-BR', { hour12: false });
  const message = (args || []).map(formatDebugConsoleArg).join(' ');
  const line = `[${timestamp}] [${String(level || 'log').toUpperCase()}] ${message}`;

  debugConsoleState.entries.push(line);
  if (debugConsoleState.entries.length > DEBUG_LOG_MAX_ENTRIES) {
    debugConsoleState.entries.shift();
  }

  renderDebugConsoleOutput();
}

// Delegated global handlers for home-aviso buttons (ensures clicks captured
// even if DOMContentLoaded timing or overlays interfere). Uses capture to run early.
(function setupGlobalHomeAvisoDelegation() {
  const KEY = 'sigaa_nao_mostrar_aviso';
  function persistDontShow() {
    try { localStorage.setItem(KEY, '1'); return; } catch (e) { }
    try { sessionStorage.setItem(KEY, '1'); return; } catch (e) { }
    try {
      const expires = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toUTCString();
      document.cookie = `${KEY}=1; expires=${expires}; path=/; samesite=lax`;
    } catch (e) { }
  }

  function handleClick(e) {
    try {
      const btn = e.target && e.target.closest && e.target.closest('#fechar-aviso, #nao-mostrar-aviso');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      const aviso = document.getElementById('home-aviso');
      if (btn.id === 'fechar-aviso') {
        try { sessionStorage.setItem(KEY, '1'); } catch (e) { }
        if (aviso) aviso.remove();
        console.log('[Aviso] fechar clicado (delegated global)');
        return;
      }
      // nao-mostrar-aviso
      persistDontShow();
      if (aviso) aviso.remove();
      console.log('[Aviso] não mostrar mais clicado (delegated global)');
    } catch (err) { /* ignore */ }
  }

  document.addEventListener('click', handleClick, true);
  document.addEventListener('touchstart', handleClick, { passive: false, capture: true });
})();

function renderDebugConsoleOutput() {
  const output = document.getElementById('debug-log-output');
  if (!output) return;

  output.textContent = debugConsoleState.entries.length
    ? debugConsoleState.entries.join('\n')
    : 'Sem logs capturados até o momento.';

  output.scrollTop = output.scrollHeight;
}

function initDebugConsolePanel() {
  const copyBtn = document.getElementById('debug-log-copy-btn');
  const clearBtn = document.getElementById('debug-log-clear-btn');

  if (copyBtn && copyBtn.dataset.bound !== '1') {
    copyBtn.dataset.bound = '1';
    copyBtn.addEventListener('click', async () => {
      const text = debugConsoleState.entries.length
        ? debugConsoleState.entries.join('\n')
        : 'Sem logs capturados até o momento.';

      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
        } else {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.left = '-9999px';
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
        }

        const originalLabel = copyBtn.textContent;
        copyBtn.textContent = 'Copiado';
        setTimeout(() => {
          copyBtn.textContent = originalLabel || 'Copiar';
        }, 1200);
      } catch (err) {
        appendDebugConsoleEntry('error', ['Falha ao copiar log:', err]);
      }
    });
  }

  if (clearBtn && clearBtn.dataset.bound !== '1') {
    clearBtn.dataset.bound = '1';
    clearBtn.addEventListener('click', () => {
      debugConsoleState.entries = [];
      renderDebugConsoleOutput();
    });
  }

  renderDebugConsoleOutput();
}

function initDebugConsoleCapture() {
  if (debugConsoleState.initialized) return;
  debugConsoleState.initialized = true;

  ['log', 'info', 'warn', 'error', 'debug'].forEach((level) => {
    console[level] = (...args) => {
      originalConsole[level](...args);
      appendDebugConsoleEntry(level, args);
    };
  });

  window.addEventListener('error', (event) => {
    const location = event?.filename ? `${event.filename}:${event.lineno || 0}` : '';
    appendDebugConsoleEntry('error', [event?.message || 'Erro de script', location].filter(Boolean));
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason instanceof Error
      ? (event.reason.stack || event.reason.message)
      : formatDebugConsoleArg(event?.reason);
    appendDebugConsoleEntry('error', ['Promise rejeitada sem tratamento:', reason]);
  });

  appendDebugConsoleEntry('info', ['Console de depuração inicializado']);
}

initDebugConsoleCapture();

// Verifica preferência global de "não mostrar aviso" (localStorage, sessionStorage, cookie)
function isAvisoSuppressedGlobal() {
  const KEY = 'sigaa_nao_mostrar_aviso';
  try { if (localStorage.getItem(KEY) === '1') return true; } catch (e) { }
  try { if (sessionStorage.getItem(KEY) === '1') return true; } catch (e) { }
  try { const re = new RegExp('(?:^|; )' + KEY + '=1(?:;|$)'); if (re.test(document.cookie)) return true; } catch (e) { }
  return false;
}

function isSkipScheduleEnabled() {
  return localStorage.getItem(STORAGE_SKIP_SCHEDULE) === '1';
}

function setSkipScheduleEnabled(enabled) {
  localStorage.setItem(STORAGE_SKIP_SCHEDULE, enabled ? '1' : '0');
}

function isComparisonModeEnabled() {
  return localStorage.getItem(STORAGE_COMPARISON_MODE) === '1';
}

function setComparisonModeEnabled(enabled) {
  localStorage.setItem(STORAGE_COMPARISON_MODE, enabled ? '1' : '0');
}

function normalizeAppMode(mode) {
  const value = String(mode || '').trim().toLowerCase();
  return HOME_MODES.has(value) ? value : 'graduacao';
}

function getAppMode() {
  return normalizeAppMode(localStorage.getItem(STORAGE_HOME_MODE) || 'graduacao');
}

function setAppMode(mode) {
  localStorage.setItem(STORAGE_HOME_MODE, normalizeAppMode(mode));
}

function getAppModeLayout(mode = getAppMode()) {
  return HOME_MODE_LAYOUTS[normalizeAppMode(mode)] || HOME_MODE_LAYOUTS.graduacao;
}

function applyHomeModeLayout(mode = getAppMode()) {
  const layout = getAppModeLayout(mode);
  const homeAviso = document.getElementById('home-aviso');
  const listasContainer = document.getElementById('home-listas-container');
  const novidadesToggle = document.querySelector('.novidades-toggle');
  const panelNov = document.getElementById('tabela-novidades-container');
  const panelAtiv = document.getElementById('tabela-atividades-container');
  const toggleWrapper = document.getElementById('home-calendar-toggle-wrapper');
  const calendarCheckbox = document.getElementById('calendar-view-checkbox');

  const normalizedMode = normalizeAppMode(mode);

  if (homeAviso) {
    if (layout.showHomeAviso && !isAvisoSuppressedGlobal()) {
      homeAviso.style.display = '';
    } else {
      homeAviso.style.display = 'none';
    }
  }

  if (listasContainer) {
    listasContainer.style.display = layout.showHomeLists ? '' : 'none';
  }

  // Controle do Toggle e Visão do Calendário para Graduação vs Responsável vs Técnico
  let showCalendarInsteadOfLists = false;

  if (normalizedMode === 'responsavel') {
    if (toggleWrapper) toggleWrapper.style.display = 'none';
    showCalendarInsteadOfLists = true;
  } else if (normalizedMode === 'graduacao') {
    if (toggleWrapper) toggleWrapper.style.display = isHomeTabActive() ? 'flex' : 'none';
    if (calendarCheckbox && calendarCheckbox.checked) {
      showCalendarInsteadOfLists = true;
    } else {
      showCalendarInsteadOfLists = false;
    }
  } else {
    if (toggleWrapper) toggleWrapper.style.display = 'none';
    showCalendarInsteadOfLists = false;
  }

  if (showCalendarInsteadOfLists) {
    // Esconde as tabelas e o alternador de novidades
    if (novidadesToggle) novidadesToggle.style.display = 'none';
    if (panelNov) panelNov.style.display = 'none';
    if (panelAtiv) panelAtiv.style.display = 'none';

    // Mostra o calendário e renderiza
    renderResponsibleCalendar(normalizedMode);
  } else {
    // Comportamento normal da interface
    if (novidadesToggle) {
      novidadesToggle.style.display = layout.showToggle && layout.showHomeLists ? '' : 'none';
    }
    if (panelNov) {
      panelNov.style.display = layout.showHomeLists && layout.showNovidades ? '' : 'none';
    }
    if (panelAtiv) {
      panelAtiv.style.display = layout.showHomeLists && layout.showAtividades ? '' : 'none';
    }

    clearResponsibleCalendar();
  }

  if (!layout.showHomeLists) {
    return;
  }

  atualizarHomePainelNovidadesAtividades();
}

function clearResponsibleCalendar() {
  const container = document.getElementById('responsavel-calendar-container');
  const grid = document.getElementById('responsavel-calendar-grid');
  if (container) container.style.display = 'none';
  if (grid) grid.innerHTML = '';
}

function getHomePanelAvailableHeight(panel) {
  const reference = document.getElementById('home-content-header');
  if (!reference || !panel || !panel.getClientRects().length) return 0;
  const rect = reference.getBoundingClientRect();
  return rect.height ? Math.max(120, Math.floor(rect.bottom - panel.getBoundingClientRect().top)) : 0;
}

function ajustarAlturaCalendarioResponsavel() {
  const calendar = document.getElementById('responsavel-calendar-container');
  if (!calendar) return 0;
  if (window.matchMedia('(max-width: 1040px)').matches || !isResponsibleCalendarActive()) {
    calendar.style.height = '';
    calendar.style.maxHeight = '';
    calendar.style.overflow = '';
    delete calendar.dataset.availableHeight;
    return 0;
  }
  const availableHeight = getHomePanelAvailableHeight(calendar);
  if (!availableHeight) return 0;
  calendar.dataset.availableHeight = String(availableHeight);
  calendar.style.height = availableHeight + 'px';
  calendar.style.maxHeight = availableHeight + 'px';
  calendar.style.overflow = 'hidden';
  return availableHeight;
}

function getResponsibleCalendarWeeksToRender(availableHeight) {
  if (isHideHomeInputsEnabled()) {
    return 24;
  }
  const usableHeight = Math.max(0, Number(availableHeight) || 0);
  const headerReserve = 126;
  const rowHeight = 92;
  const rowGap = 10;
  const baseWeeks = 6;
  const spaceForGrid = Math.max(0, usableHeight - headerReserve);
  const fitWeeks = Math.max(baseWeeks, Math.floor((spaceForGrid + rowGap) / (rowHeight + rowGap)));
  return Math.min(10, fitWeeks);
}

let cachedCalendarEvents = null;
let calendarEventsRequest = null;
let lastFetchedCurso = null;
let calendarEventsRevision = 0;
function invalidateCalendarEvents() {
  calendarEventsRevision++;
  cachedCalendarEvents = null;
  calendarEventsRequest = null;
  verifiedExamClasses = [];
  calendarEventsState = 'idle';
}

function obterCursoDoPerfil() {
  try {
    const raw = localStorage.getItem(STORAGE_LAST_CONSULTA);
    if (!raw) return 'mecatronica';
    const data = JSON.parse(raw);
    if (['computacao', 'mecatronica'].includes(data.cursoCalendario)) return data.cursoCalendario;
    const dados = data.dadosInstitucionais || {};
    const curso = dados.Curso || dados.curso || '';
    const cursoNormalized = curso.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const isComputacao = cursoNormalized.includes('COMPUTACAO');
    return isComputacao ? 'computacao' : 'mecatronica';
  } catch (e) {
    console.warn('Erro ao obter curso do perfil, usando padrão mecatronica:', e);
    return 'mecatronica';
  }
}

let verifiedExamClasses = [];
let calendarEventsState = 'idle';
let calendarAccountKey = '';
function examSession() {
  const info = getTokenInfo();
  return info?.cookie && info.user === getSelectedProfileUser() ? info : null;
}
async function fetchCalendarEvents(curso) {
  const info = examSession();
  const key = `${getSelectedProfileUser()}:${info?.expiresAt || ''}`;
  if (calendarAccountKey !== key) {
    calendarAccountKey = key;
    invalidateCalendarEvents();
  }
  if (lastFetchedCurso === curso && cachedCalendarEvents !== null) {
    return cachedCalendarEvents;
  }
  const revision = calendarEventsRevision;
  const requestKey = `${key}:${curso}:${revision}`;
  if (calendarEventsRequest?.key === requestKey) return calendarEventsRequest.promise;
  const request = { key: requestKey };
  calendarEventsState = 'loading';
  populateExamSubjects();
  request.promise = (async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 500));
        if (revision !== calendarEventsRevision) return null;
        const endpoint = `/api/calendario/eventos?curso=${encodeURIComponent(curso)}`;
        let response = await fetchApi(endpoint, { credentials: info ? 'include' : 'omit', signal: AbortSignal.timeout(15000) });
        let privateAccess = !!info;
        if (response.status === 401 || response.status === 409) {
          response = await fetchApi(endpoint, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
          privateAccess = false;
        }
        if (!response.ok) throw new Error(`Calendário indisponível (${response.status})`);
      const data = await response.json();
      const currentInfo = examSession();
      if (key !== `${getSelectedProfileUser()}:${currentInfo?.expiresAt || ''}`) return null;
      if (calendarEventsRequest !== request || revision !== calendarEventsRevision) return null;
      if (!Array.isArray(data.eventos)) throw new Error('Resposta de calendário inválida');
      cachedCalendarEvents = privateAccess ? data.eventos : data.eventos.filter(e => !e.manual);
      verifiedExamClasses = privateAccess ? (data.turmas || []) : [];
      calendarEventsState = privateAccess ? 'ready' : 'public';
      populateExamSubjects();
      lastFetchedCurso = curso;
      console.log(`✨ Eventos carregados: ${cachedCalendarEvents.length} itens.`);
        return cachedCalendarEvents;
      } catch (error) {
        if (attempt === 2) console.warn('Não foi possível carregar os eventos institucionais:', error.message);
      }
    }
    // A failed request is never a successful empty cache; the next view can retry.
    if (calendarEventsRequest === request) {
      calendarEventsState = 'error';
      populateExamSubjects();
    }
    return null;
  })();
  calendarEventsRequest = request;
  try { return await request.promise; }
  finally { if (calendarEventsRequest === request) calendarEventsRequest = null; }
}

// Helper para encurtar e limpar o nome da disciplina para exibição compacta no calendário
function getCleanDisciplineName(name) {
  if (!name) return 'Tarefa';
  let clean = name.split(' - ')[0].split('/')[0].trim();
  clean = clean.replace(/ENGENHARIA DE/i, 'ENG.')
    .replace(/PROGRAMAÇÃO EM/i, 'PROG.')
    .replace(/INTELIGÊNCIA ARTIFICIAL/i, 'I.A.')
    .replace(/MICROPROCESSADORES E MICROCONTROLADORES/i, 'MICROS')
    .replace(/MICROPROCESSADORES/i, 'MICROS')
    .replace(/PESQUISA OPERACIONAL/i, 'P. OPER.')
    .replace(/COMPILADORES/i, 'COMP.')
    .replace(/INTERNET DAS COISAS/i, 'IOT');
  // Trunca a no máximo 9 caracteres
  if (clean.length > 9) {
    clean = clean.substring(0, 8) + '.';
  }
  return clean;
}

let responsibleCalendarMonthsCount = 3;
let _loadingMoreMonths = false;

function createEmptyCalendarFillerCell() {
  const cell = document.createElement('div');
  cell.className = 'home-calendar-day is-muted is-empty-filler';
  return cell;
}

function createResponsibleCalendarDayCell(date, now, targetMonthStart, targetMonthEnd) {
  const cell = document.createElement('div');
  cell.className = 'home-calendar-day';

  const isSameMonth = date.getMonth() === targetMonthStart.getMonth() && date.getFullYear() === targetMonthStart.getFullYear();
  const isToday = date.toDateString() === now.toDateString();
  const isNextMonth = date.getTime() > targetMonthEnd.getTime();
  const isPrevMonth = date.getTime() < targetMonthStart.getTime();

  if (isToday && isSameMonth) {
    cell.classList.add('is-today');
  }

  if (!isSameMonth) {
    cell.classList.add('is-muted');
  }

  if (isNextMonth) {
    cell.classList.add('is-next-month');
  }

  const number = document.createElement('span');
  number.className = 'home-calendar-day-number';
  number.textContent = String(date.getDate()).padStart(2, '0');

  const label = document.createElement('span');
  label.className = 'home-calendar-day-label';
  if (isToday && isSameMonth) {
    label.textContent = 'Hoje';
  } else if (isSameMonth) {
    label.textContent = 'Dia';
  } else if (isPrevMonth) {
    label.textContent = 'Mês anterior';
  } else {
    const monthName = date.toLocaleDateString('pt-BR', { month: 'long' });
    label.textContent = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  }

  cell.appendChild(number);
  cell.appendChild(label);

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const dateStr = `${year}-${month}-${day}`;

  const dayEvents = (cachedCalendarEvents || []).filter(e => e.data === dateStr);

  const pendingDeliveries = (atividadesGlobais || [])
    .filter(a => a.entregaMarcada && !a.concluida)
    .filter(a => {
      const aDate = parseAtividadeDate(a.data);
      if (!aDate) return false;
      const aYear = aDate.getFullYear();
      const aMonth = String(aDate.getMonth() + 1).padStart(2, '0');
      const aDay = String(aDate.getDate()).padStart(2, '0');
      return `${aYear}-${aMonth}-${aDay}` === dateStr;
    })
    .map(a => ({
      data: dateStr,
      tipo: 'entrega',
      titulo: `${a.disciplina}: ${a.descricao}`,
      disciplina: a.disciplina
    }));

  const allDayEvents = [...dayEvents, ...pendingDeliveries];

  if (allDayEvents.length > 0) {
    cell.classList.add('has-events');

    let primaryType = 'outros';
    if (allDayEvents.some(e => e.tipo === 'feriado')) primaryType = 'feriado';
    else if (allDayEvents.some(e => e.tipo === 'recesso')) primaryType = 'recesso';
    else if (allDayEvents.some(e => e.tipo === 'prova')) primaryType = 'prova';
    else if (allDayEvents.some(e => e.tipo === 'entrega')) primaryType = 'entrega';
    else if (allDayEvents.some(e => e.tipo === 'inicio-aulas')) primaryType = 'inicio-aulas';
    else if (allDayEvents.some(e => e.tipo === 'fim-aulas')) primaryType = 'fim-aulas';

    cell.classList.add(`has-event-${primaryType}`);

    const dotsContainer = document.createElement('div');
    dotsContainer.className = 'home-calendar-day-events';

    allDayEvents.forEach(evt => {
      const eventTag = document.createElement('span');
      eventTag.className = `home-calendar-event-tag home-calendar-event-tag-${evt.tipo}`;

      const dot = document.createElement('span');
      dot.className = `home-calendar-dot home-calendar-dot-${evt.tipo}`;

      const text = document.createElement('span');
      text.className = 'home-calendar-event-tag-text';

      let shortType = 'Outros';
      if (evt.tipo === 'feriado') shortType = 'Feriado';
      else if (evt.tipo === 'recesso') shortType = 'Recesso';
      else if (evt.tipo === 'prova') shortType = getCleanDisciplineName(evt.disciplina);
      else if (evt.tipo === 'entrega') shortType = getCleanDisciplineName(evt.disciplina);
      else if (evt.tipo === 'inicio-aulas') shortType = 'Início';
      else if (evt.tipo === 'fim-aulas') shortType = 'Fim';

      text.textContent = (evt.manual && evt.porOutroUsuario ? '⚠ ' : '') + shortType;
      if (evt.manual) eventTag.title = evt.porOutroUsuario ? 'Informada por outro estudante. Confirme com o professor.' : 'Cadastrada por você';

      eventTag.appendChild(dot);
      eventTag.appendChild(text);
      dotsContainer.appendChild(eventTag);
    });

    cell.appendChild(dotsContainer);

    const tooltip = document.createElement('div');
    tooltip.className = 'home-calendar-tooltip';

    allDayEvents.forEach(evt => {
      const item = document.createElement('div');
      item.className = 'home-calendar-tooltip-item';

      const indicator = document.createElement('span');
      indicator.className = `home-calendar-tooltip-dot home-calendar-tooltip-dot-${evt.tipo}`;

      const text = document.createElement('span');
      text.className = 'home-calendar-tooltip-text';
      text.textContent = evt.titulo + (evt.manual ? (evt.porOutroUsuario ? ' · ⚠ Informada por outro estudante' : ' · Cadastrada por você') : '');

      item.appendChild(indicator);
      item.appendChild(text);
      tooltip.appendChild(item);
    });

    cell.appendChild(tooltip);
  }

  return cell;
}

function renderSingleResponsibleMonth(mIndex, now, gridContainer) {
  const targetMonthStart = new Date(now.getFullYear(), now.getMonth() + mIndex, 1);
  const targetMonthEnd = new Date(now.getFullYear(), now.getMonth() + mIndex + 1, 0);

  if (mIndex > 0) {
    const divider = document.createElement('div');
    divider.className = 'home-calendar-month-divider';
    const monthName = targetMonthStart.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    divider.innerHTML = `<span>${monthName.charAt(0).toUpperCase() + monthName.slice(1)}</span>`;
    gridContainer.appendChild(divider);
  }

  if (mIndex === 0) {
    const firstVisible = new Date(targetMonthStart);
    firstVisible.setDate(targetMonthStart.getDate() - targetMonthStart.getDay());
    let cur = new Date(firstVisible);
    while (cur <= targetMonthEnd || cur.getDay() !== 0) {
      gridContainer.appendChild(createResponsibleCalendarDayCell(new Date(cur), now, targetMonthStart, targetMonthEnd));
      cur.setDate(cur.getDate() + 1);
    }
  } else {
    const startDow = targetMonthStart.getDay();
    for (let i = 0; i < startDow; i++) {
      gridContainer.appendChild(createEmptyCalendarFillerCell());
    }

    const lastDayNum = targetMonthEnd.getDate();
    for (let d = 1; d <= lastDayNum; d++) {
      const cur = new Date(targetMonthStart.getFullYear(), targetMonthStart.getMonth(), d);
      gridContainer.appendChild(createResponsibleCalendarDayCell(cur, now, targetMonthStart, targetMonthEnd));
    }

    const endDow = targetMonthEnd.getDay();
    if (endDow < 6) {
      for (let i = 0; i < 6 - endDow; i++) {
        gridContainer.appendChild(createEmptyCalendarFillerCell());
      }
    }
  }
}

function loadMoreResponsibleCalendarMonths() {
  if (_loadingMoreMonths) return;
  _loadingMoreMonths = true;

  const grid = document.getElementById('responsavel-calendar-grid');
  if (!grid) {
    _loadingMoreMonths = false;
    return;
  }

  const now = new Date();
  const nextMonthIndex = responsibleCalendarMonthsCount;
  responsibleCalendarMonthsCount += 2;

  for (let m = nextMonthIndex; m < responsibleCalendarMonthsCount; m++) {
    renderSingleResponsibleMonth(m, now, grid);
  }

  setTimeout(() => {
    _loadingMoreMonths = false;
  }, 100);
}

function renderResponsibleCalendar(mode = getAppMode()) {
  const container = document.getElementById('responsavel-calendar-container');
  const grid = document.getElementById('responsavel-calendar-grid');
  const title = document.getElementById('responsavel-calendar-title');
  if (!container || !grid || !title) return;

  const normalizedMode = normalizeAppMode(mode);
  const isDesktop = window.innerWidth >= 1040;
  const isCalendarActive = normalizedMode === 'responsavel' ||
    (normalizedMode === 'graduacao' && document.getElementById('calendar-view-checkbox')?.checked);

  if (!isCalendarActive || !isDesktop) {
    clearResponsibleCalendar();
    return;
  }

  container.style.display = '';

  const now = new Date();
  const monthLabel = now.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  title.textContent = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);

  ajustarAlturaCalendarioResponsavel();

  if (!grid.dataset.scrollBound) {
    grid.dataset.scrollBound = 'true';
    grid.addEventListener('scroll', () => {
      if (grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 150) {
        loadMoreResponsibleCalendarMonths();
      }
    }, { passive: true });
  }

  const curso = obterCursoDoPerfil();
  if (cachedCalendarEvents === null || lastFetchedCurso !== curso) {
    fetchCalendarEvents(curso).then(events => {
      if (events) {
        renderResponsibleCalendar(mode);
      }
    });
  }

  const savedScrollTop = grid.scrollTop;
  grid.innerHTML = '';

  for (let m = 0; m < responsibleCalendarMonthsCount; m++) {
    renderSingleResponsibleMonth(m, now, grid);
  }

  if (savedScrollTop > 0) {
    grid.scrollTop = savedScrollTop;
  }
}

function syncAppModeSelect(mode) {
  const select = document.getElementById('home-mode-select');
  if (select && select.value !== mode) {
    select.value = mode;
  }
}

function applyAppMode(mode) {
  const normalizedMode = normalizeAppMode(mode);
  const panels = document.querySelectorAll('.home-mode-panel');

  document.body.dataset.homeMode = normalizedMode;
  document.body.dataset.appMode = normalizedMode;
  document.documentElement.dataset.appMode = normalizedMode;

  panels.forEach((panel) => {
    const isActive = panel.dataset.homeMode === normalizedMode;
    panel.classList.toggle('is-active', isActive);
    panel.hidden = !isActive;
  });

  syncAppModeSelect(normalizedMode);

  if (document.body.classList.contains('sem-dados')) {
    const homeAviso = document.getElementById('home-aviso');
    if (homeAviso) homeAviso.style.display = 'none';
    const listasContainer = document.getElementById('home-listas-container');
    if (listasContainer) listasContainer.style.display = 'none';
    const dadosInst = document.getElementById('dados-institucionais');
    if (dadosInst) dadosInst.style.display = 'none';
    const toggleWrapper = document.getElementById('home-calendar-toggle-wrapper');
    if (toggleWrapper) toggleWrapper.style.display = 'none';
    return;
  }

  applyHomeModeLayout(normalizedMode);
  renderResponsibleCalendar(normalizedMode);
  refreshHomeHeightSyncLoop();
  refreshResponsibleCalendarSyncLoop();

  // Reorder view toggle buttons according to mode (responsavel wants 5-day first)
  try { reorderViewToggleButtons(normalizedMode); } catch (e) { /* ignore */ }
}

function reorderViewToggleButtons(mode) {
  const group = document.querySelector('.view-toggle-group');
  if (!group) return;

  // Desired orders
  const respOrder = ['semanal', '3dias', 'lista'];
  const defaultOrder = ['lista', '3dias', 'semanal'];

  const order = normalizeAppMode(mode) === 'responsavel' ? respOrder : defaultOrder;

  const buttons = {};
  group.querySelectorAll('.view-toggle-btn').forEach(btn => {
    const key = btn.dataset.view;
    buttons[key] = btn;
  });

  // Re-append in desired order if buttons exist
  order.forEach(key => {
    if (buttons[key]) group.appendChild(buttons[key]);
  });

  // Ensure one button remains active; if none active, activate first in group
  const active = group.querySelector('.view-toggle-btn.active');
  if (!active) {
    const first = group.querySelector('.view-toggle-btn');
    if (first) first.classList.add('active');
  }
}

function atualizarPainelSemDadosParaModo(modo) {
  const normalized = normalizeAppMode(modo);

  const eyebrow = document.getElementById('visitor-eyebrow');
  const title = document.getElementById('visitor-title');
  const description = document.getElementById('visitor-description');
  const badgeTitle = document.getElementById('visitor-badge-title');
  const badgeDesc = document.getElementById('visitor-badge-desc');
  const note = document.getElementById('visitor-note');

  if (normalized === 'graduacao') {
    if (eyebrow) eyebrow.textContent = 'Acesso Público: Graduação';
    if (title) title.textContent = 'Serviços da Graduação';
    if (description) description.textContent = 'Acesse documentos e canais de comunicação com a coordenação dos cursos de graduação mesmo sem estar logado.';
    if (badgeTitle) badgeTitle.textContent = 'Graduação';
    if (badgeDesc) badgeDesc.textContent = 'Faça login para visualizar notas, horários, frequências e o calendário letivo da graduação.';
    if (note) note.innerHTML = '<strong>Lembrete:</strong> Após realizar o login com seu CPF e senha de graduação, o painel completo com seus dados institucionais e calendário letivo será carregado.';
  } else if (normalized === 'tecnico') {
    if (eyebrow) eyebrow.textContent = 'Acesso Público: Técnico';
    if (title) title.textContent = 'Serviços do Ensino Técnico';
    if (description) description.textContent = 'Acesse informações, requerimentos e canais de comunicação da coordenação do ensino técnico integrado ou subsequente.';
    if (badgeTitle) badgeTitle.textContent = 'Técnico';
    if (badgeDesc) badgeDesc.textContent = 'Faça login para acompanhar boletins, horários de aula, frequências e o calendário letivo do técnico.';
    if (note) note.innerHTML = '<strong>Lembrete:</strong> Após realizar o login com seu CPF e senha de estudante técnico, o painel com diários de classe e calendário do técnico será carregado.';
  } else if (normalized === 'responsavel') {
    if (eyebrow) eyebrow.textContent = 'Acesso Público: Responsável';
    if (title) title.textContent = 'Acompanhamento Acadêmico';
    if (description) description.textContent = 'Acesse documentos gerais e orientações para que pais e responsáveis possam acompanhar a rotina escolar dos alunos.';
    if (badgeTitle) badgeTitle.textContent = 'Responsável';
    if (badgeDesc) badgeDesc.textContent = 'Faça login com seu CPF de responsável cadastrado para visualizar o boletim, faltas e ocorrências do aluno.';
    if (note) note.innerHTML = '<strong>Lembrete:</strong> Após realizar o login com seu CPF e senha cadastrados como responsável, a visão resumida de monitoramento do estudante será carregada.';
  }
}

function initCalendarToggle() {
  const checkbox = document.getElementById('calendar-view-checkbox');
  if (!checkbox || checkbox.dataset.bound === '1') return;
  checkbox.dataset.bound = '1';

  // Recupera o estado anterior do toggle de calendário no modo graduação se existir
  const savedState = localStorage.getItem('sigaa_calendar_view_graduacao') === '1';
  checkbox.checked = savedState;

  checkbox.addEventListener('change', () => {
    localStorage.setItem('sigaa_calendar_view_graduacao', checkbox.checked ? '1' : '0');
    applyHomeModeLayout(getAppMode());
  });
}

function initHomeModeSwitcher() {
  const select = document.getElementById('home-mode-select');
  if (!select || select.dataset.bound === '1') return;

  select.dataset.bound = '1';
  select.addEventListener('change', () => {
    const modo = select.value;
    if (document.body.classList.contains('sem-dados')) {
      applyAppMode(modo);
      atualizarPainelSemDadosParaModo(modo);
    }
  });

  initCalendarToggle();

  const currentMode = getAppMode();
  applyAppMode(currentMode);
  if (document.body.classList.contains('sem-dados')) {
    atualizarPainelSemDadosParaModo(currentMode);
  }
}

function getComparisonProfilesContext() {
  const profiles = getSavedProfiles();
  const selectedUser = getSelectedProfileUser() || (profiles[0]?.user || '');
  const compareProfile = profiles.find(profile => profile.user !== selectedUser) || null;
  const compareHorarios = compareProfile?.data?.horariosSimplificados || [];
  const canCompare = profiles.length >= 2;
  const enabled = canCompare && isComparisonModeEnabled() && compareHorarios.length > 0;

  return {
    enabled,
    canCompare,
    mainUser: selectedUser,
    compareUser: compareProfile?.user || '',
    compareHorarios
  };
}

function updateComparisonToggleState() {
  const toggle = document.getElementById('comparison-mode-toggle');
  if (!toggle) return;

  const ctx = getComparisonProfilesContext();
  if (!ctx.canCompare) {
    toggle.checked = false;
    toggle.disabled = true;
    toggle.title = 'Salve 2 perfis para ativar a comparação';
    setComparisonModeEnabled(false);
    return;
  }

  toggle.disabled = false;
  toggle.checked = isComparisonModeEnabled();
  toggle.title = '';
}

function initComparisonModeToggle() {
  const toggle = document.getElementById('comparison-mode-toggle');
  if (!toggle || toggle.dataset.bound === '1') return;

  toggle.dataset.bound = '1';
  toggle.addEventListener('change', () => {
    setComparisonModeEnabled(toggle.checked);
    preencherTabelaSimplificada(horariosGlobais || []);
    atualizarViewAtiva();
  });

  updateComparisonToggleState();
}

function getSavedProfiles() {
  const raw = localStorage.getItem(STORAGE_SAVED_PROFILES);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(item => item && typeof item.user === 'string' && item.user.trim() && item.data)
      .map(item => ({
        user: item.user.trim(),
        data: item.data,
        updatedAt: Number(item.updatedAt) || Date.now()
      }));
  } catch (e) {
    console.warn('Falha ao ler perfis salvos:', e);
    return [];
  }
}

function setSavedProfiles(profiles) {
  localStorage.setItem(STORAGE_SAVED_PROFILES, JSON.stringify(profiles.slice(0, MAX_SAVED_PROFILES)));
}

function getSelectedProfileUser() {
  const selected = localStorage.getItem(STORAGE_SELECTED_PROFILE);
  return selected ? selected.trim() : '';
}

function setSelectedProfileUser(user) {
  if (!user) {
    localStorage.removeItem(STORAGE_SELECTED_PROFILE);
    return;
  }
  localStorage.setItem(STORAGE_SELECTED_PROFILE, user);
}

function saveConsultaForUser(user, data) {
  const normalizedUser = (user || '').trim();
  localStorage.setItem(STORAGE_LAST_CONSULTA, JSON.stringify(data));
  if (!normalizedUser) return;

  const currentProfiles = getSavedProfiles().filter(item => item.user !== normalizedUser);
  currentProfiles.unshift({
    user: normalizedUser,
    data,
    updatedAt: Date.now()
  });

  setSavedProfiles(currentProfiles);
  setSelectedProfileUser(normalizedUser);
  atualizarSelectPerfisSalvos();
}

function getProfileByUser(user) {
  const normalizedUser = (user || '').trim();
  if (!normalizedUser) return null;
  return getSavedProfiles().find(profile => profile.user === normalizedUser) || null;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


function setTextCells(row, values, tag = 'td') {
  row.replaceChildren(...values.map(value => {
    const cell = document.createElement(tag);
    cell.textContent = String(value ?? '');
    return cell;
  }));
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value), window.location.href);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch (error) { return ''; }
}

function normalizeTextForMatch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function extractSiglaFromCodigoPrefix(disciplina) {
  const text = String(disciplina || '').trim();
  // Ex.: G05FOFT0.01 - FUNDAMENTOS ...  => FOFT
  const match = text.match(/^[A-Z]\d{2}([A-Z]{2,6})\d(?:\.\d+)?\s*-/i);
  return match ? match[1].toUpperCase() : '';
}

function buildSiglaFromWords(text) {
  const stopWords = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'COM', 'EM', 'PARA']);
  const tokens = normalizeTextForMatch(text)
    .replace(/^[A-Z]\d{2}[A-Z]{2,6}\d(?:\.\d+)?\s*-\s*/i, '')
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter(token => !stopWords.has(token));

  if (tokens.length === 0) return '';
  if (tokens.length === 1) return tokens[0].slice(0, 4);
  return tokens.slice(0, 4).map(token => token[0]).join('');
}

function generateDisciplinaSigla(disciplina) {
  const raw = String(disciplina || '').trim();
  if (!raw || raw === '-') return '-';

  const normalized = normalizeTextForMatch(raw)
    .replace(/^[A-Z]\d{2}[A-Z]{2,6}\d(?:\.\d+)?\s*-\s*/i, '')
    .trim();

  // Se já vier sigla entre parênteses no final, prioriza ela (ex.: ... (OFT))
  const parenthesisSigla = raw.match(/\(([A-Z]{2,10})\)\s*$/i);
  if (parenthesisSigla) {
    return parenthesisSigla[1].toUpperCase();
  }

  const directMap = {
    'EQUACAO DIFERENCIAL ORDINARIA': 'EDO',
    'CALCULO COM FUNCOES DE VARIAS VARIAVEIS II': 'CFVV II',
    'MECANICA DOS SOLIDOS II': 'MEC SOL',
    'PESQUISA OPERACIONAL': 'PO'
  };
  if (directMap[normalized]) {
    return directMap[normalized];
  }

  // LABORATORIO DE ... => LAB - <sigla base>
  if (normalized.startsWith('LABORATORIO')) {
    const baseName = normalized.replace(/^LABORATORIO\s*(DE\s*)?/, '').trim();
    const codeSigla = extractSiglaFromCodigoPrefix(raw);
    const baseSigla = codeSigla || buildSiglaFromWords(baseName) || 'LAB';
    return `LAB - ${baseSigla}`;
  }

  // Disciplinas de mecânica sem regra específica
  if (normalized.includes('MECANICA')) {
    return 'MEC';
  }

  // Base principal: sigla do código da disciplina
  const codeSigla = extractSiglaFromCodigoPrefix(raw);
  if (codeSigla) {
    return codeSigla;
  }

  // Fallback: gera pelas palavras do nome
  return buildSiglaFromWords(normalized) || raw;
}

function getDisciplinaLabelForComparisonMobile(disciplina) {
  if (!window.matchMedia('(max-width: 1040px)').matches) {
    return disciplina || '-';
  }
  return generateDisciplinaSigla(disciplina);
}

function openDisciplinaInfoModal(info) {
  document.getElementById('disciplina-info-modal')?.remove();

  const perfil = escapeHtml(info?.perfil || '-');
  const disciplina = escapeHtml(info?.disciplina || '-');
  const turma = escapeHtml(info?.turma || '-');
  const periodo = escapeHtml(info?.periodo || '-');
  const horario = escapeHtml(info?.horario || '-');
  const dia = escapeHtml(info?.dia || '-');
  const sala = escapeHtml(info?.sala || '-');

  const modal = document.createElement('div');
  modal.id = 'disciplina-info-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px';
  modal.innerHTML = `
    <div style="background:#fff;border-radius:12px;max-width:560px;width:100%;max-height:85vh;overflow-y:auto;box-shadow:0 8px 32px rgba(0,0,0,0.25)">
      <div style="padding:20px 24px 12px;border-bottom:1px solid #e0e0e0;display:flex;justify-content:space-between;align-items:center">
        <strong style="font-size:16px">Detalhes da Disciplina</strong>
        <button aria-label="Fechar" style="background:none;border:none;font-size:22px;cursor:pointer;color:#555;padding:0 4px">&times;</button>
      </div>
      <div style="padding:16px 24px 22px">
        <div style="display:inline-block;background:#e8f0fe;color:#1a73e8;border:1px solid #d2e3fc;border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600;margin-bottom:12px">${perfil}</div>
        <h4 style="margin:0 0 14px;font-size:16px;line-height:1.35;color:#1f1f1f">${disciplina}</h4>
        <div style="display:grid;grid-template-columns:120px 1fr;gap:8px 10px;font-size:14px;color:#2b2b2b">
          <div style="color:#666">Turma</div><div><strong>${turma}</strong></div>
          <div style="color:#666">Dia</div><div><strong>${dia}</strong></div>
          <div style="color:#666">Período</div><div><strong>${periodo}</strong></div>
          <div style="color:#666">Horário</div><div><strong>${horario}</strong></div>
          <div style="color:#666">Sala</div><div><strong>${sala}</strong></div>
        </div>
      </div>
    </div>`;

  const closeBtn = modal.querySelector('button');
  closeBtn?.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });
  document.body.appendChild(modal);
}

function getFirstNameFromDadosInstitucionais(dados, fallback = '') {
  if (!dados || typeof dados !== 'object') {
    return (fallback || '').trim();
  }

  const prioritizedKeys = ['Nome do Usuario', 'Nome do Aluno', 'Nome'];
  let nomeCompleto = '';

  for (const key of prioritizedKeys) {
    if (dados[key]) {
      nomeCompleto = String(dados[key]).trim();
      if (nomeCompleto) break;
    }
  }

  if (!nomeCompleto) {
    const dynamicKey = Object.keys(dados).find((key) => key.toLowerCase().includes('nome'));
    if (dynamicKey) {
      nomeCompleto = String(dados[dynamicKey] || '').trim();
    }
  }

  if (!nomeCompleto) {
    return (fallback || '').trim();
  }

  return nomeCompleto.split(/\s+/)[0] || (fallback || '').trim();
}

function getFirstNameFromUser(user) {
  const profile = getProfileByUser(user);
  const dados = profile?.data?.dadosInstitucionais || {};
  return getFirstNameFromDadosInstitucionais(dados, (user || '').trim() || 'Perfil');
}

function obterConsultaInicialSalva() {
  const profiles = getSavedProfiles();
  if (profiles.length > 0) {
    const selectedUser = getSelectedProfileUser();
    const selectedProfile = profiles.find(profile => profile.user === selectedUser) || profiles[0];
    setSelectedProfileUser(selectedProfile.user);
    localStorage.setItem(STORAGE_LAST_CONSULTA, JSON.stringify(selectedProfile.data));
    return selectedProfile.data;
  }

  const dadosLegados = localStorage.getItem(STORAGE_LAST_CONSULTA);
  if (!dadosLegados) return null;
  try {
    return JSON.parse(dadosLegados);
  } catch (e) {
    console.warn('Erro ao ler consulta salva:', e);
    return null;
  }
}

function getProfileSelectBindings() {
  return [
    {
      container: document.getElementById('saved-profiles-container'),
      select: document.getElementById('saved-profile-select')
    }
  ];
}

function atualizarSelectPerfisSalvos() {
  const profiles = getSavedProfiles();
  const bindings = getProfileSelectBindings();

  bindings.forEach(({ container, select }) => {
    if (!container || !select) return;

    select.innerHTML = '<option value="">Selecione um usuário salvo</option>';

    profiles.forEach(profile => {
      const option = document.createElement('option');
      option.value = profile.user;
      const primeiroNome = getFirstNameFromDadosInstitucionais(profile?.data?.dadosInstitucionais, profile.user);
      option.textContent = primeiroNome || profile.user;
      select.appendChild(option);
    });

    container.style.display = profiles.length > 0 ? '' : 'none';
  });

  const selectedUser = getSelectedProfileUser();
  let targetValue = '';
  if (selectedUser && profiles.some(profile => profile.user === selectedUser)) {
    targetValue = selectedUser;
  } else if (profiles.length > 0) {
    targetValue = profiles[0].user;
  }

  bindings.forEach(({ select }) => {
    if (!select) return;
    select.value = targetValue;
  });

  updateComparisonToggleState();
  applyDesktopProfileSelectVisibility();
}

function initSelectPerfisSalvos() {
  const bindings = getProfileSelectBindings();

  bindings.forEach(({ select }) => {
    if (!select || select.dataset.bound === '1') return;

    select.dataset.bound = '1';
    select.addEventListener('change', () => {
      const selectedUser = select.value;
      if (!selectedUser) return;

      switchSavedProfile(selectedUser);
    });
  });
}

function switchSavedProfile(user) {
  const profile = getProfileByUser(user);
  if (!profile?.data) return;
  closeProfileLogin();
  invalidateCalendarEvents();
  setSelectedProfileUser(profile.user);
  localStorage.setItem(STORAGE_LAST_CONSULTA, JSON.stringify(profile.data));
  aplicarDadosConsulta(profile.data);
  atualizarSelectPerfisSalvos();
}

function updateHomeAccountSelector() {
  const details = document.querySelector('#dados-institucionais .dados-user-details');
  if (!details) return;
  const previous = details.querySelector('.dados-user-name');
  const name = details.dataset.accountName || previous?.textContent || 'Usuário';
  if (!isDesktopProfileSelectEnabled()) {
    const label = document.createElement('span');
    label.className = 'dados-user-name';
    label.textContent = name;
    previous?.replaceWith(label);
    syncMobileAccountSelector(null, name);
    return;
  }
  const selectedUser = getSelectedProfileUser();
  const profiles = getSavedProfiles();
  const select = document.createElement('select');
  select.id = 'home-account-select';
  select.className = 'dados-user-name home-account-select';
  select.setAttribute('aria-label', 'Trocar conta salva');
  select.title = name;
  const current = document.createElement('option');
  current.value = selectedUser;
  current.textContent = name;
  current.selected = true;
  current.disabled = true;
  current.hidden = true;
  select.appendChild(current);
  profiles.filter(profile => profile.user !== selectedUser).forEach(profile => {
    const option = document.createElement('option');
    option.value = profile.user;
    option.textContent = getFirstNameFromDadosInstitucionais(profile.data.dadosInstitucionais, profile.user);
    select.appendChild(option);
  });
  if (profiles.length < MAX_SAVED_PROFILES) {
    const option = document.createElement('option');
    option.value = '__add_account__';
    option.textContent = '＋ Adicionar conta';
    select.appendChild(option);
  }
  select.addEventListener('change', () => {
    if (select.value === '__add_account__') {
      select.value = selectedUser;
      openProfileLogin();
    } else {
      switchSavedProfile(select.value);
    }
  });
  previous?.replaceWith(select);
  syncMobileAccountSelector(select, name);
}

function syncMobileAccountSelector(select, name) {
  const previous = document.getElementById('mobile-user-name');
  if (!previous) return;
  const mobile = select ? select.cloneNode(true) : document.createElement('span');
  mobile.id = 'mobile-user-name';
  mobile.classList.add('mobile-user-name');
  if (!select) mobile.textContent = name;
  else mobile.addEventListener('change', () => {
    select.value = mobile.value;
    select.dispatchEvent(new Event('change'));
    mobile.value = select.value;
  });
  previous.replaceWith(mobile);
  // Cloning a select can choose the first enabled option instead of its placeholder.
  if (select) mobile.value = select.value;
}

function fitLoginCard() {
  const card = document.getElementById('home-content');
  if (!card) return;
  if (!document.body.classList.contains('sem-dados')) {
    card.style.removeProperty('zoom');
    return;
  }
  const panel = document.getElementById('tab-home');
  const style = getComputedStyle(panel);
  const available = panel.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const zoom = parseFloat(getComputedStyle(card).zoom) || 1;
  const naturalHeight = card.getBoundingClientRect().height / zoom;
  if (available > 0 && naturalHeight > 0) {
    const next = Math.min(1, available / naturalHeight);
    if (Math.abs(next - zoom) > 0.002) card.style.zoom = String(next);
  }
}

window.addEventListener('resize', fitLoginCard);
window.addEventListener('DOMContentLoaded', () => {
  const observer = new ResizeObserver(fitLoginCard);
  observer.observe(document.getElementById('tab-home'));
  observer.observe(document.getElementById('home-content'));
  new MutationObserver(fitLoginCard).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  fitLoginCard();
});

function aplicarDadosConsulta(data, tempoResposta) {
  invalidateCalendarEvents();
  if (!data) return;

  removerEstiloSemDados();

  if (data.dadosInstitucionais) {
    const inst = { ...data.dadosInstitucionais };
    if (data.horariosSimplificados && data.horariosSimplificados.length > 0) {
      inst['Semestre'] = data.horariosSimplificados[0].semestre;
    }
    renderizarDadosInstitucionais(inst, data.horariosSimplificados?.[0]?.semestre, tempoResposta);
    // Aguarda um pouco para garantir que os elementos estejam no DOM
    setTimeout(() => atualizarLinkCalendarioParaCurso(inst), 100);
  }

  horariosGlobais = data.horariosSimplificados || [];
  preencherTabelaSimplificada(data.horariosSimplificados || []);
  startClassProgressBarUpdates(data.horariosSimplificados || []);
  atualizarViewAtiva();
  preencherTabelaDetalhada(data.horariosDetalhados || []);

  if (data.avisosPorDisciplina) {
    const novidadesFormatadas = data.avisosPorDisciplina.flatMap(({ disciplina, avisos }) =>
      avisos.map(({ data: dataAviso, descricao }) => ({ disciplina, data: dataAviso, descricao }))
    );
    preencherTabelaNovidades(novidadesFormatadas);
    frequenciasGlobais = data.avisosPorDisciplina;
    preencherSelectorFrequencias(frequenciasGlobais);
    preencherTabelaFrequencias(frequenciasGlobais, 'todas');

    notasGlobais = data.avisosPorDisciplina;
    preencherSelectorNotas(notasGlobais);
    preencherTabelaNotas(notasGlobais, 'todas');
  } else {
    preencherTabelaNovidades([]);
    frequenciasGlobais = [];
    notasGlobais = [];
  }

  atividadesGlobais = extrairAtividades(data);
  preencherTabelaAtividades(atividadesGlobais);

  document.getElementById('tabela-horarios-detalhados').style.display = '';
}

document.addEventListener('DOMContentLoaded', function () {
  var btnExportar = document.getElementById('exportar-pdf-btn');
  if (btnExportar) {
    btnExportar.addEventListener('click', function () {
      // notasGlobais deve estar disponível no escopo global
      if (typeof exportarBoletimPDF === 'function' && typeof notasGlobais !== 'undefined') {
        // Busca dados institucionais do DOM, se possível, senão pega do localStorage
        let dadosInstitucionais = null;
        try {
          const dadosDiv = document.getElementById('dados-institucionais');
          if (dadosDiv && dadosDiv.innerText) {
            // Extrai os dados exibidos no DOM
            const linhas = Array.from(dadosDiv.querySelectorAll('li'));
            dadosInstitucionais = {};
            linhas.forEach(li => {
              const txt = li.innerText;
              const idx = txt.indexOf(':');
              if (idx > 0) {
                const chave = txt.slice(0, idx).trim();
                const valor = txt.slice(idx + 1).trim();
                dadosInstitucionais[chave] = valor;
              }
            });
          }
        } catch (e) { dadosInstitucionais = null; }
        // Se não encontrou ou encontrou poucos campos, tenta pegar do localStorage
        if (!dadosInstitucionais || Object.keys(dadosInstitucionais).length < 4) {
          try {
            const dadosSalvos = localStorage.getItem('sigaaUltimaConsulta');
            if (dadosSalvos) {
              const data = JSON.parse(dadosSalvos);
              if (data && data.dadosInstitucionais) {
                dadosInstitucionais = { ...data.dadosInstitucionais };
                // Adiciona o semestre do primeiro horário simplificado, se existir
                if (data.horariosSimplificados && data.horariosSimplificados.length > 0) {
                  dadosInstitucionais['Semestre'] = data.horariosSimplificados[0].semestre;
                }
              }
            }
          } catch (e) { /* ignora erro */ }
        }
        exportarBoletimPDF(notasGlobais, dadosInstitucionais);
      } else {
        alert('Notas não encontradas ou função de exportação não disponível.');
      }
    });
  }

  // Dynamic header scroll behavior with smooth ease animation
  const pageHeader = document.querySelector('.page-header');
  const animationScrollDistance = 100; // Pixels to scroll for full animation (header reaches top)
  const headerHeight = pageHeader?.offsetHeight || 70;

  // Easing function for smooth animation (easeInOutCubic)
  const easeInOutCubic = (t) => {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };

  window.addEventListener('scroll', () => {
    const scrollY = window.scrollY;

    // Calculate progress based on scroll distance (0 to 28px = 0% to 100%)
    let linearProgress = Math.max(0, Math.min(1, scrollY / animationScrollDistance));

    // Apply easing function for smooth acceleration/deceleration
    const easedProgress = easeInOutCubic(linearProgress);

    // Update CSS custom properties with eased progress
    pageHeader?.style.setProperty('--scroll-progress', easedProgress);
    pageHeader?.style.setProperty('--scroll-pad-y', (easedProgress * 2) + 'px');
    pageHeader?.style.setProperty('--scroll-pad-x', (easedProgress * 2) + 'px');
    pageHeader?.style.setProperty('--scroll-margin', (easedProgress * 20) + 'px');
    pageHeader?.style.setProperty('--scroll-radius', (easedProgress * 12) + 'px');
    pageHeader?.style.setProperty('--scroll-blur', (easedProgress * 2) + 'px');
    pageHeader?.style.setProperty('--scroll-shadow', (easedProgress * 0.12) + '');
    pageHeader?.style.setProperty('--scroll-bg', (easedProgress * 0.03) + '');

    // Smoothly transition padding-top throughout the animation
    const basePadding = 20;
    const targetPadding = headerHeight + 4;
    const paddingDiff = targetPadding - basePadding;
    const currentPadding = basePadding + (paddingDiff * easedProgress);
    document.body.style.paddingTop = currentPadding + 'px';
  }, { passive: true });
});
async function handleLoginSubmit(e) {
  e.preventDefault();
  if (__logoutInProgress) return;
  const sessionVersion = __sessionVersion;

  const user = document.getElementById('user').value.trim();
  const pass = document.getElementById('pass').value;
  const manterLogado = document.getElementById('manter-logado').checked;
  const selectedMode = normalizeAppMode(document.getElementById('home-mode-select')?.value || getAppMode());
  // Enter submission should dismiss the input focus ring and mobile keyboard.
  if (e.currentTarget?.contains(document.activeElement)) document.activeElement.blur();

  const errorDiv = document.getElementById('error');
  const dadosDiv = document.getElementById('dados-institucionais');
  const overlayDiv = document.getElementById('loading-overlay');
  errorDiv.textContent = '';
  if (overlayDiv) overlayDiv.style.display = 'flex';

  try {
    // 1. Login e salva token
    const resp = await fetchApi('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user, pass, remember: manterLogado }),
      signal: AbortSignal.timeout(50000)
    });
    if (!resp.ok) {
      const failure = await resp.json().catch(() => ({}));
      if (failure.type === 'ACADEMIC_NOTIFICATIONS_PENDING') {
        showAcademicNotificationsModal({ ...failure, sigaaUrl: 'https://sig.cefetmg.br/sigaa/verTelaLogin.do', instructions: 'Acesse o SIGAA, visualize suas notificações acadêmicas e tente novamente.' });
        if (overlayDiv) overlayDiv.style.display = 'none';
        return;
      }
      throw new Error(failure.error || 'Não foi possível fazer login. Tente novamente.');
    }
    const session = await resp.json();
    __csrfToken = session.csrf;
    if (sessionVersion !== __sessionVersion || __logoutInProgress) {
      await fetchApi('/api/logout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}), signal: AbortSignal.timeout(10000)
      });
      if (overlayDiv) overlayDiv.style.display = 'none';
      return;
    }

    // Salva token junto com informação de expiry (se disponível)
    saveSessionInfo(session);

    // 2. Usa token para buscar dados
    const success = await consultarComToken(null, user, selectedMode, true);
    if (success) await notifySuccessfulLogin(user, pass);
  } catch (error) {
    console.error('Erro no login:', error);
    const isNetworkError = error.name === 'AbortError' || error.name === 'TypeError' || error.message === 'Failed to fetch';
    errorDiv.textContent = isNetworkError
      ? 'Servidor inacessível. Verifique sua conexão ou tente novamente mais tarde.'
      : error.message;
    // Em falha de login (antes de consultar), garante fechamento do overlay
    if (overlayDiv) overlayDiv.style.display = 'none';
  }
}

document.getElementById('sigaa-form').addEventListener('submit', handleLoginSubmit);

document.getElementById('cancel-account-login').addEventListener('click', () => closeProfileLogin());

let __consultaInProgress = false;
async function consultarComToken(token, userFromLogin = '', requestedMode = null, fromPasswordLogin = false) {
  if (__logoutInProgress || __consultaInProgress) return;
  __consultaInProgress = true;
  const loginForm = fromPasswordLogin ? restoreLoginForm() : (document.getElementById('sigaa-form') || __loginFormState?.form);
  const sessionVersion = __sessionVersion;
  const errorDiv = loginForm.querySelector('#error');
  const dadosDiv = document.getElementById('dados-institucionais');
  const overlayDiv = loginForm.querySelector('#loading-overlay');
  errorDiv.textContent = '';
  // Preserve the current layout and cached data until the new response arrives.
  const homeContent = document.getElementById('home-content');
  const refreshing = !fromPasswordLogin && !!dadosDiv.querySelector('.dados-user-row') && !document.body.classList.contains('adding-account');
  if (refreshing && overlayDiv && homeContent) {
    homeContent.classList.add('is-updating');
    homeContent.setAttribute('aria-busy', 'true');
    homeContent.appendChild(overlayDiv);
    clearLoginFields(loginForm);
    detachLoginForm(loginForm);
  }
  if (overlayDiv) {
    overlayDiv.setAttribute('role', 'status');
    overlayDiv.setAttribute('aria-label', refreshing ? 'Atualizando seus dados' : 'Carregando seus dados');
  }
  if (overlayDiv) overlayDiv.style.display = 'flex';

  let queuePollInterval = null;

  try {
    // Gera clientId ANTES de iniciar o scraper
    const clientId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    __currentClientId = clientId;  // Armazena globalmente para polling de progresso

    // inicia contador visível no formulário (agora possui __currentClientId válido)
    startScrapeCounter();
    const inicio = performance.now();

    // Usa AbortController para timeout do fetch principal (180s)
    const controller = new AbortController();
    const FETCH_TIMEOUT_MS = 180_000;
    const fetchTimeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    // Tokens nunca são reenviados por HTTP se a conexão HTTPS falhar.
    const fetchPromise = fetchApi('/api/scraper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Profile-User': userFromLogin || getSelectedProfileUser() },
      body: JSON.stringify({ clientId, skipSchedule: isSkipScheduleEnabled() }),
      signal: controller.signal,
      mode: 'cors',
      credentials: 'include'
    }).finally(() => clearTimeout(fetchTimeoutId));

    // Mostra display de fila imediatamente (o fetch pode demorar)
    updateQueueDisplay(-1, 60000); // -1 = "entrando na fila..."

    // Polling da fila a cada 2s usando clientId para posição exata
    // Para automaticamente após 3 falhas de rede consecutivas
    console.log(`[FILA] clientId deste request: ${clientId}`);
    let pollNetworkErrors = 0;
    const MAX_POLL_ERRORS = 3;
    queuePollInterval = setInterval(async () => {
      try {
        const pollController = new AbortController();
        const pollTimeout = setTimeout(() => pollController.abort(), 5000);
        const statusResp = await fetch(`${API_BASE}/api/queue-status?clientId=${clientId}`, {
          method: 'GET',
          signal: pollController.signal
        });
        clearTimeout(pollTimeout);
        pollNetworkErrors = 0; // reset em caso de sucesso
        const statusData = await statusResp.json();
        console.log(`[FILA] poll response:`, statusData);
        if (statusData.position > 0) {
          updateQueueDisplay(statusData.position, statusData.avgTimeMs);
        } else if (statusData.position === -1) {
          updateQueueDisplay(-1, statusData.avgTimeMs);
        } else {
          updateQueueDisplay(1, statusData.avgTimeMs);
        }
      } catch (e) {
        pollNetworkErrors++;
        console.warn(`[FILA] erro de polling (${pollNetworkErrors}/${MAX_POLL_ERRORS}):`, e.message);
        if (pollNetworkErrors >= MAX_POLL_ERRORS) {
          clearInterval(queuePollInterval);
          queuePollInterval = null;
          controller.abort(); // aborta o fetch principal também
          console.error('[FILA] Servidor inacessível. Polling encerrado.');
        }
      }
    }, 2000);

    const response = await fetchPromise;

    // Para o polling ao receber resposta
    if (queuePollInterval) { clearInterval(queuePollInterval); queuePollInterval = null; }

    const fim = performance.now();
    const duracaoSegundos = ((fim - inicio) / 1000).toFixed(2);

    const data = await response.json();
    if (sessionVersion !== __sessionVersion) return;
    console.log('Consulta concluída.');
    console.log(`⏱ Tempo de resposta da API: ${duracaoSegundos}s`);

    if (!response.ok) {
      if (response.status === 401) {
        clearStoredTokenInfo();
        stopTokenTimer();
        openProfileLogin(userFromLogin || getSelectedProfileUser());
        const loginError = document.getElementById('error');
        if (loginError) loginError.textContent = data.error || 'Sua sessão expirou. Faça login novamente.';
        return false;
      }
      // Verifica se é erro de notificações acadêmicas pendentes
      if (data.type === 'ACADEMIC_NOTIFICATIONS_PENDING') {
        console.log('⚠️  Notificações acadêmicas pendentes detectadas');
        showAcademicNotificationsModal(data);
        stopScrapeCounter(false);
        return;
      }
      throw new Error(data.error || 'Erro ao buscar dados');
    }

    const modeToApply = normalizeAppMode(requestedMode || getAppMode());
    setAppMode(modeToApply);
    applyAppMode(modeToApply);

    const selectedUser = (userFromLogin || document.getElementById('user')?.value || getSelectedProfileUser() || '').trim();
    saveConsultaForUser(selectedUser, data);
    aplicarDadosConsulta(data, duracaoSegundos);
    closeProfileLogin(true);
    return true;

  } catch (error) {
    if (sessionVersion !== __sessionVersion) return;
    console.error('Erro ao consultar com token:', error);
    const isNetworkError = error.name === 'AbortError' || error.name === 'TypeError' || error.message === 'Failed to fetch';
    errorDiv.textContent = isNetworkError
      ? 'Servidor inacessível. Verifique sua conexão ou tente novamente mais tarde.'
      : error.message;
    // para contador com flag de erro
    stopScrapeCounter(false);
    if (queuePollInterval) { clearInterval(queuePollInterval); queuePollInterval = null; }
    hideQueueDisplay();
  } finally {
    __consultaInProgress = false;
    if (refreshing && overlayDiv && homeContent) {
      overlayDiv.style.display = 'none';
      loginForm.appendChild(overlayDiv);
      homeContent.classList.remove('is-updating');
      homeContent.removeAttribute('aria-busy');
    }
    const fimGeral = performance.now();
    const duracaoSegundosGeral = Math.max(1, Math.round((fimGeral - (typeof inicio !== 'undefined' ? inicio : fimGeral)) / 1000));
    stopScrapeCounter(true, duracaoSegundosGeral);
    if (queuePollInterval) { clearInterval(queuePollInterval); queuePollInterval = null; }
    hideQueueDisplay();
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  try { await loadBrowserSession(); } catch (error) { console.warn(error.message); }
  // Inicia display do status do token e tenta usar token salvo
  startTokenTimer();

  applyAppMode(getAppMode());

  // Marca a checkbox 'manter-logado' por padrão
  try {
    const manterCheckbox = document.getElementById('manter-logado');
    if (manterCheckbox) manterCheckbox.checked = true;
  } catch (e) {
    console.warn('Checkbox manter-logado não encontrada');
  }

  const info = getTokenInfo();
  const token = info?.cookie;
  if (token) {
    const now = Date.now();
    const expiresAt = info && info.expiresAt ? info.expiresAt : null;
    if (expiresAt && expiresAt <= now) {
      console.log('Token expirado, removendo.');
      clearStoredTokenInfo();
      stopTokenTimer();
      return;
    }
    console.log('Token encontrado, realizando consulta automática...');
    if (info?.user && info.user === getSelectedProfileUser()) {
      consultarComToken(token, info?.user || getSelectedProfileUser());
    }
  }
  initSelectPerfisSalvos();
  atualizarSelectPerfisSalvos();
  // Ajusta o layout inicial (altura do container de novidades)
  setTimeout(ajustarAlturaNovidades, 60);
  // Ajusta visibilidade das tabs em mobile (esconde Horários/Novidades se necessário)
  setTimeout(ajustarTabsMobileOcultar, 120);
  // Inicia toggle de visualização lista/semanal
  initViewToggle();
  // Inicia switch de comparação de horários entre os 2 perfis salvos
  initComparisonModeToggle();
  // Inicia toggle de troca automática Hoje -> Amanhã
  initAutoTomorrowToggle();
  // Inicia toggle para pular scrap de horários
  initSkipScheduleToggle();
  // Inicia toggle para esconder tipo de entrada e sigaa-form
  initHideHomeInputsToggle();
  // Inicia toggle para exibir tempo de resposta da API
  initApiResponseTimeToggle();
  // Inicia toggle para exibir seleção de perfil no header
  initDesktopProfileSelectToggle();
  // Inicia botão de logout no header
  initHeaderLogoutButton();
  // Inicia botão de refresh no header
  initHeaderRefreshButton();
  // Inicia botões do container de usuário no mobile
  initMobileUserCardButtons();
  // Inicia painel de logs na aba Configurações
  initDebugConsolePanel();
  initHomeModeSwitcher();
  // Swipe mobile temporariamente desativado.
  // Inicia swipe para trocar de tab no mobile
  // initSwipeTabs();
});

const AUTO_TOMORROW_KEY = 'sigaa-auto-tomorrow-after-classes';

function isAutoTomorrowEnabled() {
  return localStorage.getItem(AUTO_TOMORROW_KEY) === '1';
}

const HIDE_HOME_INPUTS_KEY = 'sigaa-hide-home-inputs';

function isHideHomeInputsEnabled() {
  return localStorage.getItem(HIDE_HOME_INPUTS_KEY) === '1';
}

const SHOW_API_RESPONSE_TIME_KEY = 'sigaa-show-api-response-time';

function isApiResponseTimeEnabled() {
  return localStorage.getItem(SHOW_API_RESPONSE_TIME_KEY) === '1';
}

const SHOW_DESKTOP_PROFILE_SELECT_KEY = 'sigaa-show-desktop-profile-select';

function isDesktopProfileSelectEnabled() {
  return localStorage.getItem(SHOW_DESKTOP_PROFILE_SELECT_KEY) === '1';
}

function applyDesktopProfileSelectVisibility() {
  document.body.classList.toggle('home-account-switcher-enabled', isDesktopProfileSelectEnabled());
  const isLoggedIn = !document.body.classList.contains('sem-dados');
  const container = document.getElementById('desktop-saved-profiles-container');
  if (container) container.style.display = isLoggedIn ? '' : 'none';
  for (const id of ['header-logout-btn', 'header-refresh-btn']) {
    const button = document.getElementById(id);
    if (button) button.style.display = isLoggedIn ? '' : 'none';
  }
  const quickActions = document.getElementById('desktop-quick-actions');
  if (quickActions) {
    quickActions.style.display = isLoggedIn ? '' : 'none';
    quickActions.setAttribute('aria-hidden', String(!isLoggedIn));
  }
  if (!isLoggedIn) {
    document.getElementById('desktop-actions-menu')?.classList.remove('open');
    document.getElementById('desktop-actions-menu')?.setAttribute('aria-hidden', 'true');
    document.getElementById('mobile-fab-menu')?.classList.remove('open');
    document.getElementById('fab-minimized')?.classList.remove('visible');
  }
  updateHomeAccountSelector();
}

function applyHideHomeInputsState() {
  const enabled = isHideHomeInputsEnabled();
  if (enabled) {
    document.body.classList.add('hide-home-inputs');
  } else {
    document.body.classList.remove('hide-home-inputs');
  }
}

function getTodayPanelTargetDay(horarios) {
  const diasSemana = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const now = new Date();
  const hojeIdx = now.getDay();
  const hojeNome = diasSemana[hojeIdx];

  if (!isAutoTomorrowEnabled()) {
    return { targetDay: hojeNome, switchedToTomorrow: false, todayName: hojeNome, tomorrowName: diasSemana[(hojeIdx + 1) % 7] };
  }

  const todayClasses = (horarios || []).filter(item => item.dia === hojeNome);
  if (todayClasses.length === 0) {
    return { targetDay: hojeNome, switchedToTomorrow: false, todayName: hojeNome, tomorrowName: diasSemana[(hojeIdx + 1) % 7] };
  }

  let latestEndHour = -1;
  todayClasses.forEach(({ horário }) => {
    const parts = String(horário || '').split('-');
    if (parts.length === 2) {
      latestEndHour = Math.max(latestEndHour, parseHora(parts[1]));
    }
  });

  const currentHour = now.getHours() + now.getMinutes() / 60;
  const shouldSwitch = latestEndHour >= 0 && currentHour >= latestEndHour;
  const tomorrowName = diasSemana[(hojeIdx + 1) % 7];

  return {
    targetDay: shouldSwitch ? tomorrowName : hojeNome,
    switchedToTomorrow: shouldSwitch,
    todayName: hojeNome,
    tomorrowName
  };
}

// ===== Barra de Progresso de Aula =====
let classProgressBarInterval = null;

function getNextClass(horarios) {
  const diasSemana = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const now = new Date();
  const hojeIdx = now.getDay();
  const hojeNome = diasSemana[hojeIdx];
  const currentHour = now.getHours() + now.getMinutes() / 60;

  const todayClasses = (horarios || []).filter(item => item.dia === hojeNome).sort((a, b) => {
    return parseHora(a.horário.split('-')[0]) - parseHora(b.horário.split('-')[0]);
  });

  for (const cls of todayClasses) {
    const [startStr] = cls.horário.split('-');
    const startHour = parseHora(startStr);
    if (startHour > currentHour) {
      return cls;
    }
  }

  return null;
}

function getCurrentClass(horarios) {
  const diasSemana = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const now = new Date();
  const hojeIdx = now.getDay();
  const hojeNome = diasSemana[hojeIdx];
  const currentHour = now.getHours() + now.getMinutes() / 60;
  const DELAY_MINUTES = 5 / 60; // 5 minutos em horas

  const todayClasses = (horarios || []).filter(item => item.dia === hojeNome).sort((a, b) => {
    return parseHora(a.horário.split('-')[0]) - parseHora(b.horário.split('-')[0]);
  });

  for (const cls of todayClasses) {
    const [startStr, endStr] = cls.horário.split('-');
    const startHour = parseHora(startStr);
    const endHour = parseHora(endStr);

    // Aula em progresso se: (currentHour >= startHour + 5min) E (currentHour < endHour)
    if (currentHour >= startHour + DELAY_MINUTES && currentHour < endHour) {
      return cls;
    }
  }

  return null;
}

function updateClassProgressBar(horarios) {
  const container = document.getElementById('class-progress-bar-container');
  const nextClassInfo = document.getElementById('next-class-info');
  const activeClassInfo = document.getElementById('active-class-info');

  if (!container || !nextClassInfo || !activeClassInfo) return;

  const currentClass = getCurrentClass(horarios);
  const nextClass = getNextClass(horarios);

  if (currentClass) {
    // Mostra aula em progresso
    nextClassInfo.style.display = 'none';
    activeClassInfo.style.display = 'block';

    const [startStr, endStr] = currentClass.horário.split('-');
    const startHour = parseHora(startStr);
    const endHour = parseHora(endStr);
    const now = new Date();
    const currentHour = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;

    const totalDuration = endHour - startHour;
    const progressHours = Math.max(0, currentHour - startHour);
    const progressPercent = Math.min(100, (progressHours / totalDuration) * 100);

    // Calcula o tempo faltante em horas, minutos e segundos (com precisão de segundos)
    const totalRemainingSeconds = Math.max(0, Math.round((endHour - currentHour) * 3600));
    const remainingHours = Math.floor(totalRemainingSeconds / 3600);
    const remainingMinutes = Math.floor((totalRemainingSeconds % 3600) / 60);
    const remainingSeconds = totalRemainingSeconds % 60;

    const nameEl = document.getElementById('active-class-name');
    const timeEl = document.getElementById('active-class-time');
    const countdownEl = document.getElementById('active-class-countdown');
    const roomTextEl = document.getElementById('active-class-room-text');
    const fillEl = document.getElementById('progress-bar-fill');
    const percentEl = document.getElementById('progress-percentage');

    if (nameEl) nameEl.textContent = currentClass.disciplina || '-';
    clearResponsibleCalendar();
    if (countdownEl) {
      const countdownStr = `${String(remainingHours).padStart(2, '0')}:${String(remainingMinutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
      countdownEl.textContent = countdownStr;
    }

    // Usa turma que já vem nos dados da aula
    const turma = currentClass.turma || '-';
    if (roomTextEl) {
      roomTextEl.textContent = turma;
    }

    if (fillEl) fillEl.style.width = `${progressPercent}%`;
    if (percentEl) percentEl.textContent = `${Math.round(progressPercent)}%`;

    container.style.display = 'block';
  } else if (nextClass) {
    // Mostra próxima aula
    activeClassInfo.style.display = 'none';
    nextClassInfo.style.display = 'block';

    const nameEl = document.getElementById('next-class-name');
    const roomEl = document.getElementById('next-class-room');

    if (nameEl) nameEl.textContent = nextClass.disciplina || '-';
    if (roomEl) {
      const strongEl = roomEl.querySelector('strong');
      if (strongEl) {
        strongEl.textContent = nextClass.turma || '-';
      }
    }

    container.style.display = 'block';
  } else {
    // Nenhuma próxima aula
    container.style.display = 'none';
  }
}

function startClassProgressBarUpdates(horarios) {
  if (classProgressBarInterval) clearInterval(classProgressBarInterval);

  updateClassProgressBar(horarios);
  classProgressBarInterval = setInterval(() => {
    updateClassProgressBar(horarios);
  }, 1000); // Atualiza a cada 1 segundo para contador regressivo em tempo real
}

function stopClassProgressBarUpdates() {
  if (classProgressBarInterval) {
    clearInterval(classProgressBarInterval);
    classProgressBarInterval = null;
  }
}

function initAutoTomorrowToggle() {
  const toggle = document.getElementById('auto-tomorrow-toggle');
  if (!toggle) return;

  toggle.checked = isAutoTomorrowEnabled();
  toggle.addEventListener('change', () => {
    localStorage.setItem(AUTO_TOMORROW_KEY, toggle.checked ? '1' : '0');
    if (horariosGlobais && horariosGlobais.length > 0) {
      preencherTabelaSimplificada(horariosGlobais);
      atualizarViewAtiva();
    }
  });
}

function initSkipScheduleToggle() {
  const toggle = document.getElementById('skip-schedule-toggle');
  if (!toggle) return;

  toggle.checked = isSkipScheduleEnabled();
  toggle.addEventListener('change', () => {
    setSkipScheduleEnabled(toggle.checked);
  });
}

function initHideHomeInputsToggle() {
  const toggle = document.getElementById('hide-home-inputs-toggle');
  if (!toggle) return;

  toggle.checked = isHideHomeInputsEnabled();
  applyHideHomeInputsState();

  toggle.addEventListener('change', () => {
    localStorage.setItem(HIDE_HOME_INPUTS_KEY, toggle.checked ? '1' : '0');
    applyHideHomeInputsState();
  });
}

function initApiResponseTimeToggle() {
  const toggle = document.getElementById('show-api-response-time-toggle');
  if (!toggle) return;

  toggle.checked = isApiResponseTimeEnabled();
  toggle.addEventListener('change', () => {
    localStorage.setItem(SHOW_API_RESPONSE_TIME_KEY, toggle.checked ? '1' : '0');
    try {
      const raw = localStorage.getItem(STORAGE_LAST_CONSULTA);
      if (raw) {
        const data = JSON.parse(raw);
        if (data.dadosInstitucionais) {
          renderizarDadosInstitucionais(data.dadosInstitucionais, data.semestreAtual, data.tempoResposta);
        }
      }
    } catch (e) { /* ignore */ }
  });
}

function initDesktopProfileSelectToggle() {
  const toggle = document.getElementById('show-desktop-profile-select-toggle');
  if (!toggle) return;

  toggle.checked = isDesktopProfileSelectEnabled();
  applyDesktopProfileSelectVisibility();

  toggle.addEventListener('change', () => {
    localStorage.setItem(SHOW_DESKTOP_PROFILE_SELECT_KEY, toggle.checked ? '1' : '0');
    applyDesktopProfileSelectVisibility();
  });
}

function initHeaderLogoutButton() {
  const headerLogoutBtn = document.getElementById('header-logout-btn');
  if (headerLogoutBtn) {
    headerLogoutBtn.addEventListener('click', executarLogoutAction);
  }
}

function executarRefreshHeader() {
  const info = getTokenInfo();
  const token = info?.cookie;
  if (!info?.user || info.user !== getSelectedProfileUser()) {
    openProfileLogin(getSelectedProfileUser());
    return;
  }
  if (token) {
    consultarComToken(token, getSelectedProfileUser());
  } else {
    const form = document.getElementById('sigaa-form');
    if (form) {
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      }
    }
  }
}

function initHeaderRefreshButton() {
  const refreshBtn = document.getElementById('header-refresh-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      refreshBtn.classList.add('is-refreshing');
      setTimeout(() => refreshBtn.classList.remove('is-refreshing'), 1000);
      executarRefreshHeader();
    });
  }
}

function initMobileUserCardButtons() {
  const mobileRefreshBtn = document.getElementById('mobile-refresh-btn');
  if (mobileRefreshBtn && mobileRefreshBtn.dataset.bound !== '1') {
    mobileRefreshBtn.dataset.bound = '1';
    mobileRefreshBtn.addEventListener('click', () => {
      mobileRefreshBtn.classList.add('is-refreshing');
      setTimeout(() => mobileRefreshBtn.classList.remove('is-refreshing'), 1000);
      executarRefreshHeader();
    });
  }

  const mobileLogoutBtn = document.getElementById('mobile-logout-btn');
  if (mobileLogoutBtn && mobileLogoutBtn.dataset.bound !== '1') {
    mobileLogoutBtn.dataset.bound = '1';
    mobileLogoutBtn.addEventListener('click', executarLogoutAction);
  }
}

// Botão de logout/apagar informações
async function executarLogoutAction() {
  if (__logoutInProgress) return;
  if (!confirm('Tem certeza que deseja sair?\nSeus dados salvos serão apagados.')) return;

  __logoutInProgress = true;
  try {
    const response = await fetchApi('/api/logout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}), signal: AbortSignal.timeout(10000)
    });
    if (!response.ok && response.status !== 401) throw new Error('Logout não confirmado.');
    __csrfToken = null;

  } catch (error) {
    alert('Não foi possível encerrar a sessão no servidor. Verifique sua conexão e tente novamente.');
    return;
  } finally {
    __logoutInProgress = false;
  }
  __sessionVersion++;
  closeProfileLogin();
  restoreLoginForm(true);
  stopPollingProgress();
  hideQueueDisplay();

  // 0. Para atualizações da barra de progresso
  stopClassProgressBarUpdates();

  // 1. Remove tokens do storage
  clearStoredTokenInfo();
  stopTokenTimer();

  // 2. Remove dados salvos do localStorage
  localStorage.removeItem('sigaaUltimaConsulta');
  localStorage.removeItem(STORAGE_SAVED_PROFILES);
  localStorage.removeItem(STORAGE_SELECTED_PROFILE);
  localStorage.removeItem(STORAGE_COMPARISON_MODE);
  localStorage.removeItem('sigaa_aviso_fechado');

  // 3. Limpa variáveis globais em memória
  horariosGlobais = [];
  frequenciasGlobais = [];
  notasGlobais = [];
  atividadesGlobais = [];
  novidadesGlobais = [];

  // 4. Limpa toda a interface — dados institucionais
  const dadosDiv = document.getElementById('dados-institucionais');
  if (dadosDiv) dadosDiv.innerHTML = '';

  // 5. Limpa tabelas de horários (simplificada)
  ['tabela-horarios-hoje', 'tabela-horarios-segunda', 'tabela-horarios-terca',
    'tabela-horarios-quarta', 'tabela-horarios-quinta', 'tabela-horarios-sexta'
  ].forEach(id => {
    const tbl = document.getElementById(id);
    if (tbl) {
      const tbody = tbl.querySelector('tbody');
      if (tbody) tbody.innerHTML = '';
      tbl.style.display = 'none';
    }
  });

  // 6. Limpa tabela detalhada
  const tblDet = document.getElementById('tabela-horarios-detalhados');
  if (tblDet) {
    const tbody = tblDet.querySelector('tbody');
    if (tbody) tbody.innerHTML = '';
    tblDet.style.display = 'none';
  }

  // 7. Limpa frequências
  const tblFreq = document.getElementById('tabela-frequencias');
  if (tblFreq) {
    const tbody = tblFreq.querySelector('tbody');
    if (tbody) tbody.innerHTML = '';
    tblFreq.style.display = 'none';
  }
  const selFreq = document.getElementById('select-disciplina-frequencia');
  if (selFreq) selFreq.innerHTML = '<option value="todas">Todas</option>';
  const resumoFreq = document.getElementById('resumo-frequencia-disciplina');
  if (resumoFreq) resumoFreq.innerHTML = '';
  const barraFreq = document.getElementById('barra-progresso-faltas');
  if (barraFreq) barraFreq.innerHTML = '';

  // 8. Limpa notas
  const tblNotas = document.getElementById('tabela-notas');
  if (tblNotas) {
    const tbody = tblNotas.querySelector('tbody');
    if (tbody) tbody.innerHTML = '';
    tblNotas.style.display = 'none';
  }
  const selNotas = document.getElementById('select-disciplina-notas');
  if (selNotas) selNotas.innerHTML = '<option value="todas">Todas</option>';

  // 9. Limpa novidades e atividades
  const tblNovHome = document.getElementById('tabela-novidades-home');
  if (tblNovHome) {
    const tbody = tblNovHome.querySelector('tbody');
    if (tbody) tbody.innerHTML = '';
    tblNovHome.style.display = 'none';
  }
  const tblAtivHome = document.getElementById('tabela-atividades-home');
  if (tblAtivHome) {
    const tbody = tblAtivHome.querySelector('tbody');
    if (tbody) tbody.innerHTML = '';
    tblAtivHome.style.display = 'none';
  }
  const tblAtivTab = document.getElementById('tabela-atividades-atividades');
  if (tblAtivTab) {
    const tbody = tblAtivTab.querySelector('tbody');
    if (tbody) tbody.innerHTML = '';
    tblAtivTab.style.display = 'none';
  }
  tabCalendarCurrentDate = new Date();
  tabCalendarSelectedDate = new Date();
  const tabGrid = document.getElementById('tab-calendar-grid');
  if (tabGrid) tabGrid.innerHTML = '';
  const tabAgenda = document.getElementById('tab-agenda-events-list');
  if (tabAgenda) tabAgenda.innerHTML = '<div class="tab-agenda-empty">Selecione um dia para ver as atividades.</div>';

  // 10. Limpa timer/status de scrape
  const scrapeTimer = document.getElementById('scrape-timer');
  if (scrapeTimer) scrapeTimer.remove();
  const tokenStatus = document.getElementById('token-status');
  if (tokenStatus) tokenStatus.textContent = '';

  // 11. Limpa campos de login
  const userInput = document.getElementById('user');
  const passInput = document.getElementById('pass');
  if (userInput) userInput.value = '';
  if (passInput) passInput.value = '';

  atualizarSelectPerfisSalvos();
  updateComparisonToggleState();

  // 12. Limpa erros e loading
  const errorDiv = document.getElementById('error');
  if (errorDiv) errorDiv.textContent = '';
  const overlayDiv = document.getElementById('loading-overlay');
  if (overlayDiv) overlayDiv.style.display = 'none';

  // 13. Volta para a tab Home
  document.querySelectorAll('.tab-button').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
  const homeTab = document.querySelector('[data-tab="tab-home"]');
  const homeContent = document.getElementById('tab-home');
  if (homeTab) homeTab.classList.add('active');
  if (homeContent) homeContent.classList.add('active');

  // 14. Reaplica estilo de "sem dados" — volta à interface inicial de login
  const homeContentDiv = document.getElementById('home-content');
  const tabHomeDiv = document.getElementById('tab-home');
  if (homeContentDiv) {
    homeContentDiv.classList.add('sem-dados');
    if (!homeContentDiv.querySelector('.mensagem-sem-dados')) {
      homeContentDiv.insertAdjacentHTML('beforeend', `
        <div class="mensagem-sem-dados">
          Nenhum dado encontrado.<br>
          Faça login para visualizar suas informações.
        </div>
      `);
    }
  }
  if (tabHomeDiv) tabHomeDiv.classList.add('sem-dados');
  document.body.classList.add('sem-dados');
  atualizarPainelSemDadosParaModo(getAppMode());
  applyDesktopProfileSelectVisibility();

  // 15. Esconde elementos que só aparecem com dados
  const dadosInst = document.getElementById('dados-institucionais');
  if (dadosInst) dadosInst.style.display = 'none';
  const listasContainer = document.getElementById('home-listas-container');
  if (listasContainer) listasContainer.style.display = 'none';
  const homeAviso = document.getElementById('home-aviso');
  if (homeAviso) homeAviso.style.display = 'none';

  // 16. Esconde a barra de tabs inteira e o FAB
  const tabsBar = document.querySelector('.tabs');
  if (tabsBar) tabsBar.style.display = 'none';
  const fab = document.getElementById('mobile-fab');
  if (fab) {
    fab.classList.add('minimized');
    setTimeout(() => {
      fab.style.display = 'none';
    }, 300);
  }

  // 17. Limpa o guia interativo de horários
  if (scheduleInterval) clearInterval(scheduleInterval);
  const interactiveGuide = document.getElementById('interactive-schedule-guide');
  if (interactiveGuide) interactiveGuide.style.display = 'none';
  applyDesktopProfileSelectVisibility();
}

// Salva os dados para filtrar depois
let frequenciasGlobais = [];
let atividadesGlobais = [];
let novidadesGlobais = [];
let tabCalendarCurrentDate = new Date();
let tabCalendarSelectedDate = new Date();
let scheduleInterval = null;
let __homeHeightSyncInterval = null;
let __responsibleCalendarSyncInterval = null;

function isHomeTabActive() {
  const homeTab = document.getElementById('tab-home');
  return !!homeTab && homeTab.classList.contains('active') && document.visibilityState === 'visible';
}
function runHomeHeightSyncTick() {
  if (!isHomeTabActive()) return;
  atualizarHomePainelNovidadesAtividades();
  ajustarAlturaNovidades();
  if (isResponsibleCalendarActive()) {
    ajustarAlturaCalendarioResponsavel();
  }
}

function startHomeHeightSyncLoop() {
  if (__homeHeightSyncInterval) return;
  __homeHeightSyncInterval = setInterval(() => {
    if (!isHomeTabActive()) {
      stopHomeHeightSyncLoop();
      return;
    }
    runHomeHeightSyncTick();
  }, 350);
}

function stopHomeHeightSyncLoop() {
  if (!__homeHeightSyncInterval) return;
  clearInterval(__homeHeightSyncInterval);
  __homeHeightSyncInterval = null;
}

function refreshHomeHeightSyncLoop() {
  if (isHomeTabActive()) {
    startHomeHeightSyncLoop();
    runHomeHeightSyncTick();
    const toggleWrapper = document.getElementById('home-calendar-toggle-wrapper');
    if (toggleWrapper) {
      const mode = getAppMode();
      const isGraduacao = normalizeAppMode(mode) === 'graduacao';
      const semDados = document.body.classList.contains('sem-dados');
      toggleWrapper.style.display = (isGraduacao && !semDados) ? 'flex' : 'none';
    }
  } else {
    stopHomeHeightSyncLoop();
    const toggleWrapper = document.getElementById('home-calendar-toggle-wrapper');
    if (toggleWrapper) toggleWrapper.style.display = 'none';
  }
}

function isResponsibleCalendarActive() {
  if (!isHomeTabActive()) return false;
  const mode = normalizeAppMode(getAppMode());
  if (mode === 'responsavel') return true;
  if (mode === 'graduacao') {
    const checkbox = document.getElementById('calendar-view-checkbox');
    return !!(checkbox && checkbox.checked);
  }
  return false;
}

function runResponsibleCalendarSyncTick() {
  if (!isResponsibleCalendarActive()) return;
  renderResponsibleCalendar(getAppMode());
}

function startResponsibleCalendarSyncLoop() {
  if (__responsibleCalendarSyncInterval) return;
  __responsibleCalendarSyncInterval = setInterval(() => {
    if (!isResponsibleCalendarActive()) {
      stopResponsibleCalendarSyncLoop();
      return;
    }
    runResponsibleCalendarSyncTick();
  }, 2500);
}

function stopResponsibleCalendarSyncLoop() {
  if (!__responsibleCalendarSyncInterval) return;
  clearInterval(__responsibleCalendarSyncInterval);
  __responsibleCalendarSyncInterval = null;
}

function refreshResponsibleCalendarSyncLoop() {
  stopResponsibleCalendarSyncLoop();
}

function extrairAtividades(data) {
  if (!data) return [];

  let list = [];

  // Fallback: filtra avisos que parecem atividades acadêmicas.
  if (Array.isArray(data.avisosPorDisciplina)) {
    const regexAtividade = /(atividade|lista|trabalho|tarefa|exercicio|exercício|projeto|seminario|seminário|avaliacao|avaliação|prova|entrega)/i;
    list = data.avisosPorDisciplina.flatMap(({ disciplina, avisos }) =>
      (avisos || [])
        .filter(aviso => regexAtividade.test(aviso?.descricao || ''))
        .map(({ data: dataAviso, descricao }) => ({
          disciplina,
          data: dataAviso || '',
          descricao: descricao || '',
          entregaMarcada: false,
          concluida: false
        }))
    );
  }

  // Adiciona atividades com entrega marcada vindas de atividadesPortal
  if (Array.isArray(data.atividadesPortal)) {
    data.atividadesPortal.forEach(ap => {
      // Evita duplicatas se a mesma atividade com o mesmo nome e disciplina já foi extraída
      const isDup = list.some(item =>
        item.disciplina.toUpperCase() === ap.disciplina.toUpperCase() &&
        (item.descricao.includes(ap.descricao) || ap.descricao.includes(item.descricao) ||
          item.descricao.toLowerCase().replace(/[^a-z0-9]/g, '') === ap.descricao.toLowerCase().replace(/[^a-z0-9]/g, ''))
      );
      if (!isDup) {
        list.push({
          disciplina: ap.disciplina,
          data: ap.data,
          descricao: ap.descricao,
          entregaMarcada: ap.entregaMarcada,
          concluida: ap.concluida
        });
      } else {
        // Se já existe, apenas atualiza para ter o flag e concluida da versão mais detalhada do portal
        const existing = list.find(item =>
          item.disciplina.toUpperCase() === ap.disciplina.toUpperCase() &&
          (item.descricao.includes(ap.descricao) || ap.descricao.includes(item.descricao) ||
            item.descricao.toLowerCase().replace(/[^a-z0-9]/g, '') === ap.descricao.toLowerCase().replace(/[^a-z0-9]/g, ''))
        );
        if (existing) {
          existing.entregaMarcada = true;
          existing.concluida = ap.concluida;
          if (ap.data && (!existing.data || existing.data.length < ap.data.length)) {
            existing.data = ap.data;
          }
          // Atualiza descrição para incluir o tipo se já não tiver
          if (!existing.descricao.startsWith('[')) {
            existing.descricao = ap.descricao;
          }
        }
      }
    });
  }

  return list;
}

function preencherSelectorFrequencias(avisosPorDisciplina) {
  const select = document.getElementById('select-disciplina-frequencia');
  select.innerHTML = '<option value="todas">Todas</option>';
  avisosPorDisciplina.forEach(disc => {
    const nome = disc.disciplina;
    if (![...select.options].some(opt => opt.value === nome)) {
      const option = document.createElement('option');
      option.value = nome;
      option.textContent = nome;
      select.appendChild(option);
    }
  });
}

let __freqStatusFilter = 'todos';
let __tecnicoCargaHoraria = null;

(function carregarCargaHorariaTecnico() {
  fetch('tecnico-carga-horaria.json')
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (!data) return;
      __tecnicoCargaHoraria = data;
      const mode = document.body.getAttribute('data-app-mode') || '';
      if (['tecnico', 'responsavel'].includes(mode) && Array.isArray(frequenciasGlobais) && frequenciasGlobais.length) {
        const sel = document.getElementById('select-disciplina-frequencia');
        preencherTabelaFrequencias(frequenciasGlobais, sel ? sel.value : 'todas');
      }
    })
    .catch(() => {});
})();

function resolverCargaHorariaTecnico(nomeDisciplina) {
  const mode = document.body.getAttribute('data-app-mode') || '';
  if (!['tecnico', 'responsavel'].includes(mode)) return 0;
  const raw = String(nomeDisciplina ?? '');
  const matchExplicit = raw.match(/\((\d{2,3})\s*h\b/i);
  if (matchExplicit) return parseInt(matchExplicit[1], 10) || 0;
  const mapa = __tecnicoCargaHoraria?.formacaoGeral;
  if (!mapa) return 0;
  const norm = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const serieMatch = norm.match(/\b([123])(?:a|o)?\s*(?:serie|ano)\b|\b(iii|ii|i)\b/);
  const serieKey = serieMatch
    ? (serieMatch[1] || ({ i: '1', ii: '2', iii: '3' }[serieMatch[2]] || '1'))
    : null;
  const entryKey = Object.keys(mapa).find(k => norm === k || norm.startsWith(k + ' ') || norm.includes(' ' + k + ' '));
  if (!entryKey) return 0;
  const seriesHa = mapa[entryKey]?.seriesHa || {};
  if (serieKey && seriesHa[serieKey]) return seriesHa[serieKey];
  const firstVal = Object.values(seriesHa)[0];
  return Number(firstVal) || 0;
}

function calcularResumoDisciplinaFrequencia(disc) {
  const { disciplina, numeroAulasDefinidas = 0, frequencia = [], porcentagemFrequencia = '' } = disc || {};
  const nAulasSigaa = Number(numeroAulasDefinidas) || 0;
  const nAulasEstimado = nAulasSigaa > 0 ? 0 : resolverCargaHorariaTecnico(disciplina);
  const nAulas = nAulasSigaa > 0 ? nAulasSigaa : nAulasEstimado;
  let totalFaltas = 0;
  frequencia.forEach(f => {
    const match = String(f?.status ?? '').match(/(\d+)\s*Falta/i);
    if (match) totalFaltas += parseInt(match[1], 10);
  });
  const temRegistro = frequencia.length > 0;
  const sigaaPctParsed = parseFloat(String(porcentagemFrequencia ?? '').replace('%', '').replace(',', '.'));
  const temSigaaPct = !Number.isNaN(sigaaPctParsed) && String(porcentagemFrequencia ?? '').trim() !== '';
  const presencaNum = (temRegistro && nAulas > 0)
    ? (((nAulas - totalFaltas) / nAulas) * 100)
    : (temSigaaPct ? sigaaPctParsed : null);
  const frequenciasNecessarias = nAulas > 0 ? Math.ceil(0.75 * nAulas) : null;
  const maxFaltas = nAulas > 0 ? Math.ceil(nAulas * 0.25) : null;
  const faltasRestantes = nAulas > 0 ? (nAulas - frequenciasNecessarias - totalFaltas) : null;
  const faltasRestantesAulas = faltasRestantes !== null ? (faltasRestantes / 2).toFixed(1) : null;
  const statusClass = !temRegistro || presencaNum === null
    ? 'is-neutral'
    : presencaNum >= 80 ? 'is-good' : presencaNum >= 75 ? 'is-warn' : 'is-low';
  return {
    disciplina,
    nAulas,
    frequencia,
    porcentagemFrequencia,
    temRegistro,
    totalFaltas,
    presencaNum,
    presencaStr: presencaNum !== null ? presencaNum.toFixed(1) : '',
    frequenciasNecessarias,
    maxFaltas,
    faltasRestantes,
    faltasRestantesAulas,
    statusClass
  };
}

function criarEstadoVazioPeriodo({ icon = 'event_busy', title, message, showCalendarBtn = true }) {
  const card = document.createElement('div');
  card.className = 'empty-period-card';

  const iconWrap = document.createElement('div');
  iconWrap.className = 'empty-period-icon';
  const iconEl = document.createElement('span');
  iconEl.className = 'material-icons';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.textContent = icon;
  iconWrap.appendChild(iconEl);

  const heading = document.createElement('h3');
  heading.className = 'empty-period-title';
  heading.textContent = title;

  const desc = document.createElement('p');
  desc.className = 'empty-period-desc';
  desc.textContent = message;

  card.append(iconWrap, heading, desc);

  if (showCalendarBtn) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'empty-period-action';
    const bIcon = document.createElement('span');
    bIcon.className = 'material-icons';
    bIcon.setAttribute('aria-hidden', 'true');
    bIcon.textContent = 'calendar_today';
    const bText = document.createElement('span');
    bText.textContent = 'Ver Calendário Acadêmico';
    btn.append(bIcon, bText);
    btn.addEventListener('click', () => {
      const calTab = document.querySelector('.tab-button[data-tab="tab-calendario"]');
      if (calTab) calTab.click();
    });
    card.appendChild(btn);
  }

  return card;
}

function preencherTabelaFrequencias(avisosPorDisciplina, filtro = "todas") {
  const thead = document.querySelector('#tabela-frequencias thead');
  const tbody = document.querySelector('#tabela-frequencias tbody');
  const resumoDiv = document.getElementById('resumo-frequencia-disciplina');
  const barraDiv = document.getElementById('barra-progresso-faltas');
  const cardHeader = document.querySelector('.freq-card-header');
  const freqCardContainer = document.getElementById('tabela-frequencias-container');
  const overviewEl = document.getElementById('freq-overview-strip');
  const sidebarEl = document.getElementById('freq-sidebar');
  const selectEl = document.getElementById('select-disciplina-frequencia');
  const statusFiltersEl = document.getElementById('freq-status-filters');
  const isMobile = window.innerWidth <= 1040;
  tbody.innerHTML = '';
  resumoDiv.innerHTML = '';
  barraDiv.innerHTML = '';
  resumoDiv.classList.remove('frequency-empty-notice');
  document.getElementById('freq-empty-period')?.remove();

  const resumos = (avisosPorDisciplina || []).map(calcularResumoDisciplinaFrequencia);

  if (!resumos.length) {
    if (overviewEl) overviewEl.replaceChildren();
    if (sidebarEl) sidebarEl.replaceChildren();
    if (freqCardContainer) freqCardContainer.style.display = 'none';
    resumoDiv.style.display = '';
    barraDiv.style.display = 'none';
    const emptyCard = criarEstadoVazioPeriodo({
      icon: 'beach_access',
      title: 'Sem disciplinas com frequência neste período',
      message: 'Parece que você está em período de férias ou ainda não há turmas ativas no SIGAA. Assim que o semestre começar, suas presenças e faltas aparecerão aqui.'
    });
    emptyCard.id = 'freq-empty-period';
    resumoDiv.appendChild(emptyCard);
    return;
  }
  if (freqCardContainer) freqCardContainer.style.display = '';

  if (overviewEl) {
    overviewEl.replaceChildren();
    if (resumos.length) {
      const regulares = resumos.filter(r => r.statusClass === 'is-good').length;
      const atencao = resumos.filter(r => r.statusClass === 'is-warn').length;
      const risco = resumos.filter(r => r.statusClass === 'is-low').length;
      const stats = [
        { label: 'Disciplinas', value: String(resumos.length), tone: 'is-neutral' },
        { label: 'Regulares (≥ 80%)', value: String(regulares), tone: regulares > 0 ? 'is-good' : 'is-neutral' },
        { label: 'Em atenção (75–79%)', value: String(atencao), tone: atencao > 0 ? 'is-warn' : 'is-neutral' },
        { label: 'Em risco (< 75%)', value: String(risco), tone: risco > 0 ? 'is-low' : 'is-good' }
      ];
      stats.forEach(item => {
        const statCard = document.createElement('div');
        statCard.className = `notas-stat-card ${item.tone}`;
        const label = document.createElement('span');
        label.className = 'notas-stat-label';
        label.textContent = item.label;
        const val = document.createElement('strong');
        val.className = 'notas-stat-value';
        val.textContent = item.value;
        statCard.append(label, val);
        overviewEl.appendChild(statCard);
      });
    }
  }

  if (sidebarEl) {
    sidebarEl.replaceChildren();
    if (resumos.length) {
      const title = document.createElement('div');
      title.className = 'notas-sidebar-title';
      title.textContent = 'Disciplinas';
      sidebarEl.appendChild(title);

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = `notas-sidebar-item notas-sidebar-all${filtro === 'todas' ? ' is-active' : ''}`;
      const allLabel = document.createElement('span');
      allLabel.className = 'notas-sidebar-name';
      allLabel.textContent = 'Todas as disciplinas';
      const allCount = document.createElement('span');
      allCount.className = 'notas-sidebar-count';
      allCount.textContent = String(resumos.length);
      allBtn.append(allLabel, allCount);
      allBtn.addEventListener('click', () => {
        if (selectEl) selectEl.value = 'todas';
        preencherTabelaFrequencias(avisosPorDisciplina, 'todas');
      });
      sidebarEl.appendChild(allBtn);

      resumos.forEach(r => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `notas-sidebar-item${filtro === r.disciplina ? ' is-active' : ''}`;

        const topRow = document.createElement('div');
        topRow.className = 'notas-sidebar-item-top';
        const name = document.createElement('span');
        name.className = 'notas-sidebar-name';
        name.textContent = String(r.disciplina ?? '');
        const pctEl = document.createElement('span');
        pctEl.className = `notas-sidebar-score ${r.statusClass}`;
        pctEl.textContent = r.presencaStr ? `${r.presencaStr.replace('.', ',')}%` : '—';
        topRow.append(name, pctEl);

        const metaRow = document.createElement('div');
        metaRow.className = 'freq-sidebar-meta';
        metaRow.textContent = !r.temRegistro
          ? 'Sem registros'
          : r.faltasRestantes === null
            ? `${r.totalFaltas}h em faltas · total de aulas n/d`
            : r.faltasRestantes >= 0
              ? `Pode faltar ${r.faltasRestantes}h (${r.faltasRestantesAulas.replace('.', ',')} aulas)`
              : `Excedeu ${Math.abs(r.faltasRestantes)}h do limite`;

        const miniTrack = document.createElement('div');
        miniTrack.className = 'notas-sidebar-bar';
        const miniFill = document.createElement('div');
        miniFill.className = `nota-progress-fill ${r.statusClass}`;
        miniFill.style.width = `${r.presencaNum !== null ? Math.min(100, Math.max(0, r.presencaNum)).toFixed(1) : 0}%`;
        const miniCut = document.createElement('span');
        miniCut.className = 'nota-progress-cutoff';
        miniCut.style.left = '75%';
        miniTrack.append(miniFill, miniCut);

        btn.append(topRow, metaRow, miniTrack);
        btn.addEventListener('click', () => {
          if (selectEl) selectEl.value = r.disciplina;
          preencherTabelaFrequencias(avisosPorDisciplina, r.disciplina);
        });
        sidebarEl.appendChild(btn);
      });
    }
  }

  if (filtro === "todas") {
    resumoDiv.style.display = "none";
    barraDiv.style.display = "none";
    if (statusFiltersEl) statusFiltersEl.style.display = 'none';
    if (cardHeader) cardHeader.textContent = 'Resumo de Frequências';
    const appMode = document.body.getAttribute('data-app-mode') || '';
    const semTotalAulas = resumos.every(r => r.nAulas <= 0);
    if (semTotalAulas) {
      thead.innerHTML = `
        <tr>
          <th>Disciplina</th>
          <th class="is-num">${isMobile ? 'Dias' : 'Dias lançados'}</th>
          <th class="is-num">${isMobile ? 'Faltas' : 'Total de Faltas'}</th>
          <th class="is-num">${isMobile ? '% SIGAA' : '% Presença (SIGAA)'}</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th>Disciplina</th>
          <th class="is-num">${isMobile ? 'Faltas' : 'Total de Faltas'}</th>
          <th class="is-num">% Presença</th>
          <th class="is-num">${isMobile ? 'Aulas' : 'Nº Aulas'}</th>
          <th class="is-num">${isMobile ? 'Rest. (h)' : 'Faltas Restantes (h)'}</th>
          <th class="is-num">${isMobile ? 'Rest. (A)' : 'Faltas Restantes (Aulas)'}</th>
        </tr>
      `;
    }
    resumos.forEach(r => {
      if (!r.temRegistro) {
        const row = document.createElement('tr');
        if (semTotalAulas) {
          setTextCells(row, [r.disciplina, '0', 'Frequência ainda não registrada pelo professor.']);
          row.cells[0].classList.add('disc-name');
          row.cells[1].classList.add('is-num');
          row.cells[2].colSpan = 2;
          row.cells[2].classList.add('frequency-empty-cell');
        } else {
          setTextCells(row, [r.disciplina, r.nAulas || '—', 'Frequência ainda não registrada pelo professor.']);
          row.cells[0].classList.add('disc-name');
          row.cells[1].classList.add('is-num');
          row.cells[2].colSpan = 4;
          row.cells[2].classList.add('frequency-empty-cell');
        }
        tbody.appendChild(row);
        return;
      }
      const tr = document.createElement('tr');
      tr.className = 'freq-summary-row';
      if (semTotalAulas) {
        setTextCells(tr, [
          r.disciplina,
          `${r.frequencia.length}`,
          `${r.totalFaltas}h`,
          r.presencaStr ? `${r.presencaStr.replace('.', ',')}%` : '—'
        ]);
        tr.cells[0].classList.add('disc-name');
        for (let i = 1; i <= 3; i++) tr.cells[i].classList.add('is-num');
        const pctWrap = document.createElement('div');
        pctWrap.className = 'freq-table-pct-cell';
        const pctPill = document.createElement('span');
        pctPill.className = `nota-valor-pill ${r.statusClass}`;
        pctPill.textContent = r.presencaStr ? `${r.presencaStr.replace('.', ',')}%` : '—';
        pctWrap.appendChild(pctPill);
        if (r.presencaNum !== null) {
          const bar = document.createElement('div');
          bar.className = 'freq-table-mini-bar';
          const fill = document.createElement('div');
          fill.className = `nota-progress-fill ${r.statusClass}`;
          fill.style.width = `${Math.min(100, Math.max(0, r.presencaNum)).toFixed(1)}%`;
          const cut = document.createElement('span');
          cut.className = 'nota-progress-cutoff';
          cut.style.left = '75%';
          bar.append(fill, cut);
          pctWrap.appendChild(bar);
        }
        tr.cells[3].replaceChildren(pctWrap);
      } else {
        setTextCells(tr, [
          r.disciplina,
          r.totalFaltas,
          r.presencaStr ? `${r.presencaStr.replace('.', ',')}%` : '—',
          r.nAulas > 0 ? r.nAulas : '—',
          r.faltasRestantes !== null ? r.faltasRestantes : '—',
          r.faltasRestantesAulas !== null ? r.faltasRestantesAulas.replace('.', ',') : '—'
        ]);
        tr.cells[0].classList.add('disc-name');
        for (let i = 1; i <= 5; i++) tr.cells[i].classList.add('is-num');
        const pctWrap = document.createElement('div');
        pctWrap.className = 'freq-table-pct-cell';
        const pctPill = document.createElement('span');
        pctPill.className = `nota-valor-pill ${r.statusClass}`;
        pctPill.textContent = r.presencaStr ? `${r.presencaStr.replace('.', ',')}%` : '—';
        pctWrap.appendChild(pctPill);
        if (r.presencaNum !== null) {
          const bar = document.createElement('div');
          bar.className = 'freq-table-mini-bar';
          const fill = document.createElement('div');
          fill.className = `nota-progress-fill ${r.statusClass}`;
          fill.style.width = `${Math.min(100, Math.max(0, r.presencaNum)).toFixed(1)}%`;
          const cut = document.createElement('span');
          cut.className = 'nota-progress-cutoff';
          cut.style.left = '75%';
          bar.append(fill, cut);
          pctWrap.appendChild(bar);
        }
        tr.cells[2].replaceChildren(pctWrap);
      }

      tr.addEventListener('click', () => {
        if (selectEl) selectEl.value = r.disciplina;
        preencherTabelaFrequencias(avisosPorDisciplina, r.disciplina);
      });
      tbody.appendChild(tr);
    });
    barraDiv.innerHTML = '';
  } else {
    resumoDiv.style.display = "";
    barraDiv.style.display = "";
    if (cardHeader) cardHeader.textContent = 'Registros de Frequência';
    const r = resumos.find(d => d.disciplina === filtro);
    if (r) {
      if (!r.temRegistro) {
        resumoDiv.textContent = 'Frequência ainda não registrada pelo professor. Os dados aparecerão aqui quando forem lançados no SIGAA.';
        resumoDiv.classList.add('frequency-empty-notice');
        barraDiv.style.display = 'none';
        if (statusFiltersEl) statusFiltersEl.style.display = 'none';
        if (cardHeader) cardHeader.textContent = r.disciplina;
        document.getElementById('tabela-frequencias').style.display = 'none';
        return;
      }

      if (statusFiltersEl) {
        statusFiltersEl.style.display = 'inline-flex';
        statusFiltersEl.querySelectorAll('.freq-status-chip').forEach(chip => {
          chip.classList.toggle('is-active', chip.dataset.freqFilter === __freqStatusFilter);
        });
      }

      const statusLabel = r.statusClass === 'is-good'
        ? 'Regular (≥ 80%)'
        : r.statusClass === 'is-warn'
          ? 'Atenção (75–79%)'
          : r.statusClass === 'is-low'
            ? 'Risco (< 75%)'
            : 'Total de aulas n/d';

      const presencaWidth = r.presencaNum !== null ? Math.min(100, Math.max(0, r.presencaNum)).toFixed(1) : '0';
      const subtitleText = r.nAulas > 0
        ? `${r.nAulas} aulas previstas · mínimo de ${r.frequenciasNecessarias} presenças (75%)`
        : 'Total de aulas não informado pelo SIGAA para esta disciplina';
      const faltasRegistradasText = r.maxFaltas !== null ? `${r.totalFaltas}h / ${r.maxFaltas}h` : `${r.totalFaltas}h`;
      const faltasRestantesText = r.faltasRestantes !== null
        ? `${r.faltasRestantes}h (${r.faltasRestantesAulas.replace('.', ',')} aulas)`
        : '—';

      resumoDiv.innerHTML = `
        <div class="freq-detail-summary-card">
          <div class="freq-detail-summary-top">
            <div>
              <h4 class="freq-detail-title">${escapeHtml(r.disciplina)}</h4>
              <span class="freq-detail-subtitle">${subtitleText}</span>
            </div>
            <div class="freq-detail-badges">
              <span class="nota-score-total">${r.presencaStr ? r.presencaStr.replace('.', ',') + '%' : '—'}</span>
              <span class="nota-pct-badge ${r.statusClass}">${statusLabel}</span>
            </div>
          </div>
          <div class="nota-progress-track" title="Presença atual: ${r.presencaStr || 'n/d'}% (mínimo obrigatório: 75%)">
            <div class="nota-progress-fill ${r.statusClass}" style="width: ${presencaWidth}%;"></div>
            <span class="nota-progress-cutoff" style="left: 75%;"></span>
          </div>
          <div class="freq-detail-metrics">
            <div class="freq-metric-item"><span>Faltas registradas</span><strong>${faltasRegistradasText}</strong></div>
            ${r.nAulas > 0
              ? `<div class="freq-metric-item"><span>Faltas restantes</span><strong>${faltasRestantesText}</strong></div>`
              : `<div class="freq-metric-item"><span>Dias lançados</span><strong>${r.frequencia.length} dias</strong></div>`}
            <div class="freq-metric-item"><span>% Oficial SIGAA</span><strong>${escapeHtml(r.porcentagemFrequencia ? r.porcentagemFrequencia + '%' : '—')}</strong></div>
          </div>
        </div>
      `;
      barraDiv.style.display = 'none';
    } else {
      barraDiv.innerHTML = '';
      if (statusFiltersEl) statusFiltersEl.style.display = 'none';
    }

    thead.innerHTML = `
      <tr>
        <th class="is-num">Aula</th>
        <th>Data</th>
        <th class="is-num">Status</th>
      </tr>
    `;

    if (r) {
      const filtradas = r.frequencia.filter(f => {
        const st = String(f?.status ?? '').toLowerCase();
        const ehFalta = st.includes('falta');
        const ehPresenca = st.includes('presente') || st.includes('presença');
        if (__freqStatusFilter === 'faltas') return ehFalta;
        if (__freqStatusFilter === 'presencas') return ehPresenca;
        return true;
      });

      if (!filtradas.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 3;
        td.className = 'frequency-empty-cell';
        td.textContent = __freqStatusFilter === 'faltas'
          ? 'Nenhuma falta registrada nesta disciplina.'
          : 'Nenhum registro encontrado para este filtro.';
        tr.appendChild(td);
        tbody.appendChild(tr);
      } else {
        filtradas.forEach((f, idx) => {
          const tr = document.createElement('tr');
          setTextCells(tr, [idx + 1, f.data, f.status]);
          tr.cells[0].classList.add('is-num');
          tr.cells[2].classList.add('is-num');
          const st = String(f?.status ?? '');
          const stLow = st.toLowerCase();
          const pill = document.createElement('span');
          const cls = stLow.includes('falta')
            ? 'is-low'
            : (stLow.includes('presente') || stLow.includes('presença'))
              ? 'is-good'
              : 'is-empty';
          pill.className = `nota-valor-pill ${cls}`;
          pill.textContent = st;
          tr.cells[2].replaceChildren(pill);
          tbody.appendChild(tr);
        });
      }
    }
  }

  document.getElementById('tabela-frequencias').style.display = avisosPorDisciplina.length > 0 ? '' : 'none';
}

document.getElementById('freq-status-filters')?.addEventListener('click', function (e) {
  const chip = e.target.closest('.freq-status-chip');
  if (!chip) return;
  __freqStatusFilter = chip.dataset.freqFilter || 'todos';
  const selectEl = document.getElementById('select-disciplina-frequencia');
  preencherTabelaFrequencias(frequenciasGlobais, selectEl ? selectEl.value : 'todas');
});

// Evento de filtro
document.getElementById('select-disciplina-frequencia').addEventListener('change', function () {
  preencherTabelaFrequencias(frequenciasGlobais, this.value);
});

document.getElementById('select-disciplina-notas').addEventListener('change', function () {
  preencherTabelaNotas(notasGlobais, this.value);
});

// Helper para obter período letivo baseado no calendário acadêmico
async function obterPeriodoLetivo() {
  const semestre = horariosGlobais[0]?.semestre || '';
  const anoBase = semestre.split('.')[0] || new Date().getFullYear();
  
  // Fallbacks padrão caso o fetch de eventos falhe ou não encontre as datas exatas
  let dataInicioStr = null;
  let dataFimRaw = semestre.includes('.2') ? `${anoBase}-11-30` : `${anoBase}-07-31`;

  try {
    const curso = obterCursoDoPerfil();
    if (cachedCalendarEvents === null) {
      await fetchCalendarEvents(curso);
    }
    if (cachedCalendarEvents && cachedCalendarEvents.length > 0) {
      // Busca término das aulas
      const fimEvt = cachedCalendarEvents.find(e => 
        e.tipo === 'fim-aulas' || 
        (e.titulo && (
          e.titulo.toLowerCase().includes('termino das aulas') || 
          e.titulo.toLowerCase().includes('término das aulas') ||
          e.titulo.toLowerCase().includes('termino do semestre') ||
          e.titulo.toLowerCase().includes('término do semestre') ||
          e.titulo.toLowerCase().includes('fim das aulas') ||
          e.titulo.toLowerCase().includes('fim do semestre')
        ))
      );
      if (fimEvt && fimEvt.data) {
        dataFimRaw = fimEvt.data;
      }

      // Busca início das aulas
      const inicioEvt = cachedCalendarEvents.find(e => 
        e.tipo === 'inicio-aulas' || 
        (e.titulo && (
          e.titulo.toLowerCase().includes('inicio das aulas') || 
          e.titulo.toLowerCase().includes('início das aulas') ||
          e.titulo.toLowerCase().includes('inicio do semestre') ||
          e.titulo.toLowerCase().includes('início do semestre')
        ))
      );
      if (inicioEvt && inicioEvt.data) {
        dataInicioStr = inicioEvt.data;
      }
    }
  } catch (e) {
    console.warn('Erro ao obter período letivo do calendário acadêmico:', e);
  }

  return { dataInicioStr, dataFimRaw };
}

// Retorna o dia seguinte em formato YYYYMMDD para usar como UNTIL no iCalendar (para incluir as aulas do último dia)
function obterDiaSeguinte(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

// ─── Exportação Google Calendar (.ics) ────────────────────────────────────
// ─── Abrir no Google Calendar (sem importar arquivo) ─────────────────────
async function abrirNoGoogleCalendar() {
  if (!horariosGlobais || horariosGlobais.length === 0) {
    alert('Nenhum horário disponível. Faça o scraping primeiro.');
    return;
  }

  const diasSemanaNum = {
    'Domingo': 0, 'Segunda-feira': 1, 'Terça-feira': 2,
    'Quarta-feira': 3, 'Quinta-feira': 4, 'Sexta-feira': 5, 'Sábado': 6
  };
  const diasIcal = {
    'Segunda-feira': 'MO', 'Terça-feira': 'TU', 'Quarta-feira': 'WE',
    'Quinta-feira': 'TH', 'Sexta-feira': 'FR', 'Sábado': 'SA'
  };

  const { dataInicioStr, dataFimRaw } = await obterPeriodoLetivo();
  const dataFim = obterDiaSeguinte(dataFimRaw) + 'T030000Z';

  function calcularDataInicial(diaNome) {
    if (dataInicioStr) {
      const baseDate = new Date(dataInicioStr + 'T00:00:00');
      const alvo = diasSemanaNum[diaNome];
      let diff = alvo - baseDate.getDay();
      if (diff < 0) diff += 7;
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() + diff);
      return d;
    } else {
      const hoje = new Date();
      const alvo = diasSemanaNum[diaNome];
      let diff = alvo - hoje.getDay();
      if (diff <= 0) diff += 7;
      const d = new Date(hoje);
      d.setDate(hoje.getDate() + diff);
      return d;
    }
  }

  // Formato UTC para URL do Google Calendar (BRT = UTC-3)
  // Usa Date.UTC() diretamente para evitar interferência do fuso local do computador
  function toGCalUTC(data, horaStr) {
    const [h, m] = horaStr.split(':').map(Number);
    const p = n => String(n).padStart(2, '0');
    // Converte BRT → UTC somando 3h usando Date.UTC (independente do fuso local)
    const dt = new Date(Date.UTC(data.getFullYear(), data.getMonth(), data.getDate(), h + 3, m, 0));
    return `${dt.getUTCFullYear()}${p(dt.getUTCMonth() + 1)}${p(dt.getUTCDate())}T${p(dt.getUTCHours())}${p(dt.getUTCMinutes())}00Z`;
  }

  // Monta links e exibe modal
  const links = horariosGlobais.map(({ disciplina, turma, dia, horário }) => {
    const [inicio, fim] = horário.split('-');
    const dataBase = calcularDataInicial(dia);
    const dtStart = toGCalUTC(dataBase, inicio);
    const dtEnd = toGCalUTC(dataBase, fim);
    const titulo = encodeURIComponent(disciplina);
    const detalhe = encodeURIComponent(`Turma/Sala: ${turma}\nHorario: ${horário}`);
    const local = encodeURIComponent(`UFCI - ${turma}`);
    const rrule = encodeURIComponent(`RRULE:FREQ=WEEKLY;BYDAY=${diasIcal[dia]};UNTIL=${dataFim}`);
    // crm=AVAILABLE = sem ocupar agenda; sem parâmetro de notificação (Google não suporta via URL)
    const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${titulo}&dates=${dtStart}/${dtEnd}&details=${detalhe}&location=${local}&recur=${rrule}&crm=AVAILABLE&sf=true&output=xml`;
    return { disciplina, turma, dia, horário, url };
  });

  // Remove modal anterior se existir
  document.getElementById('gcal-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'gcal-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px';
  modal.innerHTML = `
        <div style="background:#fff;border-radius:12px;max-width:640px;width:100%;max-height:85vh;overflow-y:auto;box-shadow:0 8px 32px rgba(0,0,0,0.25)">
            <div style="padding:20px 24px 12px;border-bottom:1px solid #e0e0e0;display:flex;justify-content:space-between;align-items:center">
                <strong style="font-size:16px">Adicionar ao Google Agenda</strong>
                <button onclick="document.getElementById('gcal-modal').remove()" style="background:none;border:none;font-size:22px;cursor:pointer;color:#555;padding:0 4px">&times;</button>
            </div>
            <div style="padding:16px 24px">
                <p style="margin:0 0 14px;color:#555;font-size:13px">Clique em cada disciplina para abrir o Google Agenda com o evento já preenchido. Basta confirmar o salvamento.</p>
                ${links.map(({ disciplina, turma, dia, horário, url }) => `
                    <a href="${escapeHtml(url)}" target="_blank" rel="noopener" style="display:flex;align-items:flex-start;gap:12px;padding:10px 12px;border:1px solid #e0e0e0;border-radius:8px;margin-bottom:8px;text-decoration:none;color:inherit;transition:background 0.15s" onmouseover="this.style.background='#f1f7ff'" onmouseout="this.style.background=''">
                        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="#1a73e8" style="flex-shrink:0;margin-top:2px"><path d="M19 3h-1V1h-2v2H8V1H6v2H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11zM7 10h5v5H7z"/></svg>
                        <div>
                            <div style="font-weight:600;font-size:14px">${escapeHtml(disciplina)}</div>
                            <div style="font-size:12px;color:#666;margin-top:2px">${escapeHtml(dia)} · ${escapeHtml(horário)} · ${escapeHtml(turma)}</div>
                        </div>
                    </a>
                `).join('')}
            </div>
        </div>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
}
// ───────────────────────────────────────────────────────────────────────────

async function exportarParaGoogleCalendar() {
  if (!horariosGlobais || horariosGlobais.length === 0) {
    alert('Nenhum horário disponível. Faça o scraping primeiro.');
    return;
  }

  const diasSemanaNum = {
    'Domingo': 0, 'Segunda-feira': 1, 'Terça-feira': 2,
    'Quarta-feira': 3, 'Quinta-feira': 4, 'Sexta-feira': 5, 'Sábado': 6
  };
  const diasIcal = {
    'Segunda-feira': 'MO', 'Terça-feira': 'TU', 'Quarta-feira': 'WE',
    'Quinta-feira': 'TH', 'Sexta-feira': 'FR', 'Sábado': 'SA'
  };

  const semestre = horariosGlobais[0]?.semestre || '';
  const { dataInicioStr, dataFimRaw } = await obterPeriodoLetivo();
  const dataFim = obterDiaSeguinte(dataFimRaw);

  function calcularDataInicial(diaNome) {
    if (dataInicioStr) {
      const baseDate = new Date(dataInicioStr + 'T00:00:00');
      const alvo = diasSemanaNum[diaNome];
      let diff = alvo - baseDate.getDay();
      if (diff < 0) diff += 7;
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() + diff);
      return d;
    } else {
      const hoje = new Date();
      const alvo = diasSemanaNum[diaNome];
      let diff = alvo - hoje.getDay();
      if (diff <= 0) diff += 7;
      const d = new Date(hoje);
      d.setDate(hoje.getDate() + diff);
      return d;
    }
  }

  // Formata datetime em UTC (Brasil = UTC-3)
  function toIcalUTC(data, horaStr) {
    const [h, m] = horaStr.split(':').map(Number);
    const dt = new Date(data);
    dt.setHours(h + 3, m, 0, 0);
    const p = n => String(n).padStart(2, '0');
    return `${dt.getUTCFullYear()}${p(dt.getUTCMonth() + 1)}${p(dt.getUTCDate())}T${p(dt.getUTCHours())}${p(dt.getUTCMinutes())}00Z`;
  }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2) + '@sigaa';

  // Formata como local time (sem Z) para usar com TZID=America/Sao_Paulo
  function toIcalLocal(data, horaStr) {
    const [h, m] = horaStr.split(':').map(Number);
    const dt = new Date(data);
    const p = n => String(n).padStart(2, '0');
    return `${dt.getFullYear()}${p(dt.getMonth() + 1)}${p(dt.getDate())}T${p(h)}${p(m)}00`;
  }

  // Remove acentos e caracteres especiais — garante compatibilidade total
  function normalizar(str) {
    return (str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')  // remove diacríticos (acentos, cedilha, til, etc)
      .replace(/[^\x00-\x7F]/g, '?');   // qualquer outro char não-ASCII vira '?'
  }

  // Escapa chars especiais conforme RFC 5545
  function escIcal(str) {
    return (str || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  }

  // Folding: quebra linhas > 75 chars com CRLF + espaço (RFC 5545 sec 3.1)
  function fold(line) {
    const bytes = new TextEncoder().encode(line);
    if (bytes.length <= 75) return line;
    let result = '';
    let cur = '';
    let curBytes = 0;
    for (const char of line) {
      const charBytes = new TextEncoder().encode(char).length;
      if (curBytes + charBytes > 75) {
        result += cur + '\r\n ';
        cur = char;
        curBytes = 1 + charBytes; // 1 = espaço de continuação
      } else {
        cur += char;
        curBytes += charBytes;
      }
    }
    return result + cur;
  }

  const blocos = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SIGAA APP//Horarios SIGAA//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    fold(`X-WR-CALNAME:Horarios SIGAA ${semestre}`),
    'X-WR-TIMEZONE:America/Sao_Paulo',
    'BEGIN:VTIMEZONE',
    'TZID:America/Sao_Paulo',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:-0200',
    'TZOFFSETTO:-0300',
    'TZNAME:BRT',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  horariosGlobais.forEach(({ disciplina, turma, dia, horário }) => {
    const [inicio, fim] = horário.split('-');
    const dataBase = calcularDataInicial(dia);
    blocos.push(
      'BEGIN:VEVENT',
      fold(`UID:${uid()}`),
      fold(`DTSTART;TZID=America/Sao_Paulo:${toIcalLocal(dataBase, inicio)}`),
      fold(`DTEND;TZID=America/Sao_Paulo:${toIcalLocal(dataBase, fim)}`),
      fold(`RRULE:FREQ=WEEKLY;BYDAY=${diasIcal[dia]};UNTIL=${dataFim}T030000Z`),
      fold(`SUMMARY:${escIcal(normalizar(disciplina))}`),
      fold(`DESCRIPTION:Turma/Sala: ${escIcal(normalizar(turma))}\\nHorario: ${escIcal(horário)}`),
      fold(`LOCATION:UFCI - ${escIcal(normalizar(turma))}`),
      'STATUS:CONFIRMED',
      'END:VEVENT'
    );
  });

  blocos.push('END:VCALENDAR');

  // SEM BOM — causa falha de parse no Google Calendar
  const conteudo = blocos.join('\r\n');
  // Todo conteúdo é ASCII puro após normalizar() — Blob direto sem risco de encoding
  const blob = new Blob([conteudo], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `horarios-sigaa-${semestre}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  // Abre Google Agenda na página de importação após o download
  setTimeout(() => {
    const abrir = confirm(
      'Arquivo .ics baixado!\n\n' +
      'Clique em OK para abrir o Google Agenda e importar todos os eventos de uma vez.\n\n' +
      'Na página que abrir: clique em "Importar" → selecione o arquivo baixado → clique em "Importar".'
    );
    if (abrir) {
      window.open('https://calendar.google.com/calendar/r/settings/export', '_blank');
    }
  }, 500);
}
// ───────────────────────────────────────────────────────────────────────────

function ordenarHorarios(lista) {
  return [...(lista || [])].sort((a, b) => {
    const horaA = parseHora(String(a?.horário || '00:00-00:00').split('-')[0]);
    const horaB = parseHora(String(b?.horário || '00:00-00:00').split('-')[0]);
    return horaA - horaB;
  });
}

function getHorarioComparisonKey(item) {
  return `${item?.período || ''}|${item?.horário || ''}`;
}

function construirLinhasComparacao(mainList, compareList) {
  const orderedMain = ordenarHorarios(mainList);
  const orderedCompare = ordenarHorarios(compareList);
  const mainBuckets = {};
  const compareBuckets = {};

  orderedMain.forEach(item => {
    const key = getHorarioComparisonKey(item);
    if (!mainBuckets[key]) mainBuckets[key] = [];
    mainBuckets[key].push(item);
  });

  orderedCompare.forEach(item => {
    const key = getHorarioComparisonKey(item);
    if (!compareBuckets[key]) compareBuckets[key] = [];
    compareBuckets[key].push(item);
  });

  const orderedKeys = [];
  orderedMain.forEach(item => {
    const key = getHorarioComparisonKey(item);
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  });
  orderedCompare.forEach(item => {
    const key = getHorarioComparisonKey(item);
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  });

  return orderedKeys.flatMap(key => {
    const m = mainBuckets[key] || [];
    const c = compareBuckets[key] || [];
    const total = Math.max(m.length, c.length, 1);
    const result = [];
    for (let i = 0; i < total; i++) {
      result.push({ main: m[i] || null, compare: c[i] || null });
    }
    return result;
  });
}

function atualizarCabecalhoTabelaHorario(table, comparisonEnabled, mainUser, compareUser) {
  const thead = table?.querySelector('thead');
  if (!thead) return;

  if (!comparisonEnabled) {
    thead.innerHTML = `
      <tr>
        <th>Disciplina</th>
        <th>Turma</th>
        <th>Dia</th>
        <th>Período</th>
        <th>Horário</th>
      </tr>
    `;
    table.classList.remove('comparison-mode');
    return;
  }

  const mainName = escapeHtml(getFirstNameFromUser(mainUser));
  const compareName = escapeHtml(getFirstNameFromUser(compareUser));
  const mainUserTitle = escapeHtml(mainUser || 'Principal');
  const compareUserTitle = escapeHtml(compareUser || 'Comparação');

  thead.innerHTML = `
    <tr>
      <th colspan="2">Disciplina</th>
      <th colspan="2">Turma</th>
      <th rowspan="2">Período</th>
      <th rowspan="2">Horário</th>
    </tr>
    <tr>
      <th title="${mainUserTitle}">${mainName}</th>
      <th class="compare-col" title="${compareUserTitle}">${compareName}</th>
      <th title="${mainUserTitle}">${mainName}</th>
      <th class="compare-col" title="${compareUserTitle}">${compareName}</th>
    </tr>
  `;
  table.classList.add('comparison-mode');
}

function preencherTabelaDia(table, mainList, compareList, comparisonCtx) {
  if (!table) return;
  const tbody = table.querySelector('tbody');
  if (!tbody) return;

  const comparisonEnabled = comparisonCtx.enabled;
  atualizarCabecalhoTabelaHorario(table, comparisonEnabled, comparisonCtx.mainUser, comparisonCtx.compareUser);
  tbody.innerHTML = '';

  if (!comparisonEnabled) {
    const orderedMain = ordenarHorarios(mainList);
    orderedMain.forEach(({ disciplina, turma, dia, período, horário }) => {
      const tr = document.createElement('tr');
      setTextCells(tr, [disciplina, turma, dia, período, horário]);
      tbody.appendChild(tr);
    });
    table.style.display = orderedMain.length > 0 ? '' : 'none';
    return;
  }

  const rows = construirLinhasComparacao(mainList, compareList);
  rows.forEach(({ main, compare }) => {
    const periodoCompartilhado = main?.período || compare?.período || '-';
    const horarioCompartilhado = main?.horário || compare?.horário || '-';
    const disciplinaMain = main?.disciplina || '-';
    const disciplinaCompare = compare?.disciplina || '-';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="comparison-cell-text comparison-discipline-link comparison-discipline-main" role="button" tabindex="0" title="${escapeHtml(disciplinaMain)}">${escapeHtml(getDisciplinaLabelForComparisonMobile(disciplinaMain))}</span></td>
      <td class="compare-col"><span class="comparison-cell-text comparison-discipline-link comparison-discipline-compare" role="button" tabindex="0" title="${escapeHtml(disciplinaCompare)}">${escapeHtml(getDisciplinaLabelForComparisonMobile(disciplinaCompare))}</span></td>
      <td><span class="comparison-cell-text">${escapeHtml(main?.turma || '-')}</span></td>
      <td class="compare-col"><span class="comparison-cell-text">${escapeHtml(compare?.turma || '-')}</span></td>
      <td><span class="comparison-cell-text">${escapeHtml(periodoCompartilhado)}</span></td>
      <td><span class="comparison-cell-text">${escapeHtml(horarioCompartilhado)}</span></td>
    `;

    const bindOpenModal = (element, info) => {
      if (!element || !info?.disciplina || info.disciplina === '-') return;
      const open = () => openDisciplinaInfoModal(info);
      element.addEventListener('click', open);
      element.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          open();
        }
      });
    };

    bindOpenModal(tr.querySelector('.comparison-discipline-main'), {
      perfil: getFirstNameFromUser(comparisonCtx.mainUser),
      disciplina: disciplinaMain,
      turma: main?.turma || '-',
      dia: main?.dia || compare?.dia || '-',
      periodo: periodoCompartilhado,
      horario: horarioCompartilhado,
      sala: main?.sala || '-'
    });

    bindOpenModal(tr.querySelector('.comparison-discipline-compare'), {
      perfil: getFirstNameFromUser(comparisonCtx.compareUser),
      disciplina: disciplinaCompare,
      turma: compare?.turma || '-',
      dia: compare?.dia || main?.dia || '-',
      periodo: periodoCompartilhado,
      horario: horarioCompartilhado,
      sala: compare?.sala || '-'
    });

    tbody.appendChild(tr);
  });

  table.style.display = rows.length > 0 ? '' : 'none';
}

function preencherTabelaSimplificada(horarios) {
  const diasMap = {
    'Segunda-feira': 'tabela-horarios-segunda',
    'Terça-feira': 'tabela-horarios-terca',
    'Quarta-feira': 'tabela-horarios-quarta',
    'Quinta-feira': 'tabela-horarios-quinta',
    'Sexta-feira': 'tabela-horarios-sexta'
  };

  const comparisonCtx = getComparisonProfilesContext();
  const horariosComparacao = comparisonCtx.enabled ? comparisonCtx.compareHorarios : [];

  Object.values(diasMap).forEach(id => {
    const table = document.getElementById(id);
    if (table) {
      table.style.display = 'none';
      const tbody = table.querySelector('tbody');
      if (tbody) tbody.innerHTML = '';
      table.classList.remove('comparison-mode');
    }
  });

  const tabelaHoje = document.getElementById('tabela-horarios-hoje');
  const tbodyHoje = tabelaHoje ? tabelaHoje.querySelector('tbody') : null;
  if (tabelaHoje && tbodyHoje) {
    tabelaHoje.style.display = 'none';
    tabelaHoje.classList.remove('comparison-mode');
    tbodyHoje.innerHTML = '';
  }

  let avisoHoje = document.getElementById('aviso-hoje-fds');
  if (avisoHoje) avisoHoje.remove();
  document.getElementById('horarios-empty-period')?.remove();

  const horariosContainer = document.getElementById('tabela-horarios-container');
  const semHorarios = (!horarios || horarios.length === 0) && (!horariosComparacao || horariosComparacao.length === 0);
  if (horariosContainer) {
    Array.from(horariosContainer.children).forEach(child => {
      if (child.id !== 'horarios-empty-period') {
        child.style.display = semHorarios ? 'none' : '';
      }
    });
    if (semHorarios) {
      const emptyCard = criarEstadoVazioPeriodo({
        icon: 'beach_access',
        title: 'Nenhuma aula cadastrada neste período',
        message: 'Você está fora do período letivo ou sem horários ativos no SIGAA no momento. Aproveite o descanso — assim que as turmas forem abertas, sua grade aparecerá aqui.'
      });
      emptyCard.id = 'horarios-empty-period';
      horariosContainer.appendChild(emptyCard);
      return;
    }
  }

  const horariosPorDia = {};
  (horarios || []).forEach(item => {
    const dia = item.dia;
    if (!horariosPorDia[dia]) horariosPorDia[dia] = [];
    horariosPorDia[dia].push(item);
  });

  const horariosComparacaoPorDia = {};
  (horariosComparacao || []).forEach(item => {
    const dia = item.dia;
    if (!horariosComparacaoPorDia[dia]) horariosComparacaoPorDia[dia] = [];
    horariosComparacaoPorDia[dia].push(item);
  });

  const { targetDay, switchedToTomorrow, todayName, tomorrowName } = getTodayPanelTargetDay(horarios);
  const hojeNome = todayName;
  const tabelaHojeContainer = document.getElementById('tabela-hoje-container');
  const tituloHoje = tabelaHojeContainer ? tabelaHojeContainer.querySelector('h3') : null;
  if (tituloHoje) {
    if (switchedToTomorrow) {
      tituloHoje.textContent = 'Amanhã';
    } else if (isAutoTomorrowEnabled()) {
      tituloHoje.textContent = 'Hoje (Amanhã automático)';
    } else {
      tituloHoje.textContent = 'Hoje';
    }
  }

  if ((hojeNome === 'Sábado' || hojeNome === 'Domingo') && tabelaHojeContainer) {
    const aviso = document.createElement('div');
    aviso.id = 'aviso-hoje-fds';
    aviso.style = 'background: #fff3cd; color: #856404; border: 1px solid #ffeeba; padding: 12px; border-radius: 6px; margin-bottom: 8px;';
    aviso.innerHTML = `<strong>Hoje é ${hojeNome}.</strong> Não há horários cadastrados para finais de semana.`;
    tabelaHojeContainer.insertBefore(aviso, tabelaHojeContainer.querySelector('h3').nextSibling);
    if (tabelaHoje) tabelaHoje.style.display = 'none';
  } else if (diasMap[targetDay] && tabelaHoje && tbodyHoje) {
    const mainHoje = horariosPorDia[targetDay] || [];
    const compareHoje = horariosComparacaoPorDia[targetDay] || [];
    if (mainHoje.length > 0 || compareHoje.length > 0) {
      preencherTabelaDia(tabelaHoje, mainHoje, compareHoje, comparisonCtx);
      tabelaHoje.style.display = '';
    }
  } else if (switchedToTomorrow && tabelaHojeContainer) {
    const aviso = document.createElement('div');
    aviso.id = 'aviso-hoje-fds';
    aviso.style = 'background: #e8f2ff; color: #24527a; border: 1px solid #bbdefb; padding: 12px; border-radius: 6px; margin-bottom: 8px;';
    aviso.innerHTML = `<strong>Aulas de ${todayName} encerradas.</strong> Não há horários cadastrados para amanhã (${tomorrowName}).`;
    tabelaHojeContainer.insertBefore(aviso, tabelaHojeContainer.querySelector('h3').nextSibling);
    if (tabelaHoje) tabelaHoje.style.display = 'none';
  }

  Object.entries(diasMap).forEach(([dia, id]) => {
    const table = document.getElementById(id);
    const listaMain = horariosPorDia[dia] || [];
    const listaCompare = horariosComparacaoPorDia[dia] || [];
    if (!table) return;

    if (listaMain.length > 0 || listaCompare.length > 0) {
      preencherTabelaDia(table, listaMain, listaCompare, comparisonCtx);
      table.style.display = '';
    }
  });

  renderInteractiveGuide(horarios, horariosComparacao, comparisonCtx);
}

// ===== Interactive Schedule Guide =====
function renderInteractiveGuide(horarios, horariosComparacao = [], comparisonCtx = null) {
  const guideContainer = document.getElementById('interactive-schedule-guide');
  const labelsContainer = document.querySelector('.schedule-timeline-labels');
  const hoursContainer = document.querySelector('.schedule-timeline-hours');
  const eventsContainer = document.querySelector('.schedule-timeline-events');
  const trackContainer = document.querySelector('.schedule-timeline-track');
  const needle = document.querySelector('.schedule-timeline-needle');

  if (!guideContainer || !labelsContainer || !hoursContainer || !eventsContainer || !trackContainer || !needle) return;

  // Guard: only render the interactive guide when the active horarios view is 'lista'.
  // This prevents the guide appearing in the 3-dias/semanal (5/7 dias) views.
  try {
    const savedView = localStorage.getItem('sigaa-horarios-view') || (normalizeAppMode(getAppMode()) === 'responsavel' ? 'semanal' : 'lista');
    if (savedView !== 'lista') {
      guideContainer.style.display = 'none';
      if (scheduleInterval) { clearInterval(scheduleInterval); scheduleInterval = null; }
      return;
    }
    // Move guide to top of the list view container so it appears above the simplified table
    try {
      const listaContainer = document.getElementById('tabela-horarios-container');
      if (listaContainer && guideContainer.parentNode !== listaContainer) {
        listaContainer.insertBefore(guideContainer, listaContainer.firstChild);
      }
    } catch (err) {
      // ignore DOM move errors
    }
  } catch (e) {
    // If storage access fails, be conservative and hide the guide
    guideContainer.style.display = 'none';
    if (scheduleInterval) { clearInterval(scheduleInterval); scheduleInterval = null; }
    return;
  }

  // Limpa o conteúdo anterior
  labelsContainer.innerHTML = '';
  hoursContainer.innerHTML = '';
  eventsContainer.innerHTML = '';
  trackContainer.querySelectorAll('.schedule-timeline-selection-layer').forEach(el => el.remove());
  trackContainer.querySelectorAll('.schedule-timeline-range-marker').forEach(el => el.remove());
  trackContainer.querySelectorAll('.schedule-timeline-needle-compare').forEach(el => el.remove());

  if (scheduleInterval) clearInterval(scheduleInterval);

  const { targetDay } = getTodayPanelTargetDay(horarios);

  const todayClasses = (horarios || []).filter(h => h.dia === targetDay).sort((a, b) => {
    return parseHora(a.horário.split('-')[0]) - parseHora(b.horário.split('-')[0]);
  });

  const compareClasses = (horariosComparacao || []).filter(h => h.dia === targetDay).sort((a, b) => {
    return parseHora(a.horário.split('-')[0]) - parseHora(b.horário.split('-')[0]);
  });

  const hasCompare = !!(comparisonCtx?.enabled && compareClasses.length > 0);

  if (todayClasses.length === 0 && compareClasses.length === 0) {
    guideContainer.style.display = 'none';
    return;
  }

  guideContainer.style.display = 'block';
  eventsContainer.classList.toggle('has-compare', hasCompare);

  let minH = 24, maxH = 0;
  [...todayClasses, ...compareClasses].forEach(({ horário }) => {
    const [ini, fim] = horário.split('-');
    minH = Math.min(minH, Math.floor(parseHora(ini)));
    maxH = Math.max(maxH, Math.ceil(parseHora(fim)));
  });

  // Adiciona uma margem de uma hora antes e depois, se possível
  minH = Math.max(6, minH - 1);
  maxH = Math.min(23, maxH + 1);

  const totalHours = maxH - minH;
  let pinnedEventEl = null;

  const selectionLayer = document.createElement('div');
  selectionLayer.className = 'schedule-timeline-selection-layer';
  trackContainer.appendChild(selectionLayer);

  function clearRangePreview() {
    selectionLayer.innerHTML = '';
    trackContainer.querySelectorAll('.schedule-timeline-range-marker').forEach(marker => marker.remove());
    eventsContainer.querySelectorAll('.schedule-timeline-event.is-active').forEach(eventEl => {
      if (eventEl !== pinnedEventEl) eventEl.classList.remove('is-active');
    });
  }

  function createRangeChip(position, label, edgeClass = '', isCompare = false) {
    const chip = document.createElement('div');
    chip.className = `schedule-timeline-range-chip${edgeClass ? ` ${edgeClass}` : ''}${isCompare ? ' is-compare' : ''}`;
    chip.style.left = `${position}%`;
    chip.textContent = label;
    selectionLayer.appendChild(chip);
  }

  function createRangeMarker(position, isCompare = false) {
    const marker = document.createElement('div');
    marker.className = `schedule-timeline-range-marker${isCompare ? ' is-compare' : ''}`;
    marker.style.left = `${position}%`;
    trackContainer.appendChild(marker);
  }

  function showRangePreview(eventEl, startPosition, endPosition, startLabel, endLabel, persist = false, isCompare = false) {
    clearRangePreview();
    if (pinnedEventEl && pinnedEventEl !== eventEl) {
      pinnedEventEl.classList.remove('is-active');
    }

    if (persist) {
      pinnedEventEl = pinnedEventEl === eventEl ? null : eventEl;
    }

    const activeEventEl = persist ? pinnedEventEl : eventEl;
    if (!activeEventEl) return;

    activeEventEl.classList.add('is-active');
    createRangeMarker(startPosition, isCompare);
    createRangeMarker(endPosition, isCompare);
    createRangeChip(startPosition, startLabel, startPosition <= 3 ? 'is-edge-start' : '', isCompare);
    createRangeChip(endPosition, endLabel, endPosition >= 97 ? 'is-edge-end' : '', isCompare);
  }

  function restorePinnedPreview() {
    if (!pinnedEventEl) {
      clearRangePreview();
      return;
    }

    showRangePreview(
      pinnedEventEl,
      Number(pinnedEventEl.dataset.startPosition),
      Number(pinnedEventEl.dataset.endPosition),
      pinnedEventEl.dataset.startLabel,
      pinnedEventEl.dataset.endLabel,
      false,
      pinnedEventEl.dataset.compare === '1'
    );
    pinnedEventEl.classList.add('is-active');
  }

  // Renderiza a régua em intervalos de 15 minutos com diferentes níveis visuais.
  for (let minute = minH * 60; minute <= maxH * 60; minute += 15) {
    const minuteOffset = minute - minH * 60;
    const position = (minuteOffset / (totalHours * 60)) * 100;
    const hour = Math.floor(minute / 60);
    const minuteInHour = minute % 60;

    const labelEl = document.createElement('div');
    labelEl.className = 'schedule-timeline-label';
    labelEl.style.left = `${position}%`;

    if (minuteInHour === 0) {
      labelEl.textContent = `${String(hour).padStart(2, '0')}:00`;
    } else if (minuteInHour === 30) {
      labelEl.textContent = ':30';
      labelEl.classList.add('is-half');
    } else {
      labelEl.textContent = String(minuteInHour).padStart(2, '0');
      labelEl.classList.add('is-quarter');
    }

    if (minute === minH * 60) labelEl.classList.add('is-edge-start');
    if (minute === maxH * 60) labelEl.classList.add('is-edge-end');
    labelsContainer.appendChild(labelEl);

    const hourEl = document.createElement('div');
    hourEl.className = 'schedule-timeline-hour';
    hourEl.style.left = `${position}%`;

    if (minuteInHour === 30) {
      hourEl.classList.add('is-half');
    } else if (minuteInHour !== 0) {
      hourEl.classList.add('is-quarter');
    }

    hoursContainer.appendChild(hourEl);
  }

  const mainRow = document.createElement('div');
  mainRow.className = 'schedule-timeline-events-row schedule-timeline-events-row-main';
  eventsContainer.appendChild(mainRow);

  let compareRow = null;
  if (hasCompare) {
    compareRow = document.createElement('div');
    compareRow.className = 'schedule-timeline-events-row schedule-timeline-events-row-compare';
    eventsContainer.appendChild(compareRow);
  }

  function appendTimelineEvent(c, targetRow, isCompare = false) {
    const { disciplina, horário } = c;
    const [startStr, endStr] = horário.split('-');
    const startHour = parseHora(startStr);
    const endHour = parseHora(endStr);
    const durationMinutes = Math.max(1, Math.round((endHour - startHour) * 60));

    const left = ((startHour - minH) / totalHours) * 100;
    const width = ((endHour - startHour) / totalHours) * 100;

    const eventEl = document.createElement('div');
    eventEl.className = `schedule-timeline-event${isCompare ? ' is-compare' : ''}`;
    if (durationMinutes <= 45) {
      eventEl.classList.add('is-tight');
    } else if (durationMinutes <= 75) {
      eventEl.classList.add('is-compact');
    }
    eventEl.style.left = `${left}%`;
    eventEl.style.width = `${width}%`;
    eventEl.dataset.startPosition = String(left);
    eventEl.dataset.endPosition = String(left + width);
    eventEl.dataset.startLabel = startStr;
    eventEl.dataset.endLabel = endStr;
    eventEl.dataset.compare = isCompare ? '1' : '0';
    const labelEl = document.createElement('span');
    labelEl.className = 'schedule-timeline-event-label';
    labelEl.textContent = disciplina;
    eventEl.appendChild(labelEl);
    eventEl.title = `${disciplina} (${horário})`;
    eventEl.style.backgroundColor = isCompare ? getDisciplinaWarmColor(disciplina) : getDisciplinaColor(disciplina);
    eventEl.tabIndex = 0;
    eventEl.addEventListener('mouseenter', () => showRangePreview(eventEl, left, left + width, startStr, endStr, false, isCompare));
    eventEl.addEventListener('mouseleave', restorePinnedPreview);
    eventEl.addEventListener('focus', () => showRangePreview(eventEl, left, left + width, startStr, endStr, false, isCompare));
    eventEl.addEventListener('blur', restorePinnedPreview);
    eventEl.addEventListener('click', () => {
      if (pinnedEventEl === eventEl) {
        pinnedEventEl.classList.remove('is-active');
        pinnedEventEl = null;
        clearRangePreview();
        return;
      }

      showRangePreview(eventEl, left, left + width, startStr, endStr, true, isCompare);
    });
    targetRow.appendChild(eventEl);
  }

  todayClasses.forEach(c => appendTimelineEvent(c, mainRow, false));
  if (hasCompare && compareRow) {
    compareClasses.forEach(c => appendTimelineEvent(c, compareRow, true));
  }

  updateNeedlePosition(minH, totalHours);
  scheduleInterval = setInterval(() => updateNeedlePosition(minH, totalHours), 60000);
}

function updateNeedlePosition(minH, totalHours) {
  const needleMain = document.querySelector('.schedule-timeline-needle');
  if (!needleMain) return;

  const now = new Date();
  const currentHour = now.getHours() + now.getMinutes() / 60;
  const formattedTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  if (currentHour >= minH && currentHour <= minH + totalHours) {
    const position = ((currentHour - minH) / totalHours) * 100;
    needleMain.style.left = `${position}%`;
    needleMain.setAttribute('data-time', formattedTime);
    needleMain.style.display = 'block';
  } else {
    needleMain.removeAttribute('data-time');
    needleMain.style.display = 'none';
  }
}


// ===== Visualização Semanal (Google Calendar style) =====
const weeklyEventColors = [
  '#062d58', '#0277bd', '#00838f', '#00695c', '#2e7d32',
  '#558b2f', '#9e9d24', '#f9a825', '#ff8f00', '#ef6c00',
  '#d84315', '#6a1b9a', '#4527a0', '#283593', '#c62828'
];
const warmComparisonColors = [
  '#ff8f00', '#ef6c00', '#f4511e', '#ff7043', '#fb8c00',
  '#e65100', '#ff6f00', '#f57c00', '#e64a19', '#ff5722'
];
const disciplinaColorMap = {};
const disciplinaWarmColorMap = {};
let nextColorIdx = 0;
let nextWarmColorIdx = 0;

function getDisciplinaColor(disciplina) {
  if (!disciplinaColorMap[disciplina]) {
    disciplinaColorMap[disciplina] = weeklyEventColors[nextColorIdx % weeklyEventColors.length];
    nextColorIdx++;
  }
  return disciplinaColorMap[disciplina];
}

function getDisciplinaWarmColor(disciplina) {
  if (!disciplinaWarmColorMap[disciplina]) {
    disciplinaWarmColorMap[disciplina] = warmComparisonColors[nextWarmColorIdx % warmComparisonColors.length];
    nextWarmColorIdx++;
  }
  return disciplinaWarmColorMap[disciplina];
}

function parseHora(str) {
  const [h, m] = str.split(':').map(Number);
  return h + m / 60;
}

function preencherVisualizacaoSemanal(horarios) {
  const container = document.querySelector('.weekly-calendar');
  if (!container) return;
  container.innerHTML = '';

  if (!horarios || horarios.length === 0) {
    container.innerHTML = '<div style="padding:24px;text-align:center;color:#888;grid-column:1/-1">Nenhum horário disponível.</div>';
    return;
  }

  const dias = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira'];
  const diasCurtos = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex'];

  // Determine time range from data
  let minH = 24, maxH = 0;
  horarios.forEach(({ horário }) => {
    const [ini, fim] = horário.split('-');
    minH = Math.min(minH, Math.floor(parseHora(ini)));
    maxH = Math.max(maxH, Math.ceil(parseHora(fim)));
  });
  minH = Math.max(6, minH);
  maxH = Math.min(23, maxH);

  const totalHours = maxH - minH;
  const rowHeight = 64; // px per hour (increased to make cards taller)
  const totalHeight = totalHours * rowHeight;

  // Build structure: a simple CSS grid with time column + 5 day columns
  // Each day column is position:relative so events can be placed absolutely
  // gridTemplateColumns is set via CSS (56px desktop, 36px mobile)
  container.style.gridTemplateRows = 'auto 1fr';

  // Header row
  const thTime = document.createElement('div');
  thTime.className = 'wc-header wc-header-time';
  container.appendChild(thTime);

  diasCurtos.forEach(d => {
    const hdr = document.createElement('div');
    hdr.className = 'wc-header';
    hdr.textContent = d;
    container.appendChild(hdr);
  });

  // Time labels column (body area)
  const timeCol = document.createElement('div');
  timeCol.className = 'wc-time-col';
  timeCol.style.cssText = `position:relative;height:${totalHeight}px;border-right:1px solid #dadce0;`;
  for (let h = minH; h < maxH; h++) {
    const lbl = document.createElement('div');
    lbl.className = 'wc-time-label';
    lbl.style.cssText = `position:absolute;top:${(h - minH) * rowHeight}px;width:100%;height:${rowHeight}px;box-sizing:border-box;border-bottom:1px solid #ebebeb;`;
    const sp = document.createElement('span');
    sp.textContent = `${String(h).padStart(2, '0')}:00`;
    lbl.appendChild(sp);
    timeCol.appendChild(lbl);
  }
  container.appendChild(timeCol);

  // Group events by day
  const eventosPorDia = {};
  dias.forEach(d => eventosPorDia[d] = []);
  horarios.forEach(item => {
    if (eventosPorDia[item.dia]) eventosPorDia[item.dia].push(item);
  });

  // Day columns with grid lines + events
  dias.forEach((dia, colIdx) => {
    const dayCol = document.createElement('div');
    dayCol.className = 'wc-day-column';
    dayCol.style.cssText = `position:relative;height:${totalHeight}px;border-right:${colIdx < 4 ? '1px solid #ebebeb' : 'none'};`;

    // Hour grid lines
    for (let h = minH; h < maxH; h++) {
      const line = document.createElement('div');
      line.style.cssText = `position:absolute;top:${(h - minH) * rowHeight}px;left:0;right:0;height:${rowHeight}px;border-bottom:1px solid #ebebeb;box-sizing:border-box;`;
      dayCol.appendChild(line);
    }

    // Events
    eventosPorDia[dia].forEach(({ disciplina, turma, horário }) => {
      const [ini, fim] = horário.split('-');
      const startH = parseHora(ini);
      const endH = parseHora(fim);
      const topPx = (startH - minH) * rowHeight;
      const heightPx = (endH - startH) * rowHeight;

      const ev = document.createElement('div');
      ev.className = 'wc-event';
      ev.style.top = topPx + 'px';
      ev.style.height = Math.max(heightPx - 2, 28) + 'px';
      ev.style.backgroundColor = getDisciplinaColor(disciplina);

      const titleDiv = document.createElement('div');
      titleDiv.className = 'wc-event-title';
      titleDiv.textContent = disciplina;
      ev.appendChild(titleDiv);

      if (heightPx >= 36) {
        const timeDiv = document.createElement('div');
        timeDiv.className = 'wc-event-time';
        timeDiv.textContent = horário;
        ev.appendChild(timeDiv);
      }
      if (heightPx >= 50) {
        const roomDiv = document.createElement('div');
        roomDiv.className = 'wc-event-room';
        roomDiv.textContent = turma;
        ev.appendChild(roomDiv);
      }

      dayCol.appendChild(ev);
    });

    container.appendChild(dayCol);
  });
}

// ===== Visualização 3 Dias =====
function preencherVisualizacao3Dias(horarios) {
  const container = document.querySelector('.three-day-calendar');
  if (!container) return;
  container.innerHTML = '';

  if (!horarios || horarios.length === 0) {
    container.innerHTML = '<div style="padding:24px;text-align:center;color:#888;grid-column:1/-1">Nenhum horário disponível.</div>';
    return;
  }

  const diasSemana = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const diasCurtosMap = { 'Domingo': 'Dom', 'Segunda-feira': 'Seg', 'Terça-feira': 'Ter', 'Quarta-feira': 'Qua', 'Quinta-feira': 'Qui', 'Sexta-feira': 'Sex', 'Sábado': 'Sáb' };

  // Decide which 3 days to show: today + next 2 weekdays (skip weekends)
  const hoje = new Date();
  const hojeIdx = hoje.getDay(); // 0=dom..6=sab
  const tresDias = [];
  let d = new Date(hoje);
  while (tresDias.length < 3) {
    const idx = d.getDay();
    if (idx >= 1 && idx <= 5) tresDias.push(diasSemana[idx]);
    d.setDate(d.getDate() + 1);
  }

  const diasCurtos = tresDias.map(dia => diasCurtosMap[dia]);

  // Highlight today
  const hojeNome = diasSemana[hojeIdx];

  // Time range
  let minH = 24, maxH = 0;
  horarios.forEach(({ horário }) => {
    const [ini, fim] = horário.split('-');
    minH = Math.min(minH, Math.floor(parseHora(ini)));
    maxH = Math.max(maxH, Math.ceil(parseHora(fim)));
  });
  minH = Math.max(6, minH);
  maxH = Math.min(23, maxH);

  const totalHours = maxH - minH;
  const rowHeight = 64; // increase height for 3-day view as well
  const totalHeight = totalHours * rowHeight;

  // gridTemplateColumns is set via CSS (56px desktop, 36px mobile)
  container.style.gridTemplateRows = 'auto 1fr';

  // Header row
  const thTime = document.createElement('div');
  thTime.className = 'wc-header wc-header-time';
  container.appendChild(thTime);

  tresDias.forEach((dia, i) => {
    const hdr = document.createElement('div');
    hdr.className = 'wc-header';
    if (dia === hojeNome) hdr.classList.add('wc-header-today');
    hdr.textContent = diasCurtos[i];
    container.appendChild(hdr);
  });

  // Time labels column
  const timeCol = document.createElement('div');
  timeCol.className = 'wc-time-col';
  timeCol.style.cssText = `position:relative;height:${totalHeight}px;border-right:1px solid #dadce0;`;
  for (let h = minH; h < maxH; h++) {
    const lbl = document.createElement('div');
    lbl.className = 'wc-time-label';
    lbl.style.cssText = `position:absolute;top:${(h - minH) * rowHeight}px;width:100%;height:${rowHeight}px;box-sizing:border-box;border-bottom:1px solid #ebebeb;`;
    const sp = document.createElement('span');
    sp.textContent = `${String(h).padStart(2, '0')}:00`;
    lbl.appendChild(sp);
    timeCol.appendChild(lbl);
  }
  container.appendChild(timeCol);

  // Group events by day
  const eventosPorDia = {};
  tresDias.forEach(d => eventosPorDia[d] = []);
  horarios.forEach(item => {
    if (eventosPorDia[item.dia]) eventosPorDia[item.dia].push(item);
  });

  // Day columns
  tresDias.forEach((dia, colIdx) => {
    const dayCol = document.createElement('div');
    dayCol.className = 'wc-day-column';
    if (dia === hojeNome) dayCol.classList.add('wc-day-today');
    dayCol.style.cssText = `position:relative;height:${totalHeight}px;border-right:${colIdx < 2 ? '1px solid #ebebeb' : 'none'};`;

    for (let h = minH; h < maxH; h++) {
      const line = document.createElement('div');
      line.style.cssText = `position:absolute;top:${(h - minH) * rowHeight}px;left:0;right:0;height:${rowHeight}px;border-bottom:1px solid #ebebeb;box-sizing:border-box;`;
      dayCol.appendChild(line);
    }

    eventosPorDia[dia].forEach(({ disciplina, turma, horário }) => {
      const [ini, fim] = horário.split('-');
      const startH = parseHora(ini);
      const endH = parseHora(fim);
      const topPx = (startH - minH) * rowHeight;
      const heightPx = (endH - startH) * rowHeight;

      const ev = document.createElement('div');
      ev.className = 'wc-event';
      ev.style.top = topPx + 'px';
      ev.style.height = Math.max(heightPx - 2, 28) + 'px';
      ev.style.backgroundColor = getDisciplinaColor(disciplina);

      const titleDiv = document.createElement('div');
      titleDiv.className = 'wc-event-title';
      titleDiv.textContent = disciplina;
      ev.appendChild(titleDiv);

      if (heightPx >= 36) {
        const timeDiv = document.createElement('div');
        timeDiv.className = 'wc-event-time';
        timeDiv.textContent = horário;
        ev.appendChild(timeDiv);
      }
      if (heightPx >= 50) {
        const roomDiv = document.createElement('div');
        roomDiv.className = 'wc-event-room';
        roomDiv.textContent = turma;
        ev.appendChild(roomDiv);
      }

      dayCol.appendChild(ev);
    });

    container.appendChild(dayCol);
  });
}

// Toggle between list, 3-day, and weekly view
function initViewToggle() {
  const btns = document.querySelectorAll('.view-toggle-btn');
  const listaContainer = document.getElementById('tabela-horarios-container');
  const weeklyContainer = document.getElementById('weekly-view-container');
  const threeDayContainer = document.getElementById('three-day-view-container');
  const interactiveGuide = document.getElementById('interactive-schedule-guide');

  function getDefaultHorariosView() {
    return normalizeAppMode(getAppMode()) === 'responsavel' ? 'semanal' : 'lista';
  }

  function ativarView(view, renderData) {
    btns.forEach(b => b.classList.remove('active'));
    const target = document.querySelector(`.view-toggle-btn[data-view="${view}"]`);
    if (target) target.classList.add('active');

    listaContainer.style.display = 'none';
    weeklyContainer.style.display = 'none';
    threeDayContainer.style.display = 'none';
    interactiveGuide.style.display = 'none';
    if (scheduleInterval) clearInterval(scheduleInterval);

    // Persist the chosen view BEFORE rendering so renderInteractiveGuide can
    // read the correct current view state from storage.
    try { localStorage.setItem('sigaa-horarios-view', view); } catch (e) { /* ignore */ }

    if (view === 'semanal') {
      weeklyContainer.style.display = '';
      if (renderData) preencherVisualizacaoSemanal(horariosGlobais);
    } else if (view === '3dias') {
      threeDayContainer.style.display = '';
      if (renderData) preencherVisualizacao3Dias(horariosGlobais);
    } else {
      listaContainer.style.display = '';
      interactiveGuide.style.display = 'block';
      if (renderData) {
        const comparisonCtx = getComparisonProfilesContext();
        renderInteractiveGuide(horariosGlobais, comparisonCtx.enabled ? comparisonCtx.compareHorarios : [], comparisonCtx);
      }
    }
  }

  btns.forEach(btn => {
    btn.addEventListener('click', () => ativarView(btn.dataset.view, true));
  });

  // Restaura a última visualização salva (sem renderizar — dados ainda não chegaram)
  const saved = normalizeAppMode(getAppMode()) === 'responsavel'
    ? 'semanal'
    : (localStorage.getItem('sigaa-horarios-view') || getDefaultHorariosView());
  localStorage.setItem('sigaa-horarios-view', saved);
  ativarView(saved, false);
}

// Atualiza a visualização de calendário ativa (chamado após dados carregarem)
function atualizarViewAtiva() {
  const saved = normalizeAppMode(getAppMode()) === 'responsavel'
    ? 'semanal'
    : localStorage.getItem('sigaa-horarios-view');
  if (saved === 'semanal') {
    preencherVisualizacaoSemanal(horariosGlobais);
  } else if (saved === '3dias') {
    preencherVisualizacao3Dias(horariosGlobais);
  } else {
    const comparisonCtx = getComparisonProfilesContext();
    renderInteractiveGuide(horariosGlobais, comparisonCtx.enabled ? comparisonCtx.compareHorarios : [], comparisonCtx);
  }
}

// ===== Swipe para trocar de tab no mobile =====
function initSwipeTabs() {
  const body = document.body;
  let startX = 0, startY = 0;
  let tracking = false;
  let dragging = false;
  let locked = false; // locked to vertical scroll — ignore horizontal
  let scrollableEl = null;
  let scrolledHorizontally = false;
  let initialScrollLeft = 0;

  let currentTab = null;
  let peekTab = null;
  let peekDirection = 0; // -1 = next (swipe left), +1 = prev (swipe right)
  let savedScrollY = 0;
  const THRESHOLD = 0.03; // 3% of screen width to commit
  const DEAD_ZONE = 10; // px before deciding direction

  function getVisibleTabs() {
    return Array.from(document.querySelectorAll('.tab-button'))
      .filter(b => b.style.display !== 'none' && b.offsetParent !== null);
  }

  function getCurrentTabIdx(tabs) {
    return tabs.findIndex(b => b.classList.contains('active'));
  }

  function findScrollableParent(el) {
    while (el && el !== body) {
      const style = window.getComputedStyle(el);
      const ox = style.overflowX;
      if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function clearPeekStyles(el) {
    el.style.transform = '';
    el.style.transition = '';
    el.style.position = '';
    el.style.top = '';
    el.style.left = '';
    el.style.width = '';
    el.style.height = '';
    el.style.zIndex = '';
    el.style.background = '';
    el.style.overflowY = '';
    el.style.padding = '';
    el.style.boxSizing = '';
  }

  function cleanup() {
    if (currentTab) {
      currentTab.classList.remove('swipe-dragging', 'swipe-snap');
      clearPeekStyles(currentTab);
    }
    if (peekTab) {
      peekTab.classList.remove('swipe-peek', 'swipe-snap');
      clearPeekStyles(peekTab);
    }
    document.body.style.overflow = '';
    const hdr = document.querySelector('.page-header');
    if (hdr) hdr.classList.remove('swipe-fixed');
    currentTab = null;
    peekTab = null;
    peekDirection = 0;
    dragging = false;
    tracking = false;
    locked = false;
  }

  body.addEventListener('touchstart', (e) => {
    if (window.innerWidth >= 1040) return;
    cleanup();
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    tracking = true;
    locked = false;
    scrolledHorizontally = false;
    scrollableEl = findScrollableParent(e.target);
    initialScrollLeft = scrollableEl ? scrollableEl.scrollLeft : 0;
  }, { passive: true });

  body.addEventListener('touchmove', (e) => {
    if (!tracking) return;

    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    // Detect real horizontal scroll happening in a scrollable container
    if (scrollableEl && !scrolledHorizontally && Math.abs(scrollableEl.scrollLeft - initialScrollLeft) > 2) {
      scrolledHorizontally = true;
      if (dragging) {
        // Already started dragging tabs — cancel it
        cleanup();
      } else {
        tracking = false;
      }
      return;
    }

    if (scrolledHorizontally) return;

    // Dead zone: determine if this is horizontal or vertical gesture
    if (!dragging && !locked) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > DEAD_ZONE) {
        locked = true; // vertical scroll, ignore
        return;
      }
      if (Math.abs(dx) < DEAD_ZONE) return;
    }

    if (locked) return;

    // Start dragging
    if (!dragging) {
      const tabs = getVisibleTabs();
      if (!tabs.length) return;
      const idx = getCurrentTabIdx(tabs);
      if (idx === -1) return;

      const dir = dx < 0 ? -1 : 1; // -1 = swipe left (next), +1 = swipe right (prev)
      const peekIdx = dir === -1 ? idx + 1 : idx - 1;
      if (peekIdx < 0 || peekIdx >= tabs.length) {
        tracking = false;
        return;
      }

      peekDirection = dir;
      currentTab = document.querySelector('.tab-content.active');
      const peekTabId = tabs[peekIdx].getAttribute('data-tab');
      peekTab = document.getElementById(peekTabId);

      if (!currentTab || !peekTab) {
        tracking = false;
        return;
      }

      currentTab.classList.add('swipe-dragging');
      peekTab.classList.add('swipe-peek');
      // Position both tabs fixed below the header
      const header = document.querySelector('.page-header');
      const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
      savedScrollY = window.scrollY;
      document.body.style.overflow = 'hidden';
      // Fix the header above everything during swipe
      if (header) header.classList.add('swipe-fixed');

      // Fix-position the current tab
      currentTab.style.position = 'fixed';
      currentTab.style.top = `${headerBottom}px`;
      currentTab.style.left = '0';
      currentTab.style.width = '100vw';
      currentTab.style.height = `calc(100vh - ${headerBottom}px)`;
      currentTab.style.zIndex = '200';
      currentTab.style.background = '#f0f2f5';
      currentTab.style.overflowY = 'auto';
      currentTab.style.padding = '20px';
      currentTab.style.boxSizing = 'border-box';
      currentTab.scrollTop = savedScrollY;

      // Fix-position the peek tab
      peekTab.style.position = 'fixed';
      peekTab.style.top = `${headerBottom}px`;
      peekTab.style.left = '0';
      peekTab.style.width = '100vw';
      peekTab.style.height = `calc(100vh - ${headerBottom}px)`;
      peekTab.style.zIndex = '150';
      peekTab.style.background = '#f0f2f5';
      peekTab.style.overflowY = 'auto';
      peekTab.style.padding = '20px';
      peekTab.style.boxSizing = 'border-box';
      // Position peek tab off-screen on the correct side
      const W = window.innerWidth;
      peekTab.style.transform = `translateX(${dir === -1 ? W : -W}px)`;
      dragging = true;
    }

    // Move both tabs following the finger
    const W = window.innerWidth;
    // Clamp dx so user can't drag beyond the peek tab
    let clampedDx = peekDirection === -1
      ? Math.min(0, Math.max(-W, dx))
      : Math.max(0, Math.min(W, dx));

    currentTab.style.transform = `translateX(${clampedDx}px)`;
    // Peek tab follows: starts at ±W and ends at 0
    peekTab.style.transform = `translateX(${(peekDirection === -1 ? W : -W) + clampedDx}px)`;
  }, { passive: true });

  body.addEventListener('touchend', (e) => {
    if (!dragging) {
      cleanup();
      return;
    }

    const t = e.changedTouches[0];
    const dx = t.clientX - startX;
    const W = window.innerWidth;
    const ratio = Math.abs(dx) / W;

    if (ratio >= THRESHOLD) {
      // Commit: snap to completion
      const targetCurrent = peekDirection === -1 ? -W : W;
      const remainingRatio = 1 - ratio;
      const snapDuration = Math.max(0.18, Math.min(0.45, remainingRatio * 0.55));
      const easing = 'cubic-bezier(0.2, 0, 0, 1)';
      currentTab.classList.add('swipe-snap');
      peekTab.classList.add('swipe-snap');
      currentTab.style.transition = `transform ${snapDuration}s ${easing}`;
      peekTab.style.transition = `transform ${snapDuration}s ${easing}`;
      currentTab.style.transform = `translateX(${targetCurrent}px)`;
      peekTab.style.transform = 'translateX(0)';

      const oldTab = currentTab;
      const newTab = peekTab;
      const newTabId = newTab.id;

      let doneHandled = false;
      const onDone = () => {
        if (doneHandled) return;
        doneHandled = true;
        oldTab.classList.remove('active', 'swipe-dragging', 'swipe-snap');
        clearPeekStyles(oldTab);
        newTab.classList.remove('swipe-peek', 'swipe-snap');
        clearPeekStyles(newTab);
        document.body.style.overflow = '';
        const hdr = document.querySelector('.page-header');
        if (hdr) hdr.classList.remove('swipe-fixed');
        window.scrollTo(0, 0);
        newTab.classList.add('active');

        document.querySelectorAll('.tab-button').forEach(btn => btn.classList.remove('active'));
        const btn = document.querySelector(`.tab-button[data-tab="${newTabId}"]`);
        if (btn) btn.classList.add('active');

        refreshHomeHeightSyncLoop();
      };

      newTab.addEventListener('transitionend', onDone, { once: true });
      // Fallback if transitionend doesn't fire
      setTimeout(onDone, snapDuration * 1000 + 50);
    } else {
      // Cancel: snap back
      const snapBackDuration = Math.max(0.18, Math.min(0.4, ratio * 0.5));
      const easeBack = 'cubic-bezier(0.2, 0, 0, 1)';
      currentTab.classList.add('swipe-snap');
      peekTab.classList.add('swipe-snap');
      currentTab.style.transition = `transform ${snapBackDuration}s ${easeBack}`;
      peekTab.style.transition = `transform ${snapBackDuration}s ${easeBack}`;
      currentTab.style.transform = 'translateX(0)';
      const W2 = peekDirection === -1 ? W : -W;
      peekTab.style.transform = `translateX(${W2}px)`;

      const pt = peekTab;
      const ct = currentTab;
      let snapHandled = false;
      const onSnapBack = () => {
        if (snapHandled) return;
        snapHandled = true;
        ct.classList.remove('swipe-dragging', 'swipe-snap');
        clearPeekStyles(ct);
        pt.classList.remove('swipe-peek', 'swipe-snap');
        clearPeekStyles(pt);
        document.body.style.overflow = '';
        const hdr = document.querySelector('.page-header');
        if (hdr) hdr.classList.remove('swipe-fixed');
        window.scrollTo(0, savedScrollY);
      };
      pt.addEventListener('transitionend', onSnapBack, { once: true });
      setTimeout(onSnapBack, snapBackDuration * 1000 + 50);
    }

    currentTab = null;
    peekTab = null;
    peekDirection = 0;
    dragging = false;
    tracking = false;
    locked = false;
  }, { passive: true });

  body.addEventListener('touchcancel', () => {
    cleanup();
  }, { passive: true });
}

// Função para preencher a aba de horários detalhados
function preencherTabelaDetalhada(horarios) {
  const tbody = document.querySelector('#tabela-horarios-detalhados tbody');
  tbody.innerHTML = '';
  horarios.forEach(item => {
    const tr = document.createElement('tr');
    setTextCells(tr, [item.disciplina, item.turma, item.dia, item.período, item.slot, item.horário]);
    tbody.appendChild(tr);
  });
  // Mostra a tabela se houver dados
  const tabela = document.getElementById('tabela-horarios-detalhados');
  tabela.style.display = horarios.length > 0 ? '' : 'none';
}

// Helper para analisar a string de data da atividade (DD/MM/YYYY, DD/MM ou YYYY-MM-DD)
function parseAtividadeDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;

  // DD/MM/YYYY
  const match = dateStr.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = parseInt(match[2], 10) - 1;
    const year = parseInt(match[3], 10);
    return new Date(year, month, day);
  }

  // DD/MM (Assumir o ano atual)
  const matchShort = dateStr.match(/^(\d{2})\/(\d{2})$/) || dateStr.match(/^(\d{2})\/(\d{2})\s/);
  if (matchShort) {
    const day = parseInt(matchShort[1], 10);
    const month = parseInt(matchShort[2], 10) - 1;
    const year = new Date().getFullYear();
    return new Date(year, month, day);
  }

  // YYYY-MM-DD
  const matchIso = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (matchIso) {
    const year = parseInt(matchIso[1], 10);
    const month = parseInt(matchIso[2], 10) - 1;
    const day = parseInt(matchIso[3], 10);
    return new Date(year, month, day);
  }
  return null;
}

// Função para preencher as tabelas de atividades (home + aba)
function preencherTabelaAtividades(atividades) {
  const tabelaHome = document.getElementById('tabela-atividades-home');
  const tabelaAba = document.getElementById('tabela-atividades-atividades');
  const vaziHome = document.getElementById('atividades-home-vazio');
  const vaziTab = document.getElementById('atividades-tab-vazio');

  // 1. Obter a data de hoje à meia-noite local
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // 2. Separar as atividades nos 3 grupos mapeados
  const hoje = [];
  const futuras = [];
  const passadas = [];

  atividades.forEach(a => {
    const parsedDate = parseAtividadeDate(a.data);
    const item = { original: a, parsedDate };
    if (!parsedDate) {
      futuras.push(item);
    } else {
      const timeDiff = parsedDate.getTime() - today.getTime();
      if (timeDiff === 0) {
        hoje.push(item);
      } else if (timeDiff > 0) {
        futuras.push(item);
      } else {
        passadas.push(item);
      }
    }
  });

  // 3. Ordenar cada grupo por urgência (não concluídas primeiro)
  // Hoje: não concluídas primeiro, depois por ordem alfabética
  hoje.sort((a, b) => {
    const concA = a.original.concluida ? 1 : 0;
    const concB = b.original.concluida ? 1 : 0;
    if (concA !== concB) return concA - concB;
    return a.original.disciplina.localeCompare(b.original.disciplina);
  });

  // Futuras: não concluídas primeiro, depois prazo mais próximo (ascendente). Sem data vai por último.
  futuras.sort((a, b) => {
    const concA = a.original.concluida ? 1 : 0;
    const concB = b.original.concluida ? 1 : 0;
    if (concA !== concB) return concA - concB;
    if (!a.parsedDate && !b.parsedDate) return a.original.disciplina.localeCompare(b.original.disciplina);
    if (!a.parsedDate) return 1;
    if (!b.parsedDate) return -1;
    return a.parsedDate.getTime() - b.parsedDate.getTime();
  });

  // Passadas: mais recente primeiro (descendente)
  passadas.sort((a, b) => {
    if (!a.parsedDate && !b.parsedDate) return a.original.disciplina.localeCompare(b.original.disciplina);
    if (!a.parsedDate) return 1;
    if (!b.parsedDate) return -1;
    return b.parsedDate.getTime() - a.parsedDate.getTime();
  });

  // 4. Preencher as tabelas
  [tabelaHome, tabelaAba].forEach(tabela => {
    if (!tabela) return;
    const tbody = tabela.querySelector('tbody');
    tbody.innerHTML = '';

    const renderGrupo = (titulo, grupoAtividades, classeIndicador) => {
      if (grupoAtividades.length === 0) return;

      // Inserir cabeçalho do grupo
      const trHeader = document.createElement('tr');
      trHeader.className = 'atividades-grupo-header';
      trHeader.innerHTML = `
        <td colspan="3">
          <div class="atividades-grupo-container">
            <span class="atividades-grupo-indicator ${classeIndicador}"></span>
            <span class="atividades-grupo-name">${titulo}</span>
            <span class="atividades-grupo-count">(${grupoAtividades.length})</span>
          </div>
        </td>
      `;
      tbody.appendChild(trHeader);

      // Inserir as linhas do grupo
      grupoAtividades.forEach(item => {
        const a = item.original;
        const tr = document.createElement('tr');
        if (a.entregaMarcada) {
          tr.classList.add('atividade-entrega');
          if (a.concluida) {
            tr.classList.add('atividade-concluida');
          }
        }

        let statusBadge = '';
        if (a.entregaMarcada) {
          if (a.concluida) {
            statusBadge = `<span class="badge-entrega badge-concluida"><span class="material-icons badge-icon">check_circle</span>Entregue</span>`;
          } else {
            statusBadge = `<span class="badge-entrega badge-pendente"><span class="material-icons badge-icon">pending_actions</span>Pendente</span>`;
          }
        }

        setTextCells(tr, [a.disciplina, a.data || '', '']);
        const description = document.createElement('div');
        description.className = 'atividade-desc-cell';
        // O badge contém apenas markup fixo definido acima.
        description.innerHTML = statusBadge;
        const text = document.createElement('span');
        text.className = 'atividade-desc-text';
        text.textContent = String(a.descricao ?? '');
        description.appendChild(text);
        tr.cells[2].appendChild(description);
        tbody.appendChild(tr);
      });
    };

    renderGrupo('Hoje', hoje, 'indicador-hoje');
    renderGrupo('Futuras', futuras, 'indicador-futuras');
    renderGrupo('Passadas', passadas, 'indicador-passadas');
  });

  // Aba Atividades
  const temDados = atividades.length > 0;
  if (tabelaAba) tabelaAba.style.display = temDados ? '' : 'none';
  if (vaziTab) vaziTab.style.display = (!temDados) ? '' : 'none';
  if (tabelaHome) tabelaHome.style.display = temDados ? '' : 'none';
  if (vaziHome) vaziHome.style.display = (!temDados) ? '' : 'none';
  // Renderiza o calendário na aba Calendário
  renderTabCalendar();
  atualizarHomePainelNovidadesAtividades();
}

// Função para preencher a aba de novidades
function preencherTabelaNovidades(novidades) {
  // Home
  const tabelaHome = document.getElementById('tabela-novidades-home');
  // Novidades
  const tabelaNovidades = document.getElementById('tabela-novidades-novidades');
  [tabelaHome, tabelaNovidades].forEach(tabela => {
    if (!tabela) return;
    const tbody = tabela.querySelector('tbody');
    tbody.innerHTML = '';
    if (novidades.length > 0) {
      novidades.forEach(n => {
        const tr = document.createElement('tr');
        setTextCells(tr, [n.disciplina, n.data, n.descricao]);
        tbody.appendChild(tr);
      });
    }
  });

  novidadesGlobais = novidades;

  const temNovidades = novidades.length > 0;
  if (tabelaNovidades) tabelaNovidades.style.display = temNovidades ? '' : 'none';

  atualizarHomePainelNovidadesAtividades();

  // Ajusta a altura do container de novidades agora que conteúdos mudaram
  setTimeout(ajustarAlturaNovidades, 30);
}

function atualizarHomePainelNovidadesAtividades() {
  const layout = getAppModeLayout();
  const isDesktop = window.innerWidth >= 1040;

  const toggle = document.querySelector('.novidades-toggle');
  const btnAtiv = document.querySelector('.novidades-toggle-btn[data-view="atividades"]');
  const panelNov = document.getElementById('tabela-novidades-container');
  const panelAtiv = document.getElementById('tabela-atividades-container');
  const tblNov = document.getElementById('tabela-novidades-home');
  const tblAtiv = document.getElementById('tabela-atividades-home');
  const vazioNov = document.getElementById('novidades-home-vazio');
  const vazioAtiv = document.getElementById('atividades-home-vazio');

  if (!tblNov || !tblAtiv || !panelNov || !panelAtiv) return;

  const temNovidades = novidadesGlobais.length > 0;
  const temAtividades = atividadesGlobais.length > 0;

  if (!layout.showHomeLists) {
    if (toggle) toggle.style.display = 'none';
    if (panelNov) panelNov.style.display = 'none';
    if (panelAtiv) panelAtiv.style.display = 'none';
    return;
  }

  const mode = getAppMode();
  const calendarCheckbox = document.getElementById('calendar-view-checkbox');
  const showCalendarInsteadOfLists = (mode === 'responsavel') ||
    (mode === 'graduacao' && calendarCheckbox && calendarCheckbox.checked);

  if (showCalendarInsteadOfLists) {
    if (toggle) toggle.style.display = 'none';
    if (panelNov) panelNov.style.display = 'none';
    if (panelAtiv) panelAtiv.style.display = 'none';
    return;
  }

  if (toggle) toggle.style.display = layout.showToggle && !isDesktop ? 'inline-flex' : 'none';

  if (!layout.showNovidades && !layout.showAtividades) {
    panelNov.style.display = 'none';
    panelAtiv.style.display = 'none';
    return;
  }

  if (layout.showNovidades && !layout.showAtividades) {
    panelNov.style.display = '';
    panelAtiv.style.display = 'none';
    tblNov.style.display = temNovidades ? '' : 'none';
    if (vazioNov) vazioNov.style.display = temNovidades ? 'none' : '';
    return;
  }

  if (!layout.showNovidades && layout.showAtividades) {
    panelNov.style.display = 'none';
    panelAtiv.style.display = '';
    tblAtiv.style.display = temAtividades ? '' : 'none';
    if (vazioAtiv) vazioAtiv.style.display = temAtividades ? 'none' : '';
    return;
  }

  if (isDesktop) {
    panelNov.style.display = '';
    panelAtiv.style.display = '';

    tblNov.style.display = temNovidades ? '' : 'none';
    tblAtiv.style.display = temAtividades ? '' : 'none';

    if (vazioNov) vazioNov.style.display = temNovidades ? 'none' : '';
    if (vazioAtiv) vazioAtiv.style.display = temAtividades ? 'none' : '';
    return;
  }

  // Mobile: mantém o toggle alternando entre os dois painéis.
  const view = (btnAtiv && btnAtiv.classList.contains('active')) ? 'atividades' : 'novidades';

  if (view === 'novidades') {
    panelNov.style.display = '';
    panelAtiv.style.display = 'none';
    tblNov.style.display = temNovidades ? '' : 'none';
    if (vazioNov) vazioNov.style.display = temNovidades ? 'none' : '';
  } else {
    panelNov.style.display = 'none';
    panelAtiv.style.display = '';
    tblAtiv.style.display = temAtividades ? '' : 'none';
    if (vazioAtiv) vazioAtiv.style.display = temAtividades ? 'none' : '';
  }
}

// Toggle Novidades / Atividades no container home
document.addEventListener('click', function (e) {
  const btn = e.target.closest('.novidades-toggle-btn');
  if (!btn) return;

  // Atualiza estado ativo dos botões do toggle
  document.querySelectorAll('.novidades-toggle-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  atualizarHomePainelNovidadesAtividades();
});

// Controle de abas
document.querySelectorAll('.tab-button').forEach(button => {
  button.addEventListener('click', () => {
    // Remove 'active' de todos os botões e conteúdos
    document.querySelectorAll('.tab-button').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));

    // Adiciona 'active' ao botão clicado e à aba correspondente
    button.classList.add('active');
    const tabId = button.getAttribute('data-tab');
    document.getElementById(tabId).classList.add('active');
    refreshHomeHeightSyncLoop();
    if (tabId === 'tab-home') {
      renderResponsibleCalendar(getAppMode());
      ajustarAlturaCalendarioResponsavel();
      refreshResponsibleCalendarSyncLoop();
    } else if (tabId === 'tab-calendario') {
      renderTabCalendar();
    }
    // If the Horários tab (data-tab="tab-simplificada") was activated by click,
    // ensure the interactive guide sits at the top of the list container when view is 'lista'.
    try {
      if (tabId === 'tab-simplificada' || tabId === 'tab-horarios') {
        const saved = localStorage.getItem('sigaa-horarios-view') || (normalizeAppMode(getAppMode()) === 'responsavel' ? 'semanal' : 'lista');
        if (saved === 'lista') {
          const guide = document.getElementById('interactive-schedule-guide');
          const listaContainer = document.getElementById('tabela-horarios-container');
          if (guide && listaContainer) {
            if (guide.parentNode !== listaContainer) listaContainer.insertBefore(guide, listaContainer.firstChild);
            guide.style.display = 'block';
            const comparisonCtx = getComparisonProfilesContext();
            renderInteractiveGuide(horariosGlobais || [], comparisonCtx.enabled ? comparisonCtx.compareHorarios : [], comparisonCtx);
          }
        }
      }
    } catch (e) { /* ignore */ }
  });
});

// Ativa uma aba pelo id (mesmo que o botão esteja escondido)
function activateTab(tabId) {
  try {
    // Remove estado ativo de botões e conteúdos
    document.querySelectorAll('.tab-button').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tab => {
      tab.classList.remove('active', 'swipe-dragging', 'swipe-peek', 'swipe-snap');
      tab.style.transform = '';
    });

    // Marca botão correspondente como ativo se existir
    const btn = document.querySelector(`.tab-button[data-tab="${tabId}"]`);
    if (btn) btn.classList.add('active');

    // Mostra o conteúdo da aba
    const content = document.getElementById(tabId);
    if (content) {
      content.classList.add('active');
    }
    refreshHomeHeightSyncLoop();
    if (tabId === 'tab-home') {
      renderResponsibleCalendar(getAppMode());
      ajustarAlturaCalendarioResponsavel();
      refreshResponsibleCalendarSyncLoop();
    } else if (tabId === 'tab-calendario') {
      renderTabCalendar();
    }
    // When user activates the Horários tab, ensure the interactive guide
    // is positioned at the top of the list view if the saved view is 'lista'.
    try {
      if (tabId === 'tab-horarios') {
        const saved = localStorage.getItem('sigaa-horarios-view') || (normalizeAppMode(getAppMode()) === 'responsavel' ? 'semanal' : 'lista');
        if (saved === 'lista') {
          const guide = document.getElementById('interactive-schedule-guide');
          const listaContainer = document.getElementById('tabela-horarios-container');
          if (guide && listaContainer) {
            if (guide.parentNode !== listaContainer) listaContainer.insertBefore(guide, listaContainer.firstChild);
            guide.style.display = 'block';
            const comparisonCtx = getComparisonProfilesContext();
            renderInteractiveGuide(horariosGlobais || [], comparisonCtx.enabled ? comparisonCtx.compareHorarios : [], comparisonCtx);
          }
        }
      }
    } catch (e) { /* ignore DOM/storage errors */ }
  } catch (e) {
    console.warn('Erro ao ativar aba', tabId, e);
  }
}

function removerEstiloSemDados() {
  const homeContent = document.getElementById('home-content');
  const tabHome = document.getElementById('tab-home');
  const body = document.body;
  homeContent.classList.remove('sem-dados');
  tabHome.classList.remove('sem-dados');
  body.classList.remove('sem-dados');
  // Remove mensagem se existir
  const msg = homeContent.querySelector('.mensagem-sem-dados');
  if (msg) msg.remove();
  document.getElementById('dados-institucionais').style.display = 'block';
  // Deixa o CSS responsivo decidir (grid no desktop, oculto no mobile)
  applyHomeModeLayout();
  // Só mostra o aviso se o usuário não escolheu 'não mostrar mais'
  try {
    const aviso = document.getElementById('home-aviso');
    if (aviso && !isAvisoSuppressedGlobal()) {
      aviso.style.display = 'block';
    }
  } catch (e) {
    // silenciar erros de acesso ao localStorage
    const aviso = document.getElementById('home-aviso');
    if (aviso) aviso.style.display = 'block';
  }
  // Ajusta altura quando removemos o estilo sem-dados
  setTimeout(ajustarAlturaNovidades, 40);
  applyDesktopProfileSelectVisibility();

  // Mostra a barra de tabs e o FAB novamente (respeitando estado minimizado)
  const tabsBar = document.querySelector('.tabs');
  if (tabsBar) tabsBar.style.display = '';
  const fab = document.getElementById('mobile-fab');
  const fabMinimized = document.getElementById('fab-minimized');
  if (fab) {
    const fabMinimizedState = localStorage.getItem('sigaa-fab-minimized');
    if (fabMinimizedState === 'true') {
      fab.classList.add('minimized');
      fab.style.display = 'none';
      if (fabMinimized) fabMinimized.classList.add('visible');
    } else {
      fab.classList.remove('minimized');
      fab.style.display = '';
      if (fabMinimized) fabMinimized.classList.remove('visible');
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const homeContent = document.getElementById('home-content');
  const tabHome = document.getElementById('tab-home');
  const body = document.body;
  initSelectPerfisSalvos();
  atualizarSelectPerfisSalvos();
  applyAppMode(getAppMode());
  const dadosSalvos = obterConsultaInicialSalva();

  if (!dadosSalvos) {
    // Adapta a interface para novo usuário
    homeContent.classList.add('sem-dados');
    tabHome.classList.add('sem-dados');
    body.classList.add('sem-dados');
    atualizarPainelSemDadosParaModo(getAppMode());
    if (!homeContent.querySelector('.mensagem-sem-dados')) {
      homeContent.insertAdjacentHTML('beforeend', `
        <div class="mensagem-sem-dados">
          Nenhum dado encontrado.<br>
          Faça login para visualizar suas informações.
        </div>
      `);
    }
    // Opcional: esconder dados institucionais e novidades
    document.getElementById('dados-institucionais').style.display = 'none';
    document.getElementById('home-listas-container').style.display = 'none';
    document.getElementById('home-aviso').style.display = 'none';
    // Esconde a barra de tabs inteira e o FAB
    const tabsBar = document.querySelector('.tabs');
    if (tabsBar) tabsBar.style.display = 'none';
    const fab = document.getElementById('mobile-fab');
    if (fab) fab.style.display = 'none';
    return; // Não tenta preencher tabelas
  }

  aplicarDadosConsulta(dadosSalvos);

  const selectedUser = getSelectedProfileUser();
  if (selectedUser) {
    const userInput = document.getElementById('user');
    if (userInput) userInput.value = selectedUser;
  }
});

function renderizarDadosInstitucionais(dados, semestre, tempoResposta) {
  const dadosDiv = document.getElementById('dados-institucionais');
  if (!dadosDiv) return;
  const principais = ['Matrícula', 'Email', 'Curso'];
  const dadosFormatados = Object.create(null);
  Object.entries(dados).forEach(([key, value]) => {
    dadosFormatados[key.charAt(0).toUpperCase() + key.slice(1)] = value;
  });
  delete dadosFormatados.Semestre;
  const nomeKey = Object.keys(dadosFormatados).find(key => /nome|usuario|discente/i.test(key));
  const nomeUsuario = String((nomeKey && dadosFormatados[nomeKey]) || getSelectedProfileUser() || 'Usuário');
  if (nomeKey) delete dadosFormatados[nomeKey];
  const heading = document.createElement('h2');
  heading.textContent = 'Dados Institucionais do Usuário';
  const list = document.createElement('ul');
  const userRow = document.createElement('li');
  userRow.className = 'dados-user-row';
  userRow.innerHTML = '<span class="material-icons dados-user-avatar">person</span><div class="dados-user-details"><span class="dados-user-title">Discente / Usuário</span><span class="dados-user-name"></span></div>';
  userRow.querySelector('.dados-user-details').dataset.accountName = nomeUsuario;
  userRow.querySelector('.dados-user-name').textContent = nomeUsuario;
  list.appendChild(userRow);
  const appendField = (parent, key, value) => {
    const row = document.createElement('li');
    const label = document.createElement('strong');
    label.textContent = key + ':';
    row.append(label, document.createTextNode(' ' + String(value ?? '')));
    parent.appendChild(row);
  };
  principais.forEach(key => { if (dadosFormatados[key]) appendField(list, key, dadosFormatados[key]); });
  const extras = document.createElement('div');
  extras.className = 'extra-info';
  Object.entries(dadosFormatados).forEach(([key, value]) => {
    if (!principais.includes(key)) appendField(extras, key, value);
  });
  if (tempoResposta && isApiResponseTimeEnabled()) appendField(extras, 'Tempo de resposta da API', String(tempoResposta) + 's');
  list.appendChild(extras);
  dadosDiv.replaceChildren(heading, list);
  const mobileName = document.getElementById('mobile-user-name');
  if (mobileName) mobileName.textContent = nomeUsuario;
  updateHomeAccountSelector();

  // Sempre permite expandir/colapsar ao toque/click
  dadosDiv.onclick = function (e) {
    // Evita toggle se clicar em link ou botão dentro do bloco
    if (e.target.closest('a, button, select, input, label')) return;
    // Em mobile, sempre faz toggle; em desktop, só se não estiver com hover
    if (
      window.matchMedia("(hover: none) and (pointer: coarse)").matches ||
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    ) {
      dadosDiv.classList.toggle('expanded');
    }
  };
  // Ajusta altura de novidades sempre que dados institucionais são renderizados
  setTimeout(ajustarAlturaNovidades, 50);
  setTimeout(ajustarDadosMaxHeight, 50);

  // --- Ensure hover/size/content changes trigger ajustarAlturaNovidades ---
  try {
    if (!dadosDiv.dataset.__syncSetup) {
      // mouseenter/mouseleave para atualizar imediatamente ao hover
      dadosDiv.addEventListener('mouseenter', () => {
        // pequeno atraso para dar tempo ao CSS de mostrar .extra-info
        setTimeout(ajustarAlturaNovidades, 12);
      });
      dadosDiv.addEventListener('mouseleave', () => {
        setTimeout(ajustarAlturaNovidades, 12);
      });

      // ResizeObserver para mudanças de layout/altura
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
          ajustarAlturaNovidades();
          ajustarAlturaCalendarioResponsavel();
        });
        ro.observe(dadosDiv);
        const header = document.getElementById('home-content-header');
        if (header) ro.observe(header);
        // guarda referência para possível limpeza futura
        dadosDiv.__resizeObserver = ro;
      }

      // MutationObserver para mudanças de conteúdo/class (ex: toggle .expanded)
      const mo = new MutationObserver(muts => {
        for (const m of muts) {
          if (m.type === 'attributes' || m.type === 'childList' || m.type === 'subtree') {
            // delay curto para permitir reflow
            setTimeout(ajustarAlturaNovidades, 8);
            break;
          }
        }
      });
      mo.observe(dadosDiv, { attributes: true, childList: true, subtree: true });
      dadosDiv.__mutationObserver = mo;

      dadosDiv.dataset.__syncSetup = '1';
    }
  } catch (e) {
    console.warn('Não foi possível configurar observers para dados-institucionais:', e);
  }
}

// Atualiza o link de calendário baseado no curso do aluno
async function atualizarLinkCalendarioParaCurso(dados) {
  if (!dados) return;

  const curso = dados.Curso || dados.curso || '';
  console.log('Curso identificado para atualizar o calendário.');

  const urlPadrao = 'https://www.divinopolis.cefetmg.br/alunos/horario-2/cursos-tecnicos/';
  const urlCalendarioEng = 'https://www.eng-computacao.divinopolis.cefetmg.br/2019/03/18/calendario-letivo/';
  const urlCalendarioMecat = 'https://www.eng-mecatronica.divinopolis.cefetmg.br/calendario-letivo/';

  // Normaliza o nome do curso para evitar problemas com acentos e capitalização
  const cursoNormalized = curso.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  const temDCDV = cursoNormalized.includes('DCDV');
  const temDivinopolis = cursoNormalized.includes('DIVINOPOLIS');
  const temBacharelado = cursoNormalized.includes('BACHARELADO');
  const temMT = cursoNormalized.includes('MT'); // Aceita MT ou MTN

  const isComputacao = cursoNormalized.includes('ENGENHARIA DE COMPUTACAO') && temDCDV && temDivinopolis && temBacharelado && temMT;
  const isMecatronica = cursoNormalized.includes('MECATRONICA') && cursoNormalized.includes('ENGENHARIA') && temDCDV && temDivinopolis && temBacharelado && temMT;

  console.log('📋 Verificação Computação:', isComputacao);
  console.log('📋 Verificação Mecatrônica:', isMecatronica);

  let linkParaAlterar = urlPadrao;

  if (isComputacao || isMecatronica) {
    const cursoQuery = isComputacao ? 'computacao' : 'mecatronica';
    const fallbackUrl = isComputacao ? urlCalendarioEng : urlCalendarioMecat;

    // Busca dinamicamente o link do calendário usando o endpoint no backend
    try {
      console.log(`📡 Buscando link do calendário para ${cursoQuery} através do backend...`);
      const response = await fetch(`${API_BASE}/api/calendario?curso=${cursoQuery}`).catch(err => {
        console.error('❌ Erro na requisição ao backend:', err);
        return null;
      });

      if (response && response.ok) {
        const data = await response.json();
        if (data && data.link) {
          linkParaAlterar = safeHttpUrl(data.link) || fallbackUrl;
          console.log('✨ Calendário retornado pelo backend:', linkParaAlterar);
        }
      } else {
        console.warn('⚠️ Falha ao buscar calendário pelo backend (status não ok), usando fallback');
        linkParaAlterar = fallbackUrl;
      }
    } catch (e) {
      console.warn('❌ Erro ao obter calendário do backend:', e);
      linkParaAlterar = fallbackUrl;
    }
  }

  // Encontra todos os links de calendário (aparecem em 3 seções: graduacao, tecnico, responsavel)
  const linksCalendario = document.querySelectorAll('.home-tech-widget-link.home-tech-widget-accent');
  console.log('🔗 Links encontrados:', linksCalendario.length);

  linksCalendario.forEach((link, idx) => {
    // Verifica se é um link de calendário (contém "calendário" no h3)
    const h3 = link.querySelector('h3');
    if (h3 && h3.textContent.toLowerCase().includes('calendário')) {
      const urlAnterior = link.href;
      link.href = linkParaAlterar;

      let titleAttr = 'Calendário acadêmico';
      if (isComputacao) {
        titleAttr = 'Calendário Letivo - Engenharia da Computação';
      } else if (isMecatronica) {
        titleAttr = 'Calendário Letivo - Engenharia Mecatrônica';
      }
      link.setAttribute('title', titleAttr);
      console.log(`📝 Link ${idx + 1} atualizado:`, urlAnterior, '→', linkParaAlterar);
    }
  });
}

// Calcula quantas linhas extras cabem no espaço disponível na tela e mostra apenas essas
// No mobile (<=1040px) esta funcionalidade é desativada — todas as extras ficam ocultas
let _dadosRafPending = false;
function ajustarDadosMaxHeight() {
  try {
    const dados = document.getElementById('dados-institucionais');
    if (!dados) return;
    const extraInfo = dados.querySelector('.extra-info');
    if (!extraInfo) return;
    const extraLis = extraInfo.querySelectorAll('li');
    if (!extraLis.length) return;

    // No mobile não ajusta — mantém extras ocultas
    if (window.innerWidth < 1040) {
      extraLis.forEach(li => li.classList.remove('visible-fit'));
      return;
    }

    // Espaço disponível: do fundo do último li principal até o fim da viewport
    const dadosRect = dados.getBoundingClientRect();
    const ul = dados.querySelector('ul');
    const mainLis = ul ? ul.querySelectorAll(':scope > li') : [];
    let bottomOfMain = dadosRect.top;
    if (mainLis.length) {
      const lastMain = mainLis[mainLis.length - 1];
      bottomOfMain = lastMain.getBoundingClientRect().bottom;
    }

    const viewportBottom = window.innerHeight;
    let spaceLeft = viewportBottom - bottomOfMain - 5;

    // Mostra temporariamente cada li extra para medir sua altura
    extraLis.forEach(li => li.classList.remove('visible-fit'));
    for (const li of extraLis) {
      li.classList.add('visible-fit');
      const liHeight = li.getBoundingClientRect().height;
      spaceLeft -= liHeight;
      if (spaceLeft < 0) {
        li.classList.remove('visible-fit');
        break;
      }
    }
  } catch (e) { /* ignore */ }
}

function agendarAjusteDados() {
  if (_dadosRafPending) return;
  _dadosRafPending = true;
  requestAnimationFrame(() => {
    _dadosRafPending = false;
    ajustarDadosMaxHeight();
  });
}

window.addEventListener('resize', agendarAjusteDados);
window.addEventListener('scroll', agendarAjusteDados, { passive: true });

function ajustarAlturaNovidades() {
  const reference = document.getElementById('home-content-header');
  const lists = document.getElementById('home-listas-container');
  const panels = [document.getElementById('tabela-novidades-container'),
    document.getElementById('tabela-atividades-container')].filter(Boolean);
  if (window.matchMedia('(max-width: 1040px)').matches) {
    panels.forEach(panel => {
      panel.style.height = '';
      panel.style.maxHeight = '';
      panel.style.overflow = '';
      panel.style.removeProperty('--home-panel-heading-height');
    });
    return;
  }
  if (!reference || !lists || !lists.getClientRects().length) return;
  const available = getHomePanelAvailableHeight(lists);
  if (!available) return;
  panels.forEach(panel => {
    panel.style.height = available + 'px';
    panel.style.maxHeight = available + 'px';
    panel.style.overflow = 'auto';
    const heading = panel.querySelector('.home-painel-titulo');
    if (heading) panel.style.setProperty('--home-panel-heading-height', heading.getBoundingClientRect().height + 'px');
  });
}

// Ajusta ao redimensionar a janela
window.addEventListener('resize', () => {
  atualizarHomePainelNovidadesAtividades();
  ajustarAlturaNovidades();
  ajustarTabsMobileOcultar();
  renderResponsibleCalendar(getAppMode());
  ajustarAlturaCalendarioResponsavel();
  refreshHomeHeightSyncLoop();
  refreshResponsibleCalendarSyncLoop();
});

function refreshResponsibleCalendarOnScroll() {
  // Desativado para evitar piscadas (flicker) no calendário ao rolar a página
}

document.addEventListener('visibilitychange', () => {
  refreshHomeHeightSyncLoop();
  refreshResponsibleCalendarSyncLoop();
});
window.addEventListener('scroll', refreshResponsibleCalendarOnScroll, { passive: true });
window.addEventListener('DOMContentLoaded', () => {
  setTimeout(refreshHomeHeightSyncLoop, 120);
  renderResponsibleCalendar(getAppMode());
  refreshResponsibleCalendarSyncLoop();
});

// Em mobile, se as tabs ocuparem mais de 2 linhas, esconder o botão 'Horários'.
// Se ainda exceder 2 linhas, esconder também 'Novidades'.
function ajustarTabsMobileOcultar() {
  try {
    const MOBILE_MAX = 1040;
    const tabs = document.querySelector('.tabs');
    if (!tabs) return;

    // Em desktop, garante visibilidade padrão
    if (window.innerWidth > MOBILE_MAX) {
      const btnH = document.querySelector('.tab-button[data-tab="tab-horarios"]');
      const btnN = document.querySelector('.tab-button[data-tab="tab-novidades"]');
      if (btnH) btnH.style.display = '';
      if (btnN) btnN.style.display = '';
      // restaura label original da 'Tabela Simplificada' se foi alterada
      const btnSimplificada = document.querySelector('.tab-button[data-tab="tab-simplificada"]');
      if (btnSimplificada && btnSimplificada.dataset.origLabel) {
        btnSimplificada.textContent = btnSimplificada.dataset.origLabel;
      }
      return;
    }

    // Mostra todos antes de medir
    const allButtons = Array.from(tabs.querySelectorAll('.tab-button'));
    allButtons.forEach(b => b.style.display = '');

    // Conta linhas via posição Y
    const lines = [];
    allButtons.forEach(btn => {
      const r = btn.getBoundingClientRect();
      const y = Math.round(r.top);
      if (!lines.includes(y)) lines.push(y);
    });

    if (lines.length <= 2) return;

    // Esconde Horários primeiro
    const btnHorarios = document.querySelector('.tab-button[data-tab="tab-horarios"]');
    if (btnHorarios) btnHorarios.style.display = 'none';

    // Se escondemos 'Horários', renomeia a 'Tabela Simplificada' para 'Horários' para preservar acesso
    const btnSimplificada = document.querySelector('.tab-button[data-tab="tab-simplificada"]');
    if (btnSimplificada) {
      if (!btnSimplificada.dataset.origLabel) btnSimplificada.dataset.origLabel = btnSimplificada.textContent.trim();
      btnSimplificada.textContent = 'Horários';
    }

    // Reconta linhas
    const remaining = Array.from(tabs.querySelectorAll('.tab-button')).filter(b => b.style.display !== 'none');
    const lines2 = [];
    remaining.forEach(btn => {
      const r = btn.getBoundingClientRect();
      const y = Math.round(r.top);
      if (!lines2.includes(y)) lines2.push(y);
    });

    if (lines2.length <= 2) return;

    // Se ainda passar, esconde Novidades
    const btnNovidades = document.querySelector('.tab-button[data-tab="tab-novidades"]');
    if (btnNovidades) btnNovidades.style.display = 'none';

  } catch (e) {
    console.warn('Erro ao ajustar visibilidade das tabs mobile:', e);
  }
}

// Aviso colapsável, timer e preferências
// Aviso colapsável, timer e preferências (executa após DOMContentLoaded)
window.addEventListener('DOMContentLoaded', () => {
  const aviso = document.getElementById('home-aviso');
  if (!aviso) return; // nada a fazer se não existe

  const avisoContent = document.getElementById('home-aviso-content');
  const fecharBtn = document.getElementById('fechar-aviso');
  const naoMostrarBtn = document.getElementById('nao-mostrar-aviso');
  const STORAGE_KEY = 'sigaa_nao_mostrar_aviso';
  let timerId = null;

  // Não mostrar se usuário já escolheu não mostrar mais
  if (isAvisoSuppressedGlobal()) {
    aviso.style.display = 'none';
    return;
  }

  // Timer para mover aviso para o fim da tab após 30 segundos
  timerId = setTimeout(() => {
    try {
      // Se o usuário já escolheu 'não mostrar mais', não re-insere o aviso
      if (isAvisoSuppressedGlobal()) {
        console.log('[Aviso] suprimido: abortando re-inserção por timer');
        return;
      }
      const tabHome = document.getElementById('tab-home');
      if (tabHome && aviso) {
        tabHome.appendChild(aviso); // move para o fim da tab
        aviso.style.marginTop = '24px';
      }
    } catch (e) {
      console.warn('[Aviso] erro ao tentar mover aviso por timer', e);
    }
  }, 30000);

  // Começa collapsed por padrão (só se suportado)
  try { aviso.classList.add('home-aviso-collapsed'); } catch (e) { /* ignore */ }

  // Colapsar/expandir ao clicar (exceto nos botões)
  aviso.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('#fechar-aviso, #nao-mostrar-aviso')) return;
    try { aviso.classList.toggle('home-aviso-collapsed'); } catch (e) { /* ignore */ }
  });

  // Expande ao hover (desktop)
  aviso.addEventListener('mouseenter', function () {
    if (window.matchMedia('(hover: hover)').matches) {
      try { aviso.classList.remove('home-aviso-collapsed'); } catch (e) { }
    }
  });
  aviso.addEventListener('mouseleave', function () {
    if (window.matchMedia('(hover: hover)').matches) {
      try { aviso.classList.add('home-aviso-collapsed'); } catch (e) { }
    }
  });

  // Botão fechar: esconde imediatamente para a sessão atual
  // Função de ação para fechar aviso (sessão)
  const onFecharAviso = function (e) {
    try { if (e) { e.preventDefault(); e.stopPropagation(); } } catch (err) { /* ignore */ }
    try { sessionStorage.setItem(STORAGE_KEY, '1'); } catch (err) { /* ignore */ }
    try { console.log('[Aviso] fechar clicado'); } catch (e) { }
    try { aviso.remove(); } catch (e) { aviso.style.display = 'none'; }
    clearTimeout(timerId);
    aviso = null;
    // remove delegated listeners após ação
    document.removeEventListener('click', __delegatedClickHandler);
    document.removeEventListener('touchstart', __delegatedTouchHandler);
  };
  if (fecharBtn) {
    fecharBtn.addEventListener('click', onFecharAviso);
    fecharBtn.addEventListener('touchstart', onFecharAviso, { passive: false });
  }

  // Botão não mostrar mais: persiste preferência e remove o aviso
  // Função de ação para 'não mostrar mais' (persistente)
  const onNaoMostrarAviso = function (e) {
    try { if (e) { e.preventDefault(); e.stopPropagation(); } } catch (err) { /* ignore */ }
    try { localStorage.setItem(STORAGE_KEY, '1'); } catch (err) {
      try { sessionStorage.setItem(STORAGE_KEY, '1'); } catch (e) { /* ignore */ }
      try {
        const expires = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toUTCString();
        document.cookie = `${STORAGE_KEY}=1; expires=${expires}; path=/; samesite=lax`;
      } catch (e) { /* ignore */ }
    }
    try { console.log('[Aviso] não mostrar mais clicado'); } catch (e) { }
    try { aviso.remove(); } catch (e) { aviso.style.display = 'none'; }
    clearTimeout(timerId);
    aviso = null;
    // remove delegated listeners após ação
    document.removeEventListener('click', __delegatedClickHandler);
    document.removeEventListener('touchstart', __delegatedTouchHandler);
  };
  if (naoMostrarBtn) {
    naoMostrarBtn.addEventListener('click', onNaoMostrarAviso);
    naoMostrarBtn.addEventListener('touchstart', onNaoMostrarAviso, { passive: false });
  }

  // Delegation handlers (guarda referências para remoção)
  function __delegatedClickHandler(e) {
    const btn = e.target.closest && e.target.closest('#fechar-aviso, #nao-mostrar-aviso');
    if (!btn) return;
    if (btn.id === 'fechar-aviso') return onFecharAviso(e);
    if (btn.id === 'nao-mostrar-aviso') return onNaoMostrarAviso(e);
  }
  function __delegatedTouchHandler(e) {
    const btn = e.target.closest && e.target.closest('#fechar-aviso, #nao-mostrar-aviso');
    if (!btn) return;
    if (btn.id === 'fechar-aviso') return onFecharAviso(e);
    if (btn.id === 'nao-mostrar-aviso') return onNaoMostrarAviso(e);
  }
  document.addEventListener('click', __delegatedClickHandler);
  document.addEventListener('touchstart', __delegatedTouchHandler, { passive: false });
});

// --- Mobile FAB (floating action button) behavior ---
document.addEventListener('DOMContentLoaded', () => {
  // Menu rápido do desktop (separado do FAB mobile)
  const desktopToggle = document.getElementById('desktop-actions-toggle');
  const desktopMenu = document.getElementById('desktop-actions-menu');

  if (desktopToggle && desktopMenu) {
    function closeDesktopMenu() {
      desktopMenu.classList.remove('open');
      desktopMenu.setAttribute('aria-hidden', 'true');
    }

    function openDesktopMenu() {
      desktopMenu.classList.add('open');
      desktopMenu.setAttribute('aria-hidden', 'false');
    }

    desktopToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (desktopMenu.classList.contains('open')) closeDesktopMenu(); else openDesktopMenu();
    });

    desktopMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('.desktop-action-item');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'abrir-horarios-completos') {
        activateTab('tab-horarios');
      } else if (action === 'abrir-novidades') {
        activateTab('tab-novidades');
      } else if (action === 'abrir-atividades') {
        activateTab('tab-atividades');
      } else if (action === 'abrir-calendario') {
        activateTab('tab-calendario');
      } else if (action === 'abrir-configuracoes') {
        activateTab('tab-configuracoes');
      }
      closeDesktopMenu();
    });

    document.addEventListener('click', (e) => {
      if (!desktopMenu.contains(e.target) && !desktopToggle.contains(e.target)) closeDesktopMenu();
      const configBtn = e.target.closest('[data-action="abrir-configuracoes"]');
      if (configBtn) {
        activateTab('tab-configuracoes');
      }
    });
  }

  const fabToggle = document.getElementById('mobile-fab-toggle');
  const fabMenu = document.getElementById('mobile-fab-menu');
  const fab = document.getElementById('mobile-fab');
  const fabMinimizeBtn = document.getElementById('fab-minimize-btn');
  const fabExpandBtn = document.getElementById('fab-expand-btn');
  const fabMinimized = document.getElementById('fab-minimized');
  if (!fabToggle || !fabMenu || !fab) return; // nada a fazer

  // Rastreia se o FAB foi minimizado ao carregar
  const fabMinimizedState = localStorage.getItem('sigaa-fab-minimized');
  let fabWasInitiallyMinimized = fabMinimizedState === 'true';

  function updateExpandButtonVisibility() {
    if (fabExpandBtn) {
      fabExpandBtn.style.display = fabWasInitiallyMinimized ? 'block' : 'none';
    }
  }

  if (fabWasInitiallyMinimized) {
    fab.classList.add('minimized');
    fab.style.display = 'none';
    fabMinimized.classList.add('visible');
  } else {
    fab.classList.remove('minimized');
    fab.style.display = 'block';
    fabMinimized.classList.remove('visible');
  }

  updateExpandButtonVisibility();

  function closeFab() {
    fabMenu.classList.remove('open');
    fab.setAttribute('aria-hidden', 'true');
    fabMenu.setAttribute('aria-hidden', 'true');

    // Se foi originalmente minimizado, volta ao minimizado ao clicar fora
    if (fabWasInitiallyMinimized) {
      fab.classList.add('minimized');
      setTimeout(() => {
        fab.style.display = 'none';
      }, 300);
      fabMinimized.classList.add('visible');
    }
  }

  function openFab() {
    fabMenu.classList.add('open');
    fab.setAttribute('aria-hidden', 'false');
    fabMenu.setAttribute('aria-hidden', 'false');
  }

  function minimizeFab() {
    fab.classList.add('minimized');
    // Espera a animação terminar antes de mudar display
    setTimeout(() => {
      fab.style.display = 'none';
    }, 300);
    fabMinimized.classList.add('visible');
    localStorage.setItem('sigaa-fab-minimized', 'true');
    fabWasInitiallyMinimized = true; // Atualiza o rastreamento
    updateExpandButtonVisibility();
    closeFab();
  }

  function expandFab() {
    fab.style.display = 'block';
    // Força reflow para a animação funcionar
    fab.offsetHeight;
    fab.classList.remove('minimized');
    fabMinimized.classList.remove('visible');
    localStorage.setItem('sigaa-fab-minimized', 'false');
    fabWasInitiallyMinimized = false; // Atualiza o rastreamento
    updateExpandButtonVisibility();
  }

  // Expande temporariamente (apenas para visualizar menu)
  function expandFabTemporarily() {
    fab.style.display = 'block';
    fab.offsetHeight;
    fab.classList.remove('minimized');
    fabMinimized.classList.remove('visible'); // Oculta a barrinha
    // NÃO salva no localStorage - apenas mostra visualmente
  }

  fabToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    if (fabMenu.classList.contains('open')) closeFab(); else openFab();
  });

  // Ações dos itens
  fabMenu.addEventListener('click', (e) => {
    const btn = e.target.closest('.fab-item');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'abrir-horarios-completos') {
      // ativa diretamente a aba completa de horários
      activateTab('tab-horarios');
      closeFab();
    } else if (action === 'abrir-novidades') {
      // ativa diretamente a aba de novidades
      activateTab('tab-novidades');
      closeFab();
    } else if (action === 'abrir-atividades') {
      // ativa diretamente a aba de atividades
      activateTab('tab-atividades');
      closeFab();
    } else if (action === 'abrir-calendario') {
      // ativa diretamente a aba de calendário
      activateTab('tab-calendario');
      closeFab();
    } else if (action === 'abrir-configuracoes') {
      activateTab('tab-configuracoes');
      closeFab();
    }
  });

  // Botão de minimizar
  if (fabMinimizeBtn) {
    fabMinimizeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      minimizeFab();
    });
  }

  // Botão de expandir (fixar)
  if (fabExpandBtn) {
    fabExpandBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      expandFab();
      closeFab();
    });
  }

  // Barrinha minimizada - clique para expandir
  if (fabMinimized) {
    fabMinimized.addEventListener('click', (e) => {
      e.stopPropagation();
      expandFabTemporarily(); // Expande temporariamente
      openFab();
    });
  }

  // Fecha se clicar fora
  document.addEventListener('click', (e) => {
    if (!fab.contains(e.target)) closeFab();
  });

  // Fecha em resize para evitar menus abertos em desktop
  window.addEventListener('resize', () => closeFab());
});

let notasGlobais = [];
let horariosGlobais = [];

function preencherSelectorNotas(avisosPorDisciplina) {
  const select = document.getElementById('select-disciplina-notas');
  select.innerHTML = '<option value="todas">Todas</option>';
  avisosPorDisciplina.forEach(disc => {
    const nome = disc.disciplina;
    if (![...select.options].some(opt => opt.value === nome)) {
      const option = document.createElement('option');
      option.value = nome;
      option.textContent = nome;
      select.appendChild(option);
    }
  });
}

function calcularResumoDisciplinaNotas(disc) {
  const notas = disc?.notas;
  if (!notas || (!notas.headers?.length && !notas.valores?.length && !notas.avaliacoes?.length)) {
    return null;
  }
  const temTabela = Boolean(notas.avaliacoes?.length && notas.valores?.length);
  let notaTotalSomada = 0, somaNotasAluno = 0, somaPesos = 0, lancadas = 0;
  let rowsData = [];
  if (temTabela) {
    const linhaAluno = notas.valores[0];
    rowsData = notas.avaliacoes.map((av, idx) => {
      let idxHeader = (notas.headers || []).findIndex(header => header === av.abrev);
      if (idxHeader === -1) idxHeader = idx;
      const suaNotaRaw = String(linhaAluno?.[idxHeader + 2] ?? '').trim();
      const notaTotal = parseFloat(String(av.nota ?? '').replace(',', '.')) || 0;
      const peso = parseFloat(String(av.peso ?? '').replace(',', '.')) || 1;
      const notaAluno = parseFloat(suaNotaRaw.replace(',', '.'));
      const temNota = suaNotaRaw !== '' && suaNotaRaw !== '-' && !Number.isNaN(notaAluno);
      const notaCalculada = temNota ? (peso === 1 ? notaAluno : (peso > 1 ? notaAluno * peso / 100 : notaAluno * peso)) : 0;
      notaTotalSomada += notaTotal;
      somaPesos += peso;
      if (temNota) {
        somaNotasAluno += notaCalculada;
        lancadas += 1;
      }
      return { av, suaNotaRaw, temNota, notaAluno, notaTotal, peso };
    });
  }
  const metaAprovacao = 60;
  const escalaMax = Math.max(100, notaTotalSomada);
  const pct = Math.min(100, Math.max(0, (somaNotasAluno / escalaMax) * 100));
  const cutoffPct = Math.min(100, (metaAprovacao / escalaMax) * 100);
  const faltam = Math.max(0, metaAprovacao - somaNotasAluno);
  const statusClass = (!temTabela || lancadas === 0)
    ? 'is-neutral'
    : somaNotasAluno >= metaAprovacao ? 'is-good' : somaNotasAluno >= 40 ? 'is-warn' : 'is-low';
  return {
    disciplina: disc.disciplina,
    turma: disc.turma,
    temTabela,
    rowsData,
    notaTotalSomada,
    somaNotasAluno,
    somaPesos,
    lancadas,
    metaAprovacao,
    escalaMax,
    pct,
    cutoffPct,
    faltam,
    statusClass
  };
}

function preencherTabelaNotas(avisosPorDisciplina, filtro = 'todas') {
  const wrapper = document.getElementById('tabela-notas-wrapper');
  const overviewEl = document.getElementById('notas-overview-strip');
  const sidebarEl = document.getElementById('notas-sidebar');
  const selectEl = document.getElementById('select-disciplina-notas');
  wrapper.replaceChildren();

  const resumos = (avisosPorDisciplina || []).map(calcularResumoDisciplinaNotas).filter(Boolean);

  if (overviewEl) {
    overviewEl.replaceChildren();
    if (resumos.length) {
      const aprovadas = resumos.filter(r => r.lancadas > 0 && r.somaNotasAluno >= 60).length;
      const emAndamento = resumos.filter(r => r.lancadas === 0 || r.somaNotasAluno < 60).length;
      const comNota = resumos.filter(r => r.lancadas > 0);
      const media = comNota.length
        ? (comNota.reduce((acc, r) => acc + r.somaNotasAluno, 0) / comNota.length)
        : 0;
      const stats = [
        { label: 'Disciplinas', value: String(resumos.length), tone: 'is-neutral' },
        { label: 'Aprovadas (60+)', value: String(aprovadas), tone: aprovadas > 0 ? 'is-good' : 'is-neutral' },
        { label: 'Pendentes / Abaixo', value: String(emAndamento), tone: emAndamento > 0 ? 'is-warn' : 'is-good' },
        { label: 'Média acumulada', value: comNota.length ? `${media.toFixed(1).replace('.', ',')} pts` : '—', tone: media >= 60 ? 'is-good' : comNota.length ? 'is-warn' : 'is-neutral' }
      ];
      stats.forEach(item => {
        const statCard = document.createElement('div');
        statCard.className = `notas-stat-card ${item.tone}`;
        const label = document.createElement('span');
        label.className = 'notas-stat-label';
        label.textContent = item.label;
        const val = document.createElement('strong');
        val.className = 'notas-stat-value';
        val.textContent = item.value;
        statCard.append(label, val);
        overviewEl.appendChild(statCard);
      });
    }
  }

  if (sidebarEl) {
    sidebarEl.replaceChildren();
    if (resumos.length) {
      const header = document.createElement('div');
      header.className = 'notas-sidebar-title';
      header.textContent = 'Disciplinas';
      sidebarEl.appendChild(header);

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = `notas-sidebar-item notas-sidebar-all${filtro === 'todas' ? ' is-active' : ''}`;
      const allLabel = document.createElement('span');
      allLabel.className = 'notas-sidebar-name';
      allLabel.textContent = 'Todas as disciplinas';
      const allCount = document.createElement('span');
      allCount.className = 'notas-sidebar-count';
      allCount.textContent = String(resumos.length);
      allBtn.append(allLabel, allCount);
      allBtn.addEventListener('click', () => {
        if (selectEl) selectEl.value = 'todas';
        preencherTabelaNotas(avisosPorDisciplina, 'todas');
      });
      sidebarEl.appendChild(allBtn);

      resumos.forEach(r => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `notas-sidebar-item${filtro === r.disciplina ? ' is-active' : ''}`;

        const topRow = document.createElement('div');
        topRow.className = 'notas-sidebar-item-top';
        const name = document.createElement('span');
        name.className = 'notas-sidebar-name';
        name.textContent = String(r.disciplina ?? '');
        const score = document.createElement('span');
        score.className = `notas-sidebar-score ${r.statusClass}`;
        score.textContent = r.lancadas > 0 ? `${r.somaNotasAluno.toFixed(1).replace('.', ',')}` : '—';
        topRow.append(name, score);

        const miniTrack = document.createElement('div');
        miniTrack.className = 'notas-sidebar-bar';
        const miniFill = document.createElement('div');
        miniFill.className = `nota-progress-fill ${r.statusClass}`;
        miniFill.style.width = `${r.pct.toFixed(1)}%`;
        const miniCut = document.createElement('span');
        miniCut.className = 'nota-progress-cutoff';
        miniCut.style.left = `${r.cutoffPct.toFixed(1)}%`;
        miniTrack.append(miniFill, miniCut);

        btn.append(topRow, miniTrack);
        btn.addEventListener('click', () => {
          if (selectEl) selectEl.value = r.disciplina;
          preencherTabelaNotas(avisosPorDisciplina, r.disciplina);
        });
        sidebarEl.appendChild(btn);
      });
    }
  }

  const visiveis = filtro === 'todas' ? resumos : resumos.filter(r => r.disciplina === filtro);
  visiveis.forEach(r => {
    const card = document.createElement('section');
    card.className = 'nota-disciplina-card';

    const cardHeader = document.createElement('div');
    cardHeader.className = 'nota-disciplina-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'nota-disciplina-title-group';

    const heading = document.createElement('h4');
    heading.className = 'nota-disciplina-titulo';
    heading.textContent = String(r.disciplina ?? '');
    titleGroup.appendChild(heading);

    if (r.turma) {
      const turmaBadge = document.createElement('span');
      turmaBadge.className = 'nota-turma-badge';
      turmaBadge.textContent = String(r.turma);
      titleGroup.appendChild(turmaBadge);
    }

    cardHeader.appendChild(titleGroup);

    if (r.temTabela) {
      const summary = document.createElement('div');
      summary.className = 'nota-disciplina-summary';

      const scoreText = document.createElement('span');
      scoreText.className = 'nota-score-total';
      scoreText.textContent = `${r.somaNotasAluno.toFixed(1).replace('.', ',')} / ${r.escalaMax.toFixed(0)} pts`;

      const pctBadge = document.createElement('span');
      pctBadge.className = `nota-pct-badge ${r.statusClass}`;
      pctBadge.textContent = r.lancadas === 0
        ? 'Sem notas'
        : r.somaNotasAluno >= r.metaAprovacao
          ? 'Aprovado (60+)'
          : `Faltam ${r.faltam.toFixed(1).replace('.', ',')} pts`;

      summary.append(scoreText, pctBadge);
      cardHeader.appendChild(summary);
      card.appendChild(cardHeader);

      const progressTrack = document.createElement('div');
      progressTrack.className = 'nota-progress-track';
      progressTrack.title = `Meta de aprovação: 60 pontos (atual: ${r.somaNotasAluno.toFixed(1).replace('.', ',')} pts)`;
      const progressFill = document.createElement('div');
      progressFill.className = `nota-progress-fill ${r.statusClass}`;
      progressFill.style.width = `${r.pct.toFixed(1)}%`;
      const progressCutoff = document.createElement('span');
      progressCutoff.className = 'nota-progress-cutoff';
      progressCutoff.style.left = `${r.cutoffPct.toFixed(1)}%`;
      progressTrack.append(progressFill, progressCutoff);
      card.appendChild(progressTrack);

      const box = document.createElement('div');
      box.className = 'tabela-notas-wrapper';
      const table = document.createElement('table');
      table.className = 'tabela-notas';

      const thead = document.createElement('thead');
      const header = document.createElement('tr');
      setTextCells(header, ['Sigla', 'Descrição', 'Valor', 'Peso', 'Sua Nota'], 'th');
      header.cells[2].className = 'is-num';
      header.cells[3].className = 'is-num';
      header.cells[4].className = 'is-num';
      thead.appendChild(header);

      const tbody = document.createElement('tbody');
      r.rowsData.forEach(({ av, suaNotaRaw, temNota, notaAluno, notaTotal }) => {
        const row = document.createElement('tr');
        setTextCells(row, [av.abrev, av.den, av.nota, av.peso, temNota ? suaNotaRaw : '—']);

        const siglaPill = document.createElement('span');
        siglaPill.className = 'nota-sigla-pill';
        siglaPill.textContent = String(av.abrev ?? '');
        row.cells[0].replaceChildren(siglaPill);

        row.cells[2].className = 'is-num';
        row.cells[3].className = 'is-num';
        row.cells[4].className = 'is-num';

        const notaSpan = document.createElement('span');
        if (!temNota) {
          notaSpan.className = 'nota-valor-pill is-empty';
          notaSpan.textContent = '—';
        } else {
          const itemPct = notaTotal > 0 ? (notaAluno / notaTotal) * 100 : 100;
          const itemClass = itemPct >= 60 ? 'is-good' : itemPct >= 40 ? 'is-warn' : 'is-low';
          notaSpan.className = `nota-valor-pill ${itemClass}`;
          notaSpan.textContent = suaNotaRaw;
        }
        row.cells[4].replaceChildren(notaSpan);

        tbody.appendChild(row);
      });

      const total = document.createElement('tr');
      total.className = 'tabela-notas-rodape';
      setTextCells(total, ['Totais', r.notaTotalSomada.toFixed(2), r.somaPesos.toFixed(2), r.somaNotasAluno.toFixed(2)]);
      total.cells[0].colSpan = 2;
      total.cells[1].className = 'is-num';
      total.cells[2].className = 'is-num';
      total.cells[3].className = 'is-num';
      Array.from(total.cells).forEach(cell => {
        const strong = document.createElement('strong');
        strong.textContent = cell.textContent;
        cell.replaceChildren(strong);
      });
      tbody.appendChild(total);

      table.append(thead, tbody);
      box.appendChild(table);
      card.appendChild(box);
    } else {
      card.appendChild(cardHeader);
      const empty = document.createElement('div');
      empty.className = 'nota-disciplina-empty';
      empty.textContent = 'Nenhuma nota lançada até o momento.';
      card.appendChild(empty);
    }

    wrapper.appendChild(card);
  });

  if (!wrapper.childNodes.length) {
    const empty = resumos.length === 0
      ? criarEstadoVazioPeriodo({
          icon: 'beach_access',
          title: 'Nenhuma nota cadastrada neste período',
          message: 'Você está em férias ou ainda não há avaliações lançadas no SIGAA. Quando o semestre estiver ativo, suas notas e o progresso rumo aos 60 pontos aparecerão aqui.'
        })
      : (() => {
          const el = document.createElement('div');
          el.className = 'notas-empty-state';
          el.textContent = 'Nenhuma nota encontrada para o filtro selecionado.';
          return el;
        })();
    wrapper.appendChild(empty);
  }
}

// ---------------------- Token helpers & UI timer ----------------------
let __tokenTimerId = null;

// ---------------------- Scrape counter ----------------------
let __scrapeCounterInterval = null;
let __scrapeCounterStartTime = null;
let __elapsedSinceInterval = null;

function formatTimeSince(ms) {
  if (ms < 1000) return 'agora';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `há ${days}d ${hours}h`;
  if (hours > 0) return `há ${hours}h ${minutes}m`;
  if (minutes > 0) return `há ${minutes}m ${seconds}s`;
  return `há ${seconds}s`;
}

function stopElapsedSinceUpdate() {
  if (__elapsedSinceInterval) {
    clearInterval(__elapsedSinceInterval);
    __elapsedSinceInterval = null;
  }
}

function startElapsedSinceUpdate(timestamp) {
  stopElapsedSinceUpdate();
  const el = (document.getElementById('sigaa-form') || __loginFormState?.form)?.querySelector('#scrape-timer');
  if (!el) return;
  el.dataset.lastUpdated = String(timestamp);
  // Atualiza imediatamente
  el.textContent = `Atualizado ${formatTimeSince(Date.now() - timestamp)}`;
  __elapsedSinceInterval = setInterval(() => {
    const last = parseInt(el.dataset.lastUpdated || '0', 10) || 0;
    el.textContent = `Atualizado ${formatTimeSince(Date.now() - last)}`;
  }, 1000);
}

// ── Exibição de fila de espera ────────────────────────────────────────────
// ── Animação de Barra de Progresso (novo sistema) ───────────────────┐
let __progressBarInterval = null;
let __progressPollInterval = null;  // polling real do backend
let __progressStartTime = null;
let __progressEstimatedTotal = 10000; // Tempo estimado padrão: 10s
let __currentClientId = null;  // ID do cliente para tracking de progresso
let __progressRenderPercent = 0;
let __progressTargetPercent = 0;
let __progressRafId = null;
let __progressLastFrameTs = 0;
let __progressFinalizing = false;
const PROGRESS_EXPECTED_TOTAL_MS = 10000; // Ajuste fino: 0 -> 100 em ~10s
const PROGRESS_BASE_RATE = 100 / (PROGRESS_EXPECTED_TOTAL_MS / 1000); // % por segundo
const PROGRESS_MIN_RATE = PROGRESS_BASE_RATE * 0.7;  // suavidade em deltas pequenos
const PROGRESS_MAX_RATE = PROGRESS_BASE_RATE * 2.2;  // acompanha saltos sem "teleporte"
const PROGRESS_VISUAL_FILL_MAX = 120; // teste: compensa a base da onda para parecer cheio em 100%
const WATER_TEXTURE_DATA_URI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAsEAAAFHCAMAAAB3bmEeAAAABGdBTUEAALGPC/xhBQAAAAFzUkdCAK7OHOkAAABCUExURUdwTDSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DSU2DeW2U+m3zuZ2kmj3kSf3ECc21Sq4Z5ieZwAAAAOdFJOUwBx8eBCprmAWc0skhsNgDl/ZQAADZlJREFUeNrtncFi6jCuQBsCEKC1ZUn+/199iwBz30y5tw0miZ1zdt10kZwI2Zalj48l+Pq87Ieh67rT9Xo4HI/H8/nc97uRMDL+0ff9+Xw+Hg+H6/V06rpu2O8vl8+vD4B5nb3sh6G7Ho7nc3939JfEEP/4a9f35+PheuqGYY/R8CY+L0N3OhzPfXg7o8/DsL9gM5QIuKfDcQZvv2XXn4/X07C/fPIq4LfqDqfDeSlz/yfrCOHuMnEZfqLuLqyW3fl47YY9URn+h8twOvShGvrj4YTJMK7T9t3hHCqlP15PA9nFduUdTsc+NMDuTEjeXuQ9HXehIWIIIZyP1w6R22ffHfrQMETklncbWgu9fzn3250P3XDhnbeU9V7P/32quwH6A2u9Nuztw9bc/X+HImTIFWcOw/Uc4JEhk1jUtWo7Ye/3iQVu1JA6HHbo+pTv4/HX5+flst/vh2EYuqHruu70H7ru1HVdNwzDMOz3+/3l8vn5RY5N8F3c46/Py2W/H4Y/bf0FXTcM1OyXzXwJvlPqkkvQDcOeYv0Xc4cj+i7t8U3lC8XNv9a3I3coUFl/OJWDC1Tou5DH5cLx6XQ6nQaum6Dv7Cchu5JpxS0iE5C/BX3fWPHW4/Hb4+8HrtWWHuPxH+nDMWBwtenxqdv2FdbP7hhCwODa0+ONdhW46YvBy+THb0mPN5RVXP5cvGHwounxlazi1aIHDG7M46Y1/q7oAYNb9LhJjS+P1BeDt7Ht1pLGX8PTK8YY3HY8bkDjr7+X+2LwBjyueKfi8s8b8hi8agp63A217Rtfup9U+2LwpgJyV8nxxy+6kxQzOKaEanV4vPJTvM/f3ZAvZHC0nLNGNHszMcRR5GsBjb9WGXp/29askMGeRSVb6fcV+SaeiBxKiLymjYqvqT35PkqFYDXNUvY1mYgYuclf4vG41nstt1he48/9Kz3UixqsRV+QZlERQeF/xuMQQv9aSF5I46/LcH31dnGhLCLlLIWzCM9q7iqKpL/ZfnvB5Dk1/tx31zI91EvtRbhksVg0BIulmFyEXHhamjxN5Xdr/LkvPDOo4G5aWdOiiMcYXUkjXt2DO99m+i664fZ12XdvGXe12hMNYnDpXHnX948B1bMdRn9d9kN3Pb5xUNt6z+Q8i7mpGAKWD8y7fhy3/m+dp2QVn5f90J2uh8kjtNswOFoWkawkEW/exgi7Xd+fz+fjTenr6fpN05Xnd6PHnp3D0J2u18NxFmvrMDhEV1Ejh1gqTO92fd/3/bk/9+eRm+KHw+FwPB7P53Pf73bffBIY/HggnMmtK1ovpmmtBgNgMGAwAAYDYDAABgMGA2AwAAYDYDBgMAAGA/yT6Pbk0i8GQw1Yzvn72zoYPFsUSU6p81T+cpMYg+cSWHPOVDtPNvhpRx0MngnPWXImCk/8/iVLzo7BixosKhg8OQjLs18wDJ4xk8uZLGL6MuLJ14/Bc66m02b1e9+ni8EzBpGtRuCoIm9bxGIwvF/gnJ8swzAYKtlIKN9cGoNhxhgsGYOhXlzy+3ovYTDMsIj1952oYzDUDQbDlgyOiUMlqNjgJFkch6FWg6PlTHkVVGywYjBUH4MZawH15sHRhKEAULHBABgMgMEAGAwYDIDBABgMGAyAwQAYDIDBbyEy4RmDa/Y3qYhREILBteIiIiIojMGVhmARc1dRHgUGV0nK6im5zlsZnczo+Y7BZZKIrClG11lvpyR5OjgCMHhKDDaZMwbHLGqaSVwwuIRNKmqmb2v89fSrMXq+Y3AZnTTnnHXONNizenIMxuBCUdjN5u2TEbOYqXCtFoNrxbKIiPMgMLjasK+i9EfC4JodphQDgwGDATAYAIMBMBgw+FdLaTeluArqNdhzfuMIJphCShj88xCcRU1mrYaBf7wSnbm4o26DU1Z3E2VXfjVYFmlQ4fcanDF4PSFYsmqD1W4f731elKZgcK0ruSQ5ZyMErymLyJks4jfffHLmJ64qCJuIsZKDmh1uMaJgMGAwAAYDYDBgMAAGL73cTuzhYXC9/iYVaXLXEzZhcDQRVRXml2NwnQK7qHlK1MRhcJ0kFUsxxpiUkiIMrhAXHVdx0QnCGFylwXY3WOmZh8E1psEYjMFkEYDBiwVhER9XckbfUgyuM41QSym50Tp6te+oeEvO9k40TJXphauNMSpyz/Uw+OkTYoLsmiOMqkjJ1t7NVfakRGnPipfa5smt6G9kg9WV+LvWF3M7M00mhsFQH+k2GSR6yZU2BsOMBqcYSh84YTAQgwHIg2EDuKi5sxcB1QZhE1EtPKsUg2FGhV1F7hWEGAw1OkxdBAAGAwYDYDAABgMG8wgAgwEwGACDAYMBMBgAg1cPreIxuGp/LedMUwoMrhbLQl8VDK44BIuYu2bjUWBwlSQRT8lEeRQYXG0MTsRgDK49D87kwRhcaxC2nHN29tMwuFqFk+MvBgNgMGAwAAYDYDD8dBUZWUNicMX+uqqyD4LB1QqsWUQyAx8xuFaBRc1NmVmKwXXiWT3F5JoZWorBNYZgE0sxxGRiBGEMrtTgEAIGY3DNMTgSgzG4VlJWSymZcsMJgysNwlnUVAjBGFxvHiGCwBhcscLJ3elVgcFVS8wjwGDAYGgvPbEaK4YwGEIIISTNIiL1OYzBEMKtZMhq7KSFwRDCrWQoeYV9iDAYxhDsKcboKhGDoUKDxww4ptUcV0c3TxgMvzB4VTH45x2aMRhCCMGyelpRP86URX92mQqDIYQQ0n0vYiV3Pzyr2Y92RiYaHBOH880pvKb94JRFNcvbYnAyEREufTeVCrvZeqJS1Cz5R5cBPyZ+r6qmNZ7gwF+sWdPbTPbDCPkx6fuQW9rPTQFY+oOaYnAS9Xi7rcWDhmWZYrCLphhCiE7jDajTYLsbPMf+d6TVHRQ1OKYxBsc0RwyOrnKL+QX+GZuAGBxuw6jiPL2PomXRQvuUMYmIiLL83LrBwUXN3efoP2ei5l5m1yNJrTWwUNjg6Fnm6QF6qzhJVuBjiSrmKbmyg7J5g0NMNs+R3D3lLrFmvG8CzrP+hFUbHObqhf8wWIsYXOx/Qf0Gz0MULZVFxDT+amAwBs+JinpyK7Hrcd9CMc5hMHg+kopqoU53j30N+p9j8IwKW7FOd9Gy1NkTASo2OISYSh2jRVe5nYgDBlcJNRaLPXn3hMFQLUlyfk8NAgbDHBFYs0jOEYOhUoMlq0pOGAz1xmAlBkO9uOSc31JRhcEwz1LO3tRfG4OhbjAYMBgAgwEwGDAYAIMBMBgAg1cHlZ0YXDPJ6BmOwTULLCKqkg2FMbhSgc3dTQWFMbhGTCzFGJMrTdswuMZF3C0Dpu09Bldr8HhDmnYrGFy9wSTCGFyjweIxjlkEDYMwuMaVXL53MGQlh8FVBmF99GwjicDgGrmNLUZgDK42Crup0rMNg2t2mMIeDAbAYMBgAAwGwGAADAYMBsBgAAwGDAbYosG0QYCaDY6uDbdBiMndqcZp2eCkWVSl0brtaCIi9xtC0KDBSUXd3du8epBURM2UUeLNGhxvbRBikxcYo4l6Ssm5GtSswemeAccWO3kkUX98n5jSqsFjitjkHVyX25WK6Cpkwo0abO0aHE0s3XYkMLj9GNxeFoHBW1jJqXiKIcTkDS52/sgiBIPbNDj4uFpP3mJX0STCSq51g6OJmplpi/3soomas5s2y7NOPnXu8osG306t7hljcwqLqioCz/Gkp/aDebkuIplZq408omuzn+fqfu2mHn4WqK5suTQtppQovXv7iiOPy6lJ6Rr1wTA9dy1TuBf1XpygE4IwBsNEf7XUCug+o2Faf3AMhmlLhLFuT0VTMYOjT9jTwmCYlLqKmBc6CYi3TYhIDIYZdw/G1LVIVeIfs8rIg2Eegx8//CUOLMeA7j7pYAyDYZJz96tXk3LX/8ZvM3un5NQYDNNi8M3gVMLgV+amYzAsnkWE8ELTBgxeryVrPqt/3JBc/H4ZBq92tZ/ziiuKSu6mtW5wNN1iaY3nLHnFhfUFTzQaNzhaznl7VySiZlXJ6/10C54qt26w5JxzwuAVOryKllwfFbzKLRocPG/yt6fFPNglZ9vem4wui6eYGFzqXW6z8x5dbVsxGACDAYMBMBgAgwEwGDAYAIMBMBgwmEcAGAyAwQAYDBj8H6iMgooNjuP9feYJQ50GR8uiqrLFynJowODbCBQ3RWGo0eD7QOHU4rRk2IDBdhsFyCA1qNLgqPepSIzEhioNfjQRxGCoPQa3OKsTms+DnTwYqjY4iVhKceKEuudETkhgFoPHvoQ+cUroM31dOeZbjphSo4/++zM5l+mTmp8JLMKQ7cX8HcOHx60YHEJyU/OCtiUR84nTasrEIPfNxv9H+GhR4blq01w0FZo+NjkGbbaT3m3alTX5CzhTffA4QS9Mm/1cJgaZbTWHiZbHiYMmDda5zG/wAhIlUUspuckmD2juG/xtbu9/zCeRp5iWcegxeGeRXwAMbsLgqLcNugV+x+7H5DHZJs8Y70OQySJeVDiLLFMz/xhAudVT8pR1nJyVWcm9tJwytUU2tB6lShuNwSGaiJpKiyF41rvKS10ejbrtPHhUWNoUeBu37Te+FxFWMzkLg1/6FTXOtDG4WoXHQg+mW2FwtQpvui4CgwEwGACDATAYMBhgRfwfyqMOKxcDPjAAAAAASUVORK5CYII=";

function applyProgressVisual(percent) {
  const safePercent = Math.max(0, Math.min(100, percent));

  // ── Barra no topo ─────────────────────────
  const topBar = document.getElementById('top-progress-bar');
  if (topBar) topBar.style.width = safePercent + '%';

  // ── Logo líquida no overlay ──────────────
  const overlayLiquidFill = document.getElementById('overlay-liquid-fill');
  if (overlayLiquidFill) {
    if (overlayLiquidFill.dataset.textureApplied !== '1') {
      overlayLiquidFill.style.backgroundImage = `url('${WATER_TEXTURE_DATA_URI}')`;
      overlayLiquidFill.dataset.textureApplied = '1';
    }
    // Teste: escala visual linear de 0..100 para 0..120 para compensar a base da onda.
    let visiblePercent = (safePercent / 100) * PROGRESS_VISUAL_FILL_MAX;
    visiblePercent = Math.max(2, Math.min(PROGRESS_VISUAL_FILL_MAX, visiblePercent));
    overlayLiquidFill.style.height = `${visiblePercent}%`;
    overlayLiquidFill.style.backgroundPositionY = '0px';
  }

  // ── Percentual no overlay ─────────────────
  const overlayPercent = document.getElementById('overlay-percent');
  if (overlayPercent) overlayPercent.textContent = Math.round(safePercent) + '%';

  // ── Status contextual ─────────────────────
  const overlayStatus = document.getElementById('overlay-status');
  if (overlayStatus) {
    if (safePercent < 30) {
      overlayStatus.textContent = '🔓 Login realizado...';
    } else if (safePercent < 60) {
      overlayStatus.textContent = '📚 Extraindo dados...';
    } else if (safePercent < 90) {
      overlayStatus.textContent = '⚙️ Processando...';
    } else {
      overlayStatus.textContent = '✅ Finalizando...';
    }
  }
}

function ensureProgressSmoothingLoop() {
  if (__progressRafId) return;

  const tick = (now) => {
    const dtMs = __progressLastFrameTs ? (now - __progressLastFrameTs) : 16.67;
    __progressLastFrameTs = now;
    const dtSec = Math.max(0.001, dtMs / 1000);

    const delta = __progressTargetPercent - __progressRenderPercent;
    if (Math.abs(delta) < 0.08) {
      __progressRenderPercent = __progressTargetPercent;
      applyProgressVisual(__progressRenderPercent);
      __progressRafId = null;
      __progressLastFrameTs = 0;
      return;
    }

    // Ajuste fino temporal: suaviza pulos de 10 em 10 usando velocidade por segundo
    const absDelta = Math.abs(delta);
    const desiredRate = Math.min(PROGRESS_MAX_RATE, Math.max(PROGRESS_MIN_RATE, absDelta * 8));
    const step = Math.min(absDelta, desiredRate * dtSec);
    __progressRenderPercent += Math.sign(delta) * step;

    applyProgressVisual(__progressRenderPercent);
    __progressRafId = requestAnimationFrame(tick);
  };

  __progressRafId = requestAnimationFrame(tick);
}

function updateProgressBar(percent) {
  if (__progressFinalizing) return; // evita regressão após finalizar
  __progressTargetPercent = Math.max(0, Math.min(100, percent));
  ensureProgressSmoothingLoop();
}

function setProgressImmediately(percent) {
  const safePercent = Math.max(0, Math.min(100, percent));
  __progressTargetPercent = safePercent;
  __progressRenderPercent = safePercent;
  if (__progressRafId) {
    cancelAnimationFrame(__progressRafId);
    __progressRafId = null;
  }
  __progressLastFrameTs = 0;
  applyProgressVisual(safePercent);
}

function startProgressBarAnimation(estimatedMs = 35000) {
  __progressStartTime = Date.now();
  __progressEstimatedTotal = estimatedMs;
  __progressFinalizing = false;

  // Reinicia renderização visual do progresso no início da consulta
  __progressTargetPercent = 0;
  __progressRenderPercent = 0;
  if (__progressRafId) {
    cancelAnimationFrame(__progressRafId);
    __progressRafId = null;
  }
  __progressLastFrameTs = 0;
  applyProgressVisual(0);

  // Para animação anterior se houver
  if (__progressBarInterval) clearInterval(__progressBarInterval);

  // Animar a barra usando uma curva suave (easeInOutCubic modificada)
  __progressBarInterval = setInterval(() => {
    const elapsed = Date.now() - __progressStartTime;
    const ratio = Math.min(elapsed / __progressEstimatedTotal, 0.95); // Máx 95% até finish

    // Curva suave que começa rápida e desacelera
    const easeProgress = ratio < 0.5
      ? 2 * ratio * ratio
      : 1 - Math.pow(-2 * ratio + 2, 2) / 2;

    updateProgressBar(easeProgress * 100);
  }, 100);
}

function finishProgressBar() {
  __progressFinalizing = true;

  if (__progressBarInterval) clearInterval(__progressBarInterval);
  __progressBarInterval = null;

  // Finalização imediata para evitar atrasar o fechamento do overlay
  __progressTargetPercent = 100;
  __progressRenderPercent = 100;
  if (__progressRafId) {
    cancelAnimationFrame(__progressRafId);
    __progressRafId = null;
  }
  __progressLastFrameTs = 0;
  applyProgressVisual(100);

  // Esconde overlay e barra no topo após uma pausa para visualizar 100%
  setTimeout(() => {
    const overlay = document.getElementById('loading-overlay');
    if (overlay) overlay.style.display = 'none';
    const topBar = document.getElementById('top-progress-bar');
    if (topBar) topBar.style.width = '0%';
    __progressFinalizing = false;
  }, 900);
}

// ── Polling Real de Progresso (backend) ──────────────────────────────
function startPollingProgress(clientId) {
  if (!clientId) {
    console.warn(`[PROGRESS] clientId vazio, polling não iniciado`);
    return;
  }
  __currentClientId = clientId;
  console.log(`[PROGRESS] Iniciando polling com clientId: ${clientId}`);

  // Para polling anterior se houver
  if (__progressPollInterval) clearInterval(__progressPollInterval);

  // Polling a cada 500ms para valores REAIS do backend
  __progressPollInterval = setInterval(async () => {
    try {
      const pollController = new AbortController();
      const pollTimeout = setTimeout(() => pollController.abort(), 5000);
      const url = `${API_BASE}/api/scraper-progress?clientId=${clientId}`;
      console.log(`[PROGRESS] Polling: ${url}`);
      const response = await fetch(url, {
        method: 'GET',
        signal: pollController.signal
      });
      clearTimeout(pollTimeout);

      if (response.ok) {
        const data = await response.json();
        console.log(`[PROGRESS] ${data.progress}%`);
        updateProgressBar(data.progress);

        // Continua polling até hideQueueDisplay() parar (quando fetch completa)
      } else {
        console.warn(`[PROGRESS] HTTP ${response.status}`);
      }
    } catch (e) {
      console.warn(`[PROGRESS] erro de polling:`, e.message);
      // Continua tentando
    }
  }, 500);  // 500ms para ser responsivo
}

function stopPollingProgress() {
  if (__progressPollInterval) {
    clearInterval(__progressPollInterval);
    __progressPollInterval = null;
  }
}

// ── Fim animação de barra ────────────────────────────────────────────┘

function updateQueueDisplay(position, avgTimeMs) {
  position = Number.isSafeInteger(position) ? position : -1;
  avgTimeMs = Number.isFinite(avgTimeMs) && avgTimeMs > 0 ? avgTimeMs : 60000;
  let el = document.getElementById('queue-status-display');
  const container = document.getElementById('queue-status-container');
  if (!container) return; // Container não existe, não fazer nada

  if (!el) {
    el = document.createElement('div');
    el.id = 'queue-status-display';
    el.style.cssText = 'padding:14px 16px;background:rgba(255,255,255,0.15);border:2px solid rgba(255,255,255,0.3);border-radius:8px;font-size:0.95em;color:white;display:flex;align-items:center;gap:10px;position:relative;z-index:1001;font-weight:500;backdrop-filter:blur(4px); margin: 0px 15px';
    container.appendChild(el);
  }
  el.style.display = 'flex';

  const avgSec = Math.round((avgTimeMs || 60000) / 1000);

  if (position === -1) {
    el.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="white" viewBox="0 0 24 24"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>
            <span><b>Conectando à fila...</b></span>`;
  } else if (position <= 1) {
    el.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="white" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>
            <span><b>Sua consulta está sendo processada agora...</b><br><span style="color:rgba(255,255,255,0.8);font-size:0.88em">~${avgSec}s por consulta</span></span>`;
  } else {
    const waitSec = avgSec * position;
    const waitMin = Math.floor(waitSec / 60);
    const waitRemSec = waitSec % 60;
    const tempoStr = waitMin > 0 ? `~${waitMin}min ${waitRemSec}s` : `~${waitSec}s`;

    el.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="white" viewBox="0 0 24 24"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>
            <span>
                <b>Posição na fila: ${position}º</b><br>
                <span style="font-size:0.88em;color:rgba(255,255,255,0.8)">Tempo estimado: ${tempoStr}</span>
            </span>`;
  }
}

function hideQueueDisplay() {
  const el = document.getElementById('queue-status-display');
  if (el) el.style.display = 'none';

  // Para polling de progresso e finaliza a barra
  stopPollingProgress();
  finishProgressBar();
}
// ── Fim fila de espera ───────────────────────────────────────────────────

function startScrapeCounter() {
  if (__scrapeCounterInterval) return; // já rodando
  // se havia um contador de tempo desde a última atualização, pare-o
  stopElapsedSinceUpdate();
  __scrapeCounterStartTime = Date.now();

  // Novo ciclo: reinicia progresso instantaneamente (sem suavizar descida 100 -> 0)
  setProgressImmediately(0);

  console.log(`[SCRAPE] startScrapeCounter - __currentClientId: ${__currentClientId}`);

  // Inicia polling REAL de progresso (backend)
  startPollingProgress(__currentClientId);

  const form = document.getElementById('sigaa-form') || __loginFormState?.form;
  if (!form) return;
  let el = form.querySelector('#scrape-timer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'scrape-timer';
    el.style.cssText = 'margin-top:8px;color:#555;font-size:0.95em;display:none;'; // hidden
    form.appendChild(el);
  }
  el.style.opacity = '1';
  el.textContent = 'Consultando... 0s';
  __scrapeCounterInterval = setInterval(() => {
    const seconds = Math.floor((Date.now() - __scrapeCounterStartTime) / 1000) + 1;
    el.textContent = `Consultando... ${seconds}s`;
  }, 1000);
}

function stopScrapeCounter(success = true, durationSec = null) {
  if (__scrapeCounterInterval) {
    clearInterval(__scrapeCounterInterval);
    __scrapeCounterInterval = null;
  }
  const el = (document.getElementById('sigaa-form') || __loginFormState?.form)?.querySelector('#scrape-timer');
  if (!el) return;
  if (success) {
    const duration = durationSec || Math.max(1, Math.floor((Date.now() - (__scrapeCounterStartTime || Date.now())) / 1000));
    // Em vez de mostrar duração fixa, guarda o timestamp de atualização e inicia contador "há X"
    const updatedAt = Date.now();
    el.classList.remove('scrape-error');
    el.classList.add('scrape-success');
    // Registra o momento da atualização e inicia contador que mostra 'Atualizado há X'
    startElapsedSinceUpdate(updatedAt);
    // adicionar atributo title com duração da operação
    el.title = `Atualizado (duração do scraping: ${duration}s)`;
  } else {
    el.textContent = 'Erro ao atualizar informações';
    el.classList.add('scrape-error');
    // Remove mensagem de erro após alguns segundos
    setTimeout(() => { try { if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { } }, 4000);
  }
}


function saveSessionInfo(session) {
  const info = { cookie: true, user: session.user, expiresAt: session.expiresAt };
  localStorage.setItem('sigaa_session_info', JSON.stringify(info));
  for (const storage of [localStorage, sessionStorage]) {
    storage.removeItem('sigaa_token');
    storage.removeItem('sigaa_token_info');
  }
  startTokenTimer();
}
function getTokenInfo() {
  try { return JSON.parse(localStorage.getItem('sigaa_session_info')); }
  catch { return null; }
}
function clearStoredTokenInfo() {
  localStorage.removeItem('sigaa_session_info');
  for (const storage of [localStorage, sessionStorage]) {
    storage.removeItem('sigaa_token');
    storage.removeItem('sigaa_token_info');
  }
}

function ensureTokenStatusElement() {
  let el = document.getElementById('token-status');
  if (!el) {
    const form = document.getElementById('sigaa-form');
    el = document.createElement('div');
    el.id = 'token-status';
    el.className = 'token-status';
    if (form) {
      form.appendChild(el);
    } else {
      document.body.appendChild(el);
    }
  }
  return el;
}

function formatTimeRemaining(ms) {
  if (ms <= 0) return 'expirado';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function updateTokenStatusUI() {
  const info = getTokenInfo();
  const el = ensureTokenStatusElement();
  if (!info || !info.cookie) {
    el.textContent = 'Sem sessão ativa';
    return;
  }

  if (!info.expiresAt) {
    el.textContent = 'Sessão ativa';
    return;
  }

  const now = Date.now();
  const remaining = info.expiresAt - now;
  if (remaining <= 0) {
    el.textContent = 'Sessão expirada';
    // opcional: remover token expirado automaticamente
    // clearStoredTokenInfo();
    // stopTokenTimer();
    return;
  }

  el.textContent = `Sessão válida por: ${formatTimeRemaining(remaining)}`;
}

function startTokenTimer() {
  stopTokenTimer();
  updateTokenStatusUI();
  // Atualiza a cada 1s para contagem regressiva; pode ser aumentado
  __tokenTimerId = setInterval(() => {
    const info = getTokenInfo();
    if (!info || !info.expiresAt) {
      updateTokenStatusUI();
      return;
    }
    const remaining = info.expiresAt - Date.now();
    if (remaining <= 0) {
      updateTokenStatusUI();
      stopTokenTimer();
      // notifica o usuário visualmente
      const el = ensureTokenStatusElement();
      el.textContent = 'Sessão expirada — faça login novamente';
      return;
    }
    updateTokenStatusUI();
  }, 1000);
}

function stopTokenTimer() {
  if (__tokenTimerId) {
    clearInterval(__tokenTimerId);
    __tokenTimerId = null;
  }
}

// ---------------------- End token helpers ----------------------
// Função para mostrar modal de notificações acadêmicas pendentes
function showAcademicNotificationsModal(data) {
  const modal = document.getElementById('modal-academic-notifications');
  if (modal) {
    modal.style.display = 'flex';

    // Fechar modal ao clicar fora dele
    modal.addEventListener('click', function (e) {
      if (e.target === modal) {
        modal.style.display = 'none';
      }
    });

    console.log('[Modal] Notificações acadêmicas pendentes exibidas');
    console.log('Instruções:', data.instructions);
    console.log('SIGAA URL:', data.sigaaUrl);
  }
}

// ───────────────────────────────────────────────────────────────────────────
// NOVO CALENDÁRIO DA ABA CALENDÁRIO (RESPONSIVO E COM FORMATO GOOGLE AGENDA)
// ───────────────────────────────────────────────────────────────────────────
function initTabCalendar() {
  const prevBtn = document.getElementById('tab-calendar-prev');
  const nextBtn = document.getElementById('tab-calendar-next');
  const todayBtn = document.getElementById('tab-calendar-today-btn');
  if (prevBtn && prevBtn.dataset.bound !== '1') {
    prevBtn.dataset.bound = '1';
    prevBtn.addEventListener('click', () => {
      tabCalendarCurrentDate = new Date(tabCalendarCurrentDate.getFullYear(), tabCalendarCurrentDate.getMonth() - 1, 1);
      tabCalendarSelectedDate = new Date(tabCalendarCurrentDate.getFullYear(), tabCalendarCurrentDate.getMonth(), 1);
      renderTabCalendar();
    });
  }
  if (nextBtn && nextBtn.dataset.bound !== '1') {
    nextBtn.dataset.bound = '1';
    nextBtn.addEventListener('click', () => {
      tabCalendarCurrentDate = new Date(tabCalendarCurrentDate.getFullYear(), tabCalendarCurrentDate.getMonth() + 1, 1);
      tabCalendarSelectedDate = new Date(tabCalendarCurrentDate.getFullYear(), tabCalendarCurrentDate.getMonth(), 1);
      renderTabCalendar();
    });
  }
  if (todayBtn && todayBtn.dataset.bound !== '1') {
    todayBtn.dataset.bound = '1';
    todayBtn.addEventListener('click', () => {
      tabCalendarCurrentDate = new Date();
      tabCalendarSelectedDate = new Date();
      renderTabCalendar();
    });
  }
}

function parseSchoolEventDate(dateStr) {
  if (!dateStr) return null;
  const match = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return new Date(parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10));
  }
  return null;
}

function createAgendaCard(evt) {
  const card = document.createElement('div');
  card.className = `tab-agenda-card type-${evt.type}`;
  if (evt.isTask && evt.concluida) {
    card.classList.add('is-completed');
  }
  const border = document.createElement('div');
  border.className = 'tab-agenda-card-border';
  card.appendChild(border);
  const content = document.createElement('div');
  content.className = 'tab-agenda-card-content';
  const title = document.createElement('div');
  title.className = 'tab-agenda-card-title';
  title.textContent = evt.title;
  content.appendChild(title);
  if (evt.manual) {
    const source = document.createElement('span');
    source.className = 'exam-source-label';
    source.textContent = evt.other ? '⚠ Informada por outro estudante' : 'Cadastrada por você';
    source.title = evt.other ? 'Data compartilhada por um colega. Confirme com o professor.' : 'Prova manual da sua turma';
    content.appendChild(source);
    if (!evt.other && evt.id && examSession()) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'exam-remove-btn';
      remove.textContent = 'Remover prova';
      remove.addEventListener('click', async () => {
        if (!confirm('Remover esta prova da turma?')) return;
        remove.disabled = true;
        try {
          const response = await fetchApi(`/api/calendario/eventos?curso=${obterCursoDoPerfil()}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ acao: 'remover', provaId: evt.id }), signal: AbortSignal.timeout(15000)
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Não foi possível remover a prova.');
          invalidateCalendarEvents();
          await fetchCalendarEvents(obterCursoDoPerfil());
          renderTabCalendar();
          renderResponsibleCalendar();
        } catch (error) {
          alert(error.message);
          remove.disabled = false;
        }
      });
      content.appendChild(remove);
    }
  }
  if (evt.subtitle) {
    const subtitle = document.createElement('div');
    subtitle.className = 'tab-agenda-card-subtitle';
    subtitle.textContent = evt.subtitle;
    content.appendChild(subtitle);
  }
  if (evt.isTask) {
    const badgeContainer = document.createElement('div');
    badgeContainer.className = 'tab-agenda-card-badge-row';

    let badgeHtml = '';
    if (evt.concluida) {
      badgeHtml = `<span class="badge-entrega badge-concluida"><span class="material-icons badge-icon">check_circle</span>Entregue</span>`;
    } else {
      badgeHtml = `<span class="badge-entrega badge-pendente"><span class="material-icons badge-icon">pending_actions</span>Pendente</span>`;
    }
    badgeContainer.innerHTML = badgeHtml;
    content.appendChild(badgeContainer);
  }
  card.appendChild(content);
  return card;
}

function renderTabCalendarGridSelection() {
  const grid = document.getElementById('tab-calendar-grid');
  if (!grid) return;

  const cells = grid.querySelectorAll('.tab-calendar-day');
  cells.forEach(cell => {
    const cellTime = parseInt(cell.dataset.time, 10);
    const date = new Date(cellTime);
    const isSelected = date.getDate() === tabCalendarSelectedDate.getDate() && date.getMonth() === tabCalendarSelectedDate.getMonth() && date.getFullYear() === tabCalendarSelectedDate.getFullYear();

    if (isSelected) {
      cell.classList.add('is-selected');
    } else {
      cell.classList.remove('is-selected');
    }
  });
}

function renderTabCalendarAgenda() {
  const agendaList = document.getElementById('tab-agenda-events-list');
  const agendaTitle = document.getElementById('tab-agenda-date-title');
  if (!agendaList || !agendaTitle) return;
  const selectedDate = tabCalendarSelectedDate;
  const options = { weekday: 'long', day: 'numeric', month: 'long' };
  const formattedDate = selectedDate.toLocaleDateString('pt-BR', options);
  agendaTitle.textContent = formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1);
  agendaList.innerHTML = '';
  const year = selectedDate.getFullYear();
  const month = String(selectedDate.getMonth() + 1).padStart(2, '0');
  const day = String(selectedDate.getDate()).padStart(2, '0');
  const dateStr = `${year}-${month}-${day}`;
  // Get events for the selected date
  const daySchoolEvents = (cachedCalendarEvents || []).filter(e => e.data === dateStr);
  const dayTasks = (atividadesGlobais || []).filter(a => {
    const aDate = parseAtividadeDate(a.data);
    if (!aDate) return false;
    return aDate.getDate() === selectedDate.getDate() && aDate.getMonth() === selectedDate.getMonth() && aDate.getFullYear() === selectedDate.getFullYear();
  });
  const selectedDayEvents = [
    ...daySchoolEvents.map(e => ({ id: e.id, type: e.tipo || 'outros', title: e.titulo, subtitle: e.disciplina || 'Calendário Letivo', manual: e.manual, other: e.porOutroUsuario, isTask: false })),
    ...dayTasks.map(t => ({
      type: 'entrega',
      title: t.descricao,
      subtitle: t.disciplina,
      isTask: !!t.entregaMarcada,
      concluida: t.concluida
    }))
  ];
  if (selectedDayEvents.length > 0) {
    selectedDayEvents.forEach(evt => {
      const card = createAgendaCard(evt);
      agendaList.appendChild(card);
    });
  } else {
    const emptyMsg = document.createElement('div');
    emptyMsg.className = 'tab-agenda-empty';
    emptyMsg.textContent = 'Nenhuma atividade ou evento para este dia.';
    agendaList.appendChild(emptyMsg);
  }
  // Section title for upcoming events
  const upcomingHeader = document.createElement('h5');
  upcomingHeader.className = 'tab-agenda-section-title';
  upcomingHeader.textContent = 'Próximas Atividades';
  agendaList.appendChild(upcomingHeader);
  // Get all tasks and school events that occur after the selected date, sorted chronologically
  const upcomingTasks = (atividadesGlobais || []).filter(a => {
    const aDate = parseAtividadeDate(a.data);
    if (!aDate) return false;
    const compareDate = new Date(selectedDate);
    compareDate.setHours(0, 0, 0, 0);
    const taskCompareDate = new Date(aDate);
    taskCompareDate.setHours(0, 0, 0, 0);
    return taskCompareDate.getTime() > compareDate.getTime();
  }).map(t => {
    const aDate = parseAtividadeDate(t.data);
    return {
      date: aDate,
      type: 'entrega',
      title: t.descricao,
      subtitle: t.disciplina,
      isTask: !!t.entregaMarcada,
      concluida: t.concluida
    };
  });
  const upcomingSchoolEvents = (cachedCalendarEvents || []).filter(e => {
    const eDate = parseSchoolEventDate(e.data);
    if (!eDate) return false;
    const compareDate = new Date(selectedDate);
    compareDate.setHours(0, 0, 0, 0);
    const eventCompareDate = new Date(eDate);
    eventCompareDate.setHours(0, 0, 0, 0);
    return eventCompareDate.getTime() > compareDate.getTime();
  }).map(e => {
    const eDate = parseSchoolEventDate(e.data);
    return {
      date: eDate,
      id: e.id,
      type: e.tipo || 'outros',
      title: e.titulo,
      subtitle: e.disciplina || 'Calendário Letivo',
      manual: e.manual, other: e.porOutroUsuario,
      isTask: false
    };
  });
  const allUpcoming = [...upcomingTasks, ...upcomingSchoolEvents];
  allUpcoming.sort((a, b) => a.date.getTime() - b.date.getTime());
  // Show up to 10 upcoming events
  const slicedUpcoming = allUpcoming.slice(0, 10);
  if (slicedUpcoming.length > 0) {
    let lastDateHeader = '';
    slicedUpcoming.forEach(evt => {
      const dayName = evt.date.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' });
      const currentHeader = dayName.charAt(0).toUpperCase() + dayName.slice(1);

      if (currentHeader !== lastDateHeader) {
        const dateHeader = document.createElement('div');
        dateHeader.className = 'tab-agenda-upcoming-date';
        dateHeader.textContent = currentHeader;
        agendaList.appendChild(dateHeader);
        lastDateHeader = currentHeader;
      }
      const card = createAgendaCard(evt);
      agendaList.appendChild(card);
    });
  } else {
    const emptyMsg = document.createElement('div');
    emptyMsg.className = 'tab-agenda-empty';
    emptyMsg.style.fontSize = '12px';
    emptyMsg.textContent = 'Nenhuma atividade futura encontrada.';
    agendaList.appendChild(emptyMsg);
  }
}

function renderTabCalendar() {
  const container = document.querySelector('.tab-calendar-container');
  const grid = document.getElementById('tab-calendar-grid');
  const title = document.getElementById('tab-calendar-title');
  if (!container || !grid || !title) return;

  initTabCalendar();
  populateExamSubjects();
  initExamForm();

  const now = tabCalendarCurrentDate;
  const monthLabel = now.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  title.textContent = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);
  grid.innerHTML = '';
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

  const firstVisible = new Date(monthStart);
  firstVisible.setDate(monthStart.getDate() - monthStart.getDay());
  const totalDaysToRender = Math.ceil((monthStart.getDay() + monthEnd.getDate()) / 7) * 7;
  const days = [];
  const current = new Date(firstVisible);
  for (let i = 0; i < totalDaysToRender; i++) {
    days.push(new Date(current));
    current.setDate(current.getDate() + 1);
  }
  const curso = obterCursoDoPerfil();
  if (cachedCalendarEvents === null || lastFetchedCurso !== curso) {
    fetchCalendarEvents(curso).then(events => {
      if (events) {
        renderTabCalendar();
      }
    });
  }
  const today = new Date();
  days.forEach((date) => {
    const cell = document.createElement('div');
    cell.className = 'tab-calendar-day';
    cell.dataset.time = String(date.getTime());
    const isSameMonth = date.getMonth() === now.getMonth();
    const isToday = date.getDate() === today.getDate() && date.getMonth() === today.getMonth() && date.getFullYear() === today.getFullYear();
    const isSelected = date.getDate() === tabCalendarSelectedDate.getDate() && date.getMonth() === tabCalendarSelectedDate.getMonth() && date.getFullYear() === tabCalendarSelectedDate.getFullYear();
    if (isToday) {
      cell.classList.add('is-today');
    }
    if (isSelected) {
      cell.classList.add('is-selected');
    }
    if (!isSameMonth) {
      cell.classList.add('is-muted');
    }
    const numberSpan = document.createElement('span');
    numberSpan.className = 'tab-calendar-day-number';
    numberSpan.textContent = String(date.getDate()).padStart(2, '0');
    cell.appendChild(numberSpan);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    // School calendar events
    const daySchoolEvents = (cachedCalendarEvents || []).filter(e => e.data === dateStr);
    // Academic tasks
    const dayTasks = (atividadesGlobais || []).filter(a => {
      const aDate = parseAtividadeDate(a.data);
      if (!aDate) return false;
      return aDate.getDate() === date.getDate() && aDate.getMonth() === date.getMonth() && aDate.getFullYear() === date.getFullYear();
    });
    const allEvents = [
      ...daySchoolEvents.map(e => ({ type: e.tipo || 'outros', title: e.titulo })),
      ...dayTasks.map(t => ({ type: 'entrega', title: t.descricao }))
    ];
    if (allEvents.length > 0) {
      cell.classList.add('has-events');

      const dotsContainer = document.createElement('div');
      dotsContainer.className = 'tab-calendar-dots';

      allEvents.slice(0, 3).forEach(evt => {
        const dot = document.createElement('span');
        dot.className = `tab-calendar-dot dot-${evt.type}`;
        dotsContainer.appendChild(dot);
      });

      cell.appendChild(dotsContainer);
      const preview = document.createElement('div');
      preview.className = 'calendar-day-preview';
      allEvents.slice(0, 1).forEach(event => {
        const label = document.createElement('span');
        label.textContent = event.title;
        label.title = event.title;
        preview.appendChild(label);
      });
      if (allEvents.length > 1) {
        const more = document.createElement('span');
        more.className = 'calendar-day-more';
        more.textContent = `+${allEvents.length - 1} ${allEvents.length === 2 ? 'evento' : 'eventos'}`;
        preview.appendChild(more);
      }
      cell.appendChild(preview);
    }
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    cell.setAttribute('aria-label', `${date.toLocaleDateString('pt-BR')}, ${allEvents.length} eventos`);
    cell.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); cell.click(); }
    });
    cell.addEventListener('click', () => {
      tabCalendarSelectedDate = new Date(date);
      renderTabCalendarGridSelection();
      renderTabCalendarAgenda();
    });
    grid.appendChild(cell);
  });
  renderTabCalendarAgenda();
}

function obterDisciplinasUnicas() {
  const disciplinas = new Set();
  if (Array.isArray(notasGlobais)) {
    notasGlobais.forEach(item => {
      if (item.disciplina) disciplinas.add(item.disciplina.split(' - ')[0].trim());
    });
  }
  if (Array.isArray(frequenciasGlobais)) {
    frequenciasGlobais.forEach(item => {
      if (item.disciplina) disciplinas.add(item.disciplina.split(' - ')[0].trim());
    });
  }
  if (Array.isArray(atividadesGlobais)) {
    atividadesGlobais.forEach(item => {
      if (item.disciplina) disciplinas.add(item.disciplina.split(' - ')[0].trim());
    });
  }
  return Array.from(disciplinas).sort();
}

function populateExamSubjects() {
  const select = document.getElementById('exam-subject');
  if (!select) return;
  const selected = select.value;
  select.innerHTML = '<option value="">Selecione uma matéria</option>';
  const subjects = examSession() ? verifiedExamClasses : [];
  [...subjects].sort((a, b) => a.disciplina.localeCompare(b.disciplina, 'pt-BR')).forEach(subject => {
    const opt = document.createElement('option');
    opt.value = subject.id;
    opt.textContent = `${subject.disciplina} · Turma ${subject.turma} · ${subject.semestre} (${subject.provasCadastradas}/6)`;
    opt.disabled = subject.provasCadastradas >= 6;
    select.appendChild(opt);
  });
  if (subjects.some(subject => subject.id === selected && subject.provasCadastradas < 6)) select.value = selected;
  select.disabled = !subjects.length;
  if (!subjects.length) select.options[0].textContent = calendarEventsState === 'loading' ? 'Carregando suas matérias…' : 'Nenhuma turma confirmada';
  const help = document.getElementById('exam-auth-help');
  if (help) help.textContent = subjects.length ? 'Até 6 provas por turma e semestre. Você pode remover as provas que cadastrou.' :
    calendarEventsState === 'loading' ? 'Consultando as turmas confirmadas da sua conta…' :
    calendarEventsState === 'error' ? 'Não foi possível carregar as matérias. Tente novamente.' :
    !examSession() ? 'Entre na conta selecionada para ver suas matérias e cadastrar provas.' : 'Atualize seus dados no SIGAA para confirmar as matérias deste semestre.';
  const retry = document.getElementById('exam-retry-events');
  if (retry) retry.hidden = calendarEventsState !== 'error';
  const submit = document.querySelector('#add-exam-form button[type="submit"]');
  if (submit) submit.disabled = !subjects.some(c => c.provasCadastradas < 6);

}

function initExamForm() {
  const form = document.getElementById('add-exam-form');
  if (!form || form.dataset.bound === '1') return;
  form.dataset.bound = '1';
  document.getElementById('exam-refresh-access')?.addEventListener('click', executarRefreshHeader);
  document.getElementById('exam-retry-events')?.addEventListener('click', async () => {
    invalidateCalendarEvents();
    await fetchCalendarEvents(obterCursoDoPerfil());
    renderTabCalendar();
  });

  // Triggers do modal de adicionar provas no mobile
  const openBtn = document.getElementById('mobile-add-exam-btn');
  const closeBtn = document.getElementById('close-exam-modal-btn');
  const panel = document.querySelector('.tab-calendar-form-panel');
  const closePanel = () => {
    panel?.classList.remove('open');
    document.body.classList.remove('calendar-dialog-open');
    openBtn?.focus({ preventScroll: true });
  };

  if (openBtn) {
    openBtn.addEventListener('click', () => {
      if (panel) panel.classList.add('open');
      document.body.classList.add('calendar-dialog-open');
      requestAnimationFrame(() => {
        const dialog = panel?.querySelector('.tab-calendar-form-card');
        if (dialog) { dialog.tabIndex = -1; dialog.focus({ preventScroll: true }); }
      });
      fetchCalendarEvents(obterCursoDoPerfil()).then(populateExamSubjects);
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      closePanel();
    });
  }

  if (panel) {
    panel.addEventListener('click', (e) => {
      if (e.target === panel) {
        closePanel();
      }
    });
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel?.classList.contains('open')) closePanel();
    if (event.key === 'Tab' && panel?.classList.contains('open')) {
      const controls = [...panel.querySelectorAll('button:not([disabled]):not([hidden]), input:not([disabled]), select:not([disabled])')].filter(el => el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !controls.includes(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const subject = document.getElementById('exam-subject').value;
    const title = document.getElementById('exam-title').value;
    const date = document.getElementById('exam-date').value;
    const statusDiv = document.getElementById('add-exam-status');

    if (!subject || !title || !date) {
      if (statusDiv) {
        statusDiv.className = 'exam-status-msg status-error';
        statusDiv.textContent = 'Preencha todos os campos!';
      }
      return;
    }

    try {
      const curso = obterCursoDoPerfil();
      const info = examSession();
      if (!info) throw new Error('Entre na conta selecionada para cadastrar provas.');
      const response = await fetchApi(`/api/calendario/eventos?curso=${curso}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          turmaId: subject,
          titulo: title,
          data: date
        })
      });

      const result = await response.json();
      if (response.ok && result.success) {
        if (statusDiv) {
          statusDiv.className = 'exam-status-msg status-success';
          statusDiv.textContent = 'Prova adicionada com sucesso!';
        }
        form.reset();
        invalidateCalendarEvents();
        renderTabCalendar();

        // Fecha o modal no mobile após sucesso
        closePanel();

        setTimeout(() => {
          if (statusDiv.textContent === 'Prova adicionada com sucesso!') {
            statusDiv.textContent = '';
          }
        }, 3000);
      } else {
        console.warn('Erro ao salvar prova no servidor:', result);
        if (statusDiv) {
          statusDiv.className = 'exam-status-msg status-error';
          statusDiv.textContent = result.error || 'Erro ao salvar a prova.';
        }
      }
    } catch (err) {
      console.error('Erro ao adicionar prova:', err);
      if (statusDiv) {
        statusDiv.className = 'exam-status-msg status-error';
        statusDiv.textContent = 'Falha na conexão com o servidor.';
      }
    }
  });
}

function ajustarMaxHeightNovidades() {
  // Mantido por compatibilidade com gatilhos existentes.
  ajustarAlturaNovidades();
}

// Atualiza novidades ao passar mouse em dados institucionais
const dadosDiv = document.getElementById('dados-institucionais');
if (dadosDiv) {
  dadosDiv.addEventListener('mouseenter', ajustarMaxHeightNovidades);
  dadosDiv.addEventListener('mouseleave', ajustarMaxHeightNovidades);
}
// ...existing code...

// Sempre que mostrar/esconder o loading, chame ajustarMaxHeightNovidades()
function showLoading() {
  document.getElementById('loading').style.display = '';
  ajustarMaxHeightNovidades();
}
function hideLoading() {
  document.getElementById('loading').style.display = 'none';
  ajustarMaxHeightNovidades();
}

// Ajusta altura máxima das novidades ao redimensionar ou carregar a página
window.addEventListener('resize', ajustarMaxHeightNovidades);
window.addEventListener('DOMContentLoaded', ajustarMaxHeightNovidades);

// Fun��o para mostrar modal de notifica��es acad�micas pendentes
function showAcademicNotificationsModal(data) {
  const modal = document.getElementById('modal-academic-notifications');
  if (modal) {
    modal.style.display = 'flex';

    // Fechar modal ao clicar fora dele
    modal.addEventListener('click', function (e) {
      if (e.target === modal) {
        modal.style.display = 'none';
      }
    });

    console.log('[Modal] Notifica��es acad�micas pendentes exibidas');
    console.log('Instru��es:', data.instructions);
    console.log('SIGAA URL:', data.sigaaUrl);
  }
}


