// Corrects client emails saved with capitals or stray spaces, so clients see their earlier records.
// Dry run by default: lists what would change and writes nothing. Add --apply to write.
//   node scripts/backfill-client-emails.js --project <firebase-project-id> [--apply]
// Needs Google application default credentials (gcloud auth application-default login).
// Only email fields change, so no client email, push or schedule trigger fires; each corrected
// job gets an audit log entry. Safe to run again.
const { normalizeEmail } = require('../emails');

const CLIENT_EMAIL_COLLECTIONS = ['jobs', 'quotes', 'maintenanceContracts'];

// The corrected value, or null when the stored one is already right (or there is none).
function correctedEmail(value) {
  if (typeof value !== 'string' || !value) return null;
  const email = normalizeEmail(value);
  return email === value ? null : email;
}

async function findCorrections(db) {
  const corrections = [];
  const staffToReview = [];
  const users = await db.collection('users').select('email', 'role').get();
  for (const doc of users.docs) {
    const from = doc.get('email');
    const to = correctedEmail(from);
    if (to === null) continue;
    if (doc.get('role') === 'client') corrections.push({ doc, field: 'email', from, to });
    // A technician's email is also on their technician record and every job assigned to them, and
    // changing those sends notifications, so staff accounts are only listed.
    else staffToReview.push({ path: doc.ref.path, role: doc.get('role') || 'no role', email: from });
  }
  // After the users: correcting a job links it to its client's company, which is found by their email
  for (const name of CLIENT_EMAIL_COLLECTIONS) {
    const snap = await db.collection(name).select('clientEmail').get();
    for (const doc of snap.docs) {
      const from = doc.get('clientEmail');
      const to = correctedEmail(from);
      if (to !== null) corrections.push({ doc, field: 'clientEmail', from, to });
    }
  }
  return { corrections, staffToReview };
}

// Skips a record that someone changed after it was read; the next run picks it up.
async function applyCorrections(corrections) {
  let updated = 0;
  const skipped = [];
  for (const { doc, field, to } of corrections) {
    try {
      await doc.ref.update({ [field]: to }, { lastUpdateTime: doc.updateTime });
      updated += 1;
    } catch (err) {
      skipped.push(`${doc.ref.path}: ${err.message}`);
    }
  }
  return { updated, skipped };
}

async function main(args) {
  const flagIndex = args.findIndex((arg) => arg === '--project' || arg.startsWith('--project='));
  const projectId = flagIndex === -1
    ? ''
    : (args[flagIndex].includes('=') ? args[flagIndex].split('=')[1] : args[flagIndex + 1] || '');
  if (!projectId || projectId.startsWith('-')) {
    console.error('Usage: node scripts/backfill-client-emails.js --project <firebase-project-id> [--apply]');
    return 1;
  }
  const apply = args.includes('--apply');

  const { initializeApp } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  initializeApp({ projectId });
  console.log(`${apply ? 'Correcting' : 'Dry run: checking'} client emails in project ${projectId}`);

  const { corrections, staffToReview } = await findCorrections(getFirestore());
  for (const { doc, field, from, to } of corrections) console.log(`  ${doc.ref.path} ${field}: "${from}" -> "${to}"`);
  for (const { path, role, email } of staffToReview) console.log(`  Review by hand, not changed: ${path} (${role}) "${email}"`);

  if (!apply) {
    console.log(`${corrections.length} record(s) need correcting. Nothing was written.${corrections.length ? ' Run again with --apply to correct them.' : ''}`);
    return 0;
  }
  const { updated, skipped } = await applyCorrections(corrections);
  for (const line of skipped) console.error(`  Skipped ${line}`);
  console.log(`${updated} record(s) corrected, ${skipped.length} skipped.`);
  return skipped.length ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = { correctedEmail };
