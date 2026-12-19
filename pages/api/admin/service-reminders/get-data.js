// pages/api/admin/service-reminders/get-data.js
import { requireRole, getDb } from "../../../../lib/api-helpers.js";
import { getEligibleReminderCustomers, getReminderSettings } from "../../../../lib/service-reminder-helper.js";
import { initWhatsAppScheduler, getISTDateInfo } from "../../../../lib/whatsapp-scheduler.js";

initWhatsAppScheduler();

async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, message: "Method not allowed" });
  }

  try {
    const db = await getDb();
    const search = String(req.query.search || "").trim();
    const statusFilter = String(req.query.statusFilter || "all").trim();
    const fromDate = String(req.query.fromDate || "").trim();
    const toDate = String(req.query.toDate || "").trim();

    const [settings, eligibleData, logs, campaigns] = await Promise.all([
      getReminderSettings(db),
      getEligibleReminderCustomers(db, { search, statusFilter, fromDate, toDate }),
      db
        .collection("service_reminder_logs")
        .find({})
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray(),
      db
        .collection("service_reminder_campaigns")
        .find({})
        .sort({ startedAt: -1 })
        .limit(10)
        .toArray(),
    ]);

    const {
      list6m,
      list9m,
      list12m,
      list15m,
      stats6m,
      stats9m,
      stats12m,
      stats15m,
      smartDetector,
      cutoffs,
    } = eligibleData;

    return res.json({
      ok: true,
      serverIST: getISTDateInfo(),
      cutoffs,
      smartDetector,
      settings,
      summary: {
        stats6m,
        stats9m,
        stats12m,
        stats15m,
      },
      campaigns: campaigns.map((c) => ({
        _id: c._id.toString(),
        milestone: c.milestone,
        mode: c.mode,
        templateName: c.templateName,
        status: c.status,
        total: c.total,
        processed: c.processed,
        sent: c.sent,
        failed: c.failed,
        triggeredBy: c.triggeredBy,
        startedAt: c.startedAt,
        finishedAt: c.finishedAt,
        error: c.error || null,
      })),
      list6m,
      list9m,
      list12m,
      list15m,
      logs: logs.map((l) => ({
        _id: l._id.toString(),
        phone: l.phone,
        clientName: l.clientName || "Customer",
        serviceType: l.serviceType || "Chimney Service",
        serviceDateStr: l.serviceDateStr || "",
        milestone: l.milestone,
        templateName: l.templateName,
        status: l.status,
        type: l.type || "manual",
        error: l.error || null,
        createdAt: l.createdAt,
      })),
    });
  } catch (err) {
    console.error("Service reminders get-data error:", err);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

export default requireRole("admin")(handler);
