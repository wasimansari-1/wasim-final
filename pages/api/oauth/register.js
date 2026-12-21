// pages/api/oauth/register.js
import { getDb } from "../../../lib/api-helpers.js";
import {
  isAllowedRedirectUri,
  randomToken,
  setCorsHeaders,
} from "../../../lib/mcp-oauth.js";

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "invalid_request", error_description: "POST required" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];

    if (redirectUris.length === 0) {
      return res.status(400).json({
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be a non-empty array",
      });
    }

    for (const uri of redirectUris) {
      if (!isAllowedRedirectUri(uri)) {
        return res.status(400).json({
          error: "invalid_redirect_uri",
          error_description: `Disallowed redirect_uri: ${uri}`,
        });
      }
    }

    const authMethod = body.token_endpoint_auth_method || "none";
    const clientId = `cs_mcp_${randomToken(16)}`;
    const clientSecret = authMethod === "none" ? undefined : randomToken(24);
    const clientName = String(body.client_name || "Claude MCP Client").trim().slice(0, 120);
    const grantTypes = Array.isArray(body.grant_types)
      ? body.grant_types
      : ["authorization_code", "refresh_token"];
    const responseTypes = Array.isArray(body.response_types)
      ? body.response_types
      : ["code"];

    const db = await getDb();
    const doc = {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: grantTypes,
      response_types: responseTypes,
      token_endpoint_auth_method: authMethod,
      scope: String(body.scope || "crm:full"),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      createdAt: new Date(),
    };

    await db.collection("oauth_clients").insertOne(doc);

    res.setHeader("Cache-Control", "no-store");
    return res.status(201).json({
      client_id: doc.client_id,
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
      client_name: doc.client_name,
      redirect_uris: doc.redirect_uris,
      grant_types: doc.grant_types,
      response_types: doc.response_types,
      token_endpoint_auth_method: doc.token_endpoint_auth_method,
      scope: doc.scope,
      client_id_issued_at: doc.client_id_issued_at,
    });
  } catch (err) {
    console.error("OAuth DCR error:", err);
    return res.status(500).json({
      error: "server_error",
      error_description: err.message || "Client registration failed",
    });
  }
}
