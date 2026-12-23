import React, { useState, useEffect, lazy, Suspense } from 'react';
import { db, storage, auth, functions } from './firebase';
import { httpsCallable } from 'firebase/functions';
import { collection, deleteDoc, deleteField, doc, updateDoc, setDoc, writeBatch, getDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import {
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  sendEmailVerification,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  sendPasswordResetEmail,
} from 'firebase/auth';
import logoPath from './assets/sv-smart-dispatch-logo.jpg';
import { isJobDispatched, isJobAssigned, isJobMovable, findTechConflict, conflictMessage, getJobWindow, JOB_WINDOW_MS } from './lib/jobTime';
import { rescheduleProblem } from './lib/reschedule';
import { addPacificDays, formatPacific, pacificDayOf, pacificInputToMillis, pacificMinuteMs } from './lib/pacificTime';
import { calculateDistanceMiles } from './lib/geo';
import { geocodeAddress } from './lib/geocode';
import { normalizeEmail, signedInEmail } from './lib/emails';
import { canSeeBilling, clientCanApprove, clientScope, companyCounts } from './lib/clientAccess';
import { smsConsentRecord } from './lib/smsConsent';
import { PHOTO_MAX_DIMENSION, PHOTO_JPEG_QUALITY, downloadPhotoFile, fileToSquareDataUrl, compressPhotoForUpload } from './lib/media';
import { attachmentType, canUploadJobAttachment } from './lib/attachments';
import { prepareBadge, generateBadgePdf } from './lib/badge';
import { uploadInvoicePdf } from './lib/invoice';
import serviceTerms from './lib/serviceTerms.json';
import { newInvoiceDates } from './lib/invoiceTerms';
import useAuthProfile from './hooks/useAuthProfile';
import useJobs from './hooks/useJobs';
import useTechs from './hooks/useTechs';
import useParts from './hooks/useParts';
import useUsers from './hooks/useUsers';
import { getBreakReturnTime, getBreakStartBlock, getCheckoutBlockReason, isOnBreak } from './lib/jobDisplay';

const ACTIVE_PAGE_SIZE = 50;
const EMPTY_ACCOUNT = { name: '', email: '', password: '', role: 'tech', phone: '', location: '', companyName: '', companyAccess: 'manager' };
import TechNameWithPhoto from './features/TechNameWithPhoto';
import ActiveJobs from './features/ActiveJobs';
import SchedulingBoard from './features/SchedulingBoard';
import AssetHistory from './features/AssetHistory';
import QuotesPanel from './features/QuotesPanel';
import ReviewsPanel from './features/ReviewsPanel';
import ClientQuotes from './features/ClientQuotes';
import PaymentReturnBanner from './features/PaymentReturnBanner';
import CompletedJobs from './features/CompletedJobs';
import RequestForm from './features/RequestForm';
import WebsiteIntakePanel from './features/WebsiteIntakePanel';
import TodayJobs from './features/TodayJobs';
import RescheduleRequests from './features/RescheduleRequests';
import { isFieldRole, requiresEmailVerification, roleLabel } from './lib/roles';
import { BUSINESS_NAME, APP_DISPLAY_NAME } from './lib/branding';
import {
  Briefcase,
  Wrench,
  Clock,
  MapPin,
  Trash2,
  Camera,
  Loader2,
  Lock,
  LogOut,
  List,
  CheckCircle,
  FileText,
  Shield,
  Download,
} from 'lucide-react';

const ReceivablesSection = lazy(() => import('./features/ReceivablesSection'));
const Accounts = lazy(() => import('./features/Accounts'));
const AuditLog = lazy(() => import('./features/AuditLog'));
const TimesheetExport = lazy(() => import('./features/TimesheetExport'));
const LeadPipelinePanel = lazy(() => import('./features/LeadPipelinePanel'));
const ManagementOverview = lazy(() => import('./features/ManagementOverview'));
const ReportsPanel = lazy(() => import('./features/ReportsPanel'));
const PartsInventory = lazy(() => import('./features/PartsInventory'));
// Demo builds only; Vite drops this import from production bundles.
const DemoOutboxToasts = import.meta.env.VITE_APP_ENV === 'demo'
  ? lazy(() => import('./features/DemoOutboxToasts'))
  : null;
// Demo builds sign in with a shared access code and one-click personas instead of passwords.
const DemoAccessGate = import.meta.env.VITE_APP_ENV === 'demo'
  ? lazy(() => import('./demo/DemoAccessGate'))
  : null;
// Demo builds give admins a log of everything that would have been sent in production.
const SimulatedNotifications = import.meta.env.VITE_APP_ENV === 'demo'
  ? lazy(() => import('./demo/SimulatedNotifications'))
  : null;
const DispatchMap = lazy(() => import('./features/DispatchMap'));
const MaintenanceContracts = lazy(() => import('./features/MaintenanceContracts'));
const LazyFallback = <p className="text-sm text-slate-400">Loading…</p>;



const legalContent = {
  terms: {
    title: 'Terms and Conditions',
    path: serviceTerms.path,
    body: 'Use of SV Smart Aide is subject to these terms. You agree to provide accurate request and account information, keep your login credentials secure, and use the service only for lawful business purposes. Job chat messages are for coordinating the work on your request only, so do not use them to report an emergency; call the phone number on file instead. Service availability, scheduling, pricing, and job completion are subject to confirmation by Silicon Valley Smart Hands LLC.',
  },
  sms: {
    title: 'SMS Consent',
    path: '/terms.html',
    body: 'By checking the SMS consent box on a service request, you agree to receive service-related text messages from Silicon Valley Smart Hands LLC, including scheduling updates, technician arrival notices, job status messages, and notices of new chat messages about your service. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of purchase, and you can withdraw it at any time.',
  },
  privacy: {
    title: 'Privacy Policy',
    path: '/privacy-policy.html',
    body: 'We collect the information needed to manage service requests, accounts, scheduling, payments, communications, and job chat messages between our staff and the technicians assigned to your job. We use it to provide and improve our services, protect accounts, and communicate about requested work. Chat messages are kept with the job record and shared only with the staff and technicians working on that job and the service providers that run our systems. We do not sell personal information or chat messages. Contact Silicon Valley Smart Hands LLC with privacy questions or requests. Our full policy also explains separate job and billing contacts, authorized company access, files, payment records, optional analytics and your privacy choices.',
  },
};

function LegalFooter() {
  const [activeDocument, setActiveDocument] = useState(null);

  return (
    <>
      <footer className="border-t border-slate-700 bg-slate-950 px-4 py-6 text-center text-sm text-slate-400">
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          <button type="button" onClick={() => setActiveDocument('terms')} className="hover:text-white transition">Terms and Conditions</button>
          <button type="button" onClick={() => setActiveDocument('sms')} className="hover:text-white transition">SMS Consent</button>
          <button type="button" onClick={() => setActiveDocument('privacy')} className="hover:text-white transition">Privacy Policy</button>
        </div>
        <p className="mt-3 text-xs text-slate-500">(c) {new Date().getFullYear()} {BUSINESS_NAME}</p>
      </footer>

      {activeDocument && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" role="presentation" onClick={() => setActiveDocument(null)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="legal-document-title"
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-6 text-left shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2 id="legal-document-title" className="text-xl font-bold text-white">{legalContent[activeDocument].title}</h2>
              <button type="button" onClick={() => setActiveDocument(null)} className="text-slate-400 hover:text-white" aria-label="Close legal document">Close</button>
            </div>
            <p className="mt-5 leading-7 text-slate-300">{legalContent[activeDocument].body}</p>
            <a href={legalContent[activeDocument].path} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block text-sm font-semibold text-teal-300 underline">Read full {legalContent[activeDocument].title}</a>
          </section>
        </div>
      )}
    </>
  );
}

function App() {
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [appError, setAppError] = useState('');
  const { authReady, firebaseUser, setFirebaseUser, profile, setProfile } = useAuthProfile(setAppError);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const askConfirm = (message, confirmLabel = 'Delete') => new Promise((resolve) => {
    setConfirmDialog({ message, confirmLabel, resolve });
  });
  const closeConfirm = (result) => {
    confirmDialog?.resolve(result);
    setConfirmDialog(null);
  };
  const [uploadingId, setUploadingId] = useState(null);
  const [uploadingFilesId, setUploadingFilesId] = useState(null);
  const [requestForm, setRequestForm] = useState({ name: '', email: '', phone: '', location: '', service: '', details: '', serialNumber: '', scheduledFor: '', scheduledEndTime: '', smsConsent: false });
  const [requestSuccess, setRequestSuccess] = useState('');
  const [requestError, setRequestError] = useState('');
  const [newConsumable, setNewConsumable] = useState({ description: '', qty: 1, unitPrice: '', partId: '' });
  const [serviceFeeInputs, setServiceFeeInputs] = useState({});
  const [consumableEdits, setConsumableEdits] = useState({});
  const [newAccount, setNewAccount] = useState(EMPTY_ACCOUNT);
  const [accountMessage, setAccountMessage] = useState('');
  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' });
  const [passwordMessage, setPasswordMessage] = useState('');
  const [assignments, setAssignments] = useState({});
  const [userRoleEdits, setUserRoleEdits] = useState({});
  const [showAddUserPanel, setShowAddUserPanel] = useState(false);
  const [showUsersPanel, setShowUsersPanel] = useState(false);
  const [expandedJobIds, setExpandedJobIds] = useState([]);
  const [completedLimit, setCompletedLimit] = useState(25);
  const [activeLimit, setActiveLimit] = useState(ACTIVE_PAGE_SIZE);
  const [showJobsPanel, setShowJobsPanel] = useState(false);
  const [showReceivablesPanel, setShowReceivablesPanel] = useState(false);
  const [showCompletedJobsPanel, setShowCompletedJobsPanel] = useState(false);
  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState('All');
  const [completedSearch, setCompletedSearch] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [resetError, setResetError] = useState('');
  const [showResetForm, setShowResetForm] = useState(false);
  const [profilePhotoUploadBusy, setProfilePhotoUploadBusy] = useState(false);
  const [badgeViewUrl, setBadgeViewUrl] = useState(null);
  const [geoEventBusyJobId, setGeoEventBusyJobId] = useState(null);

  const [savedRoles, setSavedRoles] = useState({});
  const [requestFormOpen, setRequestFormOpen] = useState(false);
  const [staffTab, setStaffTab] = useState('dispatch');

  // A different signed-in user (sign-out, or switching demo personas without the logout button)
  // starts from a clean view: no error banner, expanded cards or open panels from the last user.
  const signedInUid = firebaseUser?.uid || null;
  const [viewUid, setViewUid] = useState(signedInUid);
  if (viewUid !== signedInUid) {
    setViewUid(signedInUid);
    setAppError('');
    setExpandedJobIds([]);
    setShowJobsPanel(false);
    setShowCompletedJobsPanel(false);
    setShowAddUserPanel(false);
    setShowUsersPanel(false);
    setRequestFormOpen(false);
    setStaffTab('dispatch');
  }
  const [editingJobId, setEditingJobId] = useState(null);
  const [jobEdits, setJobEdits] = useState({});
  const [verifyMessage, setVerifyMessage] = useState('');
  const [verifySending, setVerifySending] = useState(false);
  const [showNativeVerification, setShowNativeVerification] = useState(false);

  const { jobs, loading, jobBilling, jobPayments, jobConsumables, detailsReady, completedJobsData, completedLoading, completedTotal } = useJobs({ profile, firebaseUser, showCompletedJobsPanel, completedLimit, expandedJobIds, setAppError });
  const COMPLETED_PAGE_SIZE = 25;

  const canReadTechs = profile?.role === 'admin' || profile?.role === 'adminAssistant';
  const techs = useTechs(canReadTechs);
  const canReadParts = profile?.role === 'admin' || profile?.role === 'adminAssistant' ||
    (['tech', 'seniorConsultant'].includes(profile?.role) && firebaseUser?.emailVerified === true);
  const parts = useParts(canReadParts);

  useEffect(() => {
    if (!isFieldRole(profile?.role) || !profile.profilePhotoUrl || !firebaseUser?.uid) return;
    const techRef = doc(db, 'technicians', firebaseUser.uid);
    getDoc(techRef)
      .then((snap) => {
        if (snap.exists() && snap.data().profilePhotoUrl !== profile.profilePhotoUrl) {
          return updateDoc(techRef, { profilePhotoUrl: profile.profilePhotoUrl });
        }
      })
      .catch((e) => console.warn('Tech photo sync failed', e));
  }, [profile?.role, profile?.profilePhotoUrl, firebaseUser?.uid]);

  const users = useUsers(profile);

  const clientPrefill = profile?.role === 'client'
    ? [profile.displayName || '', profile.email || firebaseUser?.email || ''].join('\n')
    : null;
  const [appliedClientPrefill, setAppliedClientPrefill] = useState(null);
  if (clientPrefill !== appliedClientPrefill) {
    setAppliedClientPrefill(clientPrefill);
    if (clientPrefill !== null) {
      setRequestForm((prev) => ({
        ...prev,
        name: profile.displayName || prev.name,
        email: profile.email || firebaseUser?.email || prev.email,
      }));
    }
  }

  const login = async () => {
    setLoginError('');
    try {
      await signInWithEmailAndPassword(auth, loginEmail.trim(), loginPassword.trim());
      setLoginEmail('');
      setLoginPassword('');
    } catch (error) {
      console.error('Login failed', error);
      setLoginError('Login failed. Check your email and password.');
    }
  };

  const sendReset = async () => {
    setResetError('');
    setResetSent(false);
    if (!resetEmail.trim()) { setResetError('Enter your email address.'); return; }
    try {
      await sendPasswordResetEmail(auth, resetEmail.trim());
      setResetSent(true);
    } catch (error) {
      if (error.code === 'auth/user-not-found') setResetSent(true);
      else setResetError('Could not send reset email. Please try again later.');
    }
  };


  const logout = async () => {
    setShowAddUserPanel(false);
    setShowUsersPanel(false);
    setExpandedJobIds([]);
    setShowJobsPanel(false);
    setShowCompletedJobsPanel(false);
    setRequestFormOpen(false);
    await firebaseSignOut(auth);
    setProfile(null);
    setFirebaseUser(null);
  };

  const submitRequest = async (event) => {
    event.preventDefault();
    setRequestError('');
    setRequestSuccess('');

    const resolvedClientEmail = profile?.role === 'client'
      ? signedInEmail(profile, firebaseUser)
      : normalizeEmail(requestForm.email);
    const resolvedClientName = profile?.role === 'client'
      ? (profile.displayName || requestForm.name)
      : requestForm.name;

    if (!resolvedClientName || !resolvedClientEmail || !requestForm.phone || !requestForm.location || !requestForm.service) {
      setRequestError('Please complete all required fields.');
      return;
    }

    try {
      const geo = await geocodeAddress(requestForm.location);
      const scheduledMs = pacificInputToMillis(requestForm.scheduledFor);
      const scheduledDate = scheduledMs != null ? new Date(scheduledMs) : null;
      let scheduledEndDate = null;
      if (scheduledDate && requestForm.scheduledEndTime) {
        const [h, m] = requestForm.scheduledEndTime.split(':').map(Number);
        const startDay = pacificDayOf(scheduledMs);
        let endMs = pacificMinuteMs(startDay, h * 60 + m);
        // An end time at or before the start time means the job rolls overnight into the next day
        if (endMs <= scheduledMs) endMs = pacificMinuteMs(addPacificDays(startDay, 1), h * 60 + m);
        scheduledEndDate = new Date(endMs);
      }
      // The assignTechOnJobCreate function assigns the technician after the job is created
      const batch = writeBatch(db);
      batch.set(doc(collection(db, 'jobs')), {
        client: resolvedClientName,
        clientEmail: resolvedClientEmail,
        clientPhone: requestForm.phone,
        location: geo.displayName,
        rawLocation: requestForm.location,
        lat: geo.lat,
        lng: geo.lng,
        task: requestForm.service,
        details: requestForm.details,
        serialNumber: requestForm.serialNumber || '',
        scheduledFor: scheduledDate,
        scheduledEnd: scheduledEndDate,
        status: 'Pending',
        createdByRole: profile.role,
        // Lets colleagues see it at once; stampClientJob sets the company on every other job
        ...(profile.role === 'client' && profile.companyId ? { companyId: profile.companyId } : {}),
        billingMigrated: true,
        invoiceSent: false,
        clientSignedOff: false,
        createdAt: new Date(),
        updatedBy: firebaseUser?.email,
      });
      if (profile?.role === 'client' && requestForm.smsConsent) {
        batch.set(doc(collection(db, 'smsConsents')), smsConsentRecord(requestForm.phone, firebaseUser?.email));
      }
      await batch.commit();
      setRequestSuccess('Request submitted.');
      setRequestForm({
        name: profile?.role === 'client' ? (profile.displayName || '') : '',
        email: profile?.role === 'client' ? (profile.email || firebaseUser?.email || '') : '',
        phone: '',
        location: '',
        service: '',
        details: '',
        serialNumber: '',
        scheduledFor: '',
        scheduledEndTime: '',
        smsConsent: false,
      });
    } catch (error) {
      console.error('Submit request failed', error);
      setRequestError(error.message || 'Failed to submit request.');
    }
  };

  const createAccount = async () => {
    setAccountMessage('');
    if (!newAccount.name || !newAccount.email || !newAccount.password || !newAccount.role) {
      setAccountMessage('Please fill all required account fields.');
      return;
    }
    if (isFieldRole(newAccount.role) && !newAccount.location) {
      setAccountMessage('Please enter a base location for field staff accounts.');
      return;
    }

    // Locate the base address first so a failed lookup can't create a technician without coordinates
    let techGeo = null;
    if (isFieldRole(newAccount.role)) {
      try {
        techGeo = await geocodeAddress(newAccount.location);
      } catch (error) {
        console.error('Technician address lookup failed', error);
        setAccountMessage('Unable to locate that base address. Include the street, city, and state, then try again.');
        return;
      }
    }

    try {
      await httpsCallable(functions, 'createStaffAccount')({
        email: newAccount.email.trim(),
        password: newAccount.password.trim(),
        name: newAccount.name.trim(),
        role: newAccount.role,
        phone: newAccount.phone || '',
        ...(newAccount.role === 'client' && { companyName: newAccount.companyName, companyAccess: newAccount.companyAccess }),
        ...(techGeo && {
          location: techGeo.displayName,
          rawLocation: newAccount.location,
          lat: techGeo.lat,
          lng: techGeo.lng,
        }),
      });
      setAccountMessage('Account created successfully.');
      setNewAccount(EMPTY_ACCOUNT);
    } catch (error) {
      console.error('Create account failed', error);
      setAccountMessage(error.message || 'Unable to create account.');
    }
  };

  const changeMyPassword = async () => {
    setPasswordMessage('');
    if (!passwordForm.current || !passwordForm.next || !passwordForm.confirm) {
      setPasswordMessage('Please fill current and new password fields.');
      return;
    }
    if (passwordForm.next !== passwordForm.confirm) {
      setPasswordMessage('New password and confirmation do not match.');
      return;
    }
    if (passwordForm.next.length < 6) {
      setPasswordMessage('New password must be at least 6 characters.');
      return;
    }

    try {
      const currentUser = auth.currentUser;
      if (!currentUser?.email) {
        setPasswordMessage('No signed-in user was found. Please sign in again.');
        return;
      }
      const credential = EmailAuthProvider.credential(currentUser.email, passwordForm.current);
      await reauthenticateWithCredential(currentUser, credential);
      await updatePassword(currentUser, passwordForm.next);
      // Clear the flag permanently in Firestore so section stays hidden after refresh
      const userRef = doc(db, 'users', currentUser.uid);
      await updateDoc(userRef, { mustChangePassword: false });
      setProfile((prev) => ({ ...prev, mustChangePassword: false }));
      setPasswordForm({ current: '', next: '', confirm: '' });
      setPasswordMessage('Password updated successfully.');
    } catch (error) {
      console.error('Password update failed', error);
      setPasswordMessage('Unable to update password. Verify your current password and try again.');
    }
  };

  const getCurrentCoordinates = async () => {
    if (!navigator.geolocation) {
      throw new Error('Geolocation is not supported by this browser.');
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          resolve({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });
        },
        (error) => reject(error),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 }
      );
    });
  };

  const recordTechGeoEvent = async (job, eventType) => {
    setAppError('');
    if (eventType === 'checkOut') {
      const blockReason = getCheckoutBlockReason(job);
      if (blockReason) {
        setAppError(blockReason);
        return;
      }
    }
    if (eventType === 'breakStart') {
      const blockBreak = getBreakStartBlock(job);
      if (blockBreak) {
        setAppError(blockBreak.message);
        return;
      }
    }
    if (eventType === 'breakEnd') {
      const returnAt = getBreakReturnTime(job);
      if (returnAt && Date.now() < returnAt) {
        setAppError(`You can clock back in at ${formatPacific(returnAt, { hour: 'numeric', minute: '2-digit' })}. Breaks must last at least 30 minutes.`);
        return;
      }
    }
    try {
      setGeoEventBusyJobId(job.id);
      // Compile-time demo branch: fictional coordinates only; no device-location request.
      // The existing Firebase build/runtime project guards prevent cross-environment use.
      const coords = import.meta.env.VITE_APP_ENV === 'demo'
        ? (await import('./demo/simulatedGps')).simulatedGps(job)
        : await getCurrentCoordinates();

      // Geofence: require tech to be within 1,000 ft of the job site for check-in / check-out (admins can override per job)
      if ((eventType === 'checkIn' || eventType === 'checkOut') && job.lat != null && job.lng != null && !job.geofenceOverride) {
        const distMiles = calculateDistanceMiles(job.lat, job.lng, coords.lat, coords.lng);
        const distFeet = Math.round(distMiles * 5280);
        if (distFeet > 1000) {
          setAppError(`You must be within 1,000 ft of the site to ${eventType === 'checkIn' ? 'check in' : 'check out'}. You are currently ${distFeet.toLocaleString()} ft away.`);
          return;
        }
      }

      const payload = {
        updatedAt: new Date(),
        updatedBy: firebaseUser?.email,
      };

      if (eventType === 'checkIn') {
        payload.checkInAt = new Date();
        payload.checkInLat = coords.lat;
        payload.checkInLng = coords.lng;
        payload.checkInTechEmail = job.assignedTechEmail || '';
        payload.checkInTechName = job.assignedTechName || '';
        payload.status = 'On Site';
        payload.statusUpdatedByRole = profile.role;
      }

      if (eventType === 'checkOut') {
        payload.checkOutAt = new Date();
        payload.checkOutLat = coords.lat;
        payload.checkOutLng = coords.lng;
      }

      if (eventType === 'breakStart') {
        const existing = Array.isArray(job.breaks) ? job.breaks : [];
        payload.breaks = [...existing, { startAt: new Date(), startLat: coords.lat, startLng: coords.lng }];
      }

      if (eventType === 'breakEnd') {
        const existing = Array.isArray(job.breaks) ? [...job.breaks] : [];
        let lastOpenIdx = -1;
        for (let i = existing.length - 1; i >= 0; i--) {
          if (existing[i].startAt && !existing[i].endAt) { lastOpenIdx = i; break; }
        }
        if (lastOpenIdx >= 0) {
          existing[lastOpenIdx] = { ...existing[lastOpenIdx], endAt: new Date(), endLat: coords.lat, endLng: coords.lng };
        }
        payload.breaks = existing;
      }

      await updateDoc(doc(db, 'jobs', job.id), payload);
    } catch (error) {
      console.error('Unable to record geotag event', error);
      setAppError(import.meta.env.VITE_APP_ENV === 'demo'
        ? 'Unable to record demo GPS event. Check that the fictional job has a mapped site and retry.'
        : 'Unable to record geotag event. Please allow location access and retry.');
    } finally {
      setGeoEventBusyJobId(null);
    }
  };

  const updateUserRole = async (userItem) => {
    const nextRole = userRoleEdits[userItem.id] || userItem.role;
    // Always lock the row to show 'Edit role' even if the selection didn't change
    setSavedRoles((prev) => ({ ...prev, [userItem.id]: true }));
    if (!nextRole || nextRole === userItem.role) return;

    try {
      await updateDoc(doc(db, 'users', userItem.id), {
        role: nextRole,
        ...(nextRole !== 'client' && userItem.companyId ? { companyId: deleteField(), companyName: deleteField(), companyAccess: deleteField() } : {}),
      });

      if (isFieldRole(userItem.role) && !isFieldRole(nextRole)) {
        await deleteDoc(doc(db, 'technicians', userItem.id));
      }

      if (!isFieldRole(userItem.role) && isFieldRole(nextRole)) {
        await setDoc(doc(db, 'technicians', userItem.id), {
          uid: userItem.uid || userItem.id,
          name: userItem.displayName || userItem.email,
          email: normalizeEmail(userItem.email),
          phone: '',
          location: '',
          rawLocation: '',
          status: 'available',
          createdAt: new Date(),
        }, { merge: true });
      }

      setAccountMessage(`Updated role for ${userItem.displayName || userItem.email}.`);
    } catch (error) {
      console.error('Update user role failed', error);
      setSavedRoles((prev) => ({ ...prev, [userItem.id]: false }));
      setAccountMessage('Unable to update user role.');
    }
  };

  const deleteUser = async (userId) => {
    if (userId === (profile?.uid || profile?.id)) {
      setAccountMessage('You cannot delete your own admin account from this panel.');
      return;
    }
    if (!(await askConfirm('Are you sure you want to delete this user? This action cannot be undone.'))) {
      return;
    }
    try {
      await httpsCallable(functions, 'deleteStaffAccount')({ uid: userId });
      setAccountMessage('User deleted successfully.');
      setTimeout(() => setAccountMessage(''), 3000);
    } catch (error) {
      console.error('Delete user failed', error);
      setAccountMessage('Unable to delete user.');
    }
  };

  const addConsumable = async (job) => {
    if (!newConsumable.description || !newConsumable.qty) return;
    try {
      const itemRef = doc(collection(db, 'jobs', job.id, 'consumables'));
      const batch = writeBatch(db);
      batch.set(itemRef, {
        description: newConsumable.description,
        qty: Number(newConsumable.qty),
        createdAt: new Date(),
        ...(newConsumable.partId ? { partId: newConsumable.partId } : {}),
      });
      if (profile?.role === 'admin') {
        batch.set(doc(db, 'jobBilling', job.id), {
          consumablePrices: { [itemRef.id]: Number(newConsumable.unitPrice || 0) },
          updatedAt: new Date(),
        }, { merge: true });
      }
      await batch.commit();
      setNewConsumable({ description: '', qty: 1, unitPrice: '', partId: '' });
    } catch (error) {
      console.error('Add consumable failed', error);
      setAppError('Unable to add consumable.');
    }
  };

  const addServiceFee = async (job) => {
    if (profile?.role !== 'admin') {
      setAppError('Only admins can add or change the service fee.');
      return;
    }
    const serviceInput = serviceFeeInputs[job.id] || { amount: '', description: '' };
    if (!serviceInput.amount) return;
    if (job.invoiceSent) {
      setAppError('Cannot update service fee after the invoice has been sent.');
      return;
    }
    try {
      await setDoc(doc(db, 'jobBilling', job.id), {
        serviceFee: Number(serviceInput.amount),
        serviceFeeDescription: serviceInput.description || '',
        updatedAt: new Date(),
      }, { merge: true });
      setServiceFeeInputs((prev) => ({ ...prev, [job.id]: { amount: '', description: '' } }));
    } catch (error) {
      console.error('Save service fee failed', error);
      setAppError('Unable to save service fee.');
    }
  };

  const deleteServiceFee = async (job) => {
    if (profile?.role !== 'admin') {
      setAppError('Only admins can delete the service fee.');
      return;
    }
    if (job.invoiceSent) {
      setAppError('Cannot delete service fee after the invoice has been sent.');
      return;
    }
    if (!(await askConfirm('Are you sure you want to delete the service fee? This action cannot be undone.'))) {
      return;
    }
    try {
      await setDoc(doc(db, 'jobBilling', job.id), {
        serviceFee: 0,
        serviceFeeDescription: '',
        updatedAt: new Date(),
      }, { merge: true });
      setServiceFeeInputs((prev) => ({ ...prev, [job.id]: { amount: '', description: '' } }));
    } catch (error) {
      console.error('Delete service fee failed', error);
      setAppError('Unable to delete service fee.');
    }
  };

  const updateConsumableField = (jobId, itemId, field, value) => {
    setConsumableEdits((prev) => ({
      ...prev,
      [jobId]: {
        ...(prev[jobId] || {}),
        [itemId]: {
          ...(prev[jobId]?.[itemId] || {}),
          [field]: value,
        },
      },
    }));
  };

  const saveConsumableChange = async (job, itemId) => {
    if (job.invoiceSent) {
      setAppError('Cannot modify consumables after the invoice has been sent.');
      return;
    }
    const itemEdit = consumableEdits[job.id]?.[itemId];
    if (!itemEdit) return;
    const item = (job.consumables || []).find((line) => line.id === itemId);
    if (!item) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'jobs', job.id, 'consumables', item.id), {
        description: itemEdit.description ?? item.description,
        qty: Number(itemEdit.qty ?? item.qty),
        updatedAt: new Date(),
      });
      if (profile?.role === 'admin' && itemEdit.unitPrice != null) {
        batch.set(doc(db, 'jobBilling', job.id), {
          consumablePrices: { [item.id]: Number(itemEdit.unitPrice) },
          updatedAt: new Date(),
        }, { merge: true });
      }
      await batch.commit();
      setConsumableEdits((prev) => {
        const jobEdits = { ...(prev[job.id] || {}) };
        delete jobEdits[itemId];
        return { ...prev, [job.id]: jobEdits };
      });
    } catch (error) {
      console.error('Save consumable change failed', error);
      setAppError('Unable to save consumable changes.');
    }
  };

  const deleteConsumable = async (job, itemId) => {
    if (job.invoiceSent) {
      setAppError('Cannot delete consumables after the invoice has been sent.');
      return;
    }
    if (!(await askConfirm('Are you sure you want to delete this consumable? This action cannot be undone.'))) return;
    const item = (job.consumables || []).find((line) => line.id === itemId);
    if (!item) return;
    try {
      await deleteDoc(doc(db, 'jobs', job.id, 'consumables', item.id));
      setConsumableEdits((prev) => {
        const jobEdits = { ...(prev[job.id] || {}) };
        delete jobEdits[itemId];
        return { ...prev, [job.id]: jobEdits };
      });
    } catch (error) {
      console.error('Delete consumable failed', error);
      setAppError('Unable to delete consumable.');
    }
  };

  const requestClientSignoff = async (job) => {
    if (!job.checkInAt) {
      setAppError('You must check in on site before requesting sign-off.');
      return;
    }
    if (isOnBreak(job)) {
      setAppError('Clock back in from break before requesting sign-off.');
      return;
    }
    await updateDoc(doc(db, 'jobs', job.id), {
      status: 'Ready for Signoff',
      statusUpdatedByRole: profile.role,
      signoffRequestedAt: new Date(),
      updatedAt: new Date(),
      updatedBy: firebaseUser?.email,
    });
  };

  const handleClientSignoff = async (job) => {
    await updateDoc(doc(db, 'jobs', job.id), { clientSignedOff: true, updatedAt: new Date(), updatedBy: firebaseUser?.email });
  };

  const handlePhotoUpload = async (event, job, type) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    // Reset the input so the same files can be re-selected
    event.target.value = '';
    const jobId = job.id;
    try {
      setUploadingId(jobId);
      const results = await Promise.allSettled(files.map(async (file, i) => {
        const upload = await compressPhotoForUpload(file);
        const safeName = upload.name.replace(/[^\w.-]/g, '_');
        const storageRef = ref(storage, `jobs/${jobId}/${type}-${Date.now()}-${i}-${safeName}`);
        await uploadBytes(storageRef, upload);
        return { url: await getDownloadURL(storageRef), path: storageRef.fullPath };
      }));
      results.forEach((r) => { if (r.status === 'rejected') console.error('Photo upload failed', { jobId, type, code: r.reason?.code, message: r.reason?.message, reason: r.reason }); });
      const uploaded = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      if (uploaded.length) {
        const batch = writeBatch(db);
        for (const item of uploaded) {
          batch.set(doc(collection(db, 'jobs', jobId, 'photos')), {
            type, url: item.url, path: item.path, uploadedAt: new Date(), uploadedBy: firebaseUser.email,
          });
        }
        await batch.commit();
      }
      if (uploaded.length < files.length) setAppError(`${files.length - uploaded.length} photo(s) failed to upload.`);
    } catch (error) {
      console.error('Photo upload failed', error);
      setAppError('Photo upload failed.');
    } finally {
      setUploadingId(null);
    }
  };

  const handleAttachmentUpload = async (event, job) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || uploadingFilesId || !firebaseUser || !canUploadJobAttachment(job, profile, firebaseUser.email)) return;
    setAppError('');
    const valid = files.map((file) => ({ file, type: attachmentType(file) })).filter(({ type }) => type);
    let failures = files.length - valid.length;
    try {
      setUploadingFilesId(job.id);
      // Separate records per file so a failed upload does not hide successful ones.
      for (const { file, type } of valid) {
        try {
          const item = doc(collection(db, 'jobs', job.id, 'files'));
          const storageRef = ref(storage, `jobs/${job.id}/attachments/${firebaseUser.uid}/${item.id}`);
          await uploadBytes(storageRef, file, { contentType: type, contentDisposition: 'attachment' });
          try {
            await setDoc(item, {
              name: file.name, path: storageRef.fullPath, size: file.size, type,
              uploadedAt: serverTimestamp(), uploadedBy: firebaseUser.email,
              uploaderUid: firebaseUser.uid, uploaderRole: profile.role,
            });
          } catch (error) {
            // Storage permits an uploader to discard an unregistered object only.
            await deleteObject(storageRef).catch(() => {});
            throw error;
          }
        } catch (error) {
          failures++;
          console.error('File upload failed', error.code || error.message);
        }
      }
      if (failures) setAppError(`${failures} file(s) could not be uploaded. Use a supported document/image type under 25 MB, and check that the job is still open.`);
    } finally {
      setUploadingFilesId(null);
    }
  };

  const deleteAttachment = async (job, file) => {
    if (!(await askConfirm(`Delete "${file.name}"? This action cannot be undone.`))) return;
    try {
      if (file.uploaderUid) await httpsCallable(functions, 'deleteJobAttachment')({ jobId: job.id, fileId: file.id });
      else await deleteDoc(doc(db, 'jobs', job.id, 'files', file.id));
    } catch (error) {
      console.error('Delete file failed', error);
      setAppError('Unable to delete file.');
    }
  };

  const handleProfilePhotoUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    try {
      setProfilePhotoUploadBusy(true);
      const storageRef = ref(storage, `users/${firebaseUser.uid}/profile-photo`);
      await uploadBytes(storageRef, file);
      const url = await getDownloadURL(storageRef);
      const profilePhotoData = await fileToSquareDataUrl(file, 400);
      await updateDoc(doc(db, 'users', firebaseUser.uid), { profilePhotoUrl: url, profilePhotoData });
      setProfile((prev) => ({ ...prev, profilePhotoUrl: url, profilePhotoData }));
      if (isFieldRole(profile?.role)) {
        // Mirror to the technicians doc so clients can see the photo
        await updateDoc(doc(db, 'technicians', firebaseUser.uid), { profilePhotoUrl: url }).catch((e) => console.warn('Tech photo sync failed', e));
      }
    } catch (error) {
      console.error('Profile photo upload failed', error);
      setAppError('Profile photo upload failed.');
    } finally {
      setProfilePhotoUploadBusy(false);
    }
  };

  const downloadPhotos = async (urls) => {
    setAppError('');
    try {
      for (const url of urls) await downloadPhotoFile(url);
    } catch (error) {
      console.error('Photo download failed', error);
      setAppError('Unable to download photo.');
    }
  };

  const deletePhoto = async (job, photo) => {
    if (!(await askConfirm(`Are you sure you want to delete this ${photo.type} photo? This action cannot be undone.`))) return;
    try {
      await deleteDoc(doc(db, 'jobs', job.id, 'photos', photo.id));
    } catch (error) {
      console.error('Delete photo failed', error);
      setAppError('Unable to delete photo.');
    }
  };

  const handleDelete = async (jobId) => {
    if (!(await askConfirm('Are you sure you want to delete this job? This action cannot be undone.'))) return;
    try {
      // Stamp the deleter first so the delete entry in the audit log names them
      await updateDoc(doc(db, 'jobs', jobId), { updatedAt: new Date(), updatedBy: firebaseUser?.email });
      await deleteDoc(doc(db, 'jobs', jobId));
    } catch (error) {
      console.error('Delete job failed', error);
      setAppError('Unable to delete job.');
    }
  };

  const saveJobEdits = async (job) => {
    const edits = jobEdits[job.id];
    if (!edits || Object.keys(edits).length === 0) { setEditingJobId(null); return; }
    try {
      const changes = 'clientEmail' in edits ? { ...edits, clientEmail: normalizeEmail(edits.clientEmail) } : edits;
      if ('clientEmail' in changes || 'companyName' in changes) {
        if (!(await askConfirm('Changing the client email or company can change who has access to this job and its documents. Confirm the intended client before saving.', 'Save client details'))) return;
        await httpsCallable(functions, 'updateActiveJobClient')({ jobId: job.id, changes });
      } else {
        await updateDoc(doc(db, 'jobs', job.id), { ...changes, updatedAt: new Date(), updatedBy: firebaseUser?.email });
      }
      setAppError('');
      setEditingJobId(null);
      setJobEdits((prev) => { const next = { ...prev }; delete next[job.id]; return next; });
    } catch (error) {
      console.error('Save job edits failed', error);
      setAppError(error.message || 'Unable to save job edits.');
    }
  };

  const adminSignOffWork = async (job) => {
    if ((job.invoiceParentId || job.invoiceChildIds?.length) && job.status !== 'Completed') {
      try { await httpsCallable(functions, 'closeProjectWorkOrder')({ jobId: job.id }); }
      catch (error) { setAppError(error.message || 'Unable to close linked work order.'); }
      return;
    }
    if (job.invoiceParentId) { setAppError('This work order is billed on the project invoice.'); return; }
    if (job.invoiceChildIds?.length && !(await askConfirm('Issue one consolidated invoice for this project and notify its verified billing contact? Confirm the final fee before issuing.', 'Issue invoice'))) return;
    if (!(Number(job.serviceFee) > 0)) {
      setAppError('Enter a service fee before signing off.');
      return;
    }
    try {
      const signedOffAt = job.adminSignedOffAt || new Date();
      const updates = { ...(job.invoiceChildIds?.length ? {} : { adminSignedOff: true, adminSignedOffAt: signedOffAt }), updatedAt: new Date(), updatedBy: firebaseUser?.email };
      if (!job.invoicePdfPath) {
        const { data: billingSnapshot } = await httpsCallable(functions, 'prepareInvoiceBilling')({ jobId: job.id });
        // The issue date printed on the first invoice is independent of work signoff.
        // Do not redetermine terms for an already-issued legacy record.
        const invoiceDates = job.invoiceSent === true ? {} : newInvoiceDates(new Date());
        updates.invoicePdfPath = await uploadInvoicePdf({ ...job, ...(billingSnapshot.projectInvoiceAmounts || {}), billingSnapshot, ...invoiceDates }, signedOffAt);
        updates.invoiceSent = true;
        updates.invoiceSentAt = job.invoiceSentAt || invoiceDates.invoiceIssuedAt || signedOffAt;
        Object.assign(updates, invoiceDates);
      }
      if (job.status !== 'Completed') {
        updates.status = 'Completed';
        updates.statusUpdatedByRole = profile.role;
        updates.completedAt = signedOffAt;
      }
      await updateDoc(doc(db, 'jobs', job.id), updates);
    } catch (error) {
      console.error('Admin sign-off failed', error);
      setAppError(error.message || 'Unable to sign off work.');
    }
  };

  const resendInvoiceEmail = async (job) => {
    // Resend the saved invoice; do not rebuild or overwrite a historical PDF.
    try {
      const { data } = await httpsCallable(functions, 'resendInvoiceEmail')({ jobId: job.id });
      return data.sentTo;
    } catch (error) {
      console.error('Resend invoice email failed', error);
      setAppError(error.message || 'Unable to resend invoice email.');
      return false;
    }
  };

  const buildAssignmentUpdates = (job, tech) => {
    const distanceMiles = job.lat != null && job.lng != null && tech.lat != null && tech.lng != null
      ? calculateDistanceMiles(job.lat, job.lng, tech.lat, tech.lng)
      : null;
    return {
      assignedTechName: tech.name,
      assignedTechEmail: tech.email,
      assignedTechDistanceMiles: distanceMiles,
      assignedTechDistanceKm: distanceMiles,
      status: 'Assigned',
      statusUpdatedByRole: profile.role,
    };
  };

  const assignTechnicianToJob = async (job) => {
    const techId = assignments[job.id];
    if (!techId) {
      setAppError('Select a technician first to assign this job.');
      return;
    }

    const tech = techs.find((item) => item.id === techId);
    if (!tech) {
      setAppError('Selected technician not found.');
      return;
    }

    const conflict = canStaffManage ? findTechConflict(job, tech.email, jobs) : null;
    if (conflict) {
      setAppError(conflictMessage(tech.name, conflict));
      return;
    }

    try {
      await updateDoc(doc(db, 'jobs', job.id), { ...buildAssignmentUpdates(job, tech), updatedAt: new Date(), updatedBy: firebaseUser?.email });
      // Cloud Function (manageTechStatusOnJobUpdated) marks techs busy only while en route / on site

      setAppError('');
    } catch (error) {
      console.error('Manual assignment failed', error);
      setAppError('Unable to assign technician.');
    }
  };

  // Moves a job to a new start time, and to another tech when techEmail differs; a job with no tech keeps none
  const moveJobOnBoard = async (job, { techEmail, startMs }) => {
    if (!isJobMovable(job)) return `${job.status} jobs cannot be moved on the schedule.`;
    const tech = techEmail ? techs.find((item) => item.email === techEmail) : null;
    if (techEmail && !tech) return 'Technician not found.';
    if (!tech && job.assignedTechEmail) return 'Choose a tech.';

    const currentWindow = getJobWindow(job);
    const sameTech = !tech || job.assignedTechEmail === tech.email;
    if (sameTech && currentWindow && currentWindow.start === startMs) return '';
    const problem = rescheduleProblem(startMs);
    if (problem) return problem;

    const durationMs = currentWindow ? currentWindow.end - currentWindow.start : JOB_WINDOW_MS;
    const endMs = startMs + durationMs;
    const conflict = tech ? findTechConflict({ ...job, scheduledFor: startMs, scheduledEnd: endMs }, tech.email, jobs) : null;
    if (conflict) return conflictMessage(tech.name, conflict);

    try {
      const updates = {
        scheduledFor: new Date(startMs),
        scheduledEnd: new Date(endMs),
        updatedAt: new Date(),
        updatedBy: firebaseUser?.email,
      };
      if (!sameTech) Object.assign(updates, buildAssignmentUpdates(job, tech));
      await updateDoc(doc(db, 'jobs', job.id), updates);
      return '';
    } catch (error) {
      console.error('Schedule move failed', error);
      return 'Unable to move this job.';
    }
  };

  const saveActiveSchedule = async (job, { startMs, endMs }) => {
    if (!['admin', 'adminAssistant'].includes(profile.role) || job.status === 'Completed' || job.invoiceSent) return 'Only staff can change the schedule of an open, uninvoiced job.';
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 'End time must be later than start time.';
    const conflict = findTechConflict({ ...job, scheduledFor: startMs, scheduledEnd: endMs }, job.assignedTechEmail, jobs);
    if (conflict) return conflictMessage(job.assignedTechName || 'The technician', conflict);
    try {
      await updateDoc(doc(db, 'jobs', job.id), {
        scheduledFor: new Date(startMs), scheduledEnd: new Date(endMs), updatedAt: new Date(), updatedBy: firebaseUser.email,
      });
      return '';
    } catch (error) {
      console.error('Schedule update failed', error);
      return 'Unable to save the job schedule.';
    }
  };

  const isAdmin = profile?.role === 'admin';
  const isAssistant = profile?.role === 'adminAssistant';
  const canStaffManage = isAdmin || isAssistant;
  const staffTabs = [
    ...(isAdmin && firebaseUser?.emailVerified === true ? [{ key: 'overview', label: 'Overview' }] : []),
    { key: 'dispatch', label: 'Dispatch' },
    { key: 'map', label: 'Map' },
    { key: 'jobs', label: 'Jobs' },
    { key: 'intake', label: 'Incoming requests' },
    { key: 'quotes', label: 'Quotes' },
    ...(isAdmin ? [{ key: 'leads', label: 'Leads & conversion' }, { key: 'contracts', label: 'Contracts' }, { key: 'money', label: 'Money' }, { key: 'reviews', label: 'Reviews' }] : []),
    { key: 'team', label: 'Team & tools' },
    ...(SimulatedNotifications && isAdmin ? [{ key: 'simulated', label: 'Simulated sends' }] : []),
  ];
  const showStaffTab = (tab) => !canStaffManage || staffTab === tab;

  const withPrivateData = (job) => {
    const billing = jobBilling[job.id] || {};
    const items = jobConsumables[job.id] || [];
    return {
      ...job,
      ...(canSeeBilling(profile) ? billing : {}),
      consumables: items.map((item) => (
        canSeeBilling(profile)
          ? { ...item, unitPrice: billing.consumablePrices?.[item.id] ?? 0 }
          : item
      )),
    };
  };

  const jobsWithPrivateData = jobs.map(withPrivateData);
  const myScope = clientScope(profile, firebaseUser);
  const currentJobs = profile
    ? canStaffManage
      ? jobsWithPrivateData
      : isFieldRole(profile.role)
        ? jobsWithPrivateData.filter((job) => job.assignedTechEmail === signedInEmail(profile, firebaseUser))
        : jobsWithPrivateData.filter((job) => job[myScope.field] === myScope.value)
    : [];

  const canViewInvoice = canSeeBilling(profile);
  const canEditConsumables = profile?.role === 'admin' || isFieldRole(profile?.role);
  const canDownloadPhotos = profile?.role === 'admin' || profile?.role === 'client';
  const activeJobsCount = currentJobs.filter((job) => job.status !== 'Completed' && !job.assignedTechEmail && !isJobDispatched(job)).length;
  const assignedJobsCount = currentJobs.filter(isJobAssigned).length;
  const dispatchedJobsCount = currentJobs.filter(isJobDispatched).length;
  const completedJobsCount = completedTotal;
  const activeJobs = currentJobs.filter((job) => job.status !== 'Completed');
  const completedJobs = completedJobsData.map(withPrivateData);
  const filteredActiveJobs = activeJobs.filter((job) => {
    const matchesStatus = jobStatusFilter === 'All'
      || (jobStatusFilter === 'Assigned' ? isJobAssigned(job)
        : jobStatusFilter === 'Dispatched' ? isJobDispatched(job)
        : job.status === jobStatusFilter);
    const q = jobSearch.toLowerCase();
    const matchesSearch = !q ||
      (job.client || '').toLowerCase().includes(q) ||
      (job.location || '').toLowerCase().includes(q) ||
      (job.task || '').toLowerCase().includes(q) ||
      (job.assignedTechName || '').toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });
  const filteredCompletedJobs = completedJobs.filter((job) => {
    const q = completedSearch.toLowerCase();
    return !q ||
      (job.client || '').toLowerCase().includes(q) ||
      (job.location || '').toLowerCase().includes(q) ||
      (job.task || '').toLowerCase().includes(q) ||
      (job.assignedTechName || '').toLowerCase().includes(q);
  });

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center">Loading…</div>
    );
  }

  if (!firebaseUser && DemoAccessGate) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center">Loading…</div>}>
        <DemoAccessGate footer={<LegalFooter />} />
      </Suspense>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center gap-4 p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-700 rounded-3xl p-8 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="bg-violet-700 p-3 rounded-xl"><Lock size={24} /></div>
            <div>
              <h1 className="text-2xl font-bold">{APP_DISPLAY_NAME} Login</h1>
            </div>
          </div>

          <div className="space-y-4">
            <label className="block text-slate-300 text-sm">Email</label>
            <input
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="email@example.com"
              className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100 outline-none"
            />
            <label className="block text-slate-300 text-sm">Password</label>
            <input
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Password"
              className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100 outline-none"
            />
            {loginError && <div className="rounded-2xl bg-red-900/50 p-3 text-red-200">{loginError}</div>}
            <button onClick={login} className="w-full rounded-2xl bg-teal-600 px-4 py-3 text-white font-semibold hover:bg-teal-500 transition">
              Sign in
            </button>
            <button
              type="button"
              onClick={() => { setShowResetForm((v) => !v); setResetSent(false); setResetError(''); }}
              className="w-full text-sm text-slate-400 hover:text-slate-200 transition text-center"
            >
              Forgot password?
            </button>
            {showResetForm && (
              <div className="space-y-3 rounded-2xl bg-slate-800 border border-slate-700 p-4">
                <p className="text-slate-300 text-sm">Enter your email and we'll send a reset link.</p>
                <input
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="email@example.com"
                  className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100 outline-none text-sm"
                />
                {resetError && <div className="text-red-300 text-sm">{resetError}</div>}
                {resetSent
                  ? <div className="rounded-2xl bg-emerald-900/50 p-3 text-emerald-200 text-sm">If an account exists for this address, check your inbox for the reset link.</div>
                  : <button onClick={sendReset} className="w-full rounded-2xl bg-teal-600 px-4 py-2 text-white text-sm font-semibold hover:bg-teal-500 transition">Send reset link</button>
                }
              </div>
            )}
          </div>
        </div>
        <LegalFooter />
      </div>
    );
  }

  if (requiresEmailVerification(profile?.role, firebaseUser.emailVerified)) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-700 rounded-3xl p-8 shadow-2xl text-center">
          <h1 className="text-2xl font-bold">Verify your email</h1>
          <p className="text-slate-400 mt-4">Verify {firebaseUser.email} to continue. Open your verification email, or request a new link below.</p>
          {verifyMessage && <p role="status" className="text-amber-300 mt-4 text-sm">{verifyMessage}</p>}
          <div className="mt-6 flex flex-col gap-3">
            <button
              onClick={async () => {
                try {
                  await firebaseUser.reload();
                  await firebaseUser.getIdToken(true);
                  if (firebaseUser.emailVerified) {
                    window.location.reload();
                  } else {
                    setVerifyMessage('Not verified yet. Open the link in your email, then try again.');
                  }
                } catch (error) {
                  console.error('Verification check failed', error);
                  setVerifyMessage('Unable to check verification. Try again.');
                }
              }}
              className="rounded-2xl bg-teal-600 px-4 py-3 text-white font-semibold hover:bg-teal-500 transition"
            >
              I've verified, continue
            </button>
            <button
              disabled={verifySending}
              onClick={async () => {
                if (verifySending) return;
                setVerifySending(true);
                setShowNativeVerification(false);
                try {
                  const result = await httpsCallable(functions, 'resendAccountVerification')({});
                  if (result.data?.status === 'native') await sendEmailVerification(firebaseUser);
                  else if (result.data?.status === 'alreadyVerified') {
                    await firebaseUser.reload();
                    await firebaseUser.getIdToken(true);
                    if (firebaseUser.emailVerified) { window.location.reload(); return; }
                    throw new Error('Verification not refreshed.');
                  } else if (result.data?.status !== 'sent') throw new Error('Unexpected response.');
                  setVerifyMessage('Verification email sent. Check your inbox.');
                } catch {
                  setVerifyMessage('Unable to confirm delivery. Check your inbox before requesting another email.');
                  if (!DemoAccessGate) setShowNativeVerification(true);
                } finally { setVerifySending(false); }
              }}
              className="rounded-2xl border border-slate-600 bg-slate-800 px-4 py-3 text-white font-semibold hover:bg-slate-500 transition disabled:opacity-50"
            >
              {verifySending ? 'Sending…' : 'Resend verification email'}
            </button>
            {showNativeVerification && (
              <button type="button" disabled={verifySending} onClick={async () => {
                if (verifySending) return;
                setVerifySending(true);
                try {
                  await sendEmailVerification(firebaseUser);
                  setShowNativeVerification(false);
                  setVerifyMessage('Verification email sent. Check your inbox.');
                } catch {
                  setVerifyMessage('Unable to send the standard email. Please try again later.');
                } finally { setVerifySending(false); }
              }} className="rounded-2xl border border-slate-600 px-4 py-3 text-sm disabled:opacity-50">
                Use standard verification email
              </button>
            )}
            <button onClick={logout} className="text-slate-400 text-sm hover:text-slate-200">
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-700 rounded-3xl p-8 shadow-2xl text-center">
          <h1 className="text-2xl font-bold">Account not set up yet</h1>
          <p className="text-slate-400 mt-4">Your Firebase user exists, but no role profile was found.</p>
          <p className="text-slate-400 mt-2">Create a record in the Firestore users collection with your UID, displayName, email, and role.</p>
          <button onClick={logout} className="mt-6 rounded-2xl bg-teal-600 px-4 py-3 text-white font-semibold hover:bg-teal-500 transition">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 font-sans pb-20">
      {confirmDialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" onClick={() => closeConfirm(false)}>
          <div role="alertdialog" aria-modal="true" className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-800 p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-slate-100 text-base leading-relaxed">{confirmDialog.message}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" autoFocus onClick={() => closeConfirm(false)} className="rounded-2xl border border-slate-600 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 transition">
                Cancel
              </button>
              <button type="button" onClick={() => closeConfirm(true)} className="rounded-2xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 transition">
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
      <nav className="bg-slate-800 border-b border-slate-700 p-4 sticky z-50" style={{ top: 'var(--demo-banner-h, 0px)' }}>
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <img src={logoPath} alt={APP_DISPLAY_NAME} className="h-10 w-auto rounded-lg" />
            {profile.profilePhotoUrl ? (
              <img src={profile.profilePhotoUrl} alt="Profile" className="h-9 w-9 rounded-full object-cover ring-2 ring-slate-600" />
            ) : (
              <div className="h-9 w-9 rounded-full bg-slate-700 flex items-center justify-center text-slate-300 text-sm font-bold select-none">
                {(profile.displayName || '?')[0].toUpperCase()}
              </div>
            )}
            <div>
              <div className="text-slate-400 text-sm">Signed in as {profile.displayName}</div>
              <h1 className="text-xl font-bold">{APP_DISPLAY_NAME}</h1>
            </div>
          </div>
          <button onClick={logout} className="self-start md:self-auto rounded-2xl bg-slate-700 px-4 py-2 text-slate-200 hover:bg-slate-600 flex items-center gap-2">
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto p-4 space-y-6">
        {badgeViewUrl && (
          <div className="fixed inset-0 z-[100] bg-black flex flex-col items-center justify-center p-3" onClick={() => setBadgeViewUrl(null)}>
            <img src={badgeViewUrl} alt="Staff badge" className="max-h-[calc(100dvh-4rem)] max-w-full object-contain rounded-xl" />
            <button type="button" className="mt-3 rounded-xl bg-slate-700 px-6 py-2 text-white text-sm font-semibold">Close</button>
          </div>
        )}
        {appError && (
          <div className="rounded-3xl bg-red-900/20 border border-red-700 p-4 text-red-100">
            {appError}
          </div>
        )}
        <section className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-4">
          <div className={`rounded-3xl border p-5 ${(profile.role !== 'client' && !profile.profilePhotoUrl) ? 'bg-amber-900/20 border-amber-700' : 'bg-slate-800 border-slate-700'}`}>
            <div className="flex items-center justify-between">
              <div className="text-slate-400 uppercase tracking-[0.2em] text-xs">Role</div>
              <label htmlFor="profile-photo-upload" className={`cursor-pointer inline-flex items-center gap-1 rounded-xl px-2 py-1 text-xs font-semibold transition ${profilePhotoUploadBusy ? 'opacity-60 cursor-not-allowed' : ''} ${(profile.role !== 'client' && !profile.profilePhotoUrl) ? 'bg-amber-600 hover:bg-amber-500 text-white' : 'border border-slate-600 bg-slate-700 hover:bg-slate-600 text-slate-300'}`}>
                <Camera size={12} /> {profilePhotoUploadBusy ? 'Uploading...' : profile.profilePhotoUrl ? 'Change' : 'Upload photo'}
              </label>
              <input id="profile-photo-upload" type="file" className="hidden" accept="image/*" onChange={handleProfilePhotoUpload} disabled={profilePhotoUploadBusy} />
            </div>
            <div className="mt-4 flex items-center gap-4">
              {profile.profilePhotoUrl ? (
                <img src={profile.profilePhotoUrl} alt="Profile" className="h-14 w-14 rounded-full object-cover ring-2 ring-slate-600 shrink-0" />
              ) : (
                <div className={`h-14 w-14 rounded-full flex items-center justify-center text-xl font-bold select-none shrink-0 ${profile.role !== 'client' ? 'bg-amber-900/50 text-amber-300 ring-2 ring-amber-700' : 'bg-slate-700 text-slate-300'}`}>
                  {(profile.displayName || '?')[0].toUpperCase()}
                </div>
              )}
              <div>
                <div className="text-3xl font-bold capitalize">{roleLabel(profile?.role)}</div>
                <div className="mt-1 text-slate-400 text-sm">{profile.displayName}</div>
              </div>
            </div>
            {profile.role !== 'client' && !profile.profilePhotoUrl && (
              <div className="mt-2 text-amber-400 text-xs">Photo required</div>
            )}
            {profile.role !== 'client' && profile.profilePhotoUrl && (
              <button
                type="button"
                onClick={() => generateBadgePdf(profile, firebaseUser.uid, setAppError)}
                className="mt-3 inline-flex items-center gap-1 rounded-xl border border-slate-600 bg-slate-700 hover:bg-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200"
              >
                <Download size={12} /> Download badge
              </button>
            )}
            {profile.role !== 'client' && profile.profilePhotoUrl && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    setBadgeViewUrl(await prepareBadge(profile, firebaseUser.uid));
                  } catch (error) {
                    console.error('Badge display failed', error);
                    setAppError('Badge generation failed. Please re-upload your profile photo and try again.');
                  }
                }}
                className="mt-3 ml-2 inline-flex items-center gap-1 rounded-xl bg-amber-600 hover:bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Show on phone
              </button>
            )}
          </div>
          {!isAssistant && (
          <div className="bg-slate-800 rounded-3xl border border-slate-700 p-5">
            <div className="flex items-center gap-3 text-slate-400 uppercase tracking-[0.2em] text-xs">Closed jobs</div>
            <div className="mt-4 text-4xl font-bold text-emerald-400">{completedJobsCount}</div>
            <div className="mt-2 text-slate-400">Total completed jobs</div>
          </div>
          )}
          <div className="bg-slate-800 rounded-3xl border border-slate-700 p-5">
            <div className="flex items-center gap-3 text-slate-400 uppercase tracking-[0.2em] text-xs">Assigned jobs</div>
            <div className="mt-4 text-4xl font-bold">{assignedJobsCount}</div>
            <div className="mt-2 text-slate-400">Scheduled / not started</div>
          </div>
          <div className="bg-slate-800 rounded-3xl border border-slate-700 p-5">
            <div className="flex items-center gap-3 text-slate-400 uppercase tracking-[0.2em] text-xs">Dispatched jobs</div>
            <div className="mt-4 text-4xl font-bold">{dispatchedJobsCount}</div>
            <div className="mt-2 text-slate-400">Tech en route or on site</div>
          </div>
          <div className="bg-slate-800 rounded-3xl border border-slate-700 p-5">
            <div className="flex items-center gap-3 text-slate-400 uppercase tracking-[0.2em] text-xs">Open jobs</div>
            <div className="mt-4 text-4xl font-bold text-red-400">{activeJobsCount}</div>
            <div className="mt-2 text-slate-400">Not yet assigned</div>
          </div>
        </section>

        {isFieldRole(profile.role) && <TodayJobs activeJobs={activeJobs} />}

        {profile.mustChangePassword === true && (
          <section className="rounded-3xl bg-slate-950/60 border border-slate-700 p-6 grid gap-6">
            <div>
              <h2 className="text-xl font-semibold text-white">Change password</h2>
              <p className="text-slate-400 mt-1">Users can replace the temporary password on first login from here.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <input
                type="password"
                value={passwordForm.current}
                onChange={(e) => setPasswordForm((prev) => ({ ...prev, current: e.target.value }))}
                placeholder="Current password"
                className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100"
              />
              <input
                type="password"
                value={passwordForm.next}
                onChange={(e) => setPasswordForm((prev) => ({ ...prev, next: e.target.value }))}
                placeholder="New password"
                className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100"
              />
              <input
                type="password"
                value={passwordForm.confirm}
                onChange={(e) => setPasswordForm((prev) => ({ ...prev, confirm: e.target.value }))}
                placeholder="Confirm new password"
                className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100"
              />
            </div>
            {passwordMessage && <div className="rounded-2xl bg-violet-900/50 p-3 text-violet-200">{passwordMessage}</div>}
            <button onClick={changeMyPassword} type="button" className="rounded-2xl bg-amber-600 px-5 py-3 text-white font-semibold hover:bg-amber-500 transition flex items-center justify-center gap-2">
              <Lock size={16} /> Update my password
            </button>
          </section>
        )}

        {canStaffManage && (
          <nav className="flex flex-wrap gap-2" aria-label="Staff sections">
            {staffTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStaffTab(tab.key)}
                aria-current={staffTab === tab.key ? 'page' : undefined}
                className={`rounded-2xl px-4 py-2 text-sm font-semibold transition ${staffTab === tab.key ? 'bg-teal-600 text-white' : 'border border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        )}

        {profile.role === 'client' && <PaymentReturnBanner />}

        {DemoOutboxToasts && (
          <Suspense fallback={null}>
            <DemoOutboxToasts uid={firebaseUser?.uid} isAdmin={profile.role === 'admin'} />
          </Suspense>
        )}

        {isAdmin && firebaseUser?.emailVerified === true && showStaffTab('overview') && (
          <Suspense fallback={LazyFallback}>
            <ManagementOverview key={firebaseUser.uid} onNavigate={tab => {
              setStaffTab(tab);
              if (tab === 'jobs') setShowJobsPanel(true);
              if (tab === 'money') setShowReceivablesPanel(true);
            }} />
          </Suspense>
        )}

        {canStaffManage && showStaffTab('intake') && <WebsiteIntakePanel isAdmin={isAdmin} />}

        {(canStaffManage || profile.role === 'client') && showStaffTab('jobs') && (
          <RequestForm
            profile={profile}
            requestFormOpen={requestFormOpen}
            setRequestFormOpen={setRequestFormOpen}
            requestForm={requestForm}
            setRequestForm={setRequestForm}
            requestError={requestError}
            requestSuccess={requestSuccess}
            submitRequest={submitRequest}
          />
        )}

        {clientCanApprove(profile) && firebaseUser?.emailVerified && firebaseUser?.email && (
          <ClientQuotes scope={myScope} />
        )}

        {canStaffManage && showStaffTab('team') && (
          <Suspense fallback={LazyFallback}>
            <Accounts
              isAdmin={isAdmin}
              profile={profile}
              users={users}
              newAccount={newAccount}
              setNewAccount={setNewAccount}
              accountMessage={accountMessage}
              createAccount={createAccount}
              showAddUserPanel={showAddUserPanel}
              setShowAddUserPanel={setShowAddUserPanel}
              showUsersPanel={showUsersPanel}
              setShowUsersPanel={setShowUsersPanel}
              userRoleEdits={userRoleEdits}
              setUserRoleEdits={setUserRoleEdits}
              savedRoles={savedRoles}
              setSavedRoles={setSavedRoles}
              updateUserRole={updateUserRole}
              deleteUser={deleteUser}
            />
          </Suspense>
        )}

        {isAdmin && showStaffTab('money') && (
          <Suspense fallback={LazyFallback}>
            <ReceivablesSection
              showReceivablesPanel={showReceivablesPanel}
              setShowReceivablesPanel={setShowReceivablesPanel}
              recordedBy={firebaseUser?.email || ''}
              setAppError={setAppError}
            />
          </Suspense>
        )}

        {canStaffManage && showStaffTab('dispatch') && (
          <SchedulingBoard activeJobs={activeJobs} techs={techs} onMoveJob={moveJobOnBoard} />
        )}

        {canStaffManage && showStaffTab('map') && (
          <Suspense fallback={LazyFallback}>
            <DispatchMap jobs={activeJobs} />
          </Suspense>
        )}

        {isAdmin && showStaffTab('contracts') && (
          <Suspense fallback={LazyFallback}>
            <MaintenanceContracts recordedBy={firebaseUser?.email || ''} />
          </Suspense>
        )}

        {canStaffManage && showStaffTab('team') && <AssetHistory />}
        {isAdmin && showStaffTab('team') && <Suspense fallback={LazyFallback}><AuditLog /></Suspense>}
        {isAdmin && showStaffTab('money') && <Suspense fallback={LazyFallback}><TimesheetExport /></Suspense>}
        {isAdmin && showStaffTab('money') && <Suspense fallback={LazyFallback}><ReportsPanel /></Suspense>}
        {isAdmin && showStaffTab('team') && <Suspense fallback={LazyFallback}><PartsInventory parts={parts} /></Suspense>}
        {canStaffManage && showStaffTab('quotes') && <QuotesPanel email={firebaseUser?.email || ''} isAdmin={isAdmin} />}
        {isAdmin && showStaffTab('leads') && <Suspense fallback={LazyFallback}><LeadPipelinePanel /></Suspense>}
        {isAdmin && showStaffTab('reviews') && <ReviewsPanel email={firebaseUser?.email || ''} />}
        {SimulatedNotifications && isAdmin && showStaffTab('simulated') && (
          <Suspense fallback={LazyFallback}><SimulatedNotifications /></Suspense>
        )}

        {canStaffManage && showStaffTab('jobs') && (
          <RescheduleRequests activeJobs={activeJobs} jobs={jobs} askConfirm={askConfirm} setAppError={setAppError} />
        )}

        {showStaffTab('jobs') && (
        <ActiveJobs
          profile={profile}
          parts={parts}
          showJobsPanel={showJobsPanel}
          setShowJobsPanel={setShowJobsPanel}
          jobSearch={jobSearch}
          setJobSearch={setJobSearch}
          jobStatusFilter={jobStatusFilter}
          setJobStatusFilter={setJobStatusFilter}
          loading={loading}
          activeJobs={activeJobs}
          filteredActiveJobs={filteredActiveJobs.slice(0, activeLimit)}
          activeMatchCount={filteredActiveJobs.length}
          onLoadMoreActive={() => setActiveLimit((prev) => prev + ACTIVE_PAGE_SIZE)}
          expandedJobIds={expandedJobIds}
          setExpandedJobIds={setExpandedJobIds}
          detailsReady={detailsReady}
          editingJobId={editingJobId}
          setEditingJobId={setEditingJobId}
          jobEdits={jobEdits}
          setJobEdits={setJobEdits}
          jobPayments={jobPayments}
          techs={techs}
          uploadingId={uploadingId}
          uploadingFilesId={uploadingFilesId}
          consumableEdits={consumableEdits}
          newConsumable={newConsumable}
          setNewConsumable={setNewConsumable}
          serviceFeeInputs={serviceFeeInputs}
          setServiceFeeInputs={setServiceFeeInputs}
          assignments={assignments}
          setAssignments={setAssignments}
          canViewInvoice={canViewInvoice}
          canEditConsumables={canEditConsumables}
          canDownloadPhotos={canDownloadPhotos}
          canStaffManage={canStaffManage}
          geoEventBusyJobId={geoEventBusyJobId}
          setAppError={setAppError}
          downloadPhotos={downloadPhotos}
          deletePhoto={deletePhoto}
          handlePhotoUpload={handlePhotoUpload}
          handleAttachmentUpload={handleAttachmentUpload}
          deleteAttachment={deleteAttachment}
          updateConsumableField={updateConsumableField}
          saveConsumableChange={saveConsumableChange}
          deleteConsumable={deleteConsumable}
          addConsumable={addConsumable}
          addServiceFee={addServiceFee}
          deleteServiceFee={deleteServiceFee}
          assignTechnicianToJob={assignTechnicianToJob}
          saveJobEdits={saveJobEdits}
          recordTechGeoEvent={recordTechGeoEvent}
          requestClientSignoff={requestClientSignoff}
          handleClientSignoff={handleClientSignoff}
          adminSignOffWork={adminSignOffWork}
          handleDelete={handleDelete}
          onRescheduleJob={saveActiveSchedule}
          companies={companyCounts(users)}
        />
        )}

        {!isAssistant && showStaffTab('jobs') && (
          <CompletedJobs
            profile={profile}
            loading={loading}
            completedLoading={completedLoading}
            completedJobs={completedJobs}
            filteredCompletedJobs={filteredCompletedJobs}
            completedSearch={completedSearch}
            setCompletedSearch={setCompletedSearch}
            showCompletedJobsPanel={showCompletedJobsPanel}
            setShowCompletedJobsPanel={setShowCompletedJobsPanel}
            completedLimit={completedLimit}
            completedTotal={completedTotal}
            onLoadMore={() => setCompletedLimit((prev) => prev + COMPLETED_PAGE_SIZE)}
            techs={techs}
            jobPayments={jobPayments}
            canViewInvoice={canViewInvoice}
            canDownloadPhotos={canDownloadPhotos}
            downloadPhotos={downloadPhotos}
            setAppError={setAppError}
            adminSignOffWork={adminSignOffWork}
            resendInvoiceEmail={resendInvoiceEmail}
            askConfirm={askConfirm}
            handleDelete={handleDelete}
          />
        )}
      </main>
      <LegalFooter />
    </div>
  );
}

export default App;
