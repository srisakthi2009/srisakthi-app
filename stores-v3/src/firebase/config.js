import { initializeApp, getApps } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

// Browser SDK configuration for the isolated Stores V3 development project.
// This is not a service account credential. Access is controlled by Auth and Rules.
export const DEV_PROJECT_ID = "srisakthi-stores-dev";
export const firebaseConfig = Object.freeze({
  apiKey: "AIzaSyCZqJjdFb-D9fX_G_oIbesLh0wHhTMVknY",
  authDomain: "srisakthi-stores-dev.firebaseapp.com",
  projectId: "srisakthi-stores-dev",
  storageBucket: "srisakthi-stores-dev.firebasestorage.app",
  messagingSenderId: "972537613112",
  appId: "1:972537613112:web:0af19630ff5fbd12d2cfcd"
});

export function assertDevConfig(config) {
  if (config.projectId !== DEV_PROJECT_ID ||
      config.authDomain !== DEV_PROJECT_ID + ".firebaseapp.com" ||
      config.appId !== firebaseConfig.appId ||
      config.apiKey !== firebaseConfig.apiKey) {
    throw new Error("Stores V3: refusing non-development Firebase configuration.");
  }
  return config;
}

assertDevConfig(firebaseConfig);
const appName = "stores-v3-dev";
const existing = getApps().find(app => app.name === appName);
if (existing) assertDevConfig(existing.options);
export const app = existing ?? initializeApp(firebaseConfig, appName);
export const auth = getAuth(app);
export const db = getFirestore(app);

// No automatic sign-in, no Firestore reads/writes, and no production fallback.
