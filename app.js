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
let settings = JSON.parse(localStorage.getItem("dailyhub_settings_v2")) || {
  startTime: "09:00",
  baseSalary: 3500000,
  cutoffDay: 21,
  payday: 25
};

// Format Rupiah & Tanggal
const formatRp = (num) => "Rp " + Math.round(Number(num || 0)).toLocaleString("id-ID");
const toISODate = (d) => {
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d - offset).toISOString().split("T")[0];
};
const getTodayISO = () => toISODate(new Date());
const formatTimeShort = (isoStr) => {
  if (!isoStr) return "--:--";
  return new Date(isoStr).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
};

// Menghitung rentang periode cut-off (tgl 21 s/d tgl 20 bulan berikutnya) & hari kerja Senin-Jumat
function getCycleInfo() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const date = now.getDate();

  let start, end, nextPayday;
  if (date >= settings.cutoffDay) {
    start = new Date(year, month, settings.cutoffDay);
    end = new Date(year, month + 1, settings.cutoffDay - 1);
  } else {
    start = new Date(year, month - 1, settings.cutoffDay);
    end = new Date(year, month, settings.cutoffDay - 1);
  }

  if (date <= settings.payday) {
    nextPayday = new Date(year, month, settings.payday);
  } else {
    nextPayday = new Date(year, month + 1, settings.payday);
  }

  // Hitung total hari kerja (Senin - Jumat) dalam siklus cut-off
  let totalWorkdays = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) totalWorkdays++;
    cursor.setDate(cursor.getDate() + 1);
  }

  const daysToPayday = Math.max(1, Math.ceil((nextPayday - new Date(year, month, date)) / 86400000) + 1);

  return {
    startISO: toISODate(start),
    endISO: toISODate(end),
    totalWorkdays,
    daysToPayday,
    paydayLabel: nextPayday.toLocaleDateString("id-ID", { day: "numeric", month: "short" })
  };
}

// ==========================================
// 1. INISIALISASI & AUTENTIKASI
// ==========================================
async function init() {
  startLiveClock();
  loadSettingsUI();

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
// 3. FITUR ABSENSI & PRORATA GAJI
// ==========================================
async function loadAttendance() {
  const { data, error } = await db
    .from("attendance")
    .select("*")
    .order("date", { ascending: false })
    .limit(45);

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
    detail.textContent = `Jam kerja: ${settings.startTime} - 17:00`;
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

  // Hitung statistik siklus cut-off (tgl 21 - 20) & prorata gaji
  const cycle = getCycleInfo();
  const cycleRecords = attendanceData.filter((r) => r.date >= cycle.startISO && r.date <= cycle.endISO);
  const hadirCount = cycleRecords.filter((r) => r.status === "Hadir" || r.status === "WFH").length;
  const totalLate = cycleRecords.reduce((sum, r) => sum + (r.late_minutes || 0), 0);

  const dailyRate = cycle.totalWorkdays > 0 ? settings.baseSalary / cycle.totalWorkdays : 0;
  const proratedEarned = Math.min(settings.baseSalary, hadirCount * dailyRate);

  document.getElementById("stat-hadir").textContent = `${hadirCount}/${cycle.totalWorkdays} hr`;
  document.getElementById("stat-telat").textContent = `${totalLate} mnt`;

  // Ubah label & nilai kartu ketiga menjadi Prorata Gaji
  const tunjanganEl = document.getElementById("stat-tunjangan");
  if (tunjanganEl.previousElementSibling) {
    tunjanganEl.previousElementSibling.textContent = `Prorata (${cycle.paydayLabel})`;
  }
  tunjanganEl.textContent = formatRp(proratedEarned);

  // Render daftar riwayat
  const listEl = document.getElementById("att-list");
  listEl.innerHTML = attendanceData.length === 0
    ? `<p class="text-xs text-slate-500 text-center py-4">Belum ada data absensi.</p>`
    : attendanceData.map((r) => `
      <div class="bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs">
        <div>
          <p class="font-semibold text-slate-200">${r.date} <span class="ml-1 text-[11px] text-slate-400">(${r.status})</span></p>
          <p class="text-slate-400 mt-0.5">
            ${r.status === "Hadir" ? `In: ${formatTimeShort(r.clock_in)} • Out: ${formatTimeShort(r.clock_out)}` : (r.note || "Catatan status harian")}
            ${r.late_minutes > 0 ? `<span class="text-rose-400 ml-1">• Telat ${r.late_minutes}m</span>` : ""}
          </p>
        </div>
        <button onclick="deleteAttendance('${r.id}')" class="text-slate-500 hover:text-rose-400 px-2 py-1">Hapus</button>
      </div>
    `).join("");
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
  else loadAttendance();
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
    else loadAttendance();
  });
});

window.deleteAttendance = async (id) => {
  if (!confirm("Hapus catatan absensi ini?")) return;
  await db.from("attendance").delete().eq("id", id);
  loadAttendance();
};

// ==========================================
// 4. FITUR KEUANGAN HARIAN
// ==========================================
async function loadTransactions() {
  const cycle = getCycleInfo();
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
  const cycle = getCycleInfo();
  const income = transactionData
    .filter((t) => t.type === "income")
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const expense = transactionData
    .filter((t) => t.type === "expense")
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const balance = income - expense;

  // Hitung batas aman jajan per hari menuju tanggal gajian (tgl 25)
  const safeDaily = balance > 0 ? Math.floor(balance / cycle.daysToPayday) : 0;

  document.getElementById("fin-balance").textContent = formatRp(balance);
  document.getElementById("fin-income").textContent = `+ ${formatRp(income)}`;
  document.getElementById("fin-expense").textContent = `- ${formatRp(expense)}`;
  document.getElementById("fin-safe-daily").textContent = `${formatRp(safeDaily)} / hr (gajian ${cycle.paydayLabel})`;

  const listEl = document.getElementById("tx-list");
  listEl.innerHTML = transactionData.length === 0
    ? `<p class="text-xs text-slate-500 text-center py-4">Belum ada transaksi di siklus ini.</p>`
    : transactionData.map((t) => `
      <div class="bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs">
        <div>
          <p class="font-semibold text-slate-200">${t.category} ${t.note ? `• <span class="font-normal text-slate-400">${t.note}</span>` : ""}</p>
          <p class="text-[11px] text-slate-500 mt-0.5">${t.date}</p>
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
