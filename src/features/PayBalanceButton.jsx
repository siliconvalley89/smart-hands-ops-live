import { useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { CreditCard } from 'lucide-react';
import { functions } from '../firebase';

export default function PayBalanceButton({ job, role, balance }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (notice) return <div role="status" className="text-xs text-amber-200">{notice}</div>;
  if (role !== 'client' || job.billingMigrated !== true || job.invoiceSent !== true || !(balance > 0)) return null;

  const pay = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await httpsCallable(functions, 'createPaymentCheckout')({ jobId: job.id });
      // Demo and emulator projects simulate the payment instead of opening Stripe Checkout.
      if (data.simulated) {
        setNotice(`Demo Mode: Payment of $${Number(data.amount || 0).toFixed(2)} simulated — no card charged.`);
        return;
      }
      window.location.assign(data.url);
    } catch (err) {
      console.error('Online payment checkout failed', err);
      setError(err.message || 'Unable to start online payment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="rounded-2xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition flex items-center gap-2 disabled:opacity-60"
      >
        <CreditCard size={16} /> {busy ? 'Opening secure checkout…' : `Pay $${balance.toFixed(2)} online`}
      </button>
      {error && <div className="text-xs text-red-300">{error}</div>}
    </div>
  );
}
