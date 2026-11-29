// Uses t(), LANG, verseEl() and onLangChange from i18n.js.
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let signupMode = params.has("signup");
let history = []; // recent turns sent to the guide for context
let me = null;

async function api(path, body, method) {
  const token = await AtmaAuth.token();
  const res = await fetch(path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const errorText = (data) => (data.code ? t("err_" + data.code) : data.error) || t("err_generic");

// Firebase error codes -> our messages
const FIREBASE_ERRORS = {
  "auth/email-already-in-use": "email_exists",
  "auth/invalid-email": "invalid_email",
  "auth/weak-password": "short_password",
  "auth/invalid-credential": "wrong_login",
  "auth/wrong-password": "wrong_login",
  "auth/user-not-found": "wrong_login",
  "auth/too-many-requests": "too_many",
  "auth/unauthorized-domain": "unauthorized_domain",
  "auth/operation-not-allowed": "method_disabled",
  "auth/popup-blocked": "popup_blocked",
  "auth/network-request-failed": "network",
};
const showAuthError = (err) => {
  if (err?.code === "auth/popup-closed-by-user" || err?.code === "auth/cancelled-popup-request") return;
  console.error(err);
  $("auth-error").className = "error";
  const known = FIREBASE_ERRORS[err?.code];
  // Unknown problems show their code, e.g. "(auth/internal-error)", to make fixing easier.
  $("auth-error").textContent = known ? t("err_" + known) : `${t("err_generic")} (${err?.code || err?.message || "unknown"})`;
};

// ---------- auth ----------
function renderAuthText() {
  $("auth-title").textContent = t(signupMode ? "create_account" : "welcome_back");
  $("auth-toggle").textContent = t(signupMode ? "have_account" : "new_here");
}

function showAuth() {
  me = null;
  $("auth").classList.remove("hidden");
  $("main").classList.add("hidden");
  $("logout").classList.add("hidden");
  ["tabs", "today", "meditate", "coach", "journal"].forEach((id) => $(id).classList.add("hidden"));
  renderAuthText();
}

$("auth-toggle").onclick = () => { signupMode = !signupMode; renderAuthText(); };

$("auth-form").onsubmit = async (e) => {
  e.preventDefault();
  $("auth-error").textContent = "";
  const email = $("email").value.trim();
  const password = $("password").value;
  if (signupMode && password.length < 8) return showAuthError({ code: "auth/weak-password" });
  try {
    await (signupMode ? AtmaAuth.signUp(email, password) : AtmaAuth.logIn(email, password));
    // onSignInChange (below) takes it from here.
  } catch (err) {
    showAuthError(err);
  }
};

$("google").onclick = async () => {
  $("auth-error").textContent = "";
  try { await AtmaAuth.google(); } catch (err) { showAuthError(err); }
};

$("forgot").onclick = async () => {
  const email = $("email").value.trim();
  const box = $("auth-error");
  if (!email) { box.className = "error"; box.textContent = t("reset_need_email"); return; }
  try {
    await AtmaAuth.resetPassword(email);
  } catch (err) {
    if (err?.code !== "auth/user-not-found") return showAuthError(err);
  }
  // Same message whether or not the account exists, so emails can't be probed.
  box.className = "info";
  box.textContent = t("reset_sent");
};

$("logout").onclick = async () => { await AtmaAuth.logOut(); signupMode = false; };

async function onSignInChange(user) {
  if (!user) return showAuth();
  const { ok, data } = await api("/api/me");
  if (ok) showMain(data);
  else showAuth();
}

// ---------- main ----------
function renderPlan() {
  if (!me) return;
  $("plan").innerHTML = "";
  if (me.unlimited && !me.premium) {
    $("plan").textContent = t("free_testing");
    $("upgrade").classList.add("hidden");
    $("manage").classList.add("hidden");
    $("upsell").classList.add("hidden");
    $("ask").classList.remove("hidden");
    return;
  }
  if (me.premium) {
    const b = document.createElement("span");
    b.className = "badge"; b.textContent = t("seeker");
    $("plan").append(b, " " + t("unlimited"));
  } else {
    $("plan").textContent = t("left", { n: me.remainingToday, m: me.freePerDay });
  }
  $("upgrade").classList.toggle("hidden", me.premium);
  $("manage").classList.toggle("hidden", !me.premium);
  const outOfQuestions = !me.premium && me.remainingToday === 0;
  $("upsell").classList.toggle("hidden", !outOfQuestions);
  $("ask").classList.toggle("hidden", outOfQuestions);
  if (outOfQuestions) $("suggestions").classList.add("hidden");
}

function renderNotice() {
  const upgraded = params.get("upgraded");
  if (!upgraded) return;
  $("notice").classList.remove("hidden");
  $("notice").textContent = t(upgraded === "demo" ? "upgraded_demo" : "upgraded");
}

function showMain(user) {
  me = user;
  $("auth").classList.add("hidden");
  $("main").classList.remove("hidden");
  $("logout").classList.remove("hidden");
  $("tabs").classList.remove("hidden");
  showTab(currentTab);
  $("stats-link").classList.toggle("hidden", !user.admin);
  renderPlan();
  renderNotice();
}

onLangChange.push(() => {
  if (me) { renderPlan(); renderNotice(); } else renderAuthText();
});

function addMessage(role, text, verses = [], teachings = []) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  if (role === "user") {
    el.textContent = text;
  } else {
    verses.forEach((v) => el.appendChild(verseEl(v)));
    const p = document.createElement("p");
    p.textContent = text;
    if (role === "thinking") { el.className = "msg guide"; p.className = "thinking"; }
    el.appendChild(p);
    teachings.forEach((tc) => el.appendChild(teachingEl(tc)));
  }
  $("chat").appendChild(el);
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  return el;
}

$("ask").onsubmit = async (e) => {
  e.preventDefault();
  const question = $("question").value.trim();
  if (!question) return;
  $("suggestions").classList.add("hidden");
  $("question").value = "";
  $("send").disabled = true;
  addMessage("user", question);
  const waiting = addMessage("thinking", t("thinking"));

  const { ok, status, data } = await api("/api/ask", { question, history, lang: LANG });
  waiting.remove();
  $("send").disabled = false;

  if (status === 401) return showAuth();
  if (status === 402) {
    $("upsell").classList.remove("hidden");
    $("ask").classList.add("hidden");
    return;
  }
  if (!ok) {
    const el = addMessage("guide", errorText(data));
    if (data.detail && params.has("debug")) { // open the app with ?debug=1 to see the reason
      const d = document.createElement("p");
      d.className = "detail";
      d.textContent = `Reason: ${data.detail}`;
      el.appendChild(d);
    }
    return;
  }

  const answerEl = addMessage("guide", data.answer, data.verses, data.teachings ?? []);
  if (data.entryId) answerEl.appendChild(feedbackRow(data.entryId));
  history.push({ role: "user", content: question }, { role: "assistant", content: data.answer });
  history = history.slice(-6);
  me = data.me;
  renderPlan();
};

document.querySelectorAll("#suggestions button").forEach((b) => {
  b.onclick = () => { $("question").value = b.textContent; $("question").focus(); };
});

async function goToCheckout() {
  const { ok, data } = await api("/api/checkout", {});
  if (ok && data.url) location.href = data.url;
  else alert(errorText(data));
}
$("upgrade").onclick = goToCheckout;
document.querySelector("[data-upgrade]").onclick = goToCheckout;
$("manage").onclick = async () => {
  const { ok, data } = await api("/api/billing-portal", {});
  if (ok && data.url) location.href = data.url;
  else alert(errorText(data));
};

// 👍 / 👎 under each answer
function feedbackRow(entryId) {
  const row = document.createElement("div");
  row.className = "feedback";
  const label = document.createElement("span");
  label.textContent = t("helpful_q");
  row.appendChild(label);
  for (const [rating, emoji] of [["up", "👍"], ["down", "👎"]]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = emoji;
    b.setAttribute("aria-label", rating === "up" ? "Helpful" : "Not helpful");
    b.onclick = async () => {
      row.querySelectorAll("button").forEach((x) => (x.disabled = true));
      const { ok } = await api("/api/feedback", { entryId, rating });
      if (ok) label.textContent = t("thanks_feedback");
      row.querySelectorAll("button").forEach((x) => { x.disabled = false; x.classList.toggle("chosen", x === b); });
    };
    row.appendChild(b);
  }
  return row;
}

// ---------- journal ----------
function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString(LANG === "te" ? "te-IN" : "en-IN", { dateStyle: "medium", timeStyle: "short" });
}

async function openJournal() {
  $("main").classList.add("hidden");
  $("journal").classList.remove("hidden");
  const list = $("journal-list");
  list.innerHTML = "";
  const loading = document.createElement("p");
  loading.className = "thinking";
  loading.textContent = t("loading");
  list.appendChild(loading);

  const { ok, data } = await api("/api/journal");
  list.innerHTML = "";
  if (!ok) { list.textContent = errorText(data); return; }
  $("journal-empty").classList.toggle("hidden", data.length > 0);

  for (const e of data) {
    const item = document.createElement("details");
    item.className = "msg guide journal-item";
    const summary = document.createElement("summary");
    const date = document.createElement("span");
    date.className = "jdate";
    date.textContent = formatDate(e.createdAt);
    const q = document.createElement("span");
    q.className = "jq";
    q.textContent = e.question;
    summary.append(date, q);
    item.appendChild(summary);
    e.verses.forEach((v) => item.appendChild(verseEl(v)));
    const p = document.createElement("p");
    p.textContent = e.answer;
    item.appendChild(p);
    (e.teachings ?? []).forEach((tc) => item.appendChild(teachingEl(tc)));
    const del = document.createElement("button");
    del.className = "link";
    del.textContent = t("delete");
    del.onclick = async () => {
      if (!confirm(t("confirm_delete"))) return;
      const r = await api(`/api/journal/${encodeURIComponent(e.id)}`, undefined, "DELETE");
      if (r.ok) item.remove();
      if (!list.children.length) $("journal-empty").classList.remove("hidden");
    };
    item.appendChild(del);
    list.appendChild(item);
  }
}

// ---------- tabs ----------
let currentTab = "today";
function showTab(name) {
  currentTab = name;
  for (const id of ["today", "main", "meditate", "coach", "journal"]) $(id).classList.toggle("hidden", id !== name);
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  if (name === "journal") openJournal();
  if (name === "coach") loadCoach();
  if (name === "today") loadToday();
  if (name === "meditate") loadMeditate();
}
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));

// ---------- today ----------
let todayData = null;

async function loadToday() {
  const { ok, data } = await api("/api/today");
  if (!ok) return;
  todayData = data;
  renderToday();
}

function greetingText() {
  const h = new Date().getHours();
  const key = h < 12 ? "good_morning" : h < 17 ? "good_afternoon" : "good_evening";
  const name = AtmaAuth.name();
  return name ? `${t(key)}, ${name} 🙏` : `${t(key)} 🙏`;
}

function todayAffirmation() {
  const d = todayData;
  const te = LANG === "te";
  const j = d.journey?.active;
  // A running journey gives the day's affirmation; otherwise the library one for the user's topic.
  const library = j && !j.finished ? (te ? j.content.aff_te : j.content.aff) : (te ? d.affirmation.te : d.affirmation.en);
  return { main: d.personalAffirmation || library, more: d.personalAffirmation ? library : null };
}

// ---------- 7-day journeys ----------
function renderJourney() {
  const box = $("journey-box");
  const jv = todayData.journey;
  const te = LANG === "te";
  box.innerHTML = "";
  const j = jv?.active;
  const inJourney = Boolean(j && !j.finished);
  $("wisdom-wrap").classList.toggle("hidden", inJourney);   // the journey card has its own wisdom
  $("practice-wrap").classList.toggle("hidden", inJourney); // ...and its own meditation
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  if (!j || j.finished) {
    box.appendChild(el("div", "lbl", t("journeys_title")));
    if (j?.finished) box.appendChild(el("p", "done-note", t("journey_finished", { name: te ? j.title_te : j.title })));
    else box.appendChild(el("p", "journey-intro", t("journeys_intro")));
    (jv?.list ?? []).forEach((m) => {
      const row = el("div", "journey-option");
      const text = el("div");
      text.append(el("div", "jo-title", `${m.emoji} ${te ? m.title_te : m.title}`), el("div", "jo-intro", te ? m.intro_te : m.intro));
      const go = el("button", "btn jo-start", t("journey_start"));
      go.type = "button";
      go.onclick = () => journeyAction({ action: "start", id: m.id });
      row.append(text, go);
      box.appendChild(row);
    });
    return;
  }

  const c = j.content;
  const head = el("div", "journey-head");
  head.append(el("div", "lbl", `${j.emoji} ${te ? j.title_te : j.title}`), el("span", "badge", t("day_of_n", { n: j.day, m: j.total })));
  box.appendChild(head);
  const dots = el("div", "jdots");
  for (let i = 1; i <= j.total; i++) dots.appendChild(el("span", "jdot" + (i <= j.completed.length ? " done" : i === j.day ? " now" : ""), i <= j.completed.length ? "✓" : String(i)));
  box.appendChild(dots);
  box.appendChild(el("h3", "journey-theme", te ? c.theme_te : c.theme));
  if (c.verse) box.appendChild(verseEl(c.verse));
  if (c.teaching) box.appendChild(teachingEl(c.teaching));
  box.appendChild(el("div", "section-lbl", t("todays_step")));
  box.appendChild(el("p", "journey-step", te ? c.step_te : c.step));
  if (c.meditation && typeof meditationCard === "function") {
    box.appendChild(el("div", "section-lbl", t("practice_today")));
    const mbox = el("div");
    box.appendChild(mbox);
    loadMeditations().then(() => mbox.appendChild(meditationCard(c.meditation)));
  }
  box.appendChild(el("div", "section-lbl", t("journal_prompt")));
  box.appendChild(el("p", "journey-prompt", te ? c.prompt_te : c.prompt));
  if (j.doneToday) {
    const note = j.completed.at(-1)?.note;
    if (note) box.appendChild(el("p", "journey-note", `📝 ${note}`));
    box.appendChild(el("p", "done-note", j.day >= j.total ? t("journey_last_done") : t("journey_day_done", { n: j.day, next: j.day + 1 })));
  } else {
    const ta = el("textarea", "journey-input");
    ta.placeholder = t("journal_ph");
    ta.maxLength = 2000;
    const done = el("button", "btn", t("journey_complete", { n: j.day }));
    done.type = "button";
    done.style.width = "100%";
    done.onclick = () => journeyAction({ action: "complete", note: ta.value });
    box.append(ta, done);
  }
  const stop = el("button", "link journey-stop", t("journey_stop"));
  stop.type = "button";
  stop.onclick = () => { if (confirm(t("journey_stop_confirm"))) journeyAction({ action: "stop" }); };
  box.appendChild(stop);
}

async function journeyAction(body) {
  const { ok, data } = await api("/api/journey", body);
  if (!ok) return alert(errorText(data));
  todayData = { ...todayData, journey: data.journey, streak: data.streak };
  renderToday();
  if (body.action === "start") $("journey-box").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderToday() {
  const d = todayData;
  if (!d) return;
  $("today-greeting").textContent = greetingText();
  renderJourney();
  $("streak").classList.toggle("hidden", !d.streak);
  $("streak").textContent = d.streak === 1 ? t("streak_one") : t("streak", { n: d.streak });

  const aff = todayAffirmation();
  $("aff-text").textContent = aff.main;
  $("aff-more").classList.toggle("hidden", !aff.more);
  if (aff.more) $("aff-more").textContent = `${t("also_today")} ${aff.more}`;
  $("aff-done").classList.toggle("hidden", d.day.affirmed);
  $("aff-said").classList.toggle("hidden", !d.day.affirmed);

  const wb = $("wisdom-box");
  wb.innerHTML = "";
  wb.appendChild(d.wisdom.type === "verse" ? verseEl(d.wisdom.verse) : teachingEl(d.wisdom.teaching));

  $("step-text").textContent = d.step ? d.step.action : t("no_step");
  $("step-done").classList.toggle("hidden", !d.step || d.day.stepDone);
  $("step-said").classList.toggle("hidden", !(d.step && d.day.stepDone));
  $("step-find").classList.toggle("hidden", Boolean(d.step));
  // During a journey, the journey card already has today's step: hide the empty Guide step card.
  const inJourney = Boolean(d.journey?.active && !d.journey.active.finished);
  document.querySelector("#today .today-step").classList.toggle("hidden", inJourney && !d.step);

  const pb = $("practice-box");
  pb.innerHTML = "";
  if (d.meditation && typeof meditationCard === "function") {
    loadMeditations().then(() => { pb.innerHTML = ""; pb.appendChild(meditationCard(d.meditation)); });
  } else {
    pb.appendChild(practiceEl(d.practice));
  }
  document.getElementById("med-done-note")?.remove();
  if (d.day.meditated) {
    const note = document.createElement("p");
    note.id = "med-done-note";
    note.className = "done-note";
    note.textContent = t("med_done_today");
    pb.after(note);
  }

  const done = d.day.gratitude?.length;
  $("grat-form").classList.toggle("hidden", Boolean(done));
  $("grat-list").classList.toggle("hidden", !done);
  $("grat-list").innerHTML = "";
  (d.day.gratitude ?? []).forEach((g) => {
    const li = document.createElement("li");
    li.textContent = `🙏 ${g}`;
    $("grat-list").appendChild(li);
  });
}

async function todayAction(body) {
  const { ok, data } = await api("/api/today", body);
  if (!ok) return alert(errorText(data));
  todayData = { ...todayData, ...data };
  renderToday();
}

$("aff-done").onclick = () => todayAction({ action: "affirm" });
$("step-done").onclick = () => todayAction({ action: "step" });
$("step-find").onclick = () => showTab("coach");
$("aff-listen").onclick = () => speakText(todayAffirmation().main, $("aff-listen"), 3);
$("aff-share").onclick = () => {
  const text = todayAffirmation().main;
  const label = t("todays_affirmation");
  shareVerse({ ref: label, ref_te: label, sanskrit: "", sanskrit_te: "", english: text, english_te: text }, $("aff-share"));
};
$("grat-form").onsubmit = (e) => {
  e.preventDefault();
  todayAction({ action: "gratitude", items: ["grat-1", "grat-2", "grat-3"].map((id) => $(id).value) });
};
onLangChange.push(() => { if (currentTab === "today") renderToday(); });

// ---------- coach (conversation) ----------
let coachChat = null;
let coachBusy = false;

function practiceEl(p) {
  const te = LANG === "te";
  const box = document.createElement("div");
  box.className = "practice";
  const head = document.createElement("div");
  head.className = "practice-head";
  head.textContent = `🧘 ${te ? p.name_te : p.name} · ${p.minutes} ${t("min")}`;
  const src = document.createElement("div");
  src.className = "practice-src";
  src.textContent = te ? p.source_te : p.source;
  const steps = document.createElement("p");
  steps.textContent = te ? p.steps_te : p.steps;
  box.append(head, src, steps);
  return box;
}

async function loadCoach() {
  if (coachChat) return renderCoach();
  $("coach-chat").innerHTML = "";
  const wait = document.createElement("p");
  wait.className = "thinking";
  wait.textContent = t("loading");
  $("coach-chat").appendChild(wait);
  const { ok, data } = await api(`/api/coach?lang=${LANG}`);
  if (!ok) { wait.textContent = errorText(data); return; }
  coachChat = data;
  renderCoach();
}

function coachMessageEl(m) {
  const el = document.createElement("div");
  el.className = m.role === "user" ? "msg user" : "msg guide";
  if (m.role === "user") { el.textContent = m.text; return el; }
  // Verse first, then the coach's words (which refer to it), then any practice.
  (m.verses ?? []).forEach((v) => el.appendChild(verseEl(v)));
  const p = document.createElement("p");
  p.textContent = m.text;
  el.appendChild(p);
  (m.teachings ?? []).forEach((tc) => el.appendChild(teachingEl(tc)));
  (m.practices ?? []).forEach((pr) => el.appendChild(practiceEl(pr)));
  return el;
}

function renderCoach(scroll = true) {
  const c = coachChat;
  if (!c) return;
  // Current step banner
  $("commit-banner").classList.toggle("hidden", !c.commitment);
  if (c.commitment) {
    $("commit-action").textContent = c.commitment.action;
    $("commit-sankalpa").textContent = `“${c.commitment.sankalpa}”`;
  }
  // Messages
  const box = $("coach-chat");
  box.innerHTML = "";
  c.messages.forEach((m) => box.appendChild(coachMessageEl(m)));
  // Quick replies from the latest coach message
  const last = c.messages.at(-1);
  const quick = $("coach-quick");
  quick.innerHTML = "";
  if (last?.role === "coach") {
    (last.quickReplies ?? []).forEach((q) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = q;
      b.onclick = () => sendCoach(q);
      quick.appendChild(b);
    });
  }
  if (scroll) box.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function sendCoach(text) {
  text = String(text || "").trim();
  if (!text || coachBusy) return;
  coachBusy = true;
  $("coach-error").textContent = "";
  $("coach-send").disabled = true;
  $("coach-quick").innerHTML = "";
  $("coach-chat").appendChild(coachMessageEl({ role: "user", text }));
  const thinking = coachMessageEl({ role: "coach", text: t("coach_thinking") });
  thinking.querySelector("p").className = "thinking";
  $("coach-chat").appendChild(thinking);
  thinking.scrollIntoView({ behavior: "smooth", block: "start" });

  const { ok, data } = await api("/api/coach/message", { text, lang: LANG });
  coachBusy = false;
  $("coach-send").disabled = false;
  if (!ok) {
    thinking.remove();
    $("coach-chat").lastElementChild?.remove(); // the unsent user bubble
    $("coach-input").value = text;
    $("coach-error").textContent = errorText(data) + (data.detail && params.has("debug") ? ` (Reason: ${data.detail})` : "");
    renderCoach(false);
    return;
  }
  coachChat = data;
  renderCoach();
}

$("coach-form").onsubmit = (e) => {
  e.preventDefault();
  const text = $("coach-input").value;
  $("coach-input").value = "";
  sendCoach(text);
};
// Enter sends on computers; Shift+Enter makes a new line.
$("coach-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) { e.preventDefault(); $("coach-form").requestSubmit(); }
});

$("coach-reset").onclick = async () => {
  if (!confirm(t("confirm_new_conversation"))) return;
  const { ok, data } = await api("/api/coach/reset", { lang: LANG });
  if (ok) { coachChat = data; renderCoach(); }
};

onLangChange.push(() => { if (currentTab === "coach" && coachChat) renderCoach(false); });

// ---------- start ----------
AtmaAuth.init(onSignInChange);
