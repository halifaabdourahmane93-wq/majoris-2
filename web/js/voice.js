// MAJORIS 2.0 — Off-Main-Thread Bilingual (EN/FR) Neural Voice Engine & Web Audio Pipeline.
// Strict 4-Tier Synthesis Priority (Zero Silent Robotic Fallback):
//   1. Online Local Daemon Neural TTS (/api/tts -> Kokoro-FastAPI / Piper / BYOK, 30s negative cache on 204)
//   2. Browser On-Device Neural Worker (web/js/ttsWorker.js -> Piper VITS ONNX EN/FR + optional Kokoro-82M EN)
//   3. Direct Cloud BYOK (OpenAI gpt-4o-mini-tts / ElevenLabs eleven_flash_v2_5)
//   4. Explicit Transparent Emergency OS SpeechSynthesis (truthful badge + onboundary acoustic pulsing)
// Playback runs 100% through Web Audio (AudioBufferSourceNode -> GainNode -> AnalyserNode -> destination)
// with generation-token cancellation (zero deadlock) and lookahead=1 double-buffered sentence prefetch.

const EN_FRENCH_LOANWORDS_RE = /(?<![a-zàâäéèêëïîôùûüÿçœæ])(?:caf[eé]s?|r[eé]sum[eé]s?|pr[eé]cis|na[iï]ve(?:ly|ty)?|touch[eé]|clich[eé]s?|fa[cç]ades?|fianc[eé]e?s?|prot[eé]g[eé]s?|soir[eé]es?|matin[eé]es?|entr[eé]es?|d[eé]j[aà](?:\s+vu)?|cr[eè]me|br[uû]l[eé]e?|risqu[eé]|pass[eé]|expos[eé]s?|saut[eé]e?d?|flamb[eé]|pur[eé]e?d?|attach[eé]s?|appliqu[eé]|co[oö]perate|co[oö]rdinate|no[eë]l|beyonc[eé]|pok[eé]mon|voil[aà]|jalape[nñ]o|[uü]ber|[aà]\s+la\s+carte)(?![a-zàâäéèêëïîôùûüÿçœæ])/gi;

const FR_PHRASES_RE = /\b(?:qu'est[- ]ce|c'est|n'est|d'accord|s'il\s+(?:vous|te)\s+pla[iî]t|est[- ]il|est[- ]ce|peux[- ]tu|pouvez[- ]vous|dis[- ]moi|parle[- ]moi|montre[- ]moi|donne[- ]moi|rappelle[- ](?:moi|toi)|aide[- ]moi|fais[- ]moi|quel(?:le)?s?\s+(?:heure|jour|temps|est|sont)|il\s+(?:fait|est|y\s+a)|y\s+a[- ]t[- ]il|mot\s+de\s+passe|toutes?\s+les|mise\s+[aà]\s+jour|en\s+fran[cç]ais|qui\s+es[- ]tu|que\s+peux[- ]tu|comment\s+(?:[cç]a\s+va|faire|fonctionne)|fais\s+un(?:e)?|lance\s+un(?:e)?|cr[eé]e\s+un(?:e)?|ouvre\s+(?:le|la|l'|les)|ferme\s+(?:le|la|l'|les)|passe\s+en\s+mode|arr[eê]te\s+de|arrete\s+de|merci\s+beaucoup|c'est\s+quoi)\b/gi;

const EN_PHRASES_RE = /\b(?:what's|what\s+(?:is|are|was|were|time)|who's|who\s+(?:is|are|was)|where's|where\s+(?:is|are)|how\s+(?:do|does|to|are|much|many)|(?:can|could|would|will)\s+you|(?:tell|show|give|help)\s+me|let's|let\s+me|i'm|i've|i'll|i'd|i\s+(?:am|have|want|need|think|would)|you're|you've|you'll|it's|it\s+is|that's|that\s+is|there's|there\s+(?:is|are)|don't|doesn't|didn't|won't|can't|couldn't|shouldn't|wouldn't|isn't|aren't|haven't|hasn't|in\s+english|right\s+now|thank\s+you|please\s+[a-z]+)\b/gi;

const FR_ELISIONS_RE = /\b(?:l|d|j|n|s|c|m|t|qu|jusqu|lorsqu|puisqu)'(?=[aeiouyhàâäéèêëïîôùûüÿœ])/gi;

const FR_DIACRITIC_WORD_RE = /[a-zàâäéèêëïîôùûüÿçœæ]*[éèêëàâùûçœîô][a-zàâäéèêëïîôùûüÿçœæ]*/gi;

const FR_STRONG_WORDS = new Set([
  'bonjour', 'bonsoir', 'salut', 'merci', 'beaucoup', 'pourquoi', 'combien', 'quand',
  'quel', 'quelle', 'quels', 'quelles', 'aujourd', 'demain', 'hier', 'maintenant',
  'toujours', 'jamais', 'avec', 'sans', 'dans', 'pour', 'chez', 'depuis', 'pendant',
  'entre', 'contre', 'vers', 'sous', 'très', 'tres', 'plus', 'moins', 'aussi',
  'alors', 'donc', 'mais', 'parce', 'voici', 'voila', 'sont', 'suis', 'sommes',
  'etes', 'être', 'etre', 'avoir', 'faire', 'fais', 'fait', 'peux', 'peut', 'pouvez',
  'veux', 'veut', 'voulez', 'dois', 'doit', 'vais', 'allez', 'savoir', 'sais',
  'dire', 'parle', 'parler', 'explique', 'expliquer', 'resumer', 'analyser', 'traduis',
  'traduire', 'cherche', 'chercher', 'recherche', 'trouve', 'trouver', 'affiche',
  'afficher', 'ouvre', 'ouvrir', 'ferme', 'fermer', 'fenetre', 'fenêtre', 'ecris', 'écris', 'ecrire', 'écrire', 'passe', 'vocal',
  'lance', 'lancer', 'cree', 'creer', 'arrete',
  'arrête', 'stoppe', 'efface', 'effacer', 'nettoie', 'supprime', 'supprimer',
  'calcule', 'calculer', 'convertis', 'convertir', 'retiens', 'rappelle', 'memorise',
  'mémorise', 'heure', 'meteo', 'météo', 'temps', 'jour', 'semaine', 'mois', 'annee',
  'année', 'fichier', 'fichiers', 'dossier', 'systeme', 'système', 'memoire',
  'mémoire', 'telemetrie', 'télémétrie', 'voix', 'francais', 'français', 'anglais',
  'ecran', 'écran', 'tache', 'tâche', 'cle', 'clé', 'cles', 'clés', 'notre', 'votre',
  'leur', 'mes', 'tes', 'ses', 'nos', 'vos', 'leurs', 'une', 'des', 'les', 'aux',
  'cette', 'ces', 'nous', 'vous', 'ils', 'elles', 'moi', 'toi', 'lui', 'eux',
  'qui', 'que', 'quoi', 'dont', 'oui', 'pas', 'rien', 'tout', 'tous', 'toute',
  'toutes', 'bien', 'bonne', 'nouveau', 'nouvelle', 'grand', 'petit', 'deja',
  'déjà', 'apres', 'après', 'rapport', 'montre', 'donne', 'ca', 'ça',
]);

const FR_MEDIUM_WORDS = new Set([
  'le', 'la', 'un', 'du', 'au', 'de', 'je', 'tu', 'il', 'elle', 'ce', 'cet',
  'mon', 'ton', 'son', 'est', 'sur', 'ne', 'ou', 'où', 'non', 'dis', 'bon',
  'mal', 'car', 'qui', 'peu', 'trop', 'ici', 'comment',
]);

const EN_STRONG_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'have',
  'has', 'had', 'are', 'was', 'were', 'been', 'being', 'will', 'would', 'could',
  'should', 'shall', 'might', 'must', 'can', 'does', 'did', 'what', 'when',
  'where', 'why', 'how', 'who', 'whom', 'whose', 'which', 'there', 'their',
  'they', 'them', 'you', 'your', 'yours', 'our', 'ours', 'she', 'her', 'his',
  'him', 'its', 'not', 'but', 'about', 'into', 'over', 'after', 'before',
  'between', 'through', 'during', 'without', 'under', 'again', 'further', 'then',
  'once', 'here', 'some', 'any', 'both', 'each', 'few', 'more', 'most', 'other',
  'such', 'only', 'own', 'same', 'than', 'too', 'very', 'just', 'now', 'also',
  'hello', 'hey', 'thanks', 'thank', 'please', 'explain', 'summarize', 'check',
  'show', 'open', 'run', 'start', 'clear', 'switch', 'create', 'delete', 'search',
  'find', 'tell', 'give', 'make', 'write', 'read', 'update', 'review', 'inspect',
  'schedule', 'nearest', 'looks', 'great', 'hosted', 'weather', 'time', 'clock',
  'file', 'files', 'folder', 'memory', 'voice', 'english', 'french', 'screen',
  'today', 'tomorrow', 'yesterday', 'function', 'add', 'less', 'already',
]);

const EN_MEDIUM_WORDS = new Set([
  'my', 'at', 'of', 'to', 'in', 'is', 'it', 'be', 'by', 'or', 'if', 'we', 'do', 'an', 'hi',
]);

/**
 * Unified weighted EN/FR language detector (single source of truth shared with localBrain.js).
 * Handles unaccented French and protects English sentences containing French loanwords.
 */
export function detectLang(text) {
  const raw = String(text || '').trim();
  if (!raw) return 'en';

  const stripped = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[’‘]/g, "'")
    .toLowerCase();

  if (!stripped.trim()) return 'en';

  let frScore = 0;
  let enScore = 0;

  const frPhrases = stripped.match(FR_PHRASES_RE);
  if (frPhrases) frScore += frPhrases.length * 4.0;

  const enPhrases = stripped.match(EN_PHRASES_RE);
  if (enPhrases) enScore += enPhrases.length * 4.0;

  // French elision clitics (excluding English c'mon / d'oh)
  const elisionClean = stripped.replace(/\b(?:c'mon|d'oh)\b/gi, ' ');
  const elisions = elisionClean.match(FR_ELISIONS_RE);
  if (elisions) frScore += elisions.length * 2.8;

  // Diacritic evidence ONLY on non-loanword tokens so "résumé at the café" never flips to FR.
  const noLoans = stripped.replace(EN_FRENCH_LOANWORDS_RE, ' ');
  const accentedWords = noLoans.match(FR_DIACRITIC_WORD_RE);
  if (accentedWords) {
    frScore += Math.min(6.6, accentedWords.length * 2.2);
  }

  // Tokenize words cleanly for unigram weighting
  const tokens = stripped.match(/[a-zàâäéèêëïîôùûüÿçœæ]+/gi) || [];
  for (const tok of tokens) {
    if (FR_STRONG_WORDS.has(tok)) {
      frScore += 2.2;
    } else if (FR_MEDIUM_WORDS.has(tok)) {
      frScore += tok === 'comment' ? 1.0 : 1.15;
    }
    if (EN_STRONG_WORDS.has(tok)) {
      enScore += 2.2;
    } else if (EN_MEDIUM_WORDS.has(tok)) {
      enScore += 1.15;
    }
  }

  return frScore > enScore && frScore >= 1.5 ? 'fr' : 'en';
}

/**
 * Clean Markdown/code/URLs/units for natural bilingual neural speech synthesis.
 * NEVER truncates input text.
 */
export function cleanTextForSpeech(text, lang = 'en') {
  const targetLang = lang === 'auto' ? detectLang(text) : (lang === 'fr' ? 'fr' : 'en');
  const fr = targetLang === 'fr';
  const codeMsg = fr
    ? ' Le bloc de code est affiché dans le panneau de dialogue. '
    : ' Code block ready in the dialogue panel. ';

  let out = String(text || '')
    .replace(/```[\s\S]*?```/g, codeMsg)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/gm, ' ')
    .replace(/\|/g, ', ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');

  // Brand & version verbalization
  out = out.replace(/\bMAJORIS\s+2\.0\b/gi, fr ? 'Majoris deux point zéro' : 'Majoris two point zero');

  // Technical units & symbols expansion
  out = out
    .replace(/(\d+(?:[.,]\d+)?)\s*°\s*C\b/g, fr ? '$1 degrés Celsius' : '$1 degrees Celsius')
    .replace(/(\d+(?:[.,]\d+)?)\s*°\s*F\b/g, fr ? '$1 degrés Fahrenheit' : '$1 degrees Fahrenheit')
    .replace(/(\d+(?:[.,]\d+)?)\s*%/g, fr ? '$1 pour cent' : '$1 percent')
    .replace(/(\d+(?:[.,]\d+)?)\s*km\/h\b/gi, fr ? '$1 kilomètres par heure' : '$1 kilometers per hour')
    .replace(/(\d+(?:[.,]\d+)?)\s*tok\/s\b/gi, fr ? '$1 tokens par seconde' : '$1 tokens per second')
    .replace(/(\d+(?:[.,]\d+)?)\s*ms\b/g, fr ? '$1 millisecondes' : '$1 milliseconds')
    .replace(/(\d+(?:[.,]\d+)?)\s*(?:GB|Go)\b/g, fr ? '$1 gigaoctets' : '$1 gigabytes')
    .replace(/(\d+(?:[.,]\d+)?)\s*(?:MB|Mo)\b/g, fr ? '$1 mégaoctets' : '$1 megabytes');

  return out
    .replace(/(?<![A-Za-z0-9_$])\s*\(\s*\)/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// Backwards-compatible alias for existing main.js / callers
export { cleanTextForSpeech as cleanTextForNaturalSpeech };

const ABBREVIATIONS = new Set([
  'dr', 'mr', 'mrs', 'ms', 'prof', 'sr', 'jr', 'st', 'mt',
  'm', 'mme', 'mlle', 'me', 'mgr',
  'e.g', 'i.e', 'etc', 'vs', 'cf', 'fig', 'no', 'vol', 'p', 'pp', 'al',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'janv', 'fev', 'fév', 'avr', 'juil', 'déc',
]);

const FILE_EXTENSIONS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'html', 'htm', 'css', 'md',
  'py', 'sh', 'ps1', 'yml', 'yaml', 'toml', 'xml', 'csv', 'tsv', 'pdf', 'docx',
  'txt', 'wasm', 'onnx', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'mp3', 'mp4', 'wav',
]);

function isProtectedPeriod(text, periodIdx) {
  const prevChar = periodIdx > 0 ? text[periodIdx - 1] : '';
  const nextChar = periodIdx + 1 < text.length ? text[periodIdx + 1] : '';

  // Decimal or version number like 2.0, 3.14, v2.2, 0.98
  if (/\d/.test(prevChar) && /\d/.test(nextChar)) return true;

  // Dot inside URL or domain/filename when immediately followed by non-whitespace (e.g. server.mjs, https://a.b/c)
  if (nextChar && !/\s/.test(nextChar) && !/["'”»)\]]/.test(nextChar)) {
    // Check for initialism / filename / URL / ellipsis
    if (nextChar === '.') return true; // ellipsis "..."
    if (/[A-Za-z0-9/_-]/.test(nextChar)) return true;
  }

  // Extract token immediately preceding the period
  let start = periodIdx - 1;
  while (start >= 0 && /[A-Za-zÀ-ÿ0-9._-]/.test(text[start])) start--;
  const beforeToken = start >= 0 ? text[start] : '';
  const token = text.slice(start + 1, periodIdx);
  const low = token.toLowerCase();

  // Check known abbreviations ("Dr.", "Mr.", "M.", "Mme.", "e.g.", "i.e.", "etc.")
  if (beforeToken !== '/' && ABBREVIATIONS.has(low)) return true;

  // Uppercase initialisms like U.S., U.K., A.I., J.F.K. (not URL paths like /a.b.)
  if (beforeToken !== '/' && /^(?:[A-Z]\.)+[A-Z]$/.test(token)) return true;
  if (beforeToken !== '/' && /^[A-Z]$/.test(token) && periodIdx >= 2 && text[periodIdx - 2] === '.') return true;

  // Version token ending in period
  if (/^v\d+(?:\.\d+)*$/i.test(token)) return true;

  // Check if preceded by filename extension without trailing punctuation
  const dotParts = low.split('.');
  if (dotParts.length >= 2 && FILE_EXTENSIONS.has(dotParts[dotParts.length - 1])) {
    // End of sentence after a filename like "Edit server.mjs. Then test." -> NOT protected!
    return false;
  }

  return false;
}

function splitLongSegment(segment, softLimit = 140, hardLimit = 240) {
  const trimmed = segment.trim();
  if (!trimmed) return [];
  if (trimmed.length <= softLimit) return [trimmed];

  const out = [];
  let remaining = trimmed;

  while (remaining.length > softLimit) {
    // Find best soft clause break [,;:—–] followed by whitespace between 45 and softLimit (or up to hardLimit)
    let splitAt = -1;
    const searchCeiling = Math.min(remaining.length - 1, hardLimit);
    for (let i = Math.min(softLimit, searchCeiling); i >= 45; i--) {
      const ch = remaining[i];
      if ((ch === ',' || ch === ';' || ch === ':' || ch === '—' || ch === '–') && /\s/.test(remaining[i + 1] || '')) {
        splitAt = i + 1;
        break;
      }
    }
    if (splitAt === -1) {
      for (let i = softLimit + 1; i <= searchCeiling; i++) {
        const ch = remaining[i];
        if ((ch === ',' || ch === ';' || ch === ':' || ch === '—' || ch === '–') && /\s/.test(remaining[i + 1] || '')) {
          splitAt = i + 1;
          break;
        }
      }
    }
    if (splitAt === -1 && remaining.length > hardLimit) {
      // Hard whitespace fallback near hardLimit
      for (let i = hardLimit; i >= 80; i--) {
        if (/\s/.test(remaining[i])) {
          splitAt = i;
          break;
        }
      }
      if (splitAt === -1) splitAt = hardLimit;
    }

    if (splitAt === -1) break;
    const head = remaining.slice(0, splitAt).trim();
    const tail = remaining.slice(splitAt).trim();
    if (!head || !tail) break;
    out.push(head);
    remaining = tail;
  }

  if (remaining) out.push(remaining);
  return out;
}

/**
 * Split text into abbreviation-, initialism-, URL-, filename-, and decimal-safe speakable sentences.
 * Zero character truncation; applies soft clause splitting > 140 chars and hard fallback > 240 chars.
 */
export function splitSpeakableSentences(text, { minChunkLen = 18 } = {}) {
  const src = String(text || '').replace(/\s+/g, ' ').trim();
  if (!src) return [];

  const rawSentences = [];
  let segStart = 0;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;

    if (ch === '.' && isProtectedPeriod(src, i)) continue;

    // Consume consecutive terminal punctuation (!?, ..., etc.)
    let end = i;
    while (end + 1 < src.length && /[.!?…]/.test(src[end + 1])) end++;

    // Ellipsis mid-sentence unless followed by whitespace + uppercase letter
    if (end - i >= 2 || ch === '…') {
      const afterEllipsis = src.slice(end + 1);
      if (afterEllipsis && !/^\s+[A-ZÀ-Ý0-9]/.test(afterEllipsis)) {
        i = end;
        continue;
      }
    }

    // Consume closing quotes/brackets
    while (end + 1 < src.length && /["'”»)\]]/.test(src[end + 1])) end++;

    const atEnd = end + 1 >= src.length;
    const followedBySpace = !atEnd && /\s/.test(src[end + 1]);
    if (!atEnd && !followedBySpace) {
      i = end;
      continue;
    }

    const candidate = src.slice(segStart, end + 1).trim();
    if (candidate.length >= minChunkLen || atEnd) {
      if (candidate) rawSentences.push(candidate);
      segStart = end + 1;
      while (segStart < src.length && /\s/.test(src[segStart])) segStart++;
      i = segStart - 1;
    } else {
      i = end;
    }
  }

  if (segStart < src.length) {
    const tail = src.slice(segStart).trim();
    if (tail) rawSentences.push(tail);
  }

  const finalChunks = [];
  for (const s of rawSentences) {
    finalChunks.push(...splitLongSegment(s, 140, 240));
  }
  return finalChunks;
}

/**
 * Incremental stream splitter: extracts all completed sentences from a growing delta buffer,
 * leaving only the incomplete tail in the buffer.
 */
function extractStreamSentences(buf, { minChunkLen = 18 } = {}) {
  const src = String(buf || '');
  const extracted = [];
  let segStart = 0;
  let inFence = false;

  for (let i = 0; i < src.length; i++) {
    if (src.startsWith('```', i)) {
      inFence = !inFence;
      i += 2;
      continue;
    }
    if (inFence) continue;

    const ch = src[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;
    if (ch === '.' && isProtectedPeriod(src, i)) continue;

    let end = i;
    while (end + 1 < src.length && /[.!?…]/.test(src[end + 1])) end++;
    while (end + 1 < src.length && /["'”»)\]]/.test(src[end + 1])) end++;

    // During streaming, ONLY flush a sentence when whitespace (or newline) follows terminal punctuation
    if (end + 1 >= src.length || !/\s/.test(src[end + 1])) {
      i = end;
      continue;
    }

    const candidate = src.slice(segStart, end + 1).trim();
    if (candidate.length >= minChunkLen) {
      extracted.push(...splitLongSegment(candidate, 140, 240));
      segStart = end + 1;
      while (segStart < src.length && /\s/.test(src[segStart])) segStart++;
      i = segStart - 1;
    } else {
      i = end;
    }
  }

  return {
    sentences: extracted,
    remainder: src.slice(segStart),
  };
}

/**
 * Bilingual EN/FR voice-to-action intent parser.
 * Strips optional leading wake phrase and returns { action, params, raw, lang } or null.
 */
export function parseVoiceCommand(transcript, lang = 'auto') {
  const raw = String(transcript || '').trim();
  if (!raw) return null;

  const detectedLang = lang === 'auto' ? detectLang(raw) : (lang === 'fr' ? 'fr' : 'en');
  const stripped = raw
    .replace(/[’‘]/g, "'")
    .replace(/^(?:(?:hey|ok|okay|dis|salut)\s+)?majoris[,:\s]*/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!stripped) return null;

  const low = stripped.toLowerCase();

  // Stop speaking
  if (/^(?:stop|stop speaking|shut up|be quiet|silence|quiet|arr[eê]te|arrete|arr[eê]te de parler|arrete de parler|tais[- ]toi|stoppe)$/i.test(low)) {
    return { action: 'stop', params: {}, raw, lang: detectedLang };
  }

  // Mute / Unmute
  if (/^(?:mute|mute voice|mute audio|coupe le son|coupe la voix|mode muet)$/i.test(low)) {
    return { action: 'mute', params: { muted: true }, raw, lang: detectedLang };
  }
  if (/^(?:unmute|unmute voice|unmute audio|active le son|active la voix|r[eé]active le son|reactive le son)$/i.test(low)) {
    return { action: 'unmute', params: { muted: false }, raw, lang: detectedLang };
  }

  // Clear chat
  if (/^(?:clear chat|clear dialogue|new conversation|reset chat|efface le chat|effacer la conversation|nouvelle conversation|vide le chat|vider le chat)$/i.test(low)) {
    return { action: 'clear_chat', params: {}, raw, lang: detectedLang };
  }

  // Language switching
  if (/^(?:switch to french|speak french|french mode|parle fran[cç]ais|passe en fran[cç]ais|mode fran[cç]ais)$/i.test(low)) {
    return { action: 'set_lang', params: { lang: 'fr' }, raw, lang: 'fr' };
  }
  if (/^(?:switch to english|speak english|english mode|parle anglais|passe en anglais|mode anglais)$/i.test(low)) {
    return { action: 'set_lang', params: { lang: 'en' }, raw, lang: 'en' };
  }
  if (/^(?:auto language|switch to auto|langue automatique|mode automatique)$/i.test(low)) {
    return { action: 'set_lang', params: { lang: 'auto' }, raw, lang: detectedLang };
  }

  // Drawers
  const drawerPatterns = [
    ['voice', /^(?:open voice(?: studio)?|voice settings|ouvre le studio vocal|param[eè]tres vocaux)$/i],
    ['memory', /^(?:(?:open|show) memory(?: graph)?|ouvre la m[eé]moire|affiche la m[eé]moire)$/i],
    ['missions', /^(?:open missions|show (?:24\/7 )?missions|ouvre les missions)$/i],
    ['connect', /^(?:open install|open link|connect daemon|ouvre connexion|installer majoris)$/i],
    ['glassbox', /^(?:open glass ?box|show trace|ouvre la trace|affiche glass[- ]box)$/i],
    ['brain', /^(?:open local ai|open neural brain|ouvre le cerveau local)$/i],
    ['workflows', /^(?:open playbooks|open workflows|ouvre les playbooks|ouvre les workflows)$/i],
  ];
  for (const [drawer, re] of drawerPatterns) {
    if (re.test(low)) {
      return { action: 'open_drawer', params: { drawer }, raw, lang: detectedLang };
    }
  }

  // Camera vision capture
  if (/^(?:capture camera|open camera|take (?:a )?photo|camera vision|prends une photo|capture cam[eé]ra|ouvre la cam[eé]ra)$/i.test(low)) {
    return { action: 'capture_camera', params: {}, raw, lang: detectedLang };
  }

  // Screen capture
  if (/^(?:capture screen|screenshot|screen vision|capture [eé]cran|capture d'[eé]cran|analyse mon [eé]cran)$/i.test(low)) {
    return { action: 'capture_screen', params: {}, raw, lang: detectedLang };
  }

  // Transposition
  const trMatch = stripped.match(/^(?:open transpose|transpose|transposer|ouvre la transposition)(?:\s+(.+))?$/i);
  if (trMatch) {
    const rawTarget = (trMatch[1] || '').trim();
    const target = /^(?:this|url|it|cela|ça)$/i.test(rawTarget) ? '' : rawTarget;
    return { action: 'transpose', params: { target }, raw, lang: detectedLang };
  }

  return null;
}

function scoreBrowserVoice(v, targetLang) {
  const name = (v?.name || '').toLowerCase();
  const lang = (v?.lang || '').toLowerCase();
  if (!lang.startsWith(targetLang)) return -1000;
  let score = 0;
  if (targetLang === 'en' && (lang === 'en-gb' || lang === 'en-us')) score += 18;
  if (targetLang === 'fr' && lang === 'fr-fr') score += 18;
  if (/online.*natural|natural/i.test(name)) score += 130;
  if (/\b(ryan|daniel|brian|andrew|guy|ava|aria|emma|sonia|henri|remy|denise|vivienne)\b/i.test(name)) score += 45;
  if (/neural|wavenet|studio/i.test(name)) score += 95;
  if (/enhanced|premium|siri/i.test(name)) score += 90;
  if (/google (uk english male|uk english|us english|fran)/i.test(name)) score += 82;
  if (/\b(samantha|thomas|am[eé]lie|audrey)\b/i.test(name)) score += 55;
  if (/espeak|festival|compact|eloquence|microsoft david|microsoft zira|microsoft hortense|microsoft paul/i.test(name)) score -= 100;
  return score;
}

function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export class VoiceEngine {
  constructor(options = {}) {
    const {
      daemonUrl = '',
      getDaemonHeaders = null,
      onStateChange = null,
      onTranscript = null,
      onSentenceActive = null,
      onAudioBlocked = null,
      onTrace = null,
      onCommand = null,
      // Legacy main.js callbacks
      onAudioLevel = null,
      onVoiceBackend = null,
      onNeuralProgress = null,
      // Injectable hooks for deterministic Node 22 testing
      workerFactory = null,
      audioContextFactory = null,
      fetchImpl = null,
      speechSynthesisImpl = null,
      speechRecognitionCtor = null,
      navigatorImpl = null,
      rafImpl = null,
      cancelRafImpl = null,
      continuousDelayMs = 280,
    } = options;

    this.getDaemonHeaders = typeof getDaemonHeaders === 'function' ? getDaemonHeaders : null;
    this.onStateChange = onStateChange;
    this.onTranscript = onTranscript;
    this.onSentenceActive = onSentenceActive;
    this.onAudioBlocked = onAudioBlocked;
    this.onTrace = onTrace;
    this.onCommand = onCommand;
    this.onAudioLevel = onAudioLevel;
    this.onVoiceBackend = onVoiceBackend;
    this.onNeuralProgress = onNeuralProgress;

    this._workerFactory = workerFactory;
    this._audioContextFactory = audioContextFactory;
    this._fetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this._speechSynthesis = speechSynthesisImpl || (typeof globalThis.speechSynthesis !== 'undefined' ? globalThis.speechSynthesis : null);
    this._speechRecognitionCtor = speechRecognitionCtor || null;
    this._navigator = navigatorImpl || (typeof navigator !== 'undefined' ? navigator : null);
    this._raf = rafImpl || (typeof globalThis.requestAnimationFrame === 'function' ? globalThis.requestAnimationFrame.bind(globalThis) : null);
    this._cancelRaf = cancelRafImpl || (typeof globalThis.cancelAnimationFrame === 'function' ? globalThis.cancelAnimationFrame.bind(globalThis) : null);
    this._continuousDelayMs = Math.max(0, Number(continuousDelayMs) || 280);

    this._langMode = 'auto';
    this._muted = false;
    this.listening = false;
    this.wakeWordMode = false;
    this._wakeArmedUntil = 0;
    this._lastDetectedLang = null;
    this._pausedForEcho = false;
    this._continuousTimer = null;
    this._bargeInFrames = 0;

    this.recognition = null;
    this.audioCtx = null;
    this.audioUnlocked = false;
    this.audioBlocked = false;
    this._gainNode = null;
    this._playbackAnalyser = null;
    this._activeSource = null;
    this._activeFinish = null;
    this._activeFetchAbort = null;

    this.micStream = null;
    this.analyser = null;
    this.fftBins = new Uint8Array(128);
    this._timeBins = new Uint8Array(128);
    this._currentAudioLevel = 0;
    this.fftRaf = null;
    this.playbackRaf = null;

    // Tier 4 OS boundary pulse energy
    this._osPulseEnergy = 0;
    this._osPulseLastTs = 0;
    this._osPulseTimer = null;
    this._osSpeaking = false;

    // Worker & neural cache state
    this._worker = null;
    this._workerReqId = 0;
    this._workerPending = new Map();
    this.vitsReady = false;
    this.vitsCachedVoices = new Set();
    this.vitsDownloading = new Set();
    this._downloadingProgress = {};
    this.kokoroReady = false;
    this.neuralLoading = false;

    // Non-deadlocking generation-token queue state
    this._speakGen = 0;
    this._streamGen = 0;
    this._activePumpGen = 0;
    this._streamBuf = '';
    this._streamLang = 'en';
    this._streamQueue = [];
    this._streamPumping = false;
    this._streamSentenceIdx = 0;
    this._isSpeaking = false;
    this._activePumpPromise = null;
    this._streamEnded = true;

    // Daemon state & 30s negative cache on 204 in auto mode
    this.daemonContext = {
      url: String(daemonUrl || '').replace(/\/$/, ''),
      token: '',
      online: Boolean(daemonUrl),
    };
    this._daemonNoTtsUntil = 0;
    this._warmFailedUntil = new Map();

    this.config = {
      provider: 'auto', // 'auto' | 'browser-vits' | 'browser-kokoro' | 'local-neural' | 'openai' | 'elevenlabs' | 'browser-os'
      vitsVoiceEn: 'en_GB-alan-medium',
      vitsVoiceFr: 'fr_FR-tom-medium',
      kokoroVoice: 'bm_george',
      voiceName: '',
      ttsBaseUrl: '',
      apiKey: '',
      speed: 1.0,
      continuousConversation: false,
      bargeIn: true,
    };

    this._activeTier = 'idle';
    this._isFallback = false;
    this.activeVoiceLabel = 'NEURAL: STANDBY';

    if (this._speechSynthesis && typeof this._speechSynthesis.getVoices === 'function') {
      try {
        this._speechSynthesis.getVoices();
        if ('onvoiceschanged' in this._speechSynthesis) {
          this._speechSynthesis.onvoiceschanged = () => {
            if (!this.vitsReady && !this.kokoroReady && this._activeTier === 'idle') {
              this._setBadge('os-fallback', this.getBestBrowserVoiceName('en'), true);
            }
          };
        }
      } catch { /* ignore headless environments */ }
    }
  }

  get muted() {
    return this._muted;
  }

  set muted(val) {
    const next = Boolean(val);
    this._muted = next;
    if (next) this.stopSpeaking();
  }

  get langMode() {
    return this._langMode;
  }

  set langMode(mode) {
    const normalized = mode === 'fr' || mode === 'en' ? mode : 'auto';
    this._langMode = normalized;
    if (normalized === 'fr' || normalized === 'en') {
      this._lastDetectedLang = normalized;
    }
    if (this.recognition && this.listening) {
      this.recognition.lang = this.resolveSttLang();
    }
  }

  get supportsRecognition() {
    if (this._speechRecognitionCtor) return true;
    return typeof globalThis.window !== 'undefined' && Boolean(globalThis.window.SpeechRecognition || globalThis.window.webkitSpeechRecognition);
  }

  _setBadge(tier, label, isFallback = false) {
    this._activeTier = tier;
    this._isFallback = Boolean(isFallback);
    if (label && label !== this.activeVoiceLabel) {
      this.activeVoiceLabel = label;
      this.onVoiceBackend?.(label);
    } else if (label) {
      this.activeVoiceLabel = label;
    }
  }

  setConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return;
    this.config = { ...this.config, ...patch };
    this._daemonNoTtsUntil = 0;

    if (typeof patch.muted === 'boolean') this.muted = patch.muted;
    if (patch.langMode) this.langMode = patch.langMode;

    // Live-update active Web Audio playbackRate when speed slider moves
    if (typeof patch.speed === 'number' && this._activeSource?.playbackRate && this.audioCtx) {
      const targetSpeed = clamp(this.config.speed, 0.75, 1.35);
      try {
        if (typeof this._activeSource.playbackRate.setValueAtTime === 'function') {
          this._activeSource.playbackRate.setValueAtTime(targetSpeed, this.audioCtx.currentTime || 0);
        } else {
          this._activeSource.playbackRate.value = targetSpeed;
        }
      } catch { /* ignore */ }
    }
  }

  setDaemonContext({ url = '', token = '', online = false } = {}) {
    this.daemonContext = {
      url: String(url || '').replace(/\/$/, ''),
      token: String(token || ''),
      online: Boolean(online && url),
    };
    this._daemonNoTtsUntil = 0;
  }

  resolveSttLang() {
    if (this._langMode === 'fr') return 'fr-FR';
    if (this._langMode === 'en') return 'en-US';
    const inferred = this._lastDetectedLang || (/^fr/i.test(this._navigator?.language || '') ? 'fr' : 'en');
    return inferred === 'fr' ? 'fr-FR' : 'en-US';
  }

  toggleSttLang() {
    const current = this.resolveSttLang();
    const nextMode = current.startsWith('fr') ? 'en' : 'fr';
    this.langMode = nextMode;
    if (this.listening) {
      const wasWake = this.wakeWordMode;
      this.startListening({ continuous: wasWake });
    }
    return this.resolveSttLang();
  }

  listBrowserVoices(lang = 'all') {
    if (!this._speechSynthesis || typeof this._speechSynthesis.getVoices !== 'function') return [];
    const all = this._speechSynthesis.getVoices() || [];
    const filtered = lang === 'all'
      ? all.filter((v) => /^(en|fr)/i.test(v?.lang || ''))
      : all.filter((v) => (v?.lang || '').toLowerCase().startsWith(lang));
    return filtered
      .map((v) => ({
        name: v.name,
        lang: v.lang,
        score: scoreBrowserVoice(v, (v.lang || '').toLowerCase().startsWith('fr') ? 'fr' : 'en'),
        natural: /natural|neural|enhanced|premium|siri|google/i.test(v.name || ''),
      }))
      .sort((a, b) => b.score - a.score);
  }

  getBestBrowserVoiceName(lang = 'en') {
    const list = this.listBrowserVoices(lang);
    return list[0]?.name || 'OS Voice';
  }

  #createAudioContext() {
    if (this._audioContextFactory) return this._audioContextFactory();
    const AC = typeof globalThis.window !== 'undefined'
      ? (globalThis.window.AudioContext || globalThis.window.webkitAudioContext)
      : (globalThis.AudioContext || globalThis.webkitAudioContext);
    return AC ? new AC() : null;
  }

  #ensureAudioGraph() {
    if (!this.audioCtx) {
      this.audioCtx = this.#createAudioContext();
    }
    const ctx = this.audioCtx;
    if (!ctx) return null;

    if (!this._gainNode && typeof ctx.createGain === 'function') {
      this._gainNode = ctx.createGain();
      this._playbackAnalyser = typeof ctx.createAnalyser === 'function' ? ctx.createAnalyser() : null;
      if (this._playbackAnalyser) {
        this._playbackAnalyser.fftSize = 256;
        this._playbackAnalyser.smoothingTimeConstant = 0.78;
        this._gainNode.connect(this._playbackAnalyser);
        this._playbackAnalyser.connect(ctx.destination);
      } else {
        this._gainNode.connect(ctx.destination);
      }
    }

    if (typeof ctx.onstatechange !== 'function' && 'onstatechange' in ctx) {
      ctx.onstatechange = () => {
        if (ctx.state === 'running') {
          this.audioUnlocked = true;
          this.audioBlocked = false;
        }
      };
    }

    return ctx;
  }

  /**
   * Synchronous user-gesture audio unlock (iOS Safari & Chrome autoplay policy safe).
   * Plays a 1-sample silent buffer and surfaces onAudioBlocked honestly if AudioContext remains suspended.
   */
  unlockAudio() {
    const ctx = this.#ensureAudioGraph();
    if (!ctx || ctx.state === 'closed') return false;

    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const res = ctx.resume();
        if (res && typeof res.then === 'function') {
          res.then(() => {
            if (ctx.state === 'running') {
              this.audioUnlocked = true;
              this.audioBlocked = false;
            } else {
              this.#reportAudioBlocked('AudioContext remained suspended after resume().');
            }
          }).catch((err) => {
            this.#reportAudioBlocked(err?.message || 'AudioContext resume blocked by autoplay policy.');
          });
        }
      }

      // Synchronous 1-sample silent buffer unlocks WebKit audio inside click/tap call stack
      if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
      }
    } catch (err) {
      this.#reportAudioBlocked(err?.message || 'Audio unlock failed.');
    }

    if (ctx.state === 'running') {
      this.audioUnlocked = true;
      this.audioBlocked = false;
    }
    return true;
  }

  // Backwards-compatible alias
  ensureAudio() {
    this.unlockAudio();
    return this.audioCtx;
  }

  #reportAudioBlocked(reason) {
    this.audioBlocked = true;
    this.audioUnlocked = false;
    this._setBadge(this._activeTier, 'AUDIO LOCKED · TAP TO UNMUTE', true);
    this.onAudioBlocked?.({
      reason,
      resume: () => this.unlockAudio(),
    });
  }

  playSfx(kind = 'tap') {
    if (this._muted) return;
    const ctx = this.#ensureAudioGraph();
    if (!ctx || ctx.state === 'suspended' || typeof ctx.createOscillator !== 'function') return;
    try {
      const t = ctx.currentTime || 0;
      const osc = ctx.createOscillator();
      const filter = typeof ctx.createBiquadFilter === 'function' ? ctx.createBiquadFilter() : null;
      const gain = ctx.createGain();
      osc.type = 'sine';
      const f0 = kind === 'wake' ? 560 : kind === 'transpose' ? 460 : 390;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f0 * (kind === 'wake' ? 1.18 : 0.94), t + 0.07);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.015, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      if (filter) {
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(kind === 'transpose' ? 1280 : 940, t);
        osc.connect(filter).connect(gain).connect(ctx.destination);
      } else {
        osc.connect(gain).connect(ctx.destination);
      }
      osc.start(t);
      osc.stop(t + 0.1);
    } catch { /* ignore headless audio errors */ }
  }

  #voiceIdForLang(lang) {
    return lang === 'fr'
      ? (this.config.vitsVoiceFr || 'fr_FR-tom-medium')
      : (this.config.vitsVoiceEn || 'en_GB-alan-medium');
  }

  #ensureWorker() {
    if (this._worker) return this._worker;
    if (this._workerFactory) {
      this._worker = this._workerFactory();
    } else if (typeof Worker !== 'undefined') {
      this._worker = new Worker(new URL('./ttsWorker.js', import.meta.url), { type: 'module' });
    } else {
      return null;
    }

    const onMsg = (event) => {
      const msg = event?.data || event;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'progress') {
        const pct = clamp(msg.pct ?? 0, 0, 100);
        if (msg.voiceId) this._downloadingProgress[msg.voiceId] = pct;
        this.onNeuralProgress?.({
          progress: pct / 100,
          pct,
          loaded: msg.loaded || 0,
          total: msg.total || 0,
          voiceId: msg.voiceId || '',
          text: msg.voiceId === 'kokoro-82m'
            ? `Kokoro-82M: ${Math.round(pct)}%`
            : `Neural Voice (${msg.voiceId || 'piper'}): ${Math.round(pct)}%`,
        });
        if (this._osSpeaking && this._isFallback) {
          this._setBadge('os-fallback', `OS FALLBACK · NEURAL ${Math.round(pct)}%`, true);
        }
        return;
      }

      const pending = this._workerPending.get(msg.id);
      if (!pending) return;
      this._workerPending.delete(msg.id);
      if (msg.type === 'error') {
        pending.reject(new Error(msg.message || 'TTS worker error'));
      } else {
        pending.resolve(msg);
      }
    };

    const onErr = (err) => {
      const error = new Error(err?.message || 'TTS worker crashed');
      for (const [, p] of this._workerPending) p.reject(error);
      this._workerPending.clear();
      try { this._worker?.terminate?.(); } catch { /* ignore */ }
      this._worker = null;
    };

    if (typeof this._worker.addEventListener === 'function') {
      this._worker.addEventListener('message', onMsg);
      this._worker.addEventListener('error', onErr);
    } else {
      this._worker.onmessage = onMsg;
      this._worker.onerror = onErr;
    }

    return this._worker;
  }

  #rpcWorker(payload) {
    const worker = this.#ensureWorker();
    if (!worker) return Promise.reject(new Error('Web Worker unavailable in this environment.'));
    const id = ++this._workerReqId;
    return new Promise((resolve, reject) => {
      this._workerPending.set(id, { resolve, reject });
      try {
        worker.postMessage({ ...payload, id });
      } catch (err) {
        this._workerPending.delete(id);
        reject(err);
      }
    });
  }

  async initCachedVoices() {
    try {
      const res = await this.#rpcWorker({ type: 'listCached' });
      const found = Array.isArray(res?.voices) ? res.voices : [];
      for (const id of found) this.vitsCachedVoices.add(id);
      if (found.length) {
        this.vitsReady = true;
        const langTag = found[0].includes('fr_FR') ? 'FR' : 'EN';
        this._setBadge('worker-piper', `NEURAL: PIPER ${langTag}`, false);
        this.onNeuralProgress?.({ progress: 1, pct: 100, text: `Cached Neural Voices: ${found.join(', ')}` });
      }
      if (res?.kokoroCached) {
        this.kokoroReady = true;
      }
      return found;
    } catch {
      return [];
    }
  }

  async warmNeuralVoice(lang = 'en', { silent = true } = {}) {
    if (this.config.provider === 'browser-os') return false;
    if (this._navigator?.connection?.saveData) return false;
    const targetLang = lang === 'fr' ? 'fr' : 'en';
    const voiceId = this.#voiceIdForLang(targetLang);
    if (this.vitsCachedVoices.has(voiceId)) return true;
    if (this.vitsDownloading.has(voiceId)) return false;
    if (Date.now() < (this._warmFailedUntil.get(voiceId) || 0)) return false;
    try {
      const ok = await this.enableLocalNeuralVoice({ engine: 'vits', lang: targetLang, voiceId, silent });
      if (!ok) this._warmFailedUntil.set(voiceId, Date.now() + 60000);
      return ok;
    } catch {
      this._warmFailedUntil.set(voiceId, Date.now() + 60000);
      return false;
    }
  }

  async enableLocalNeuralVoice({ engine = 'vits', lang = 'en', voiceId = '', silent = false } = {}) {
    if (engine === 'kokoro') {
      if (this.vitsDownloading.has('kokoro-82m')) return false;
      this.vitsDownloading.add('kokoro-82m');
      this._downloadingProgress['kokoro-82m'] = 0;
      this.neuralLoading = true;
      try {
        if (!silent) {
          this.onNeuralProgress?.({ progress: 0.05, pct: 5, voiceId: 'kokoro-82m', text: 'Loading Kokoro-82M Studio Voice…' });
        }
        await this.#rpcWorker({ type: 'loadKokoro' });
        this.kokoroReady = true;
        this.config.provider = 'browser-kokoro';
        this._setBadge('worker-kokoro', 'NEURAL: KOKORO-82M', false);
        this.onNeuralProgress?.({ progress: 1, pct: 100, voiceId: 'kokoro-82m', text: 'Kokoro-82M Studio Voice Ready' });
        return true;
      } catch (err) {
        this.onNeuralProgress?.({ progress: 0, pct: 0, voiceId: 'kokoro-82m', text: `Kokoro load failed: ${err.message}`, error: err.message });
        throw err;
      } finally {
        this.vitsDownloading.delete('kokoro-82m');
        delete this._downloadingProgress['kokoro-82m'];
        this.neuralLoading = this.vitsDownloading.size > 0;
      }
    }

    const targetLang = lang === 'fr' ? 'fr' : 'en';
    const chosenId = voiceId || this.#voiceIdForLang(targetLang);
    if (this.vitsDownloading.has(chosenId)) return false;
    this.vitsDownloading.add(chosenId);
    this._downloadingProgress[chosenId] = 0;
    this.neuralLoading = true;
    try {
      if (!silent) {
        this.onNeuralProgress?.({ progress: 0.05, pct: 5, voiceId: chosenId, text: `Downloading Neural Voice (${chosenId})…` });
      }
      await this.#rpcWorker({ type: 'download', voiceId: chosenId });
      this.vitsCachedVoices.add(chosenId);
      if (targetLang === 'fr') this.config.vitsVoiceFr = chosenId;
      else this.config.vitsVoiceEn = chosenId;
      this.vitsReady = true;
      if (this.config.provider === 'auto' || this.config.provider === 'browser-vits') {
        const tag = chosenId.includes('fr_FR') ? 'FR' : 'EN';
        this._setBadge('worker-piper', `NEURAL: PIPER ${tag}`, false);
      }
      this.onNeuralProgress?.({ progress: 1, pct: 100, voiceId: chosenId, text: `Neural Voice Ready (${chosenId})` });
      return true;
    } catch (err) {
      this.onNeuralProgress?.({ progress: 0, pct: 0, voiceId: chosenId, text: `Neural voice load failed: ${err.message}`, error: err.message });
      throw err;
    } finally {
      this.vitsDownloading.delete(chosenId);
      delete this._downloadingProgress[chosenId];
      this.neuralLoading = this.vitsDownloading.size > 0;
    }
  }

  // Pull & Push Audio Level / FFT / PCM APIs (for M5 Arc Core & legacy main.js)
  #sampleOsPulse() {
    if (!this._osSpeaking) {
      this._osPulseEnergy = 0;
      return 0;
    }
    const now = Date.now();
    const dt = Math.max(0, now - this._osPulseLastTs);
    const decayed = this._osPulseEnergy * Math.exp(-dt / 160);
    return Math.max(0.04, Math.min(1, decayed));
  }

  getAudioLevel() {
    if (this._playbackAnalyser && this._isSpeaking && !this._osSpeaking) {
      this._playbackAnalyser.getByteFrequencyData(this.fftBins);
      let sum = 0;
      const hi = Math.min(48, this.fftBins.length);
      for (let i = 1; i < hi; i++) sum += this.fftBins[i];
      this._currentAudioLevel = Math.min(1, sum / (Math.max(1, hi - 1) * 140));
      return this._currentAudioLevel;
    }
    if (this.analyser && this.listening) {
      this.analyser.getByteFrequencyData(this.fftBins);
      let sum = 0;
      const hi = Math.min(64, this.fftBins.length);
      for (let i = 2; i < hi; i++) sum += this.fftBins[i];
      this._currentAudioLevel = Math.min(1, sum / (Math.max(1, hi - 2) * 165));
      return this._currentAudioLevel;
    }
    if (this._osSpeaking) {
      this._currentAudioLevel = this.#sampleOsPulse();
      return this._currentAudioLevel;
    }
    return 0;
  }

  getFrequencyData(uint8Arr) {
    const out = uint8Arr instanceof Uint8Array ? uint8Arr : this.fftBins;
    if (this._playbackAnalyser && this._isSpeaking && !this._osSpeaking) {
      this._playbackAnalyser.getByteFrequencyData(out);
      return out;
    }
    if (this.analyser && this.listening) {
      this.analyser.getByteFrequencyData(out);
      return out;
    }
    if (this._osSpeaking) {
      const energy = this.#sampleOsPulse();
      const phase = Date.now() * 0.015;
      for (let i = 0; i < out.length; i++) {
        if (i >= 2 && i <= 48) {
          const formant = Math.exp(-Math.pow((i - 16) / 14, 2)) + 0.55 * Math.exp(-Math.pow((i - 34) / 10, 2));
          const ripple = 0.72 + 0.28 * Math.sin(phase + i * 0.45);
          out[i] = Math.min(255, Math.round(energy * formant * ripple * 220));
        } else {
          out[i] = 0;
        }
      }
      return out;
    }
    out.fill(0);
    return out;
  }

  getTimeDomainData(uint8Arr) {
    const out = uint8Arr instanceof Uint8Array ? uint8Arr : this._timeBins;
    if (this._playbackAnalyser && this._isSpeaking && !this._osSpeaking && typeof this._playbackAnalyser.getByteTimeDomainData === 'function') {
      this._playbackAnalyser.getByteTimeDomainData(out);
      return out;
    }
    if (this.analyser && this.listening && typeof this.analyser.getByteTimeDomainData === 'function') {
      this.analyser.getByteTimeDomainData(out);
      return out;
    }
    if (this._osSpeaking) {
      const energy = this.#sampleOsPulse();
      const t = Date.now() * 0.02;
      for (let i = 0; i < out.length; i++) {
        const wave = Math.sin(t + i * 0.35) * 0.65 + Math.sin(t * 1.7 + i * 0.72) * 0.35;
        out[i] = Math.max(0, Math.min(255, Math.round(128 + wave * energy * 72)));
      }
      return out;
    }
    out.fill(128);
    return out;
  }

  getEngineState() {
    return {
      activeTier: this._activeTier,
      badgeText: this.activeVoiceLabel,
      isFallback: this._isFallback,
      audioUnlocked: this.audioUnlocked,
      audioBlocked: this.audioBlocked,
      speaking: this._isSpeaking,
      listening: this.listening,
      muted: this._muted,
      langMode: this._langMode,
      sttLang: this.resolveSttLang(),
      continuousConversation: Boolean(this.config.continuousConversation),
      wakeWordMode: this.wakeWordMode,
      cachedVoices: [...this.vitsCachedVoices],
      downloadingVoices: { ...this._downloadingProgress },
      kokoroReady: this.kokoroReady,
      daemonOnline: Boolean(this.daemonContext.online && this.daemonContext.url),
      speed: clamp(this.config.speed, 0.75, 1.35),
    };
  }

  #startPlaybackAudioLoop(gen) {
    if (!this.onAudioLevel || !this._raf) return;
    const pump = () => {
      if (gen !== this._speakGen || !this._isSpeaking) return;
      const bins = this.getFrequencyData(this.fftBins);
      const lvl = this.getAudioLevel();
      this.onAudioLevel?.(bins, lvl);
      this.playbackRaf = this._raf(pump);
    };
    this.playbackRaf = this._raf(pump);
  }

  #stopPlaybackAudioLoop() {
    if (this.playbackRaf && this._cancelRaf) {
      try { this._cancelRaf(this.playbackRaf); } catch { /* ignore */ }
    }
    this.playbackRaf = null;
  }

  #cancelActivePlayback() {
    this.#stopPlaybackAudioLoop();
    if (this._osPulseTimer) {
      clearInterval(this._osPulseTimer);
      this._osPulseTimer = null;
    }
    this._osSpeaking = false;
    this._osPulseEnergy = 0;

    if (this._activeFetchAbort) {
      try { this._activeFetchAbort.abort(); } catch { /* ignore */ }
      this._activeFetchAbort = null;
    }

    if (this._activeSource) {
      const src = this._activeSource;
      this._activeSource = null;
      try { src.onended = null; } catch { /* ignore */ }
      try { src.stop(); } catch { /* ignore */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }

    if (this._speechSynthesis && typeof this._speechSynthesis.cancel === 'function') {
      try { this._speechSynthesis.cancel(); } catch { /* ignore */ }
    }

    // Settle active playback Promise synchronously -> guarantees ZERO #pumpStreamQueue deadlock!
    if (this._activeFinish) {
      const finish = this._activeFinish;
      this._activeFinish = null;
      finish(false);
    }

    this._currentAudioLevel = 0;
    this.onAudioLevel?.(null, 0);
  }

  #clearContinuousTimer() {
    if (this._continuousTimer) {
      clearTimeout(this._continuousTimer);
      this._continuousTimer = null;
    }
  }

  stopSpeaking() {
    this.#clearContinuousTimer();
    this._speakGen += 1;
    this._streamGen += 1;
    this._streamQueue = [];
    this._streamBuf = '';
    this._streamEnded = true;
    this.#cancelActivePlayback();
    const wasSpeaking = this._isSpeaking;
    this._isSpeaking = false;
    this.#resumeRecognitionAfterSpeech();
    if (wasSpeaking) {
      this.onStateChange?.(this.listening ? 'listening' : 'idle');
    }
  }

  // Echo gating for continuous/wake STT during speech output
  #pauseRecognitionForSpeech() {
    if (!this.recognition || !this.listening || this._pausedForEcho) return;
    this._pausedForEcho = true;
    try { this.recognition.stop(); } catch { /* ignore */ }
  }

  #resumeRecognitionAfterSpeech() {
    if (!this._pausedForEcho) return;
    this._pausedForEcho = false;
    if (this.recognition && this.wakeWordMode && this.listening) {
      try { this.recognition.start(); } catch { /* ignore */ }
    }
  }

  async startMicVisualizer() {
    if (this.micStream || !this._navigator?.mediaDevices?.getUserMedia) return;
    try {
      this.micStream = await this._navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const ctx = this.#ensureAudioGraph();
      if (!ctx || typeof ctx.createMediaStreamSource !== 'function') return;
      const src = ctx.createMediaStreamSource(this.micStream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.8;
      src.connect(this.analyser);
      if (this._raf) {
        const micBins = new Uint8Array(this.analyser.frequencyBinCount || 128);
        const pump = () => {
          if (!this.analyser) return;
          this.analyser.getByteFrequencyData(micBins);
          let sum = 0;
          const end = Math.min(micBins.length, 64);
          for (let i = 2; i < end; i++) sum += micBins[i];
          const micLevel = end > 2 ? Math.min(1, sum / ((end - 2) * 165)) : 0;
          if (!this._isSpeaking) {
            this.fftBins.set(micBins.subarray(0, this.fftBins.length));
            this.onAudioLevel?.(micBins, micLevel);
          }

          // Echo-gated voice barge-in detection using isolated MIC level only
          if (this.config.bargeIn && this._isSpeaking && micLevel > 0.28) {
            this._bargeInFrames += 1;
            if (this._bargeInFrames >= 3) {
              this._bargeInFrames = 0;
              this.stopSpeaking();
            }
          } else {
            this._bargeInFrames = 0;
          }
          this.fftRaf = this._raf(pump);
        };
        this.fftRaf = this._raf(pump);
      }
    } catch { /* microphone visualizer is optional */ }
  }

  stopMicVisualizer() {
    if (this.fftRaf && this._cancelRaf) {
      try { this._cancelRaf(this.fftRaf); } catch { /* ignore */ }
    }
    this.fftRaf = null;
    this.analyser = null;
    this._bargeInFrames = 0;
    try { this.micStream?.getTracks?.().forEach((t) => t.stop()); } catch { /* ignore */ }
    this.micStream = null;
    if (!this._isSpeaking) {
      this._currentAudioLevel = 0;
      this.onAudioLevel?.(null, 0);
    }
  }

  toggleWakeWord(enabled) {
    const next = Boolean(enabled);
    if (next) {
      if (!this.listening || !this.wakeWordMode) {
        this.startListening({ continuous: true });
      }
    } else {
      this.wakeWordMode = false;
      this._wakeArmedUntil = 0;
      if (this.listening) this.stopListening();
    }
    return this.wakeWordMode;
  }

  startListening({ continuous = false } = {}) {
    if (!this.supportsRecognition) {
      throw new Error('Speech recognition requires Chrome, Edge, or Safari.');
    }
    this.#clearContinuousTimer();
    this.unlockAudio();
    this.stopSpeaking();
    this.stopListening();
    this.wakeWordMode = Boolean(continuous);

    const SR = this._speechRecognitionCtor
      || (typeof globalThis.window !== 'undefined' ? (globalThis.window.SpeechRecognition || globalThis.window.webkitSpeechRecognition) : null);
    const rec = new SR();
    rec.lang = this.resolveSttLang();
    rec.continuous = this.wakeWordMode;
    rec.interimResults = true;

    rec.onstart = () => {
      this.listening = true;
      this.playSfx('wake');
      this.startMicVisualizer();
      this.onStateChange?.('listening');
    };

    rec.onresult = (event) => {
      // Echo gate: ignore recognition results while Majoris is actively speaking
      if (this._isSpeaking) return;

      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex || 0; i < event.results.length; i++) {
        const res = event.results[i];
        const chunk = res?.[0]?.transcript || '';
        if (res?.isFinal) finalText += chunk;
        else interim += chunk;
      }

      if (interim.trim()) {
        this.onTranscript?.({ text: interim.trim(), final: false, lang: this._lastDetectedLang || 'en', command: null });
      }

      const cleaned = finalText.trim();
      if (!cleaned) return;

      let delivered = cleaned;
      if (this.wakeWordMode) {
        const wakeMatch = cleaned.match(/^(?:(?:hey|ok|okay|dis|salut)\s+)?majoris[,:\s]*(.*)$/i);
        if (wakeMatch) {
          const rest = (wakeMatch[1] || '').trim();
          if (!rest) {
            this.playSfx('wake');
            this._wakeArmedUntil = Date.now() + 8000;
            return;
          }
          delivered = rest;
          this._wakeArmedUntil = 0;
        } else if (Date.now() <= this._wakeArmedUntil) {
          this._wakeArmedUntil = 0;
        } else {
          return;
        }
      }

      const detected = this._langMode === 'auto' ? detectLang(delivered) : this._langMode;
      this._lastDetectedLang = detected;
      const command = parseVoiceCommand(delivered, detected);

      if (command) {
        if (command.action === 'stop') this.stopSpeaking();
        else if (command.action === 'mute') this.muted = true;
        else if (command.action === 'unmute') this.muted = false;
        else if (command.action === 'set_lang' && command.params?.lang) this.langMode = command.params.lang;
        this.onCommand?.(command);
      }

      this.onTranscript?.({ text: delivered, final: true, lang: detected, command });

      if (!this.wakeWordMode) {
        this.stopListening();
      }
    };

    rec.onerror = () => {
      if (!this.wakeWordMode) this.stopListening();
    };

    rec.onend = () => {
      if (this._pausedForEcho) return;
      if (this.wakeWordMode && this.listening) {
        try {
          rec.lang = this.resolveSttLang();
          rec.start();
        } catch {
          this.stopListening();
        }
      } else {
        this.listening = false;
        this.stopMicVisualizer();
        this.onStateChange?.(this._isSpeaking ? 'speaking' : 'idle');
      }
    };

    this.recognition = rec;
    rec.start();
  }

  stopListening() {
    this.#clearContinuousTimer();
    this.wakeWordMode = false;
    this._wakeArmedUntil = 0;
    this._pausedForEcho = false;
    this.listening = false;
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch { /* ignore */ }
      this.recognition = null;
    }
    this.stopMicVisualizer();
    this.onStateChange?.(this._isSpeaking ? 'speaking' : 'idle');
  }

  // Streamed & non-streamed unified queue entry points
  beginStreamSpeech(lang = 'auto') {
    if (this._muted) return;
    this.stopSpeaking();
    this._streamBuf = '';
    this._streamLang = lang === 'fr' ? 'fr' : (lang === 'en' ? 'en' : 'auto');
    this._streamQueue = [];
    this._streamSentenceIdx = 0;
    this._streamEnded = false;
    this._streamGen += 1;
  }

  #scheduleContinuousListen() {
    if (!this.config.continuousConversation || this.listening || this._muted || !this.supportsRecognition) return;
    this.#clearContinuousTimer();
    this._continuousTimer = setTimeout(() => {
      this._continuousTimer = null;
      if (!this._isSpeaking && !this._muted && !this.listening && this.config.continuousConversation) {
        try {
          this.startListening({ continuous: false });
        } catch { /* ignore */ }
      }
    }, this._continuousDelayMs);
    this._continuousTimer.unref?.();
  }

  pushStreamDelta(deltaText) {
    if (this._muted || this._streamEnded || !deltaText) return;
    this._streamBuf += String(deltaText);
    const { sentences, remainder } = extractStreamSentences(this._streamBuf);
    if (!sentences.length) return;
    this._streamBuf = remainder;

    for (const rawSentence of sentences) {
      const targetLang = this._streamLang === 'auto' ? detectLang(rawSentence) : this._streamLang;
      const cleaned = cleanTextForSpeech(rawSentence, targetLang);
      if (!cleaned) continue;
      this._streamQueue.push({
        index: this._streamSentenceIdx++,
        text: cleaned,
        lang: targetLang,
      });
    }

    if (this._streamQueue.length > 0) {
      this.#ensurePump(this._streamGen);
    }
  }

  endStreamSpeech(langOverride = '') {
    if (langOverride === 'fr' || langOverride === 'en') {
      this._streamLang = langOverride;
    }
    const wasCanceled = this._streamEnded;
    this._streamEnded = true;
    if (this._muted || wasCanceled) return Promise.resolve();

    const rem = this._streamBuf.trim();
    this._streamBuf = '';
    if (rem) {
      const targetLang = this._streamLang === 'auto' ? detectLang(rem) : this._streamLang;
      const cleaned = cleanTextForSpeech(rem, targetLang);
      const chunks = splitSpeakableSentences(cleaned);
      for (const chunk of chunks) {
        if (chunk.length >= 1) {
          this._streamQueue.push({
            index: this._streamSentenceIdx++,
            text: chunk,
            lang: targetLang,
          });
        }
      }
    }

    if (this._streamQueue.length > 0) {
      return this.#ensurePump(this._streamGen);
    }
    if (!this._streamPumping) {
      this.#scheduleContinuousListen();
      return Promise.resolve();
    }
    return this._activePumpPromise || Promise.resolve();
  }

  async speak(text, lang = 'auto', { interrupt = true } = {}) {
    if (this._muted || !text) return;
    const targetLang = lang === 'auto' || !lang ? detectLang(text) : (lang === 'fr' ? 'fr' : 'en');
    const clean = cleanTextForSpeech(text, targetLang);
    if (!clean) return;

    const sentences = splitSpeakableSentences(clean);
    if (!sentences.length) return;

    if (interrupt) {
      this.stopSpeaking();
      this._streamLang = targetLang;
      this._streamSentenceIdx = 0;
      this._streamEnded = true;
      this._streamGen += 1;
    }

    for (const sentence of sentences) {
      this._streamQueue.push({
        index: this._streamSentenceIdx++,
        text: sentence,
        lang: targetLang,
      });
    }

    await this.#ensurePump(this._streamGen);
  }

  #ensurePump(gen) {
    if (this._streamPumping && this._activePumpGen === gen && this._activePumpPromise) {
      return this._activePumpPromise;
    }
    this._streamPumping = true;
    this._activePumpGen = gen;
    const p = this.#pumpQueue(gen).finally(() => {
      // Only clear pumping flag if this pump is still the active generation (prevents race/deadlock!)
      if (this._activePumpGen === gen) {
        this._streamPumping = false;
        this._activePumpPromise = null;
      }
    });
    this._activePumpPromise = p;
    return p;
  }

  async #pumpQueue(myGen) {
    const speakGen = this._speakGen;
    let nextPrefetch = null; // { item, promise }
    let completedNaturally = false;

    try {
      while (this._streamQueue.length > 0 && myGen === this._streamGen && speakGen === this._speakGen && !this._muted && !this.audioBlocked) {
        const item = this._streamQueue.shift();
        let synthResult = null;
        try {
          if (nextPrefetch && nextPrefetch.item === item) {
            synthResult = await nextPrefetch.promise;
            nextPrefetch = null;
          } else {
            nextPrefetch = null;
            synthResult = await this.#synthesizeSentence(item, myGen, speakGen);
          }
        } catch (err) {
          this.onTrace?.({ phase: 'voice', thought: `TTS synth error: ${err?.message || err}` });
          continue;
        }

        if (myGen !== this._streamGen || speakGen !== this._speakGen || this._muted) {
          return;
        }

        // Lookahead = 1 double-buffered prefetch: start synthesizing sentence i+1 WHILE sentence i plays!
        if (this._streamQueue.length > 0) {
          const upcoming = this._streamQueue[0];
          nextPrefetch = {
            item: upcoming,
            promise: this.#synthesizeSentence(upcoming, myGen, speakGen).catch((err) => ({
              kind: 'os-fallback',
              tier: 'os-fallback',
              engine: 'os-fallback',
              badge: 'OS FALLBACK (NEURAL ERR)',
              isFallback: true,
              error: err?.message || String(err),
              text: upcoming.text,
              lang: upcoming.lang,
            })),
          };
        }

        try {
          await this.#playSynthesizedItem(item, synthResult, myGen, speakGen);
        } catch (err) {
          this.onTrace?.({ phase: 'voice', thought: `TTS playback error: ${err?.message || err}` });
        }
      }

      if (myGen === this._streamGen && speakGen === this._speakGen && !this._muted && this._streamEnded && !this.audioBlocked) {
        completedNaturally = true;
      }
    } finally {
      if (this._activePumpGen === myGen && myGen === this._streamGen && speakGen === this._speakGen) {
        this._isSpeaking = false;
        this.#stopPlaybackAudioLoop();
        this.#resumeRecognitionAfterSpeech();
        this.onStateChange?.(this.listening ? 'listening' : 'idle');

        if (completedNaturally) {
          this.#scheduleContinuousListen();
        }
      }
    }
  }

  async #synthesizeViaDaemon(text, lang, gen, speakGen) {
    if (!this._fetch) return null;
    if (!this.daemonContext.online || !this.daemonContext.url) return null;
    const { provider, voiceName, ttsBaseUrl, apiKey, speed } = this.config;
    if (provider === 'browser-os' || provider === 'browser-vits' || provider === 'browser-kokoro') return null;

    // 30s negative cache on 204 in auto mode so sentence streaming has 0ms overhead
    if (provider === 'auto' && Date.now() < this._daemonNoTtsUntil) return null;

    const ac = new AbortController();
    this._activeFetchAbort = ac;
    const timeoutId = setTimeout(() => ac.abort(), 14000);
    timeoutId.unref?.();

    try {
      const extraHeaders = this.getDaemonHeaders ? (this.getDaemonHeaders() || {}) : {};
      const headers = {
        'Content-Type': 'application/json',
        ...extraHeaders,
        ...(this.daemonContext.token && !extraHeaders.Authorization ? { Authorization: `Bearer ${this.daemonContext.token}` } : {}),
      };
      const res = await this._fetch(`${this.daemonContext.url}/api/tts`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text,
          lang,
          provider,
          voice: provider !== 'auto' ? voiceName : '',
          speed: clamp(speed, 0.75, 1.35),
          ttsBaseUrl,
          apiKey,
        }),
        signal: ac.signal,
      });

      if (gen !== this._streamGen || speakGen !== this._speakGen) return null;

      if (res.status === 204) {
        if (provider === 'auto') {
          this._daemonNoTtsUntil = Date.now() + 30000;
        }
        return null;
      }

      if (res.status === 200) {
        const buf = await res.arrayBuffer();
        if (buf && buf.byteLength > 44) {
          const prov = (res.headers?.get?.('X-Majoris-Voice-Provider') || 'NEURAL').trim();
          const voiceId = (res.headers?.get?.('X-Majoris-Voice-Id') || '').trim();
          const badge = `DAEMON: ${prov.toUpperCase()}`;
          return {
            kind: 'audio-buffer',
            tier: 'daemon',
            engine: `daemon:${prov.toLowerCase()}`,
            voiceId,
            badge,
            isFallback: false,
            wavBuffer: buf,
            appliedSpeed: clamp(speed, 0.75, 1.35),
          };
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeoutId);
      if (this._activeFetchAbort === ac) this._activeFetchAbort = null;
    }
  }

  async #synthesizeViaWorker(text, lang, gen, speakGen) {
    const { provider, kokoroVoice, speed } = this.config;
    if (provider === 'browser-os') return null;

    const clampedSpeed = clamp(speed, 0.75, 1.35);

    // Kokoro-82M (Studio EN only; French routes automatically to Piper FR)
    if ((provider === 'browser-kokoro' || this.kokoroReady) && lang === 'en') {
      try {
        const res = await this.#rpcWorker({
          type: 'synthesize',
          engine: 'kokoro',
          voiceId: kokoroVoice || 'bm_george',
          text,
          lang: 'en',
          speed: clampedSpeed,
        });
        if (gen !== this._streamGen || speakGen !== this._speakGen) return null;
        if (res?.wavBuffer && res.wavBuffer.byteLength > 44) {
          return {
            kind: 'audio-buffer',
            tier: 'worker-kokoro',
            engine: 'worker-kokoro',
            voiceId: res.voiceId || kokoroVoice || 'bm_george',
            badge: 'NEURAL: KOKORO-82M',
            isFallback: false,
            wavBuffer: res.wavBuffer,
            appliedSpeed: res.appliedSpeed || clampedSpeed,
          };
        }
      } catch (err) {
        this.onTrace?.({ phase: 'voice', thought: `Kokoro worker error: ${err.message}` });
      }
    }

    // Piper VITS ONNX (EN & FR)
    const voiceId = this.#voiceIdForLang(lang);
    if (this.vitsCachedVoices.has(voiceId)) {
      try {
        const res = await this.#rpcWorker({
          type: 'synthesize',
          engine: 'piper',
          voiceId,
          text,
          lang,
          speed: clampedSpeed,
        });
        if (gen !== this._streamGen || speakGen !== this._speakGen) return null;
        if (res?.wavBuffer && res.wavBuffer.byteLength > 44) {
          return {
            kind: 'audio-buffer',
            tier: 'worker-piper',
            engine: 'worker-piper',
            voiceId,
            badge: `NEURAL: PIPER ${lang.toUpperCase()}`,
            isFallback: false,
            wavBuffer: res.wavBuffer,
            appliedSpeed: res.appliedSpeed || clampedSpeed,
          };
        }
      } catch (err) {
        this.onTrace?.({ phase: 'voice', thought: `Piper worker error (${voiceId}): ${err.message}` });
        return {
          kind: 'os-fallback',
          tier: 'os-fallback',
          engine: 'os-fallback',
          badge: 'OS FALLBACK (NEURAL ERR)',
          isFallback: true,
          error: err.message,
          text,
          lang,
        };
      }
    } else if (!this.vitsDownloading.has(voiceId)) {
      // Trigger non-blocking background warm for this language so next sentence promotes to Piper Neural
      this.warmNeuralVoice(lang, { silent: true }).catch(() => {});
    }

    return null;
  }

  async #synthesizeViaCloudByok(text, lang, gen, speakGen) {
    if (!this._fetch) return null;
    const { provider, apiKey, ttsBaseUrl, voiceName, speed } = this.config;
    if (!apiKey) return null;

    const clampedSpeed = clamp(speed, 0.75, 1.35);

    if (provider === 'openai') {
      const base = (ttsBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
      const voice = voiceName || (lang === 'fr' ? 'nova' : 'onyx');
      for (const model of ['gpt-4o-mini-tts', 'tts-1-hd']) {
        const ac = new AbortController();
        this._activeFetchAbort = ac;
        const tid = setTimeout(() => ac.abort(), 14000);
        tid.unref?.();
        try {
          const res = await this._fetch(`${base}/audio/speech`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, input: text, voice, speed: clampedSpeed }),
            signal: ac.signal,
          });
          if (gen !== this._streamGen || speakGen !== this._speakGen) return null;
          if (res.ok) {
            const buf = await res.arrayBuffer();
            if (buf && buf.byteLength > 44) {
              return {
                kind: 'audio-buffer',
                tier: 'cloud-openai',
                engine: 'cloud-openai',
                voiceId: voice,
                badge: 'CLOUD: OPENAI',
                isFallback: false,
                wavBuffer: buf,
                appliedSpeed: clampedSpeed,
              };
            }
          }
        } catch { /* try fallback model */ } finally {
          clearTimeout(tid);
          if (this._activeFetchAbort === ac) this._activeFetchAbort = null;
        }
      }
    }

    if (provider === 'elevenlabs') {
      const vid = voiceName || (lang === 'fr' ? 'EXAVITQu4vr4xnSDxMaL' : '21m00Tcm4TlvDq8ikWAM');
      for (const modelId of ['eleven_flash_v2_5', 'eleven_multilingual_v2']) {
        const ac = new AbortController();
        this._activeFetchAbort = ac;
        const tid = setTimeout(() => ac.abort(), 14000);
        tid.unref?.();
        try {
          const res = await this._fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}`, {
            method: 'POST',
            headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
            body: JSON.stringify({
              text,
              model_id: modelId,
              voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.18, use_speaker_boost: true },
            }),
            signal: ac.signal,
          });
          if (gen !== this._streamGen || speakGen !== this._speakGen) return null;
          if (res.ok) {
            const buf = await res.arrayBuffer();
            if (buf && buf.byteLength > 44) {
              return {
                kind: 'audio-buffer',
                tier: 'cloud-elevenlabs',
                engine: 'cloud-elevenlabs',
                voiceId: vid,
                badge: 'CLOUD: ELEVENLABS',
                isFallback: false,
                wavBuffer: buf,
                appliedSpeed: 1.0,
              };
            }
          }
        } catch { /* try fallback model */ } finally {
          clearTimeout(tid);
          if (this._activeFetchAbort === ac) this._activeFetchAbort = null;
        }
      }
    }

    return null;
  }

  async #synthesizeSentence(item, myGen, speakGen) {
    const { text, lang } = item;

    // Tier 1: Online Local Daemon /api/tts
    const daemonRes = await this.#synthesizeViaDaemon(text, lang, myGen, speakGen);
    if (daemonRes) return daemonRes;
    if (myGen !== this._streamGen || speakGen !== this._speakGen) return null;

    // Tier 2: Browser On-Device Neural Worker (Piper EN/FR + optional Kokoro EN)
    const workerRes = await this.#synthesizeViaWorker(text, lang, myGen, speakGen);
    if (workerRes && workerRes.kind === 'audio-buffer') return workerRes;
    if (myGen !== this._streamGen || speakGen !== this._speakGen) return null;

    // Tier 3: Direct Cloud BYOK (OpenAI / ElevenLabs)
    const cloudRes = await this.#synthesizeViaCloudByok(text, lang, myGen, speakGen);
    if (cloudRes) return cloudRes;
    if (myGen !== this._streamGen || speakGen !== this._speakGen) return null;

    // Tier 4: Explicit Transparent Emergency OS SpeechSynthesis
    if (workerRes && workerRes.kind === 'os-fallback') return workerRes;

    const voiceId = this.#voiceIdForLang(lang);
    let badge = 'OS FALLBACK';
    if (this.config.provider === 'browser-os') {
      badge = 'OS VOICE';
    } else if (this.vitsDownloading.has(voiceId)) {
      const pct = Math.round(this._downloadingProgress[voiceId] || 0);
      badge = `OS FALLBACK · NEURAL ${pct}%`;
    }

    return {
      kind: 'os-fallback',
      tier: 'os-fallback',
      engine: 'os-fallback',
      badge,
      isFallback: true,
      text,
      lang,
    };
  }

  async #playSynthesizedItem(item, result, myGen, speakGen) {
    if (!result || myGen !== this._streamGen || speakGen !== this._speakGen || this._muted) return false;

    this.#pauseRecognitionForSpeech();
    this._isSpeaking = true;
    this._setBadge(result.tier, result.badge, result.isFallback);
    this.onStateChange?.('speaking');
    this.onSentenceActive?.({
      index: item.index,
      text: item.text,
      lang: item.lang,
      engine: result.engine,
    });

    if (result.kind === 'audio-buffer') {
      return this.#playWavArrayBuffer(result.wavBuffer, result, myGen, speakGen);
    }

    return this.#playOsSpeech(item.text, item.lang, myGen, speakGen);
  }

  async #playWavArrayBuffer(wavBuf, meta, myGen, speakGen) {
    const ctx = this.#ensureAudioGraph();
    if (!ctx) return false;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        await ctx.resume();
      } catch (err) {
        this.#reportAudioBlocked(err?.message || 'AudioContext suspended by autoplay policy.');
        return false;
      }
      if (ctx.state === 'suspended') {
        this.#reportAudioBlocked('AudioContext suspended by browser autoplay policy.');
        return false;
      }
    }

    this.audioUnlocked = ctx.state === 'running';
    this.audioBlocked = false;

    if (myGen !== this._streamGen || speakGen !== this._speakGen || this._muted) return false;

    let audioBuffer;
    try {
      audioBuffer = await ctx.decodeAudioData(wavBuf.slice(0));
    } catch (err) {
      this.onTrace?.({ phase: 'voice', thought: `Audio decode error: ${err?.message || err}` });
      return false;
    }
    if (myGen !== this._streamGen || speakGen !== this._speakGen || this._muted) return false;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (completed = true) => {
        if (settled) return;
        settled = true;
        this.#stopPlaybackAudioLoop();
        if (this._activeFinish === finish) this._activeFinish = null;
        if (this._activeSource === src) this._activeSource = null;
        try { src.onended = null; } catch { /* ignore */ }
        try { src.disconnect(); } catch { /* ignore */ }
        this._currentAudioLevel = 0;
        this.onAudioLevel?.(null, 0);
        resolve(completed);
      };

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      const targetSpeed = clamp(this.config.speed || 1.0, 0.75, 1.35);
      const applied = clamp(meta.appliedSpeed || 1.0, 0.5, 2.0);
      if (src.playbackRate) {
        src.playbackRate.value = clamp(targetSpeed / applied, 0.5, 2.0);
      }
      src.connect(this._gainNode || ctx.destination);

      this._activeSource = src;
      this._activeFinish = finish;
      src.onended = () => finish(true);

      this.#startPlaybackAudioLoop(speakGen);
      try {
        src.start(0);
      } catch (err) {
        this.#reportAudioBlocked(err?.message || 'AudioBufferSourceNode start failed.');
        finish(false);
      }
    });
  }

  async #playOsSpeech(text, lang, myGen, speakGen) {
    if (!this._speechSynthesis || typeof this._speechSynthesis.speak !== 'function') return false;
    if (myGen !== this._streamGen || speakGen !== this._speakGen || this._muted) return false;

    return new Promise((resolve) => {
      let settled = false;
      let watchdog = null;
      const finish = (completed = true) => {
        if (settled) return;
        settled = true;
        if (watchdog) {
          clearTimeout(watchdog);
          watchdog = null;
        }
        this._osSpeaking = false;
        this._osPulseEnergy = 0;
        if (this._osPulseTimer) {
          clearInterval(this._osPulseTimer);
          this._osPulseTimer = null;
        }
        this.#stopPlaybackAudioLoop();
        if (this._activeFinish === finish) this._activeFinish = null;
        this._currentAudioLevel = 0;
        this.onAudioLevel?.(null, 0);
        resolve(completed);
      };

      this._activeFinish = finish;
      this._osSpeaking = true;
      this._osPulseEnergy = 0.45;
      this._osPulseLastTs = Date.now();

      try {
        const voices = typeof this._speechSynthesis.getVoices === 'function' ? (this._speechSynthesis.getVoices() || []) : [];
        let chosen = null;
        if (this.config.voiceName) {
          chosen = voices.find((v) => v.name === this.config.voiceName && (v.lang || '').toLowerCase().startsWith(lang))
            || voices.find((v) => v.name === this.config.voiceName);
        }
        if (!chosen) {
          const ranked = voices
            .map((v) => ({ v, score: scoreBrowserVoice(v, lang) }))
            .filter((x) => x.score > -500)
            .sort((a, b) => b.score - a.score);
          chosen = ranked[0]?.v || voices.find((v) => (v.lang || '').toLowerCase().startsWith(lang)) || null;
        }

        const UtteranceCtor = typeof globalThis.SpeechSynthesisUtterance === 'function'
          ? globalThis.SpeechSynthesisUtterance
          : class { constructor(t) { this.text = t; } };
        const utt = new UtteranceCtor(text);
        utt.lang = chosen?.lang || (lang === 'fr' ? 'fr-FR' : 'en-US');
        utt.rate = clamp(this.config.speed || 1.0, 0.75, 1.35);
        utt.pitch = 1.0;
        if (chosen) utt.voice = chosen;

        let started = false;
        utt.onstart = () => {
          started = true;
        };
        utt.onboundary = () => {
          started = true;
          this._osPulseEnergy = 0.72;
          this._osPulseLastTs = Date.now();
          if (this.onAudioLevel) {
            const bins = this.getFrequencyData(this.fftBins);
            this.onAudioLevel(bins, this.getAudioLevel());
          }
        };
        utt.onend = () => finish(true);
        utt.onerror = () => finish(false);

        if (voices.length === 0) {
          watchdog = setTimeout(() => {
            if (!started) finish(false);
          }, 350);
          watchdog.unref?.();
        }

        this.#startPlaybackAudioLoop(speakGen);
        this._speechSynthesis.speak(utt);
      } catch {
        finish(false);
      }
    });
  }

  destroy() {
    this.stopSpeaking();
    this.stopListening();
    if (this._worker) {
      try { this._worker.terminate?.(); } catch { /* ignore */ }
      this._worker = null;
    }
    this._workerPending.clear();
    if (this.audioCtx) {
      try { this.audioCtx.close?.(); } catch { /* ignore */ }
      this.audioCtx = null;
    }
  }
}

// Backwards-compatible export alias for web/js/main.js
export { VoiceEngine as MajorisVoice };
