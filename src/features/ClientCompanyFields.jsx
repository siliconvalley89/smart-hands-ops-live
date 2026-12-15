import { COMPANY_ACCESS_HINT, COMPANY_ACCESS_LABELS, companyHint } from '../lib/clientAccess';

const inputClass = 'w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-2 text-slate-100';

// Company name (an existing one, or a new one) and access level for a client login.
export default function ClientCompanyFields({ id, companies, companyName, companyAccess, onChange }) {
  return (
    <div className="grid gap-2">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1 text-sm text-slate-400">
          Company
          <input
            list={`${id}-companies`}
            value={companyName}
            onChange={(e) => onChange({ companyName: e.target.value })}
            placeholder="None"
            maxLength={120}
            className={inputClass}
          />
          <datalist id={`${id}-companies`}>
            {companies.map((company) => <option key={company.name} value={company.name} />)}
          </datalist>
        </label>
        <label className="grid gap-1 text-sm text-slate-400">
          Access at this company
          <select
            value={companyAccess || 'manager'}
            onChange={(e) => onChange({ companyAccess: e.target.value })}
            disabled={!companyName.trim()}
            className={`${inputClass} disabled:opacity-50`}
          >
            {Object.entries(COMPANY_ACCESS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-slate-400">{companyHint(companyName, companies)}</p>
      {companyName.trim() && <p className="text-xs text-slate-500">{COMPANY_ACCESS_HINT}</p>}
    </div>
  );
}
