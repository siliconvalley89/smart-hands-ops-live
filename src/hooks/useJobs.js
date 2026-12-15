import { useEffect, useState } from 'react';
import { collection, onSnapshot, doc, getCountFromServer, query, orderBy, limit, where } from 'firebase/firestore';
import { db } from '../firebase';
import { isFieldRole } from '../lib/roles';
import { signedInEmail } from '../lib/emails';
import { canSeeBilling, clientScope } from '../lib/clientAccess';
import { billingErrorShowsBanner, isAccessLost } from '../lib/listenerErrors';

const scopedCompletedConstraints = (profile, firebaseUser) => {
  const email = signedInEmail(profile, firebaseUser);
  if (isFieldRole(profile?.role)) return [where('assignedTechEmail', '==', email), where('billingMigrated', '==', true), where('status', '==', 'Completed')];
  if (profile?.role === 'client') {
    const scope = clientScope(profile, firebaseUser);
    return [where(scope.field, '==', scope.value), where('status', '==', 'Completed')];
  }
  return [where('status', '==', 'Completed')];
};

export default function useJobs({ profile, firebaseUser, showCompletedJobsPanel, completedLimit, expandedJobIds, setAppError }) {
  const [jobs, setJobs] = useState([]);
  const [jobBilling, setJobBilling] = useState({});
  const [jobPayments, setJobPayments] = useState({});
  const [jobConsumables, setJobConsumables] = useState({});
  const [detailStatus, setDetailStatus] = useState({});
  const [loading, setLoading] = useState(true);
  const [completedJobsData, setCompletedJobsData] = useState([]);
  const [completedLoading, setCompletedLoading] = useState(false);
  const [completedTotal, setCompletedTotal] = useState(0);

  // Per-job data belongs to the user who loaded it: drop it when a different user signs in
  // (including a demo persona switch), so nothing carries over between accounts.
  const userUid = firebaseUser?.uid || null;
  const userEmail = signedInEmail(profile, firebaseUser);
  const { field: scopeField, value: scopeValue } = clientScope(profile, firebaseUser);
  const hasBilling = canSeeBilling(profile);
  const [dataUid, setDataUid] = useState(userUid);
  if (dataUid !== userUid) {
    setDataUid(userUid);
    setJobBilling({});
    setJobPayments({});
    setJobConsumables({});
    setDetailStatus({});
    setCompletedJobsData([]);
  }

  useEffect(() => {
    if (!profile?.role) return () => {};

    // Only open jobs are streamed live; completed jobs are loaded on demand in pages
    let jobsQuery;
    // Security rules cannot be evaluated per-document for list queries, so tech/assistant queries must filter on billingMigrated
    if (profile.role === 'admin') {
      jobsQuery = query(collection(db, 'jobs'), where('status', '!=', 'Completed'));
    } else if (profile.role === 'adminAssistant') {
      jobsQuery = query(collection(db, 'jobs'), where('billingMigrated', '==', true), where('status', '!=', 'Completed'));
    } else if (isFieldRole(profile.role)) {
      jobsQuery = query(collection(db, 'jobs'), where('assignedTechEmail', '==', userEmail), where('billingMigrated', '==', true), where('status', '!=', 'Completed'));
    } else {
      jobsQuery = query(collection(db, 'jobs'), where(scopeField, '==', scopeValue), where('status', '!=', 'Completed'));
    }

    const unsubscribe = onSnapshot(
      jobsQuery,
      (snapshot) => {
        const toTime = (value) => {
          if (!value) return 0;
          if (value?.toDate) return value.toDate().getTime();
          const parsed = new Date(value).getTime();
          return Number.isNaN(parsed) ? 0 : parsed;
        };

        const jobItems = snapshot.docs
          .map((docItem) => ({ id: docItem.id, ...docItem.data() }))
          .sort((a, b) => toTime(b.createdAt) - toTime(a.createdAt));

        setJobs(jobItems);
        setLoading(false);
      },
      (error) => {
        console.error('Unable to load jobs snapshot', error);
        setJobs([]);
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
      setLoading(true);
    };
  }, [profile?.role, userEmail, scopeField, scopeValue]);

  // Closed-jobs total via a cheap server-side count; refreshed whenever the open set changes size
  useEffect(() => {
    if (!profile?.role || profile.role === 'adminAssistant') return;
    getCountFromServer(query(collection(db, 'jobs'), ...scopedCompletedConstraints(profile, firebaseUser)))
      .then((snap) => setCompletedTotal(snap.data().count))
      .catch((error) => console.error('Unable to count completed jobs', error));
  }, [profile, firebaseUser, jobs.length]);

  // Completed jobs: subscribe only while the panel is expanded, newest first, one page at a time
  useEffect(() => {
    if (!profile?.role || profile.role === 'adminAssistant' || !showCompletedJobsPanel) return () => {};
    const completedQuery = query(
      collection(db, 'jobs'),
      ...scopedCompletedConstraints(profile, firebaseUser),
      orderBy('createdAt', 'desc'),
      limit(completedLimit),
    );
    const unsubscribe = onSnapshot(
      completedQuery,
      (snapshot) => {
        setCompletedJobsData(snapshot.docs.map((docItem) => ({ id: docItem.id, ...docItem.data() })));
        setCompletedLoading(false);
      },
      (error) => {
        console.error('Unable to load completed jobs', error);
        setCompletedLoading(false);
      }
    );
    return () => {
      unsubscribe();
      setCompletedLoading(true);
    };
  }, [profile, firebaseUser, showCompletedJobsPanel, completedLimit]);

  // Per-job details load only for expanded open jobs and for the completed panel's jobs
  const openJobIds = new Set(jobs.map((job) => job.id));
  const detailJobIds = [...new Set([
    ...expandedJobIds.filter((id) => openJobIds.has(id)),
    ...completedJobsData.map((job) => job.id),
  ])].sort();
  const detailJobIdsKey = detailJobIds.join('|');

  useEffect(() => {
    if (!profile?.role) return () => {};
    const jobIds = detailJobIdsKey ? detailJobIdsKey.split('|') : [];
    const subscriptions = [];
    const markLoaded = (jobId, kind) => setDetailStatus((prev) => ({ ...prev, [jobId]: { ...prev[jobId], [kind]: true } }));

    jobIds.forEach((jobId) => {
      subscriptions.push(onSnapshot(
        collection(db, 'jobs', jobId, 'consumables'),
        (snapshot) => {
          setJobConsumables((prev) => ({
            ...prev,
            [jobId]: snapshot.docs.map((itemDoc) => ({ ...itemDoc.data(), id: itemDoc.id })),
          }));
          markLoaded(jobId, 'consumables');
        },
        (error) => {
          console.error(`Unable to load consumables for job ${jobId}`, error);
          // Access is lost when a job is reassigned or completed; the jobs listener removes it shortly after
          if (isAccessLost(error)) {
            setJobConsumables((prev) => ({ ...prev, [jobId]: [] }));
            markLoaded(jobId, 'consumables');
            return;
          }
          setAppError('Unable to load job consumables.');
        },
      ));

      if (hasBilling) {
        subscriptions.push(onSnapshot(
          doc(db, 'jobBilling', jobId),
          (snapshot) => {
            setJobBilling((prev) => ({
              ...prev,
              [jobId]: snapshot.exists() ? snapshot.data() : {},
            }));
            markLoaded(jobId, 'billing');
          },
          (error) => {
            console.error(`Unable to load billing data for job ${jobId}`, error);
            // Access lost (reassigned, signed out, persona switch, demo reset) is not a failure.
            if (!billingErrorShowsBanner(error)) {
              setJobBilling((prev) => ({ ...prev, [jobId]: {} }));
              markLoaded(jobId, 'billing');
              return;
            }
            setAppError('Unable to load job billing data.');
          },
        ));

        subscriptions.push(onSnapshot(
          collection(db, 'jobs', jobId, 'payments'),
          (snapshot) => {
            setJobPayments((prev) => ({
              ...prev,
              [jobId]: snapshot.docs.map((paymentDoc) => ({ ...paymentDoc.data(), id: paymentDoc.id })),
            }));
            markLoaded(jobId, 'payments');
          },
          (error) => {
            console.error(`Unable to load payments for job ${jobId}`, error);
            // Without this the job's details would wait forever for payments that can't load.
            if (isAccessLost(error)) {
              setJobPayments((prev) => ({ ...prev, [jobId]: [] }));
              markLoaded(jobId, 'payments');
            }
          },
        ));
      }
    });

    return () => {
      subscriptions.forEach((unsubscribe) => unsubscribe());
    };
  }, [detailJobIdsKey, profile?.role, hasBilling, setAppError]);

  const requiredDetails = hasBilling ? ['consumables', 'billing', 'payments'] : ['consumables'];
  const detailsReady = Object.fromEntries(detailJobIds.map((jobId) => [jobId, requiredDetails.every((kind) => detailStatus[jobId]?.[kind])]));

  const hasRole = Boolean(profile?.role);
  return {
    jobs: hasRole ? jobs : [],
    loading: hasRole && loading,
    jobBilling,
    jobPayments,
    jobConsumables,
    detailsReady,
    completedJobsData: hasRole ? completedJobsData : [],
    completedLoading: hasRole && completedLoading,
    completedTotal,
  };
}
