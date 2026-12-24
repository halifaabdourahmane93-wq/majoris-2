// MAJORIS 2.0 — Bidirectional Model Context Protocol (MCP) Server.
// Supports Streamable HTTP (2025-03-26 & 2024-11-05) and clean stdio JSON-RPC 2.0.
// Implements initialize, notifications/initialized, ping, tools/*, resources/*, prompts/*.

import readline from 'node:readline';
import crypto from 'node:crypto';
import { PERSONAS } from './llm.mjs';
import { WORKFLOW_CATALOG } from './tools.mjs';

const SUPPORTED_PROTOCOLS = ['2025-03-26', '2024-11-05'];

export class McpServer {
  constructor({ tools = {}, mcpClient = null, memory = null, scheduler = null, sessions = null, policy = null, version = '2.2.0', onEvent = null } = {}) {
    this.tools = tools;
    this.mcpClient = mcpClient;
    this.memory = memory;
    this.scheduler = scheduler;
    this.sessions = sessions;
    this.policy = policy;
    this.version = version;
    this.onEvent = onEvent;
    this.httpSessions = new Set();
  }

  #negotiateProtocol(requested) {
    if (requested && SUPPORTED_PROTOCOLS.includes(requested)) return requested;
    return SUPPORTED_PROTOCOLS[0];
  }

  #listTools() {
    return Object.entries(this.tools).map(([name, def]) => ({
      name,
      description: def.description || name,
      inputSchema: def.inputSchema && typeof def.inputSchema === 'object'
        ? def.inputSchema
        : { type: 'object', additionalProperties: true },
    }));
  }

  #listResources() {
    const resources = [
      { uri: 'majoris://memory/list', name: 'Semantic Memory', description: 'Indexed local knowledge entries', mimeType: 'application/json' },
      { uri: 'majoris://missions/list', name: 'Autonomous Missions', description: '24/7 scheduled missions and triggers', mimeType: 'application/json' },
      { uri: 'majoris://workflows/catalog', name: 'Workflow Playbooks', description: 'Built-in autonomous multi-step playbooks', mimeType: 'application/json' },
      { uri: 'majoris://sessions/list', name: 'Dialogue Sessions', description: 'Persistent multi-turn dialogue sessions', mimeType: 'application/json' },
    ];
    return resources;
  }

  async #readResource(uri) {
    if (uri === 'majoris://memory/list') {
      const items = this.memory ? this.memory.list({ limit: 50 }) : [];
      return [{ uri, mimeType: 'application/json', text: JSON.stringify(items, null, 2) }];
    }
    if (uri === 'majoris://missions/list') {
      const list = this.scheduler ? this.scheduler.list() : [];
      return [{ uri, mimeType: 'application/json', text: JSON.stringify(list, null, 2) }];
    }
    if (uri === 'majoris://workflows/catalog') {
      return [{ uri, mimeType: 'application/json', text: JSON.stringify(WORKFLOW_CATALOG, null, 2) }];
    }
    if (uri === 'majoris://sessions/list') {
      const list = this.sessions ? this.sessions.list({ limit: 50 }) : [];
      return [{ uri, mimeType: 'application/json', text: JSON.stringify(list, null, 2) }];
    }
    return null;
  }

  #listPrompts() {
    return Object.entries(PERSONAS).map(([id, def]) => ({
      name: `persona-${id}`,
      description: `MAJORIS 2.0 persona prompt: ${def.label}`,
      arguments: [
        { name: 'lang', description: 'en or fr', required: false },
      ],
    }));
  }

  #getPrompt(name, args = {}) {
    const id = String(name || '').replace(/^persona-/, '');
    const p = PERSONAS[id];
    if (!p) return null;
    const lang = args?.lang === 'fr' ? 'fr' : 'en';
    return {
      description: p.label,
      messages: [
        { role: 'user', content: { type: 'text', text: lang === 'fr' ? p.fr : p.en } },
      ],
    };
  }

  /**
   * Handle a single JSON-RPC 2.0 message.
   * Returns { status: 202, body: null } for notifications, or { status: 200, body, sessionId? }.
   */
  async handleMessage(rpc, { sessionId = null } = {}) {
    if (!rpc || typeof rpc !== 'object' || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return {
        status: 400,
        body: { jsonrpc: '2.0', id: rpc?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' } },
      };
    }

    const isNotification = rpc.id === undefined;
    const id = rpc.id ?? null;

    if (rpc.method === 'notifications/initialized' || rpc.method.startsWith('notifications/')) {
      return { status: 202, body: null, sessionId };
    }

    if (isNotification) {
      return { status: 202, body: null, sessionId };
    }

    if (rpc.method === 'initialize') {
      const nextSid = sessionId || `mcp_${crypto.randomBytes(6).toString('hex')}`;
      this.httpSessions.add(nextSid);
      return {
        status: 200,
        sessionId: nextSid,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: this.#negotiateProtocol(rpc.params?.protocolVersion),
            serverInfo: { name: 'majoris-2', version: this.version },
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
          },
        },
      };
    }

    if (rpc.method === 'ping') {
      return { status: 200, sessionId, body: { jsonrpc: '2.0', id, result: {} } };
    }

    if (rpc.method === 'tools/list') {
      const localTools = this.#listTools();
      let extTools = [];
      if (this.mcpClient && typeof this.mcpClient.listAllTools === 'function') {
        try {
          const rawExt = await this.mcpClient.listAllTools();
          extTools = rawExt.map((t) => ({
            name: t.name,
            description: t.description || t.name,
            inputSchema: t.inputSchema && typeof t.inputSchema === 'object'
              ? t.inputSchema
              : { type: 'object', additionalProperties: true },
          }));
        } catch { extTools = []; }
      }
      return { status: 200, sessionId, body: { jsonrpc: '2.0', id, result: { tools: [...localTools, ...extTools] } } };
    }

    if (rpc.method === 'tools/call') {
      const toolName = rpc.params?.name;
      const toolArgs = rpc.params?.arguments || {};
      if (!toolName || typeof toolName !== 'string') {
        return {
          status: 200,
          sessionId,
          body: { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: tool name is required' } },
        };
      }
      const toolDef = this.tools[toolName];
      const isExternal = !toolDef && this.mcpClient && String(toolName || '').startsWith('mcp.');
      if (!toolDef && !isExternal) {
        return {
          status: 200,
          sessionId,
          body: { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } },
        };
      }

      if (this.policy) {
        const cls = this.policy.classifyTool(toolName, toolArgs);
        if (cls.risk === 'deny') {
          return {
            status: 200,
            sessionId,
            body: {
              jsonrpc: '2.0',
              id,
              result: {
                isError: true,
                content: [{ type: 'text', text: `Policy denied ${toolName}: ${cls.reason}` }],
              },
            },
          };
        }
      }

      const t0 = Date.now();
      try {
        const output = isExternal
          ? await this.mcpClient.callTool(toolName, toolArgs)
          : await toolDef.run(toolArgs, { source: 'mcp', sessionId });
        const durationMs = Date.now() - t0;
        this.onEvent?.({
          id: `evt_${crypto.randomBytes(3).toString('hex')}`,
          ts: new Date().toISOString(),
          kind: 'tool.result',
          title: `MCP ${toolName}`,
          detail: `Completed in ${durationMs}ms`,
          tool: `mcp:${toolName}`,
          durationMs,
        });
        if (isExternal) {
          return {
            status: 200,
            sessionId,
            body: {
              jsonrpc: '2.0',
              id,
              result: {
                isError: Boolean(output?.isError),
                durationMs,
                content: Array.isArray(output?.content)
                  ? output.content
                  : [{ type: 'text', text: JSON.stringify(output, null, 2) }],
              },
            },
          };
        }
        return {
          status: 200,
          sessionId,
          body: {
            jsonrpc: '2.0',
            id,
            result: {
              isError: false,
              durationMs,
              content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
            },
          },
        };
      } catch (err) {
        const durationMs = Date.now() - t0;
        return {
          status: 200,
          sessionId,
          body: {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              durationMs,
              content: [{ type: 'text', text: `Error: ${err?.message || String(err)}` }],
            },
          },
        };
      }
    }

    if (rpc.method === 'resources/list') {
      return { status: 200, sessionId, body: { jsonrpc: '2.0', id, result: { resources: this.#listResources() } } };
    }

    if (rpc.method === 'resources/read') {
      const uri = rpc.params?.uri || '';
      const contents = await this.#readResource(uri);
      if (!contents) {
        return {
          status: 200,
          sessionId,
          body: { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } },
        };
      }
      return { status: 200, sessionId, body: { jsonrpc: '2.0', id, result: { contents } } };
    }

    if (rpc.method === 'prompts/list') {
      return { status: 200, sessionId, body: { jsonrpc: '2.0', id, result: { prompts: this.#listPrompts() } } };
    }

    if (rpc.method === 'prompts/get') {
      const prompt = this.#getPrompt(rpc.params?.name, rpc.params?.arguments || {});
      if (!prompt) {
        return {
          status: 200,
          sessionId,
          body: { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown prompt: ${rpc.params?.name}` } },
        };
      }
      return { status: 200, sessionId, body: { jsonrpc: '2.0', id, result: prompt } };
    }

    return {
      status: 200,
      sessionId,
      body: { jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported MCP method: ${rpc.method}` } },
    };
  }

  deleteSession(sessionId) {
    if (!sessionId) return false;
    return this.httpSessions.delete(sessionId);
  }

  /**
   * Run clean JSON-RPC 2.0 over stdin/stdout (zero banners or logs on stdout).
   */
  runStdio() {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', async (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
        return;
      }
      const res = await this.handleMessage(parsed);
      if (res.body !== null && res.body !== undefined) {
        process.stdout.write(`${JSON.stringify(res.body)}\n`);
      }
    });
    return rl;
  }
}
