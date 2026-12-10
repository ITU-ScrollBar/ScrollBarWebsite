import {
  collection,
  doc,
  query,
  where,
  orderBy,
  onSnapshot,
  updateDoc,
  deleteDoc,
  addDoc,
  QuerySnapshot,
  QueryDocumentSnapshot,
  DocumentData,
  Unsubscribe,
  getDocs,
  getCountFromServer,
  getDoc,
  Timestamp,
} from 'firebase/firestore';
import { Engagement, semesterKey } from '../../types/types-file'; // Define your Engagement type separately
import { db } from '../index';
import { streamWhereIn } from './streamWhereIn';

const env = import.meta.env.VITE_APP_ENV as string;


/**
 * Streams real-time engagements where shiftEnd is in the future.
 */
export const streamEngagements = (
  onNext: (snapshot: QuerySnapshot<DocumentData>) => void,
  onError?: (error: Error) => void
): Unsubscribe => {
  const engagementsRef = collection(doc(collection(db, 'env'), env), 'engagements');
  const q = query(engagementsRef, where('shiftEnd', '>=', new Date()), orderBy('shiftEnd', 'asc'));
  return onSnapshot(q, onNext, onError);
};

/**
 * Streams one user's engagements on shifts that haven't ended yet.
 */
export const streamUserFutureEngagements = (
  uid: string,
  onNext: (snapshot: QuerySnapshot<DocumentData>) => void,
  onError?: (error: Error) => void
): Unsubscribe => {
  const engagementsRef = collection(doc(collection(db, 'env'), env), 'engagements');
  const q = query(engagementsRef, where('userId', '==', uid), where('shiftEnd', '>=', new Date()));
  return onSnapshot(q, onNext, onError);
};

/**
 * Streams every engagement (anyone's) on the given shifts.
 */
export const streamEngagementsForShifts = (
  shiftIds: string[],
  onNext: (docs: QueryDocumentSnapshot<DocumentData>[]) => void,
  onError: (error: Error) => void
): Unsubscribe => {
  const engagementsRef = collection(doc(collection(db, 'env'), env), 'engagements');
  return streamWhereIn(engagementsRef, 'shiftId', shiftIds, onNext, onError);
};

export type ProfileShiftStats = {
  firstShift: Date;
  shiftCount: number;
  // [semesterKey, count], newest first.
  semesters: [string, number][];
  // Shifts deleted before archiving counted per semester.
  earlier: number;
};

// "2026-autumn" sorts after "2026-spring" because autumn is the later half of the year.
const semesterOrder = (key: string) => key.replace('spring', '1').replace('autumn', '2');

/**
 * Lifetime shift stats for a user: live engagements plus the ones data retention has deleted,
 * which are kept on users/{uid}.archivedShiftStats.{env}.
 */
export const getUserEngagementsData = async (uid: string): Promise<ProfileShiftStats | null> => {
  const engagementsRef = collection(doc(collection(db, 'env'), env), 'engagements');
  const [engagements, userDoc] = await Promise.all([
    getDocs(query(engagementsRef, where('userId', '==', uid))),
    getDoc(doc(db, 'users', uid)),
  ]);

  const archived = userDoc.get(`archivedShiftStats.${env}`);
  const archivedCount = typeof archived?.count === 'number' ? archived.count : 0;
  const archivedFirstShift = archived?.firstShiftEnd instanceof Timestamp ? archived.firstShiftEnd.toDate() : null;

  const semesters: Record<string, number> = {};
  for (const [key, count] of Object.entries(archived?.semesters ?? {})) {
    if (typeof count === 'number') semesters[key] = count;
  }
  const earlier = Math.max(0, archivedCount - Object.values(semesters).reduce((sum, n) => sum + n, 0));

  const liveShiftEnds = engagements.docs
    .map((engagement) => engagement.get('shiftEnd'))
    .filter((value): value is Timestamp => value instanceof Timestamp)
    .map((value) => value.toDate());
  liveShiftEnds.forEach((end) => {
    const key = semesterKey(end);
    semesters[key] = (semesters[key] ?? 0) + 1;
  });

  const shiftCount = engagements.size + archivedCount;
  const firstShift = [archivedFirstShift, ...liveShiftEnds]
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];

  if (!shiftCount) {
    return null;
  }
  return {
    // Archived stats may lack a first shift if its date was unreadable; still show the count.
    firstShift: firstShift ?? new Date(),
    shiftCount,
    semesters: Object.entries(semesters).sort(([a], [b]) => semesterOrder(b).localeCompare(semesterOrder(a))),
    earlier,
  };
};

/**
 * Counts a user's future engagements with a single server-side aggregation
 * (no document transfer), used to block deletion of tenders with upcoming shifts.
 */
export const countFutureEngagementsForUser = async (uid: string): Promise<number> => {
  const engagementsRef = collection(doc(collection(db, 'env'), env), 'engagements');
  const q = query(engagementsRef, where('userId', '==', uid), where('shiftEnd', '>=', new Date()));
  const count = await getCountFromServer(q);
  return count.data().count;
};


/**
 * Assigns a shift to a user.
 */
export const takeShift = (id: string, userId: string): Promise<void> => {
  const docRef = doc(collection(doc(collection(db, 'env'), env), 'engagements'), id);
  return updateDoc(docRef, { userId, upForGrabs: false });
};

/**
 * Updates the upForGrabs status of a shift.
 */
export const setUpForGrabs = (id: string, status: boolean): Promise<void> => {
  const docRef = doc(collection(doc(collection(db, 'env'), env), 'engagements'), id);
  return updateDoc(docRef, { upForGrabs: status });
};

/**
 * Deletes an engagement.
 */
export const deleteEngagement = (engagement: Engagement): Promise<void> => {
  const docRef = doc(collection(doc(collection(db, 'env'), env), 'engagements'), engagement.id);
  return deleteDoc(docRef);
};

/**
 * Creates a new engagement.
 */
export const createEngagement = (engagement: Engagement): Promise<DocumentData> => {
  const collectionRef = collection(doc(collection(db, 'env'), env), 'engagements');
  return addDoc(collectionRef, engagement);
};
