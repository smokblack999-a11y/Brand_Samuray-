"use strict";

function startDeliveryLeaseHeartbeat({
  deliveryStore,
  eventKey,
  claimToken,
  requestId,
  logger = console.error
}) {
  if (!deliveryStore || !eventKey || !claimToken) {
    throw new Error("deliveryStore, eventKey and claimToken are required");
  }
  const intervalMs = Math.max(250, Math.floor(deliveryStore.leaseMs / 3));
  let leaseLost = false;
  let timer;
  const controller = new AbortController();

  function loseLease(reason) {
    if (leaseLost) return;
    leaseLost = true;
    clearInterval(timer);
    controller.abort(reason);
    logger(JSON.stringify({
      event: "telegram_delivery_lease_lost",
      eventKey,
      requestId,
      reason: String(reason?.message || reason || "lease renewal rejected").slice(0, 300)
    }));
  }

  timer = setInterval(() => {
    try {
      if (!deliveryStore.renewLease(eventKey, claimToken)) {
        loseLease("claim token is no longer current or lease expired");
      }
    } catch (error) {
      loseLease(error);
    }
  }, intervalMs);
  timer.unref?.();

  return {
    signal: controller.signal,
    stop: () => clearInterval(timer),
    isLost: () => leaseLost,
    assertOwned: () => {
      if (!leaseLost) return;
      const error = new Error("Telegram delivery lease was lost; stale worker stopped");
      error.code = "DELIVERY_LEASE_LOST";
      throw error;
    }
  };
}

module.exports = { startDeliveryLeaseHeartbeat };
