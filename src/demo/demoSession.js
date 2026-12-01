import { useSyncExternalStore } from 'react';
import { httpsCallable } from 'firebase/functions';
import { signInWithCustomToken, signOut } from 'firebase/auth';
import { auth, functions } from '../firebase';

// Demo builds only. The shared access code and persona list live in memory for this tab:
// never in localStorage, sessionStorage or cookies, so a reload asks for the code again.
let state = { accessCode: '', personas: [] };
const listeners = new Set();

const setState = (next) => {
  state = next;
  listeners.forEach((listener) => listener());
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useDemoSession = () => useSyncExternalStore(subscribe, () => state);

// The first call on a fresh demo project also seeds it, which can take a minute.
const demoSignIn = (data) => httpsCallable(functions, 'demoSignIn', { timeout: 300000 })(data).then((result) => result.data);

export async function unlockDemo(accessCode) {
  const code = String(accessCode || '').trim();
  if (!code) throw new Error('Enter the demo access code.');
  const { personas } = await demoSignIn({ accessCode: code });
  setState({ accessCode: code, personas });
  return personas;
}

export async function signInAsPersona(personaKey) {
  if (!state.accessCode) throw new Error('Enter the demo access code first.');
  const { token } = await demoSignIn({ accessCode: state.accessCode, persona: personaKey });
  if (auth.currentUser) await signOut(auth);
  await signInWithCustomToken(auth, token);
}

export const lockDemo = () => setState({ accessCode: '', personas: [] });

// Our functions return readable messages; transport-level failures (service not reachable,
// not deployed, timed out) surface as bare codes such as "internal [0]", so replace those.
const BARE_SERVICE_ERROR = /^(internal|unavailable|not-found|deadline-exceeded)( \[\d+\])?$/;

export const demoErrorMessage = (error) => {
  const message = String(error?.message || '');
  if (String(error?.code || '').startsWith('functions/') && (!message || BARE_SERVICE_ERROR.test(message))) {
    return 'The demo service is not reachable right now. Try again in a minute.';
  }
  return message || 'Something went wrong. Try again.';
};
