// lib/whatsapp-scheduler.js
import { getDb } from "./api-helpers.js";
import { getDailyReportStats, sendWhatsAppMessageDirect } from "./whatsapp-report-helper.js";
import {
  getEligibleReminderCustomers,
  getReminderSettings,
  sendServiceReminderTemplate,
} from "./service-reminder-helper.js";

let schedulerInterval = null;
let reminderDispatchRunning = false;

/**
 * Get accurate current date and time in Indian Standard Time (IST, UTC+5:30)
 */
export function getISTDateInfo() {
  const d = new Date();
  const utcTime = d.getTime() + d.getTimezoneOffset() * 60000;
  const istTime = new Date(utcTime + 330 * 60000);

  const hours = String(istTime.getHours()).padStart(2, "0");
  const minutes = String(istTime.getMinutes()).padStart(2, "0");
  const currentHM = `${hours}:${minutes}`;

  const dateFormatted = istTime.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const timeFormatted = istTime.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  return { istTime, currentHM, dateFormatted, timeFormatted };
}

/**
 * Checks configured schedule times for active recipients and dispatches WhatsApp reports if due
 */
export async function checkAndDispatchScheduledReports(forceAll = false) {
  try {
    const db = await getDb();
    const settings = await db.collection("whatsapp_report_settings").findOne({ key: "daily_8pm_report" });

    if (!settings) {
      return { ok: true, status: "no_settings" };
    }

    if (!forceAll && settings.autoSend === false) {
      return { ok: true, status: "auto_send_disabled" };
    }

    const { currentHM, dateFormatted } = getISTDateInfo();
    const rawList = Array.isArray(settings.recipients) ? settings.recipients : [];
    const masterTime = settings.sendTime || "20:00";

    const eligibleRecipients = rawList
      .slice(0, 4) // Max 4 recipients
      .map((r, i) => {
        if (typeof r === "object" && r !== null) {
          return {
            phone: String(r.phone || "").replace(/[^0-9]/g, ""),
            label: r.label || `Recipient ${i + 1}`,
            time: r.time || masterTime,
            active: r.active !== false,
          };
        }
        return {
          phone: String(r || "").replace(/[^0-9]/g, ""),
          label: `Recipient ${i + 1}`,
          time: masterTime,
          active: true,
        };
      })
      .filter((r) => r.phone.length >= 10 && r.active);

    if (eligibleRecipients.length === 0) {
      return { ok: true, status: "no_active_recipients" };
    }

    const toSend = [];

    for (const rec of eligibleRecipients) {
      const scheduledTime = String(rec.time || masterTime || "22:00").trim();

      if (forceAll) {
        toSend.push(rec);
      } else if (currentHM >= scheduledTime) {
        // Prevent duplicate dispatch on the same IST day, and avoid spamming on recent failures
        const sentToday = await db.collection("whatsapp_report_logs").findOne({
          phone: rec.phone,
          type: "automated_cron_daily",
          dateFormatted,
          status: "sent",
        });

        if (!sentToday) {
          const recentFailure = await db.collection("whatsapp_report_logs").findOne({
            phone: rec.phone,
            type: "automated_cron_daily",
            dateFormatted,
            status: "failed",
            createdAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) },
          });
          if (!recentFailure) {
            toSend.push(rec);
          }
        }
      }
    }

    if (toSend.length === 0) {
      return { ok: true, status: "no_pending_dispatches", currentHM };
    }

    console.log(`⏰ [WhatsApp Scheduler] Dispatching ${toSend.length} report(s) at ${currentHM} IST...`);

    const { stats, formattedMessage } = await getDailyReportStats(db);
    const results = [];

    for (const rec of toSend) {
      const dispatchResult = await sendWhatsAppMessageDirect(rec.phone, formattedMessage, stats);

      await db.collection("whatsapp_report_logs").insertOne({
        phone: rec.phone,
        label: rec.label,
        status: dispatchResult.success ? "sent" : "failed",
        error: dispatchResult.error || null,
        apiResult: dispatchResult.result || null,
        message: formattedMessage,
        stats,
        dateFormatted,
        scheduledTime: rec.time || masterTime,
        type: "automated_cron_daily",
        triggeredBy: forceAll ? "manual_cron_trigger" : "background_scheduler",
        createdAt: new Date(),
      });

      results.push({
        phone: rec.phone,
        label: rec.label,
        scheduledTime: rec.time || masterTime,
        success: dispatchResult.success,
      });

      console.log(`✅ [WhatsApp Scheduler] Report sent to ${rec.label} (${rec.phone}) - status: ${dispatchResult.success ? "OK" : "FAILED"}`);
    }

    return {
      ok: true,
      status: "dispatched",
      count: results.length,
      currentHM,
      results,
    };
  } catch (err) {
    console.error("❌ [WhatsApp Scheduler] Error:", err);
    return { ok: false, error: err.message };
  }
}

/**
 * Initializes the background recurring scheduler (runs every 20 seconds)
 */
export function initWhatsAppScheduler() {
  if (global.__whatsappReportSchedulerStarted) {
    return;
  }
  global.__whatsappReportSchedulerStarted = true;
  console.log("🚀 [WhatsApp Scheduler] Background Auto-Dispatch Service Initialized (Checking every 20s)");

  // Run initial check after 2 seconds
  setTimeout(() => {
    checkAndDispatchScheduledReports().catch(() => {});
  }, 2000);

  // Set recurring check every 20 seconds
  if (schedulerInterval) clearInterval(schedulerInterval);
  schedulerInterval = setInterval(() => {
    checkAndDispatchScheduledReports().catch((err) => {
      console.error("[WhatsApp Scheduler] Tick error:", err);
    });
    checkAndDispatchServiceReminders().catch((err) => {
      console.error("[Service Reminder Scheduler] Tick error:", err);
    });
  }, 20000);
}

/**
 * Checks and auto-dispatches 6-month and 9-month service reminder Utility messages
 */
export async function checkAndDispatchServiceReminders(forceMilestone = null) {
  if (reminderDispatchRunning) {
    return { ok: true, status: "already_running" };
  }
  reminderDispatchRunning = true;

  try {
    const db = await getDb();
    const settings = await getReminderSettings(db);
    const { currentHM, dateFormatted } = getISTDateInfo();

    if (!forceMilestone && currentHM < (settings.sendTime || "10:00")) {
      return { ok: true, status: "before_scheduled_time", currentHM };
    }

    const autoFlags = {
      "6m": Boolean(settings.autoSend6m),
      "9m": Boolean(settings.autoSend9m),
      "12m": Boolean(settings.autoSend12m),
      "15m": Boolean(settings.autoSend15m),
    };
    const templateMap = {
      "6m": settings.template6m,
      "9m": settings.template9m,
      "12m": settings.template12m,
      "15m": settings.template15m,
    };

    const enabledMilestones = ["6m", "9m", "12m", "15m"].filter(
      (m) => forceMilestone === m || forceMilestone === "all" || (!forceMilestone && autoFlags[m])
    );

    if (enabledMilestones.length === 0) {
      return { ok: true, status: "reminders_disabled" };
    }

    const data = await getEligibleReminderCustomers(db);
    const listMap = {
      "6m": data.list6m,
      "9m": data.list9m,
      "12m": data.list12m,
      "15m": data.list15m,
    };
    const queue = [];

    for (const m of enabledMilestones) {
      for (const item of listMap[m] || []) {
        if (!item.alreadySent) {
          queue.push({ ...item, templateName: templateMap[m] });
        }
      }
    }

    if (queue.length === 0) {
      return { ok: true, status: "no_pending_reminders" };
    }

    // Avoid retrying failed dispatches within 6 hours during auto-cron
    const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000);
    const results = [];
    const batch = forceMilestone ? queue : queue.slice(0, 20);

    for (const item of batch) {
      if (!forceMilestone) {
        const recentFail = await db.collection("service_reminder_logs").findOne({
          phone: item.phone,
          milestone: item.milestone,
          status: "failed",
          createdAt: { $gte: sixHoursAgo },
        });
        if (recentFail) continue;
      }

      const dispatchRes = await sendServiceReminderTemplate({
        phone: item.phone,
        clientName: item.clientName,
        serviceType: item.serviceType,
        serviceDateStr: item.serviceDateStr,
        templateName: item.templateName,
      });

      await db.collection("service_reminder_logs").insertOne({
        callId: item.callId,
        phone: item.phone,
        clientName: item.clientName,
        serviceType: item.serviceType,
        serviceDateStr: item.serviceDateStr,
        monthsCompleted: item.monthsCompleted,
        milestone: item.milestone,
        templateName: item.templateName,
        status: dispatchRes.success ? "sent" : "failed",
        error: dispatchRes.error || null,
        apiResult: dispatchRes.result || null,
        dateFormatted,
        type: forceMilestone ? "manual_bulk" : "automated_cron",
        triggeredBy: forceMilestone ? "admin_bulk" : "background_scheduler",
        createdAt: new Date(),
      });

      results.push({
        phone: item.phone,
        clientName: item.clientName,
        milestone: item.milestone,
        success: dispatchRes.success,
      });

      await new Promise((r) => setTimeout(r, 200));
    }

    if (results.length > 0) {
      console.log(`✅ [Service Reminder Scheduler] Processed ${results.length} reminder(s) at ${currentHM} IST.`);
    }

    return { ok: true, status: "processed", count: results.length, results };
  } catch (err) {
    console.error("❌ [Service Reminder Scheduler] Error:", err);
    return { ok: false, error: err.message };
  } finally {
    reminderDispatchRunning = false;
  }
}

/**
 * Starts an asynchronous background bulk dispatch campaign for 6m or 9m (handles 1,000+ customers cleanly without timeouts)
 */
export async function startBulkReminderCampaign({
  milestone = "6m",
  mode = "unsent", // "pending" | "failed" | "unsent"
  triggeredBy = "admin",
}) {
  const db = await getDb();

  // Check if a campaign for this milestone is already running (within last 30 mins)
  const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);
  const existingRunning = await db.collection("service_reminder_campaigns").findOne({
    milestone,
    status: "running",
    startedAt: { $gte: thirtyMinsAgo },
  });

  const milestoneLabelMap = {
    "6m": "6-Month",
    "9m": "9-Month",
    "12m": "12-Month Warning",
    "15m": "15-Month Service Over",
  };
  const milestoneLabel = milestoneLabelMap[milestone] || milestone;

  if (existingRunning) {
    return {
      ok: false,
      alreadyRunning: true,
      message: `A ${milestoneLabel} campaign is already running (${existingRunning.processed}/${existingRunning.total}).`,
      campaign: { ...existingRunning, _id: existingRunning._id.toString() },
    };
  }

  const settings = await getReminderSettings(db);
  const templateMap = {
    "6m": settings.template6m,
    "9m": settings.template9m,
    "12m": settings.template12m,
    "15m": settings.template15m,
  };
  const templateName = templateMap[milestone] || settings.template6m;
  const data = await getEligibleReminderCustomers(db, { milestone });
  const sourceMap = {
    "6m": data.list6m,
    "9m": data.list9m,
    "12m": data.list12m,
    "15m": data.list15m,
  };
  const sourceList = sourceMap[milestone] || [];

  const queue = sourceList.filter((item) => {
    if (mode === "followup") return true; // Send repeat nudge to all due & non-serviced customers in bracket
    if (mode === "pending") return item.deliveryStatus === "pending";
    if (mode === "failed") return item.deliveryStatus === "failed";
    return item.deliveryStatus !== "sent"; // "unsent" = pending + failed
  });

  if (queue.length === 0) {
    return {
      ok: false,
      message: `No customers match "${mode}" in ${milestoneLabel} bracket.`,
    };
  }

  const campaignDoc = {
    milestone,
    mode,
    templateName,
    status: "running",
    stopRequested: false,
    total: queue.length,
    processed: 0,
    sent: 0,
    failed: 0,
    triggeredBy,
    startedAt: new Date(),
    updatedAt: new Date(),
    finishedAt: null,
  };

  const insertRes = await db.collection("service_reminder_campaigns").insertOne(campaignDoc);
  const campaignId = insertRes.insertedId;
  const { dateFormatted } = getISTDateInfo();

  // Fire-and-forget background worker with concurrency = 5
  (async () => {
    const CHUNK_SIZE = 5;
    let processed = 0;
    let sent = 0;
    let failed = 0;
    let wasStopped = false;

    try {
      for (let i = 0; i < queue.length; i += CHUNK_SIZE) {
        const latestState = await db
          .collection("service_reminder_campaigns")
          .findOne({ _id: campaignId }, { projection: { stopRequested: 1 } });

        if (latestState?.stopRequested) {
          wasStopped = true;
          break;
        }

        const chunk = queue.slice(i, i + CHUNK_SIZE);
        const chunkResults = await Promise.all(
          chunk.map(async (item) => {
            const dispatchRes = await sendServiceReminderTemplate({
              phone: item.phone,
              clientName: item.clientName,
              serviceType: item.serviceType,
              serviceDateStr: item.serviceDateStr,
              templateName,
            });

            await db.collection("service_reminder_logs").insertOne({
              campaignId: campaignId.toString(),
              callId: item.callId,
              phone: item.phone,
              clientName: item.clientName,
              serviceType: item.serviceType,
              serviceDateStr: item.serviceDateStr,
              monthsCompleted: item.monthsCompleted,
              milestone: item.milestone,
              templateName,
              status: dispatchRes.success ? "sent" : "failed",
              error: dispatchRes.error || null,
              apiResult: dispatchRes.result || null,
              dateFormatted,
              type: "manual_bulk",
              triggeredBy,
              createdAt: new Date(),
            });

            return dispatchRes.success;
          })
        );

        for (const ok of chunkResults) {
          processed += 1;
          if (ok) sent += 1;
          else failed += 1;
        }

        await db.collection("service_reminder_campaigns").updateOne(
          { _id: campaignId },
          {
            $set: {
              processed,
              sent,
              failed,
              updatedAt: new Date(),
            },
          }
        );

        if (i + CHUNK_SIZE < queue.length) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      await db.collection("service_reminder_campaigns").updateOne(
        { _id: campaignId },
        {
          $set: {
            status: wasStopped ? "stopped" : "completed",
            processed,
            sent,
            failed,
            updatedAt: new Date(),
            finishedAt: new Date(),
          },
        }
      );
    } catch (err) {
      console.error("❌ [Bulk Reminder Campaign] Worker error:", err);
      await db
        .collection("service_reminder_campaigns")
        .updateOne(
          { _id: campaignId },
          {
            $set: {
              status: "failed",
              error: err.message,
              processed,
              sent,
              failed,
              updatedAt: new Date(),
              finishedAt: new Date(),
            },
          }
        )
        .catch(() => {});
    }
  })();

  return {
    ok: true,
    started: true,
    message: `Started sending ${queue.length} ${milestoneLabel} reminder(s) in background.`,
    campaign: { ...campaignDoc, _id: campaignId.toString() },
  };
}

export async function stopBulkReminderCampaign(milestone = null) {
  const db = await getDb();
  const filter = milestone ? { milestone, status: "running" } : { status: "running" };
  const res = await db
    .collection("service_reminder_campaigns")
    .updateMany(filter, { $set: { stopRequested: true, updatedAt: new Date() } });
  return { ok: true, modifiedCount: res.modifiedCount };
}
