"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Header from "../../components/Header";
import toast from "react-hot-toast";
import {
  FaWhatsapp,
  FaPaperPlane,
  FaCopy,
  FaCheck,
  FaSyncAlt,
  FaSearch,
  FaCheckCircle,
  FaTimesCircle,
  FaHourglassHalf,
  FaCalendarAlt,
  FaTools,
  FaPhoneAlt,
  FaCog,
  FaFileAlt,
  FaStopCircle,
  FaRedo,
  FaUsers,
  FaShieldAlt,
} from "react-icons/fa";

const UTILITY_TEMPLATES = {
  "6m": `नमस्ते {{name}} जी,

आपकी {{items}} की पिछली सर्विस ({{orderId}}) को 6 महीने पूरे हो चुके हैं। मेंटेनेंस रिकॉर्ड के अनुसार 6 महीने में चिमनी की बेसिक क्लीनिंग सही रहती है ताकि आगे कोई दिक्कत न आए। अपने सर्विस स्टेटस के लिए इसी नंबर पर YES या NO लिखकर कन्फर्म करें।

धन्यवाद,
Chimney Solutions`,
  "9m": `नमस्ते {{name}} जी,

आपकी {{items}} की पिछली सर्विस ({{orderId}}) को 9 महीने पूरे हो चुके हैं।

आगे कोई परेशानी न आए और चिमनी ठीक से काम करे, इसके लिए 9 महीने में क्लीनिंग व सर्विस जांच करवाना सही रहता है। करवाने के लिए इसी नंबर पर YES या NO लिखकर कन्फर्म करें।

धन्यवाद,
Chimney Solutions`,
  "12m": `नमस्ते {{name}} जी,

महत्वपूर्ण सूचना: आपकी {{items}} की पिछली सर्विस ({{orderId}}) को 12 महीने (1 साल) पूरे हो चुके हैं।

लंबे समय तक क्लीनिंग न होने पर चिमनी में ग्रीस और तेल जमा होने से मोटर और सक्शन पर असर पड़ सकता है। आगे किसी खराबी से बचने के लिए सर्विस करवाना सही रहता है। कृपया इसी नंबर पर YES या NO लिखकर कन्फर्म करें।

धन्यवाद,
Chimney Solutions`,
  "15m": `नमस्ते {{name}} जी,

अंतिम सूचना: आपकी {{items}} की पिछली सर्विस ({{orderId}}) को 15 महीने पूरे हो चुके हैं और आपका नियमित सर्विस समय समाप्त (Over) हो चुका है।

15 महीने से अधिक बिना सर्विस के उपयोग करने पर चिमनी के खराब होने या सुरक्षा संबंधी दिक्कत आने की संभावना रहती है। अपनी सर्विस स्थिति के लिए इसी नंबर पर YES या NO लिखकर कन्फर्म करें।

धन्यवाद,
Chimney Solutions`,
};

const MILESTONE_META = [
  {
    key: "6m",
    badge: "6 Months",
    title: "6M Basic Cleaning",
    cutoffKey: "cutoff6mFormatted",
    tplKey: "template6m",
    autoKey: "autoSend6m",
    border: "border-emerald-200",
    pill: "bg-emerald-100 text-emerald-800",
    num: "text-emerald-700",
    bar: "bg-emerald-500",
    btn: "bg-emerald-600 hover:bg-emerald-700",
    tabActive: "bg-emerald-600 text-white shadow-sm",
  },
  {
    key: "9m",
    badge: "9 Months",
    title: "9M Service Due",
    cutoffKey: "cutoff9mFormatted",
    tplKey: "template9m",
    autoKey: "autoSend9m",
    border: "border-indigo-200",
    pill: "bg-indigo-100 text-indigo-800",
    num: "text-indigo-700",
    bar: "bg-indigo-500",
    btn: "bg-indigo-600 hover:bg-indigo-700",
    tabActive: "bg-indigo-600 text-white shadow-sm",
  },
  {
    key: "12m",
    badge: "12M Warning",
    title: "12M Warning Alert",
    cutoffKey: "cutoff12mFormatted",
    tplKey: "template12m",
    autoKey: "autoSend12m",
    border: "border-amber-300",
    pill: "bg-amber-100 text-amber-900",
    num: "text-amber-700",
    bar: "bg-amber-500",
    btn: "bg-amber-600 hover:bg-amber-700",
    tabActive: "bg-amber-600 text-white shadow-sm",
  },
  {
    key: "15m",
    badge: "15M+ Over",
    title: "15M Service Over",
    cutoffKey: "cutoff15mFormatted",
    tplKey: "template15m",
    autoKey: "autoSend15m",
    border: "border-rose-300",
    pill: "bg-rose-100 text-rose-900",
    num: "text-rose-700",
    bar: "bg-rose-600",
    btn: "bg-rose-600 hover:bg-rose-700",
    tabActive: "bg-rose-600 text-white shadow-sm",
  },
];

const PAGE_BATCH = 60;

export default function ServiceRemindersPage() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [startingMilestone, setStartingMilestone] = useState(null);
  const [sendingId, setSendingId] = useState(null);
  const [activeTab, setActiveTab] = useState("6m"); // "6m" | "9m" | "12m" | "15m" | "logs"
  const [statusFilter, setStatusFilter] = useState("all"); // "all" | "pending" | "sent" | "failed"
  const [visibleLimit, setVisibleLimit] = useState(PAGE_BATCH);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);

  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cutoffs, setCutoffs] = useState({});
  const [smartDetector, setSmartDetector] = useState({
    activeBookedSkipped: 0,
    recentlyServicedReset: 0,
  });
  const [settings, setSettings] = useState({
    autoSend6m: false,
    autoSend9m: false,
    autoSend12m: false,
    autoSend15m: false,
    sendTime: "10:00",
    template6m: "service_reminder_6m",
    template9m: "service_reminder_9m",
    template12m: "service_reminder_12m",
    template15m: "service_reminder_15m",
  });
  const [summary, setSummary] = useState({
    stats6m: { total: 0, pending: 0, sent: 0, failed: 0 },
    stats9m: { total: 0, pending: 0, sent: 0, failed: 0 },
    stats12m: { total: 0, pending: 0, sent: 0, failed: 0 },
    stats15m: { total: 0, pending: 0, sent: 0, failed: 0 },
  });
  const [campaigns, setCampaigns] = useState([]);
  const [listsByMilestone, setListsByMilestone] = useState({
    "6m": [],
    "9m": [],
    "12m": [],
    "15m": [],
  });
  const [logs, setLogs] = useState([]);
  const [serverIST, setServerIST] = useState(null);

  const fetchData = useCallback(
    async (
      searchQuery = "",
      filterVal = "all",
      showToast = false,
      fromVal = fromDate,
      toVal = toDate
    ) => {
      try {
        const params = new URLSearchParams();
        if (searchQuery) params.set("search", searchQuery);
        if (filterVal && filterVal !== "all") params.set("statusFilter", filterVal);
        if (fromVal) params.set("fromDate", fromVal);
        if (toVal) params.set("toDate", toVal);
        const qs = params.toString() ? `?${params.toString()}` : "";

        const res = await fetch(`/api/admin/service-reminders/get-data${qs}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!data.ok) {
          toast.error(data.message || "Failed to load service reminders");
          return;
        }
        if (data.cutoffs) setCutoffs(data.cutoffs);
        if (data.smartDetector) setSmartDetector(data.smartDetector);
        setSettings(data.settings);
        setSummary(data.summary);
        setCampaigns(data.campaigns || []);
        setListsByMilestone({
          "6m": data.list6m || [],
          "9m": data.list9m || [],
          "12m": data.list12m || [],
          "15m": data.list15m || [],
        });
        setLogs(data.logs || []);
        setServerIST(data.serverIST || null);
        if (showToast) toast.success("Live data refreshed");
      } catch {
        toast.error("Error loading reminder data");
      } finally {
        setLoading(false);
      }
    },
    [fromDate, toDate]
  );

  useEffect(() => {
    (async () => {
      try {
        const authRes = await fetch("/api/auth/me");
        if (!authRes.ok) {
          window.location.href = "/login";
          return;
        }
        const me = await authRes.json();
        if (me?.role !== "admin") {
          window.location.href = "/login";
          return;
        }
        setUser(me);
        await fetchData("", "all");
      } catch {
        setLoading(false);
      }
    })();
  }, [fetchData]);

  const runningCampaigns = useMemo(
    () => campaigns.filter((c) => c.status === "running"),
    [campaigns]
  );

  useEffect(() => {
    if (runningCampaigns.length === 0) return;
    const timer = setInterval(() => {
      fetchData(search, statusFilter, false);
    }, 2000);
    return () => clearInterval(timer);
  }, [runningCampaigns.length, search, statusFilter, fetchData]);

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/service-reminders/save-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(data.message || "Settings saved!");
        setSettings(data.settings);
      } else {
        toast.error(data.message || "Failed to save settings");
      }
    } catch {
      toast.error("Network error saving settings");
    } finally {
      setSaving(false);
    }
  };

  const handleSendSingle = async (customer) => {
    const key = `${customer.callId}:${customer.milestone}`;
    setSendingId(key);
    try {
      const res = await fetch("/api/admin/service-reminders/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sendAll: false,
          milestone: customer.milestone,
          callId: customer.callId,
          phone: customer.phone,
          clientName: customer.clientName,
          serviceType: customer.serviceType,
          serviceDateStr: customer.serviceDateStr,
          monthsCompleted: customer.monthsCompleted,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(data.message || "Reminder sent!");
      } else {
        toast.error(data.message || "Failed to send reminder");
      }
      await fetchData(search, statusFilter);
    } catch {
      toast.error("Network error sending reminder");
    } finally {
      setSendingId(null);
    }
  };

  const statsMap = {
    "6m": summary.stats6m || { total: 0, pending: 0, sent: 0, failed: 0 },
    "9m": summary.stats9m || { total: 0, pending: 0, sent: 0, failed: 0 },
    "12m": summary.stats12m || { total: 0, pending: 0, sent: 0, failed: 0 },
    "15m": summary.stats15m || { total: 0, pending: 0, sent: 0, failed: 0 },
  };

  const handleBulkCampaign = async (milestone, mode = "unsent") => {
    const s = statsMap[milestone] || { total: 0, pending: 0, sent: 0, failed: 0 };
    const meta = MILESTONE_META.find((m) => m.key === milestone);
    const label = meta?.title || milestone;
    const targetCount =
      mode === "followup"
        ? s.total
        : mode === "failed"
        ? s.failed
        : mode === "pending"
        ? s.pending
        : s.pending + s.failed;

    if (targetCount === 0) {
      toast("Is category me koi pending ya due customer nahi bacha hai.");
      return;
    }

    const actionText =
      mode === "followup"
        ? `Send repeat follow-up (${label}) to all ${targetCount} non-serviced customer(s)? (Booked/Serviced customers are already auto-excluded)`
        : mode === "failed"
        ? `Retry sending ${label} to ${targetCount} failed customer(s)?`
        : `Send ${label} WhatsApp Utility message to ${targetCount} pending customer(s) in 1 click?`;

    if (!confirm(actionText)) return;

    setStartingMilestone(`${milestone}:${mode}`);
    try {
      const res = await fetch("/api/admin/service-reminders/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sendAll: true, milestone, mode }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(data.message || "Bulk dispatch started!");
        await fetchData(search, statusFilter);
      } else {
        toast.error(data.message || "Could not start bulk send");
      }
    } catch {
      toast.error("Network error starting bulk dispatch");
    } finally {
      setStartingMilestone(null);
    }
  };

  const handleStopCampaign = async (milestone) => {
    try {
      const res = await fetch("/api/admin/service-reminders/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop", milestone }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success("Campaign stopping...");
        await fetchData(search, statusFilter);
      }
    } catch {
      toast.error("Error stopping campaign");
    }
  };

  const handleCopy = (text, key) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    toast.success("Template copied!");
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const currentList = listsByMilestone[activeTab] || [];
  const displayedList = currentList.slice(0, visibleLimit);

  return (
    <div className="min-h-screen bg-slate-50 overflow-x-hidden">
      <Header user={user} />

      <main className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4">
        {/* Top Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <div className="h-10 w-10 sm:h-12 sm:w-12 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white grid place-items-center shadow-md shrink-0">
              <FaWhatsapp size={22} />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-2xl font-bold text-slate-900 leading-snug break-words">
                Smart Service Lifecycle (6M / 9M / 12M / 15M)
              </h1>
              <p className="text-[11px] sm:text-xs text-slate-500 break-words mt-0.5">
                Auto-tracks serviced & booked calls •{" "}
                <span className="text-emerald-700 font-semibold">
                  {serverIST ? `${serverIST.dateFormatted} ${serverIST.timeFormatted} IST` : "IST Ready"}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => fetchData(search, statusFilter, true)}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold shadow-sm hover:bg-slate-50 active:scale-95 transition cursor-pointer"
            >
              <FaSyncAlt className="text-xs shrink-0" />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold shadow-sm hover:bg-slate-50 active:scale-95 transition cursor-pointer"
            >
              <FaFileAlt className="text-xs shrink-0" />
              <span>{showTemplates ? "Hide Templates" : "4 Utility Templates"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-sm hover:bg-slate-800 active:scale-95 transition cursor-pointer"
            >
              <FaCog className="text-xs shrink-0" />
              <span>{showSettings ? "Hide Settings" : "Settings"}</span>
            </button>
          </div>
        </div>

        {/* Smart Detector Status Bar */}
        <section className="bg-white rounded-2xl border border-emerald-200/80 shadow-sm px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <FaShieldAlt className="text-emerald-600 text-sm shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-[11px] sm:text-xs text-slate-700 break-words">
              <b>Smart Detector Active:</b> Jo customer dubara service karwa lete hain ya jinki nayi call{" "}
              <b>Pending / In Process</b> hai, unko message <b>automatically nahi jata</b>. Ignore karne par customer apne aap{" "}
              <b>6M → 9M → 12M Warning → 15M Over</b> mein shift hota rehta hai.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 shrink-0 text-[11px]">
            <span className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
              Serviced Reset: {smartDetector.recentlyServicedReset || 0}
            </span>
            <span className="px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 font-bold">
              Booked Skipped: {smartDetector.activeBookedSkipped || 0}
            </span>
          </div>
        </section>

        {/* 4 Milestone Cards (6M, 9M, 12M Warning, 15M Over) */}
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {MILESTONE_META.map((meta) => {
            const stats = statsMap[meta.key];
            const pct = stats.total > 0 ? Math.round((stats.sent / stats.total) * 100) : 0;
            const unsentCount = stats.pending + stats.failed;
            const activeRun = runningCampaigns.find((c) => c.milestone === meta.key);
            const runPct =
              activeRun && activeRun.total > 0
                ? Math.round((activeRun.processed / activeRun.total) * 100)
                : 0;

            return (
              <div
                key={meta.key}
                className={`bg-white rounded-2xl border shadow-sm p-3 sm:p-4 flex flex-col justify-between gap-3 min-w-0 ${meta.border}`}
              >
                <div className="space-y-2.5 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <span
                        className={`inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full ${meta.pill}`}
                      >
                        {meta.badge}
                      </span>
                      <h2 className="text-sm sm:text-base font-bold text-slate-900 mt-1 break-words">
                        {meta.title}
                      </h2>
                      <p className="text-[11px] text-slate-600 break-words">
                        Closed &le; {cutoffs[meta.cutoffKey] || meta.badge}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono break-all">
                        {settings[meta.tplKey]}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[10px] uppercase font-bold text-slate-400">Due</div>
                      <div className={`text-2xl font-black leading-none ${meta.num}`}>
                        {stats.total}
                      </div>
                    </div>
                  </div>

                  {/* 3 Metrics */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="bg-amber-50 border border-amber-100 rounded-xl p-1.5 text-center min-w-0">
                      <div className="text-[10px] font-semibold text-amber-800">Pending</div>
                      <div className="text-sm font-black text-amber-700">{stats.pending}</div>
                    </div>
                    <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-1.5 text-center min-w-0">
                      <div className="text-[10px] font-semibold text-emerald-800">Sent</div>
                      <div className="text-sm font-black text-emerald-700">{stats.sent}</div>
                    </div>
                    <div className="bg-rose-50 border border-rose-100 rounded-xl p-1.5 text-center min-w-0">
                      <div className="text-[10px] font-semibold text-rose-800">Failed</div>
                      <div className="text-sm font-black text-rose-700">{stats.failed}</div>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-slate-600">
                      <span>Sent</span>
                      <span>
                        {stats.sent}/{stats.total} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div className={`h-full transition-all duration-500 ${meta.bar}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>

                  {/* Live Job Tracker */}
                  {activeRun && (
                    <div className="rounded-xl bg-slate-900 text-white p-2 space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-bold text-emerald-400">
                          Live: {activeRun.processed}/{activeRun.total} ({runPct}%)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleStopCampaign(meta.key)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold cursor-pointer"
                        >
                          <FaStopCircle /> Stop
                        </button>
                      </div>
                      <div className="h-1 w-full rounded-full bg-slate-700 overflow-hidden">
                        <div className="h-full bg-emerald-400" style={{ width: `${runPct}%` }} />
                      </div>
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled={Boolean(activeRun) || startingMilestone === `${meta.key}:unsent` || unsentCount === 0}
                    onClick={() => handleBulkCampaign(meta.key, "unsent")}
                    className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-white text-xs font-bold shadow-sm transition active:scale-95 disabled:opacity-50 cursor-pointer ${meta.btn}`}
                  >
                    <FaPaperPlane className="text-[11px] shrink-0" />
                    <span className="break-words">
                      {activeRun ? "Sending..." : `Send Pending (${unsentCount})`}
                    </span>
                  </button>

                  {stats.sent > 0 && !activeRun && (
                    <button
                      type="button"
                      disabled={startingMilestone === `${meta.key}:followup`}
                      onClick={() => handleBulkCampaign(meta.key, "followup")}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold transition cursor-pointer"
                    >
                      <FaRedo className="text-[10px] shrink-0" />
                      <span>Follow-Up All ({stats.total})</span>
                    </button>
                  )}

                  {stats.failed > 0 && !activeRun && (
                    <button
                      type="button"
                      disabled={startingMilestone === `${meta.key}:failed`}
                      onClick={() => handleBulkCampaign(meta.key, "failed")}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer"
                    >
                      <FaRedo className="text-[10px] shrink-0" />
                      <span>Retry Failed ({stats.failed})</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>

        {/* Optional Settings */}
        {showSettings && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 break-words">
                  Template Names & Auto-Send Settings
                </h2>
                <p className="text-[11px] text-slate-500 break-words">
                  Manual mode ke liye Auto-Send checkboxes OFF rakhein.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={saving}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm active:scale-95 transition disabled:opacity-60 cursor-pointer"
              >
                <FaCheck className="text-xs" />
                <span>{saving ? "Saving..." : "Save Settings"}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {MILESTONE_META.map((m) => (
                <div key={m.key} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2 min-w-0">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-xs font-bold text-slate-800">{m.badge} Auto-Send</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[m.autoKey])}
                      onChange={(e) => setSettings((s) => ({ ...s, [m.autoKey]: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-600"
                    />
                  </label>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                      Wappbiz Template Name
                    </label>
                    <input
                      type="text"
                      value={settings[m.tplKey] || ""}
                      onChange={(e) => setSettings((s) => ({ ...s, [m.tplKey]: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 4 Hindi Utility Templates Copy Box */}
        {showTemplates && (
          <section className="bg-white rounded-2xl border border-emerald-200 shadow-sm p-3 sm:p-5 space-y-3">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 break-words">
                4 Wappbiz Utility Templates (Basic Hindi • Zero Marketing)
              </h2>
              <p className="text-[11px] text-slate-500 break-words">
                Variables: <code className="bg-slate-100 px-1 rounded">{"{{name}}"}</code>,{" "}
                <code className="bg-slate-100 px-1 rounded">{"{{items}}"}</code>,{" "}
                <code className="bg-slate-100 px-1 rounded">{"{{orderId}}"}</code>
              </p>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {MILESTONE_META.map((m) => (
                <div key={m.key} className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 break-all">
                      {m.badge} — {settings[m.tplKey]}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(UTILITY_TEMPLATES[m.key], m.key)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      {copiedKey === m.key ? <FaCheck className="text-emerald-600" /> : <FaCopy />}
                      <span>{copiedKey === m.key ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                  <pre className="text-[11px] sm:text-xs text-slate-700 whitespace-pre-wrap break-words font-sans bg-white p-2.5 rounded-lg border border-slate-200">
                    {UTILITY_TEMPLATES[m.key]}
                  </pre>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Recent Bulk Campaign History */}
        {campaigns.length > 0 && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-4 space-y-2.5">
            <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-1.5">
              <FaUsers className="text-emerald-600 shrink-0" />
              <span>Recent Bulk Campaigns</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {campaigns.slice(0, 4).map((c) => (
                <div key={c._id} className="border border-slate-200 rounded-xl p-2.5 bg-slate-50 text-[11px] space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-slate-800">
                      {c.milestone.toUpperCase()} ({c.total})
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        c.status === "completed"
                          ? "bg-emerald-100 text-emerald-700"
                          : c.status === "running"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                  <div className="text-slate-600 flex flex-wrap gap-2">
                    <span className="text-emerald-700 font-semibold">Sent: {c.sent}</span>
                    <span className="text-rose-600 font-semibold">Failed: {c.failed}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {new Date(c.startedAt).toLocaleString("en-IN")}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Customer List & Delivery Status Tracker */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-5 space-y-3.5">
          {/* Tabs + Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap gap-1.5">
              {MILESTONE_META.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(m.key);
                    setVisibleLimit(PAGE_BATCH);
                  }}
                  className={`px-2.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeTab === m.key
                      ? m.tabActive
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {m.badge} ({statsMap[m.key].total})
                </button>
              ))}

              <button
                type="button"
                onClick={() => setActiveTab("logs")}
                className={`px-2.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  activeTab === "logs"
                    ? "bg-slate-900 text-white shadow-sm"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Logs ({logs.length})
              </button>
            </div>

            {activeTab !== "logs" && (
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
                <div className="flex flex-wrap gap-1">
                  {[
                    { id: "all", label: "All" },
                    { id: "pending", label: "Pending" },
                    { id: "sent", label: "Sent" },
                    { id: "failed", label: "Failed" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setStatusFilter(f.id);
                        setVisibleLimit(PAGE_BATCH);
                        fetchData(search, f.id);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        statusFilter === f.id
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* Exact Close Date Filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => {
                      const v = e.target.value;
                      setFromDate(v);
                      setVisibleLimit(PAGE_BATCH);
                      fetchData(search, statusFilter, false, v, toDate);
                    }}
                    title="Close Date From"
                    className="px-2 py-1.5 text-[11px] rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <span className="text-[10px] text-slate-400">to</span>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => {
                      const v = e.target.value;
                      setToDate(v);
                      setVisibleLimit(PAGE_BATCH);
                      fetchData(search, statusFilter, false, fromDate, v);
                    }}
                    title="Close Date To"
                    className="px-2 py-1.5 text-[11px] rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  {(fromDate || toDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFromDate("");
                        setToDate("");
                        setVisibleLimit(PAGE_BATCH);
                        fetchData(search, statusFilter, false, "", "");
                      }}
                      className="px-2 py-1.5 text-[11px] font-bold rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Search Box */}
                <div className="relative flex-1 sm:w-48 min-w-0">
                  <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSearch(val);
                      setVisibleLimit(PAGE_BATCH);
                      fetchData(val, statusFilter);
                    }}
                    placeholder="Search name or phone..."
                    className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Content */}
          {loading ? (
            <div className="py-10 text-center text-xs sm:text-sm text-slate-500">
              Loading eligible customers...
            </div>
          ) : activeTab === "logs" ? (
            logs.length === 0 ? (
              <div className="py-10 text-center text-xs sm:text-sm text-slate-500">
                Abhi tak koi message dispatch log nahi hai.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {logs.map((log) => (
                  <div
                    key={log._id}
                    className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-1.5 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 break-words">
                          {log.clientName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono break-all">
                          {log.phone}
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          log.status === "sent"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {log.status === "sent" ? <FaCheckCircle /> : <FaTimesCircle />}
                        {log.status.toUpperCase()}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-semibold">
                        {String(log.milestone || "6m").toUpperCase()}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200">
                        {log.type === "manual_bulk" ? "Bulk" : log.type === "automated_cron" ? "Auto" : "Manual"}
                      </span>
                      <span className="text-slate-400">
                        {new Date(log.createdAt).toLocaleString("en-IN")}
                      </span>
                    </div>

                    {log.error && (
                      <div className="text-[11px] text-rose-600 break-words bg-rose-50 p-1.5 rounded-lg border border-rose-100">
                        {log.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : currentList.length === 0 ? (
            <div className="py-10 text-center text-xs sm:text-sm text-slate-500">
              Is filter me koi customer nahi mila.
            </div>
          ) : (
            <>
              <div className="text-[11px] text-slate-500">
                Showing <b>{displayedList.length}</b> of <b>{currentList.length}</b> matching customer(s)
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
                {displayedList.map((cust) => {
                  const key = `${cust.callId}:${cust.milestone}`;
                  const isSending = sendingId === key;
                  const badgeStyle =
                    cust.deliveryStatus === "sent"
                      ? "bg-emerald-100 text-emerald-700"
                      : cust.deliveryStatus === "failed"
                      ? "bg-rose-100 text-rose-700"
                      : "bg-amber-100 text-amber-800";

                  const isChimney = /^CHIMNEY[_\s]?SOLUTIONS$/i.test(cust.chooseCall || "");
                  const isTks = /^TKS$/i.test(cust.chooseCall || "");

                  return (
                    <div
                      key={key}
                      className="border border-slate-200 rounded-xl p-3 bg-white hover:border-emerald-300 transition flex flex-col justify-between gap-2.5 min-w-0"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-xs sm:text-sm font-bold text-slate-900 break-words">
                                {cust.clientName}
                              </h3>
                              {isChimney && (
                                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                  Chimney Solutions
                                </span>
                              )}
                              {isTks && (
                                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                                  TKS
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 text-[11px] text-slate-600 font-mono mt-0.5 break-all">
                              <FaPhoneAlt className="text-[10px] text-emerald-600 shrink-0" />
                              <span>{cust.phone}</span>
                            </div>
                          </div>

                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 uppercase ${badgeStyle}`}
                          >
                            {cust.deliveryStatus === "sent" ? (
                              <FaCheckCircle />
                            ) : cust.deliveryStatus === "failed" ? (
                              <FaTimesCircle />
                            ) : (
                              <FaHourglassHalf />
                            )}
                            {cust.deliveryStatus === "sent" && cust.sendCount > 1
                              ? `Sent (${cust.sendCount}x)`
                              : cust.deliveryStatus}
                          </span>
                        </div>

                        <div className="space-y-1 text-[11px] text-slate-600">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FaTools className="text-slate-400 shrink-0" />
                            <span className="break-words">{cust.serviceType}</span>
                          </div>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FaCalendarAlt className="text-slate-400 shrink-0" />
                            <span className="break-words">
                              Done: <b>{cust.serviceDateStr}</b> ({cust.monthsCompleted}m ago)
                            </span>
                          </div>
                        </div>

                        {cust.deliveryStatus === "sent" && cust.sentAt && (
                          <div className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-2 py-1 break-words">
                            Last sent ({cust.sendCount}x): {new Date(cust.sentAt).toLocaleString("en-IN")}
                          </div>
                        )}

                        {cust.deliveryStatus === "failed" && cust.lastError && (
                          <div className="text-[10px] text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-2 py-1 break-words">
                            Failed: {cust.lastError}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={isSending}
                        onClick={() => handleSendSingle(cust)}
                        className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition active:scale-95 cursor-pointer disabled:opacity-60 ${
                          cust.deliveryStatus === "sent"
                            ? "bg-slate-100 hover:bg-slate-200 text-slate-700"
                            : cust.deliveryStatus === "failed"
                            ? "bg-rose-600 hover:bg-rose-700 text-white shadow-sm"
                            : "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                        }`}
                      >
                        <FaPaperPlane className="text-[11px] shrink-0" />
                        <span>
                          {isSending
                            ? "Sending..."
                            : cust.deliveryStatus === "sent"
                            ? `Follow-Up (${cust.sendCount + 1}x)`
                            : cust.deliveryStatus === "failed"
                            ? "Retry Send"
                            : "Send Now"}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>

              {visibleLimit < currentList.length && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((v) => v + PAGE_BATCH)}
                    className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition cursor-pointer"
                  >
                    Load More ({currentList.length - visibleLimit} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}
