// pages/api/admin/service-reminders/send.js
import { requireRole, getDb } from "../../../../lib/api-helpers.js";
import {
  MILESTONES,
  getReminderSettings,
  normalizePhone10,
  sendServiceReminderTemplate,
} from "../../../../lib/service-reminder-helper.js";
import {
  startBulkReminderCampaign,
  stopBulkReminderCampaign,
  getISTDateInfo,
} from "../../../../lib/whatsapp-scheduler.js";

async function handler(req, res, user) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, message: "Method not allowed" });
  }

  try {
    const db = await getDb();
    const {
      action = "",
      sendAll = false,
      mode = "unsent", // "pending" | "failed" | "unsent" | "followup"
      milestone = "6m",
      callId = "",
      phone = "",
      clientName = "Customer",
      serviceType = "Chimney Service",
      serviceDateStr = "Recent",
      monthsCompleted = 6,
    } = req.body || {};

    if (action === "stop") {
      const stopRes = await stopBulkReminderCampaign(milestone || null);
      return res.json({
        ok: true,
        message: "Stop signal sent to running campaign.",
        ...stopRes,
      });
    }

    if (!MILESTONES.includes(milestone)) {
      return res.status(400).json({ ok: false, message: "Invalid milestone (must be 6m, 9m, 12m, or 15m)" });
    }

    if (sendAll) {
      const result = await startBulkReminderCampaign({
        milestone,
        mode,
        triggeredBy: user?.username || "admin",
      });
      return res.status(result.ok ? 200 : 400).json(result);
    }

    const phone10 = normalizePhone10(phone);
    if (phone10.length < 10) {
      return res.status(400).json({ ok: false, message: "Valid 10-digit phone number is required." });
    }

    const settings = await getReminderSettings(db);
    const templateMap = {
      "6m": settings.template6m,
      "9m": settings.template9m,
      "12m": settings.template12m,
      "15m": settings.template15m,
    };
    const templateName = templateMap[milestone] || settings.template6m;
    const { dateFormatted } = getISTDateInfo();

    const dispatchRes = await sendServiceReminderTemplate({
      phone: phone10,
      clientName,
      serviceType,
      serviceDateStr,
      templateName,
    });

    await db.collection("service_reminder_logs").insertOne({
      callId: callId || null,
      phone: phone10,
      clientName,
      serviceType,
      serviceDateStr,
      monthsCompleted: Number(monthsCompleted) || 6,
      milestone,
      templateName,
      status: dispatchRes.success ? "sent" : "failed",
      error: dispatchRes.error || null,
      apiResult: dispatchRes.result || null,
      dateFormatted,
      type: "manual_single",
      triggeredBy: user?.username || "admin",
      createdAt: new Date(),
    });

    return res.json({
      ok: dispatchRes.success,
      success: dispatchRes.success,
      message: dispatchRes.success
        ? `Reminder sent to ${clientName} (${phone10})`
        : `Failed: ${dispatchRes.error || "Wappbiz error"}`,
      result: dispatchRes,
    });
  } catch (err) {
    console.error("Send service reminder error:", err);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

export default requireRole("admin")(handler);
