// pages/admin/settings.js
"use client";

import { useEffect, useState, useMemo } from "react";
import Header from "../../components/Header";
import toast from "react-hot-toast";
import {
  FiSettings,
  FiCreditCard,
  FiTrash2,
  FiRefreshCw,
  FiSearch,
  FiEye,
  FiX,
  FiUser,
  FiCalendar,
} from "react-icons/fi";

export default function AdminSettings() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [allowDirectMarkPaid, setAllowDirectMarkPaid] = useState(false);

  // Deleted Payments History State
  const [deletedPayments, setDeletedPayments] = useState([]);
  const [loadingDeleted, setLoadingDeleted] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewDeletedItem, setViewDeletedItem] = useState(null);

  const formatDateTime = (d) => (d ? new Date(d).toLocaleString() : "-");

  const fetchDeletedPayments = async () => {
    try {
      setLoadingDeleted(true);
      const res = await fetch("/api/admin/deleted-payments");
      if (res.ok) {
        const data = await res.json();
        setDeletedPayments(data.items || []);
      }
    } catch (err) {
      console.error("Failed to load deleted payments:", err);
    } finally {
      setLoadingDeleted(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const meRes = await fetch("/api/auth/me");
        if (!meRes.ok) {
          window.location.href = "/login";
          return;
        }
        const u = await meRes.json();
        if (u.role !== "admin") {
          window.location.href = "/login";
          return;
        }
        setUser(u);

        // Fetch settings
        const res = await fetch("/api/admin/settings");
        if (res.ok) {
          const data = await res.json();
          if (data?.settings) {
            setAllowDirectMarkPaid(Boolean(data.settings.allowDirectMarkPaid));
          }
        }

        // Fetch deleted payments history
        await fetchDeletedPayments();
      } catch (err) {
        console.error("Settings load error:", err);
        toast.error("Failed to load settings");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleToggle = async (newValue) => {
    try {
      setSaving(true);
      setAllowDirectMarkPaid(newValue);

      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowDirectMarkPaid: newValue }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update settings");
      }

      toast.success(
        newValue
          ? "✅ Tech 'Paid' Button is now ENABLED (ON)"
          : "🔒 Tech 'Paid' Button is now DISABLED (OFF)"
      );
    } catch (err) {
      console.error(err);
      toast.error(err.message || "Failed to save setting");
      // Revert on error
      setAllowDirectMarkPaid(!newValue);
    } finally {
      setSaving(false);
    }
  };

  // Filtered deleted payments based on search
  const filteredDeletedPayments = useMemo(() => {
    if (!searchQuery.trim()) return deletedPayments;
    const q = searchQuery.toLowerCase().trim();
    return deletedPayments.filter((item) => {
      const tech = (item.techUsername || "").toLowerCase();
      const receiver = (item.receiver || "").toLowerCase();
      const byUser = (item.deletedBy?.username || "").toLowerCase();
      const singleClient = (item.deletedCall?.clientName || "").toLowerCase();
      const singlePhone = (item.deletedCall?.phone || "").toLowerCase();
      const singleService = (item.deletedCall?.type || "").toLowerCase();

      let callsMatch = false;
      if (Array.isArray(item.deletedCalls)) {
        callsMatch = item.deletedCalls.some((c) =>
          (c.clientName || "").toLowerCase().includes(q) ||
          (c.phone || "").toLowerCase().includes(q) ||
          (c.type || "").toLowerCase().includes(q)
        );
      }

      return (
        tech.includes(q) ||
        receiver.includes(q) ||
        byUser.includes(q) ||
        singleClient.includes(q) ||
        singlePhone.includes(q) ||
        singleService.includes(q) ||
        callsMatch
      );
    });
  }, [deletedPayments, searchQuery]);

  if (loading) {
    return (
      <div className="bg-slate-50 min-h-screen">
        <Header user={user} />
        <div className="max-w-4xl mx-auto p-4 flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-slate-50 min-h-screen">
      <Header user={user} />

      <main className="max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2">
              <FiSettings className="text-blue-600" />
              <span>Admin Settings</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Manage system configurations, technician portal controls, and payment audit logs
            </p>
          </div>
        </div>

        {/* Setting Card: Technician Paid Button Control */}
        <section className="bg-white rounded-3xl shadow-sm border border-slate-200 p-4 sm:p-6 space-y-6">
          <div className="flex items-start justify-between gap-4 flex-col sm:flex-row">
            <div className="space-y-1.5 max-w-xl">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
                  <FiCreditCard size={18} />
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900">
                  Technician Direct "Paid" Button Control
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                When enabled (<strong>ON</strong>), technicians will see the green <strong>[Paid]</strong> button inside the "Select Calls for Payment" modal in their Payments portal. Clicking it will mark that call as Paid directly in the database without adding it to Admin Payments reports.
              </p>
              <p className="text-xs text-slate-500">
                When disabled (<strong>OFF</strong>), the [Paid] button is hidden from all technicians.
              </p>
            </div>

            {/* Switch */}
            <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
              <span
                className={`text-xs font-bold px-2 py-1 rounded-full ${
                  allowDirectMarkPaid
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {allowDirectMarkPaid ? "ACTIVE (ON)" : "DISABLED (OFF)"}
              </span>

              <button
                type="button"
                onClick={() => handleToggle(!allowDirectMarkPaid)}
                disabled={saving}
                className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
                  allowDirectMarkPaid ? "bg-emerald-600" : "bg-slate-300"
                } ${saving ? "opacity-60 cursor-not-allowed" : ""}`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    allowDirectMarkPaid ? "translate-x-7" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* ================= DELETED PAYMENTS HISTORY SECTION ================= */}
        <section className="bg-white rounded-3xl shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-red-50 text-red-600">
                <FiTrash2 size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">
                    Deleted Payments History
                  </h2>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                    {deletedPayments.length} record{deletedPayments.length === 1 ? "" : "s"}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Full audit log of single call payments and whole payments deleted by admin
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
                <input
                  type="text"
                  placeholder="Search client, tech, phone..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-blue-500 w-48 sm:w-60"
                />
              </div>

              <button
                type="button"
                onClick={fetchDeletedPayments}
                disabled={loadingDeleted}
                title="Refresh deleted payments log"
                className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 active:scale-95 transition text-slate-600"
              >
                <FiRefreshCw
                  size={14}
                  className={loadingDeleted ? "animate-spin text-blue-600" : ""}
                />
              </button>
            </div>
          </div>

          {filteredDeletedPayments.length === 0 ? (
            <div className="text-center py-10 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
              <FiTrash2 className="mx-auto text-slate-300 mb-2" size={32} />
              <p className="text-xs sm:text-sm font-semibold text-slate-700">
                {searchQuery ? "No matching deleted payments found" : "No deleted payments recorded yet"}
              </p>
              <p className="text-[11px] text-slate-400 mt-1 max-w-sm mx-auto">
                {searchQuery
                  ? "Try clearing or changing your search keywords."
                  : "Whenever any payment or single call is deleted from Admin Payments, complete history with amounts, technician, and client details will be safely preserved here."}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Table View */}
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100/80 text-slate-700">
                    <tr>
                      <th className="p-2.5 text-left">Deleted At</th>
                      <th className="p-2.5 text-left">Type</th>
                      <th className="p-2.5 text-left">Technician & Payer</th>
                      <th className="p-2.5 text-left">Client Details</th>
                      <th className="p-2.5 text-right">Online</th>
                      <th className="p-2.5 text-right">Cash</th>
                      <th className="p-2.5 text-right">Total Deleted</th>
                      <th className="p-2.5 text-left">Deleted By</th>
                      <th className="p-2.5 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDeletedPayments.map((item) => {
                      const isSingle = item.deleteType === "single_call";
                      const clientName = isSingle
                        ? item.deletedCall?.clientName
                        : `${item.callsCount || item.deletedCalls?.length || 0} calls batch`;
                      const phone = isSingle ? item.deletedCall?.phone : "";
                      const service = isSingle ? item.deletedCall?.type : "";
                      const online = Number(item.deletedAmounts?.online || 0);
                      const cash = Number(item.deletedAmounts?.cash || 0);
                      const total =
                        Number(item.deletedAmounts?.total || 0) || online + cash;

                      return (
                        <tr
                          key={item._id}
                          className="hover:bg-slate-50/70 transition"
                        >
                          <td className="p-2.5 text-slate-600 whitespace-nowrap">
                            {formatDateTime(item.deletedAt)}
                          </td>
                          <td className="p-2.5 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isSingle
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-red-100 text-red-800"
                              }`}
                            >
                              {isSingle ? "Single Call" : "Entire Payment"}
                            </span>
                          </td>
                          <td className="p-2.5 text-slate-800">
                            <div className="font-semibold">
                              {item.techUsername || "-"}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {item.receiver || "-"} ({item.mode || "Online"})
                            </div>
                          </td>
                          <td className="p-2.5 text-slate-700">
                            <div className="font-medium text-slate-900">
                              {clientName || "-"}
                            </div>
                            {phone && (
                              <div className="text-[11px] text-slate-500">
                                {phone} {service ? `• ${service}` : ""}
                              </div>
                            )}
                            {isSingle && item.deletedCall?.address && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[200px]">
                                {item.deletedCall.address}
                              </div>
                            )}
                          </td>
                          <td className="p-2.5 text-right text-blue-600 font-medium">
                            ₹{online}
                          </td>
                          <td className="p-2.5 text-right text-emerald-600 font-medium">
                            ₹{cash}
                          </td>
                          <td className="p-2.5 text-right font-bold text-red-600">
                            ₹{total}
                          </td>
                          <td className="p-2.5 text-slate-600 whitespace-nowrap">
                            <div className="font-medium text-slate-800">
                              {item.deletedBy?.username || "admin"}
                            </div>
                          </td>
                          <td className="p-2.5 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setViewDeletedItem(item)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 underline"
                            >
                              <FiEye size={12} />
                              <span>View</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards View */}
              <div className="md:hidden space-y-2.5">
                {filteredDeletedPayments.map((item) => {
                  const isSingle = item.deleteType === "single_call";
                  const online = Number(item.deletedAmounts?.online || 0);
                  const cash = Number(item.deletedAmounts?.cash || 0);
                  const total =
                    Number(item.deletedAmounts?.total || 0) || online + cash;

                  return (
                    <div
                      key={item._id}
                      className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs space-y-2"
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isSingle
                                ? "bg-amber-100 text-amber-800"
                                : "bg-red-100 text-red-800"
                            }`}
                          >
                            {isSingle ? "Single Call" : "Entire Payment"}
                          </span>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {formatDateTime(item.deletedAt)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-slate-500">
                            Deleted Total
                          </div>
                          <div className="text-sm font-bold text-red-600">
                            ₹{total}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                        <div>
                          <span className="text-slate-400">Tech:</span>{" "}
                          <strong>{item.techUsername || "-"}</strong>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-400">Payer:</span>{" "}
                          <strong>{item.receiver || "-"}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Online:</span> ₹{online}
                        </div>
                        <div className="text-right">
                          <span className="text-slate-400">Cash:</span> ₹{cash}
                        </div>
                      </div>

                      {isSingle && item.deletedCall && (
                        <div className="text-[11px] bg-white p-2 rounded-xl border border-slate-200/60 space-y-0.5">
                          <div className="font-semibold text-slate-800">
                            {item.deletedCall.clientName || "-"} ({item.deletedCall.phone || "-"})
                          </div>
                          {item.deletedCall.type && (
                            <div className="text-slate-500">
                              Service: {item.deletedCall.type} (Price: ₹{item.deletedCall.price || 0})
                            </div>
                          )}
                          {item.deletedCall.address && (
                            <div className="text-[10px] text-slate-400 truncate">
                              {item.deletedCall.address}
                            </div>
                          )}
                        </div>
                      )}

                      {!isSingle && (
                        <div className="text-[11px] bg-white p-2 rounded-xl border border-slate-200/60 text-slate-600">
                          <strong>{item.callsCount || item.deletedCalls?.length || 0} calls</strong> deleted in this payment collection
                        </div>
                      )}

                      <div className="flex justify-between items-center pt-1 border-t border-slate-200/70 text-[10px] text-slate-500">
                        <div>Deleted by: <strong>{item.deletedBy?.username || "admin"}</strong></div>
                        <button
                          type="button"
                          onClick={() => setViewDeletedItem(item)}
                          className="text-xs font-semibold text-blue-600 underline"
                        >
                          View Full Details
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {/* ================= DETAILS MODAL FOR DELETED PAYMENT ================= */}
        {viewDeletedItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-3">
            <div className="bg-white rounded-3xl shadow-xl border border-slate-200 max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        viewDeletedItem.deleteType === "single_call"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      {viewDeletedItem.deleteType === "single_call"
                        ? "Single Call Payment Deleted"
                        : "Entire Payment Deleted"}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 mt-1">
                    Deleted Payment Details
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setViewDeletedItem(null)}
                  className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500"
                >
                  <FiX size={18} />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                {/* Audit Meta */}
                <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                  <div>
                    <span className="text-[10px] text-slate-400">Deleted At</span>
                    <div className="font-semibold text-slate-800">
                      {formatDateTime(viewDeletedItem.deletedAt)}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400">Deleted By</span>
                    <div className="font-semibold text-slate-800">
                      {viewDeletedItem.deletedBy?.username || "admin"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400">Technician</span>
                    <div className="font-semibold text-slate-800">
                      {viewDeletedItem.techUsername || "-"}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400">Payer Name</span>
                    <div className="font-semibold text-slate-800">
                      {viewDeletedItem.receiver || "-"} ({viewDeletedItem.mode || "Online"})
                    </div>
                  </div>
                </div>

                {/* Amounts Summary */}
                <div className="flex justify-between items-center p-3 rounded-2xl bg-red-50/60 border border-red-100">
                  <div>
                    <span className="text-[10px] text-red-500">Online: ₹{viewDeletedItem.deletedAmounts?.online || 0}</span>
                    <span className="text-[10px] text-red-500 ml-3">Cash: ₹{viewDeletedItem.deletedAmounts?.cash || 0}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-red-500 block">Total Deleted</span>
                    <span className="text-base font-bold text-red-600">
                      ₹{viewDeletedItem.deletedAmounts?.total || 0}
                    </span>
                  </div>
                </div>

                {/* Call details */}
                {viewDeletedItem.deleteType === "single_call" && viewDeletedItem.deletedCall && (
                  <div className="space-y-1.5 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                    <h4 className="font-bold text-slate-800">Deleted Call Info</h4>
                    <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                      <div>
                        <span className="text-slate-400">Client:</span>{" "}
                        <strong>{viewDeletedItem.deletedCall.clientName || "-"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Phone:</span>{" "}
                        <strong>{viewDeletedItem.deletedCall.phone || "-"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Service:</span>{" "}
                        {viewDeletedItem.deletedCall.type || "-"}
                      </div>
                      <div>
                        <span className="text-slate-400">Service Price:</span> ₹
                        {viewDeletedItem.deletedCall.price || 0}
                      </div>
                      <div className="col-span-2">
                        <span className="text-slate-400">Address:</span>{" "}
                        {viewDeletedItem.deletedCall.address || "-"}
                      </div>
                    </div>
                  </div>
                )}

                {viewDeletedItem.deleteType === "whole_payment" &&
                  Array.isArray(viewDeletedItem.deletedCalls) && (
                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-800">
                        Calls Linked in this Payment ({viewDeletedItem.deletedCalls.length})
                      </h4>
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {viewDeletedItem.deletedCalls.map((c, i) => (
                          <div
                            key={i}
                            className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-[11px] flex justify-between items-center"
                          >
                            <div>
                              <div className="font-semibold text-slate-800">
                                {c.clientName || "-"} ({c.phone || "-"})
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {c.type || "-"} • Price: ₹{c.price || 0}
                              </div>
                            </div>
                            <div className="text-right">
                              <span className="font-semibold text-slate-900">
                                ₹{Number(c.onlineAmount || 0) + Number(c.cashAmount || 0)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3 border-t border-slate-100 flex justify-end bg-slate-50/70">
                <button
                  type="button"
                  onClick={() => setViewDeletedItem(null)}
                  className="px-4 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-xl hover:bg-black transition active:scale-95"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
