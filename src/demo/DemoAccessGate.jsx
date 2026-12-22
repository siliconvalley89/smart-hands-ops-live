import { useState } from 'react';
import { KeyRound, LogIn } from 'lucide-react';
import { demoErrorMessage, signInAsPersona, unlockDemo, useDemoSession } from './demoSession';

// Demo builds replace the email/password login with a shared access code and one-click personas.
export default function DemoAccessGate({ footer }) {
  const { personas } = useDemoSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const unlock = async (event) => {
    event.preventDefault();
    setBusy('unlock');
    setError('');
    try {
      await unlockDemo(code);
      setCode('');
    } catch (err) {
      setError(demoErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const choose = async (key) => {
    setBusy(key);
    setError('');
    try {
      await signInAsPersona(key);
    } catch (err) {
      setError(demoErrorMessage(err));
      setBusy('');
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center gap-4 p-4">
      <div className="max-w-2xl w-full bg-slate-900 border border-slate-700 rounded-3xl p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="bg-amber-500 p-3 rounded-xl text-slate-950"><KeyRound size={24} /></div>
          <div>
            <h1 className="text-2xl font-bold">SV Smart Aide demo</h1>
            <p className="text-slate-400 text-sm">Guided demo with fictional data. Nothing is sent and no one is charged.</p>
          </div>
        </div>

        {!personas.length ? (
          <form onSubmit={unlock} className="space-y-4">
            <label htmlFor="demo-access-code" className="block text-slate-300 text-sm">Demo access code</label>
            <input
              id="demo-access-code"
              type="password"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100 outline-none"
            />
            {error && <div role="alert" className="rounded-2xl bg-red-900/50 p-3 text-red-200">{error}</div>}
            <button type="submit" disabled={busy === 'unlock'} className="w-full rounded-2xl bg-teal-600 px-4 py-3 text-white font-semibold hover:bg-teal-500 transition disabled:opacity-60">
              {busy === 'unlock' ? 'Checking… (the first visit prepares demo data)' : 'Continue'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-slate-300 text-sm">Choose a role to explore. You can switch roles any time from the demo banner.</p>
            {error && <div role="alert" className="rounded-2xl bg-red-900/50 p-3 text-red-200">{error}</div>}
            <div className="grid gap-3 sm:grid-cols-2">
              {personas.map((persona) => (
                <button
                  key={persona.key}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => choose(persona.key)}
                  className="text-left rounded-2xl border border-slate-700 bg-slate-800 p-4 hover:border-teal-500 hover:bg-slate-700 transition disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{persona.label}</span>
                    <LogIn size={16} className="text-teal-400" />
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">{persona.displayName}</div>
                  <div className="text-sm text-slate-300 mt-2">{busy === persona.key ? 'Signing in…' : persona.description}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {footer}
    </div>
  );
}
