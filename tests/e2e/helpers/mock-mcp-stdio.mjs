#!/usr/bin/env node
/**
 * Minimal zero-dependency ESM MCP stdio server for external MCP Client E2E tests.
 * Reads line-delimited JSON-RPC 2.0 requests on stdin and writes responses on stdout.
 */
import readline from 'node:readline';

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

function writeMessage(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

rl.on('line', (raw) => {
  const line = raw.trim();
  if (!line) return;

  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    writeMessage({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }

  const { id, method, params = {} } = msg;

  // Notifications have no id and MUST NOT produce stdout output
  if (id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    writeMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'mock-mcp-stdio', version: '1.0.0' },
        capabilities: { tools: {}, resources: {}, prompts: {} },
      },
    });
    return;
  }

  if (method === 'ping') {
    writeMessage({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    writeMessage({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'stdio_echo',
            description: 'Echoes text back over MCP stdio transport',
            inputSchema: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'Text to echo' },
              },
              required: ['text'],
            },
            annotations: { readOnlyHint: true },
          },
          {
            name: 'stdio_mutate',
            description: 'Destructive mock tool for policy verification',
            inputSchema: {
              type: 'object',
              properties: {
                target: { type: 'string' },
              },
              required: ['target'],
            },
            annotations: { destructiveHint: true },
          },
        ],
      },
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};
    if (toolName === 'stdio_echo') {
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `STDIO_ECHO:${String(args.text ?? '')}` }],
          isError: false,
        },
      });
      return;
    }
    if (toolName === 'stdio_mutate') {
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `STDIO_MUTATED:${String(args.target ?? '')}` }],
          isError: false,
        },
      });
      return;
    }
    writeMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32602, message: `Unknown tool: ${toolName}` },
    });
    return;
  }

  writeMessage({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
});
