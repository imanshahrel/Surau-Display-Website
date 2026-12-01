(() => {
  "use strict";
  const C = window.CONFIG;
  const TZ = "Asia/Kuala_Lumpur";
  const $ = (id) => document.getElementById(id);

  const PRAYERS = [
    { key: "subuh",   label: "Subuh",   api: "Fajr" },
    { key: "syuruk",  label: "Syuruk",  noAlert: true },
    { key: "zohor",   label: "Zohor",   api: "Dhuhr" },
    { key: "asar",    label: "Asar",    api: "Asr" },
    { key: "maghrib", label: "Maghrib", api: "Maghrib" },
    { key: "isyak",   label: "Isyak",   api: "Isha" }
  ];
  const DAYS = ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"];
  const MONTHS = ["Januari", "Februari", "Mac", "April", "Mei", "Jun", "Julai", "Ogos", "September", "Oktober", "November", "Disember"];
  const HIJRI_MONTHS = ["Muharram", "Safar", "Rabiulawal", "Rabiulakhir", "Jamadilawal", "Jamadilakhir", "Rejab", "Syaaban", "Ramadan", "Syawal", "Zulkaedah", "Zulhijjah"];

  // ---------- Time helpers (always Malaysia time, whatever the device says) ----------
  // Testing: add ?at=12:49 to the URL to pretend it is 12:49 today.
  let debugOffsetMs = 0;
  const at = new URLSearchParams(location.search).get("at");
  if (at && /^\d{1,2}:\d{2}$/.test(at)) {
    const [h, m] = at.split(":").map(Number);
    const k = klParts(new Date());
    debugOffsetMs = ((h * 3600 + m * 60) - (k.h * 3600 + k.mi * 60 + k.s)) * 1000;
  }
  const now = () => new Date(Date.now() + debugOffsetMs);

  function klParts(d) {
    const p = {};
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23"
    }).formatToParts(d).forEach((x) => { if (x.type !== "literal") p[x.type] = parseInt(x.value, 10); });
    // Weekday from the KL calendar date itself
    const wd = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second, wd };
  }

  function hijriString(y, mo, d) {
    // Use noon UTC of the KL calendar date, then shift by the configured offset
    const base = new Date(Date.UTC(y, mo - 1, d, 12) + (C.hijriOffsetDays || 0) * 86400000);
    const p = {};
    new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", {
      timeZone: "UTC", day: "numeric", month: "numeric", year: "numeric"
    }).formatToParts(base).forEach((x) => { if (x.type !== "literal") p[x.type] = x.value; });
    const year = String(p.year).replace(/\D/g, "");
    return `${p.day} ${HIJRI_MONTHS[parseInt(p.month, 10) - 1]} ${year}H`;
  }

 // e-solat gives the official Malaysian Hijri date as "1448-05-27"
  function hijriFromEsolat(h) {
    const m = String(h).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    return m ? `${parseInt(m[3], 10)} ${HIJRI_MONTHS[parseInt(m[2], 10) - 1]} ${m[1]}H` : "";
  }

  // ---------- Prayer times (official JAKIM e-solat data, read from prayer-times.json) ----------
  const pad = (n) => String(n).padStart(2, "0");
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, ogo: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dis: 12 };
  const FIELDS = {
    subuh: ["fajr", "subuh"], syuruk: ["syuruk"], zohor: ["dhuhr", "zohor"], asar: ["asr", "asar"],
    maghrib: ["maghrib"], isyak: ["isha", "isyak"]
  };

  // Accepts "07-Nov-2026", "2026-11-07" or "07/11/2026" -> "2026-11-07"
  function dateKey(s) {
    s = String(s).trim();
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    if ((m = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3,})[-\/ ](\d{4})/))) {
      const mo = MON[m[2].slice(0, 3).toLowerCase()];
      if (mo) return `${m[3]}-${pad(mo)}-${pad(m[1])}`;
    }
    if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    return null;
  }

  async function loadTable() {
    const res = await fetch("prayer-times.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("prayer-times.json HTTP " + res.status);
    const json = await res.json();
    const rows = Array.isArray(json) ? json : (json.prayerTime || json.data);
    if (!Array.isArray(rows)) throw new Error("prayer-times.json: no prayerTime list found");
    const out = {};
    rows.forEach((row) => {
      const key = dateKey(row.date);
      if (!key) return;
      const day = { hijri: row.hijri || null };
      for (const k in FIELDS) {
        const v = FIELDS[k].map((n) => row[n]).find(Boolean);
        if (v) day[k] = String(v).slice(0, 5);   // "13:11:00" -> "13:11"
      }
      out[key] = day;
    });
    return out;
  }

  let today = null; // { subuh: minutesOfDay, ... , hijri: "1448-05-27" or null }
  let todayKey = "";
  let busy = false;
  let nextTry = 0;

  async function ensureToday() {
    const k = klParts(now());
    const key = `${k.y}-${pad(k.mo)}-${pad(k.d)}`;
    if ((key === todayKey && today) || busy || Date.now() < nextTry) return;
    busy = true;
    try {
      const table = await loadTable();
      let row = table[key];
      const exact = !!row;
      if (!exact) {
        // Date missing (e.g. new year not published yet): use the latest earlier day, times differ by ~1 minute
        const earlier = Object.keys(table).filter((d) => d < key).sort().pop();
        if (!earlier) throw new Error("No prayer times for " + key);
        console.warn("No entry for " + key + ", using " + earlier);
        row = table[earlier];
      }
      const t = { hijri: exact ? row.hijri : null };
      PRAYERS.forEach((p) => {
        const [h, m] = row[p.key].split(":").map(Number);
        t[p.key] = h * 60 + m + ((C.adjustMinutes && C.adjustMinutes[p.key]) || 0);
      });
      today = t;
      todayKey = key;
      renderPrayers();
    } catch (e) {
      console.warn("Prayer times unavailable:", e);
      nextTry = Date.now() + 60 * 1000;   // retry in a minute
    } finally {
      busy = false;
    }
  }
  
  // ---------- Rendering ----------
  function fmt12(mins) {
    const h = Math.floor(mins / 60), m = mins % 60;
    return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? "PM" : "AM"}`;
  }

  function renderPrayers() {
    const ul = $("prayers");
    if (!ul.children.length) {
      PRAYERS.forEach((p) => {
        const li = document.createElement("li");
        li.className = "prayer";
        li.id = "p-" + p.key;
        li.innerHTML = `<span class="name">${p.label}</span><span class="time">--:--</span>`;
        ul.appendChild(li);
      });
    }
    if (!today) return;
    const k = klParts(now());
    const nowMin = k.h * 60 + k.mi;
    let nextKey = null;
    for (const p of PRAYERS) { if (today[p.key] > nowMin) { nextKey = p.key; break; } }
    PRAYERS.forEach((p) => {
      const li = $("p-" + p.key);
      li.querySelector(".time").textContent = fmt12(today[p.key]);
      li.classList.toggle("passed", today[p.key] <= nowMin);
      li.classList.toggle("next", p.key === nextKey);
    });
  }

  function tick() {
    const d = now();
    const k = klParts(d);
    $("clockTime").textContent = `${((k.h + 11) % 12) + 1}:${pad(k.mi)}`;
    $("clockAmpm").textContent = k.h >= 12 ? "PM" : "AM";
    $("dateDay").textContent = DAYS[k.wd];
    $("dateGreg").textContent = `${k.d} ${MONTHS[k.mo - 1]} ${k.y}`;
    $("dateHijri").textContent = (today && today.hijri) ? hijriFromEsolat(today.hijri) : hijriString(k.y, k.mo, k.d);    ensureToday();
    renderPrayers();
    updateAlert(k);
  }

  // ---------- Adhan (sound) ----------
  const adhanMain  = C.adhan ? new Audio(C.adhan) : null;
  const adhanSubuh = C.adhanSubuh ? new Audio(C.adhanSubuh) : null;
  [adhanMain, adhanSubuh].forEach((a) => { if (a) a.preload = "auto"; });
  let adhanPlayed = "";
  let soundOn = false;      // true once the sound button is switched on (or the browser already allows sound)

  function playAdhan(p) {
    if (!soundOn) return;                         // button is off: stay silent
    const stamp = todayKey + p.key;
    if (adhanPlayed === stamp) return;            // only once per prayer
    adhanPlayed = stamp;
    const a = (p.key === "subuh" && adhanSubuh) || adhanMain;
    if (!a) return;
    a.currentTime = 0;
    a.play().catch(() => console.warn("Adhan blocked by the browser"));
  }

  // Sound button in the top bar. Browsers need one click per page load before they allow sound.
  // Click = switch on, click again = switch off.
  const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  const soundBtn = $("soundBtn");
  soundBtn.hidden = !C.adhan;
  function paintSoundBtn() {
    soundBtn.classList.toggle("on", soundOn);
    soundBtn.setAttribute("aria-pressed", soundOn);
    soundBtn.title = soundOn ? "Suara azan: hidup" : "Suara azan: mati (klik untuk hidupkan)";
  }
  soundBtn.addEventListener("click", () => {
    if (soundOn) { soundOn = false; paintSoundBtn(); return; }
    new Audio(SILENCE).play().then(() => { soundOn = true; paintSoundBtn(); }).catch(() => {});
  });
  // If the browser was started with the autoplay flag, sound is already allowed:
  new Audio(SILENCE).play().then(() => { soundOn = true; paintSoundBtn(); }).catch(paintSoundBtn);
  
  // ---------- Alerts ----------
    function updateAlert(k) {
    const box = $("alert");
    const card = box.querySelector(".alert-card");
    const icon = $("alertIcon");
    if (!today) { box.hidden = true; return; }
    const nowSec = k.h * 3600 + k.mi * 60 + k.s;
    const pre = (C.alertMinutesBefore || 10) * 60;
    const post = (C.alertAtTimeMinutes || 2) * 60;
    const iq = (C.iqamahCountdownMinutes || 10) * 60;
    icon.hidden = true;
    card.classList.remove("iqamah");
    const img = $("alertImage");
    img.hidden = true;
    card.hidden = false;
    const inprog = (C.prayerInProgressMinutes || 15) * 60;
    for (const p of PRAYERS) {
      if (p.noAlert) continue;
      const t = today[p.key] * 60;
      // 1) countdown to prayer time
      if (nowSec >= t - pre && nowSec < t) {
        const left = t - nowSec;
        $("alertKicker").textContent = `${Math.ceil(left / 60)} minit lagi menjelang waktu ${p.label}`;
        $("alertTitle").textContent = `${pad(Math.floor(left / 60))}:${pad(left % 60)}`;
        $("alertSub").textContent = fmt12(today[p.key]); 
        box.hidden = false;
        return;
      }
      // 2) prayer time has entered
      if (nowSec >= t && nowSec < t + post) {
        if (nowSec < t + 30) playAdhan(p);
        $("alertKicker").textContent = "Telah masuk waktu";
        $("alertTitle").textContent = p.label;
        $("alertSub").textContent = "Marilah menunaikan solat, luruskan dan rapatkan saf";
        box.hidden = false;
        return;
      }
      // 3) countdown to iqamah
      if (nowSec >= t + post && nowSec < t + post + iq) {
        const left = t + post + iq - nowSec;
        $("alertKicker").textContent = `${Math.ceil(left / 60)} minit lagi menjelang iqamah ${p.label}`;
        $("alertTitle").textContent = `${pad(Math.floor(left / 60))}:${pad(left % 60)}`;
        $("alertSub").textContent = "Sila matikan telefon bimbit anda"; 
        icon.hidden = false;
        card.classList.add("iqamah");
        box.hidden = false;
        return;
      }
      // 4) prayer in progress: full-screen picture
      if (nowSec >= t + post + iq && nowSec < t + post + iq + inprog) {
        if (img.complete && img.naturalWidth > 0) {
          card.hidden = true;
          img.hidden = false;
        } else {   // picture missing: show text instead
          $("alertKicker").textContent = "Solat sedang berlangsung";
          $("alertTitle").textContent = p.label;
          $("alertSub").textContent = "Sila lurus dan rapatkan saf";
        }
        box.hidden = false;
        return;
      }
    }
    box.hidden = true;
  }

  // ---------- Ticker (reads ticker.txt, refreshes live) ----------
  let tickerSig = "";
  async function loadTicker() {
    try {
      const res = await fetch("ticker.txt?t=" + Date.now(), { cache: "no-store" });
      const text = await res.text();
      const lines = text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
      const sig = lines.join("\n");
      if (sig === tickerSig) return;
      tickerSig = sig;
      buildTicker(lines.length ? lines : ["Selamat datang"]);
    } catch (e) { console.warn("ticker.txt unavailable", e); }
  }

  function buildTicker(lines) {
    const track = $("tickerTrack");
    const makeSet = () => {
      const set = document.createElement("span");
      set.className = "ticker-set";
      lines.forEach((l) => {
        const item = document.createElement("span");
        item.className = "ticker-item";
        item.textContent = l;
        const sep = document.createElement("span");
        sep.className = "ticker-sep";
        sep.textContent = "✦";
        set.append(item, sep);
      });
      return set;
    };
    track.replaceChildren();
    let first = makeSet();
    track.appendChild(first);
    // repeat the set until one half is wider than the screen, then double it for a seamless loop
    let guard = 0;
    while (first.offsetWidth < window.innerWidth && guard++ < 20) {
      first.append(...Array.from(makeSet().childNodes));
    }
    track.appendChild(first.cloneNode(true));
    const dur = first.offsetWidth / (C.tickerSpeed || 90);
    track.style.animationDuration = dur + "s";
  }

  // ---------- Slideshow (reads slides.json) ----------
  let slidesSig = "";
  let slideTimer = null;
  async function loadSlides() {
    try {
      const res = await fetch("slides.json?t=" + Date.now(), { cache: "no-store" });
      const data = await res.json();
      const list = (data.slides || []).filter(Boolean);
      const secs = data.seconds || C.slideSeconds || 12;
      const sig = JSON.stringify([list, secs]);
      if (sig === slidesSig) return;
      slidesSig = sig;
      buildSlides(list, secs);
    } catch (e) { console.warn("slides.json unavailable", e); }
  }

  
  const isVideo = (src) => /\.(mp4|webm|m4v|mov|ogv)(\?.*)?$/i.test(src);

  function buildSlides(list, secs) {
    const box = $("slideshow");
    clearTimeout(slideTimer);
    box.replaceChildren();
    if (!list.length) {
      box.innerHTML = '<div class="slide-empty">Tiada slaid</div>';
      return;
    }
    const slides = list.map((src) => {
      const el = document.createElement("div");
      el.className = "slide";
      const video = isVideo(src);
      let media;
      if (video) {
        media = document.createElement("video");
        media.muted = true;          // muted videos may autoplay without a click
        media.playsInline = true;
        media.preload = "auto";
        media.src = src;
      } else {
        el.style.setProperty("--img", `url("${src}")`);
        media = document.createElement("img");
        media.src = src;
        media.alt = "";
      }
      el.appendChild(media);
      box.appendChild(el);
      return { el, media, video };
    });

    function show(n) {
      clearTimeout(slideTimer);
      slides.forEach((s, idx) => {
        s.el.classList.toggle("active", idx === n);
        if (s.video && idx !== n) s.media.pause();
      });
      const cur = slides[n];
      const next = () => show((n + 1) % slides.length);
      if (cur.video) {
        const m = cur.media;
        const skipSoon = () => { clearTimeout(slideTimer); slideTimer = setTimeout(next, 3000); };
        m.currentTime = 0;
        m.onended = next;                         // go on when the video finishes
        m.onerror = skipSoon;                     // broken file: move on
        m.play().catch(skipSoon);
        slideTimer = setTimeout(next, (C.videoMaxSeconds || 300) * 1000);   // safety net if a video stalls
      } else if (slides.length > 1) {
        slideTimer = setTimeout(next, secs * 1000);
      }
    }
    show(0);
  }

  // ---------- Boot ----------
  $("surauName").textContent = C.surauName;
  const logo = $("logo");
  logo.src = C.logo;
  logo.onerror = () => { logo.style.display = "none"; };
  if (C.prayerImage) $("alertImage").src = C.prayerImage;

  renderPrayers();
  tick();
  setInterval(tick, 1000);
  loadTicker();
  loadSlides();
  setInterval(() => { loadTicker(); loadSlides(); }, (C.refreshSeconds || 60) * 1000);

  // Reload once a day (~3:30 AM KL) so any new code/config on GitHub is picked up
  setInterval(() => {
    const k = klParts(new Date());
    if (C.dailyReload !== false && k.h === 3 && k.mi === 30 && k.s < 2) location.reload();  }, 1000);
})();
