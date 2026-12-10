"use strict";
// Lädt die verschlüsselten Texte (AES-256-GCM, Schlüssel per PBKDF2 aus dem Passwort) und zeigt sie an.

const $ = (id) => document.getElementById(id);
const PW_KEY = "lesetexte-pw";
let key = null;
let texts = [];
let voices = [];
const VOICE_KEY = "lesetexte-stimme";
const voiceIdx = () => parseInt($("voice").value, 10) || 0;
const aid = (a) => (Array.isArray(a) ? a[voiceIdx()] ?? a[0] : a); // Audio-ID der gewählten Stimme
let current = null;
const audioCache = new Map(); // Audio-ID -> Blob-URL
const player = new Audio();
let playToken = 0; // erhöht sich bei jedem Stopp, beendet laufendes „Alles vorlesen“

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pw, meta) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: b64(meta.salt), iterations: meta.iter },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}

async function fetchDecrypt(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("Datei nicht gefunden: " + url);
  const buf = new Uint8Array(await r.arrayBuffer());
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
}

async function unlock(pw) {
  const meta = await (await fetch("data/meta.json")).json();
  key = await deriveKey(pw, meta);
  const plain = await fetchDecrypt("data/texts.enc"); // wirft bei falschem Passwort
  const data = JSON.parse(new TextDecoder().decode(plain));
  texts = data.texts || data;
  voices = data.voices || ["Stimme 1"];
  const sel = $("voice");
  sel.replaceChildren(...voices.map((v, i) => new Option(v, i)));
  const saved = parseInt(localStorage.getItem(VOICE_KEY), 10);
  if (saved >= 0 && saved < voices.length) sel.value = saved;
  $("voiceLabel").hidden = voices.length < 2;
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2500);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- Audio ----------
async function audioUrl(id) {
  if (!audioCache.has(id)) {
    const p = fetchDecrypt(`data/a/${id}.enc`).then((b) => URL.createObjectURL(new Blob([b], { type: "audio/mpeg" })));
    audioCache.set(id, p);
    p.catch(() => audioCache.delete(id));
  }
  return audioCache.get(id);
}

function stop() {
  playToken++;
  player.pause();
  player.onended = player.onerror = null;
  document.querySelectorAll(".active, .playing").forEach((e) => e.classList.remove("active", "playing"));
  setPlayAllLabel(false);
}

// Spielt eine Aufnahme; löst mit true auf, wenn sie zu Ende lief, sonst false.
async function play(id, token) {
  const url = await audioUrl(id);
  if (token !== playToken) return false;
  return new Promise((resolve) => {
    player.onended = () => resolve(true);
    player.onerror = () => resolve(false);
    player.src = url;
    player.playbackRate = parseFloat($("rate").value);
    player.play().catch(() => resolve(false));
    const myToken = token;
    const check = setInterval(() => {
      if (playToken !== myToken) { clearInterval(check); resolve(false); }
    }, 150);
    player.addEventListener("ended", () => clearInterval(check), { once: true });
  });
}

async function playSentences(from, single) {
  stop();
  const token = playToken;
  setPlayAllLabel(!single);
  const cards = document.querySelectorAll(".sentence");
  const end = single ? from + 1 : current.sentences.length;
  for (let i = from; i < end; i++) {
    cards.forEach((c) => c.classList.remove("active"));
    cards[i].classList.add("active");
    cards[i].scrollIntoView({ behavior: "smooth", block: "center" });
    if (i + 1 < end) audioUrl(aid(current.sentences[i + 1].audio)); // vorladen
    let ok;
    try { ok = await play(aid(current.sentences[i].audio), token); } catch { ok = false; toast("Audio konnte nicht geladen werden."); }
    if (!ok || token !== playToken) return;
    if (!single && i + 1 < end) await new Promise((r) => setTimeout(r, 500));
    if (token !== playToken) return;
  }
  if (token === playToken) stop();
}

async function playWord(btn, w) {
  stop();
  const token = playToken;
  btn.classList.add("playing");
  try { await play(aid(w.audio), token); } catch { toast("Audio konnte nicht geladen werden."); }
  btn.classList.remove("playing");
}

function setPlayAllLabel(playing) {
  $("playAll").textContent = playing ? "■ Stopp" : "▶ Alles vorlesen";
  $("playAll").dataset.playing = playing ? "1" : "";
}

// ---------- Ansichten ----------
function show(view) {
  for (const v of ["login", "list", "reader"]) $(v).hidden = v !== view;
  $("back").hidden = view !== "reader";
  if (view !== "reader") { stop(); $("title").textContent = "Lesetexte"; }
  window.scrollTo(0, 0);
}

function renderList() {
  const list = $("list");
  list.replaceChildren();
  texts.forEach((t, i) => {
    const b = el("button", "card textItem");
    b.append(el("h3", null, `${i + 1}. ${t.title}`));
    b.append(el("div", "ar", t.sentences[0]?.arabic || ""));
    b.append(el("div", "muted", `${t.sentences.length} Sätze`));
    b.onclick = () => { location.hash = `#t${i + 1}`; };
    list.append(b);
  });
}

function renderReader(t) {
  current = t;
  $("title").textContent = t.title;
  $("note").textContent = t.note || "";
  const box = $("sentences");
  box.replaceChildren();
  t.sentences.forEach((s, i) => {
    const card = el("section", "card sentence");
    const head = el("div", "sHead");
    head.append(el("span", "num", `Satz ${i + 1}`));
    const pb = el("button", "sPlay", "▶");
    pb.setAttribute("aria-label", `Satz ${i + 1} vorlesen`);
    pb.onclick = () => (card.classList.contains("active") ? stop() : playSentences(i, true));
    head.append(pb);
    card.append(head);

    const words = el("div", "words");
    for (const w of s.words) {
      const wb = el("button", "word");
      wb.append(el("span", "ar", w.arabic));
      if (w.translit) wb.append(el("span", "tr", w.translit));
      if (w.german) wb.append(el("span", "de", w.german));
      if (w.audio) wb.onclick = () => playWord(wb, w);
      words.append(wb);
    }
    if (!s.words.length) words.append(el("span", "word", s.arabic));
    card.append(words);

    const det = el("details");
    det.append(el("summary", null, "Ganzer Satz"));
    if (s.translit) det.append(el("p", "sTr", s.translit));
    if (s.german) det.append(el("p", "sDe", s.german));
    card.append(det);
    box.append(card);
  });
}

function route() {
  if (!key) return show("login");
  const m = location.hash.match(/^#t(\d+)$/);
  const t = m && texts[parseInt(m[1], 10) - 1];
  if (t) { stop(); renderReader(t); show("reader"); }
  else show("list");
}

// ---------- Start ----------
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  const pw = $("pw").value;
  $("loginBtn").disabled = true;
  $("loginErr").hidden = true;
  try {
    await unlock(pw);
    sessionStorage.setItem(PW_KEY, pw);
    renderList();
    route();
  } catch {
    key = null;
    $("loginErr").textContent = "Passwort stimmt nicht.";
    $("loginErr").hidden = false;
  } finally {
    $("loginBtn").disabled = false;
  }
};

$("back").onclick = () => { location.hash = ""; };
$("playAll").onclick = () => ($("playAll").dataset.playing ? stop() : playSentences(0, false));
$("tTranslit").onchange = (e) => document.body.classList.toggle("noTr", !e.target.checked);
$("tGerman").onchange = (e) => document.body.classList.toggle("noDe", !e.target.checked);
$("voice").onchange = () => { stop(); localStorage.setItem(VOICE_KEY, $("voice").value); };
$("rate").onchange = () => (player.playbackRate = parseFloat($("rate").value));
window.addEventListener("hashchange", route);

(async () => {
  const saved = sessionStorage.getItem(PW_KEY);
  if (saved) {
    try { await unlock(saved); renderList(); } catch { key = null; sessionStorage.removeItem(PW_KEY); }
  }
  route();
})();
