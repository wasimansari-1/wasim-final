// lib/mcp-tools.js
import bcrypt from "bcryptjs";
import fetch from "node-fetch";
import { ObjectId } from "mongodb";
import { getDb } from "./api-helpers.js";
import { delPattern } from "./redis.js";
import { sendNotification, syncFirestoreCall } from "./firebaseAdmin.js";
import { getDailyReportStats, sendWhatsAppMessageDirect } from "./whatsapp-report-helper.js";
import {
  MILESTONES,
  getEligibleReminderCustomers,
  getReminderSettings,
  normalizePhone10,
  sendServiceReminderTemplate,
} from "./service-reminder-helper.js";
import {
  getISTDateInfo,
  startBulkReminderCampaign,
  stopBulkReminderCampaign,
} from "./whatsapp-scheduler.js";

const BLOCKED_RAW_COLLECTIONS = new Set([
  "admins",
  "oauth_clients",
  "oauth_codes",
  "oauth_tokens",
]);

function escapeRegex(s = "") {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializeDoc(val) {
  if (val === null || val === undefined) return val;
  if (val instanceof ObjectId) return val.toString();
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(serializeDoc);
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === "passwordHash" || k === "accessTokenHash" || k === "refreshTokenHash") continue;
      out[k] = serializeDoc(v);
    }
    return out;
  }
  return val;
}

function coerceObjectIds(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(coerceObjectIds);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "_id" && typeof v === "string" && ObjectId.isValid(v)) {
      out[k] = new ObjectId(v);
    } else if (v && typeof v === "object") {
      out[k] = coerceObjectIds(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function invalidateAllCaches() {
  await Promise.all([
    delPattern("admin:calls:*").catch(() => {}),
    delPattern("tech:calls:*").catch(() => {}),
    delPattern("admin:summary:*").catch(() => {}),
    delPattern("admin:technician-calls:*").catch(() => {}),
    delPattern("admin:customer-payments:*").catch(() => {}),
    delPattern("admin:payments:*").catch(() => {}),
    delPattern("admin:forms:*").catch(() => {}),
    delPattern("admin:techs:*").catch(() => {}),
    delPattern("admin:backup:*").catch(() => {}),
    delPattern("tech:payment-check:*").catch(() => {}),
    delPattern("settings:*").catch(() => {}),
  ]);
}

async function sendRegistrationWhatsApp(phone, clientName, serviceType) {
  try {
    const fullPhone = String(phone).startsWith("+91") ? String(phone) : "+91" + String(phone).replace(/^0+/, "");
    const apiKey =
      process.env.WAPPBIZ_KEY ||
      "28b55ddd7e798fc7b49725ecec55bfd25bcc605d2a2267536a2d39598b4f54b2";
    const formattedDate = new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    const payload = {
      template_name: "service_registered",
      phone: fullPhone,
      name: clientName,
      parameters: `${clientName}, ${serviceType}, ${formattedDate}`,
    };
    const r = await fetch(`https://api.wapp.biz/api/external/sendTemplate?apikey=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return await r.json().catch(() => ({ ok: r.ok }));
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export const MCP_TOOLS = [
  // ---------- Dashboard & Analytics ----------
  {
    name: "get_dashboard_summary",
    description: "Get overall CRM stats: total technicians, service forms, forwarded calls, total payments, plus call status and company (Chimney Solutions vs TKS) breakdown.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_backup_stats",
    description: "Get record counts across core CRM collections.",
    inputSchema: { type: "object", properties: {} },
  },

  // ---------- Calls Management ----------
  {
    name: "list_calls",
    description: "List and filter forwarded calls (by search text, status, company brand CHIMNEY_SOLUTIONS/TKS, technician ID/name, or date range). Also returns companyCounts.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Search client name, phone, address, or technician name" },
        status: { type: "string", enum: ["", "Pending", "In Process", "Completed", "Closed", "Canceled"] },
        company: { type: "string", enum: ["", "CHIMNEY_SOLUTIONS", "TKS"], description: "Filter by brand" },
        techId: { type: "string", description: "Filter by technician ID" },
        dateFrom: { type: "string", description: "YYYY-MM-DD start date" },
        dateTo: { type: "string", description: "YYYY-MM-DD end date" },
        page: { type: "integer", default: 1 },
        limit: { type: "integer", default: 25, maximum: 200 },
      },
    },
  },
  {
    name: "get_call",
    description: "Fetch full details of a single forwarded call by callId.",
    inputSchema: {
      type: "object",
      properties: { callId: { type: "string" } },
      required: ["callId"],
    },
  },
  {
    name: "assign_new_call",
    description: "Create and assign a new service call to a technician, send push notification, and queue WhatsApp registration message if chooseCall is CHIMNEY_SOLUTIONS.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        phone: { type: "string" },
        address: { type: "string" },
        techId: { type: "string", description: "Technician MongoDB ObjectId or username" },
        chooseCall: { type: "string", enum: ["CHIMNEY_SOLUTIONS", "TKS"], default: "CHIMNEY_SOLUTIONS" },
        type: { type: "string", description: "Service type (e.g. Chimney Service, Repair, Installation)" },
        price: { type: "number", default: 0 },
        timeZone: { type: "string", default: "" },
        notes: { type: "string", default: "" },
      },
      required: ["clientName", "phone", "address", "techId", "chooseCall"],
    },
  },
  {
    name: "update_call",
    description: "Update an existing call (clientName, phone, address, notes, price, type, timeZone, status, chooseCall, techId). Automatically sets closedAt if status is Closed/Completed and syncs caches/Firestore.",
    inputSchema: {
      type: "object",
      properties: {
        callId: { type: "string" },
        clientName: { type: "string" },
        phone: { type: "string" },
        address: { type: "string" },
        notes: { type: "string" },
        price: { type: "number" },
        type: { type: "string" },
        timeZone: { type: "string" },
        status: { type: "string", enum: ["Pending", "In Process", "Completed", "Closed", "Canceled"] },
        chooseCall: { type: "string", enum: ["CHIMNEY_SOLUTIONS", "TKS"] },
        techId: { type: "string" },
      },
      required: ["callId"],
    },
  },
  {
    name: "reassign_call_technician",
    description: "Reassign a call from its current technician to a new technician and send a push notification.",
    inputSchema: {
      type: "object",
      properties: {
        callId: { type: "string" },
        newTech: { type: "string", description: "New technician ObjectId or username" },
      },
      required: ["callId", "newTech"],
    },
  },
  {
    name: "delete_call",
    description: "Permanently delete a call from forwarded_calls, technician assignedCalls, notifications, and Firestore.",
    inputSchema: {
      type: "object",
      properties: { callId: { type: "string" } },
      required: ["callId"],
    },
  },

  // ---------- Customers & Service Forms ----------
  {
    name: "search_customers",
    description: "Search customers across both forwarded_calls and service_forms by name, phone, or address.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", default: 30, maximum: 100 },
      },
      required: ["query"],
    },
  },
  {
    name: "list_service_forms",
    description: "List submitted technician service forms with optional search, status, tech username, and date filters.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        status: { type: "string" },
        tech: { type: "string" },
        dateFrom: { type: "string" },
        dateTo: { type: "string" },
        page: { type: "integer", default: 1 },
        limit: { type: "integer", default: 25, maximum: 200 },
      },
    },
  },
  {
    name: "get_customer_payments",
    description: "Check payment status/history for customers matching a phone number or name.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Customer name or phone number" },
      },
    },
  },

  // ---------- Technicians ----------
  {
    name: "list_technicians",
    description: "List all technicians with IDs, names, usernames, phones, and assigned call counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_technician_summary",
    description: "Get online, cash, total, and today's payment totals for a specific technician.",
    inputSchema: {
      type: "object",
      properties: { techId: { type: "string" } },
      required: ["techId"],
    },
  },
  {
    name: "create_technician",
    description: "Create a new technician login account.",
    inputSchema: {
      type: "object",
      properties: {
        username: { type: "string" },
        password: { type: "string" },
        name: { type: "string" },
        phone: { type: "string" },
      },
      required: ["username", "password"],
    },
  },
  {
    name: "update_technician_password",
    description: "Reset/update a technician's password.",
    inputSchema: {
      type: "object",
      properties: {
        techId: { type: "string" },
        password: { type: "string" },
      },
      required: ["techId", "password"],
    },
  },
  {
    name: "delete_technician",
    description: "Delete a technician account by ID.",
    inputSchema: {
      type: "object",
      properties: { techId: { type: "string" } },
      required: ["techId"],
    },
  },

  // ---------- Payments ----------
  {
    name: "list_payments",
    description: "List payments and aggregated cash/online/total amounts filtered by range (today, 7, 30, month, lastmonth, year, custom, all), technician, or search.",
    inputSchema: {
      type: "object",
      properties: {
        techId: { type: "string" },
        range: { type: "string", enum: ["today", "7", "30", "month", "lastmonth", "year", "custom", "all"], default: "today" },
        from: { type: "string", description: "YYYY-MM-DD (used when range=custom)" },
        to: { type: "string", description: "YYYY-MM-DD (used when range=custom)" },
        search: { type: "string" },
        limit: { type: "integer", default: 100, maximum: 500 },
      },
    },
  },
  {
    name: "list_deleted_payments",
    description: "View audit history of deleted payments.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", default: 50, maximum: 300 } },
    },
  },
  {
    name: "delete_payment",
    description: "Delete a payment (or single call inside a payment) and archive it to deleted_payments.",
    inputSchema: {
      type: "object",
      properties: {
        paymentId: { type: "string" },
        callIndex: { type: "integer", description: "Optional: remove only one call entry inside the payment" },
        callId: { type: "string", description: "Optional: remove only the entry matching this callId" },
      },
      required: ["paymentId"],
    },
  },

  // ---------- Daily WhatsApp Reports ----------
  {
    name: "get_whatsapp_report_settings",
    description: "Get daily WhatsApp report configuration, recipients (max 4), autoSend flag, sendTime, and current IST time.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "save_whatsapp_report_settings",
    description: "Update daily WhatsApp report settings and up to 4 recipient numbers.",
    inputSchema: {
      type: "object",
      properties: {
        recipients: {
          type: "array",
          items: {
            type: "object",
            properties: {
              phone: { type: "string" },
              label: { type: "string" },
              time: { type: "string", description: "HH:MM in 24h IST" },
              active: { type: "boolean" },
            },
            required: ["phone"],
          },
          maxItems: 4,
        },
        autoSend: { type: "boolean" },
        sendTime: { type: "string", description: "HH:MM in 24h IST" },
      },
      required: ["recipients", "autoSend"],
    },
  },
  {
    name: "preview_whatsapp_report",
    description: "Generate today's live WhatsApp daily report stats and message text without sending it.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "send_whatsapp_report",
    description: "Send today's daily WhatsApp report immediately either to a single phone number or to all active configured recipients.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string", description: "Specific 10-digit phone number (omit when sendToAllConfigured=true)" },
        sendToAllConfigured: { type: "boolean", default: false },
        isTest: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "list_whatsapp_report_logs",
    description: "Fetch recent daily WhatsApp report dispatch logs.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", default: 30, maximum: 200 } },
    },
  },

  // ---------- 6M / 9M / 12M / 15M Service Reminders ----------
  {
    name: "get_service_reminders",
    description: "Get Smart Service Lifecycle data (6m, 9m, 12m warning, 15m over) with exact IST cutoffs, smart detector stats, eligible customer lists, campaigns, and logs.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string" },
        statusFilter: { type: "string", enum: ["all", "pending", "sent", "failed"], default: "all" },
        fromDate: { type: "string" },
        toDate: { type: "string" },
        milestone: { type: "string", enum: ["all", "6m", "9m", "12m", "15m"], default: "all" },
      },
    },
  },
  {
    name: "save_service_reminder_settings",
    description: "Update auto-send toggles, daily sendTime (IST), and Wappbiz template names for 6m/9m/12m/15m reminders.",
    inputSchema: {
      type: "object",
      properties: {
        autoSend6m: { type: "boolean" },
        autoSend9m: { type: "boolean" },
        autoSend12m: { type: "boolean" },
        autoSend15m: { type: "boolean" },
        sendTime: { type: "string" },
        template6m: { type: "string" },
        template9m: { type: "string" },
        template12m: { type: "string" },
        template15m: { type: "string" },
      },
    },
  },
  {
    name: "send_service_reminder",
    description: "Send a single 6m / 9m / 12m / 15m Utility WhatsApp reminder template to a customer.",
    inputSchema: {
      type: "object",
      properties: {
        milestone: { type: "string", enum: ["6m", "9m", "12m", "15m"] },
        phone: { type: "string" },
        clientName: { type: "string" },
        serviceType: { type: "string", default: "Chimney Service" },
        serviceDateStr: { type: "string", default: "Recent" },
        callId: { type: "string" },
        monthsCompleted: { type: "number" },
      },
      required: ["milestone", "phone", "clientName"],
    },
  },
  {
    name: "start_bulk_reminder_campaign",
    description: "Start a background bulk WhatsApp Utility campaign for 6m, 9m, 12m, or 15m milestone customers.",
    inputSchema: {
      type: "object",
      properties: {
        milestone: { type: "string", enum: ["6m", "9m", "12m", "15m"] },
        mode: { type: "string", enum: ["unsent", "pending", "failed", "followup"], default: "unsent" },
      },
      required: ["milestone"],
    },
  },
  {
    name: "stop_bulk_reminder_campaign",
    description: "Stop a running bulk reminder campaign (or all running campaigns if milestone omitted).",
    inputSchema: {
      type: "object",
      properties: {
        milestone: { type: "string", enum: ["6m", "9m", "12m", "15m"] },
      },
    },
  },

  // ---------- Notifications & System Settings ----------
  {
    name: "send_push_notification",
    description: "Send a custom FCM push notification to all technicians or a specific technician.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", enum: ["all", "specific"], default: "all" },
        techId: { type: "string", description: "Required when target=specific" },
        title: { type: "string" },
        body: { type: "string" },
        url: { type: "string", default: "/tech/calls" },
      },
      required: ["title", "body"],
    },
  },
  {
    name: "get_system_settings",
    description: "Get general CRM system settings (e.g. allowDirectMarkPaid).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "update_system_settings",
    description: "Update general CRM system settings.",
    inputSchema: {
      type: "object",
      properties: {
        allowDirectMarkPaid: { type: "boolean" },
      },
      required: ["allowDirectMarkPaid"],
    },
  },

  // ---------- Raw Safe Database Access (Full Read/Analytics) ----------
  {
    name: "list_collections",
    description: "List all accessible MongoDB collections in the CRM database.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "count_collection",
    description: "Count documents in any CRM collection with an optional MongoDB filter object.",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        filter: { type: "object", default: {} },
      },
      required: ["collection"],
    },
  },
  {
    name: "query_collection",
    description: "Run a read-only MongoDB find query on any CRM collection (auth/oauth secret collections are excluded).",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        filter: { type: "object", default: {} },
        sort: { type: "object", default: { createdAt: -1 } },
        projection: { type: "object" },
        limit: { type: "integer", default: 25, maximum: 200 },
        skip: { type: "integer", default: 0 },
      },
      required: ["collection"],
    },
  },
  {
    name: "aggregate_collection",
    description: "Run a read-only MongoDB aggregation pipeline on any CRM collection (auth/oauth secret collections and $out/$merge stages are disallowed).",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string" },
        pipeline: { type: "array", items: { type: "object" } },
      },
      required: ["collection", "pipeline"],
    },
  },
];

export async function executeMcpTool(name, args = {}, user = { username: "admin" }) {
  const db = await getDb();

  switch (name) {
    case "get_dashboard_summary": {
      const [
        techs,
        forms,
        calls,
        pendingCalls,
        closedCalls,
        canceledCalls,
        chimneyCalls,
        tksCalls,
        paymentsAgg,
      ] = await Promise.all([
        db.collection("technicians").countDocuments(),
        db.collection("service_forms").countDocuments(),
        db.collection("forwarded_calls").countDocuments(),
        db.collection("forwarded_calls").countDocuments({ status: "Pending" }),
        db.collection("forwarded_calls").countDocuments({ status: { $in: ["Closed", "Completed"] } }),
        db.collection("forwarded_calls").countDocuments({ status: { $in: ["Canceled", "Cancelled"] } }),
        db.collection("forwarded_calls").countDocuments({ chooseCall: { $regex: /^CHIMNEY[_\s]?SOLUTIONS$/i } }),
        db.collection("forwarded_calls").countDocuments({ chooseCall: { $regex: /^TKS$/i } }),
        db.collection("payments").aggregate([
          {
            $group: {
              _id: null,
              total: { $sum: { $add: [{ $ifNull: ["$onlineAmount", 0] }, { $ifNull: ["$cashAmount", 0] }] } },
              online: { $sum: { $ifNull: ["$onlineAmount", 0] } },
              cash: { $sum: { $ifNull: ["$cashAmount", 0] } },
            },
          },
        ]).toArray(),
      ]);

      return {
        techs,
        forms,
        calls: {
          total: calls,
          pending: pendingCalls,
          closed: closedCalls,
          canceled: canceledCalls,
          chimneySolutions: chimneyCalls,
          tks: tksCalls,
        },
        payments: {
          total: paymentsAgg[0]?.total || 0,
          online: paymentsAgg[0]?.online || 0,
          cash: paymentsAgg[0]?.cash || 0,
        },
        serverIST: getISTDateInfo(),
      };
    }

    case "get_backup_stats": {
      const [callsCount, paymentsCount, formsCount, techsCount, whatsappLogsCount, reminderLogsCount] =
        await Promise.all([
          db.collection("forwarded_calls").countDocuments(),
          db.collection("payments").countDocuments(),
          db.collection("service_forms").countDocuments(),
          db.collection("technicians").countDocuments(),
          db.collection("whatsapp_report_logs").countDocuments(),
          db.collection("service_reminder_logs").countDocuments(),
        ]);
      return {
        forwarded_calls: callsCount,
        payments: paymentsCount,
        service_forms: formsCount,
        technicians: techsCount,
        whatsapp_report_logs: whatsappLogsCount,
        service_reminder_logs: reminderLogsCount,
        totalRecords: callsCount + paymentsCount + formsCount + techsCount + whatsappLogsCount + reminderLogsCount,
      };
    }

    case "list_calls": {
      const { q = "", status = "", company = "", techId = "", dateFrom = "", dateTo = "", page = 1, limit = 25 } = args;
      const baseMatch = {};
      if (q) {
        const rx = new RegExp(escapeRegex(q), "i");
        baseMatch.$or = [{ clientName: rx }, { phone: rx }, { address: rx }, { techName: rx }];
      }
      if (status) baseMatch.status = status;
      if (techId) {
        const conds = [{ techId: String(techId) }, { techName: new RegExp(`^${escapeRegex(techId)}$`, "i") }];
        if (ObjectId.isValid(techId)) conds.push({ techId: new ObjectId(techId) });
        baseMatch.$and = [...(baseMatch.$and || []), { $or: conds }];
      }
      if (dateFrom || dateTo) {
        baseMatch.createdAt = {};
        if (dateFrom) baseMatch.createdAt.$gte = new Date(`${dateFrom}T00:00:00+05:30`);
        if (dateTo) baseMatch.createdAt.$lte = new Date(`${dateTo}T23:59:59.999+05:30`);
      }

      const chimneyRegex = /^CHIMNEY[_\s]?SOLUTIONS$/i;
      const tksRegex = /^TKS$/i;
      const match = { ...baseMatch };
      if (company === "CHIMNEY_SOLUTIONS") match.chooseCall = { $regex: chimneyRegex };
      else if (company === "TKS") match.chooseCall = { $regex: tksRegex };

      const lim = Math.min(Math.max(Number(limit) || 25, 1), 200);
      const pg = Math.max(Number(page) || 1, 1);
      const skip = (pg - 1) * lim;
      const coll = db.collection("forwarded_calls");

      const [total, allCount, chimneyCount, tksCount, items] = await Promise.all([
        coll.countDocuments(match),
        coll.countDocuments(baseMatch),
        coll.countDocuments({ ...baseMatch, chooseCall: { $regex: chimneyRegex } }),
        coll.countDocuments({ ...baseMatch, chooseCall: { $regex: tksRegex } }),
        coll.find(match).sort({ createdAt: -1 }).skip(skip).limit(lim).toArray(),
      ]);

      return {
        total,
        page: pg,
        limit: lim,
        hasMore: pg * lim < total,
        companyCounts: { all: allCount, chimney: chimneyCount, tks: tksCount },
        items: items.map(serializeDoc),
      };
    }

    case "get_call": {
      const { callId } = args;
      const or = [{ _id: String(callId) }];
      if (ObjectId.isValid(callId)) or.unshift({ _id: new ObjectId(callId) });
      const call = await db.collection("forwarded_calls").findOne({ $or: or });
      if (!call) throw new Error("Call not found");
      return serializeDoc(call);
    }

    case "assign_new_call": {
      const { clientName, phone, address, techId, chooseCall = "CHIMNEY_SOLUTIONS", type = "Service", price = 0, timeZone = "", notes = "" } = args;
      const techOr = [{ username: String(techId) }, { _id: String(techId) }];
      if (ObjectId.isValid(techId)) techOr.unshift({ _id: new ObjectId(techId) });
      const tech = await db.collection("technicians").findOne({ $or: techOr });
      if (!tech) throw new Error(`Technician not found: ${techId}`);

      const cleanPhone = String(phone).trim();
      const normalizedPhone = cleanPhone.startsWith("+91") ? cleanPhone : "+91" + cleanPhone.replace(/^0+/, "");

      const insertDoc = {
        clientName: String(clientName).trim(),
        phone: normalizedPhone,
        address: String(address).trim(),
        price: Number(price) || 0,
        type: String(type || "Service").trim(),
        timeZone: String(timeZone || ""),
        notes: String(notes || ""),
        techId: tech._id,
        techName: tech.username || tech.name || "Technician",
        status: "Pending",
        chooseCall,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const res = await db.collection("forwarded_calls").insertOne(insertDoc);
      const insertedId = res.insertedId.toString();

      await db.collection("technicians").updateOne({ _id: tech._id }, { $addToSet: { assignedCalls: insertedId } }).catch(() => {});
      await invalidateAllCaches();

      syncFirestoreCall(insertedId, {
        ...insertDoc,
        _id: insertedId,
        techId: String(tech._id),
        techName: tech.name || tech.username || "Technician",
      }).catch(() => {});

      let whatsappResult = null;
      if (chooseCall === "CHIMNEY_SOLUTIONS") {
        whatsappResult = await sendRegistrationWhatsApp(normalizedPhone, clientName, insertDoc.type);
      }

      // Send FCM notification to technician
      let notifiedDevices = 0;
      try {
        const tokenDocs = await db.collection("fcm_tokens").find({
          $or: [
            { userId: { $in: [String(tech._id), tech.username, tech.name].filter(Boolean) } },
            { username: tech.username },
          ],
        }).toArray();
        const tokens = Array.from(new Set(tokenDocs.map((d) => d.token).filter(Boolean)));
        for (const t of tokens) {
          const ok = await sendNotification(
            t,
            `New Call Assigned: ${insertDoc.clientName}`,
            `${insertDoc.type} • ${insertDoc.address}`,
            { type: "new_call", callId: insertedId, url: "/tech/calls" },
            "/tech/calls"
          ).catch(() => false);
          if (ok) notifiedDevices += 1;
        }
      } catch {}

      return {
        ok: true,
        id: insertedId,
        techName: insertDoc.techName,
        chooseCall,
        whatsappResult,
        notifiedDevices,
      };
    }

    case "update_call": {
      const { callId, ...fields } = args;
      const or = [{ _id: String(callId) }];
      if (ObjectId.isValid(callId)) or.unshift({ _id: new ObjectId(callId) });
      const existing = await db.collection("forwarded_calls").findOne({ $or: or });
      if (!existing) throw new Error("Call not found");

      const updateDoc = { updatedAt: new Date() };
      for (const k of ["clientName", "phone", "address", "notes", "type", "timeZone", "chooseCall"]) {
        if (fields[k] !== undefined) updateDoc[k] = String(fields[k]).trim();
      }
      if (fields.price !== undefined) updateDoc.price = Number(fields.price) || 0;
      if (fields.status !== undefined) {
        updateDoc.status = String(fields.status).trim();
        if (updateDoc.status === "Closed" || updateDoc.status === "Completed") {
          updateDoc.closedAt = new Date();
          updateDoc.closedByName = user?.username || "admin";
        }
      }
      if (fields.techId && String(fields.techId) !== String(existing.techId)) {
        const techOr = [{ _id: String(fields.techId) }, { username: String(fields.techId) }];
        if (ObjectId.isValid(fields.techId)) techOr.unshift({ _id: new ObjectId(fields.techId) });
        const newTech = await db.collection("technicians").findOne({ $or: techOr });
        if (!newTech) throw new Error("New technician not found");
        updateDoc.techId = newTech._id;
        updateDoc.techName = newTech.username || newTech.name || "Technician";
        if (existing.techId) {
          await db.collection("technicians").updateOne({ _id: existing.techId }, { $pull: { assignedCalls: existing._id.toString() } }).catch(() => {});
        }
        await db.collection("technicians").updateOne({ _id: newTech._id }, { $addToSet: { assignedCalls: existing._id.toString() } }).catch(() => {});
      }

      await db.collection("forwarded_calls").updateOne({ _id: existing._id }, { $set: updateDoc });
      syncFirestoreCall(existing._id, { ...existing, ...updateDoc, _id: existing._id.toString() }).catch(() => {});
      await invalidateAllCaches();

      return { ok: true, id: existing._id.toString(), updated: serializeDoc(updateDoc) };
    }

    case "reassign_call_technician": {
      const { callId, newTech } = args;
      return executeMcpTool("update_call", { callId, techId: newTech }, user);
    }

    case "delete_call": {
      const { callId } = args;
      const or = [{ _id: String(callId) }];
      if (ObjectId.isValid(callId)) or.unshift({ _id: new ObjectId(callId) });
      const call = await db.collection("forwarded_calls").findOne({ $or: or });
      if (!call) throw new Error("Call not found");

      await db.collection("forwarded_calls").deleteOne({ _id: call._id });
      await db.collection("technicians").updateMany(
        {},
        { $pull: { assignedCalls: { $in: [String(callId), call._id, call._id.toString()] } } }
      ).catch(() => {});
      await db.collection("notifications").deleteMany({
        $or: [
          { callId: String(callId) },
          { callId: call._id.toString() },
          { "data.forwardedCallId": call._id.toString() },
        ],
      }).catch(() => {});
      syncFirestoreCall(call._id, {}, "delete").catch(() => {});
      await invalidateAllCaches();

      return { ok: true, deletedId: call._id.toString() };
    }

    case "search_customers": {
      const { query, limit = 30 } = args;
      const rx = new RegExp(escapeRegex(query), "i");
      const lim = Math.min(Math.max(Number(limit) || 30, 1), 100);
      const [calls, forms] = await Promise.all([
        db.collection("forwarded_calls").find({ $or: [{ clientName: rx }, { phone: rx }, { address: rx }] }).sort({ createdAt: -1 }).limit(lim).toArray(),
        db.collection("service_forms").find({ $or: [{ clientName: rx }, { phone: rx }, { address: rx }] }).sort({ createdAt: -1 }).limit(lim).toArray(),
      ]);
      return {
        calls: calls.map(serializeDoc),
        serviceForms: forms.map(serializeDoc),
      };
    }

    case "list_service_forms": {
      const { q = "", status = "", tech = "", dateFrom = "", dateTo = "", page = 1, limit = 25 } = args;
      const match = {};
      if (q) {
        const rx = new RegExp(escapeRegex(q), "i");
        match.$or = [{ clientName: rx }, { phone: rx }, { address: rx }];
      }
      if (status) match.status = status;
      if (tech) match.techUsername = tech;
      if (dateFrom || dateTo) {
        match.createdAt = {};
        if (dateFrom) match.createdAt.$gte = new Date(`${dateFrom}T00:00:00+05:30`);
        if (dateTo) match.createdAt.$lte = new Date(`${dateTo}T23:59:59.999+05:30`);
      }
      const lim = Math.min(Math.max(Number(limit) || 25, 1), 200);
      const pg = Math.max(Number(page) || 1, 1);
      const [items, total] = await Promise.all([
        db.collection("service_forms").find(match).sort({ createdAt: -1 }).skip((pg - 1) * lim).limit(lim).toArray(),
        db.collection("service_forms").countDocuments(match),
      ]);
      return { total, page: pg, limit: lim, items: items.map(serializeDoc) };
    }

    case "get_customer_payments": {
      const { search = "" } = args;
      const match = {};
      if (search) {
        const rx = new RegExp(escapeRegex(search), "i");
        const digits = String(search).replace(/\D/g, "");
        match.$or = [{ "calls.clientName": rx }, { "calls.phone": rx }];
        if (digits) match.$or.push({ "calls.phone": new RegExp(digits, "i") });
      }
      const payments = await db.collection("payments").find(match).sort({ createdAt: -1 }).limit(100).toArray();
      return { count: payments.length, payments: payments.map(serializeDoc) };
    }

    case "list_technicians": {
      const techs = await db.collection("technicians").find({}).sort({ createdAt: -1 }).toArray();
      return {
        count: techs.length,
        technicians: techs.map((t) => ({
          id: t._id.toString(),
          username: t.username,
          name: t.name || t.username,
          phone: t.phone || "",
          assignedCallsCount: Array.isArray(t.assignedCalls) ? t.assignedCalls.length : 0,
          createdAt: t.createdAt,
        })),
      };
    }

    case "get_technician_summary": {
      const { techId } = args;
      const techIds = [String(techId)];
      if (ObjectId.isValid(techId)) techIds.push(new ObjectId(techId));
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const [agg, todayAgg] = await Promise.all([
        db.collection("payments").aggregate([
          { $match: { techId: { $in: techIds } } },
          {
            $group: {
              _id: null,
              online: { $sum: { $ifNull: ["$onlineAmount", 0] } },
              cash: { $sum: { $ifNull: ["$cashAmount", 0] } },
              total: { $sum: { $add: [{ $ifNull: ["$onlineAmount", 0] }, { $ifNull: ["$cashAmount", 0] }] } },
            },
          },
        ]).toArray(),
        db.collection("payments").aggregate([
          { $match: { techId: { $in: techIds }, createdAt: { $gte: todayStart } } },
          { $group: { _id: null, total: { $sum: { $add: [{ $ifNull: ["$onlineAmount", 0] }, { $ifNull: ["$cashAmount", 0] }] } } } },
        ]).toArray(),
      ]);
      return {
        techId,
        online: agg[0]?.online || 0,
        cash: agg[0]?.cash || 0,
        total: agg[0]?.total || 0,
        today: todayAgg[0]?.total || 0,
      };
    }

    case "create_technician": {
      const { username, password, name = "", phone = "" } = args;
      const cleanUsername = String(username).trim();
      const exists = await db.collection("technicians").findOne({ username: cleanUsername });
      if (exists) throw new Error("Technician username already exists");
      const passwordHash = await bcrypt.hash(String(password).trim(), 10);
      const r = await db.collection("technicians").insertOne({
        username: cleanUsername,
        name: String(name || cleanUsername).trim(),
        phone: String(phone || "").trim(),
        passwordHash,
        plainPassword: String(password).trim(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await invalidateAllCaches();
      return { ok: true, id: r.insertedId.toString(), username: cleanUsername };
    }

    case "update_technician_password": {
      const { techId, password } = args;
      const cleanPassword = String(password).trim();
      if (cleanPassword.length < 3) throw new Error("Password must be at least 3 characters");
      const query = ObjectId.isValid(techId) ? { _id: new ObjectId(techId) } : { username: String(techId) };
      const passwordHash = await bcrypt.hash(cleanPassword, 10);
      const res = await db.collection("technicians").updateOne(query, {
        $set: { passwordHash, plainPassword: cleanPassword, password: cleanPassword, updatedAt: new Date() },
      });
      if (res.matchedCount === 0) throw new Error("Technician not found");
      await invalidateAllCaches();
      return { ok: true, message: "Password updated" };
    }

    case "delete_technician": {
      const { techId } = args;
      if (!ObjectId.isValid(techId)) throw new Error("Invalid technician ID");
      const res = await db.collection("technicians").deleteOne({ _id: new ObjectId(techId) });
      await invalidateAllCaches();
      return { ok: true, deletedCount: res.deletedCount };
    }

    case "list_payments": {
      const { techId = "", range = "today", from = "", to = "", search = "", limit = 100 } = args;
      const match = {};
      if (techId && ObjectId.isValid(techId)) match.techId = new ObjectId(techId);
      const trimmedSearch = String(search || "").trim();
      if (trimmedSearch) {
        const escaped = escapeRegex(trimmedSearch);
        const digitsOnly = trimmedSearch.replace(/\D/g, "");
        match.$or = [
          { "calls.clientName": { $regex: escaped, $options: "i" } },
          { "calls.phone": { $regex: escaped, $options: "i" } },
          { receiver: { $regex: escaped, $options: "i" } },
          { techUsername: { $regex: escaped, $options: "i" } },
        ];
        if (digitsOnly) match.$or.push({ "calls.phone": { $regex: digitsOnly, $options: "i" } });
      } else if (range !== "all") {
        const now = new Date();
        if (range === "today") {
          const start = new Date();
          start.setHours(0, 0, 0, 0);
          match.createdAt = { $gte: start };
        } else if (range === "7") {
          match.createdAt = { $gte: new Date(now.getTime() - 7 * 24 * 3600 * 1000) };
        } else if (range === "30") {
          match.createdAt = { $gte: new Date(now.getTime() - 30 * 24 * 3600 * 1000) };
        } else if (range === "month") {
          match.createdAt = { $gte: new Date(now.getFullYear(), now.getMonth(), 1) };
        } else if (range === "lastmonth") {
          match.createdAt = {
            $gte: new Date(now.getFullYear(), now.getMonth() - 1, 1),
            $lte: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59),
          };
        } else if (range === "year") {
          match.createdAt = { $gte: new Date(now.getFullYear(), 0, 1) };
        } else if (range === "custom" && (from || to)) {
          match.createdAt = {};
          if (from) match.createdAt.$gte = new Date(`${from}T00:00:00`);
          if (to) match.createdAt.$lte = new Date(`${to}T23:59:59`);
        }
      }

      const items = await db
        .collection("payments")
        .find(match)
        .sort({ createdAt: -1 })
        .limit(Math.min(Math.max(Number(limit) || 100, 1), 500))
        .toArray();

      const totals = items.reduce(
        (acc, p) => {
          acc.online += Number(p.onlineAmount || 0);
          acc.cash += Number(p.cashAmount || 0);
          return acc;
        },
        { online: 0, cash: 0 }
      );
      totals.total = totals.online + totals.cash;

      return { count: items.length, totals, items: items.map(serializeDoc) };
    }

    case "list_deleted_payments": {
      const items = await db
        .collection("deleted_payments")
        .find({})
        .sort({ deletedAt: -1 })
        .limit(Math.min(Math.max(Number(args.limit) || 50, 1), 300))
        .toArray();
      return { count: items.length, items: items.map(serializeDoc) };
    }

    case "delete_payment": {
      const { paymentId, callIndex, callId } = args;
      if (!ObjectId.isValid(paymentId)) throw new Error("Invalid paymentId");
      const paymentsCol = db.collection("payments");
      const payment = await paymentsCol.findOne({ _id: new ObjectId(paymentId) });
      if (!payment) throw new Error("Payment not found");

      if (callIndex !== undefined || callId !== undefined) {
        const calls = Array.isArray(payment.calls) ? payment.calls : [];
        const idx = callIndex !== undefined ? Number(callIndex) : calls.findIndex((c) => String(c.callId) === String(callId));
        if (idx < 0 || idx >= calls.length) throw new Error("Target call not found in payment");
        const removed = calls[idx];
        const remaining = calls.filter((_, i) => i !== idx);
        await db.collection("deleted_payments").insertOne({
          originalPaymentId: payment._id.toString(),
          removedCall: removed,
          deletedBy: user?.username || "admin",
          deletedAt: new Date(),
        });
        if (remaining.length === 0) {
          await paymentsCol.deleteOne({ _id: payment._id });
        } else {
          const onlineAmount = remaining.reduce((s, c) => s + Number(c.onlineAmount || 0), 0);
          const cashAmount = remaining.reduce((s, c) => s + Number(c.cashAmount || 0), 0);
          await paymentsCol.updateOne(
            { _id: payment._id },
            { $set: { calls: remaining, onlineAmount, cashAmount, callsCount: remaining.length, updatedAt: new Date() } }
          );
        }
      } else {
        await db.collection("deleted_payments").insertOne({
          ...payment,
          _id: undefined,
          originalPaymentId: payment._id.toString(),
          deletedBy: user?.username || "admin",
          deletedAt: new Date(),
        });
        await paymentsCol.deleteOne({ _id: payment._id });
      }
      await invalidateAllCaches();
      return { ok: true, paymentId };
    }

    case "get_whatsapp_report_settings": {
      const settings = await db.collection("whatsapp_report_settings").findOne({ key: "daily_8pm_report" });
      return { serverIST: getISTDateInfo(), settings: serializeDoc(settings) };
    }

    case "save_whatsapp_report_settings": {
      const { recipients, autoSend, sendTime } = args;
      if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 4) {
        throw new Error("Provide between 1 and 4 recipients");
      }
      const cleaned = recipients.map((r, i) => ({
        phone: String(r.phone || "").replace(/[^0-9]/g, ""),
        label: String(r.label || `Recipient ${i + 1}`).slice(0, 30),
        time: r.time || sendTime || "22:00",
        active: r.active !== false,
      })).filter((r) => r.phone.length >= 10);
      if (cleaned.length === 0) throw new Error("No valid 10-digit phone numbers provided");

      const updateDoc = {
        senderPhone: "8700994288",
        recipients: cleaned,
        recipientPhones: cleaned.map((r) => r.phone),
        autoSend: Boolean(autoSend),
        sendTime: sendTime || "22:00",
        updatedAt: new Date(),
        updatedBy: user?.username || "admin",
      };
      await db.collection("whatsapp_report_settings").updateOne(
        { key: "daily_8pm_report" },
        { $set: updateDoc },
        { upsert: true }
      );
      return { ok: true, settings: updateDoc };
    }

    case "preview_whatsapp_report": {
      const { stats, formattedMessage } = await getDailyReportStats(db);
      return { stats, formattedMessage, serverIST: getISTDateInfo() };
    }

    case "send_whatsapp_report": {
      const { phone, sendToAllConfigured = false, isTest = false } = args;
      const { stats, formattedMessage } = await getDailyReportStats(db);
      let targets = [];
      if (sendToAllConfigured) {
        const settings = await db.collection("whatsapp_report_settings").findOne({ key: "daily_8pm_report" });
        targets = (settings?.recipients || [])
          .slice(0, 4)
          .filter((r) => r && (typeof r === "string" || r.active !== false))
          .map((r, i) => ({
            phone: String(typeof r === "object" ? r.phone : r).replace(/[^0-9]/g, ""),
            label: typeof r === "object" ? r.label || `Recipient ${i + 1}` : `Recipient ${i + 1}`,
          }))
          .filter((r) => r.phone.length >= 10);
      } else if (phone) {
        const clean = String(phone).replace(/[^0-9]/g, "");
        if (clean.length < 10) throw new Error("Invalid phone number");
        targets = [{ phone: clean, label: "MCP Recipient" }];
      } else {
        throw new Error("Provide phone or set sendToAllConfigured=true");
      }

      const results = [];
      for (const rec of targets) {
        const res = await sendWhatsAppMessageDirect(rec.phone, formattedMessage, stats);
        await db.collection("whatsapp_report_logs").insertOne({
          phone: rec.phone,
          label: rec.label,
          status: res.success ? "sent" : "failed",
          error: res.error || null,
          apiResult: res.result || null,
          message: formattedMessage,
          stats,
          dateFormatted: stats.dateFormatted,
          type: isTest ? "test" : sendToAllConfigured ? "manual_broadcast_4" : "mcp_manual",
          triggeredBy: `mcp:${user?.username || "admin"}`,
          createdAt: new Date(),
        });
        results.push({ phone: rec.phone, label: rec.label, success: res.success, error: res.error || null });
      }
      return { ok: true, results, stats };
    }

    case "list_whatsapp_report_logs": {
      const logs = await db
        .collection("whatsapp_report_logs")
        .find({})
        .sort({ createdAt: -1 })
        .limit(Math.min(Math.max(Number(args.limit) || 30, 1), 200))
        .toArray();
      return { count: logs.length, logs: logs.map(serializeDoc) };
    }

    case "get_service_reminders": {
      const [settings, eligible, campaigns, logs] = await Promise.all([
        getReminderSettings(db),
        getEligibleReminderCustomers(db, {
          search: args.search || "",
          statusFilter: args.statusFilter || "all",
          fromDate: args.fromDate || "",
          toDate: args.toDate || "",
          milestone: args.milestone || "all",
        }),
        db.collection("service_reminder_campaigns").find({}).sort({ startedAt: -1 }).limit(10).toArray(),
        db.collection("service_reminder_logs").find({}).sort({ createdAt: -1 }).limit(50).toArray(),
      ]);
      return {
        serverIST: getISTDateInfo(),
        settings,
        cutoffs: eligible.cutoffs,
        smartDetector: eligible.smartDetector,
        summary: {
          stats6m: eligible.stats6m,
          stats9m: eligible.stats9m,
          stats12m: eligible.stats12m,
          stats15m: eligible.stats15m,
        },
        lists: {
          "6m": eligible.list6m.slice(0, 100),
          "9m": eligible.list9m.slice(0, 100),
          "12m": eligible.list12m.slice(0, 100),
          "15m": eligible.list15m.slice(0, 100),
        },
        campaigns: campaigns.map(serializeDoc),
        recentLogs: logs.map(serializeDoc),
      };
    }

    case "save_service_reminder_settings": {
      const current = await getReminderSettings(db);
      const updateDoc = {
        key: "service_reminders_config",
        autoSend6m: args.autoSend6m !== undefined ? Boolean(args.autoSend6m) : current.autoSend6m,
        autoSend9m: args.autoSend9m !== undefined ? Boolean(args.autoSend9m) : current.autoSend9m,
        autoSend12m: args.autoSend12m !== undefined ? Boolean(args.autoSend12m) : current.autoSend12m,
        autoSend15m: args.autoSend15m !== undefined ? Boolean(args.autoSend15m) : current.autoSend15m,
        sendTime: args.sendTime && /^\d{2}:\d{2}$/.test(args.sendTime) ? args.sendTime : current.sendTime,
        template6m: args.template6m || current.template6m,
        template9m: args.template9m || current.template9m,
        template12m: args.template12m || current.template12m,
        template15m: args.template15m || current.template15m,
        updatedAt: new Date(),
        updatedBy: `mcp:${user?.username || "admin"}`,
      };
      await db.collection("whatsapp_report_settings").updateOne(
        { key: "service_reminders_config" },
        { $set: updateDoc },
        { upsert: true }
      );
      return { ok: true, settings: updateDoc };
    }

    case "send_service_reminder": {
      const { milestone, phone, clientName, serviceType = "Chimney Service", serviceDateStr = "Recent", callId = null, monthsCompleted = 6 } = args;
      if (!MILESTONES.includes(milestone)) throw new Error("Invalid milestone");
      const phone10 = normalizePhone10(phone);
      if (phone10.length < 10) throw new Error("Valid 10-digit phone required");
      const settings = await getReminderSettings(db);
      const templateName = settings[`template${milestone}`] || `service_reminder_${milestone}`;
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
        dateFormatted: getISTDateInfo().dateFormatted,
        type: "mcp_single",
        triggeredBy: `mcp:${user?.username || "admin"}`,
        createdAt: new Date(),
      });
      return dispatchRes;
    }

    case "start_bulk_reminder_campaign": {
      return await startBulkReminderCampaign({
        milestone: args.milestone,
        mode: args.mode || "unsent",
        triggeredBy: `mcp:${user?.username || "admin"}`,
      });
    }

    case "stop_bulk_reminder_campaign": {
      return await stopBulkReminderCampaign(args.milestone || null);
    }

    case "send_push_notification": {
      const { target = "all", techId = "", title, body, url = "/tech/calls" } = args;
      let query = { $or: [{ role: "technician" }, { role: { $exists: false } }] };
      let targetDescription = "all technicians";
      if (target === "specific" && techId) {
        const candidates = [String(techId)];
        if (ObjectId.isValid(techId)) candidates.push(new ObjectId(techId));
        const techDoc = await db.collection("technicians").findOne({
          $or: [{ _id: ObjectId.isValid(techId) ? new ObjectId(techId) : null }, { username: String(techId) }].filter(Boolean),
        });
        if (techDoc) {
          candidates.push(techDoc.username);
          targetDescription = techDoc.username || "technician";
        }
        query = {
          $or: [
            { userId: { $in: candidates.map(String) } },
            { username: techDoc?.username || String(techId) },
          ],
        };
      }
      const tokenDocs = await db.collection("fcm_tokens").find(query).toArray();
      const tokens = Array.from(new Set(tokenDocs.map((d) => d.token).filter(Boolean)));
      let sent = 0;
      let failed = 0;
      for (const token of tokens) {
        const ok = await sendNotification(token, title, body, { type: "custom_admin_broadcast", url }, url).catch(() => false);
        if (ok) sent += 1;
        else failed += 1;
      }
      await db.collection("notifications").insertOne({
        to: target === "specific" ? targetDescription : "all_technicians",
        target,
        techId: techId || null,
        title,
        message: body,
        url,
        sentBy: `mcp:${user?.username || "admin"}`,
        successCount: sent,
        failureCount: failed,
        createdAt: new Date(),
      }).catch(() => {});
      return { ok: true, sent, failed, totalTokens: tokens.length };
    }

    case "get_system_settings": {
      const doc = await db.collection("system_settings").findOne({ key: "general_settings" });
      return { allowDirectMarkPaid: Boolean(doc?.allowDirectMarkPaid) };
    }

    case "update_system_settings": {
      const allowDirectMarkPaid = Boolean(args.allowDirectMarkPaid);
      await db.collection("system_settings").updateOne(
        { key: "general_settings" },
        { $set: { allowDirectMarkPaid, updatedAt: new Date(), updatedBy: `mcp:${user?.username || "admin"}` } },
        { upsert: true }
      );
      await delPattern("settings:*").catch(() => {});
      return { ok: true, allowDirectMarkPaid };
    }

    case "list_collections": {
      const cols = await db.listCollections().toArray();
      return {
        collections: cols.map((c) => c.name).filter((n) => !BLOCKED_RAW_COLLECTIONS.has(n)).sort(),
      };
    }

    case "count_collection": {
      const col = String(args.collection || "").trim();
      if (!col || BLOCKED_RAW_COLLECTIONS.has(col)) throw new Error("Collection not accessible");
      const count = await db.collection(col).countDocuments(coerceObjectIds(args.filter || {}));
      return { collection: col, count };
    }

    case "query_collection": {
      const col = String(args.collection || "").trim();
      if (!col || BLOCKED_RAW_COLLECTIONS.has(col)) throw new Error("Collection not accessible");
      const lim = Math.min(Math.max(Number(args.limit) || 25, 1), 200);
      const skip = Math.max(Number(args.skip) || 0, 0);
      const cursor = db
        .collection(col)
        .find(coerceObjectIds(args.filter || {}), args.projection ? { projection: args.projection } : undefined)
        .sort(args.sort || { createdAt: -1 })
        .skip(skip)
        .limit(lim);
      const docs = await cursor.toArray();
      return { collection: col, count: docs.length, items: docs.map(serializeDoc) };
    }

    case "aggregate_collection": {
      const col = String(args.collection || "").trim();
      if (!col || BLOCKED_RAW_COLLECTIONS.has(col)) throw new Error("Collection not accessible");
      const pipeline = Array.isArray(args.pipeline) ? args.pipeline : [];
      for (const stage of pipeline) {
        if (stage && (stage.$out !== undefined || stage.$merge !== undefined)) {
          throw new Error("Write stages ($out / $merge) are not allowed in read-only aggregate_collection");
        }
      }
      const docs = await db.collection(col).aggregate(coerceObjectIds(pipeline)).toArray();
      return { collection: col, count: docs.length, items: docs.map(serializeDoc) };
    }

    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}
