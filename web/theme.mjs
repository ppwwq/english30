const THEME_STORAGE_KEY = 'english30-theme-v1';
const DARK_THEME_COLOR = '#121418';
const LIGHT_DEFAULT_COLOR = '#E8EFF6';

let activeTransition = null;
let activeFallbackWave = null;
let waveTimer = 0;

export function getTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function getLightThemeColor() {
  return document.documentElement.style.getPropertyValue('--backdrop-base').trim() || LIGHT_DEFAULT_COLOR;
}

export function syncThemeButton(button, theme = getTheme()) {
  if (!button) return;
  const dark = theme === 'dark';
  const label = dark ? '切换浅色模式' : '切换深色模式';
  button.setAttribute('aria-pressed', String(dark));
  button.setAttribute('aria-label', label);
  button.title = label;
}

export function applyTheme(theme, { persist = true } = {}) {
  const dark = theme === 'dark';
  const next = dark ? 'dark' : 'light';
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? DARK_THEME_COLOR : getLightThemeColor());

  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
  }

  syncThemeButton(document.getElementById('theme-toggle'), next);
  window.dispatchEvent(new CustomEvent('e30-theme-change', { detail: { theme: next } }));
}

function clearInFlightWave() {
  if (activeTransition) {
    try {
      activeTransition.skipTransition?.();
    } catch {}
    activeTransition = null;
  }
  if (activeFallbackWave) {
    activeFallbackWave.remove();
    activeFallbackWave = null;
  }
  delete document.documentElement.dataset.themeTransition;
}

function pulseButtonRing(triggerEl) {
  if (!triggerEl) return;
  clearTimeout(waveTimer);
  delete triggerEl.dataset.wave;
  void triggerEl.offsetWidth;
  triggerEl.dataset.wave = 'active';
  waveTimer = window.setTimeout(() => {
    delete triggerEl.dataset.wave;
  }, 850);
}

export function toggleThemeWithWave(triggerEl) {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  clearInFlightWave();

  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    applyTheme(next, { persist: true });
    return;
  }

  const rect = triggerEl?.getBoundingClientRect?.();
  const x = rect && rect.width ? rect.left + rect.width / 2 : window.innerWidth - 68;
  const y = rect && rect.height ? rect.top + rect.height / 2 : 34;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  pulseButtonRing(triggerEl);

  // Use native View Transitions when supported so the new theme spreads cleanly from the clicked button.
  if (typeof document.startViewTransition === 'function') {
    document.documentElement.dataset.themeTransition = 'wave';
    let transition;
    try {
      transition = document.startViewTransition(() => {
        applyTheme(next, { persist: true });
      });
    } catch {
      delete document.documentElement.dataset.themeTransition;
      applyTheme(next, { persist: true });
      return;
    }
    activeTransition = transition;
    transition.ready
      .then(() => {
        if (activeTransition !== transition) return;
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 850,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {});
    transition.finished
      .catch(() => {})
      .finally(() => {
        if (activeTransition === transition) {
          activeTransition = null;
          delete document.documentElement.dataset.themeTransition;
        }
      });
    return;
  }

  applyTheme(next, { persist: true });
  const wave = document.createElement('div');
  wave.className = 'theme-ripple-wave';
  wave.style.left = `${x}px`;
  wave.style.top = `${y}px`;
  wave.style.width = `${endRadius * 2}px`;
  wave.style.height = `${endRadius * 2}px`;
  document.body?.append(wave);
  activeFallbackWave = wave;

  if (typeof wave.animate !== 'function') {
    wave.remove();
    activeFallbackWave = null;
    return;
  }

  try {
    const anim = wave.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0)', opacity: 0.26 },
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 0 },
      ],
      { duration: 800, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    const cleanup = () => {
      wave.remove();
      if (activeFallbackWave === wave) activeFallbackWave = null;
    };
    anim.addEventListener('finish', cleanup, { once: true });
    anim.addEventListener('cancel', cleanup, { once: true });
  } catch {
    wave.remove();
    activeFallbackWave = null;
  }
}

export function initThemeToggle(button) {
  if (!button) return;
  syncThemeButton(button, getTheme());
  if (button.dataset.themeBound === 'true') return;
  button.dataset.themeBound = 'true';
  button.addEventListener('click', () => toggleThemeWithWave(button));
}
