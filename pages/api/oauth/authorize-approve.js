// pages/api/oauth/authorize-approve.js
import bcrypt from "bcryptjs";
import { serialize } from "cookie";
import { getDb, getUser } from "../../../lib/api-helpers.js";
import { ensureAdminSeed, signToken } from "../../../lib/auth.js";
import {
  AUTH_CODE_TTL_MS,
  isAllowedRedirectUri,
  randomToken,
  setCorsHeaders,
} from "../../../lib/mcp-oauth.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const {
      client_id,
      redirect_uri,
      state = "",
      code_challenge = "",
      code_challenge_method = "S256",
      scope = "crm:full",
      resource = "",
      username = "",
      password = "",
      useExistingSession = false,
      decision = "approve",
    } = body;

    if (!redirect_uri || !isAllowedRedirectUri(redirect_uri)) {
      return res.status(400).json({ ok: false, error: "Invalid redirect_uri" });
    }

    if (decision === "deny") {
      const denyUrl = new URL(redirect_uri);
      denyUrl.searchParams.set("error", "access_denied");
      if (state) denyUrl.searchParams.set("state", state);
      return res.status(200).json({ ok: true, redirectUrl: denyUrl.toString() });
    }

    if (!client_id) {
      return res.status(400).json({ ok: false, error: "Missing client_id" });
    }

    if (!code_challenge || code_challenge_method !== "S256") {
      return res.status(400).json({
        ok: false,
        error: "PKCE with code_challenge_method=S256 is required",
      });
    }

    const db = await getDb();

    // Verify client & redirect_uri match if registered in oauth_clients
    const clientDoc = await db.collection("oauth_clients").findOne({ client_id });
    if (clientDoc) {
      if (
        Array.isArray(clientDoc.redirect_uris) &&
        clientDoc.redirect_uris.length > 0 &&
        !clientDoc.redirect_uris.includes(redirect_uri)
      ) {
        return res.status(400).json({
          ok: false,
          error: "redirect_uri does not match registered client",
        });
      }
    } else if (!/^https:\/\/(claude\.ai|claude\.com|anthropic\.com)\//i.test(redirect_uri) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(redirect_uri)) {
      return res.status(400).json({
        ok: false,
        error: "Unknown OAuth client_id",
      });
    }

    // Authenticate admin either via existing session cookie OR username/password
    let authedUser = null;
    if (useExistingSession) {
      const sessionUser = getUser(req);
      if (sessionUser && sessionUser.role === "admin") {
        authedUser = {
          id: sessionUser.id,
          username: sessionUser.username || "admin",
          role: "admin",
        };
      }
    }

    if (!authedUser) {
      const cleanUser = String(username || "").trim();
      const cleanPass = String(password || "").trim();
      if (!cleanUser || !cleanPass) {
        return res.status(401).json({
          ok: false,
          error: "Admin username aur password required hai.",
        });
      }

      await ensureAdminSeed().catch(() => {});
      const admin = await db.collection("admins").findOne({ username: cleanUser });
      if (!admin) {
        return res.status(401).json({ ok: false, error: "Invalid admin credentials" });
      }

      const okPass = await bcrypt.compare(cleanPass, admin.passwordHash);
      if (!okPass) {
        return res.status(401).json({ ok: false, error: "Invalid admin credentials" });
      }

      authedUser = {
        id: admin._id.toString(),
        username: admin.username,
        role: "admin",
      };

      // Also set CRM session cookie so future re-auth is seamless
      const crmToken = signToken(authedUser);
      res.setHeader(
        "Set-Cookie",
        serialize("token", crmToken, {
          path: "/",
          httpOnly: true,
          sameSite: "lax",
          maxAge: 60 * 60 * 24 * 365,
          secure: process.env.NODE_ENV === "production",
        })
      );
    }

    const code = randomToken(32);
    await db.collection("oauth_codes").insertOne({
      code,
      clientId: client_id,
      redirectUri: redirect_uri,
      codeChallenge: code_challenge,
      codeChallengeMethod: code_challenge_method,
      scope: scope || "crm:full",
      resource: resource || "",
      user: authedUser,
      used: false,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
      createdAt: new Date(),
    });

    const redirectUrl = new URL(redirect_uri);
    redirectUrl.searchParams.set("code", code);
    if (state) redirectUrl.searchParams.set("state", state);

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ ok: true, redirectUrl: redirectUrl.toString() });
  } catch (err) {
    console.error("OAuth authorize-approve error:", err);
    return res.status(500).json({ ok: false, error: err.message || "Internal error" });
  }
}
