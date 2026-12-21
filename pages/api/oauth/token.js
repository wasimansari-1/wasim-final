// pages/api/oauth/token.js
import { getDb } from "../../../lib/api-helpers.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  hashToken,
  randomToken,
  safeEqual,
  setCorsHeaders,
  verifyPkceS256,
} from "../../../lib/mcp-oauth.js";

function parseBasicAuth(header = "") {
  if (!/^Basic\s+/i.test(header)) return null;
  try {
    const raw = Buffer.from(header.replace(/^Basic\s+/i, "").trim(), "base64").toString("utf8");
    const idx = raw.indexOf(":");
    if (idx === -1) return null;
    return {
      clientId: decodeURIComponent(raw.slice(0, idx)),
      clientSecret: decodeURIComponent(raw.slice(idx + 1)),
    };
  } catch {
    return null;
  }
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  const raw = String(req.body);
  try {
    return JSON.parse(raw);
  } catch {
    const params = new URLSearchParams(raw);
    const out = {};
    for (const [k, v] of params.entries()) out[k] = v;
    return out;
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "invalid_request", error_description: "POST required" });
  }

  try {
    const body = parseBody(req);
    const basic = parseBasicAuth(req.headers.authorization || "");
    const grantType = String(body.grant_type || "").trim();
    const clientId = String(body.client_id || basic?.clientId || "").trim();
    const clientSecret = String(body.client_secret || basic?.clientSecret || "").trim();

    const db = await getDb();

    // Validate client secret only if client was registered with one
    if (clientId) {
      const clientDoc = await db.collection("oauth_clients").findOne({ client_id: clientId });
      if (clientDoc && clientDoc.client_secret) {
        if (!clientSecret || !safeEqual(clientSecret, clientDoc.client_secret)) {
          return res.status(401).json({
            error: "invalid_client",
            error_description: "Invalid client credentials",
          });
        }
      }
    }

    if (grantType === "authorization_code") {
      const code = String(body.code || "").trim();
      const redirectUri = String(body.redirect_uri || "").trim();
      const codeVerifier = String(body.code_verifier || "").trim();

      if (!code || !codeVerifier) {
        return res.status(400).json({
          error: "invalid_request",
          error_description: "code and code_verifier are required",
        });
      }

      const codeDoc = await db.collection("oauth_codes").findOne({ code });
      if (!codeDoc || codeDoc.used) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "Authorization code is invalid or already used",
        });
      }

      if (new Date(codeDoc.expiresAt) <= new Date()) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "Authorization code has expired",
        });
      }

      if (clientId && codeDoc.clientId && codeDoc.clientId !== clientId) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "client_id mismatch",
        });
      }

      if (redirectUri && codeDoc.redirectUri && codeDoc.redirectUri !== redirectUri) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "redirect_uri mismatch",
        });
      }

      if (!verifyPkceS256(codeVerifier, codeDoc.codeChallenge)) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "PKCE verification failed",
        });
      }

      // Mark authorization code as used (single-use per OAuth 2.1)
      await db
        .collection("oauth_codes")
        .updateOne({ _id: codeDoc._id }, { $set: { used: true, usedAt: new Date() } });

      const accessToken = randomToken(32);
      const refreshToken = randomToken(32);
      const now = Date.now();

      await db.collection("oauth_tokens").insertOne({
        clientId: codeDoc.clientId,
        user: codeDoc.user,
        scope: codeDoc.scope || "crm:full",
        resource: codeDoc.resource || "",
        accessTokenHash: hashToken(accessToken),
        refreshTokenHash: hashToken(refreshToken),
        revoked: false,
        expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
        refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
        createdAt: new Date(),
      });

      return res.status(200).json({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: refreshToken,
        scope: codeDoc.scope || "crm:full",
      });
    }

    if (grantType === "refresh_token") {
      const incomingRefresh = String(body.refresh_token || "").trim();
      if (!incomingRefresh) {
        return res.status(400).json({
          error: "invalid_request",
          error_description: "refresh_token is required",
        });
      }

      const tokenDoc = await db.collection("oauth_tokens").findOne({
        refreshTokenHash: hashToken(incomingRefresh),
        revoked: { $ne: true },
      });

      if (!tokenDoc) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "Invalid refresh_token",
        });
      }

      if (tokenDoc.refreshExpiresAt && new Date(tokenDoc.refreshExpiresAt) <= new Date()) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "refresh_token has expired",
        });
      }

      // Rotate both access and refresh tokens
      await db
        .collection("oauth_tokens")
        .updateOne({ _id: tokenDoc._id }, { $set: { revoked: true, rotatedAt: new Date() } });

      const newAccess = randomToken(32);
      const newRefresh = randomToken(32);
      const now = Date.now();

      await db.collection("oauth_tokens").insertOne({
        clientId: tokenDoc.clientId,
        user: tokenDoc.user,
        scope: tokenDoc.scope || "crm:full",
        resource: tokenDoc.resource || "",
        accessTokenHash: hashToken(newAccess),
        refreshTokenHash: hashToken(newRefresh),
        revoked: false,
        expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
        refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
        createdAt: new Date(),
      });

      return res.status(200).json({
        access_token: newAccess,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: newRefresh,
        scope: tokenDoc.scope || "crm:full",
      });
    }

    return res.status(400).json({
      error: "unsupported_grant_type",
      error_description: `Unsupported grant_type: ${grantType}`,
    });
  } catch (err) {
    console.error("OAuth token error:", err);
    return res.status(500).json({
      error: "server_error",
      error_description: err.message || "Token issuance failed",
    });
  }
}
