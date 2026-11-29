// Users and usage, stored in Firebase (Firestore). Sign-in is handled by Firebase Authentication.
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const usingEmulator = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);

// FIREBASE_SERVICE_ACCOUNT holds the JSON of a service account key (keep it secret!).
function serviceAccount() {
  try {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  } catch {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT is not valid JSON. Open the downloaded key file in Notepad, " +
      "copy ALL of it (from the first { to the last }) and paste it again in Render > Environment.",
    );
  }
}

const firebaseApp = process.env.FIREBASE_SERVICE_ACCOUNT
  ? initializeApp({ credential: cert(serviceAccount()) })
  : initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-atma" });

export const firebaseReady = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT) || usingEmulator;
export const firebaseEmulator = usingEmulator;

const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);
const users = db.collection("users");
const usage = db.collection("usage");

const today = () => new Date().toISOString().slice(0, 10);

/** Checks a Firebase ID token sent by the browser; returns { uid, email } or null. */
export async function verifyToken(idToken) {
  try {
    const decoded = await auth.verifyIdToken(idToken);
    return { uid: decoded.uid, email: decoded.email ?? "" };
  } catch {
    return null;
  }
}

/** Returns the user's record, creating it on first sign-in. */
export async function getOrCreateUser(uid, email) {
  const ref = users.doc(uid);
  const snap = await ref.get();
  if (!snap.exists) {
    const fresh = { email, premium: false, stripeCustomerId: null, createdAt: FieldValue.serverTimestamp() };
    await ref.set(fresh);
    await bumpStats({ signups: 1 });
    return { id: uid, ...fresh };
  }
  return { id: uid, ...snap.data() };
}

export async function questionsUsedToday(uid) {
  const snap = await usage.doc(`${uid}_${today()}`).get();
  return snap.exists ? snap.data().count : 0;
}

export function recordQuestion(uid) {
  return usage.doc(`${uid}_${today()}`).set(
    { uid, day: today(), count: FieldValue.increment(1) },
    { merge: true },
  );
}

export function setPremium(uid, premium, stripeCustomerId) {
  const data = { premium: Boolean(premium) };
  if (stripeCustomerId) data.stripeCustomerId = stripeCustomerId;
  return users.doc(uid).set(data, { merge: true });
}

export async function setPremiumByCustomer(stripeCustomerId, premium) {
  const found = await users.where("stripeCustomerId", "==", stripeCustomerId).get();
  await Promise.all(found.docs.map((d) => d.ref.update({ premium: Boolean(premium) })));
}

// ---- Journal: each user's past questions and answers (users/{uid}/entries) ----
const entries = (uid) => users.doc(uid).collection("entries");

export async function addEntry(uid, { question, answer, verseIds, teachingIds, lang, provider, topics }) {
  const ref = await entries(uid).add({ question, answer, verseIds, teachingIds: teachingIds ?? [], lang, provider: provider ?? null, topics: topics ?? [], rating: null, createdAt: FieldValue.serverTimestamp() });
  return ref.id;
}

export async function listEntries(uid, limit = 50) {
  const snap = await entries(uid).orderBy("createdAt", "desc").limit(limit).get();
  return snap.docs.map((d) => {
    const e = d.data();
    return { id: d.id, ...e, createdAt: e.createdAt?.toDate?.().toISOString() ?? null };
  });
}

export const deleteEntry = (uid, id) => entries(uid).doc(id).delete();

// ---- Feedback on answers ----
/** Saves 👍/👎 on a journal entry; returns { previous, provider, lang } or null if not found. */
export async function rateEntry(uid, entryId, rating) {
  const ref = entries(uid).doc(entryId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const { rating: previous = null, provider = null, lang = null } = snap.data();
  await ref.update({ rating });
  return { previous, provider, lang };
}

// ---- Daily statistics for the owner (stats/{YYYY-MM-DD}, simple counters) ----
export function bumpStats(counts) {
  const data = { day: today() };
  for (const [k, n] of Object.entries(counts)) data[k] = FieldValue.increment(n);
  return db.collection("stats").doc(today()).set(data, { merge: true });
}

export async function getStats(days = 14) {
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const [statSnap, usageSnap, userCount] = await Promise.all([
    db.collection("stats").where("day", ">=", from).get(),
    usage.where("day", ">=", from).get(),
    users.count().get(),
  ]);
  const byDay = Object.fromEntries(statSnap.docs.map((d) => [d.id, d.data()]));
  // Active users per day, and users active on 2+ different days ("returning").
  const activeByDay = {};
  const daysPerUser = {};
  for (const d of usageSnap.docs) {
    const { uid, day } = d.data();
    activeByDay[day] = (activeByDay[day] ?? 0) + 1;
    (daysPerUser[uid] ??= new Set()).add(day);
  }
  const list = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    list.push({ day, activeUsers: activeByDay[day] ?? 0, ...(byDay[day] ?? {}) });
  }
  return {
    totalUsers: userCount.data().count,
    activeUsers: Object.keys(daysPerUser).length,
    returningUsers: Object.values(daysPerUser).filter((s) => s.size >= 2).length,
    days: list,
  };
}

// ---- Coach: one ongoing conversation per user (users/{uid}/coach/chat) ----
const chatDoc = (uid) => users.doc(uid).collection("coach").doc("chat");
const MAX_STORED_MESSAGES = 60;

export async function getChat(uid) {
  const snap = await chatDoc(uid).get();
  return snap.exists ? snap.data() : null;
}

/** Saves the whole conversation (keeps the latest messages only). */
export function saveChat(uid, chat) {
  return chatDoc(uid).set({ ...chat, messages: chat.messages.slice(-MAX_STORED_MESSAGES), updatedAt: FieldValue.serverTimestamp() });
}

/** Moves the conversation into history (users/{uid}/coachHistory) and clears it. */
export async function endChat(uid) {
  const snap = await chatDoc(uid).get();
  if (!snap.exists) return;
  await users.doc(uid).collection("coachHistory").add({ ...snap.data(), endedAt: FieldValue.serverTimestamp() });
  await chatDoc(uid).delete();
}

// ---- Today: one record per user per day (users/{uid}/days/{YYYY-MM-DD}) ----
const dayDoc = (uid, date) => users.doc(uid).collection("days").doc(date);

export async function getDay(uid, date) {
  const snap = await dayDoc(uid, date).get();
  return snap.exists ? snap.data() : { date, affirmed: false, stepDone: false, gratitude: [] };
}

export const updateDay = (uid, date, data) => dayDoc(uid, date).set({ date, ...data }, { merge: true });

export const addMeditation = (uid, date, session) =>
  dayDoc(uid, date).set({ date, meditated: true, meditations: FieldValue.arrayUnion({ ...session, at: new Date().toISOString() }) }, { merge: true });

/** Days in a row with any practice (affirmation said, step done, meditation or gratitude). */
export async function getStreak(uid) {
  const from = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
  const snap = await users.doc(uid).collection("days").where("date", ">=", from).get();
  const active = new Set(snap.docs.map((d) => d.data()).filter((d) => d.affirmed || d.stepDone || d.meditated || d.journeyDay || d.gratitude?.length).map((d) => d.date));
  let streak = 0;
  const day = new Date();
  if (!active.has(day.toISOString().slice(0, 10))) day.setUTCDate(day.getUTCDate() - 1); // today not done yet: count up to yesterday
  while (active.has(day.toISOString().slice(0, 10))) { streak++; day.setUTCDate(day.getUTCDate() - 1); }
  return streak;
}

// ---- 7-day journeys (users/{uid}/journey/current) ----
const journeyDoc = (uid) => users.doc(uid).collection("journey").doc("current");

export async function getJourney(uid) {
  const snap = await journeyDoc(uid).get();
  return snap.exists ? snap.data() : null;
}

export const startJourney = (uid, id, date) => journeyDoc(uid).set({ id, startedOn: date, completed: [] });

export const completeJourneyDay = (uid, entry) =>
  journeyDoc(uid).update({ completed: FieldValue.arrayUnion(entry) });

export async function endJourney(uid) {
  const snap = await journeyDoc(uid).get();
  if (!snap.exists) return;
  await users.doc(uid).collection("journeyHistory").add({ ...snap.data(), endedAt: FieldValue.serverTimestamp() });
  await journeyDoc(uid).delete();
}
