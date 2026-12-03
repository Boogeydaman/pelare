// Live updates for the Android app: the screens, programmes and coach are a web bundle inside the APK. On
// start and when the app comes back to the foreground, it checks update.json on GitHub Pages; a newer
// bundle is downloaded in the background and switched to as soon as the app goes to the background (unless a
// session is running) – otherwise the next time it starts. The data stays where it is
// (same origin inside the app). If a new bundle fails to start, the updater rolls back to the previous one.
// Changes to the native shell (new plugins, Android settings) still need a new APK.
import { NATIVE } from './native';

const URL = 'https://boogeydaman.github.io/pelare/app/update.json';
/** This bundle's version: the commit time it was built from (seconds), set by the build. 0 = local build. */
export const BUNDLE_VERSION = Number(import.meta.env.VITE_BUNDLE_VERSION ?? 0) || 0;

let busy = false;
/** A downloaded bundle waiting to be used. */
let ready: string | null = null;
/** Mid-session (a player open or a gym session saved to resume): never swap the app under it. */
const midSession = () => { try { return location.hash.startsWith('#/pass') || !!localStorage.getItem('pelare.gymplayer'); } catch { return true; } };

export async function startLiveUpdates() {
  if (!NATIVE) return;
  const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
  // This bundle started fine – otherwise the updater rolls back to the previous one.
  try { await CapacitorUpdater.notifyAppReady(); } catch { /* ignore */ }
  // Remove older downloaded bundles so they don't take space.
  try {
    const { bundles } = await CapacitorUpdater.list();
    for (const b of bundles) if (Number(b.version) < BUNDLE_VERSION) await CapacitorUpdater.delete({ id: b.id });
  } catch { /* ignore */ }
  let started = false;
  const check = async () => {
    if (busy || !navigator.onLine) return;
    busy = true;
    const first = !started;
    started = true;
    try {
      const res = await fetch(`${URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const { version, url } = (await res.json()) as { version?: string; url?: string };
      if (!version || !url || Number(version) <= BUNDLE_VERSION) return;
      // Already downloaded (e.g. waiting for a restart)? Then just make sure it is next.
      const { bundles } = await CapacitorUpdater.list();
      const have = bundles.find((b) => b.version === version && b.status === 'success');
      // Downloaded on an earlier visit and the app has just started: switch at once (a quick reload at
      // start), instead of waiting until the app is left again.
      if (have && first && !midSession()) { await CapacitorUpdater.set({ id: have.id }); return; }
      const bundle = have ?? await CapacitorUpdater.download({ url, version });
      await CapacitorUpdater.next({ id: bundle.id });
      ready = bundle.id;
      try { localStorage.setItem('pelare.update.ready', version); } catch { /* ignore */ }
    } catch { /* offline or a bad file: try again next time */ } finally { busy = false; }
  };
  check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { check(); return; }
    // Out of sight: switch to the new bundle now, so the next look at the app already shows it.
    if (ready && !midSession()) CapacitorUpdater.set({ id: ready }).catch(() => { /* next start then */ });
  });
}
