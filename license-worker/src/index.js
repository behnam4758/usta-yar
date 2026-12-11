let cachedBazaarAccessToken = null;
let cachedBazaarTokenExpiresAt = 0;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function decodeBase64(value) {
  const normalized = value.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function validDeviceId(value) {
  return typeof value === "string" && /^[a-fA-F0-9]{16,128}$/.test(value);
}

async function getBazaarAccessToken(env) {
  if (cachedBazaarAccessToken && Date.now() < cachedBazaarTokenExpiresAt - 60000) {
    return cachedBazaarAccessToken;
  }

  const form = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: env.BAZAAR_CLIENT_ID,
    client_secret: env.BAZAAR_CLIENT_SECRET,
    refresh_token: env.BAZAAR_REFRESH_TOKEN,
  });

  const response = await fetch("https://pardakht.cafebazaar.ir/devapi/v2/auth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(`Cafe Bazaar token request failed (${response.status}): ${data.error_description || data.error || "unknown error"}`);
  }

  cachedBazaarAccessToken = data.access_token;
  cachedBazaarTokenExpiresAt = Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000;
  return cachedBazaarAccessToken;
}

async function validateBazaarPurchase(env, productId, purchaseToken) {
  const accessToken = await getBazaarAccessToken(env);
  const packageName = env.BAZAAR_PACKAGE_NAME;
  const url = new URL(
    `https://pardakht.cafebazaar.ir/devapi/v2/api/validate/${encodeURIComponent(packageName)}/inapp/${encodeURIComponent(productId)}/purchases/${encodeURIComponent(purchaseToken)}/`
  );
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url.toString(), { headers: { "Accept": "application/json" } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    throw new Error(`Cafe Bazaar purchase validation failed (${response.status}): ${data.error_description || data.error || "unknown error"}`);
  }
  return data;
}

async function signLicense(env, deviceId, purchaseToken) {
  const privateKeyBytes = decodeBase64(env.LICENSE_SIGNING_PRIVATE_KEY_PKCS8_B64);
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    privateKeyBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const purchaseHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(purchaseToken));
  const payload = {
    v: 1,
    p: "ostayar-pro",
    d: deviceId,
    i: Date.now(),
    r: encodeBase64Url(new Uint8Array(purchaseHash)),
  };
  const payloadPart = encodeBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(payloadPart),
  );
  return `${payloadPart}.${encodeBase64Url(new Uint8Array(signature))}`;
}

async function getExistingLicense(env, deviceId) {
  return env.DB.prepare(
    "SELECT license_token, product_id FROM licenses WHERE device_id = ?1 LIMIT 1"
  ).bind(deviceId).first();
}

async function getPurchaseTokenOwner(env, purchaseToken) {
  return env.DB.prepare(
    "SELECT device_id, product_id FROM purchase_tokens WHERE purchase_token = ?1 LIMIT 1"
  ).bind(purchaseToken).first();
}

async function recordPurchaseToken(env, deviceId, productId, purchaseToken) {
  return env.DB.prepare(
    "INSERT OR IGNORE INTO purchase_tokens (purchase_token, device_id, product_id, created_at) VALUES (?1, ?2, ?3, ?4)"
  ).bind(purchaseToken, deviceId, productId, new Date().toISOString()).run();
}

async function handleHealth(env) {
  const configured = !!(
    env.DB &&
    env.BAZAAR_CLIENT_ID &&
    env.BAZAAR_CLIENT_SECRET &&
    env.BAZAAR_REFRESH_TOKEN &&
    env.BAZAAR_PACKAGE_NAME &&
    env.BAZAAR_PRODUCT_ID &&
    env.LICENSE_SIGNING_PRIVATE_KEY_PKCS8_B64
  );
  if (!configured) {
    return json({ ok: false, configured: false, error: "سامانه فعال‌سازی کامل پیکربندی نشده است." }, 503);
  }

  try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    await getBazaarAccessToken(env);
    await crypto.subtle.importKey(
      "pkcs8",
      decodeBase64(env.LICENSE_SIGNING_PRIVATE_KEY_PKCS8_B64),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    return json({
      ok: true,
      configured: true,
      database: true,
      bazaarAuth: true,
      licenseSigningKey: true,
      service: "ostayar-license",
      version: 1,
    });
  } catch (error) {
    console.error("License service health check failed:", error);
    return json({ ok: false, configured: true, error: "بررسی اتصال بازار، دیتابیس یا کلید امضای مجوز ناموفق بود." }, 503);
  }
}

async function handleLicenseStatus(request, env) {
  const body = await request.json().catch(() => null);
  if (!body || !validDeviceId(body.deviceId)) return json({ ok: false, error: "شناسه دستگاه معتبر نیست." }, 400);
  const license = await getExistingLicense(env, body.deviceId);
  if (!license) return json({ ok: true, active: false });
  return json({ ok: true, active: true, license: license.license_token });
}

async function handleActivate(request, env) {
  if (!env.DB || !env.BAZAAR_CLIENT_ID || !env.BAZAAR_CLIENT_SECRET ||
      !env.BAZAAR_REFRESH_TOKEN || !env.LICENSE_SIGNING_PRIVATE_KEY_PKCS8_B64) {
    return json({ ok: false, error: "سامانه فعال‌سازی هنوز پیکربندی نشده است." }, 503);
  }

  const body = await request.json().catch(() => null);
  if (!body || !validDeviceId(body.deviceId)) return json({ ok: false, error: "شناسه دستگاه معتبر نیست." }, 400);

  const productId = env.BAZAAR_PRODUCT_ID;
  const purchaseToken = typeof body.purchaseToken === "string" ? body.purchaseToken.trim() : "";
  const expectedPayload = `ostayar:v1:${body.deviceId}`;
  if (!productId || body.productId !== productId || !purchaseToken || purchaseToken.length > 4096) {
    return json({ ok: false, error: "اطلاعات خرید کامل یا معتبر نیست." }, 400);
  }
  if (body.developerPayload !== expectedPayload) {
    return json({ ok: false, error: "خرید به شناسه همین دستگاه متصل نیست." }, 403);
  }

  // A token already recorded for another device can never be reused.
  const priorTokenOwner = await getPurchaseTokenOwner(env, purchaseToken);
  if (priorTokenOwner && priorTokenOwner.device_id !== body.deviceId) {
    return json({ ok: false, error: "این خرید قبلاً برای دستگاه دیگری استفاده شده است." }, 409);
  }

  // An already-recorded receipt for this same device is idempotent.
  if (priorTokenOwner && priorTokenOwner.device_id === body.deviceId) {
    const existingLicense = await getExistingLicense(env, body.deviceId);
    if (existingLicense) return json({ ok: true, active: true, alreadyActive: true, license: existingLicense.license_token });
  }

  let purchase;
  try {
    purchase = await validateBazaarPurchase(env, productId, purchaseToken);
  } catch (error) {
    console.error("Purchase validation error:", error);
    return json({ ok: false, error: "تأیید پرداخت از کافه‌بازار انجام نشد. دوباره تلاش کنید." }, 502);
  }

  if (Number(purchase.purchaseState) !== 0) {
    return json({ ok: false, error: "وضعیت خرید در کافه‌بازار تأیید نشده است." }, 402);
  }
  if (purchase.developerPayload !== expectedPayload) {
    return json({ ok: false, error: "شناسه دستگاه در رسید رسمی خرید مطابقت ندارد." }, 403);
  }

  // Record every validated receipt, including repeat purchases on an already licensed device.
  const recorded = await recordPurchaseToken(env, body.deviceId, productId, purchaseToken);
  if (!recorded.success || Number(recorded.meta?.changes || 0) !== 1) {
    const racedOwner = await getPurchaseTokenOwner(env, purchaseToken);
    if (!racedOwner || racedOwner.device_id !== body.deviceId) {
      return json({ ok: false, error: "این رسید خرید قبلاً برای دستگاه دیگری ثبت شده است." }, 409);
    }
  }

  // If the device already has its permanent license, retain it and just bind this newly
  // verified purchase token to the same device so Bazaar can safely consume the receipt.
  const existing = await getExistingLicense(env, body.deviceId);
  if (existing) {
    return json({ ok: true, active: true, alreadyActive: true, license: existing.license_token });
  }

  const licenseToken = await signLicense(env, body.deviceId, purchaseToken);
  const insert = await env.DB.prepare(
    "INSERT OR IGNORE INTO licenses (device_id, product_id, purchase_token, license_token, created_at) VALUES (?1, ?2, ?3, ?4, ?5)"
  ).bind(body.deviceId, productId, purchaseToken, licenseToken, new Date().toISOString()).run();

  if (!insert.success || Number(insert.meta?.changes || 0) !== 1) {
    const raced = await getExistingLicense(env, body.deviceId);
    if (raced) return json({ ok: true, active: true, alreadyActive: true, license: raced.license_token });
    return json({ ok: false, error: "این رسید خرید قبلاً ثبت شده است." }, 409);
  }

  return json({ ok: true, active: true, license: licenseToken });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/health") {
        return await handleHealth(env);
      }
      if (request.method === "POST" && url.pathname === "/api/license/status") {
        return await handleLicenseStatus(request, env);
      }
      if (request.method === "POST" && url.pathname === "/api/license/activate") {
        return await handleActivate(request, env);
      }
      return json({ ok: false, error: "مسیر درخواست پیدا نشد." }, 404);
    } catch (error) {
      console.error("License API error:", error);
      return json({ ok: false, error: "خطای داخلی سامانه فعال‌سازی." }, 500);
    }
  },
};
