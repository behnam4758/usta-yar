export function renderProjects() {
  return `
    <section class="projects-section">
      <h2>مدیریت پروژه‌ها</h2>

      <form id="project-form">
        <input id="project-name" placeholder="نام پروژه" required>
        <input id="customer-name" placeholder="نام مشتری" required>
        <input id="customer-phone" placeholder="شماره تماس">
        <input id="project-address" placeholder="آدرس پروژه">

        <select id="work-type">
          <option value="کناف">کناف</option>
          <option value="نقاشی">نقاشی</option>
          <option value="سایر">سایر</option>
        </select>

        <input id="contract-amount" type="number" placeholder="مبلغ قرارداد">
        <label>تاریخ شروع</label>
        <input id="start-date" type="date">
        <label>تاریخ پایان</label>
        <input id="end-date" type="date">

        <select id="project-status">
          <option value="فعال">فعال</option>
          <option value="متوقف">متوقف</option>
          <option value="تکمیل‌شده">تکمیل‌شده</option>
        </select>

        <button type="submit">ثبت پروژه</button>
      </form>

      <div id="projects-list">
        <p>هنوز پروژه‌ای ثبت نشده است.</p>
      </div>
    </section>
  `;
}
