# Android development candidate

This is a separate Capacitor 8 app under ID `com.srisakthi.storesv3.dev`, using the accepted web bundle and exclusively the development Firebase. It bundles the web SDK and uses the Android system document picker for exports. Never install as or migrate a production app. No Play Store release, signing keys or production credentials.

Build from this folder: `npm install`, `npm run build`, `npx cap add android`, `npm run native`, `npx cap sync android`, then `cd android && ./gradlew assembleDebug`. Java 21 / Android SDK 36. The generated Android project is build output, not committed. The debug build must be tested on a real device, including login, navigation, file-picker imports and exports, back button, network loss and resumable operations. Choose a private storage location for backups; app backup and cleartext traffic are disabled. No automatic backup/restore or production rollout.
