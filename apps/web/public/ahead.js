/* global document, innerWidth, localStorage, location */
// While the app's code is on its way, the page already shows the app's frame (index.html). This says
// whether the app is what opens, and how the person left their theme and sidebar. The app reads the
// same keys: shared/workspace/theme.ts, shared/workspace/session.tsx, features/sidebar/sidebar-state.ts.
try {
  const root = document.documentElement;
  const theme = localStorage.getItem('ew.theme');
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  const signedIn = Date.parse(JSON.parse(localStorage.getItem('ew.session') ?? '{}').expiresAt) > Date.now();
  // A till and setting up fill the window without the sidebar.
  const framed = location.pathname === '/' || /^\/w\/[^/]+(?!\/(?:s|setup)(?:\/|$))(?:\/|$)/.test(location.pathname);
  if (signedIn && framed) {
    const sidebar = localStorage.getItem('ew.sidebar') ?? (innerWidth >= 1200 ? 'open' : 'icons');
    root.dataset.ahead = sidebar === 'open' ? 'open' : 'icons';
  }
} catch {
  // Without storage the page stays blank until the app is here.
}
