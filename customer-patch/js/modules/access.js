// Device-bound lifetime license. The signing key stays exclusively in Cloudflare Worker secrets.
const LICENSE_KEY = "ostayar_pro_license_v1";
const DEVICE_KEY = "ostayar_device_id_v1";
const PENDING_PURCHASE_KEY = "ostayar_pending_bazaar_purchase_v1";
const PRODUCT = "ostayar-pro";
const PRODUCT_ID = import.meta.env.VITE_OSTAYAR_BAZAAR_SKU || "ostayar_pro_device_lifetime_390";
const LICENSE_API = (import.meta.env.VITE_OSTAYAR_LICENSE_API || "").replace(/\/+$/, "");
const PUBLIC_KEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEf0pnU30wvmJQt7+lAEgxnBVaGTn7ktBlpTS0yE6uTpy9RrEm49wW89+EkhAsdJZLHdy1K8R0Ca60P2kkUV9K1A==";
const LEGACY_PUBLIC_KEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEoYm5OInSoodbpvRwKm0sjuTIW3Z6Yuf/4UIojiiKf2PQvQaIG23ff8ZFzDNvlIbVNmPcBhaykSKcz0XWAGysOw==";

export const IS_CREATOR_BUILD = import.meta.env.VITE_OSTAYAR_EDITION === "creator";

function decode64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function getNativeBilling() {
  return window.Capacitor?.Plugins?.BazaarBilling || null;
}

export async function getDeviceId() {
  const native = getNativeBilling();
  if (native?.getDeviceId) {
    try {
      const result = await native.getDeviceId();
      if (typeof result?.deviceId === "string" && /^[a-fA-F0-9]{16,128}$/.test(result.deviceId)) {
        return result.deviceId.toLowerCase();
      }
    } catch (error) {
      console.warn("Could not read Android ID; using the browser-local fallback.", error);
    }
  }

  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    id = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

async function readVerifiedPayload(token, publicKeyBase64) {
  if (typeof token !== "string") return null;
  const [payloadPart, signaturePart, extra] = token.trim().split(".");
  if (!payloadPart || !signaturePart || extra !== undefined) return null;
  try {
    const key = await crypto.subtle.importKey(
      "spki",
      decode64url(publicKeyBase64),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const validSignature = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      decode64url(signaturePart),
      new TextEncoder().encode(payloadPart),
    );
    if (!validSignature) return null;
    return JSON.parse(new TextDecoder().decode(decode64url(payloadPart)));
  } catch (error) {
    console.warn("License verification failed", error);
    return null;
  }
}

async function verifyToken(token, expectedDeviceId = null) {
  const payload = await readVerifiedPayload(token, PUBLIC_KEY);
  const deviceId = expectedDeviceId || await getDeviceId();
  return !!payload && payload.v === 1 && payload.p === PRODUCT && payload.d === deviceId;
}

// Keep licenses issued by the previous manual activation system valid on this app installation.
async function verifyLegacyToken(token) {
  const legacyDeviceId = localStorage.getItem(DEVICE_KEY);
  if (!legacyDeviceId) return false;
  const payload = await readVerifiedPayload(token, LEGACY_PUBLIC_KEY);
  return !!payload && payload.v === 1 && payload.p === PRODUCT && payload.d === legacyDeviceId;
}

async function postLicenseApi(path, body) {
  if (!LICENSE_API) throw new Error("اتصال سامانه خرید هنوز راه‌اندازی نشده است.");
  const response = await fetch(`${LICENSE_API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || "ارتباط با سامانه فعال‌سازی ناموفق بود.");
  }
  return data;
}

async function findUnconsumedBazaarPurchase(deviceId) {
  const native = getNativeBilling();
  if (!native?.getPurchasedProducts) return null;
  const expectedPayload = `ostayar:v1:${deviceId}`;
  const result = await native.getPurchasedProducts();
  const purchases = Array.isArray(result?.purchases) ? result.purchases : [];
  return purchases.find(purchase =>
    purchase?.productId === PRODUCT_ID &&
    purchase?.developerPayload === expectedPayload &&
    typeof purchase?.purchaseToken === "string" &&
    purchase.purchaseToken.length > 0
  ) || null;
}

async function retryPendingConsumption() {
  const native = getNativeBilling();
  if (!native?.consumePurchase) return;
  const deviceId = await getDeviceId();
  let pending = null;
  try { pending = JSON.parse(localStorage.getItem(PENDING_PURCHASE_KEY) || "null"); } catch { pending = null; }

  if (pending?.purchaseToken && pending.deviceId === deviceId) {
    try {
      await native.consumePurchase({ purchaseToken: pending.purchaseToken });
      localStorage.removeItem(PENDING_PURCHASE_KEY);
      return;
    } catch (error) {
      console.info("The purchase token will be released when Bazaar is reachable:", error);
      return;
    }
  }

  // Recover a paid but not-yet-consumed purchase if the app was closed before its receipt was saved.
  try {
    const purchase = await findUnconsumedBazaarPurchase(deviceId);
    if (purchase) {
      await native.consumePurchase({ purchaseToken: purchase.purchaseToken });
    }
  } catch (error) {
    console.info("Could not check for an older unconsumed Bazaar purchase:", error);
  }
}

async function recoverUnconsumedPurchase(deviceId) {
  const native = getNativeBilling();
  if (!native?.getPurchasedProducts || !native?.consumePurchase) return false;
  const purchase = await findUnconsumedBazaarPurchase(deviceId);
  if (!purchase) return false;

  const pending = {
    deviceId,
    productId: PRODUCT_ID,
    purchaseToken: purchase.purchaseToken,
    developerPayload: purchase.developerPayload,
    createdAt: Date.now(),
  };
  localStorage.setItem(PENDING_PURCHASE_KEY, JSON.stringify(pending));
  await completePendingPurchase(native, deviceId, pending);
  return true;
}

async function restoreOnlineLicense(deviceId) {
  if (!LICENSE_API) return false;
  try {
    const result = await postLicenseApi("/api/license/status", { deviceId });
    if (result.active && result.license && await verifyToken(result.license, deviceId)) {
      localStorage.setItem(LICENSE_KEY, result.license);
      await retryPendingConsumption();
      return true;
    }
  } catch (error) {
    console.info("Online license restore is currently unavailable:", error.message);
  }
  return false;
}

export async function hasProAccess() {
  if (IS_CREATOR_BUILD) return true;
  const token = localStorage.getItem(LICENSE_KEY);
  if (token && await verifyToken(token)) {
    await retryPendingConsumption();
    return true;
  }
  if (token && await verifyLegacyToken(token)) {
    return true;
  }
  const deviceId = await getDeviceId();
  if (await restoreOnlineLicense(deviceId)) return true;
  if (!LICENSE_API) return false;
  try {
    return await recoverUnconsumedPurchase(deviceId);
  } catch (error) {
    console.info("Unconsumed purchase recovery did not complete:", error.message);
    return false;
  }
}

export async function activateProLicense(code) {
  if (IS_CREATOR_BUILD) return true;
  const normalized = String(code || "").trim().replace(/\s+/g, "");
  if (!(await verifyToken(normalized))) return false;
  localStorage.setItem(LICENSE_KEY, normalized);
  return true;
}

export function isPaidPage(page) {
  return page === "workers" || page === "reports";
}

export function renderLockedPage() {
  const unavailable = !LICENSE_API;
  return `<section class="page">
    <h2>فعال‌سازی نسخه ویژه</h2>
    <section class="panel license-panel">
      <h3>مدیریت کامل نیروها و گزارش‌ها</h3>
      <p>با خرید نسخه ویژه، مدیریت نیروها، حضور و غیاب، پرداخت و مساعده، تنظیمات دستمزد، گزارش‌ها و PDF برای همیشه روی همین دستگاه فعال می‌شوند.</p>
      <div class="license-price"><strong>۳۹۰٬۰۰۰ تومان</strong><span>پرداخت یک‌باره · مجوز دائمی برای یک دستگاه</span></div>
      <div class="form-actions"><button class="primary" id="buy-pro" type="button" ${unavailable ? "disabled" : ""}>خرید و فعال‌سازی با کافه‌بازار</button></div>
      <p id="license-message" class="muted" aria-live="polite">${unavailable ? "سامانه پرداخت هنوز به برنامه متصل نشده است." : "پس از تأیید پرداخت، قفل‌ها به‌صورت خودکار باز می‌شوند."}</p>
      <p class="muted license-footnote">برای خرید، نسخه اندروید اوستا یار و برنامه کافه‌بازار باید روی گوشی نصب و به‌روز باشند.</p>
    </section>
  </section>`;
}

async function completePendingPurchase(native, deviceId, pending) {
  const activation = await postLicenseApi("/api/license/activate", {
    deviceId,
    productId: PRODUCT_ID,
    purchaseToken: pending.purchaseToken,
    developerPayload: pending.developerPayload,
  });

  if (!activation.active || !activation.license || !(await verifyToken(activation.license, deviceId))) {
    throw new Error("پرداخت دریافت شد، اما گواهی فعال‌سازی معتبر نبود. خرید را دوباره بررسی کنید.");
  }

  localStorage.setItem(LICENSE_KEY, activation.license);
  try {
    await native.consumePurchase({ purchaseToken: pending.purchaseToken });
    localStorage.removeItem(PENDING_PURCHASE_KEY);
  } catch (error) {
    console.warn("License is active, but the Bazaar purchase token was not consumed yet:", error);
  }
  return true;
}

export async function buyAndActivatePro() {
  if (!LICENSE_API) throw new Error("سامانه پرداخت هنوز برای انتشار نهایی پیکربندی نشده است.");
  const native = getNativeBilling();
  if (!native?.purchase || !native?.consumePurchase || !native?.getDeviceId) {
    throw new Error("خرید نسخه ویژه فقط از داخل نسخه اندروید اوستا یار و با کافه‌بازار امکان‌پذیر است.");
  }

  const nativeIdentity = await native.getDeviceId();
  const deviceId = typeof nativeIdentity?.deviceId === "string" ? nativeIdentity.deviceId.toLowerCase() : "";
  if (!/^[a-f0-9]{16,128}$/.test(deviceId)) {
    throw new Error("شناسه پایدار اندروید دریافت نشد؛ برای جلوگیری از خرید ناموفق، پرداخت آغاز نشد.");
  }

  let pending = null;
  try { pending = JSON.parse(localStorage.getItem(PENDING_PURCHASE_KEY) || "null"); } catch { pending = null; }

  if (pending && pending.deviceId === deviceId && pending.purchaseToken) {
    return completePendingPurchase(native, deviceId, pending);
  }

  const developerPayload = `ostayar:v1:${deviceId}`;
  const purchase = await native.purchase({ productId: PRODUCT_ID, developerPayload });
  if (!purchase?.purchaseToken || purchase.productId !== PRODUCT_ID || purchase.developerPayload !== developerPayload) {
    throw new Error("اطلاعات رسید خرید از کافه‌بازار کامل یا معتبر نیست.");
  }

  pending = {
    deviceId,
    productId: PRODUCT_ID,
    purchaseToken: purchase.purchaseToken,
    developerPayload,
    createdAt: Date.now(),
  };
  localStorage.setItem(PENDING_PURCHASE_KEY, JSON.stringify(pending));
  return completePendingPurchase(native, deviceId, pending);
}

export function initLockedPage(onActivated) {
  const button = document.getElementById("buy-pro");
  const message = document.getElementById("license-message");
  button?.addEventListener("click", async () => {
    button.disabled = true;
    message.textContent = "در حال اتصال به کافه‌بازار…";
    try {
      await buyAndActivatePro();
      message.textContent = "پرداخت و فعال‌سازی موفق بود. بخش‌های ویژه باز شدند.";
      await onActivated?.();
    } catch (error) {
      console.error("OstaYar purchase failed:", error);
      message.textContent = error?.message || "خرید یا فعال‌سازی کامل نشد. دوباره تلاش کنید.";
    } finally {
      button.disabled = false;
    }
  });
}
