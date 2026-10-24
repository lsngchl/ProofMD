import { isAlias, isMap, isScalar, isSeq, LineCounter, parseAllDocuments } from "yaml";

// A string longer than this, or with a line break, is prose and gets a block of its own.
const SHORT_TEXT_LENGTH = 60;
const BADGE_KEYS = new Set(["state", "status"]);
const EMPTY_TEXTS = new Set(["", "—", "–", "-"]);

/**
 * Lays out YAML source as a document to read:
 * `{ title, documents, ids, error }`. `title` is a top-level `title` string; each entry
 * of `documents` is a list of blocks, one list per YAML document in the source. `ids`
 * are the `id` values of list items, which other text may refer to. `error` is the first
 * syntax error, `{ message, line }`, and then nothing else is laid out.
 *
 * Every value is one of the following, with `lines: { startLine, endLine }` (1-based
 * source lines) where known:
 * - `{ type: "empty" }`, `{ type: "short", text }`, `{ type: "values", values }` (short texts)
 * - `{ type: "text", text }`: prose, rendered as Markdown
 * - `{ type: "fields", rows: [{ label, value, lines }] }`: a mapping
 * - `{ type: "items", common, counts, items }`: a list of mappings, where `common` are
 *   the fields all items share and each item is `{ id, title, badge, meta, body, lines }`;
 *   every shown field keeps the `lines` of its own key and value
 * - `{ type: "list", entries }`: a list of anything else
 * A document's blocks are values, and `{ type: "section", key, label, value, counts }`
 * for a top-level key that holds prose or a collection.
 */
export function layoutYaml(source) {
  const lineCounter = new LineCounter();
  const documents = parseAllDocuments(source, { lineCounter });
  const failed = documents.flatMap((document) => document.errors)[0];
  if (failed) {
    return {
      title: null,
      documents: [],
      ids: [],
      error: {
        // The line is reported on its own, so the message drops its "at line 3, column 1:" ending.
        message: failed.message.split("\n")[0].replace(/ at line \d+, column \d+:?$/u, ""),
        line: failed.linePos?.[0]?.line ?? null,
      },
    };
  }

  const context = { lineCounter, ids: [] };
  let title = null;
  const laidOut = documents.map((document, index) => {
    const contents = document.contents;
    const titlePair = index === 0 && isMap(contents)
      ? contents.items.find((pair) => scalarKey(pair) === "title" && isTitle(pair.value))
      : undefined;
    if (titlePair) title = { text: String(titlePair.value.value), lines: pairLines(titlePair, context) };
    return topLevelBlocks(contents, titlePair, context);
  });
  return { title, documents: laidOut, ids: context.ids, error: null };
}

/** Short top-level values are gathered into fields; longer ones become sections. */
function topLevelBlocks(node, titlePair, context) {
  if (!isMap(node)) {
    const value = valueOf(node, context);
    return value.type === "empty" ? [] : [value];
  }

  const blocks = [];
  let rows = null;
  for (const pair of node.items) {
    if (pair === titlePair) continue;
    const value = valueOf(pair.value, context);
    const key = scalarKey(pair);
    if (isShortValue(value)) {
      if (!rows) blocks.push({ type: "fields", rows: (rows = []) });
      rows.push({ label: fieldLabel(key), value, lines: pairLines(pair, context) });
      continue;
    }
    rows = null;
    blocks.push({
      type: "section",
      key,
      label: sectionLabel(key),
      value,
      counts: value.type === "items" ? value.counts : [],
      lines: pairLines(pair, context),
    });
  }
  return blocks;
}

function valueOf(node, context) {
  if (node === null || node === undefined) return { type: "empty" };
  const lines = nodeLines(node, context);
  if (isAlias(node)) return { type: "short", text: `*${node.source}`, lines };
  if (isScalar(node)) {
    const text = scalarText(node);
    if (EMPTY_TEXTS.has(text.trim())) return { type: "empty", lines };
    return { type: isShortText(text) ? "short" : "text", text, lines };
  }
  if (isMap(node)) {
    const rows = node.items.map((pair) => ({
      label: fieldLabel(scalarKey(pair)),
      value: valueOf(pair.value, context),
      lines: pairLines(pair, context),
    }));
    return rows.length ? { type: "fields", rows, lines } : { type: "empty", lines };
  }
  if (isSeq(node)) {
    const entries = node.items;
    if (entries.every((entry) => isAlias(entry) || isScalar(entry))) {
      const values = entries.map((entry) => valueOf(entry, context));
      if (values.every(isShortValue)) {
        const texts = values.filter(({ type }) => type === "short").map(({ text }) => text);
        return texts.length ? { type: "values", values: texts, lines } : { type: "empty", lines };
      }
    }
    if (entries.every((entry) => isMap(entry))) return { ...itemsOf(entries, context), lines };
    return { type: "list", entries: entries.map((entry) => valueOf(entry, context)), lines };
  }
  return { type: "short", text: String(node), lines };
}

/**
 * A list of mappings. Each key has one role in every item, so the items line up: the
 * first key is the title if it fits on a line everywhere, `state` or `status` is a badge,
 * keys with short values everywhere go in the header, and the rest form the body.
 * Fields every item shares are shown once, and states are counted.
 */
function itemsOf(maps, context) {
  const all = maps.map((map) => map.items.map((pair) => ({
    key: scalarKey(pair),
    value: valueOf(pair.value, context),
    lines: pairLines(pair, context),
  })));
  const keys = [...new Set(all.flatMap((fields) => fields.map(({ key }) => key)))];
  const valuesOf = (key) => all.flatMap((fields) => fields.filter((field) => field.key === key).map(({ value }) => value));

  const common = [];
  if (all.length >= 2) {
    for (const { key, value, lines } of all[0]) {
      if (value.type === "empty" || key === "id" || BADGE_KEYS.has(key)) continue;
      const content = valueContent(value);
      const shared = all.every((fields) =>
        fields.some((field) => field.key === key && valueContent(field.value) === content));
      if (shared && !common.some((field) => field.key === key)) common.push({ key, label: fieldLabel(key), value, lines });
    }
  }
  const shown = keys.filter((key) => !common.some((field) => field.key === key));

  const badgeKey = shown.find((key) =>
    BADGE_KEYS.has(key) && valuesOf(key).every(({ type }) => type === "short" || type === "empty"));
  const firstKey = shown.find((key) => key !== badgeKey);
  const titleKey = firstKey !== undefined &&
    valuesOf(firstKey).every((value) => value.type === "empty" || (isScalarText(value) && !value.text.includes("\n")))
    ? firstKey
    : undefined;
  const metaKeys = new Set(shown.filter((key) =>
    key !== titleKey && key !== badgeKey && valuesOf(key).every(isShortValue)));
  const bodyKeys = shown.filter((key) => key !== titleKey && key !== badgeKey && !metaKeys.has(key));
  // A body of one kind of field needs no label; with several, each says what it is.
  const labelBody = bodyKeys.length >= 2;

  const items = all.map((fields, index) => {
    const item = { id: null, title: null, badge: null, meta: [], body: [], lines: nodeLines(maps[index], context) };
    for (const { key, value, lines } of fields) {
      if (key === "id" && value.type === "short" && item.id === null) {
        item.id = value.text;
        if (!context.ids.includes(value.text)) context.ids.push(value.text);
      }
      if (value.type === "empty" || common.some((field) => field.key === key)) continue;
      if (key === titleKey) {
        item.title ??= { label: fieldLabel(key), text: value.text, isId: key === "id", lines };
      } else if (key === badgeKey) {
        item.badge ??= { label: fieldLabel(key), text: value.text, lines };
      } else if (metaKeys.has(key)) {
        item.meta.push({ label: fieldLabel(key), value, lines });
      } else {
        item.body.push({ label: labelBody ? fieldLabel(key) : null, value, lines });
      }
    }
    return item;
  });

  const counts = [];
  if (items.length >= 2) {
    for (const { badge } of items) {
      if (!badge) continue;
      const count = counts.find(({ state }) => state === badge.text);
      if (count) count.count++;
      else counts.push({ state: badge.text, count: 1 });
    }
  }
  return { type: "items", common, counts, items };
}

/** What a value shows, without where it came from, so equal values in different items compare equal. */
function valueContent(value) {
  return JSON.stringify(value, (key, part) => (key === "lines" ? undefined : part));
}

function isShortValue({ type }) {
  return type === "short" || type === "values" || type === "empty";
}

function isScalarText({ type }) {
  return type === "short" || type === "text";
}

function scalarKey(pair) {
  const key = pair.key;
  if (isScalar(key)) return String(key.value ?? "");
  return key === null || key === undefined ? "" : String(key);
}

function scalarText(node) {
  return node.value === null || node.value === undefined ? "" : String(node.value);
}

function isShortText(text) {
  return !text.includes("\n") && text.length <= SHORT_TEXT_LENGTH;
}

function isTitle(node) {
  return isScalar(node) && typeof node.value === "string" && node.value.trim() !== "" && !node.value.includes("\n");
}

function fieldLabel(key) {
  return key.replace(/_+/gu, " ").trim();
}

function sectionLabel(key) {
  const label = fieldLabel(key);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function rangeLines(start, end, { lineCounter }) {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  return {
    startLine: lineCounter.linePos(start).line,
    endLine: lineCounter.linePos(Math.max(start, end - 1)).line,
  };
}

function nodeLines(node, context) {
  return node?.range ? rangeLines(node.range[0], node.range[1], context) : null;
}

function pairLines(pair, context) {
  const start = pair.key?.range?.[0] ?? pair.value?.range?.[0];
  const end = pair.value?.range?.[1] ?? pair.key?.range?.[1];
  return rangeLines(start, end, context);
}

// References ----------------------------------------------------------------------------

// As in the host's DocumentReferences: not part of a longer name, path, or URL.
const REFERENCE_BEFORE = String.raw`(?<![\p{L}\p{N}_./\\%~-])`;
const REFERENCE_AFTER = String.raw`(?![\p{L}\p{N}_/\\%~-]|\.[\p{L}\p{N}_])`;

/**
 * Returns a function that finds, in a text, the file names in `files` (name → href) and
 * the item ids in `ids`, each as a whole word: `[{ start, end, kind, target }]`, where
 * `kind` is "file" (target: the href) or "id" (target: the id).
 */
export function createReferenceFinder({ files = {}, ids = [] } = {}) {
  const targets = new Map();
  for (const id of ids) if (id) targets.set(id, { kind: "id", target: id });
  for (const [name, href] of Object.entries(files ?? {})) {
    if (name && typeof href === "string") targets.set(name, { kind: "file", target: href });
  }
  if (!targets.size) return () => [];

  const alternatives = [...targets.keys()]
    .sort((first, second) => second.length - first.length)
    .map((text) => text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&"));
  const pattern = new RegExp(`${REFERENCE_BEFORE}(?:${alternatives.join("|")})${REFERENCE_AFTER}`, "gu");
  return (text) =>
    [...text.matchAll(pattern)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
      ...targets.get(match[0]),
    }));
}
