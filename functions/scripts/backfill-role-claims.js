// The target project must be named explicitly: node scripts/backfill-role-claims.js --project <id>
const args = process.argv.slice(2);
const flagIndex = args.findIndex((arg) => arg === '--project' || arg.startsWith('--project='));
const projectId = flagIndex === -1
  ? ''
  : (args[flagIndex].includes('=') ? args[flagIndex].split('=')[1] : args[flagIndex + 1] || '');
if (!projectId || projectId.startsWith('-')) {
  console.error('Usage: node scripts/backfill-role-claims.js --project <firebase-project-id>');
  process.exit(1);
}

const admin = require('firebase-admin');

admin.initializeApp({
  credential: admin.credential.applicationDefault(),
  projectId,
});
console.log(`Backfilling role claims in project ${projectId}`);

(async () => {
  const snap = await admin.firestore().collection('users').get();
  let updated = 0;
  let skipped = 0;

  for (const doc of snap.docs) {
    const role = doc.data().role;
    const user = await admin.auth().getUser(doc.id).catch(() => null);
    if (!role || !user || user.customClaims?.role === role) {
      skipped += 1;
      continue;
    }
    await admin.auth().setCustomUserClaims(doc.id, { ...(user.customClaims || {}), role });
    updated += 1;
  }

  console.log(`Role claims set for ${updated} user(s); ${skipped} skipped out of ${snap.size}.`);
})();
