// ==========================================
// KREDENSIAL SUPABASE
// ==========================================
const SUPABASE_URL = "https://izswewzehvfafiahuyzo.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_eYdGqkN36VhhOe4UFCtQxw_L54jXmGi";

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// State lokal & pengaturan default (Jam 09:00, Gaji Rp 3.500.000, Cut-off Tgl 21, Gajian Tgl 25)
let currentUser = null;
let attendanceData = [];
let transactionData = [];
let isEditingChips = false;
let isPrivacyMode = JSON.parse(localStorage.getItem("dailyhub_privacy_v1")) || false;
let simWorkDays = null;

let settings = JSON.parse(localStorage.getItem("dailyhub_settings_v2")) || {
  startTime: "09:00",
  baseSalary: 3500000,
  cutoffDay: 21,
  payday: 25
};

const DEFAULT_QUICK_CHIPS = [
  { id: "c1", label: "🍱 Makan", category: "Makan", amount: 20000, note: "Makan" },
  { id: "c2", label: "☕ Kopi", category: "Jajan", amount: 18000, note: "Kopi" },
  { id: "c3", label: "⛽ Bensin", category: "Transport", amount: 25000, note: "Bensin" },
  { id: "c4", label: "🅿️ Parkir", category: "Transport", amount: 2000, note: "Parkir" }
];

let quickChips = JSON.parse(localStorage.getItem("dailyhub_quick_chips_v1")) || DEFAULT_QUICK_CHIPS;

// Format Rupiah & Tanggal (Mendukung Mode Privasi)
const formatRp = (num) => {
  if (isPrivacyMode) return "Rp ••••••";
  return "Rp " + Math.round(Number(num || 0)).toLocaleString("id-ID");
};

const formatShortRp = (num) => {
  if (isPrivacyMode) return "•••";
  const n = Number(num || 0);
  if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1) + "jt";
  if (n >= 1000) return Math.round(n / 1000) + "rb";
  return n.toString();
};

const toISODate = (d) => {
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d - offset).toISOString().split("T")[0];
};
const getTodayISO = () => toISODate(new Date());
const formatTimeShort = (isoStr) => {
  if (!isoStr) return "--:--";
  return new Date(isoStr).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
};
const formatReadableDate = (isoDate) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("id-ID", {
    weekday: "short", day: "numeric", month: "short", year: "numeric"
  });
};

// Menghitung rentang periode cut-off (tgl 21 s/d tgl 20) & hari kerja Senin-Jumat
function getCycleForDate(refDate) {
  const year = refDate.getFullYear();
  const month = refDate.getMonth();
  const date = refDate.getDate();

  let start, end;
  if (date >= settings.cutoffDay) {
    start = new Date(year, month, settings.cutoffDay);
    end = new Date(year, month + 1, settings.cutoffDay - 1);
  } else {
    start = new Date(year, month - 1, settings.cutoffDay);
    end = new Date(year, month, settings.cutoffDay - 1);
  }

  let totalWorkdays = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) totalWorkdays++;
    cursor.setDate(cursor.getDate() + 1);
  }

  const startLabel = start.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
  const endLabel = end.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });

  return {
    key: toISODate(start),
    title: `Periode ${startLabel} – ${endLabel}`,
    startLabel,
    startISO: toISODate(start),
    endISO: toISODate(end),
    totalWorkdays
  };
}

function getDailyRate() {
  return Math.ceil(settings.baseSalary / 22 / 1000) * 1000;
}

// Perhitungan gaji murni hari hadir (Senin-Jumat, Sabtu & Minggu tidak dihitung)
function calculateProrataWorkdays(items) {
  if (!items || items.length === 0) return 0;
  const hadirCount = items.filter((i) => i.status === "Hadir" || i.status === "WFH").length;
  return Math.min(settings.baseSalary, hadirCount * getDailyRate());
}

function getCurrentCycleInfo() {
  const now = new Date();
  const cycle = getCycleForDate(now);
  const year = now.getFullYear();
  const month = now.getMonth();
  const date = now.getDate();

  const nextPayday = date <= settings.payday
    ? new Date(year, month, settings.payday)
    : new Date(year, month + 1, settings.payday);

  const daysToPayday = Math.max(1, Math.ceil((nextPayday - new Date(year, month, date)) / 86400000) + 1);

  return {
    ...cycle,
    daysToPayday,
    paydayLabel: nextPayday.toLocaleDateString("id-ID", { day: "numeric", month: "short" })
  };
}

// ==========================================
// 0. MODE PRIVASI (SENSOR NOMINAL)
// ==========================================
function setupPrivacyToggle() {
  const logoutBtn = document.getElementById("logout-btn");
  if (!logoutBtn || document.getElementById("privacy-toggle-btn")) return;

  const wrapper = document.createElement("div");
  wrapper.className = "flex items-center gap-2";
  logoutBtn.parentNode.insertBefore(wrapper, logoutBtn);

  const eyeBtn = document.createElement("button");
  eyeBtn.id = "privacy-toggle-btn";
  eyeBtn.type = "button";
  eyeBtn.title = "Sembunyikan / Tampilkan Nominal";

  wrapper.appendChild(eyeBtn);
  wrapper.appendChild(logoutBtn);

  updatePrivacyButtonUI();

  eyeBtn.addEventListener("click", () => {
    isPrivacyMode = !isPrivacyMode;
    localStorage.setItem("dailyhub_privacy_v1", JSON.stringify(isPrivacyMode));
    updatePrivacyButtonUI();
    renderAttendance();
    renderTransactions();
    renderQuickExpenseChips();
  });
}

function updatePrivacyButtonUI() {
  const eyeBtn = document.getElementById("privacy-toggle-btn");
  if (!eyeBtn) return;

  if (isPrivacyMode) {
    eyeBtn.className = "p-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 transition active:scale-95";
    eyeBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/>
        <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/>
        <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/>
        <line x1="2" x2="22" y1="2" y2="22"/>
      </svg>
    `;
  } else {
    eyeBtn.className = "p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200 transition active:scale-95";
    eyeBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
        <circle cx="12" cy="12" r="3"/>
      </svg>
    `;
  }
}

// ==========================================
// 1. INISIALISASI & AUTENTIKASI
// ==========================================
async function init() {
  startLiveClock();
  setupPrivacyToggle();
  loadSettingsUI();
  renderQuickExpenseChips();

  const { data: { session } } = await db.auth.getSession();
  handleSession(session);

  db.auth.onAuthStateChange((_event, session) => {
    handleSession(session);
  });
}

function handleSession(session) {
  const authView = document.getElementById("auth-view");
  const appView = document.getElementById("app-view");
  const bottomNav = document.getElementById("bottom-nav");

  if (session?.user) {
    currentUser = session.user;
    authView.classList.add("hidden");
    appView.classList.remove("hidden");
    bottomNav.classList.remove("hidden");
    refreshAllData();
  } else {
    currentUser = null;
    authView.classList.remove("hidden");
    appView.classList.add("hidden");
    bottomNav.classList.add("hidden");
  }
}

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  const errEl = document.getElementById("auth-error");
  const btn = document.getElementById("login-btn");

  errEl.classList.add("hidden");
  btn.textContent = "Memproses...";
  btn.disabled = true;

  try {
    const { error } = await db.auth.signInWithPassword({ email, password });
    if (error) {
      errEl.textContent = "Login gagal: " + error.message;
      errEl.classList.remove("hidden");
    }
  } catch (err) {
    errEl.textContent = "Error koneksi: " + err.message;
    errEl.classList.remove("hidden");
  } finally {
    btn.textContent = "Masuk";
    btn.disabled = false;
  }
});

document.getElementById("logout-btn").addEventListener("click", () => db.auth.signOut());

// ==========================================
// 2. JAM LIVE & NAVIGASI TAB
// ==========================================
function startLiveClock() {
  const update = () => {
    const now = new Date();
    document.getElementById("live-clock").textContent = now.toLocaleTimeString("id-ID", {
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    document.getElementById("today-date").textContent = now.toLocaleDateString("id-ID", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
  };
  update();
  setInterval(update, 1000);
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".tab-content").forEach((el) => el.classList.add("hidden"));
    document.getElementById(target).classList.remove("hidden");

    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.remove("text-emerald-400");
      b.classList.add("text-slate-400");
    });
    btn.classList.remove("text-slate-400");
    btn.classList.add("text-emerald-400");
  });
});

async function refreshAllData() {
  await Promise.all([loadAttendance(), loadTransactions(), loadTodos()]);
}

// ==========================================
// 3. FITUR ABSENSI, KALKULATOR GAJI & PERIODE 21
// ==========================================
function renderSalarySimulator(actualHadirCycle) {
  const statHadir = document.getElementById("stat-hadir");
  const attList = document.getElementById("att-list");
  if (!statHadir && !attList) return;

  let simBox = document.getElementById("salary-sim-box");
  if (!simBox) {
    simBox = document.createElement("div");
    simBox.id = "salary-sim-box";
    simBox.className = "bg-slate-900 border border-slate-800 rounded-2xl p-3.5 my-3 space-y-3";

    const statsGrid = statHadir ? statHadir.closest(".grid") : null;
    if (statsGrid && statsGrid.parentNode) {
      statsGrid.parentNode.insertBefore(simBox, statsGrid.nextSibling);
    } else if (attList && attList.parentNode) {
      attList.parentNode.insertBefore(simBox, attList);
    }
  }

  if (simWorkDays === null) {
    simWorkDays = actualHadirCycle > 0 ? actualHadirCycle : 22;
  }

  const dailyRate = getDailyRate();
  const estSalary = Math.min(settings.baseSalary, simWorkDays * dailyRate);
  const save20 = Math.round(estSalary * 0.2);
  const net80 = estSalary - save20;
  const diffFromFull = settings.baseSalary - estSalary;

  simBox.innerHTML = `
    <div class="flex items-center justify-between">
      <div>
        <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">🧮 Simulasi Gaji Prorata</span>
        <p class="text-[10px] text-slate-500 mt-0.5">Rate: ${formatRp(dailyRate)} / hari kerja</p>
      </div>
      <span class="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
        ${simWorkDays} Hari Masuk
      </span>
    </div>

    <div class="space-y-1.5">
      <input type="range" id="salary-sim-slider" min="0" max="25" step="1" value="${simWorkDays}"
        class="w-full accent-emerald-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg" />
      <div class="flex items-center justify-between gap-1.5 pt-1">
        <button type="button" data-sim-preset="${actualHadirCycle}"
          class="sim-preset-btn flex-1 py-1 px-2 rounded-lg text-[10px] font-semibold border transition ${simWorkDays === actualHadirCycle ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300" : "bg-slate-950 border-slate-800 text-slate-400"}">
          Saat Ini (${actualHadirCycle}h)
        </button>
        <button type="button" data-sim-preset="18"
          class="sim-preset-btn flex-1 py-1 px-2 rounded-lg text-[10px] font-semibold border transition ${simWorkDays === 18 ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300" : "bg-slate-950 border-slate-800 text-slate-400"}">
          18 hr
        </button>
        <button type="button" data-sim-preset="20"
          class="sim-preset-btn flex-1 py-1 px-2 rounded-lg text-[10px] font-semibold border transition ${simWorkDays === 20 ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300" : "bg-slate-950 border-slate-800 text-slate-400"}">
          20 hr
        </button>
        <button type="button" data-sim-preset="22"
          class="sim-preset-btn flex-1 py-1 px-2 rounded-lg text-[10px] font-semibold border transition ${simWorkDays === 22 ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300" : "bg-slate-950 border-slate-800 text-slate-400"}">
          Full 22h
        </button>
      </div>
    </div>

    <div class="bg-slate-950/90 border border-slate-800/80 rounded-xl p-2.5 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-xs text-slate-400">Estimasi Gaji Cair</span>
        <span class="text-sm font-bold text-emerald-400">${formatRp(estSalary)}</span>
      </div>
      <div class="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-800/80 text-[11px]">
        <div>
          <span class="text-slate-500 block">Tabungan (20%)</span>
          <span class="font-semibold text-sky-400">${formatRp(save20)}</span>
        </div>
        <div class="text-right">
          <span class="text-slate-500 block">Siap Pakai (80%)</span>
          <span class="font-semibold text-slate-200">${formatRp(net80)}</span>
        </div>
      </div>
      <div class="text-[10px] text-right ${diffFromFull === 0 ? "text-emerald-400/90" : "text-slate-500"}">
        ${diffFromFull === 0 ? "✓ Maksimal gaji pokok tercapai" : `Selisih ${formatRp(diffFromFull)} dari gaji penuh`}
      </div>
    </div>
  `;

  const slider = document.getElementById("salary-sim-slider");
  if (slider) {
    slider.addEventListener("input", (e) => {
      simWorkDays = Number(e.target.value);
      renderSalarySimulator(actualHadirCycle);
    });
  }

  simBox.querySelectorAll(".sim-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      simWorkDays = Number(btn.dataset.simPreset);
      renderSalarySimulator(actualHadirCycle);
    });
  });
}

async function loadAttendance() {
  const { data, error } = await db
    .from("attendance")
    .select("*")
    .order("date", { ascending: false })
    .limit(365);

  if (error) return console.error(error);
  attendanceData = data || [];
  renderAttendance();
}

function renderAttendance() {
  const today = getTodayISO();
  const dayOfWeek = new Date().getDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const todayRecord = attendanceData.find((item) => item.date === today);

  const btnIn = document.getElementById("btn-clock-in");
  const btnOut = document.getElementById("btn-clock-out");
  const badge = document.getElementById("att-badge");
  const detail = document.getElementById("att-detail-text");

  if (!todayRecord && isWeekend) {
    btnIn.disabled = false;
    btnOut.disabled = true;
    badge.textContent = "Akhir Pekan (Libur)";
    badge.className = "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300";
    detail.textContent = "Sabtu & Minggu libur reguler";
  } else if (!todayRecord) {
    btnIn.disabled = false;
    btnOut.disabled = true;
    badge.textContent = "Belum Absen";
    badge.className = "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300";
    detail.textContent = `Batas telat: ${settings.startTime} • Pulang: 17:00`;
  } else if (todayRecord.status !== "Hadir") {
    btnIn.disabled = true;
    btnOut.disabled = true;
    badge.textContent = todayRecord.status;
    badge.className = "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-400";
    detail.textContent = todayRecord.note || "Tercatat tidak masuk kantor";
  } else {
    btnIn.disabled = true;
    btnOut.disabled = Boolean(todayRecord.clock_out);
    const lateInfo = todayRecord.late_minutes > 0 ? `Telat ${todayRecord.late_minutes} mnt` : "Tepat Waktu";
    badge.textContent = todayRecord.clock_out ? "Selesai Kerja" : lateInfo;
    badge.className = todayRecord.late_minutes > 0
      ? "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-400"
      : "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400";
    detail.textContent = `Masuk: ${formatTimeShort(todayRecord.clock_in)} • Pulang: ${formatTimeShort(todayRecord.clock_out)}`;
  }

  // Hitung statistik siklus aktif (tgl 21 - 20) & total keseluruhan
  const activeCycle = getCurrentCycleInfo();
  const cycleRecords = attendanceData.filter((r) => r.date >= activeCycle.startISO && r.date <= activeCycle.endISO);
  const hadirCycle = cycleRecords.filter((r) => r.status === "Hadir" || r.status === "WFH").length;
  const totalAllHadir = attendanceData.filter((r) => r.status === "Hadir" || r.status === "WFH").length;
  const totalLate = cycleRecords.reduce((sum, r) => sum + (r.late_minutes || 0), 0);

  const proratedEarned = calculateProrataWorkdays(cycleRecords);

  const hadirEl = document.getElementById("stat-hadir");
  if (hadirEl.previousElementSibling) {
    hadirEl.previousElementSibling.textContent = "Hadir Periode Ini";
  }
  hadirEl.innerHTML = `${hadirCycle}/${activeCycle.totalWorkdays} hr <span class="block text-[10px] font-normal text-slate-400">Total: ${totalAllHadir} hr</span>`;

  document.getElementById("stat-telat").textContent = `${totalLate} mnt`;

  const tunjanganEl = document.getElementById("stat-tunjangan");
  if (tunjanganEl.previousElementSibling) {
    tunjanganEl.previousElementSibling.textContent = `Gaji (${activeCycle.paydayLabel})`;
  }
  tunjanganEl.textContent = formatRp(proratedEarned);

  // Render Kalkulator Simulasi Gaji Prorata
  renderSalarySimulator(hadirCycle);

  // Kelompokkan riwayat berdasarkan periode cut-off tanggal 21
  const listEl = document.getElementById("att-list");
  if (attendanceData.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-slate-500 text-center py-4">Belum ada data absensi.</p>`;
    return;
  }

  const grouped = {};
  attendanceData.forEach((r) => {
    const [y, m, d] = r.date.split("-").map(Number);
    const info = getCycleForDate(new Date(y, m - 1, d));
    if (!grouped[info.key]) {
      grouped[info.key] = { info, items: [] };
    }
    grouped[info.key].items.push(r);
  });

  const sortedPeriods = Object.values(grouped).sort((a, b) => b.info.key.localeCompare(a.info.key));

  listEl.innerHTML = sortedPeriods.map((group) => {
    const isCurrent = group.info.key === activeCycle.key;
    const pHadir = group.items.filter((i) => i.status === "Hadir" || i.status === "WFH").length;
    const pIzin = group.items.filter((i) => i.status !== "Hadir" && i.status !== "WFH").length;
    const pSalary = calculateProrataWorkdays(group.items);

    return `
      <div class="bg-slate-900/60 border ${isCurrent ? "border-emerald-500/30" : "border-slate-800"} rounded-2xl p-3 space-y-2 mb-3">
        <div class="flex items-center justify-between pb-2 border-b border-slate-800/80">
          <div>
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-bold text-slate-100">${group.info.title}</span>
              ${isCurrent ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400">Aktif</span>` : ""}
            </div>
            <p class="text-[11px] text-slate-400 mt-0.5">
              ${pHadir} Hadir${pIzin > 0 ? ` • ${pIzin} Izin` : ""} (dari ${group.info.totalWorkdays} hr kerja)
            </p>
          </div>
          <span class="text-xs font-semibold text-emerald-400">${formatRp(pSalary)}</span>
        </div>

        <div class="space-y-1.5">
          ${group.items.map((r) => `
            <div class="bg-slate-950/80 border border-slate-800/70 rounded-xl px-3 py-2 flex items-center justify-between text-xs">
              <div>
                <p class="font-medium text-slate-200">
                  ${formatReadableDate(r.date)}
                  <span class="ml-1 text-[10px] px-1.5 py-0.5 rounded ${r.status === "Hadir" ? "bg-emerald-500/10 text-emerald-400" : "bg-sky-500/10 text-sky-400"}">
                    ${r.status}
                  </span>
                </p>
                <p class="text-[11px] text-slate-400 mt-0.5">
                  ${r.status === "Hadir" ? `In: ${formatTimeShort(r.clock_in)} • Out: ${formatTimeShort(r.clock_out)}` : (r.note || "Izin")}
                  ${r.late_minutes > 0 ? `<span class="text-rose-400 ml-1">• Telat ${r.late_minutes}m</span>` : ""}
                </p>
              </div>
              <button onclick="deleteAttendance('${r.id}')" class="text-slate-500 hover:text-rose-400 px-2 py-1">Hapus</button>
            </div>
          `).join("")}
        </div>
      </div>
    `;
  }).join("");
}

document.getElementById("btn-clock-in").addEventListener("click", async () => {
  const now = new Date();
  const [startH, startM] = settings.startTime.split(":").map(Number);
  const targetStart = new Date(now);
  targetStart.setHours(startH, startM, 0, 0);

  const diffMinutes = Math.floor((now - targetStart) / 60000);
  const lateMinutes = diffMinutes > 0 ? diffMinutes : 0;

  const { error } = await db.from("attendance").upsert({
    user_id: currentUser.id,
    date: getTodayISO(),
    clock_in: now.toISOString(),
    status: "Hadir",
    late_minutes: lateMinutes
  }, { onConflict: "user_id,date" });

  if (error) alert("Gagal Clock In: " + error.message);
  else {
    simWorkDays = null;
    loadAttendance();
  }
});

document.getElementById("btn-clock-out").addEventListener("click", async () => {
  const { error } = await db
    .from("attendance")
    .update({ clock_out: new Date().toISOString() })
    .eq("user_id", currentUser.id)
    .eq("date", getTodayISO());

  if (error) alert("Gagal Clock Out: " + error.message);
  else loadAttendance();
});

document.querySelectorAll(".status-quick-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const status = btn.dataset.status;
    if (!confirm(`Catat hari ini sebagai ${status}?`)) return;

    const { error } = await db.from("attendance").upsert({
      user_id: currentUser.id,
      date: getTodayISO(),
      status: status,
      late_minutes: 0
    }, { onConflict: "user_id,date" });

    if (error) alert("Gagal simpan status: " + error.message);
    else {
      simWorkDays = null;
      loadAttendance();
    }
  });
});

window.deleteAttendance = async (id) => {
  if (!confirm("Hapus catatan absensi ini?")) return;
  await db.from("attendance").delete().eq("id", id);
  simWorkDays = null;
  loadAttendance();
};

// ==========================================
// 4. FITUR KEUANGAN HARIAN, SPARKLINE, PETA HARI BOROS & CHIP 1-TAP
// ==========================================
function saveQuickChips() {
  localStorage.setItem("dailyhub_quick_chips_v1", JSON.stringify(quickChips));
}

function renderQuickExpenseChips() {
  const txForm = document.getElementById("tx-form");
  if (!txForm) return;

  let container = document.getElementById("quick-chips-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "quick-chips-container";
    container.className = "bg-slate-900 border border-slate-800 rounded-2xl p-3.5 mb-3 space-y-2.5";
    txForm.parentNode.insertBefore(container, txForm);
  }

  container.innerHTML = `
    <div class="flex items-center justify-between">
      <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">⚡ 1-Tap Jajan Instan</span>
      <button type="button" id="toggle-edit-chips" class="text-[11px] font-medium text-emerald-400 hover:underline">
        ${isEditingChips ? "Selesai" : "+ Atur Chip"}
      </button>
    </div>

    <div class="flex flex-wrap gap-2">
      ${quickChips.map((chip) => `
        <div class="relative inline-flex items-center">
          <button type="button" data-chip-id="${chip.id}"
            class="quick-chip-btn bg-slate-950 hover:bg-slate-800 active:scale-95 transition border border-slate-700/80 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-200 flex items-center gap-1.5">
            <span>${chip.label}</span>
            <span class="text-rose-400 font-semibold">${formatShortRp(chip.amount)}</span>
          </button>
          ${isEditingChips ? `
            <button type="button" onclick="removeQuickChip('${chip.id}')"
              class="ml-1 bg-rose-500/20 text-rose-400 rounded-lg px-1.5 py-1 text-[11px] font-bold">×</button>
          ` : ""}
        </div>
      `).join("")}
    </div>

    ${isEditingChips ? `
      <form id="add-chip-form" class="pt-2 border-t border-slate-800 grid grid-cols-12 gap-2 text-xs">
        <input type="text" id="new-chip-label" placeholder="Nama (mis. ☕ Kopi)" required
          class="col-span-5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 outline-none" />
        <input type="number" id="new-chip-amount" placeholder="Nominal" required min="500"
          class="col-span-4 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 outline-none" />
        <button type="submit"
          class="col-span-3 bg-emerald-500 text-slate-950 font-semibold rounded-lg py-1.5">Tambah</button>
      </form>
    ` : ""}
  `;

  document.getElementById("toggle-edit-chips").addEventListener("click", () => {
    isEditingChips = !isEditingChips;
    renderQuickExpenseChips();
  });

  document.querySelectorAll(".quick-chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => triggerQuickExpense(btn.dataset.chipId, btn));
  });

  const addForm = document.getElementById("add-chip-form");
  if (addForm) {
    addForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const label = document.getElementById("new-chip-label").value.trim();
      const amount = Number(document.getElementById("new-chip-amount").value);
      if (!label || !amount) return;

      quickChips.push({
        id: "c_" + Date.now(),
        label,
        category: "Jajan",
        amount,
        note: label.replace(/^[^\w\s]+/, "").trim() || label
      });
      saveQuickChips();
      renderQuickExpenseChips();
    });
  }
}

window.removeQuickChip = (id) => {
  quickChips = quickChips.filter((c) => c.id !== id);
  saveQuickChips();
  renderQuickExpenseChips();
};

async function triggerQuickExpense(chipId, btnEl) {
  if (!currentUser) return;
  const chip = quickChips.find((c) => c.id === chipId);
  if (!chip) return;

  const originalHTML = btnEl.innerHTML;
  btnEl.disabled = true;
  btnEl.innerHTML = `<span class="text-emerald-400 font-semibold">✓ Tercatat!</span>`;

  const { error } = await db.from("transactions").insert({
    user_id: currentUser.id,
    type: "expense",
    category: chip.category || "Jajan",
    amount: chip.amount,
    note: chip.note || chip.label,
    date: getTodayISO()
  });

  if (error) {
    alert("Gagal catat cepat: " + error.message);
    btnEl.innerHTML = originalHTML;
    btnEl.disabled = false;
  } else {
    await loadTransactions();
    setTimeout(() => {
      btnEl.innerHTML = originalHTML;
      btnEl.disabled = false;
    }, 900);
  }
}

function renderBalanceSparkline(cycle) {
  const balanceEl = document.getElementById("fin-balance");
  if (!balanceEl) return;

  const cardEl = balanceEl.closest(".bg-slate-900") || balanceEl.parentElement;
  let sparkWrapper = document.getElementById("fin-sparkline-box");
  if (!sparkWrapper) {
    sparkWrapper = document.createElement("div");
    sparkWrapper.id = "fin-sparkline-box";
    sparkWrapper.className = "mt-3 pt-2.5 border-t border-slate-800/80";
    cardEl.appendChild(sparkWrapper);
  }

  if (isPrivacyMode) {
    sparkWrapper.innerHTML = `
      <div class="flex items-center justify-between text-[10px] text-slate-500 mb-1">
        <span>Kurva Saldo (${cycle.startLabel} – Hari Ini)</span>
        <span>Disembunyikan</span>
      </div>
      <svg viewBox="0 0 280 38" class="w-full h-9 overflow-visible">
        <line x1="0" y1="19" x2="280" y2="19" stroke="#334155" stroke-width="1.5" stroke-dasharray="4 4" />
      </svg>
    `;
    return;
  }

  const todayISO = getTodayISO();
  const dailyNet = {};
  transactionData.forEach((t) => {
    const val = t.type === "income" ? Number(t.amount) : -Number(t.amount);
    dailyNet[t.date] = (dailyNet[t.date] || 0) + val;
  });

  const points = [];
  const [sy, sm, sd] = cycle.startISO.split("-").map(Number);
  const [ty, tm, td] = todayISO.split("-").map(Number);
  const cursor = new Date(sy, sm - 1, sd);
  const end = new Date(ty, tm - 1, td);

  let running = 0;
  while (cursor <= end) {
    const iso = toISODate(cursor);
    running += dailyNet[iso] || 0;
    points.push({ date: iso, value: running });
    cursor.setDate(cursor.getDate() + 1);
  }

  if (points.length < 2) {
    sparkWrapper.innerHTML = `<p class="text-[10px] text-slate-500">Kurva saldo akan muncul seiring transaksi harian berjalan.</p>`;
    return;
  }

  const values = points.map((p) => p.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = maxVal - minVal || 1;

  const W = 280;
  const H = 40;
  const padY = 5;

  const coords = points.map((p, idx) => {
    const x = (idx / (points.length - 1)) * W;
    const y = padY + (1 - (p.value - minVal) / range) * (H - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x} ${c.y}`).join(" ");
  const areaPath = `${linePath} L ${W} ${H} L 0 ${H} Z`;
  const lastCoord = coords[coords.length - 1];
  const latestBalance = values[values.length - 1];
  const strokeColor = latestBalance >= 0 ? "#10b981" : "#f43f5e";

  sparkWrapper.innerHTML = `
    <div class="flex items-center justify-between text-[10px] text-slate-400 mb-1">
      <span>Kurva Saldo (${cycle.startLabel} – Hari Ini)</span>
      <span class="text-slate-500">Puncak: ${formatShortRp(maxVal)}</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="w-full h-10 overflow-visible">
      <defs>
        <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.28" />
          <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.0" />
        </linearGradient>
      </defs>
      <path d="${areaPath}" fill="url(#sparkGrad)" />
      <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${lastCoord.x}" cy="${lastCoord.y}" r="3.5" fill="${strokeColor}" stroke="#020617" stroke-width="1.5" />
    </svg>
  `;
}

function renderDailySpendingMap() {
  const balanceEl = document.getElementById("fin-balance");
  if (!balanceEl) return;

  const balanceCard = balanceEl.closest(".bg-slate-900") || balanceEl.parentElement;
  let mapBox = document.getElementById("daily-spending-map-box");
  if (!mapBox) {
    mapBox = document.createElement("div");
    mapBox.id = "daily-spending-map-box";
    mapBox.className = "bg-slate-900 border border-slate-800 rounded-2xl p-3.5 mb-3 space-y-2.5";
    balanceCard.parentNode.insertBefore(mapBox, balanceCard.nextSibling);
  }

  // Urutan Senin (1) s/d Minggu (0)
  const dayBuckets = [
    { dayIndex: 1, short: "Sen", full: "Senin", total: 0 },
    { dayIndex: 2, short: "Sel", full: "Selasa", total: 0 },
    { dayIndex: 3, short: "Rab", full: "Rabu", total: 0 },
    { dayIndex: 4, short: "Kam", full: "Kamis", total: 0 },
    { dayIndex: 5, short: "Jum", full: "Jumat", total: 0 },
    { dayIndex: 6, short: "Sab", full: "Sabtu", total: 0 },
    { dayIndex: 0, short: "Min", full: "Minggu", total: 0 }
  ];

  transactionData
    .filter((t) => t.type === "expense")
    .forEach((t) => {
      const [y, m, d] = t.date.split("-").map(Number);
      const dayIdx = new Date(y, m - 1, d).getDay();
      const target = dayBuckets.find((b) => b.dayIndex === dayIdx);
      if (target) target.total += Number(t.amount || 0);
    });

  const maxTotal = Math.max(...dayBuckets.map((b) => b.total));
  const peakDay = maxTotal > 0 ? dayBuckets.reduce((a, b) => (b.total > a.total ? b : a)) : null;

  if (isPrivacyMode) {
    mapBox.innerHTML = `
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">📊 Peta Hari Paling Boros</span>
        <span class="text-[10px] text-slate-500">Disembunyikan</span>
      </div>
      <div class="grid grid-cols-7 gap-1.5 pt-1 text-center">
        ${dayBuckets.map((b) => `
          <div class="flex flex-col items-center gap-1">
            <span class="text-[10px] text-slate-500">•••</span>
            <div class="w-full h-12 bg-slate-950 rounded-lg flex items-end justify-center p-1">
              <div class="w-full h-5 bg-slate-800 rounded"></div>
            </div>
            <span class="text-[10px] font-medium text-slate-400">${b.short}</span>
          </div>
        `).join("")}
      </div>
    `;
    return;
  }

  mapBox.innerHTML = `
    <div class="flex items-center justify-between">
      <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">📊 Peta Hari Paling Boros</span>
      ${peakDay
        ? `<span class="text-[11px] font-semibold text-rose-400">🔥 ${peakDay.full} (${formatShortRp(peakDay.total)})</span>`
        : `<span class="text-[10px] text-slate-500">Belum ada pengeluaran</span>`
      }
    </div>

    <div class="grid grid-cols-7 gap-1.5 pt-1 text-center">
      ${dayBuckets.map((b) => {
        const isPeak = peakDay && b.dayIndex === peakDay.dayIndex && b.total > 0;
        const pct = maxTotal > 0 ? Math.round((b.total / maxTotal) * 100) : 0;
        const barHeight = b.total > 0 ? Math.max(14, pct) : 6;
        const barColor = isPeak
          ? "bg-rose-500"
          : b.total > 0
            ? "bg-slate-600"
            : "bg-slate-800/70";

        return `
          <div class="flex flex-col items-center gap-1">
            <span class="text-[10px] ${isPeak ? "text-rose-400 font-bold" : "text-slate-400"}">
              ${b.total > 0 ? formatShortRp(b.total) : "-"}
            </span>
            <div class="w-full h-14 bg-slate-950 border border-slate-800/70 rounded-lg flex items-end justify-center p-1">
              <div class="w-full rounded transition-all duration-300 ${barColor}" style="height: ${barHeight}%"></div>
            </div>
            <span class="text-[10px] font-semibold ${isPeak ? "text-rose-400" : "text-slate-400"}">${b.short}</span>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

async function loadTransactions() {
  const cycle = getCurrentCycleInfo();
  const { data, error } = await db
    .from("transactions")
    .select("*")
    .gte("date", cycle.startISO)
    .order("created_at", { ascending: false });

  if (error) return console.error(error);
  transactionData = data || [];
  renderTransactions();
}

function renderTransactions() {
  const cycle = getCurrentCycleInfo();
  const income = transactionData
    .filter((t) => t.type === "income")
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const expense = transactionData
    .filter((t) => t.type === "expense")
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const balance = income - expense;

  const safeDaily = balance > 0 ? Math.floor(balance / cycle.daysToPayday) : 0;

  document.getElementById("fin-balance").textContent = formatRp(balance);
  document.getElementById("fin-income").textContent = `+ ${formatRp(income)}`;
  document.getElementById("fin-expense").textContent = `- ${formatRp(expense)}`;
  document.getElementById("fin-safe-daily").textContent = `${formatRp(safeDaily)} / hr (gajian ${cycle.paydayLabel})`;

  renderBalanceSparkline(cycle);
  renderDailySpendingMap();

  const listEl = document.getElementById("tx-list");
  listEl.innerHTML = transactionData.length === 0
    ? `<p class="text-xs text-slate-500 text-center py-4">Belum ada transaksi di siklus ini.</p>`
    : transactionData.map((t) => `
      <div class="bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs">
        <div>
          <p class="font-semibold text-slate-200">${t.category} ${t.note ? `• <span class="font-normal text-slate-400">${t.note}</span>` : ""}</p>
          <p class="text-[11px] text-slate-500 mt-0.5">${formatReadableDate(t.date)}</p>
        </div>
        <div class="flex items-center gap-3">
          <span class="font-semibold ${t.type === "income" ? "text-emerald-400" : "text-rose-400"}">
            ${t.type === "income" ? "+" : "-"} ${formatRp(t.amount)}
          </span>
          <button onclick="deleteTransaction('${t.id}')" class="text-slate-500 hover:text-rose-400">×</button>
        </div>
      </div>
    `).join("");
}

document.getElementById("tx-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const type = document.getElementById("tx-type").value;
  const category = document.getElementById("tx-category").value;
  const amount = Number(document.getElementById("tx-amount").value);
  const note = document.getElementById("tx-note").value.trim();

  const { error } = await db.from("transactions").insert({
    user_id: currentUser.id,
    type,
    category,
    amount,
    note,
    date: getTodayISO()
  });

  if (error) {
    alert("Gagal simpan transaksi: " + error.message);
  } else {
    document.getElementById("tx-amount").value = "";
    document.getElementById("tx-note").value = "";
    loadTransactions();
  }
});

window.deleteTransaction = async (id) => {
  if (!confirm("Hapus transaksi ini?")) return;
  await db.from("transactions").delete().eq("id", id);
  loadTransactions();
};

// ==========================================
// 5. MINI TO-DO, PENGATURAN & EXPORT CSV
// ==========================================
async function loadTodos() {
  const { data } = await db.from("todos").select("*").order("created_at", { ascending: false });
  const listEl = document.getElementById("todo-list");
  listEl.innerHTML = (data || []).map((item) => `
    <div class="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs">
      <label class="flex items-center gap-2.5 cursor-pointer flex-1">
        <input type="checkbox" ${item.is_done ? "checked" : ""} onchange="toggleTodo('${item.id}', this.checked)"
          class="rounded accent-emerald-500" />
        <span class="${item.is_done ? "line-through text-slate-500" : "text-slate-200"}">${item.task}</span>
      </label>
      <button onclick="deleteTodo('${item.id}')" class="text-slate-500 hover:text-rose-400 px-1.5">Hapus</button>
    </div>
  `).join("");
}

document.getElementById("todo-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("todo-input");
  const task = input.value.trim();
  if (!task) return;

  await db.from("todos").insert({ user_id: currentUser.id, task });
  input.value = "";
  loadTodos();
});

window.toggleTodo = async (id, is_done) => {
  await db.from("todos").update({ is_done }).eq("id", id);
  loadTodos();
};

window.deleteTodo = async (id) => {
  await db.from("todos").delete().eq("id", id);
  loadTodos();
};

function loadSettingsUI() {
  document.getElementById("set-start-time").value = settings.startTime;
  const salaryInput = document.getElementById("set-allowance");
  if (salaryInput.previousElementSibling) {
    salaryInput.previousElementSibling.textContent = "Gaji Pokok Bulanan (Prorata Cut-off Tgl 21)";
  }
  salaryInput.value = settings.baseSalary;
}

document.getElementById("settings-form").addEventListener("submit", (e) => {
  e.preventDefault();
  settings.startTime = document.getElementById("set-start-time").value || "09:00";
  settings.baseSalary = Number(document.getElementById("set-allowance").value) || 3500000;
  localStorage.setItem("dailyhub_settings_v2", JSON.stringify(settings));
  renderAttendance();
  alert("Pengaturan berhasil disimpan!");
});

function downloadCSV(filename, rows) {
  const csvContent = "data:text/csv;charset=utf-8," + rows.map((e) => e.join(",")).join("\n");
  const link = document.createElement("a");
  link.setAttribute("href", encodeURI(csvContent));
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

document.getElementById("export-att-btn").addEventListener("click", () => {
  const rows = [["Tanggal", "Status", "Clock In", "Clock Out", "Telat (Menit)"]];
  attendanceData.forEach((r) => rows.push([r.date, r.status, formatTimeShort(r.clock_in), formatTimeShort(r.clock_out), r.late_minutes]));
  downloadCSV(`absensi-${getTodayISO()}.csv`, rows);
});

document.getElementById("export-tx-btn").addEventListener("click", () => {
  const rows = [["Tanggal", "Jenis", "Kategori", "Nominal", "Catatan"]];
  transactionData.forEach((t) => rows.push([t.date, t.type, t.category, t.amount, `"${(t.note || "").replace(/"/g, '""')}"`]));
  downloadCSV(`keuangan-${getTodayISO()}.csv`, rows);
});

init();
