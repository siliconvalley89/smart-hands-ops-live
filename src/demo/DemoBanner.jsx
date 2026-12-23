import { useEffect, useState } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { ChevronUp, FlaskConical, RotateCcw } from 'lucide-react';
import { auth, functions } from '../firebase';
import { demoErrorMessage, signInAsPersona, unlockDemo, useDemoSession } from './demoSession';

const BANNER_HEIGHT = '44px';

// Demo builds only: persistent, non-dismissible environment banner on every view, with the
// role switcher and (for admins) the Reset demo data button. It can shrink to a pill for
// clean video framing, but never disappears.
export default function DemoBanner() {
  const { accessCode, personas } = useDemoSession();
  const [collapsed, setCollapsed] = useState(false);
  const [role, setRole] = useState(null);
  const [personaKey, setPersonaKey] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => onIdTokenChanged(auth, async (user) => {
    const clear = () => {
      setRole(null);
      setPersonaKey(null);
    };
    if (!user) return clear();
    try {
      const { claims } = await user.getIdTokenResult();
      setRole(claims.role || null);
      // Set by demoSignIn; several personas share the client role.
      setPersonaKey(claims.demoPersona || null);
    } catch {
      clear();
    }
  }), []);

  const current = personas.some((p) => p.key === personaKey) ? personaKey : '';

  // Sticky app headers offset themselves by this height (see the nav in App.jsx).
  useEffect(() => {
    document.documentElement.style.setProperty('--demo-banner-h', collapsed ? '0px' : BANNER_HEIGHT);
  }, [collapsed]);

  const run = async (key, action) => {
    setBusy(key);
    setMessage('');
    try {
      await action();
    } catch (err) {
      setMessage(demoErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const switchTo = (personaKey) => run('switch', () => signInAsPersona(personaKey));
  const unlock = (event) => {
    event.preventDefault();
    run('unlock', async () => {
      await unlockDemo(code);
      setCode('');
    });
  };
  const reset = () => {
    if (!window.confirm('Reset all demo data to the original sample set? Changes made in this demo are discarded.')) return;
    run('reset', async () => {
      await httpsCallable(functions, 'resetDemoData', { timeout: 540000 })();
      setMessage('Demo data reset.');
    });
  };

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className="fixed bottom-4 left-4 z-[60] flex items-center gap-1.5 rounded-full border-2 border-slate-950 bg-amber-400 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-slate-950 shadow-lg"
        aria-label="Demo environment. Show demo banner"
      >
        <FlaskConical size={14} /> Demo
      </button>
    );
  }

  return (
    <div
      role="region"
      aria-label="Demo environment"
      style={{ height: BANNER_HEIGHT, borderImage: 'repeating-linear-gradient(135deg, #0f172a 0 10px, #fbbf24 10px 20px) 4' }}
      className="sticky top-0 z-[60] flex items-center gap-3 overflow-x-auto border-b-4 border-solid bg-amber-400 px-4 text-slate-950"
    >
      <FlaskConical size={18} className="shrink-0" />
      <span className="shrink-0 font-black uppercase tracking-wider text-sm">Demo environment</span>
      <span className="hidden lg:inline truncate text-xs font-medium">Fictional data. No emails, texts, push notifications or payments are sent.</span>
      <span className="shrink-0 text-xs font-semibold">Demo GPS: simulated at job site</span>

      <div className="ml-auto flex shrink-0 items-center gap-2 text-xs font-semibold">
        {message && <span role="status" className="max-w-[16rem] truncate">{message}</span>}

        {role && personas.length > 0 && (
          <label className="flex items-center gap-1">
            <span className="hidden sm:inline">View as</span>
            <select
              value={current}
              disabled={busy === 'switch'}
              onChange={(e) => switchTo(e.target.value)}
              className="rounded-lg border border-slate-950 bg-amber-100 px-2 py-1 text-slate-950"
            >
              {!current && <option value="">Choose role</option>}
              {personas.map((persona) => <option key={persona.key} value={persona.key}>{persona.label}</option>)}
            </select>
          </label>
        )}

        {role && !accessCode && (
          <form onSubmit={unlock} className="flex items-center gap-1">
            <input
              type="password"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Access code to switch roles"
              aria-label="Demo access code"
              className="w-44 rounded-lg border border-slate-950 bg-amber-100 px-2 py-1 text-slate-950 placeholder:text-slate-600"
            />
            <button type="submit" disabled={busy === 'unlock'} className="rounded-lg bg-slate-950 px-2 py-1 text-amber-300">Unlock</button>
          </form>
        )}

        {role === 'admin' && (
          <button type="button" onClick={reset} disabled={busy === 'reset'} className="flex items-center gap-1 rounded-lg bg-slate-950 px-2 py-1 text-amber-300 disabled:opacity-60">
            <RotateCcw size={14} /> {busy === 'reset' ? 'Resetting…' : 'Reset demo data'}
          </button>
        )}

        <button type="button" onClick={() => setCollapsed(true)} aria-label="Shrink demo banner" className="rounded-lg p-1 hover:bg-amber-300">
          <ChevronUp size={16} />
        </button>
      </div>
    </div>
  );
}
