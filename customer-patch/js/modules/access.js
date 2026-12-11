// Offline, device-bound license validation. The private signing key is never included here.
const LICENSE_KEY = "ostayar_pro_license_v1";
const DEVICE_KEY = "ostayar_device_id_v1";
const PRODUCT = "ostayar-pro";
const PUBLIC_KEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEoYm5OInNoodbpvRwKm0sjuTIW3Z6Yuf/4UIojiiKf2PQvQaIG23ff8ZFzDNvlIbVNmPcBhaykSKcz0XWAGysOw==";
export const IS_CREATOR_BUILD = import.meta.env.VITE_OSTAYAR_EDITION === "creator";

function decode64url(s) {
  const x = s.replace(/-/g, "+").replace(/_/g, "/");
  const b = atob(x + "=".repeat((4 - x.length % 4) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
export function getDeviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    id = [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}
async function verify(token) {
  if (typeof token !== "string") return false;
  const [payloadPart, signaturePart, extra] = token.trim().split(".");
  if (!payloadPart || !signaturePart || extra !== undefined) return false;
  try {
    const key = await crypto.subtle.importKey("spki", decode64url(PUBLIC_KEY),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" },
      key, decode64url(signaturePart), new TextEncoder().encode(payloadPart));
    if (!good) return false;
    const payload = JSON.parse(new TextDecoder().decode(decode64url(payloadPart)));
    return payload.v === 1 && payload.p === PRODUCT && payload.d === getDeviceId();
  } catch (e) {
    console.warn("License check failed", e);
    return false;
  }
}
export async function hasProAccess() {
  return IS_CREATOR_BUILD || verify(localStorage.getItem(LICENSE_KEY));
}
export async function activateProLicense(code) {
  if (IS_CREATOR_BUILD) return true;
  const normalized = String(code || "").trim().replace(/\s+/g, "");
  if (!(await verify(normalized))) return false;
  localStorage.setItem(LICENSE_KEY, normalized);
  return true;
}
export function isPaidPage(page) {
  return page === "workers" || page === "reports";
}
export function renderLockedPage() {
  const deviceId = getDeviceId();
  return '<section class="page"><h2>فعال‌سازی نسخه ویژه</h2><section class="panel license-panel">' +
    '<h3>این بخش در نسخه رایگان فعال نیست</h3>' +
    '<p>با فعال‌سازی، مدیریت نیروها، حضور و غیاب، پرداخت و مساعده، تنظیمات دستمزد، گزارش‌ها و PDF فعال می‌شوند.</p>' +
    '<p class="muted">شناسه دستگاه را برای پشتیبانی اوستا یار بفرستید تا پس از خرید، کد مخصوص همین دستگاه صادر شود.</p>' +
    '<label>شناسه دستگاه<input id="ostayar-device-id" value="' + deviceId + '" readonly dir="ltr"></label>' +
    '<div class="form-actions"><button class="secondary" id="copy-device-id" type="button">کپی شناسه دستگاه</button></div>' +
    '<label>کد فعال‌سازی<textarea id="ostayar-license-code" rows="3" dir="ltr" placeholder="کد فعال‌سازی را وارد کنید"></textarea></label>' +
    '<div class="form-actions"><button class="primary" id="activate-license" type="button">فعال‌سازی</button></div>' +
    '<p id="license-message" class="muted" aria-live="polite"></p></section></section>';
}
export function initLockedPage(onActivated) {
  const id = document.getElementById("ostayar-device-id");
  const code = document.getElementById("ostayar-license-code");
  const message = document.getElementById("license-message");
  document.getElementById("copy-device-id")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(id.value); }
    catch { id.select(); document.execCommand("copy"); }
    message.textContent = "شناسه دستگاه کپی شد.";
  });
  document.getElementById("activate-license")?.addEventListener("click", async e => {
    const button = e.currentTarget;
    button.disabled = true;
    message.textContent = "در حال بررسی کد فعال‌سازی…";
    try {
      if (!(await activateProLicense(code.value))) {
        message.textContent = "کد معتبر نیست یا برای این دستگاه صادر نشده است.";
        return;
      }
      message.textContent = "فعال‌سازی موفق بود.";
      await onActivated?.();
    } catch (error) {
      console.error(error);
      message.textContent = "بررسی کد انجام نشد. دوباره تلاش کنید.";
    } finally { button.disabled = false; }
  });
}
