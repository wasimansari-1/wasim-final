// pages/api/admin/service-reminders/save-settings.js
import { requireRole, getDb } from "../../../../lib/api-helpers.js";
import { initWhatsAppScheduler } from "../../../../lib/whatsapp-scheduler.js";

initWhatsAppScheduler();

async function handler(req, res, user) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, message: "Method not allowed" });
  }

  try {
    const db = await getDb();
    const {
      autoSend6m,
      autoSend9m,
      autoSend12m,
      autoSend15m,
      sendTime,
      template6m,
      template9m,
      template12m,
      template15m,
    } = req.body || {};

    const cleanSendTime = /^\d{2}:\d{2}$/.test(String(sendTime || "")) ? String(sendTime) : "10:00";

    const updateDoc = {
      key: "service_reminders_config",
      autoSend6m: Boolean(autoSend6m),
      autoSend9m: Boolean(autoSend9m),
      autoSend12m: Boolean(autoSend12m),
      autoSend15m: Boolean(autoSend15m),
      sendTime: cleanSendTime,
      template6m: String(template6m || "service_reminder_6m").trim() || "service_reminder_6m",
      template9m: String(template9m || "service_reminder_9m").trim() || "service_reminder_9m",
      template12m: String(template12m || "service_reminder_12m").trim() || "service_reminder_12m",
      template15m: String(template15m || "service_reminder_15m").trim() || "service_reminder_15m",
      updatedAt: new Date(),
      updatedBy: user?.username || "admin",
    };

    await db.collection("whatsapp_report_settings").updateOne(
      { key: "service_reminders_config" },
      { $set: updateDoc },
      { upsert: true }
    );

    return res.json({
      ok: true,
      message: "Service Reminder settings saved!",
      settings: updateDoc,
    });
  } catch (err) {
    console.error("Save service reminder settings error:", err);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

export default requireRole("admin")(handler);
