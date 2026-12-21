// pages/api/oauth/protected-resource.js
import { getBaseUrl, OAUTH_SCOPES, setCorsHeaders } from "../../../lib/mcp-oauth.js";

export default function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const baseUrl = getBaseUrl(req);

  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    resource: `${baseUrl}/api/mcp`,
    authorization_servers: [baseUrl],
    scopes_supported: OAUTH_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Chimney Solutions CRM MCP",
    resource_documentation: `${baseUrl}/api/mcp`,
  });
}
