import { loadData, saveData } from "./store.js";

export function renderBackupPanel() {
  return '<section class="panel"><h3>پشتیبان‌گیری و بازیابی</h3>' +
    '<p class="muted">این امکان در نسخه رایگان هم فعال است. فایل پشتیبان را در جای امن نگه دارید.</p>' +
    '<div class="form-actions"><button id="backup-data-free" class="primary" type="button">دریافت فایل پشتیبان</button>' +
    '<label class="file-button">بازیابی پشتیبان<input id="restore-data-free" type="file" accept="application/json,.json" hidden></label></div></section>';
}
async function exportBackup() {
  const backup = JSON.stringify(loadData(), null, 2);
  if (window.Capacitor?.isNativePlatform?.()) {
    const { registerPlugin } = await import("@capacitor/core");
    const NativeFiles = registerPlugin("NativeFiles");
    await NativeFiles.saveBackup({ data: backup });
    alert("پنجره ذخیره‌سازی باز شد؛ نام و محل فایل را انتخاب کنید.");
    return;
  }
  const blob = new Blob([backup], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "ostayar-backup.json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function initBackupPanel() {
  document.getElementById("backup-data-free")?.addEventListener("click", async () => {
    try { await exportBackup(); }
    catch (e) { console.error(e); alert("خطا در ذخیره پشتیبان: " + (e?.message || "خطای نامشخص")); }
  });
  document.getElementById("restore-data-free")?.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!d || !Array.isArray(d.projects) || !Array.isArray(d.transactions) ||
          !Array.isArray(d.workers) || !Array.isArray(d.attendance)) throw new Error("invalid backup");
      if (!confirm("اطلاعات فعلی با فایل پشتیبان جایگزین شود؟ قبل از ادامه از اطلاعات فعلی پشتیبان بگیرید.")) return;
      saveData({ ...d, workerPayments: Array.isArray(d.workerPayments) ? d.workerPayments : [],
        settings: d.settings && typeof d.settings === "object" ? d.settings : {} });
      alert("بازیابی انجام شد.");
      location.reload();
    } catch (error) {
      console.error(error); alert("فایل پشتیبان معتبر نیست یا بازیابی انجام نشد.");
    } finally { e.target.value = ""; }
  });
}
