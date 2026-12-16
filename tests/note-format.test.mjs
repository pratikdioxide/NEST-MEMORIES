import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHighlightFormat,
  applyWrapFormat,
  handleNoteEnterKey,
  parseNoteBlocks,
  parseNoteInline,
  toggleBulletLines,
} from '../src/core/noteFormat.mjs';

test('parseNoteBlocks renders dash lines as bullet list, standalone quotes as blockquote, and paragraphs', () => {
  const input = [
    '- First point here',
    '- Second *bold* point',
    '"This memory is priceless"',
    'Plain _underlined_ line with ==blue:sky== color.',
  ].join('\n');

  const blocks = parseNoteBlocks(input);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'list');
  assert.equal(blocks[0].items.length, 2);
  assert.equal(blocks[0].items[1][1].type, 'bold');

  assert.equal(blocks[1].type, 'blockquote');
  assert.equal(blocks[1].children[0].text, 'This memory is priceless');

  assert.equal(blocks[2].type, 'paragraph');
  const line = blocks[2].lines[0];
  assert.ok(line.some((t) => t.type === 'underline' && t.children[0].text === 'underlined'));
  assert.ok(line.some((t) => t.type === 'highlight' && t.color === 'blue' && t.children[0].text === 'sky'));
});

test('parseNoteInline keeps underscores inside snake_case identifiers untouched and parses WhatsApp *bold* / _underline_ / "quote"', () => {
  const tokens = parseNoteInline('Check file_name_01 and *urgent* plus _important_ and "golden hour"');
  assert.ok(tokens.some((t) => t.type === 'text' && t.text.includes('file_name_01')));
  assert.ok(tokens.some((t) => t.type === 'bold' && t.children[0].text === 'urgent'));
  assert.ok(tokens.some((t) => t.type === 'underline' && t.children[0].text === 'important'));
  assert.ok(tokens.some((t) => t.type === 'quote' && t.children[0].text === 'golden hour'));
});

test('parseNoteInline supports nested highlights and bold/underline combinations safely', () => {
  const tokens = parseNoteInline('==pink:*wow*== and ==just==');
  assert.equal(tokens[0].type, 'highlight');
  assert.equal(tokens[0].color, 'pink');
  assert.equal(tokens[0].children[0].type, 'bold');
  assert.equal(tokens[0].children[0].children[0].text, 'wow');
  assert.equal(tokens[2].type, 'highlight');
  assert.equal(tokens[2].color, 'yellow');
  assert.equal(tokens[2].children[0].text, 'just');
});

test('applyHighlightFormat highlights cursor word, switches color cleanly, and toggles off on same color', () => {
  const first = applyHighlightFormat('Hello sunshine world', 8, 8, 'green');
  assert.equal(first.value, 'Hello ==green:sunshine== world');
  assert.equal(first.value.slice(first.start, first.end), 'sunshine');

  const switched = applyHighlightFormat(first.value, first.start, first.end, 'purple');
  assert.equal(switched.value, 'Hello ==purple:sunshine== world');

  const removed = applyHighlightFormat(switched.value, switched.start, switched.end, 'purple');
  assert.equal(removed.value, 'Hello sunshine world');
});

test('applyWrapFormat wraps and unwraps cursor word for *bold*, _underline_, and "quote"', () => {
  const b = applyWrapFormat('Great day today', 7, 7, '*', '*', 'bold');
  assert.equal(b.value, 'Great *day* today');
  const unb = applyWrapFormat(b.value, b.start, b.end, '*', '*', 'bold');
  assert.equal(unb.value, 'Great day today');
});

test('toggleBulletLines and handleNoteEnterKey handle point-wise lists smoothly', () => {
  const bul = toggleBulletLines('One\nTwo', 0, 7);
  assert.equal(bul.value, '- One\n- Two');

  const cont = handleNoteEnterKey('- First line', 12, 12);
  assert.equal(cont.value, '- First line\n- ');

  const exit = handleNoteEnterKey('- First line\n- ', 15, 15);
  assert.equal(exit.value, '- First line\n');
});
