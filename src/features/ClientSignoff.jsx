import { signedOffBy } from '../lib/clientAccess';
import { formatDate } from '../lib/jobDisplay';

export default function ClientSignoff({ job }) {
  const who = signedOffBy(job);
  return (
    <div className="text-emerald-300">
      Client signed off{who ? ` · ${who}` : ''}{job.clientSignedOffAt ? ` · ${formatDate(job.clientSignedOffAt)}` : ''}
    </div>
  );
}
