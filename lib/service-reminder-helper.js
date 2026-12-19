// lib/service-reminder-helper.js
import fetch from "node-fetch";

export const MILESTONES = ["6m", "9m", "12m", "15m"];

export const DEFAULT_REMINDER_SETTINGS = {
  key: "service_reminders_config",
  autoSend6m: false, // Manual 1-click mode by default
  autoSend9m: false,
  autoSend12m: false,
  autoSend15m: false,
  sendTime: "10:00",
  template6m: "service_reminder_6m",
  template9m: "service_reminder_9m",
  template12m: "service_reminder_12m",
  template15m: "service_reminder_15m",
};

/**
 * Normalize phone to 10-digit Indian mobile number for deduplication
 */
export function normalizePhone10(phone) {
  const digits = String(phone || "").replace(/[^0-9]/g, "");
  if (digits.length > 10 && digits.startsWith("91")) {
    return digits.slice(-10);
  }
  return digits.slice(-10);
}

/**
 * Convert any Date to IST YYYY-MM-DD string and Date components
 */
export function toISTParts(dateInput = new Date()) {
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + (d.getTimezoneOffset() + 330) * 60000);
  const year = ist.getFullYear();
  const month = ist.getMonth() + 1;
  const day = ist.getDate();
  const ymd = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { ist, year, month, day, ymd };
}

/**
 * Subtract N calendar months from an IST date (clamping day to end of month)
 */
export function subtractMonthsIST(monthsToSubtract, baseDate = new Date()) {
  const parts = toISTParts(baseDate);
  if (!parts) return null;
  const { year, month, day } = parts;
  const totalMonths = year * 12 + (month - 1) - monthsToSubtract;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12; // 0..11
  const lastDayOfTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const targetDay = Math.min(day, lastDayOfTargetMonth);

  const targetDate = new Date(targetYear, targetMonthIndex, targetDay);
  const ymd = `${targetYear}-${String(targetMonthIndex + 1).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
  const formatted = targetDate
    .toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    .replace(/,/g, "");

  return { ymd, formatted };
}

/**
 * Calculate exact completed calendar months between serviceDate and now (IST)
 */
export function getCompletedMonths(serviceDate, nowDate = new Date()) {
  const s = toISTParts(serviceDate);
  const n = toISTParts(nowDate);
  if (!s || !n) return 0;

  let months = (n.year - s.year) * 12 + (n.month - s.month);
  if (n.day < s.day) {
    months -= 1;
  }

  return Math.max(0, months);
}

export function formatServiceDate(dateVal) {
  const parts = toISTParts(dateVal);
  if (!parts) return "Recent";
  return parts.ist
    .toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    })
    .replace(/,/g, "");
}

/**
 * Smart Detector + Exact Cutoff Engine:
 * - Combines latest completed calls (`forwarded_calls` Closed/Completed) AND direct tech `service_forms`
 *   so if a customer got serviced anywhere in the CRM, their cycle automatically resets to 0 months!
 * - Detects active open bookings (`Pending` / `In Process` / `Assigned`) created AFTER the last service
 *   so customers who already confirmed / booked a visit are suppressed automatically!
 * - Categorizes remaining customers strictly into 6m / 9m / 12m / 15m based on exact IST close dates,
 *   tracking multi-send follow-up count (`sendCount`) per stage.
 */
export async function getEligibleReminderCustomers(db, options = {}) {
  const {
    search = "",
    milestone = "all",
    statusFilter = "all",
    fromDate = "",
    toDate = "",
  } = options;

  const now = new Date();
  const cutoff6m = subtractMonthsIST(6, now);
  const cutoff9m = subtractMonthsIST(9, now);
  const cutoff12m = subtractMonthsIST(12, now);
  const cutoff15m = subtractMonthsIST(15, now);

  const [allCalls, allServiceForms, allLogs] = await Promise.all([
    db
      .collection("forwarded_calls")
      .find({ phone: { $exists: true, $ne: "" } })
      .project({
        _id: 1,
        clientName: 1,
        customerName: 1,
        phone: 1,
        address: 1,
        type: 1,
        serviceType: 1,
        status: 1,
        chooseCall: 1,
        closedAt: 1,
        updatedAt: 1,
        createdAt: 1,
      })
      .toArray(),
    db
      .collection("service_forms")
      .find({
        $or: [
          { phone: { $exists: true, $ne: "" } },
          { phoneNorm: { $exists: true, $ne: "" } },
        ],
      })
      .project({
        _id: 1,
        clientName: 1,
        customerName: 1,
        phone: 1,
        phoneNorm: 1,
        address: 1,
        type: 1,
        serviceType: 1,
        createdAt: 1,
      })
      .toArray(),
    db
      .collection("service_reminder_logs")
      .find({})
      .sort({ createdAt: 1 })
      .project({ callId: 1, phone: 1, milestone: 1, status: 1, error: 1, createdAt: 1 })
      .toArray(),
  ]);

  const isClosedStatus = (s) => /^(closed|completed)$/i.test(String(s || "").trim());
  const isActiveBookingStatus = (s) => /^(pending|in[\s-]?process|assigned)$/i.test(String(s || "").trim());

  const latestByPhone = new Map();
  const latestActiveBookingByPhone = new Map();

  for (const call of allCalls) {
    const phone10 = normalizePhone10(call.phone);
    if (phone10.length < 10) continue;

    if (isClosedStatus(call.status)) {
      const serviceDate = new Date(call.closedAt || call.updatedAt || call.createdAt);
      const istParts = toISTParts(serviceDate);
      if (!istParts) continue;

      const existing = latestByPhone.get(phone10);
      if (!existing || serviceDate > existing.serviceDate) {
        latestByPhone.set(phone10, {
          callId: call._id.toString(),
          source: "call",
          phone: phone10,
          clientName: String(call.clientName || call.customerName || "Valued Customer").trim(),
          serviceType: String(call.type || call.serviceType || "Chimney Service").trim(),
          address: String(call.address || "").trim(),
          chooseCall: call.chooseCall || "",
          serviceDate,
          closeYMD: istParts.ymd,
          serviceDateStr: formatServiceDate(serviceDate),
        });
      }
    } else if (isActiveBookingStatus(call.status)) {
      const activeDate = new Date(call.updatedAt || call.createdAt);
      if (!isNaN(activeDate.getTime())) {
        const prev = latestActiveBookingByPhone.get(phone10);
        if (!prev || activeDate > prev) {
          latestActiveBookingByPhone.set(phone10, activeDate);
        }
      }
    }
  }

  // Also check direct Service Forms submitted by technicians (resets 6M clock if newer!)
  for (const form of allServiceForms) {
    const phone10 = normalizePhone10(form.phoneNorm || form.phone);
    if (phone10.length < 10) continue;
    const formDate = new Date(form.createdAt);
    const istParts = toISTParts(formDate);
    if (!istParts) continue;

    const existing = latestByPhone.get(phone10);
    if (!existing || formDate > existing.serviceDate) {
      latestByPhone.set(phone10, {
        callId: form._id.toString(),
        source: "form",
        phone: phone10,
        clientName: String(form.clientName || form.customerName || "Valued Customer").trim(),
        serviceType: String(form.type || form.serviceType || "Chimney Service").trim(),
        address: String(form.address || "").trim(),
        chooseCall: existing?.chooseCall || "",
        serviceDate: formDate,
        closeYMD: istParts.ymd,
        serviceDateStr: formatServiceDate(formDate),
      });
    }
  }

  // Track sent count, last sent time, and latest failure per (callId + milestone) / (phone + milestone)
  const sentStatsMap = new Map();
  const latestLogMap = new Map();

  for (const log of allLogs) {
    const phoneKey = `${normalizePhone10(log.phone)}:${log.milestone}`;
    const callKey = log.callId ? `${log.callId}:${log.milestone}` : null;

    if (log.status === "sent") {
      const bump = (k) => {
        if (!k) return;
        const cur = sentStatsMap.get(k) || { count: 0, lastSentAt: null, firstSentAt: null };
        cur.count += 1;
        cur.firstSentAt = cur.firstSentAt || log.createdAt;
        cur.lastSentAt = log.createdAt;
        sentStatsMap.set(k, cur);
      };
      bump(phoneKey);
      bump(callKey);
    }

    latestLogMap.set(phoneKey, log);
    if (callKey) latestLogMap.set(callKey, log);
  }

  const buckets = {
    "6m": [],
    "9m": [],
    "12m": [],
    "15m": [],
  };

  let smartActiveBookedSkipped = 0;
  let smartRecentlyServicedCount = 0;

  const q = String(search || "").trim().toLowerCase();
  const cleanFrom = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : "";
  const cleanTo = /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : "";

  for (const item of latestByPhone.values()) {
    // If latest service is < 6 months old, customer got serviced recently (Smart Reset!)
    if (item.closeYMD > cutoff6m.ymd) {
      // Check if they previously received any reminder -> means they converted / serviced!
      const hadPriorReminder = MILESTONES.some((m) => sentStatsMap.has(`${item.phone}:${m}`));
      if (hadPriorReminder) smartRecentlyServicedCount += 1;
      continue;
    }

    // Smart Booking Suppression: if customer has an open Pending / In Process call created AFTER their last service
    const activeBookingDate = latestActiveBookingByPhone.get(item.phone);
    if (activeBookingDate && activeBookingDate > item.serviceDate) {
      smartActiveBookedSkipped += 1;
      continue;
    }

    const monthsCompleted = getCompletedMonths(item.serviceDate, now);
    let bucket = "6m";
    if (item.closeYMD <= cutoff15m.ymd) bucket = "15m";
    else if (item.closeYMD <= cutoff12m.ymd) bucket = "12m";
    else if (item.closeYMD <= cutoff9m.ymd) bucket = "9m";

    const callKey = `${item.callId}:${bucket}`;
    const phoneKey = `${item.phone}:${bucket}`;

    const sentInfo = sentStatsMap.get(callKey) || sentStatsMap.get(phoneKey) || null;
    const latestLog = latestLogMap.get(callKey) || latestLogMap.get(phoneKey) || null;

    let deliveryStatus = "pending";
    if (sentInfo && sentInfo.count > 0) {
      deliveryStatus = "sent";
    } else if (latestLog && latestLog.status === "failed") {
      deliveryStatus = "failed";
    }

    buckets[bucket].push({
      ...item,
      monthsCompleted,
      serviceDateISO: item.serviceDate.toISOString(),
      milestone: bucket,
      deliveryStatus,
      alreadySent: deliveryStatus === "sent",
      sendCount: sentInfo?.count || 0,
      sentAt: sentInfo?.lastSentAt || null,
      lastAttemptAt: latestLog ? latestLog.createdAt : null,
      lastError: deliveryStatus === "failed" ? latestLog?.error || "Dispatch failed" : null,
    });
  }

  const computeStats = (arr) => ({
    total: arr.length,
    pending: arr.filter((x) => x.deliveryStatus === "pending").length,
    sent: arr.filter((x) => x.deliveryStatus === "sent").length,
    failed: arr.filter((x) => x.deliveryStatus === "failed").length,
  });

  const stats = {
    "6m": computeStats(buckets["6m"]),
    "9m": computeStats(buckets["9m"]),
    "12m": computeStats(buckets["12m"]),
    "15m": computeStats(buckets["15m"]),
  };

  const filterAndSort = (arr) => {
    const filtered = arr.filter((row) => {
      if (statusFilter !== "all" && row.deliveryStatus !== statusFilter) return false;
      if (cleanFrom && row.closeYMD < cleanFrom) return false;
      if (cleanTo && row.closeYMD > cleanTo) return false;
      if (q) {
        const hay = `${row.clientName} ${row.phone} ${row.serviceType} ${row.chooseCall}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const orderWeight = { failed: 0, pending: 1, sent: 2 };
    filtered.sort((a, b) => {
      if (orderWeight[a.deliveryStatus] !== orderWeight[b.deliveryStatus]) {
        return orderWeight[a.deliveryStatus] - orderWeight[b.deliveryStatus];
      }
      return a.serviceDate - b.serviceDate;
    });
    return filtered;
  };

  const lists = {
    "6m": milestone === "all" || milestone === "6m" ? filterAndSort(buckets["6m"]) : [],
    "9m": milestone === "all" || milestone === "9m" ? filterAndSort(buckets["9m"]) : [],
    "12m": milestone === "all" || milestone === "12m" ? filterAndSort(buckets["12m"]) : [],
    "15m": milestone === "all" || milestone === "15m" ? filterAndSort(buckets["15m"]) : [],
  };

  return {
    list6m: lists["6m"],
    list9m: lists["9m"],
    list12m: lists["12m"],
    list15m: lists["15m"],
    stats6m: stats["6m"],
    stats9m: stats["9m"],
    stats12m: stats["12m"],
    stats15m: stats["15m"],
    smartDetector: {
      activeBookedSkipped: smartActiveBookedSkipped,
      recentlyServicedReset: smartRecentlyServicedCount,
    },
    cutoffs: {
      cutoff6mYMD: cutoff6m.ymd,
      cutoff6mFormatted: cutoff6m.formatted,
      cutoff9mYMD: cutoff9m.ymd,
      cutoff9mFormatted: cutoff9m.formatted,
      cutoff12mYMD: cutoff12m.ymd,
      cutoff12mFormatted: cutoff12m.formatted,
      cutoff15mYMD: cutoff15m.ymd,
      cutoff15mFormatted: cutoff15m.formatted,
    },
  };
}

/**
 * Send Utility WhatsApp Template via Wappbiz
 */
export async function sendServiceReminderTemplate({
  phone,
  clientName,
  serviceType,
  serviceDateStr,
  templateName,
}) {
  let cleanPhone = String(phone || "").replace(/[^0-9]/g, "");
  if (cleanPhone.length === 10) cleanPhone = "91" + cleanPhone;
  if (!cleanPhone.startsWith("91") && cleanPhone.length > 10) {
    cleanPhone = "91" + cleanPhone.slice(-10);
  }
  const phoneWithPlus = "+" + cleanPhone;

  // Strip commas because Wappbiz splits `parameters` on commas
  const v1 = String(clientName || "Customer").replace(/,/g, " ").trim().slice(0, 60) || "Customer";
  const v2 = String(serviceType || "Chimney Service").replace(/,/g, " ").trim().slice(0, 60) || "Chimney Service";
  const v3 = String(serviceDateStr || "Recent").replace(/,/g, " ").trim();

  try {
    const apiKey =
      process.env.WAPPBIZ_KEY ||
      "28b55ddd7e798fc7b49725ecec55bfd25bcc605d2a2267536a2d39598b4f54b2";

    const payload = {
      apikey: apiKey,
      template_name: templateName,
      phone: phoneWithPlus,
      name: v1,
      parameters: `${v1}, ${v2}, ${v3}`,
      data: {
        name: v1,
        items: v2,
        orderId: v3,
      },
    };

    const url = `https://api.wapp.biz/api/external/sendTemplate?apikey=${apiKey}`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: apiKey,
      },
      body: JSON.stringify(payload),
    });

    const result = await res.json().catch(() => ({
      error: true,
      status: res.status,
      message: `Invalid JSON response (HTTP ${res.status})`,
    }));

    const hasExplicitError = Boolean(
      !res.ok ||
        result?.error === true ||
        result?.status === "failed" ||
        result?.status === "error" ||
        result?.ok === false
    );

    const isSuccess = Boolean(
      !hasExplicitError &&
        result &&
        (result.status === 200 ||
          result.status === "success" ||
          result.status === "sent" ||
          result.status === "sent_ok" ||
          result.ok === true ||
          result.message_id ||
          result.id ||
          result?.data?.message_id)
    );

    return {
      success: isSuccess,
      error: isSuccess ? null : result?.message || result?.error || `HTTP ${res.status}`,
      phone: cleanPhone,
      result,
    };
  } catch (err) {
    console.error("❌ [Service Reminder] Wappbiz Error:", err);
    return {
      success: false,
      error: err.message,
      phone: cleanPhone,
      result: null,
    };
  }
}

export async function getReminderSettings(db) {
  let settings = await db
    .collection("whatsapp_report_settings")
    .findOne({ key: "service_reminders_config" });

  if (!settings) {
    settings = {
      ...DEFAULT_REMINDER_SETTINGS,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection("whatsapp_report_settings").insertOne(settings);
  }

  return {
    autoSend6m: Boolean(settings.autoSend6m),
    autoSend9m: Boolean(settings.autoSend9m),
    autoSend12m: Boolean(settings.autoSend12m),
    autoSend15m: Boolean(settings.autoSend15m),
    sendTime: settings.sendTime || "10:00",
    template6m: settings.template6m || "service_reminder_6m",
    template9m: settings.template9m || "service_reminder_9m",
    template12m: settings.template12m || "service_reminder_12m",
    template15m: settings.template15m || "service_reminder_15m",
  };
}
