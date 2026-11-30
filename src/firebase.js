/* global __EXPECTED_PROJECT_ID__ */
import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { getAuth } from "firebase/auth";
import { getMessaging } from "firebase/messaging";
import { getFunctions } from "firebase/functions";
import { APP_ENV, IS_DEMO } from "./lib/appEnv";

// Firebase web config comes from the Vite mode's .env file (.env.production, .env.demo, ...).
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Runtime guard: __EXPECTED_PROJECT_ID__ is injected by vite.config.js for this build's
// environment. Refuse to start if it is missing or does not match the config above.
const expectedProjectId = typeof __EXPECTED_PROJECT_ID__ === 'undefined' ? undefined : __EXPECTED_PROJECT_ID__;
if (!expectedProjectId || firebaseConfig.projectId !== expectedProjectId) {
  throw new Error(`Firebase project mismatch for ${APP_ENV || 'unknown'} build; refusing to start.`);
}

// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const storage = getStorage(app);
export const auth = getAuth(app);
export const functions = getFunctions(app);

// Firebase Cloud Messaging — push notifications to staff and clients.
// Demo builds never register for push, so there is no messaging instance or VAPID key.
export const VAPID_KEY = IS_DEMO ? '' : import.meta.env.VITE_FIREBASE_VAPID_KEY || '';
export const messaging = IS_DEMO ? null : getMessaging(app);
