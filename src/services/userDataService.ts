import type { User } from 'firebase/auth';
import { updateProfile } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { sanitizeFirestoreId } from '../utils/authValidation';
import type { GeneratedTrip } from '../types/trip';

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  provider: 'google' | 'password';
  plansCount: number;
  savedPlansCount: number;
  createdAt?: string;
  updatedAt?: string;
}

function timestampToIso(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    const fn = (val as Timestamp).toDate;
    if (typeof fn === 'function') return fn.call(val).toISOString();
  }
  return undefined;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        result[key] = stripUndefinedDeep(val);
      }
    }
    return result as T;
  }
  return value;
}

function clampString(val: string | null | undefined, maxLen: number, fallback = ''): string {
  const s = (val ?? fallback).trim();
  return s.slice(0, maxLen) || fallback.slice(0, maxLen);
}

function mapProfileData(data: Record<string, unknown>, fallbackUid: string): UserProfileRecord {
  return {
    uid: typeof data.uid === 'string' ? data.uid : fallbackUid,
    displayName: typeof data.displayName === 'string' ? data.displayName : 'Traveller',
    email: typeof data.email === 'string' ? data.email : '',
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
    provider: data.provider === 'password' ? 'password' : 'google',
    plansCount: typeof data.plansCount === 'number' ? data.plansCount : 0,
    savedPlansCount: typeof data.savedPlansCount === 'number' ? data.savedPlansCount : 0,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function ensureUserProfile(
  user: User,
  preferredName?: string
): Promise<UserProfileRecord> {
  const uid = sanitizeFirestoreId(user.uid);
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return mapProfileData(snap.data() as Record<string, unknown>, uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const provider: 'google' | 'password' = user.providerData.some(
    (p) => p.providerId === 'google.com'
  )
    ? 'google'
    : 'password';
  const displayName = clampString(
    preferredName || user.displayName || user.email?.split('@')[0],
    80,
    'Traveller'
  );
  const email = clampString(user.email, 160, `${uid}@example.com`);
  const payload: Record<string, unknown> = {
    uid,
    displayName,
    email,
    provider,
    plansCount: 0,
    savedPlansCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (user.photoURL) {
    payload.photoURL = clampString(user.photoURL, 500);
  }

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    uid,
    displayName,
    email,
    photoURL: typeof payload.photoURL === 'string' ? payload.photoURL : undefined,
    provider,
    plansCount: 0,
    savedPlansCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function updateUserDisplayName(user: User, nextName: string): Promise<string> {
  const cleaned = clampString(nextName, 80, 'Traveller');
  const uid = sanitizeFirestoreId(user.uid);
  const path = `users/${uid}`;

  try {
    await updateProfile(user, { displayName: cleaned });
    await updateDoc(doc(db, 'users', uid), {
      displayName: cleaned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return cleaned;
}

export async function incrementUserPlansCount(uid: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const path = `users/${safeUid}`;
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      plansCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadUserSavedTrips(uid: string): Promise<GeneratedTrip[]> {
  const safeUid = sanitizeFirestoreId(uid);
  const path = `users/${safeUid}/trips`;
  try {
    const q = query(
      collection(db, 'users', safeUid, 'trips'),
      where('ownerId', '==', safeUid),
      limit(25)
    );
    const snap = await getDocs(q);
    const trips: GeneratedTrip[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      if (data.tripData && typeof data.tripData === 'object') {
        trips.push(data.tripData as GeneratedTrip);
      }
    });
    trips.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return trips;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function buildTripDocPayload(safeUid: string, safeTripId: string, trip: GeneratedTrip) {
  const cleanTrip = stripUndefinedDeep({ ...trip, id: safeTripId });
  return {
    id: safeTripId,
    ownerId: safeUid,
    title: clampString(trip.overview.title, 180, 'Planned Trip'),
    origin: clampString(trip.form.origin, 120, 'Origin'),
    destination: clampString(trip.form.destination, 120, 'Destination'),
    startDate: clampString(trip.form.startDate, 20, '2026-01-01'),
    returnDate: clampString(trip.form.returnDate, 20, '2026-01-02'),
    days: Math.min(31, Math.max(1, Math.round(trip.days || 1))),
    travellers: Math.min(50, Math.max(1, Math.round(trip.form.travellers || 1))),
    budget: Math.min(100_000_000, Math.max(0, Number(trip.form.budget) || 0)),
    transportation: clampString(trip.form.transportation, 40, 'Car'),
    estimatedTotal: Math.min(100_000_000, Math.max(0, Number(trip.overview.expenses.total) || 0)),
    summary: clampString(trip.overview.summary, 1200, ''),
    tripData: cleanTrip,
  };
}

export async function saveTripToFirestore(
  uid: string,
  trip: GeneratedTrip,
  alreadySaved: boolean
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const safeTripId = sanitizeFirestoreId(trip.id);
  const path = `users/${safeUid}/trips/${safeTripId}`;
  const tripRef = doc(db, 'users', safeUid, 'trips', safeTripId);
  const userRef = doc(db, 'users', safeUid);
  const basePayload = buildTripDocPayload(safeUid, safeTripId, trip);

  try {
    if (alreadySaved) {
      await updateDoc(tripRef, {
        title: basePayload.title,
        summary: basePayload.summary,
        estimatedTotal: basePayload.estimatedTotal,
        tripData: basePayload.tripData,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const batch = writeBatch(db);
    batch.set(tripRef, {
      ...basePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(userRef, {
      savedPlansCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, alreadySaved ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteTripFromFirestore(uid: string, tripId: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const safeTripId = sanitizeFirestoreId(tripId);
  const path = `users/${safeUid}/trips/${safeTripId}`;
  const tripRef = doc(db, 'users', safeUid, 'trips', safeTripId);
  const userRef = doc(db, 'users', safeUid);

  try {
    const batch = writeBatch(db);
    batch.delete(tripRef);
    batch.update(userRef, {
      savedPlansCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
