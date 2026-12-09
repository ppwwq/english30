// Lazy-mounted right-edge slide drawer: account login/switch, 6-module switcher, paper picker, and collapsible backdrop controls.
import { loadPracticeCatalogue } from './paper-catalogue.mjs';

const BACKDROP_STORAGE_KEY = 'english30-backdrop-v1';
const BACKDROP_NAMES = {
  default: '默认雾蓝',
  'drift-mist': '01 雾蓝慢漂',
  'silk-tide': '02 潮汐丝纹',
  'morning-ribbon': '03 晨潮光带',
  'mint-breathe': '04 冰薄荷呼吸',
  'orbital-halo': '05 旋涡晴环',
  'sunlit-sand': '06 暖砂日光',
  'celadon-rain': '07 青瓷细雨',
  'nordic-aurora': '08 极地清岚',
  'prism-sweep': '09 棱镜微掠',
  'mesh-float': '10 柔云四象',
};

const NAV_GROUPS = [
  {
    id: 'practice',
    label: '专项与原卷练习',
    items: [
      { view: 'listening', label: '听力练习', opts: { mode: 'papers' }, icon: 'listening' },
      { view: 'reading-paper', label: '阅读练习', opts: {}, icon: 'reading' },
      { view: 'writing', label: '写句与复习', opts: {}, icon: 'writing' },
    ],
  },
  {
    id: 'resources',
    label: '资料与个人记录',
    items: [
      { view: 'library', label: '原卷资料库', opts: {}, icon: 'library' },
      { view: 'account', label: '我的答卷', opts: {}, icon: 'account' },
      { view: 'today', label: '训练计划', opts: {}, icon: 'plan' },
    ],
  },
];

function createNavIcon(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const paths = {
    listening: [
      'M4 14v-2a8 8 0 0 1 16 0v2',
      'M4 14a2 2 0 0 0 2 2h1v-5H6a2 2 0 0 0-2 2z',
      'M20 14a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2z',
    ],
    reading: [
      'M2 6.5A2.5 2.5 0 0 1 4.5 4H12v16H4.5A2.5 2.5 0 0 0 2 22z',
      'M22 6.5A2.5 2.5 0 0 0 19.5 4H12v16h7.5a2.5 2.5 0 0 1 2.5 2z',
    ],
    writing: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
    library: ['M4 6h16', 'M4 12h16', 'M4 18h10'],
    account: ['M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M5 20c.8-3.8 3.3-5.8 7-5.8s6.2 2 7 5.8'],
    plan: ['M4 5h16v15H4z', 'M8 3v4', 'M16 3v4', 'M4 10h16'],
  };
  for (const d of paths[kind] || paths.library) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function readBackdropSummary() {
  const def = { name: BACKDROP_NAMES.default, base: '#E8EFF6', a: '#00A3D9', b: '#0B3D91' };
  try {
    const raw = localStorage.getItem(BACKDROP_STORAGE_KEY);
    if (!raw) return def;
    const saved = JSON.parse(raw);
    const id = typeof saved?.preset === 'string' && BACKDROP_NAMES[saved.preset] ? saved.preset : 'default';
    return {
      name: BACKDROP_NAMES[id],
      base: typeof saved?.base === 'string' ? saved.base : def.base,
      a: typeof saved?.a === 'string' ? saved.a : def.a,
      b: typeof saved?.b === 'string' ? saved.b : def.b,
    };
  } catch {
    return def;
  }
}

function accountSummaryText(state) {
  if (!state?.user) return '学习记录仅存本机';
  if (state.expired) return '会话已过期，请重登';
  if (state.conflict) return '云端记录有冲突待处理';
  if (state.pending > 0) return `待上传 ${state.pending} 次保存`;
  if (state.offline) return '当前离线';
  return '云端已连接';
}

export function openSiteDrawer(dialog, body, getContext) {
  if (!dialog || !body) return;

  if (!dialog.dataset.backdropCloseBound) {
    dialog.dataset.backdropCloseBound = 'true';
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  if (body.dataset.drawerMounted === 'true') {
    body._syncDrawer?.();
    if (!dialog.open) dialog.showModal();
    return;
  }
  body.dataset.drawerMounted = 'true';
  body.className = 'site-drawer-body';

  let authMode = null;
  let busy = false;
  let backdropLoaded = false;
  let backdropPromise = null;

  const statusLine = document.createElement('p');
  statusLine.className = 'site-drawer-status';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');
  statusLine.hidden = true;

  function setStatus(text = '', error = false) {
    statusLine.textContent = text;
    statusLine.classList.toggle('is-error', error);
    statusLine.hidden = !text;
  }

  function go(view, opts = {}) {
    const ctx = getContext?.();
    if (dialog.open) dialog.close();
    if (ctx?.navigate) {
      void ctx.navigate(view, opts);
      return;
    }
    const targetHash = view === 'listening' && opts.mode === 'practice' ? '#listening/practice' : `#${view}`;
    location.hash = targetHash;
  }

  // --- Section 1: Account & login ---
  const accountCard = document.createElement('section');
  accountCard.className = 'site-drawer-card';
  accountCard.setAttribute('aria-label', '账号与登录');

  const guestRow = document.createElement('div');
  guestRow.className = 'site-drawer-account-row';
  const guestInfo = document.createElement('div');
  guestInfo.className = 'site-drawer-account-meta';
  const guestTitle = document.createElement('strong');
  guestTitle.textContent = '游客模式';
  const guestNote = document.createElement('span');
  guestNote.textContent = '学习记录仅存本机';
  guestInfo.append(guestTitle, guestNote);

  const guestActions = document.createElement('div');
  guestActions.className = 'site-drawer-account-actions';
  const toggleLoginBtn = document.createElement('button');
  toggleLoginBtn.type = 'button';
  toggleLoginBtn.className = 'button-primary';
  toggleLoginBtn.textContent = '登录';
  const toggleRegisterBtn = document.createElement('button');
  toggleRegisterBtn.type = 'button';
  toggleRegisterBtn.className = 'button-secondary';
  toggleRegisterBtn.textContent = '注册';
  const returnAccountBtn = document.createElement('button');
  returnAccountBtn.type = 'button';
  returnAccountBtn.className = 'button-secondary';
  returnAccountBtn.textContent = '返回账号页面';
  returnAccountBtn.hidden = true;
  returnAccountBtn.addEventListener('click', () => {
    dialog.close();
    const target =
      document.querySelector('#account-host input:not([readonly]):not([disabled])') ||
      document.querySelector('#account-host h1');
    target?.focus({ preventScroll: true });
  });
  guestActions.append(toggleLoginBtn, toggleRegisterBtn, returnAccountBtn);
  guestRow.append(guestInfo, guestActions);

  const form = document.createElement('form');
  form.className = 'site-drawer-form';
  form.hidden = true;

  const userField = document.createElement('label');
  userField.className = 'site-drawer-field';
  const userLabel = document.createElement('span');
  userLabel.textContent = '用户名';
  const userInput = document.createElement('input');
  userInput.type = 'text';
  userInput.name = 'username';
  userInput.autocomplete = 'username';
  userInput.autocapitalize = 'none';
  userInput.spellcheck = false;
  userInput.required = true;
  userField.append(userLabel, userInput);

  const passField = document.createElement('label');
  passField.className = 'site-drawer-field';
  const passLabel = document.createElement('span');
  passLabel.textContent = '密码';
  const passInput = document.createElement('input');
  passInput.type = 'password';
  passInput.name = 'password';
  passInput.autocomplete = 'current-password';
  passInput.required = true;
  passField.append(passLabel, passInput);

  const formFoot = document.createElement('div');
  formFoot.className = 'site-drawer-form-foot';
  const recoverBtn = document.createElement('button');
  recoverBtn.type = 'button';
  recoverBtn.className = 'button-text';
  recoverBtn.textContent = '恢复码找回';
  recoverBtn.addEventListener('click', () => go('account'));

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'button-primary';
  submitBtn.textContent = '登录';
  formFoot.append(recoverBtn, submitBtn);
  form.append(userField, passField, formFoot);

  const signedRow = document.createElement('div');
  signedRow.className = 'site-drawer-account-row';
  signedRow.hidden = true;
  const signedIdentity = document.createElement('div');
  signedIdentity.className = 'site-drawer-identity';
  const badge = document.createElement('span');
  badge.className = 'site-drawer-badge';
  badge.setAttribute('aria-hidden', 'true');
  const signedMeta = document.createElement('div');
  signedMeta.className = 'site-drawer-account-meta';
  const signedName = document.createElement('strong');
  const signedDetail = document.createElement('span');
  signedMeta.append(signedName, signedDetail);
  signedIdentity.append(badge, signedMeta);

  const signedActions = document.createElement('div');
  signedActions.className = 'site-drawer-account-actions';
  const openAccountBtn = document.createElement('button');
  openAccountBtn.type = 'button';
  openAccountBtn.className = 'button-secondary';
  openAccountBtn.textContent = '答卷';
  openAccountBtn.addEventListener('click', () => go('account'));

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'button-secondary';
  logoutBtn.textContent = '退出';
  logoutBtn.addEventListener('click', async () => {
    const account = getContext?.()?.account;
    if (!account || busy) return;
    busy = true;
    setStatus('');
    logoutBtn.disabled = true;
    try {
      await account.logout();
    } catch (error) {
      setStatus(error?.message || '退出未完成。', true);
    } finally {
      busy = false;
      logoutBtn.disabled = false;
    }
  });
  signedActions.append(openAccountBtn, logoutBtn);
  signedRow.append(signedIdentity, signedActions);

  function setAuthMode(next) {
    authMode = authMode === next ? null : next;
    syncAccountUI();
    if (authMode) userInput.focus({ preventScroll: true });
  }
  toggleLoginBtn.addEventListener('click', () => setAuthMode('login'));
  toggleRegisterBtn.addEventListener('click', () => setAuthMode('register'));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const account = getContext?.()?.account;
    if (!account || busy) return;
    const name = userInput.value.trim();
    const pass = passInput.value;
    if (!name || !pass) return;
    busy = true;
    submitBtn.disabled = true;
    setStatus('');
    try {
      if (authMode === 'register') await account.register(name, pass);
      else await account.login(name, pass);
      authMode = null;
      passInput.value = '';
      if (dialog.open) dialog.close();
    } catch (error) {
      setStatus(error?.message || '操作未能完成。', true);
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  });

  accountCard.append(guestRow, form, signedRow, statusLine);

  // --- Section 2: Contextual quick actions + 6-module switcher ---
  const navSection = document.createElement('section');
  navSection.className = 'site-drawer-section';
  navSection.setAttribute('aria-label', '切换练习');

  const navHeading = document.createElement('h3');
  navHeading.className = 'site-drawer-heading';
  navHeading.textContent = '切换练习';

  const quickBar = document.createElement('div');
  quickBar.className = 'site-drawer-quick';
  quickBar.hidden = true;

  const navGrid = document.createElement('div');
  navGrid.className = 'site-drawer-nav';
  const navButtons = new Map();
  const groupPlates = new Map();
  const groupAnims = new Map();
  const plateOps = new Map();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let activeGroupId = null;
  let activeNavView = null;

  function cancelPlateAnim(groupId) {
    groupAnims.get(groupId)?.cancel();
    groupAnims.delete(groupId);
  }

  function nextOpId(groupId) {
    const next = (plateOps.get(groupId) || 0) + 1;
    plateOps.set(groupId, next);
    return next;
  }

  function snapPlate(groupId, btn) {
    const plate = groupPlates.get(groupId);
    if (!plate) return;
    cancelPlateAnim(groupId);
    nextOpId(groupId);
    if (!btn) {
      plate.hidden = true;
      plate.style.opacity = '0';
      return;
    }
    const y = btn.offsetTop;
    const h = btn.offsetHeight;
    if (!h) return;
    plate.hidden = false;
    plate.style.height = `${h}px`;
    plate.style.transform = `translate3d(0, ${y}px, 0)`;
    plate.style.opacity = '1';
  }

  function updateNavIndicator(targetView, { animate = true } = {}) {
    activeNavView = targetView || null;
    for (const [view, btn] of navButtons) {
      if (view === activeNavView) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }

    const targetBtn = activeNavView ? navButtons.get(activeNavView) || null : null;
    if (!targetBtn || !dialog.open || !targetBtn.offsetHeight) {
      for (const gid of groupPlates.keys()) snapPlate(gid, null);
      activeGroupId = targetBtn ? targetBtn.dataset.navGroup : null;
      return;
    }

    const nextGroupId = targetBtn.dataset.navGroup;
    const canAnimate = animate && !reduceMotion.matches && typeof Element.prototype.animate === 'function';

    if (!canAnimate) {
      for (const gid of groupPlates.keys()) {
        snapPlate(gid, gid === nextGroupId ? targetBtn : null);
      }
      activeGroupId = nextGroupId;
      return;
    }

    const y = targetBtn.offsetTop;
    const h = targetBtn.offsetHeight;
    const nextPlate = groupPlates.get(nextGroupId);

    if (activeGroupId === nextGroupId && nextPlate && !nextPlate.hidden) {
      // Same-group slide: smoothly retarget from live transform/opacity without queuing.
      const cs = getComputedStyle(nextPlate);
      const fromY = cs.transform && cs.transform !== 'none' ? new DOMMatrixReadOnly(cs.transform).m42 : y;
      const fromOp = Number.parseFloat(cs.opacity || '1');
      for (const gid of groupPlates.keys()) {
        if (gid !== nextGroupId) snapPlate(gid, null);
      }
      cancelPlateAnim(nextGroupId);
      const opId = nextOpId(nextGroupId);
      nextPlate.hidden = false;
      nextPlate.style.height = `${h}px`;
      nextPlate.style.transform = `translate3d(0, ${y}px, 0)`;
      nextPlate.style.opacity = '1';
      const anim = nextPlate.animate(
        [
          { transform: `translate3d(0, ${fromY}px, 0)`, opacity: fromOp },
          { transform: `translate3d(0, ${y}px, 0)`, opacity: 1 },
        ],
        { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
      groupAnims.set(nextGroupId, anim);
      anim.addEventListener('finish', () => {
        if (plateOps.get(nextGroupId) === opId) groupAnims.delete(nextGroupId);
      });
      activeGroupId = nextGroupId;
      return;
    }

    // Cross-group (or initial from home): old plate fades out in place, new plate fades in at target.
    activeGroupId = nextGroupId;
    for (const [gid, plate] of groupPlates) {
      if (gid === nextGroupId) continue;
      if (!plate.hidden) {
        const cs = getComputedStyle(plate);
        const holdY = cs.transform && cs.transform !== 'none' ? new DOMMatrixReadOnly(cs.transform).m42 : 0;
        const fromOp = Number.parseFloat(cs.opacity || '1');
        cancelPlateAnim(gid);
        const opId = nextOpId(gid);
        plate.style.transform = `translate3d(0, ${holdY}px, 0)`;
        plate.style.opacity = '0';
        const outAnim = plate.animate([{ opacity: fromOp }, { opacity: 0 }], {
          duration: 140,
          easing: 'ease-out',
        });
        groupAnims.set(gid, outAnim);
        outAnim.addEventListener('finish', () => {
          if (plateOps.get(gid) === opId && activeGroupId !== gid) {
            plate.hidden = true;
            groupAnims.delete(gid);
          }
        });
      } else {
        snapPlate(gid, null);
      }
    }

    if (nextPlate) {
      const startOp = nextPlate.hidden ? 0 : Number.parseFloat(getComputedStyle(nextPlate).opacity || '0');
      cancelPlateAnim(nextGroupId);
      const opId = nextOpId(nextGroupId);
      nextPlate.hidden = false;
      nextPlate.style.height = `${h}px`;
      nextPlate.style.transform = `translate3d(0, ${y}px, 0)`;
      nextPlate.style.opacity = '1';
      const inAnim = nextPlate.animate([{ opacity: startOp }, { opacity: 1 }], {
        duration: 160,
        easing: 'ease-out',
      });
      groupAnims.set(nextGroupId, inAnim);
      inAnim.addEventListener('finish', () => {
        if (plateOps.get(nextGroupId) === opId) groupAnims.delete(nextGroupId);
      });
    }
  }

  function navigateInPlace(view, opts = {}) {
    updateNavIndicator(view, { animate: true });
    const ctx = getContext?.();
    if (ctx?.navigate) {
      const navPromise = ctx.navigate(view, opts);
      syncQuickBar(view, opts.mode);
      openPaperBtn.hidden = view === 'listening' && (opts.mode || 'papers') === 'papers';
      void navPromise?.then((res) => {
        if (res === false) syncNavUI({ animate: false });
        syncAccountUI();
        void syncPaperUI();
      });
      return;
    }
    const targetHash = view === 'listening' && opts.mode === 'practice' ? '#listening/practice' : `#${view}`;
    location.hash = targetHash;
  }

  NAV_GROUPS.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      const divider = document.createElement('hr');
      divider.className = 'site-drawer-nav-divider';
      divider.setAttribute('aria-hidden', 'true');
      navGrid.append(divider);
    }
    const groupEl = document.createElement('div');
    groupEl.className = 'site-drawer-nav-group';
    groupEl.dataset.navGroup = group.id;
    groupEl.setAttribute('role', 'group');
    groupEl.setAttribute('aria-label', group.label);

    const indicator = document.createElement('span');
    indicator.className = 'site-drawer-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.hidden = true;
    groupPlates.set(group.id, indicator);
    groupEl.append(indicator);

    for (const mod of group.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'site-drawer-nav-item';
      btn.dataset.drawerView = mod.view;
      btn.dataset.navGroup = group.id;
      const text = document.createElement('span');
      text.textContent = mod.label;
      btn.append(createNavIcon(mod.icon), text);
      btn.addEventListener('click', () => navigateInPlace(mod.view, mod.opts));
      navButtons.set(mod.view, btn);
      groupEl.append(btn);
    }
    navGrid.append(groupEl);
  });

  if (typeof Element.prototype.animate === 'function') {
    navGrid.classList.add('has-nav-indicator');
  }
  new ResizeObserver(() => {
    if (dialog.open) updateNavIndicator(activeNavView, { animate: false });
  }).observe(navGrid);
  reduceMotion.addEventListener('change', () => {
    if (dialog.open) updateNavIndicator(activeNavView, { animate: false });
  });
  navSection.append(navHeading, navGrid, quickBar);

  // --- Section 2b: Paper selector (Year / Variant / Part / Task + B1 integrated) ---
  const PAPER_FIELDS = ['year', 'variant', 'part', 'task'];
  const PAPER_LABELS = { year: '年份', variant: '卷别', part: 'Part', task: 'Task' };
  const VARIANT_NAMES = { exam: '正式试卷', practice: 'Practice', sample: 'Sample' };

  const paperSection = document.createElement('section');
  paperSection.className = 'site-drawer-section site-drawer-paper';
  paperSection.setAttribute('aria-label', '选择听力真题');

  const paperHeading = document.createElement('h3');
  paperHeading.className = 'site-drawer-heading';
  paperHeading.textContent = '选择听力真题';

  const paperGrid = document.createElement('div');
  paperGrid.className = 'site-drawer-paper-grid';

  const paperSelects = {};
  let paperEntries = null;
  let paperSelected = null;
  let paperPromise = null;
  let paperBusy = false;

  function formatOptionLabel(field, value) {
    if (VARIANT_NAMES[value]) return VARIANT_NAMES[value];
    if (field === 'part') return `Part ${value}${value === 'B2' ? ' · 参考' : ''}`;
    return String(value);
  }

  function renderPaperSelects() {
    if (!paperEntries?.length || !paperSelected) return;
    PAPER_FIELDS.forEach((field, index) => {
      const matches = paperEntries.filter((e) =>
        PAPER_FIELDS.slice(0, index).every((f) => e[f] === paperSelected[f]),
      );
      const values = [...new Set(matches.map((e) => e[field]))];
      if (field === 'year') values.sort((a, b) => b - a);
      if (field === 'task') values.sort((a, b) => a - b);
      const sel = paperSelects[field];
      sel.replaceChildren(
        ...values.map((v) => {
          const readOnly =
            field === 'variant' && matches.filter((e) => e.variant === v).every((e) => e.missingAudio);
          return new Option(formatOptionLabel(field, v) + (readOnly ? ' · 只读' : ''), String(v));
        }),
      );
      sel.value = String(paperSelected[field]);
      sel.disabled = false;
    });
    openPaperBtn.textContent = paperSelected.missingAudio ? '查看听力原卷（只读）' : '进入听力练习';
  }

  function isListeningPapersView() {
    const cv = getContext?.()?.getView?.() || {
      view: document.body.dataset.view || 'home',
      listeningMode: document.body.dataset.listeningMode || 'papers',
    };
    return cv.view === 'listening' && cv.listeningMode === 'papers';
  }

  for (const field of PAPER_FIELDS) {
    const label = document.createElement('label');
    label.className = 'site-drawer-paper-field';
    const caption = document.createElement('span');
    caption.textContent = PAPER_LABELS[field];
    const select = document.createElement('select');
    select.dataset.drawerPaper = field;
    select.disabled = true;
    select.setAttribute('aria-label', PAPER_LABELS[field]);
    paperSelects[field] = select;
    label.append(caption, select);
    paperGrid.append(label);

    select.addEventListener('change', async () => {
      if (!paperEntries?.length || !paperSelected || paperBusy) return;
      const previous = paperSelected;
      const index = PAPER_FIELDS.indexOf(field);
      const candidates = paperEntries.filter((e) =>
        PAPER_FIELDS.slice(0, index + 1).every((f) => String(e[f]) === paperSelects[f].value),
      );
      paperSelected =
        candidates.find((e) =>
          PAPER_FIELDS.slice(index + 1).every((f) => String(e[f]) === String(previous[f])),
        ) || candidates[0];
      renderPaperSelects();
      if (isListeningPapersView() && getContext?.()?.openLesson) {
        paperBusy = true;
        setStatus('');
        try {
          if ((await getContext().openLesson(paperSelected.id)) === false) {
            paperSelected = previous;
            renderPaperSelects();
          }
        } catch (error) {
          paperSelected = previous;
          renderPaperSelects();
          setStatus(error?.message || '切换真题未能完成。', true);
        } finally {
          paperBusy = false;
        }
      }
    });
  }

  const paperActions = document.createElement('div');
  paperActions.className = 'site-drawer-paper-actions';

  const openPaperBtn = document.createElement('button');
  openPaperBtn.type = 'button';
  openPaperBtn.className = 'button-primary';
  openPaperBtn.dataset.drawerOpenPaper = '';
  openPaperBtn.textContent = '进入听力练习';
  openPaperBtn.addEventListener('click', async () => {
    await ensurePaperCatalogue();
    if (!paperSelected) return;
    go('listening', { lessonId: paperSelected.id });
  });

  const integratedBtn = document.createElement('button');
  integratedBtn.type = 'button';
  integratedBtn.className = 'button-secondary';
  integratedBtn.dataset.drawerIntegrated = '';
  integratedBtn.textContent = 'B1 综合训练 · 2025 Task 6';
  integratedBtn.addEventListener('click', () => go('integrated', { taskId: 'integrated-2025-b1-t6' }));

  paperActions.append(openPaperBtn, integratedBtn);
  paperSection.append(paperHeading, paperGrid, paperActions);

  async function ensurePaperCatalogue() {
    if (paperEntries) return paperEntries;
    paperPromise ||= loadPracticeCatalogue()
      .then((data) => {
        // Match the listening workspace's A/B1 scope, including read-only Sample papers.
        paperEntries = (data.lessons || []).filter((e) => ['A', 'B1'].includes(e.part));
        paperSelected =
          paperEntries.find((e) => e.year === 2025 && e.part === 'A' && e.task === 1) ||
          paperEntries[0] ||
          null;
        return paperEntries;
      })
      .catch((error) => {
        paperPromise = null;
        setStatus(error?.message || '真题目录未能载入。', true);
        return null;
      });
    return paperPromise;
  }

  // --- Section 3: Collapsible lazy backdrop customizer ---
  const backdropDetails = document.createElement('details');
  backdropDetails.className = 'site-drawer-backdrop';

  const summary = document.createElement('summary');
  summary.className = 'site-drawer-backdrop-summary';
  const summaryDot = document.createElement('span');
  summaryDot.className = 'site-drawer-backdrop-dot';
  summaryDot.setAttribute('aria-hidden', 'true');
  const summaryLabel = document.createElement('span');
  summaryLabel.className = 'site-drawer-backdrop-label';
  summaryLabel.textContent = '背景与流动';
  const summaryCurrent = document.createElement('span');
  summaryCurrent.className = 'site-drawer-backdrop-current';
  summary.append(summaryDot, summaryLabel, summaryCurrent);

  const backdropMount = document.createElement('div');
  backdropMount.id = 'site-backdrop-mount';
  backdropMount.className = 'site-settings-body';
  backdropDetails.append(summary, backdropMount);

  backdropDetails.addEventListener('toggle', () => {
    if (!backdropDetails.open || backdropLoaded) return;
    backdropPromise ||= import('./backdrop-themes.mjs')
      .then(async (mod) => {
        await mod.ensureBackdropStyles();
        mod.mountSiteSettings(dialog, backdropMount);
        backdropLoaded = true;
      })
      .catch(() => {
        backdropPromise = null;
      });
  });

  body.replaceChildren(accountCard, navSection, paperSection, backdropDetails);

  function syncAccountUI() {
    const onAccount = (getContext?.()?.getView?.()?.view || document.body.dataset.view) === 'account';
    toggleLoginBtn.hidden = toggleRegisterBtn.hidden = onAccount;
    returnAccountBtn.hidden = !onAccount;
    if (onAccount) authMode = null;
    const accountState = getContext?.()?.account?.state();
    const user = accountState?.user || null;
    if (user && !accountState.expired) {
      guestRow.hidden = true;
      form.hidden = true;
      signedRow.hidden = false;
      badge.textContent = Array.from(user.name)[0].toLocaleUpperCase();
      signedName.textContent = user.name;
      signedDetail.textContent = accountSummaryText(accountState);
      return;
    }
    signedRow.hidden = true;
    guestRow.hidden = false;
    if (accountState?.expired && user) {
      guestTitle.textContent = user.name;
      guestNote.textContent = '会话已过期，请重登';
      userInput.value = user.name;
    } else {
      guestTitle.textContent = '游客模式';
      guestNote.textContent = '学习记录仅存本机';
    }
    const showForm = authMode === 'login' || authMode === 'register';
    form.hidden = !showForm;
    toggleLoginBtn.setAttribute('aria-expanded', String(authMode === 'login'));
    toggleRegisterBtn.setAttribute('aria-expanded', String(authMode === 'register'));
    if (showForm) {
      passInput.autocomplete = authMode === 'register' ? 'new-password' : 'current-password';
      submitBtn.textContent = authMode === 'register' ? '注册账号' : '登录';
    }
  }

  function syncQuickBar(activeView, modeOverride) {
    const currentView = getContext?.()?.getView?.() || {
      view: document.body.dataset.view || 'home',
      listeningMode: document.body.dataset.listeningMode || 'papers',
    };
    const active = activeView || (currentView.view === 'papers' ? 'library' : currentView.view);
    const mode = modeOverride || currentView.listeningMode;

    const quicks = [];
    if (active === 'listening' && mode === 'papers') {
      const sentencePracticeBtn = document.createElement('button');
      sentencePracticeBtn.type = 'button';
      sentencePracticeBtn.className = 'button-secondary';
      sentencePracticeBtn.textContent = '逐句精听';
      sentencePracticeBtn.addEventListener('click', () => go('listening', { mode: 'practice' }));
      quicks.push(sentencePracticeBtn);
    } else if (active === 'listening' && mode === 'practice') {
      const pastPaperBtn = document.createElement('button');
      pastPaperBtn.type = 'button';
      pastPaperBtn.className = 'button-secondary';
      pastPaperBtn.textContent = '原卷听力';
      pastPaperBtn.addEventListener('click', () => go('listening', { mode: 'papers' }));
      quicks.push(pastPaperBtn);
    } else if (active === 'reading-paper') {
      const readingTextBtn = document.createElement('button');
      readingTextBtn.type = 'button';
      readingTextBtn.className = 'button-secondary';
      readingTextBtn.textContent = '证据专项练习';
      readingTextBtn.addEventListener('click', () => go('reading'));
      quicks.push(readingTextBtn);
    }
    if (active !== 'home') {
      const homeBtn = document.createElement('button');
      homeBtn.type = 'button';
      homeBtn.className = 'button-secondary';
      homeBtn.textContent = '返回主页';
      homeBtn.addEventListener('click', () => go('home'));
      quicks.push(homeBtn);
    }
    quickBar.replaceChildren(...quicks);
    quickBar.hidden = quicks.length === 0;
  }

  function syncNavUI({ animate = false } = {}) {
    const currentView = getContext?.()?.getView?.() || {
      view: document.body.dataset.view || 'home',
      listeningMode: document.body.dataset.listeningMode || 'papers',
    };
    const active = currentView.view === 'papers' ? 'library' : currentView.view;
    const normalized = ['reading', 'integrated'].includes(active)
      ? 'reading-paper'
      : ['review'].includes(active)
        ? 'writing'
        : active;

    updateNavIndicator(navButtons.has(normalized) ? normalized : null, { animate });
    syncQuickBar(active, currentView.listeningMode);
  }

  function syncBackdropSummary(detail) {
    const info = detail || readBackdropSummary();
    summaryCurrent.textContent = info.name || BACKDROP_NAMES.default;
    summaryDot.style.background = `linear-gradient(135deg, ${info.base} 20%, ${info.a} 62%, ${info.b} 100%)`;
  }

  async function syncPaperUI() {
    const onListeningPapers = isListeningPapersView();
    openPaperBtn.hidden = onListeningPapers;
    await ensurePaperCatalogue();
    if (!paperEntries?.length) return;
    if (onListeningPapers) {
      const liveY = document.getElementById('practice-year')?.value;
      const liveV = document.getElementById('practice-variant')?.value;
      const liveP = document.getElementById('practice-part')?.value;
      const liveT = document.getElementById('practice-task')?.value;
      const liveMatch =
        liveY &&
        paperEntries.find(
          (e) =>
            String(e.year) === liveY && e.variant === liveV && e.part === liveP && String(e.task) === liveT,
        );
      if (liveMatch) paperSelected = liveMatch;
    }
    renderPaperSelects();
  }

  function syncDrawer() {
    setStatus('');
    syncAccountUI();
    syncNavUI({ animate: false });
    void syncPaperUI();
    syncBackdropSummary();
    if (backdropLoaded) backdropMount._syncSettings?.();
  }

  body._syncDrawer = syncDrawer;
  window.addEventListener('english30-account-change', syncAccountUI);
  window.addEventListener('hashchange', () => {
    if (!dialog.open) return;
    syncNavUI({ animate: false });
    void syncPaperUI();
  });
  window.addEventListener('english30-backdrop-change', (event) => syncBackdropSummary(event.detail));

  if (!dialog.open) dialog.showModal();
  syncDrawer();
}
