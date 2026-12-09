import { resolveAccountIdentity } from './account-session.mjs';
import { initThemeToggle } from './theme.mjs';
import { showViewLoading } from './view-loading.mjs';
import { loadViewStyles } from './view-styles.mjs';

// Home links are usable while the account request is pending. The full workspace
// reads account-scoped drafts and therefore starts only once the owner is known.
function showPublicRoute() {
  const view = location.hash.slice(1) || 'home';
  const home = view === 'home';
  document.body.dataset.view = view;
  document.getElementById('home-panel').hidden = !home;
  document.getElementById('home-back').hidden = home;
  showViewLoading(view);
  document.body.toggleAttribute('data-view-styles-pending', !home);
  const route = view.split('/')[0];
  const target = route === 'papers' ? 'library' : route;
  void loadViewStyles(target).catch(() => {
    // The app shell retries and can display an actionable error.
  });
}
showPublicRoute();
window.addEventListener('hashchange', showPublicRoute);

{
  initThemeToggle(document.getElementById('theme-toggle'));
  const openSettingsButton = document.getElementById('site-settings-open');
  const settingsDialog = document.getElementById('site-settings-dialog');
  const settingsBody = document.getElementById('site-settings-body');
  let openingSettings = false;
  openSettingsButton?.addEventListener('click', async () => {
    if (!settingsDialog || !settingsBody || openingSettings) return;
    openingSettings = true;
    try {
      const mod = await import('./site-drawer.mjs');
      mod.openSiteDrawer(settingsDialog, settingsBody, () => globalThis.__e30DrawerContext);
    } finally {
      openingSettings = false;
    }
  });
}
try {
  globalThis.english30Identity = await resolveAccountIdentity();
  await import('./app-shell.mjs');
} catch {
  const notice = document.getElementById('view-loading');
  if (notice) {
    notice.hidden = false;
    notice.textContent = '页面未能载入。';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'button-secondary';
    retry.textContent = '重新载入';
    retry.addEventListener('click', () => location.reload());
    notice.append(' ', retry);
  }
} finally {
  window.removeEventListener('hashchange', showPublicRoute);
}
