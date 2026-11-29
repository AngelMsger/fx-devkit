// Replace fx-owned regions while preserving author text. Source rendering reports
// missing regions; generated workspace guides may append them through completeRegions.

import { DevkitError } from '../errors.js';

export const begin = (name: string): string => `<!-- fx:begin ${name} -->`;
export const end = (name: string): string => `<!-- fx:end ${name} -->`;

export interface RenderedRegions {
  readonly text: string;
  readonly replaced: readonly string[];
  readonly missing: readonly string[];
  readonly unknown: readonly string[];
  readonly added?: readonly string[];
}

interface MarkerMatch {
  readonly kind: 'begin' | 'end';
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

const RETIRED = new Set(['rules']);

// Split prose at fenced blocks and paragraph breaks; inline code pairs backtick
// runs of exactly the same length within each prose segment.
function scanMarkers(doc: string): MarkerMatch[] {
  const markers: MarkerMatch[] = [];
  let start = 0;
  let fence = '';
  for (const line of doc.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    const text = line[0];
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(text);
    if (fence) {
      if (delimiter && delimiter[1]!.startsWith(fence) && !delimiter[2]!.trim()) {
        fence = '';
        start = line.index + text.length;
      }
    } else if (delimiter && !(delimiter[1]!.startsWith('`') && delimiter[2]!.includes('`'))) {
      scanProse(doc.slice(start, line.index), start, markers);
      fence = delimiter[1]!;
    } else if (!text.trim()) {
      scanProse(doc.slice(start, line.index), start, markers);
      start = line.index + text.length;
    }
  }
  if (!fence) scanProse(doc.slice(start), start, markers);
  return markers;
}

function scanProse(text: string, offset: number, out: MarkerMatch[]): void {
  const tokens = Array.from(text.matchAll(/`+|<!-- fx:(begin|end) ([a-z0-9-]+) -->/g));
  const following = new Map<number, number>();
  const pairs = new Map<number, number>();
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i]!;
    if (token[1]) continue;
    const length = token[0].length;
    const close = following.get(length);
    if (close !== undefined) pairs.set(i, close);
    following.set(length, i);
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!token[1]) {
      i = pairs.get(i) ?? i;
      continue;
    }
    const start = offset + token.index;
    out.push({
      kind: token[1] as 'begin' | 'end',
      name: token[2]!,
      start,
      end: start + token[0].length,
    });
  }
}

export function validateRegions(doc: string): void {
  const seen = new Set<string>();
  let opening: string | undefined;
  for (const marker of scanMarkers(doc)) {
    if (marker.kind === 'begin') {
      if (opening !== undefined || seen.has(marker.name)) throw invalidRegions(marker.name);
      opening = marker.name;
      seen.add(marker.name);
    } else {
      if (opening !== marker.name) throw invalidRegions(marker.name);
      opening = undefined;
    }
  }
  if (opening !== undefined) throw invalidRegions(opening);
}

export function completeRegions(
  doc: string,
  regions: Readonly<Record<string, string>>,
): RenderedRegions {
  validateRegions(doc);
  const rendered = renderRegions(doc, regions);
  const added = rendered.missing;
  const suffix = added.map((name) => region(name, regions[name]!)).join('\n\n');
  return {
    ...rendered,
    text: suffix
      ? `${rendered.text}${rendered.text.endsWith('\n') ? '\n' : '\n\n'}${suffix}\n`
      : rendered.text,
    missing: [],
    added,
  };
}

export interface UpsertedRegion {
  readonly text: string;
  readonly state: 'unchanged' | 'updated' | 'inserted';
}

// Update one fx-owned region in place, or insert it into an existing document
// without altering prose outside the markers.
export function upsertRegion(
  doc: string,
  name: string,
  body: string,
  placement: 'after-title' | 'append' = 'after-title',
): UpsertedRegion {
  validateRegions(doc);
  const newline = doc.includes('\r\n') ? '\r\n' : '\n';
  const block = region(name, body).replaceAll('\n', newline);
  validateRegions(block);
  const markers = scanMarkers(doc);
  const open = markers.find((m) => m.kind === 'begin' && m.name === name);
  if (open !== undefined) {
    const close = markers.find((m) => m.kind === 'end' && m.name === name && m.start >= open.end);
    if (close === undefined) throw invalidRegions(name);
    const next = `${doc.slice(0, open.start)}${block}${doc.slice(close.end)}`;
    return { text: next, state: next === doc ? 'unchanged' : 'updated' };
  }
  if (placement === 'append') {
    const gap = doc ? newline.repeat(doc.endsWith('\n') ? 1 : 2) : '';
    return { text: doc + gap + block + newline, state: 'inserted' };
  }
  const title = /^(?:(?:<!--[\s\S]*?-->|[ \t]*)\r?\n)*# [^\r\n]+(?:\r?\n|$)/.exec(doc)?.[0] ?? '';
  const rest = doc.slice(title.length);
  const before = title ? title + (title.endsWith('\n') ? newline : newline + newline) : '';
  const after = rest && !rest.startsWith(newline) ? newline + newline : newline;
  return { text: before + block + after + rest, state: 'inserted' };
}

function invalidRegions(name: string): DevkitError {
  return new DevkitError(
    'conflict',
    'DOCS_REGIONS_INVALID',
    `The guide has ambiguous fx markers near ${name}`,
    {
      hint: 'Nested, duplicate and unclosed regions are preserved rather than rewritten.',
      nextSteps: ['Repair the marker pairs in the source AGENTS.md, then retry initialization.'],
    },
  );
}

export function renderRegions(
  doc: string,
  regions: Readonly<Record<string, string>>,
): RenderedRegions {
  const present = scanMarkers(doc)
    .filter((marker) => marker.kind === 'begin')
    .map((marker) => marker.name);
  const replaced: string[] = [];
  let text = removeRetired(doc);
  for (const [name, body] of Object.entries(regions)) {
    const markers = scanMarkers(text);
    const open = markers.find((m) => m.kind === 'begin' && m.name === name);
    if (open === undefined) continue;
    const close = markers.find((m) => m.kind === 'end' && m.name === name && m.start >= open.end);
    if (close === undefined) continue;
    text = `${text.slice(0, open.end)}\n${body.trim()}\n${text.slice(close.start)}`;
    replaced.push(name);
  }
  return {
    text,
    replaced,
    missing: Object.keys(regions).filter((name) => !replaced.includes(name)),
    unknown: present.filter((name) => !(name in regions)),
  };
}

// Only an unambiguous top-level pair is removable. A nested or malformed
// block may contain human-owned markers, so leave that whole block alone.
function removeRetired(doc: string): string {
  const stack: MarkerMatch[] = [];
  const spans: { readonly start: number; readonly end: number }[] = [];
  let nested = false;
  for (const marker of scanMarkers(doc)) {
    if (marker.kind === 'begin') {
      if (stack.length === 0) nested = false;
      else nested = true;
      stack.push(marker);
      continue;
    }
    const opening = stack.pop();
    if (opening === undefined || stack.length > 0 || nested) continue;
    if (opening.name === marker.name && RETIRED.has(opening.name))
      spans.push({ start: opening.start, end: marker.end });
  }
  let text = doc;
  for (const span of spans.reverse()) text = text.slice(0, span.start) + text.slice(span.end);
  return text;
}

export function region(name: string, body: string): string {
  return `${begin(name)}\n${body.trim()}\n${end(name)}`;
}
