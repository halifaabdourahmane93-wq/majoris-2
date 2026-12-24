// MAJORIS 2.0 — Glass-Box 3-Tier Safety Policy Engine, Canonical Workspace Jail & SSRF Guard (zero dependencies).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const VALID_AUTONOMY_MODES = new Set(['supervised', 'balanced', 'autonomous']);
const VALID_DECISIONS = new Set(['allow_once', 'allow_session', 'deny']);
const MAX_SYMLINK_HOPS = 40;

const SAFE_TOOLS = new Set([
  'sys.telemetry',
  'live.weather',
  'sys.processes',
  'fs.list',
  'fs.read',
  'fs.glob',
  'fs.search',
  'git.status',
  'git.log',
  'git.diff',
  'git.show',
  'web.fetch',
  'web.search',
  'media.transpose',
  'os.clipboard.read',
  'os.notify',
  'os.hardware',
  'notes.create',
  'notes.read',
  'notes.list',
  'math.eval',
  'memory.save',
  'memory.search',
  'memory.graph',
  'memory.index_folder',
  'mission.list',
  'workflow.list',
]);

const CONFIRM_TOOLS = new Set([
  'fs.write',
  'fs.patch',
  'code.run',
  'shell.exec',
  'os.clipboard.write',
  'notes.delete',
  'mission.create',
  'mission.run',
  'mission.toggle',
  'mission.delete',
  'workflow.create',
  'workflow.run',
  'workflow.delete',
]);

const INTERNAL_EXACT_HOSTS = new Set([
  'localhost',
  'metadata',
  'metadata.goog',
  'metadata.google.internal',
  'instance-data',
  'kubernetes.default',
  'kubernetes.default.svc',
  'kubernetes.default.svc.cluster.local',
]);

const INTERNAL_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.home.arpa',
  '.lan',
  '.intranet',
  '.corp',
];

const SECRET_EXACT_KEYS = new Set([
  'MAJORIS_TOKEN',
  'MAJORIS_SECRET',
  'MAJORIS_API_KEY',
  'MAJORIS_AUTH_TOKEN',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'NPM_TOKEN',
  'PYPI_TOKEN',
  'HF_TOKEN',
  'HUGGINGFACE_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'ELEVENLABS_API_KEY',
  'GROQ_API_KEY',
  'MISTRAL_API_KEY',
  'OPENROUTER_API_KEY',
  'DEEPSEEK_API_KEY',
  'DATABASE_URL',
  'REDIS_URL',
  'MYSQL_PWD',
  'PGPASSWORD',
]);

const SECRET_KEY_RE = /(?:^|_)(?:TOKEN|SECRET|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|PASSWORD|PASSWD|CREDENTIAL|CREDENTIALS|AUTH_?TOKEN|BEARER|COOKIE|SESSION_?ID|SESSION_?TOKEN|SIGNING_?KEY|ENCRYPTION_?KEY|MASTER_?KEY|CLIENT_?SECRET|WEBHOOK_?SECRET|PAT|JWT)(?:$|_)/;
const SECRET_PREFIX_RE = /^(?:MAJORIS_(?:TOKEN|SECRET|AUTH|API_KEY|WEBHOOK)|OPENAI_|ANTHROPIC_|GEMINI_|ELEVENLABS_|OPENROUTER_|GROQ_|MISTRAL_|DEEPSEEK_|AWS_SECRET|AWS_SESSION|GH_TOKEN|GITHUB_TOKEN|STRIPE_SECRET)/;

const SYSTEM_ROOT_SUBTREE_RE = /^\/(?:etc|usr|bin|sbin|boot|lib|lib64|var|sys|proc|dev|root|System|Windows)(?:\/|$)/i;
const HOME_ROOT_RE = /^\/home(?:\/\*?)?$/i;

export class PolicyError extends Error {
  constructor(code, message) {
    super(message || String(code || 'Policy violation'));
    this.name = 'PolicyError';
    this.code = String(code || 'POLICY_ERROR');
  }
}

function canonicalizeRoot(dirPath) {
  const abs = path.resolve(String(dirPath || process.cwd()));
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function isWithinRoot(candidate, root) {
  const rel = path.relative(root, candidate);
  return (
    rel === '' ||
    (!path.isAbsolute(rel) &&
      rel !== '..' &&
      !rel.startsWith(`..${path.sep}`) &&
      !rel.startsWith('../'))
  );
}

function resolveCanonicalWithDanglingSymlinks(absPath) {
  try {
    return fs.realpathSync(absPath);
  } catch (err) {
    if (err && err.code === 'ELOOP') {
      throw new PolicyError('PATH_INVALID', 'Symlink loop detected while resolving path.');
    }
    if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) {
      throw err;
    }
  }

  let current = absPath;
  let hops = 0;

  while (true) {
    let probe = current;
    const tail = [];
    let restarted = false;

    while (true) {
      let lstat = null;
      try {
        lstat = fs.lstatSync(probe);
      } catch (err) {
        if (err && err.code === 'ELOOP') {
          throw new PolicyError('PATH_INVALID', 'Symlink loop detected while resolving path.');
        }
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
          const parent = path.dirname(probe);
          if (parent === probe) {
            return tail.length ? path.join(probe, ...tail) : probe;
          }
          tail.unshift(path.basename(probe));
          probe = parent;
          continue;
        }
        throw err;
      }

      if (lstat.isSymbolicLink()) {
        hops += 1;
        if (hops > MAX_SYMLINK_HOPS) {
          throw new PolicyError('PATH_INVALID', 'Symlink loop detected (maximum hop limit exceeded).');
        }
        const linkTarget = fs.readlinkSync(probe);
        const resolvedBase = path.isAbsolute(linkTarget)
          ? path.resolve(linkTarget)
          : path.resolve(path.dirname(probe), linkTarget);
        current = tail.length ? path.join(resolvedBase, ...tail) : resolvedBase;
        restarted = true;
        break;
      }

      let realBase = probe;
      try {
        realBase = fs.realpathSync(probe);
      } catch (err) {
        if (err && err.code === 'ELOOP') {
          throw new PolicyError('PATH_INVALID', 'Symlink loop detected while resolving path.');
        }
      }
      return tail.length ? path.join(realBase, ...tail) : realBase;
    }

    if (!restarted) {
      return current;
    }

    try {
      return fs.realpathSync(current);
    } catch (err) {
      if (err && err.code === 'ELOOP') {
        throw new PolicyError('PATH_INVALID', 'Symlink loop detected while resolving path.');
      }
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) {
        throw err;
      }
    }
  }
}

function normalizeShellCommand(raw) {
  let s = String(raw || '');
  // Remove empty quotes used for command obfuscation (e.g., r''m, r""m)
  s = s.replace(/''|""/g, '');
  // Remove POSIX backslash character escapes outside Windows drive paths (e.g., r\m -> rm, \rm -> rm)
  s = s.replace(/(^|[^:\\])\\([a-zA-Z])/g, '$1$2');
  // Unwrap short quoted word fragments glued to word characters (e.g., r"m", "r"'m')
  for (let i = 0; i < 3; i++) {
    s = s.replace(/([a-zA-Z0-9_-])(['"])([a-zA-Z0-9_-]{1,8})\2/g, '$1$3');
    s = s.replace(/(['"])([a-zA-Z0-9_-]{1,8})\1([a-zA-Z0-9_-])/g, '$2$3');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function splitShellSegments(cmd) {
  return String(cmd || '')
    .split(/(?:&&|\|\||[;\n|()])/g)
    .map((part) => part.trim())
    .filter(Boolean);
}

function hasCatastrophicRm(cmd) {
  const segments = splitShellSegments(cmd);
  for (const seg of segments) {
    const tokens = seg.split(/\s+/).filter(Boolean);
    let idx = 0;
    while (idx < tokens.length && /^(?:sudo|env|command|nohup|time|nice|ionice|builtin|exec|[A-Za-z_][A-Za-z0-9_]*=.*)$/.test(tokens[idx])) {
      idx += 1;
    }
    if (idx >= tokens.length) continue;
    const bin = tokens[idx].replace(/^['"]|['"]$/g, '');
    if (bin !== 'rm' && !bin.endsWith('/rm')) continue;

    let recursive = false;
    let noPreserveRoot = false;
    let endOfFlags = false;
    const targets = [];

    for (let j = idx + 1; j < tokens.length; j++) {
      const tok = tokens[j].replace(/^['"]|['"]$/g, '');
      if (!endOfFlags && tok === '--') {
        endOfFlags = true;
        continue;
      }
      if (!endOfFlags && tok.startsWith('--')) {
        if (tok === '--recursive') recursive = true;
        if (tok === '--no-preserve-root') noPreserveRoot = true;
        continue;
      }
      if (!endOfFlags && tok.startsWith('-') && tok.length > 1) {
        if (/[rR]/.test(tok)) recursive = true;
        continue;
      }
      targets.push(tok);
    }

    if (noPreserveRoot) return 'Blocked catastrophic rm with --no-preserve-root.';
    if (!recursive) continue;

    for (const rawTarget of targets) {
      const t = rawTarget.replace(/\/+$/, '') || '/';
      if (
        rawTarget === '/' ||
        rawTarget === '/*' ||
        rawTarget === '/.' ||
        rawTarget === '/.*' ||
        t === '/' ||
        rawTarget === '~' ||
        rawTarget === '~/' ||
        rawTarget === '~/*' ||
        rawTarget === '$HOME' ||
        rawTarget === '$HOME/' ||
        rawTarget === '$HOME/*' ||
        rawTarget === '${HOME}' ||
        rawTarget === '${HOME}/' ||
        rawTarget === '${HOME}/*' ||
        SYSTEM_ROOT_SUBTREE_RE.test(rawTarget) ||
        SYSTEM_ROOT_SUBTREE_RE.test(t) ||
        HOME_ROOT_RE.test(rawTarget) ||
        HOME_ROOT_RE.test(t) ||
        /^[a-zA-Z]:[\\/]?$/.test(rawTarget) ||
        /^[a-zA-Z]:[\\/](?:Windows|System32|Users|Program Files)/i.test(rawTarget)
      ) {
        return `Blocked catastrophic recursive deletion targeting "${rawTarget}".`;
      }
    }
  }
  return null;
}

function checkCatastrophicShell(rawCmd) {
  const variants = [
    String(rawCmd || '').replace(/\s+/g, ' ').trim(),
    normalizeShellCommand(rawCmd),
  ];

  for (const cmd of variants) {
    if (!cmd) continue;

    const rmReason = hasCatastrophicRm(cmd);
    if (rmReason) return rmReason;

    if (/\bfind\s+\/(?:\s|$)[\s\S]*?(?:-delete\b|-exec\s+rm\b)/.test(cmd)) {
      return 'Blocked catastrophic root filesystem find-delete command.';
    }
    if (/\b(?:rd|rmdir)\b[\s\S]*?\/s\b[\s\S]*?[a-zA-Z]:[\\/]\s*(?:$|[;&|])/i.test(cmd)) {
      return 'Blocked catastrophic Windows drive deletion command.';
    }
    if (/\bformat\s+[a-zA-Z]:/i.test(cmd)) {
      return 'Blocked disk format command.';
    }
    if (/\bRemove-Item\b[\s\S]*?-Recurse\b[\s\S]*?(?:[a-zA-Z]:[\\/]\s*(?:$|[;&|])|\/(?:\s|$))/i.test(cmd)) {
      return 'Blocked catastrophic recursive Remove-Item command.';
    }
    if (/(?:^|[;&|(\s])(?:sudo\s+)?(?:mkfs(?:\.[a-z0-9]+)?|mke2fs|newfs|wipefs|blkdiscard)\b/i.test(cmd)) {
      return 'Blocked filesystem formatting/wiping command.';
    }
    if (/(?:^|[;&|(\s])(?:sudo\s+)?(?:fdisk|parted|gdisk|sfdisk|shred)\b[\s\S]*?\/dev\//i.test(cmd)) {
      return 'Blocked raw device partitioning/shredding command.';
    }
    if (/\bdd\b[\s\S]*?(?:\bof=\/dev\/(?!null\b|stdout\b|stderr\b|fd\/)|\bif=\/dev\/(?:sd|hd|vd|nvme|mmcblk|disk|mem|kmem))/i.test(cmd)) {
      return 'Blocked raw block-device dd operation.';
    }
    if (/\bdd\s+if=/i.test(cmd) && /\bof=(?:\/dev\/|\/etc\/|\/boot\/)/i.test(cmd)) {
      return 'Blocked destructive dd device/system write.';
    }
    if (/(?:^|[^>])>\s*\/dev\/(?:sd|nvme|hd|vd|mmcblk|disk|mem|kmem|loop)/i.test(cmd)) {
      return 'Blocked direct redirection to raw system block/memory device.';
    }
    if (/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/.test(cmd)) {
      return 'Blocked shell fork bomb pattern.';
    }
    if (/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*\)\s*\{\s*\1\s*\|\s*\1\s*&\s*\}/.test(cmd)) {
      return 'Blocked recursive shell fork bomb pattern.';
    }
    if (/\b(?:curl|wget|fetch)\b[^|;&\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ksh|ash|fish|python3?|node|perl|ruby|pwsh|powershell)\b/i.test(cmd)) {
      return 'Blocked remote script pipe-to-shell execution.';
    }
    if (/\b(?:sh|bash|zsh|dash)\s+<\(\s*(?:curl|wget)\b/i.test(cmd)) {
      return 'Blocked process-substitution remote script execution.';
    }
    if (/\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|;&\n]*\|\s*(?:iex|Invoke-Expression)\b/i.test(cmd)) {
      return 'Blocked remote PowerShell download-and-execute pipeline.';
    }
    if (/\b(?:chmod|chown)\b[\s\S]*?(?:-R|--recursive)[\s\S]*?\s\/(?:$|\*|\s|(?:etc|usr|bin|sbin|boot|lib|lib64|var|sys|proc|dev|root|home)(?:\/\*?)?(?:\s|$))/.test(cmd)) {
      return 'Blocked recursive permission/ownership change on root or system directory.';
    }
    if (/(?:^|[;&|(\s])(?:sudo\s+)?(?:shutdown|reboot|poweroff|halt)\b/i.test(cmd) || /(?:^|[;&|(\s])(?:sudo\s+)?init\s+[06]\b/i.test(cmd)) {
      return 'Blocked host shutdown/reboot command.';
    }
    if (/>\s*\/proc\/sysrq-trigger\b/i.test(cmd)) {
      return 'Blocked kernel sysrq trigger write.';
    }
  }
  return null;
}

function checkCatastrophicCode(code, language = 'js') {
  const src = String(code || '');
  if (!src.trim()) return null;

  if (/^(?:sh|bash)$/i.test(String(language || ''))) {
    const shReason = checkCatastrophicShell(src);
    if (shReason) return shReason;
  }

  if (/(?:rmSync|rmdirSync|promises\.rm|shutil\.rmtree)\s*\(\s*['"`]\/(?:(?:etc|usr|bin|sbin|boot|lib|lib64|var|sys|proc|dev|root|System|Windows)(?:\/[^'"`]*)?|home(?:\/\*?)?|\*)?['"`]/i.test(src)) {
    return 'Blocked destructive recursive root/system deletion inside code execution.';
  }
  if (/while\s*(?:\(\s*(?:true|1)\s*\)|True\s*:|1\s*:)[\s\S]{0,120}(?:os\.fork\s*\(|child_process[\s\S]{0,40}\.fork\s*\()/i.test(src)) {
    return 'Blocked infinite process fork loop inside code execution.';
  }
  if (/(?:execSync|exec|spawnSync|spawn|os\.system|subprocess\.(?:run|Popen|call))\s*\([\s\S]{0,200}/.test(src)) {
    const quotedStrings = [...src.matchAll(/(['"`])((?:\\.|(?!\1)[^\\]){3,240})\1/g)].map((m) => m[2]);
    for (const q of quotedStrings) {
      const shReason = checkCatastrophicShell(q);
      if (shReason) return `Blocked destructive shell payload inside code execution: ${shReason}`;
    }
  }
  return null;
}

function parseIPv4Part(part) {
  if (!part || !/^[0-9a-fA-FxX]+$/.test(part)) return null;
  let val;
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) {
    val = parseInt(part.slice(2), 16);
  } else if (/^0[0-7]+$/.test(part) && part.length > 1) {
    val = parseInt(part.slice(1), 8);
  } else if (/^\d+$/.test(part)) {
    val = parseInt(part, 10);
  } else {
    return null;
  }
  return Number.isSafeInteger(val) && val >= 0 ? val : null;
}

function parseIPv4ToUint32(host) {
  const s = String(host || '').trim();
  if (!s) return null;
  const parts = s.split('.');
  if (parts.length < 1 || parts.length > 4) return null;

  const nums = [];
  for (const p of parts) {
    const v = parseIPv4Part(p);
    if (v === null) return null;
    nums.push(v);
  }

  let value = 0;
  if (nums.length === 1) {
    if (nums[0] > 0xffffffff) return null;
    value = nums[0];
  } else if (nums.length === 2) {
    if (nums[0] > 0xff || nums[1] > 0xffffff) return null;
    value = ((nums[0] << 24) >>> 0) + nums[1];
  } else if (nums.length === 3) {
    if (nums[0] > 0xff || nums[1] > 0xff || nums[2] > 0xffff) return null;
    value = ((nums[0] << 24) >>> 0) + (nums[1] << 16) + nums[2];
  } else {
    if (nums.some((n) => n > 0xff)) return null;
    value = ((nums[0] << 24) >>> 0) + (nums[1] << 16) + (nums[2] << 8) + nums[3];
  }
  return value >>> 0;
}

function isBlockedIPv4(ipInt) {
  const a = (ipInt >>> 24) & 0xff;
  const b = (ipInt >>> 16) & 0xff;
  const c = (ipInt >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (Loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local / Cloud IMDS)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (Benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

function parseIPv6ToGroups(rawHost) {
  let s = String(rawHost || '').trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (!s || !s.includes(':')) return null;
  if (s.includes('%')) return null;

  // Handle embedded IPv4 tail (e.g., ::ffff:127.0.0.1)
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4ToUint32(tail);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    s = `${s.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dblParts = s.split('::');
  if (dblParts.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
      out.push(parseInt(tok, 16));
    }
    return out;
  };

  let groups;
  if (dblParts.length === 2) {
    const left = parseSide(dblParts[0]);
    const right = parseSide(dblParts[1]);
    if (!left || !right) return null;
    const fill = 8 - (left.length + right.length);
    if (fill < 1) return null;
    groups = [...left, ...new Array(fill).fill(0), ...right];
  } else {
    groups = parseSide(s);
    if (!groups || groups.length !== 8) return null;
  }

  return Uint16Array.from(groups);
}

function isBlockedIPv6(g) {
  const isZero = (start, end) => {
    for (let i = start; i < end; i++) if (g[i] !== 0) return false;
    return true;
  };

  // :: (unspecified) and ::1 (loopback)
  if (isZero(0, 7) && (g[7] === 0 || g[7] === 1)) return true;

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (isZero(0, 6)) {
    const embeddedV4 = ((g[6] << 16) >>> 0) + g[7];
    if (isBlockedIPv4(embeddedV4)) return true;
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6, including Node 22 hex-normalized ::ffff:7f00:1)
  if (isZero(0, 5) && g[5] === 0xffff) {
    const embeddedV4 = ((g[6] << 16) >>> 0) + g[7];
    return isBlockedIPv4(embeddedV4);
  }

  // ::ffff:0:0:0/96 (IPv4-translated)
  if (isZero(0, 4) && g[4] === 0xffff && g[5] === 0) {
    const embeddedV4 = ((g[6] << 16) >>> 0) + g[7];
    return isBlockedIPv4(embeddedV4);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (g[0] === 0x0064 && g[1] === 0xff9b && isZero(2, 6)) {
    const embeddedV4 = ((g[6] << 16) >>> 0) + g[7];
    return isBlockedIPv4(embeddedV4);
  }

  // 64:ff9b:1::/48 (NAT64 local-use prefix)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;

  // 100::/64 (Discard-Only)
  if (g[0] === 0x0100 && isZero(1, 4)) return true;

  // 2001:db8::/32 (Documentation)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;

  // 2002::/16 (6to4 — inspect embedded IPv4 in groups 1..2)
  if (g[0] === 0x2002) {
    const embeddedV4 = ((g[1] << 16) >>> 0) + g[2];
    if (isBlockedIPv4(embeddedV4)) return true;
  }

  // fc00::/7 (Unique Local Address)
  if ((g[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-local) and fec0::/10 (Site-local deprecated)
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((g[0] & 0xff00) === 0xff00) return true;

  return false;
}

function extractRawHostFromUrl(rawUrl) {
  const m = String(rawUrl || '').trim().match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]+)/);
  if (!m) return '';
  let authority = m[1];
  const atIdx = authority.lastIndexOf('@');
  if (atIdx !== -1) authority = authority.slice(atIdx + 1);
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    return end !== -1 ? authority.slice(0, end + 1) : authority;
  }
  const colonIdx = authority.indexOf(':');
  return colonIdx !== -1 ? authority.slice(0, colonIdx) : authority;
}

function buildPreview(toolName, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  let detail = '';
  if (toolName === 'shell.exec') detail = String(a.command || '');
  else if (toolName === 'code.run') detail = `${a.language || 'js'}: ${String(a.code || '')}`;
  else if (toolName.startsWith('fs.')) detail = String(a.filePath || a.dir || a.pattern || a.query || '');
  else if (toolName === 'web.fetch' || toolName === 'media.transpose') detail = String(a.url || a.filePath || a.title || '');
  else if (toolName.startsWith('mission.') || toolName.startsWith('workflow.')) detail = String(a.name || a.id || a.workflowId || a.prompt || '');
  else if (toolName.startsWith('notes.')) detail = String(a.fileName || a.title || '');
  else detail = Object.keys(a).length ? JSON.stringify(a) : '';
  const clean = detail.replace(/\s+/g, ' ').trim();
  return clean ? `${toolName}: ${clean.slice(0, 140)}` : toolName;
}

export class PolicyEngine {
  constructor({ workspaceRoot = process.cwd(), allowedPaths = [], autonomyMode = 'balanced', onEvent = null } = {}) {
    this.workspaceRoot = canonicalizeRoot(workspaceRoot);
    const roots = [this.workspaceRoot];
    if (Array.isArray(allowedPaths)) {
      for (const p of allowedPaths) {
        if (typeof p === 'string' && p.trim()) {
          const canon = canonicalizeRoot(p);
          if (!roots.includes(canon)) roots.push(canon);
        }
      }
    }
    this.allowedRoots = roots;
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;
    this.autonomyMode = 'balanced';
    this._pending = new Map();
    this._sessionAllowlist = new Set();
    this.setAutonomyMode(autonomyMode, { silent: true });
  }

  setAutonomyMode(mode, { silent = false } = {}) {
    const normalized = String(mode || '').trim().toLowerCase();
    if (!VALID_AUTONOMY_MODES.has(normalized)) {
      throw new PolicyError('INVALID_AUTONOMY_MODE', `Invalid autonomy mode "${mode}". Expected one of: supervised, balanced, autonomous.`);
    }
    this.autonomyMode = normalized;
    if (!silent) {
      this.onEvent?.({ type: 'policy.mode', autonomyMode: this.autonomyMode });
    }
    return this.autonomyMode;
  }

  classifyTool(toolName, args = {}) {
    const name = String(toolName || '').trim();
    const preview = buildPreview(name, args);

    if (name === 'shell.exec') {
      const denyReason = checkCatastrophicShell(args?.command);
      if (denyReason) {
        return { risk: 'deny', reason: denyReason, preview };
      }
      return { risk: 'confirm', reason: 'Shell command execution requires operator confirmation.', preview };
    }

    if (name === 'code.run') {
      const denyReason = checkCatastrophicCode(args?.code, args?.language);
      if (denyReason) {
        return { risk: 'deny', reason: denyReason, preview };
      }
      return { risk: 'confirm', reason: 'Local code execution requires operator confirmation.', preview };
    }

    if (SAFE_TOOLS.has(name)) {
      return { risk: 'safe', reason: 'Read-only or low-impact local operation.', preview };
    }

    if (CONFIRM_TOOLS.has(name)) {
      return { risk: 'confirm', reason: 'Mutating or side-effecting tool requires operator confirmation.', preview };
    }

    return { risk: 'confirm', reason: 'External or unclassified tool requires operator confirmation.', preview };
  }

  checkPath(inputPath, { write = false } = {}) {
    if (typeof inputPath !== 'string' || !inputPath.trim()) {
      throw new PolicyError('PATH_INVALID', 'Path must be a non-empty string.');
    }
    if (inputPath.includes('\0')) {
      throw new PolicyError('PATH_OUTSIDE_WORKSPACE', 'Path contains forbidden null byte.');
    }

    const abs = path.isAbsolute(inputPath)
      ? path.resolve(inputPath)
      : path.resolve(this.workspaceRoot, inputPath);

    const canonical = resolveCanonicalWithDanglingSymlinks(abs);

    for (const root of this.allowedRoots) {
      if (isWithinRoot(canonical, root)) {
        return canonical;
      }
    }

    const op = write ? 'Write' : 'Read';
    throw new PolicyError(
      'PATH_OUTSIDE_WORKSPACE',
      `${op} access denied: "${inputPath}" resolves outside the permitted workspace boundary.`
    );
  }

  checkUrl(rawUrl) {
    if (typeof rawUrl !== 'string') {
      throw new PolicyError('SSRF_BLOCKED', 'URL must be a string.');
    }
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 8192 || /[\x00-\x1f\x7f]/.test(trimmed)) {
      throw new PolicyError('SSRF_BLOCKED', 'URL is empty, oversized, or contains control characters.');
    }

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new PolicyError('SSRF_BLOCKED', `Malformed URL: "${trimmed.slice(0, 80)}".`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new PolicyError('SSRF_BLOCKED', `Blocked disallowed URL scheme "${parsed.protocol}". Only http: and https: are permitted.`);
    }

    if (parsed.username || parsed.password) {
      throw new PolicyError('SSRF_BLOCKED', 'Blocked URL containing embedded credentials.');
    }

    const rawHost = extractRawHostFromUrl(trimmed).toLowerCase();
    const host = parsed.hostname.toLowerCase();

    if (!host || host.includes('%') || rawHost.includes('%')) {
      throw new PolicyError('SSRF_BLOCKED', 'Blocked URL with empty host or IPv6 zone identifier.');
    }

    if (host.endsWith('.') || rawHost.endsWith('.')) {
      throw new PolicyError('SSRF_BLOCKED', `Blocked trailing-dot hostname "${host}".`);
    }

    if (INTERNAL_EXACT_HOSTS.has(host) || INTERNAL_EXACT_HOSTS.has(rawHost)) {
      throw new PolicyError('SSRF_BLOCKED', `Blocked internal/loopback hostname "${host}".`);
    }

    for (const suffix of INTERNAL_HOST_SUFFIXES) {
      if (host.endsWith(suffix) || rawHost.endsWith(suffix)) {
        throw new PolicyError('SSRF_BLOCKED', `Blocked private/internal domain "${host}".`);
      }
    }

    // Check IPv6 first (bracketed or colon-containing)
    if (host.includes(':') || rawHost.includes(':')) {
      const g1 = parseIPv6ToGroups(host);
      const g2 = parseIPv6ToGroups(rawHost);
      const groups = g1 || g2;
      if (!groups || isBlockedIPv6(groups)) {
        throw new PolicyError('SSRF_BLOCKED', `Blocked private, loopback, or reserved IPv6 address "${host}".`);
      }
      return parsed;
    }

    // Check IPv4 (standard dotted, shorthand, octal, hex, or decimal integer)
    const v4FromParsed = parseIPv4ToUint32(host);
    const v4FromRaw = parseIPv4ToUint32(rawHost);
    if (v4FromParsed !== null && isBlockedIPv4(v4FromParsed)) {
      throw new PolicyError('SSRF_BLOCKED', `Blocked private, loopback, link-local, or reserved IPv4 address "${host}".`);
    }
    if (v4FromRaw !== null && isBlockedIPv4(v4FromRaw)) {
      throw new PolicyError('SSRF_BLOCKED', `Blocked obfuscated private/loopback IPv4 address "${rawHost}".`);
    }

    return parsed;
  }

  scrubEnv(env = process.env) {
    const clean = {};
    const source = env && typeof env === 'object' ? env : {};
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined) continue;
      const upper = key.toUpperCase();
      if (upper === 'PWD' || upper === 'OLDPWD') {
        clean[key] = value;
        continue;
      }
      if (SECRET_EXACT_KEYS.has(upper) || SECRET_PREFIX_RE.test(upper) || SECRET_KEY_RE.test(upper)) {
        continue;
      }
      clean[key] = value;
    }
    return clean;
  }

  async authorize({ toolName, args = {}, sessionId = 'default', signal = null, timeoutMs = 120000 } = {}) {
    const sid = String(sessionId || 'default');
    const classification = this.classifyTool(toolName, args);

    if (classification.risk === 'deny') {
      this.onEvent?.({
        type: 'policy.denied',
        toolName,
        sessionId: sid,
        risk: 'deny',
        reason: classification.reason,
        preview: classification.preview,
      });
      return { approved: false, decision: 'deny', reason: classification.reason };
    }

    if (this.autonomyMode === 'autonomous') {
      return { approved: true, decision: 'auto', reason: classification.reason };
    }

    if (this.autonomyMode === 'balanced' && classification.risk === 'safe') {
      return { approved: true, decision: 'auto', reason: classification.reason };
    }

    const allowKey = `${sid}::${toolName}`;
    if (this._sessionAllowlist.has(allowKey)) {
      return { approved: true, decision: 'allow_session', reason: 'Permitted via session allowlist.' };
    }

    if (signal?.aborted) {
      return { approved: false, decision: 'deny', reason: 'Approval aborted before queuing.' };
    }

    const approvalId = `apr_${crypto.randomBytes(6).toString('hex')}`;
    const record = {
      id: approvalId,
      ts: new Date().toISOString(),
      toolName,
      args,
      reason: classification.reason,
      preview: classification.preview,
      risk: classification.risk,
      sessionId: sid,
    };

    const waitMs = Math.max(10, Number(timeoutMs) || 120000);

    return new Promise((resolve) => {
      let settled = false;

      const settle = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        this._pending.delete(approvalId);
        resolve(outcome);
      };

      const onAbort = () => {
        this.onEvent?.({
          type: 'approval.resolved',
          approvalId,
          toolName,
          decision: 'deny',
          reason: 'Aborted by caller signal.',
        });
        settle({ approved: false, decision: 'deny', approvalId, reason: 'Aborted by caller signal.' });
      };

      const timer = setTimeout(() => {
        this.onEvent?.({
          type: 'approval.resolved',
          approvalId,
          toolName,
          decision: 'timeout',
          reason: `Approval timed out after ${waitMs} ms.`,
        });
        settle({ approved: false, decision: 'timeout', approvalId, reason: `Approval timed out after ${waitMs} ms.` });
      }, waitMs);
      if (waitMs >= 30000) timer.unref?.();

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this._pending.set(approvalId, { record, settle });
      this.onEvent?.({ type: 'approval.requested', approval: { ...record } });
    });
  }

  decideApproval(approvalId, decision) {
    const norm = String(decision || '').trim().toLowerCase();
    if (!VALID_DECISIONS.has(norm)) {
      throw new PolicyError('INVALID_DECISION', `Invalid approval decision "${decision}". Expected allow_once, allow_session, or deny.`);
    }
    const entry = this._pending.get(approvalId);
    if (!entry) {
      return { ok: false, approvalId, decision: norm };
    }

    if (norm === 'allow_session') {
      this._sessionAllowlist.add(`${entry.record.sessionId}::${entry.record.toolName}`);
    }

    const approved = norm !== 'deny';
    this.onEvent?.({
      type: 'approval.resolved',
      approvalId,
      toolName: entry.record.toolName,
      decision: norm,
      approved,
    });
    entry.settle({
      approved,
      decision: norm,
      approvalId,
      reason: approved ? 'Approved by operator.' : 'Denied by operator.',
    });
    return { ok: true, approvalId, decision: norm };
  }

  listPendingApprovals() {
    return [...this._pending.values()].map(({ record }) => ({ ...record }));
  }

  clearSessionAllowlist(sessionId = null) {
    if (!sessionId) {
      this._sessionAllowlist.clear();
      return;
    }
    const prefix = `${sessionId}::`;
    for (const key of [...this._sessionAllowlist]) {
      if (key.startsWith(prefix)) this._sessionAllowlist.delete(key);
    }
  }

  cancelAllPending(reason = 'Cancelled by shutdown.') {
    for (const [approvalId, entry] of [...this._pending.entries()]) {
      this.onEvent?.({
        type: 'approval.resolved',
        approvalId,
        toolName: entry.record.toolName,
        decision: 'deny',
        approved: false,
        reason,
      });
      entry.settle({ approved: false, decision: 'deny', approvalId, reason });
    }
  }
}
