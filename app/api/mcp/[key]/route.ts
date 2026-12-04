import { callTool, ToolInputError, TOOLS } from "../../../../db/brain-dump-tools";
import { isValidSyncKey, SyncError } from "../../../../db/sync-space";

/**
 * A small Model Context Protocol server (Streamable HTTP, JSON responses) so
 * Claude can read and organize the Brain Dump. The secret sync key in the URL
 * is the only credential: anyone with this link can see and change the tasks.
 */

export const dynamic = "force-dynamic";

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "Stay With It is a gentle focus timer. Use get_brain_dump to see the user's tasks, start_task to pull one into Today's Focus, add_tasks to capture new ones, and update_task to organize them. Priority 1 is the highest and 9 the lowest. Keep language calm and non-judgmental: tasks are never failures, and Released is a valid choice.";

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const rpcResult = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handle(key: string, message: RpcRequest) {
  const { id, method, params = {} } = message;
  const isNotification = id === undefined;

  switch (method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return rpcResult(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "stay-with-it", title: "Stay With It", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping": return rpcResult(id, {});
    case "tools/list": return rpcResult(id, { tools: TOOLS });
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
      try {
        const output = await callTool(key, name, args);
        return rpcResult(id, { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output, isError: false });
      } catch (error) {
        if (error instanceof ToolInputError || error instanceof SyncError) {
          return rpcResult(id, { content: [{ type: "text", text: error.message }], isError: true });
        }
        return rpcResult(id, { content: [{ type: "text", text: "The Brain Dump could not be reached just now. Please try again." }], isError: true });
      }
    }
    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  if (!isValidSyncKey(key)) return Response.json(rpcError(null, -32001, "This connector link is not valid."), { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }

  const messages = Array.isArray(body) ? body as RpcRequest[] : [body as RpcRequest];
  const responses = (await Promise.all(messages.map((message) => handle(key, message)))).filter(Boolean);
  if (!responses.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? responses : responses[0], { headers: { "cache-control": "no-store" } });
}

export async function GET() {
  return new Response("This endpoint accepts MCP requests over POST.", { status: 405, headers: { allow: "POST" } });
}

export async function DELETE() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
