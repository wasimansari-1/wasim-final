// lib/mcp-oauth.js
import crypto from "crypto";
import { getDb } from "./api-helpers.js";

export const OAUTH_SCOPES = ["crm:full"];
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 365; // 1 year
export const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Accept, x-api-key, Mcp-Session-Id, MCP-Protocol-Version"
  );
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
}

export function getBaseUrl(req) {
  const configured = String(process.env.MCP_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;

  const xfHost = String(req?.headers?.["x-forwarded-host"] || "").split(",")[0].trim();
  const host = xfHost || String(req?.headers?.host || "localhost:3000").trim();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const xfProto = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim();
  const proto = xfProto || (isLocal ? "http" : "https");

  return `${proto}://${host}`;
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashToken(raw) {
  return crypto.createHash("sha256").update(String(raw || "")).digest("hex");
}

export function base64UrlSha256(input) {
  return crypto.createHash("sha256").update(String(input || "")).digest("base64url");
}

export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPkceS256(codeVerifier, codeChallenge) {
  if (!codeVerifier || !codeChallenge) return false;
  const computed = base64UrlSha256(codeVerifier);
  return safeEqual(computed, codeChallenge);
}

export function isAllowedRedirectUri(uriStr) {
  try {
    const parsed = new URL(uriStr);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function verifyMcpAuth(req) {
  const authHeader = String(req.headers?.authorization || "").trim();
  const apiKeyHeader = String(req.headers?.["x-api-key"] || "").trim();

  let bearer = "";
  if (/^Bearer\s+/i.test(authHeader)) {
    bearer = authHeader.replace(/^Bearer\s+/i, "").trim();
  } else if (apiKeyHeader) {
    bearer = apiKeyHeader;
  }

  if (!bearer) {
    return { ok: false, error: "missing_token" };
  }

  // Optional static MCP_API_KEY env var for Claude Desktop / automation scripts
  const staticKey = String(process.env.MCP_API_KEY || "").trim();
  if (staticKey && safeEqual(bearer, staticKey)) {
    return {
      ok: true,
      authType: "api_key",
      user: { id: "mcp-api-key", username: "admin", role: "admin" },
    };
  }

  // Check OAuth access token in MongoDB
  try {
    const db = await getDb();
    const tokenHash = hashToken(bearer);
    const tokenDoc = await db.collection("oauth_tokens").findOne({
      accessTokenHash: tokenHash,
      revoked: { $ne: true },
    });

    if (!tokenDoc) {
      return { ok: false, error: "invalid_token" };
    }

    if (tokenDoc.expiresAt && new Date(tokenDoc.expiresAt) <= new Date()) {
      return { ok: false, error: "token_expired" };
    }

    return {
      ok: true,
      authType: "oauth",
      clientId: tokenDoc.clientId,
      scope: tokenDoc.scope || "crm:full",
      user: tokenDoc.user || { id: "admin", username: "admin", role: "admin" },
    };
  } catch (err) {
    console.error("MCP auth verification error:", err);
    return { ok: false, error: "auth_error" };
  }
}

export function buildWwwAuthenticateHeader(req, error = "") {
  const baseUrl = getBaseUrl(req);
  const metadataUrl = `${baseUrl}/.well-known/oauth-protected-resource`;
  if (error && error !== "missing_token") {
    return `Bearer error="invalid_token", resource_metadata="${metadataUrl}", scope="crm:full"`;
  }
  return `Bearer resource_metadata="${metadataUrl}", scope="crm:full"`;
}
