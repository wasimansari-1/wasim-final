// pages/api/mcp.js
import {
  buildWwwAuthenticateHeader,
  setCorsHeaders,
  verifyMcpAuth,
} from "../../lib/mcp-oauth.js";
import { MCP_TOOLS, executeMcpTool } from "../../lib/mcp-tools.js";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

async function handleRpcMessage(msg, user) {
  if (!msg || typeof msg !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const { id, method, params } = msg;

  // Notifications have no id -> no JSON-RPC response body
  if (id === undefined && typeof method === "string" && method.startsWith("notifications/")) {
    return null;
  }

  if (method === "initialize") {
    const requestedVersion = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
      ? requestedVersion
      : "2025-03-26";

    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: "chimney-solutions-crm",
          version: "1.0.0",
        },
        instructions:
          "Full-access admin MCP server for Chimney Solutions CRM. Manage calls (including Chimney Solutions / TKS brands), customers, service forms, technicians, payments, daily WhatsApp reports, 6M/9M/12M/15M service reminders, bulk campaigns, push notifications, settings, and read-only analytics.",
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};

    if (!toolName) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Missing tool name" },
      };
    }

    try {
      const result = await executeMcpTool(toolName, toolArgs, user);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: `Error executing ${toolName}: ${err.message || String(err)}`,
            },
          ],
          isError: true,
        },
      };
    }
  }

  if (method === "resources/list") {
    return { jsonrpc: "2.0", id, result: { resources: [] } };
  }

  if (method === "prompts/list") {
    return { jsonrpc: "2.0", id, result: { prompts: [] } };
  }

  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "DELETE") {
    return res.status(200).json({ ok: true });
  }

  // Verify OAuth Bearer token or static MCP_API_KEY
  const auth = await verifyMcpAuth(req);
  if (!auth.ok) {
    res.setHeader("WWW-Authenticate", buildWwwAuthenticateHeader(req, auth.error));
    return res.status(401).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: "Unauthorized: valid OAuth Bearer token or MCP API key required",
      },
    });
  }

  if (req.method === "GET") {
    // Stateless Streamable HTTP MCP server does not hold an unsolicited SSE channel
    res.setHeader("Allow", "POST, DELETE, OPTIONS");
    return res.status(405).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000, message: "Use POST for MCP Streamable HTTP requests" },
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, DELETE, OPTIONS");
    return res.status(405).end();
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;

    if (Array.isArray(body)) {
      const responses = [];
      for (const item of body) {
        const out = await handleRpcMessage(item, auth.user);
        if (out !== null) responses.push(out);
      }
      if (responses.length === 0) return res.status(202).end();
      return res.status(200).json(responses);
    }

    const out = await handleRpcMessage(body, auth.user);
    if (out === null) {
      return res.status(202).end();
    }
    return res.status(200).json(out);
  } catch (err) {
    console.error("MCP endpoint error:", err);
    return res.status(400).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  }
}
