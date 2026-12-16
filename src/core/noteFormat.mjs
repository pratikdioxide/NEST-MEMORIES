/* Pure rich-note parser and editor transform helpers (zero DOM dependencies).
   Supports:
   - Point-wise dash lists: `- statement` at start of line
   - Quotes: `"statement"` (full-line quote block or inline quote)
   - Bold (WhatsApp style): `*word*`
   - Underline: `_word_`
   - Multi-color word highlights: `==color:word==` or `==word==` (defaults to yellow) */

export const HIGHLIGHT_COLORS = [
  { id: 'yellow', label: 'Yellow' },
  { id: 'green', label: 'Green' },
  { id: 'blue', label: 'Blue' },
  { id: 'pink', label: 'Pink' },
  { id: 'purple', label: 'Purple' },
];

export const HIGHLIGHT_SET = new Set(HIGHLIGHT_COLORS.map((c) => c.id));

const isWordChar = (ch) => Boolean(ch && /[\p{L}\p{N}]/u.test(ch));
const isTokenWordChar = (ch) => Boolean(ch && /[\p{L}\p{N}_'\-]/u.test(ch));

function pushText(tokens, text) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === 'text') last.text += text;
  else tokens.push({ type: 'text', text });
}

function findClosingHighlight(str, from) {
  const idx = str.indexOf('==', from);
  if (idx <= from) return -1;
  return idx;
}

function findClosingDelim(str, from, delim) {
  for (let i = from; i < str.length; i += 1) {
    if (str[i] !== delim) continue;
    if (i === from) continue; // empty
    const prev = str[i - 1];
    const next = str[i + 1] || '';
    if (/\s/.test(prev)) continue;
    // Allow delimiter if followed by end, whitespace, punctuation, or formatting closer (*, _, =, ")
    if (next && isWordChar(next)) continue;
    return i;
  }
  return -1;
}

function findClosingQuote(str, from) {
  for (let i = from; i < str.length; i += 1) {
    if (str[i] !== '"') continue;
    if (i === from) continue;
    const prev = str[i - 1];
    const next = str[i + 1] || '';
    if (/\s/.test(prev)) continue;
    if (next && isWordChar(next)) continue;
    return i;
  }
  return -1;
}

export function parseNoteInline(input, depth = 0) {
  const str = String(input ?? '');
  if (!str) return [];
  if (depth > 4) return [{ type: 'text', text: str }];

  const tokens = [];
  let i = 0;

  while (i < str.length) {
    const ch = str[i];
    const prev = i > 0 ? str[i - 1] : '';
    const next = i + 1 < str.length ? str[i + 1] : '';

    // 1. Highlight: ==color:text== or ==text==
    if (ch === '=' && next === '=') {
      const close = findClosingHighlight(str, i + 2);
      if (close > i + 2) {
        const rawInner = str.slice(i + 2, close);
        let color = 'yellow';
        let body = rawInner;
        const colon = rawInner.indexOf(':');
        if (colon > 0) {
          const maybe = rawInner.slice(0, colon).toLowerCase();
          if (HIGHLIGHT_SET.has(maybe) && rawInner.length > colon + 1) {
            color = maybe;
            body = rawInner.slice(colon + 1);
          }
        }
        if (body.trim()) {
          tokens.push({ type: 'highlight', color, children: parseNoteInline(body, depth + 1) });
          i = close + 2;
          continue;
        }
      }
    }

    // 2. Bold (WhatsApp style): *text*
    if (ch === '*' && (!prev || !isWordChar(prev)) && next && !/\s/.test(next) && next !== '*') {
      const close = findClosingDelim(str, i + 1, '*');
      if (close > i + 1) {
        const inner = str.slice(i + 1, close);
        tokens.push({ type: 'bold', children: parseNoteInline(inner, depth + 1) });
        i = close + 1;
        continue;
      }
    }

    // 3. Underline: _text_
    if (ch === '_' && (!prev || !isWordChar(prev)) && next && !/\s/.test(next) && next !== '_') {
      const close = findClosingDelim(str, i + 1, '_');
      if (close > i + 1) {
        const inner = str.slice(i + 1, close);
        tokens.push({ type: 'underline', children: parseNoteInline(inner, depth + 1) });
        i = close + 1;
        continue;
      }
    }

    // 4. Inline quote: "text"
    if (ch === '"' && (!prev || !isWordChar(prev)) && next && !/\s/.test(next) && next !== '"') {
      const close = findClosingQuote(str, i + 1);
      if (close > i + 1) {
        const inner = str.slice(i + 1, close);
        tokens.push({ type: 'quote', children: parseNoteInline(inner, depth + 1) });
        i = close + 1;
        continue;
      }
    }

    pushText(tokens, ch);
    i += 1;
  }

  return tokens;
}

/* Detects whether a trimmed line is a single standalone `"quote"` from start to end. */
function isStandaloneQuoteLine(trimmed) {
  if (trimmed.length < 3) return false;
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return false;
  const inner = trimmed.slice(1, -1);
  if (!inner.trim()) return false;
  // If there's another closing quote with extra text outside (e.g. `"a" and "b"`), keep it inline
  if (inner.includes('"')) return false;
  return true;
}

export function parseNoteBlocks(rawText) {
  const normalized = String(rawText ?? '').replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const blocks = [];

  let listItems = null;
  let paraLines = null;

  const flushList = () => {
    if (listItems && listItems.length) {
      blocks.push({ type: 'list', items: listItems });
    }
    listItems = null;
  };

  const flushPara = () => {
    if (paraLines && paraLines.length) {
      blocks.push({ type: 'paragraph', lines: paraLines });
    }
    paraLines = null;
  };

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      flushPara();
      continue;
    }

    const bulletMatch = line.match(/^\s*-\s+(.*)$/);
    if (bulletMatch) {
      flushPara();
      if (!listItems) listItems = [];
      listItems.push(parseNoteInline(bulletMatch[1]));
      continue;
    }

    if (isStandaloneQuoteLine(trimmed)) {
      flushList();
      flushPara();
      blocks.push({ type: 'blockquote', children: parseNoteInline(trimmed.slice(1, -1)) });
      continue;
    }

    flushList();
    if (!paraLines) paraLines = [];
    paraLines.push(parseNoteInline(line));
  }

  flushList();
  flushPara();
  return blocks;
}

/* Expands a collapsed cursor to the touching word so toolbar actions work with one click. */
export function resolveTargetRange(value, start, end) {
  const s = Math.max(0, Math.min(start ?? 0, value.length));
  const e = Math.max(s, Math.min(end ?? s, value.length));
  if (s !== e) return { start: s, end: e, expanded: false };

  let ls = s;
  let le = e;
  while (ls > 0 && isTokenWordChar(value[ls - 1])) ls -= 1;
  while (le < value.length && isTokenWordChar(value[le])) le += 1;
  if (le > ls) return { start: ls, end: le, expanded: true };
  return { start: s, end: e, expanded: false };
}

/* Wraps or toggles a symmetric/asymmetric marker (bold `*`, underline `_`, quote `"`). */
export function applyWrapFormat(value, selStart, selEnd, openTok, closeTok = openTok, placeholder = 'text') {
  const str = String(value ?? '');
  const { start, end } = resolveTargetRange(str, selStart, selEnd);
  const selected = str.slice(start, end);

  if (!selected) {
    const next = str.slice(0, start) + openTok + placeholder + closeTok + str.slice(end);
    return {
      value: next,
      start: start + openTok.length,
      end: start + openTok.length + placeholder.length,
    };
  }

  // Case 1: markers are already just outside the selection
  const before = str.slice(Math.max(0, start - openTok.length), start);
  const after = str.slice(end, end + closeTok.length);
  if (before === openTok && after === closeTok) {
    const next = str.slice(0, start - openTok.length) + selected + str.slice(end + closeTok.length);
    return {
      value: next,
      start: start - openTok.length,
      end: start - openTok.length + selected.length,
    };
  }

  // Case 2: markers are included inside the selection
  if (
    selected.length > openTok.length + closeTok.length &&
    selected.startsWith(openTok) &&
    selected.endsWith(closeTok)
  ) {
    const inner = selected.slice(openTok.length, selected.length - closeTok.length);
    const next = str.slice(0, start) + inner + str.slice(end);
    return { value: next, start, end: start + inner.length };
  }

  // Otherwise wrap (trimming outer whitespace cleanly if user dragged loosely)
  const lead = selected.match(/^\s*/)[0];
  const trail = selected.match(/\s*$/)[0];
  const core = selected.slice(lead.length, selected.length - trail.length);
  if (!core) {
    const next = str.slice(0, start) + openTok + placeholder + closeTok + str.slice(end);
    return {
      value: next,
      start: start + openTok.length,
      end: start + openTok.length + placeholder.length,
    };
  }
  const wrapped = `${lead}${openTok}${core}${closeTok}${trail}`;
  const next = str.slice(0, start) + wrapped + str.slice(end);
  return {
    value: next,
    start: start + lead.length + openTok.length,
    end: start + lead.length + openTok.length + core.length,
  };
}

/* Applies, switches, or toggles `==color:word==` highlighting on selection or word at cursor. */
export function applyHighlightFormat(value, selStart, selEnd, color = 'yellow') {
  const str = String(value ?? '');
  const cleanColor = HIGHLIGHT_SET.has(color) ? color : 'yellow';
  const { start, end } = resolveTargetRange(str, selStart, selEnd);
  const selected = str.slice(start, end);

  // Check if selection sits inside an enclosing `==[color:]...==` on the same line
  const beforeStr = str.slice(0, start);
  const openIdx = beforeStr.lastIndexOf('==');
  const openNewline = beforeStr.lastIndexOf('\n');
  if (openIdx > openNewline && openIdx !== -1) {
    const afterOpen = str.slice(openIdx + 2);
    const relClose = afterOpen.indexOf('==');
    const relNewline = afterOpen.indexOf('\n');
    const closeIdx = relClose !== -1 && (relNewline === -1 || relClose < relNewline) ? openIdx + 2 + relClose : -1;
    if (closeIdx !== -1 && end <= closeIdx) {
      const rawInside = str.slice(openIdx + 2, closeIdx);
      let existingColor = 'yellow';
      let innerBody = rawInside;
      const colon = rawInside.indexOf(':');
      if (colon > 0) {
        const maybe = rawInside.slice(0, colon).toLowerCase();
        if (HIGHLIGHT_SET.has(maybe) && rawInside.length > colon + 1) {
          existingColor = maybe;
          innerBody = rawInside.slice(colon + 1);
        }
      }
      if (existingColor === cleanColor) {
        // Toggle off
        const next = str.slice(0, openIdx) + innerBody + str.slice(closeIdx + 2);
        return { value: next, start: openIdx, end: openIdx + innerBody.length };
      }
      // Switch color while keeping inner selection active
      const prefix = `==${cleanColor}:`;
      const next = str.slice(0, openIdx) + prefix + innerBody + '==' + str.slice(closeIdx + 2);
      return { value: next, start: openIdx + prefix.length, end: openIdx + prefix.length + innerBody.length };
    }
  }

  // Case 2: selection itself starts with `==` and ends with `==`
  const hlMatch = selected.match(/^==(?:([a-z]+):)?([\s\S]+)==$/i);
  if (hlMatch) {
    const existingColor = HIGHLIGHT_SET.has((hlMatch[1] || '').toLowerCase()) ? hlMatch[1].toLowerCase() : 'yellow';
    const inner = hlMatch[2];
    if (existingColor === cleanColor) {
      const next = str.slice(0, start) + inner + str.slice(end);
      return { value: next, start, end: start + inner.length };
    }
    const prefix = `==${cleanColor}:`;
    const next = str.slice(0, start) + prefix + inner + '==' + str.slice(end);
    return { value: next, start: start + prefix.length, end: start + prefix.length + inner.length };
  }

  // Wrap target text (or placeholder if empty)
  const lead = selected.match(/^\s*/)[0];
  const trail = selected.match(/\s*$/)[0];
  const core = selected.slice(lead.length, selected.length - trail.length);
  const textToWrap = core || 'highlight';
  const prefix = `==${cleanColor}:`;
  const wrapped = `${lead}${prefix}${textToWrap}==${trail}`;
  const next = str.slice(0, start) + wrapped + str.slice(end);
  const innerStart = start + lead.length + prefix.length;
  return {
    value: next,
    start: innerStart,
    end: innerStart + textToWrap.length,
  };
}

/* Toggles `- ` point-wise bullets across all lines touched by the selection. */
export function toggleBulletLines(value, selStart, selEnd) {
  const str = String(value ?? '');
  const s = Math.max(0, Math.min(selStart ?? 0, str.length));
  const e = Math.max(s, Math.min(selEnd ?? s, str.length));

  const blockStart = str.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  const nextNl = str.indexOf('\n', e);
  const blockEnd = nextNl === -1 ? str.length : nextNl;

  const lines = str.slice(blockStart, blockEnd).split('\n');
  const allBulleted = lines.every((l) => !l.trim() || /^\s*-\s+/.test(l)) && lines.some((l) => /^\s*-\s+/.test(l));

  const updated = lines.map((line) => {
    if (allBulleted) return line.replace(/^(\s*)-\s+/, '$1');
    if (/^\s*-\s+/.test(line)) return line;
    const lead = line.match(/^\s*/)[0];
    return `${lead}- ${line.slice(lead.length)}`;
  });

  const replacement = updated.join('\n');
  const next = str.slice(0, blockStart) + replacement + str.slice(blockEnd);
  const delta = replacement.length - (blockEnd - blockStart);
  const nextStart = blockStart === s && !allBulleted ? s + 2 : Math.max(blockStart, s + delta);
  const nextEnd = Math.max(nextStart, e + delta);
  return { value: next, start: nextStart, end: nextEnd };
}

/* Auto-continues `- ` bullet lists on Enter; clears empty `- ` bullet cleanly.
   Returns `null` if the cursor is NOT on a bullet line (so browser inserts a plain newline). */
export function handleNoteEnterKey(value, selStart, selEnd) {
  const str = String(value ?? '');
  const s = Math.max(0, Math.min(selStart ?? 0, str.length));
  const e = Math.max(s, Math.min(selEnd ?? s, str.length));
  if (s !== e) return null;

  const lineStart = str.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  const lineBefore = str.slice(lineStart, s);
  const m = lineBefore.match(/^(\s*)-\s+(.*)$/);
  if (!m) return null;

  const indent = m[1];
  const content = m[2];
  if (!content.trim() && (s === str.length || str[s] === '\n')) {
    // Empty bullet: exit bullet mode gracefully
    const next = str.slice(0, lineStart) + str.slice(s);
    return { value: next, start: lineStart, end: lineStart };
  }

  const insert = `\n${indent}- `;
  const next = str.slice(0, s) + insert + str.slice(e);
  const caret = s + insert.length;
  return { value: next, start: caret, end: caret };
}
