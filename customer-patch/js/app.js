import { renderDashboard, refreshDashboard } from "./modules/dashboard.js";
import { renderProjects, initProjects } from "./modules/projects.js";
import { renderFinance, initFinance } from "./modules/finance.js";
import { renderWorkers, initWorkers } from "./modules/workers.js";
import { renderReports, initReports } from "./modules/reports.js";
import { IS_CREATOR_BUILD, hasProAccess, isPaidPage, renderLockedPage, initLockedPage } from "./modules/access.js";
import { initBackupPanel } from "./modules/backup.js";

const app = document.getElementById("app");
const sections = { dashboard: renderDashboard, projects: renderProjects, finance: renderFinance, workers: renderWorkers, reports: renderReports };

function renderShell() {
  app.innerHTML = `
    <header class="topbar"><div><h1>اوستا یار</h1><p>مدیریت پروژه، امور مالی و نیروها</p></div></header>
    <nav class="tabs" aria-label="بخش‌های برنامه">
      <button data-page="dashboard" class="active"><svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="10" width="8" height="11" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/></svg><span>داشبورد</span></button>
      <button data-page="projects"><svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20V7l9-4 9 4v13H3Z"/><path d="M8 20v-6h8v6M8 9h.01M16 9h.01"/></svg><span>پروژه‌ها</span></button>
      <button data-page="finance"><svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h2m3 0h5m-10 4h10"/></svg><span>حسابداری</span></button>
      <button data-page="workers"><svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1"/></svg><span>نیروها</span></button>
      <button data-page="reports"><svg class="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/></svg><span>گزارش‌ها</span></button>
    </nav>
    <main id="page-content"></main>
    <footer>اطلاعات این نسخه روی همین دستگاه ذخیره می‌شود.</footer>`;
  app.querySelectorAll("[data-page]").forEach(btn => btn.addEventListener("click", () => showPage(btn.dataset.page)));
}

// Show the lock badge only after the signed license check completes.
// Cache version is bumped alongside this startup rendering change.
// This avoids a one-second false lock flash for already activated devices.
async function refreshLockBadges() {
  let unlocked = IS_CREATOR_BUILD;
  if (!unlocked) {
    try { unlocked = await hasProAccess(); }
    catch (error) { console.warn("Could not refresh worker lock badge:", error); }
  }
  const workersLabel = app.querySelector('[data-page="workers"] span');
  if (workersLabel) workersLabel.textContent = unlocked ? "نیروها" : "نیروها 🔒";
  const reportsLabel = app.querySelector('[data-page="reports"] span');
  if (reportsLabel) reportsLabel.textContent = "گزارش‌ها";
}

let navigationSequence = 0;

function renderPage(page) {
  const content = document.getElementById("page-content");
  content.innerHTML = sections[page]();
  if (page === "projects") initProjects();
  if (page === "finance") initFinance();
  if (page === "workers") initWorkers();
  if (page === "reports") initReports();
  if (page === "dashboard") { refreshDashboard(); initBackupPanel(); }
}

async function showPage(page) {
  const content = document.getElementById("page-content");
  const sequence = ++navigationSequence;
  app.querySelectorAll("[data-page]").forEach(b => b.classList.toggle("active", b.dataset.page === page));

  if (!isPaidPage(page)) {
    renderPage(page);
    return;
  }

  // Do not show a purchase prompt while checking a previously purchased license.
  // This prevents a misleading paywall flash on activated devices.
  content.innerHTML = `<section class="page"><div class="panel license-panel"><h3>در حال بررسی مجوز نسخه ویژه…</h3><p class="muted">لطفاً چند لحظه صبر کنید.</p></div></section>`;

  if (IS_CREATOR_BUILD) {
    if (sequence === navigationSequence) renderPage(page);
    return;
  }
  try {
    const unlocked = await hasProAccess();
    if (sequence !== navigationSequence) return;
    if (unlocked) {
      await refreshLockBadges();
      if (sequence === navigationSequence) renderPage(page);
    } else {
      content.innerHTML = renderLockedPage();
      initLockedPage(async () => {
        await refreshLockBadges();
        if (sequence === navigationSequence) await showPage(page);
      });
    }
  } catch (error) {
    console.warn("Worker license check failed; lock page remains available:", error);
    if (sequence === navigationSequence) {
      content.innerHTML = renderLockedPage();
      initLockedPage(async () => {
        await refreshLockBadges();
        if (sequence === navigationSequence) await showPage(page);
      });
    }
  }
}

renderShell();
refreshLockBadges();
showPage("dashboard");

window.addEventListener("storage", () => {
  const active = app.querySelector("[data-page].active")?.dataset.page || "dashboard";
  refreshLockBadges();
  showPage(active);
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(error => console.error("ثبت حالت آفلاین ناموفق بود:", error));
  });
}
