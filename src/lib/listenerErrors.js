// Firestore listener errors that mean "this user can no longer read this document", not that
// something is broken. They happen in normal use: a job is reassigned or completed, the user
// signs out or switches account while listeners are still attached, or (in the demo) a reset
// deletes and recreates the data. These must not raise the app's error banner.
export const isAccessLost = (error) => error?.code === 'permission-denied';

// True when a job-billing listener error should show "Unable to load job billing data."
export const billingErrorShowsBanner = (error) => !isAccessLost(error);
