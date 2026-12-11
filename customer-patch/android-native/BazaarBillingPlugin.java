package ir.ostayar.release2026;

import android.provider.Settings;

import java.util.List;

import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import kotlin.Unit;
import kotlin.jvm.functions.Function0;
import kotlin.jvm.functions.Function1;

import ir.cafebazaar.poolakey.Connection;
import ir.cafebazaar.poolakey.ConnectionState;
import ir.cafebazaar.poolakey.Payment;
import ir.cafebazaar.poolakey.callback.ConnectionCallback;
import ir.cafebazaar.poolakey.callback.ConsumeCallback;
import ir.cafebazaar.poolakey.callback.PurchaseCallback;
import ir.cafebazaar.poolakey.callback.PurchaseQueryCallback;
import ir.cafebazaar.poolakey.config.PaymentConfiguration;
import ir.cafebazaar.poolakey.config.SecurityCheck;
import ir.cafebazaar.poolakey.entity.PurchaseInfo;
import ir.cafebazaar.poolakey.request.PurchaseRequest;

@CapacitorPlugin(name = "BazaarBilling")
public class BazaarBillingPlugin extends Plugin {
    private Payment payment;
    private Connection connection;
    private boolean connecting = false;
    private PluginCall queuedCall;
    private Runnable queuedAction;

    private Payment getPayment() {
        if (payment == null) {
            // Purchase authenticity is verified on the server with Cafe Bazaar Developer API v2.
            payment = new Payment(getContext(), new PaymentConfiguration(SecurityCheck.Disable.INSTANCE));
        }
        return payment;
    }

    @PluginMethod
    public void getDeviceId(PluginCall call) {
        String androidId = Settings.Secure.getString(getContext().getContentResolver(), Settings.Secure.ANDROID_ID);
        if (androidId == null || androidId.trim().isEmpty()) {
            call.reject("شناسه پایدار این دستگاه در دسترس نیست.");
            return;
        }
        JSObject result = new JSObject();
        result.put("deviceId", androidId.toLowerCase());
        call.resolve(result);
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        String productId = call.getString("productId");
        String payload = call.getString("developerPayload");
        if (productId == null || productId.trim().isEmpty() || payload == null || payload.trim().isEmpty()) {
            call.reject("شناسه محصول یا شناسه خرید کامل نیست.");
            return;
        }
        withConnection(call, () -> beginPurchase(call, productId.trim(), payload.trim()));
    }

    private void beginPurchase(final PluginCall call, String productId, String developerPayload) {
        try {
            getPayment().purchaseProduct(
                getActivity().getActivityResultRegistry(),
                new PurchaseRequest(productId, developerPayload, null),
                new Function1<PurchaseCallback, Unit>() {
                    @Override
                    public Unit invoke(PurchaseCallback callback) {
                        callback.purchaseSucceed(new Function1<PurchaseInfo, Unit>() {
                            @Override
                            public Unit invoke(PurchaseInfo info) {
                                JSObject result = new JSObject();
                                result.put("productId", info.getProductId());
                                result.put("purchaseToken", info.getPurchaseToken());
                                result.put("developerPayload", info.getPayload());
                                result.put("packageName", info.getPackageName());
                                result.put("orderId", info.getOrderId());
                                result.put("purchaseTime", info.getPurchaseTime());
                                call.resolve(result);
                                return Unit.INSTANCE;
                            }
                        });
                        callback.purchaseCanceled(new Function0<Unit>() {
                            @Override
                            public Unit invoke() {
                                call.reject("پرداخت توسط کاربر لغو شد.", "PURCHASE_CANCELED");
                                return Unit.INSTANCE;
                            }
                        });
                        callback.purchaseFailed(new Function1<Throwable, Unit>() {
                            @Override
                            public Unit invoke(Throwable error) {
                                call.reject("خرید از کافه‌بازار ناموفق بود: " + safeMessage(error), "PURCHASE_FAILED");
                                return Unit.INSTANCE;
                            }
                        });
                        callback.failedToBeginFlow(new Function1<Throwable, Unit>() {
                            @Override
                            public Unit invoke(Throwable error) {
                                call.reject("باز کردن پنجره پرداخت کافه‌بازار ممکن نشد: " + safeMessage(error), "PURCHASE_FLOW_FAILED");
                                return Unit.INSTANCE;
                            }
                        });
                        return Unit.INSTANCE;
                    }
                }
            );
        } catch (Exception error) {
            call.reject("شروع پرداخت ممکن نشد: " + safeMessage(error), "PURCHASE_START_FAILED");
        }
    }

    @PluginMethod
    public void getPurchasedProducts(PluginCall call) {
        withConnection(call, () -> getPayment().getPurchasedProducts(new Function1<PurchaseQueryCallback, Unit>() {
            @Override
            public Unit invoke(PurchaseQueryCallback callback) {
                callback.querySucceed(new Function1<List<PurchaseInfo>, Unit>() {
                    @Override
                    public Unit invoke(List<PurchaseInfo> purchases) {
                        JSArray items = new JSArray();
                        for (PurchaseInfo info : purchases) {
                            JSObject item = new JSObject();
                            item.put("productId", info.getProductId());
                            item.put("purchaseToken", info.getPurchaseToken());
                            item.put("developerPayload", info.getPayload());
                            item.put("packageName", info.getPackageName());
                            item.put("orderId", info.getOrderId());
                            item.put("purchaseTime", info.getPurchaseTime());
                            items.put(item);
                        }
                        JSObject result = new JSObject();
                        result.put("purchases", items);
                        call.resolve(result);
                        return Unit.INSTANCE;
                    }
                });
                callback.queryFailed(new Function1<Throwable, Unit>() {
                    @Override
                    public Unit invoke(Throwable error) {
                        call.reject("بازیابی رسیدهای قبلی کافه‌بازار انجام نشد: " + safeMessage(error), "PURCHASE_QUERY_FAILED");
                        return Unit.INSTANCE;
                    }
                });
                return Unit.INSTANCE;
            }
        }));
    }

    @PluginMethod
    public void consumePurchase(PluginCall call) {
        String purchaseToken = call.getString("purchaseToken");
        if (purchaseToken == null || purchaseToken.trim().isEmpty()) {
            call.reject("توکن خرید معتبر نیست.");
            return;
        }
        withConnection(call, () -> getPayment().consumeProduct(purchaseToken.trim(), new Function1<ConsumeCallback, Unit>() {
            @Override
            public Unit invoke(ConsumeCallback callback) {
                callback.consumeSucceed(new Function0<Unit>() {
                    @Override
                    public Unit invoke() {
                        call.resolve();
                        return Unit.INSTANCE;
                    }
                });
                callback.consumeFailed(new Function1<Throwable, Unit>() {
                    @Override
                    public Unit invoke(Throwable error) {
                        call.reject("فعال‌سازی انجام شد، اما آزادسازی رسید خرید از بازار کامل نشد. اینترنت را بررسی و دوباره تلاش کنید.", "PURCHASE_CONSUME_FAILED");
                        return Unit.INSTANCE;
                    }
                });
                return Unit.INSTANCE;
            }
        }));
    }

    private synchronized void withConnection(final PluginCall call, final Runnable action) {
        if (connection != null && connection.getState() == ConnectionState.Connected.INSTANCE) {
            action.run();
            return;
        }
        if (connecting) {
            call.reject("اتصال به کافه‌بازار در حال انجام است؛ چند لحظه بعد دوباره تلاش کنید.", "BILLING_CONNECTING");
            return;
        }

        connecting = true;
        queuedCall = call;
        queuedAction = action;
        connection = getPayment().connect(new Function1<ConnectionCallback, Unit>() {
            @Override
            public Unit invoke(ConnectionCallback callback) {
                callback.connectionSucceed(new Function0<Unit>() {
                    @Override
                    public Unit invoke() {
                        Runnable pendingAction;
                        synchronized (BazaarBillingPlugin.this) {
                            connecting = false;
                            pendingAction = queuedAction;
                            queuedCall = null;
                            queuedAction = null;
                        }
                        if (pendingAction != null) pendingAction.run();
                        return Unit.INSTANCE;
                    }
                });
                callback.connectionFailed(new Function1<Throwable, Unit>() {
                    @Override
                    public Unit invoke(Throwable error) {
                        PluginCall pendingCall;
                        synchronized (BazaarBillingPlugin.this) {
                            connecting = false;
                            pendingCall = queuedCall;
                            queuedCall = null;
                            queuedAction = null;
                            connection = null;
                        }
                        if (pendingCall != null) pendingCall.reject("اتصال به سرویس پرداخت کافه‌بازار برقرار نشد. نصب و به‌روز بودن بازار را بررسی کنید.", "BILLING_CONNECTION_FAILED");
                        return Unit.INSTANCE;
                    }
                });
                callback.disconnected(new Function0<Unit>() {
                    @Override
                    public Unit invoke() {
                        synchronized (BazaarBillingPlugin.this) {
                            connection = null;
                        }
                        return Unit.INSTANCE;
                    }
                });
                return Unit.INSTANCE;
            }
        });
    }

    private String safeMessage(Throwable error) {
        if (error == null || error.getMessage() == null) return "خطای نامشخص";
        return error.getMessage();
    }
}
