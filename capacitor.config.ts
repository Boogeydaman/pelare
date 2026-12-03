import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'se.pelare.app',
  appName: 'Pelare',
  webDir: 'dist',
  backgroundColor: '#f3efe6',
  // Keeps GPS updates flowing when a run lasts longer than 5 minutes with the screen off (background-geolocation).
  android: { useLegacyBridge: true },
  plugins: {
    // Live updates (src/core/liveUpdate.ts): the app itself checks the update file on GitHub Pages and
    // downloads new web bundles – no Capgo cloud, no stats sent anywhere. A bundle that fails to start
    // is rolled back automatically; a new APK resets to the bundle inside it.
    CapacitorUpdater: { autoUpdate: false, statsUrl: '', resetWhenUpdate: true, appReadyTimeout: 15000 },
  },
};

export default config;
