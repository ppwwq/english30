// Ten non-purple flowing gradient backdrops + lazy Settings modal customizer.
const STORAGE_KEY = 'english30-backdrop-v1';
const HEX_RE = /^#[0-9a-f]{6}$/i;

export const BACKDROP_PRESETS = Object.freeze([
  {
    id: 'default',
    name: '默认雾蓝',
    cue: '静态细丝纹',
    base: '#E8EFF6',
    a: '#00A3D9',
    b: '#0B3D91',
    c: '#FFFFFF',
  },
  {
    id: 'drift-mist',
    name: '01 雾蓝慢漂',
    cue: '双极慢漂',
    base: '#E8EFF6',
    a: '#00A3D9',
    b: '#1D5BBF',
    c: '#7DD3FC',
  },
  {
    id: 'silk-tide',
    name: '02 潮汐丝纹',
    cue: '斜纹滑移',
    base: '#E6F2F8',
    a: '#38B6D1',
    b: '#0E6BA8',
    c: '#A8E1F0',
  },
  {
    id: 'morning-ribbon',
    name: '03 晨潮光带',
    cue: '斜带缓扫',
    base: '#EBF3F9',
    a: '#6EA8E8',
    b: '#F2B686',
    c: '#9BE3EC',
  },
  {
    id: 'mint-breathe',
    name: '04 冰薄荷呼吸',
    cue: '同心胀缩',
    base: '#EAF6F3',
    a: '#4FD1B5',
    b: '#56B4D3',
    c: '#B8EDE0',
  },
  {
    id: 'orbital-halo',
    name: '05 旋涡晴环',
    cue: '环流慢旋',
    base: '#EAF1FA',
    a: '#2EA8E6',
    b: '#2563EB',
    c: '#7BE0DC',
  },
  {
    id: 'sunlit-sand',
    name: '06 暖砂日光',
    cue: '水波光斑',
    base: '#F6F2E8',
    a: '#EAB676',
    b: '#D9C573',
    c: '#9ED5DF',
  },
  {
    id: 'celadon-rain',
    name: '07 青瓷细雨',
    cue: '细雨垂流',
    base: '#ECF4F2',
    a: '#66B8BE',
    b: '#7EC29E',
    c: '#BFE3E0',
  },
  {
    id: 'nordic-aurora',
    name: '08 极地清岚',
    cue: '弧光微倾',
    base: '#E7F3F5',
    a: '#2BBBA6',
    b: '#3B93DE',
    c: '#B9DC65',
  },
  {
    id: 'prism-sweep',
    name: '09 棱镜微掠',
    cue: '窄束掠过',
    base: '#ECF3F9',
    a: '#5BB8F0',
    b: '#5BD4C6',
    c: '#F2BE91',
  },
  {
    id: 'mesh-float',
    name: '10 柔云四象',
    cue: '四隅游走',
    base: '#ECF2F7',
    a: '#4FA8E0',
    b: '#6DC9A4',
    c: '#EDBE82',
  },
]);

const BASE_SWATCHES = Object.freeze([
  { label: '雾蓝', hex: '#E8EFF6' },
  { label: '冰青', hex: '#E7F4F6' },
  { label: '浅薄荷', hex: '#EBF6F2' },
  { label: '暖砂', hex: '#F7F1E5' },
  { label: '瓷白', hex: '#F4F7FA' },
]);

const presetById = new Map(BACKDROP_PRESETS.map((p) => [p.id, p]));
const cleanHex = (value, fallback) =>
  typeof value === 'string' && HEX_RE.test(value.trim()) ? value.trim().toUpperCase() : fallback;

const MOTION_MODES = ['flow', 'gentle', 'static'];
const MOTION_LABELS = {
  flow: '动态：流动',
  gentle: '动态：柔和',
  static: '动态：静止',
};

function readState() {
  const def = presetById.get('default');
  const fallback = {
    preset: def.id,
    base: def.base,
    a: def.a,
    b: def.b,
    c: def.c,
    motion: 'flow',
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const p = presetById.get(parsed?.preset) || def;
    return {
      preset: p.id,
      base: cleanHex(parsed?.base, p.base),
      a: cleanHex(parsed?.a, p.a),
      b: cleanHex(parsed?.b, p.b),
      c: cleanHex(parsed?.c, p.c),
      motion: MOTION_MODES.includes(parsed?.motion) ? parsed.motion : 'flow',
    };
  } catch {
    return fallback;
  }
}

function isPureDefault(state) {
  const def = presetById.get('default');
  return (
    state.preset === 'default' &&
    state.base === def.base &&
    state.a === def.a &&
    state.b === def.b &&
    state.c === def.c &&
    state.motion === 'flow'
  );
}

function saveState(state) {
  try {
    if (isPureDefault(state)) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function applyState(state) {
  const root = document.documentElement;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const isDark = root.dataset.theme === 'dark';
  if (isPureDefault(state)) {
    delete root.dataset.backdrop;
    delete root.dataset.backdropMotion;
    root.style.removeProperty('--backdrop-base');
    root.style.removeProperty('--backdrop-a');
    root.style.removeProperty('--backdrop-b');
    root.style.removeProperty('--backdrop-c');
    root.style.removeProperty('--canvas-bg');
    if (themeMeta && !isDark) themeMeta.setAttribute('content', '#E8EFF6');
  } else {
    root.dataset.backdrop = state.preset;
    root.dataset.backdropMotion = state.motion;
    root.style.setProperty('--backdrop-base', state.base);
    root.style.setProperty('--backdrop-a', state.a);
    root.style.setProperty('--backdrop-b', state.b);
    root.style.setProperty('--backdrop-c', state.c);
    if (themeMeta && !isDark) themeMeta.setAttribute('content', state.base);
  }
  window.dispatchEvent(
    new CustomEvent('english30-backdrop-change', {
      detail: {
        preset: state.preset,
        name: presetById.get(state.preset)?.name || '默认雾蓝',
        base: state.base,
        a: state.a,
        b: state.b,
      },
    }),
  );
}

function swatchGradient(preset, state) {
  const base = preset.id === state.preset ? state.base : preset.base;
  const a = preset.id === state.preset ? state.a : preset.a;
  const b = preset.id === state.preset ? state.b : preset.b;
  const c = preset.id === state.preset ? state.c : preset.c;
  return `linear-gradient(125deg, ${base} 10%, ${c} 42%, ${a} 74%, ${b} 100%)`;
}

let stylesPromise = null;

export function ensureBackdropStyles() {
  const existing = document.querySelector('link[data-backdrop-styles]');
  if (existing?.sheet) return Promise.resolve();
  if (stylesPromise) return stylesPromise;
  const link = existing || document.createElement('link');
  link.rel = 'stylesheet';
  link.href = './backdrop-themes.css';
  link.dataset.backdropStyles = 'true';
  stylesPromise = new Promise((resolve) => {
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => resolve(), { once: true });
  });
  if (!existing) document.head.append(link);
  return stylesPromise;
}

export function mountSiteSettings(dialog, body) {
  if (!dialog || !body) return;
  let state = readState();
  applyState(state);

  if (body.dataset.mounted === 'true') {
    body._syncSettings?.();
    return;
  }
  body.dataset.mounted = 'true';

  const optionButtons = new Map();
  const baseButtons = new Map();
  const colorFields = new Map();
  let motionButton;

  function renderPanel() {
    body.replaceChildren();

    const head = document.createElement('div');
    head.className = 'site-settings-head';
    const title = document.createElement('h3');
    title.textContent = '背景渐变与流动';
    const headActions = document.createElement('div');
    headActions.className = 'site-settings-head-actions';

    motionButton = document.createElement('button');
    motionButton.type = 'button';
    motionButton.id = 'site-backdrop-motion';
    motionButton.textContent = MOTION_LABELS.flow;
    motionButton.addEventListener('click', () => {
      const next = MOTION_MODES[(MOTION_MODES.indexOf(state.motion) + 1) % MOTION_MODES.length];
      state = { ...state, motion: next };
      commit();
    });

    const resetButton = document.createElement('button');
    resetButton.type = 'button';
    resetButton.id = 'site-backdrop-reset';
    resetButton.textContent = '恢复默认';
    resetButton.addEventListener('click', () => {
      const def = presetById.get('default');
      state = {
        preset: def.id,
        base: def.base,
        a: def.a,
        b: def.b,
        c: def.c,
        motion: 'flow',
      };
      commit();
    });

    headActions.append(motionButton, resetButton);
    head.append(title, headActions);

    const grid = document.createElement('div');
    grid.className = 'site-settings-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', '选择背景方案');

    for (const preset of BACKDROP_PRESETS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'site-settings-option';
      button.dataset.backdropOption = preset.id;

      const swatch = document.createElement('span');
      swatch.className = 'site-settings-swatch';
      swatch.setAttribute('aria-hidden', 'true');

      const name = document.createElement('span');
      name.className = 'site-settings-name';
      name.textContent = preset.name;

      const cue = document.createElement('span');
      cue.className = 'site-settings-cue';
      cue.textContent = preset.cue;

      button.append(swatch, name, cue);
      button.addEventListener('click', () => {
        state = {
          ...state,
          preset: preset.id,
          base: preset.base,
          a: preset.a,
          b: preset.b,
          c: preset.c,
        };
        commit();
      });
      optionButtons.set(preset.id, { button, swatch, preset });
      grid.append(button);
    }

    const controls = document.createElement('div');
    controls.className = 'site-settings-controls';

    const bases = document.createElement('div');
    bases.className = 'site-settings-bases';
    bases.setAttribute('role', 'group');
    bases.setAttribute('aria-label', '底色快速调整');
    const baseLabel = document.createElement('span');
    baseLabel.className = 'site-settings-label';
    baseLabel.textContent = '底色';
    bases.append(baseLabel);

    for (const chip of BASE_SWATCHES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'site-settings-chip';
      btn.style.setProperty('--chip-color', chip.hex);
      btn.setAttribute('aria-label', `底色 ${chip.label} ${chip.hex}`);
      btn.title = `${chip.label} ${chip.hex}`;
      btn.addEventListener('click', () => {
        state = { ...state, base: chip.hex };
        commit();
      });
      baseButtons.set(chip.hex, btn);
      bases.append(btn);
    }

    const pickers = document.createElement('div');
    pickers.className = 'site-settings-pickers';
    for (const [key, labelText] of [
      ['base', '底色'],
      ['a', '主光'],
      ['b', '辅光'],
    ]) {
      const label = document.createElement('label');
      label.className = 'site-settings-color';
      const caption = document.createElement('span');
      caption.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'color';
      input.dataset.backdropColor = key;
      input.setAttribute('aria-label', `调整${labelText}`);
      const hex = document.createElement('span');
      hex.className = 'site-settings-hex';
      input.addEventListener('input', () => {
        state = { ...state, [key]: cleanHex(input.value, state[key]) };
        applyState(state);
        syncUI();
      });
      input.addEventListener('change', () => saveState(state));
      label.append(caption, input, hex);
      colorFields.set(key, { input, hex });
      pickers.append(label);
    }

    controls.append(bases, pickers);
    body.append(head, grid, controls);
  }

  function syncUI() {
    for (const [id, item] of optionButtons) {
      item.button.setAttribute('aria-pressed', String(state.preset === id));
      item.swatch.style.background = swatchGradient(item.preset, state);
    }
    for (const [hex, btn] of baseButtons) {
      btn.setAttribute('aria-pressed', String(state.base === hex));
    }
    for (const [key, field] of colorFields) {
      field.input.value = state[key].toLowerCase();
      field.hex.textContent = state[key];
    }
    if (motionButton) {
      motionButton.textContent = MOTION_LABELS[state.motion] || MOTION_LABELS.flow;
      motionButton.setAttribute('aria-pressed', String(state.motion !== 'static'));
      motionButton.disabled = state.preset === 'default';
    }
  }

  function commit() {
    applyState(state);
    saveState(state);
    syncUI();
  }

  renderPanel();
  syncUI();
  body._syncSettings = () => {
    state = readState();
    applyState(state);
    syncUI();
  };

  if (!dialog.dataset.backdropCloseBound) {
    dialog.dataset.backdropCloseBound = 'true';
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
}
