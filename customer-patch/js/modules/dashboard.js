import { renderBackupPanel } from "./backup.js";
import { loadData, money, attendanceCost, escapeHTML } from "./store.js";

export function renderDashboard() {
  return \`<section class="page">
    <h2>داشبورد اوستا یار</h2>
    <div id="dashboard-stats" class="stats"></div>
    <section class="panel"><h3>پروژه‌های اخیر</h3><div id="dashboard-projects"></div></section>
    \${renderBackupPanel()}
  </section>\`;
}
export function refreshDashboard() {
  const data = loadData();
  const income = data.transactions.filter(x => x.kind === "دریافت").reduce((s,x)=>s+Number(x.amount||0),0);
  const otherExpense = data.transactions.filter(x => x.kind === "هزینه").reduce((s,x)=>s+Number(x.amount||0),0);
  const laborExpense = data.attendance.reduce((s,a)=>s+attendanceCost(a,data),0);
  const expense = otherExpense + laborExpense;
  const active = data.projects.filter(x => x.status === "فعال").length;
  const stats = document.getElementById("dashboard-stats");
  if (!stats) return;
  stats.innerHTML = \`
    <article class="stat"><span>کل پروژه‌ها</span><strong>\${data.projects.length}</strong></article>
    <article class="stat"><span>پروژه‌های فعال</span><strong>\${active}</strong></article>
    <article class="stat"><span>مجموع دریافت‌ها</span><strong>\${money(income)}</strong></article>
    <article class="stat"><span>هزینه‌های دیگر</span><strong>\${money(otherExpense)}</strong></article>
    <article class="stat"><span>هزینه دستمزد نیروها</span><strong>\${money(laborExpense)}</strong></article>
    <article class="stat"><span>مجموع هزینه‌ها</span><strong>\${money(expense)}</strong></article>
    <article class="stat"><span>مانده مالی</span><strong>\${money(income-expense)}</strong></article>\`;
  const list = document.getElementById("dashboard-projects");
  list.innerHTML = data.projects.length ? \`<div class="table-wrap"><table><thead><tr><th>پروژه</th><th>مشتری</th><th>وضعیت</th><th>قرارداد</th></tr></thead><tbody>\${data.projects.slice(-5).reverse().map(p=>\`<tr><td>\${escapeHTML(p.name)}</td><td>\${escapeHTML(p.customer)}</td><td>\${escapeHTML(p.status)}</td><td>\${money(p.contract)}</td></tr>\`).join("")}</tbody></table></div>\` : \`<p class="muted">هنوز پروژه‌ای ثبت نشده است.</p>\`;
}
window.addEventListener("ostayar:data-changed", refreshDashboard);
