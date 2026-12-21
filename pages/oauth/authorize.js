// pages/oauth/authorize.js
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { FaShieldAlt, FaCheckCircle, FaLock, FaTimesCircle } from "react-icons/fa";

export default function OAuthAuthorizePage() {
  const router = useRouter();
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionAdmin, setSessionAdmin] = useState(null);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const {
    client_id = "",
    redirect_uri = "",
    state = "",
    code_challenge = "",
    code_challenge_method = "S256",
    scope = "crm:full",
    resource = "",
  } = router.query;

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "same-origin" });
        if (res.ok) {
          const me = await res.json();
          if (me?.role === "admin") {
            setSessionAdmin(me);
          }
        }
      } catch {} finally {
        setCheckingSession(false);
      }
    })();
  }, []);

  const submitDecision = async (decision, useExistingSession = false) => {
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/oauth/authorize-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id,
          redirect_uri,
          state,
          code_challenge,
          code_challenge_method,
          scope,
          resource,
          username,
          password,
          useExistingSession,
          decision,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || "Authorization failed");
        setSubmitting(false);
        return;
      }
      window.location.href = data.redirectUrl;
    } catch (err) {
      setError("Network error. Please try again.");
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center px-3 py-8">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-gradient-to-r from-[#1e3a8a] via-[#1d4ed8] to-[#1e40af] px-5 py-5 text-white">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-white/15 ring-1 ring-white/30 grid place-items-center shrink-0">
              <FaShieldAlt size={20} />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-black leading-tight">Connect to Claude</h1>
              <p className="text-xs text-blue-100 mt-0.5 break-words">
                Chimney Solutions CRM • Full Admin MCP Access
              </p>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {!router.isReady || checkingSession ? (
            <div className="py-6 text-center text-sm text-slate-500">
              Checking admin session...
            </div>
          ) : !client_id || !redirect_uri ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-700 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <FaTimesCircle /> Invalid OAuth Request
              </div>
              <p>
                Ye page direct browser mein kholne ke liye nahi hai. Claude mein{" "}
                <b>Settings → Connectors → Add custom connector</b> se{" "}
                <code className="font-mono">https://app.chimneysolutions.info/api/mcp</code> connect karein.
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs text-slate-700">
                <p className="font-bold text-slate-900">
                  Claude ko aapke CRM ka full admin access milega:
                </p>
                <ul className="space-y-1 text-[11px] text-slate-600">
                  <li className="flex items-center gap-2">
                    <FaCheckCircle className="text-emerald-600 shrink-0" />
                    <span>All Calls (Chimney Solutions / TKS), Assign, Edit & Delete</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <FaCheckCircle className="text-emerald-600 shrink-0" />
                    <span>Customers, Service Forms, Technicians & Payments</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <FaCheckCircle className="text-emerald-600 shrink-0" />
                    <span>WhatsApp Reports & 6M / 9M / 12M / 15M Service Reminders</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <FaCheckCircle className="text-emerald-600 shrink-0" />
                    <span>Push Notifications, Settings & Live CRM Analytics</span>
                  </li>
                </ul>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 font-semibold break-words">
                  {error}
                </div>
              )}

              {sessionAdmin ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 text-xs text-emerald-900">
                    Signed in as admin: <b>{sessionAdmin.username || "admin"}</b>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitDecision("approve", true)}
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-md active:scale-[0.99] transition disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? "Connecting..." : "Allow Full CRM Access"}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setSessionAdmin(null)}
                    className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                  >
                    Use a different admin login
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitDecision("approve", false);
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Admin Username
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Admin Password
                    </label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter CRM admin password"
                      required
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-md active:scale-[0.99] transition disabled:opacity-60 cursor-pointer"
                  >
                    <FaLock className="text-xs" />
                    <span>{submitting ? "Verifying..." : "Sign In & Allow Access"}</span>
                  </button>
                </form>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={() => submitDecision("deny", false)}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
              >
                Cancel & Deny
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
