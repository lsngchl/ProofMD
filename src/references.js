/**
 * References by number, such as "Proposition 2.4.3", "(2.6.2)" or "(2.7)", and the labels they
 * name. This module knows the text only; `reference-plugin.js` applies it to a document.
 */

// The word before a number, in the forms it is written in. A Korean word names the same kind
// as the English one, so that "정리 2.6" finds "Theorem 2.6".
const KIND_WORDS = {
  theorem: ["theorems", "theorem", "thm", "정리"],
  proposition: ["propositions", "proposition", "props", "prop", "명제"],
  lemma: ["lemmas", "lemmata", "lemma", "lem", "보조정리", "보조 정리"],
  corollary: ["corollaries", "corollary", "cor", "따름정리", "따름 정리"],
  definition: ["definitions", "definition", "defn", "def", "정의"],
  conjecture: ["conjectures", "conjecture", "conj", "추측"],
  remark: ["remarks", "remark", "rem", "참고"],
  note: ["notes", "note"],
  example: ["examples", "example", "ex", "예제", "보기", "예"],
  question: ["questions", "question", "질문"],
  claim: ["claims", "claim", "주장"],
  fact: ["facts", "fact", "사실"],
  observation: ["observations", "observation", "관찰"],
  assumption: ["assumptions", "assumption", "가정"],
  problem: ["problems", "problem", "문제"],
  exercise: ["exercises", "exercise", "연습문제"],
  step: ["steps", "step", "단계"],
  case: ["cases", "case", "경우"],
  equation: ["equations", "equation", "eqs", "eq", "식"],
  // Words that number something else, so that the number after them is not an item's.
  figure: ["figures", "figure", "figs", "fig", "그림"],
  table: ["tables", "table", "표"],
  section: ["sections", "section", "secs", "sec", "§§", "§", "절"],
  chapter: ["chapters", "chapter", "chap", "장"],
  part: ["parts", "part"],
  appendix: ["appendix", "부록"],
  version: ["version", "ver", "버전"],
};

const KINDS = new Map(Object.entries(KIND_WORDS).flatMap(([kind, words]) => words.map((word) => [word, kind])));
const KIND = [...KINDS.keys()].sort((a, b) => b.length - a.length).join("|");
const NUMBER = String.raw`(?:[A-Z]\.)?\d+(?:\.\d+)*[a-z]?`;
// Not a piece of a longer number, a word, a file name, or a number with a prime.
const NUMBER_END = String.raw`(?![\p{Script=Latin}\d_\uFFFA]|\.\d|[-_./\\]\p{Script=Latin}|['′](?!\p{L}))`;

const REFERENCE = new RegExp(
  String.raw`(?:(?<![\p{L}\p{N}_])(?<word>${KIND})\.?\s*(?<paren>\()?)?(?<number>${NUMBER})${NUMBER_END}`,
  "giu",
);
// "2026-12-27", and "3,840" as one number.
const WRITTEN_WITH_SEPARATORS = /(?<!\d)(?:\d{4}([-./])\d{1,2}(?:\1\d{1,2})?|\d{1,3}(?:,\d{3})+)(?!\d)/gu;
// What stands between the numbers of a list, and of a range, that share one word.
const LIST_GAP = /^\s*(?:(?:[,;·&–—~-]|and\b|or\b|to\b|및|와|과|이나|또는)\s*){1,2}$/iu;
const RANGE_GAP = /^\s*[–~-]{1,2}\s*$/u;
const PLURAL = /(?:s|lemmata|§§)$/iu;
// An amount rather than a name: "Theorems 2.4 and 2.5 times".
const AMOUNT = /^(?:\s?(?:%|퍼센트|차원|배(?!\p{L})|이상|이하|미만|초과|(?:times|percent|million|billion)\b)|[년월일인개초])/u;
// The number names a statement of the document or file named right before or after it.
const NAMED_BEFORE = /\uFFFB\s*(?:(?:의|에서)\s+)?$/u;
const NAMED_AFTER = /^\)?\s+(?:of|in|from)\s+(?:\[|\uFFFB)/iu;

/** Stand for a formula, and for code or a link, in the text given to `findReferences`. */
export const FORMULA = "\uFFFA";
export const NAMED = "\uFFFB";

/**
 * The references in a line of text: `{ start, numberStart, end, kind, number }`. Only numbers
 * that are written as references count, since a missing link is better than a wrong one: those
 * after a word such as "Theorem", which gives the `kind`, and those in parentheses that hold
 * numbers only, whose `kind` is null. A number that merely stands in a sentence may be a value.
 */
export function findReferences(source) {
  if (!/\d/u.test(source)) return [];
  const text = source.replace(WRITTEN_WITH_SEPARATORS, (found) => FORMULA.repeat(found.length));
  const references = [];
  let previous = null;
  for (const match of text.matchAll(REFERENCE)) {
    const { word, paren, number } = match.groups;
    const end = match.index + match[0].length;
    const numberStart = end - number.length;
    let kind = word ? KINDS.get(word.toLowerCase()) : null;
    // In "the theorem (2.7)" the number is on its own; only formulas are cited as "equation (2.7)".
    if (paren && kind !== "equation") kind = null;
    const start = kind && !paren ? match.index : numberStart;

    const gap = previous ? text.slice(previous.end, start) : "";
    const inList = previous !== null && LIST_GAP.test(gap);
    const named = NAMED_BEFORE.test(text.slice(0, start)) || (inList && previous.named);
    let plural = kind !== null && PLURAL.test(word);
    // "Theorems 2.4 and 2.5" and "Theorem 2.4–2.6" name theorems; "by Theorem 2.4, 2.5 is" need not.
    if (!kind && inList && previous.kind && !AMOUNT.test(text.slice(end)) &&
        (previous.plural || RANGE_GAP.test(gap))) {
      ({ kind, plural } = previous);
    }
    previous = { end, kind, plural, named };

    if (named || NAMED_AFTER.test(text.slice(end)) || inBrackets(text, numberStart, end)) continue;
    if (kind || inNumberParentheses(text, numberStart, end)) {
      references.push({ start, numberStart, end, kind, number });
    }
  }
  return references;
}

/** Whether the text stands in square brackets, as a citation does. */
function inBrackets(text, start, end) {
  return /\[[^[\]]*$/u.test(text.slice(0, start)) && /^[^[\]]*\]/u.test(text.slice(end));
}

/**
 * Whether the number stands in parentheses that hold only numbers, as in "(2.6.2)" and
 * "(5.1, 5.4)". Those of "f(2.7)" hold a value, those of "(0.5, 1.5)" decimals, those of "(2, 1)" a
 * tuple, and "(2)" at the start of a paragraph counts its paragraphs.
 */
function inNumberParentheses(text, start, end) {
  const open = /\(([^()]*)$/u.exec(text.slice(0, start));
  const close = /^([^()]*)\)/u.exec(text.slice(end));
  if (!open || !close) return false;
  const before = text.slice(0, open.index);
  const content = text.slice(open.index + 1, end + close[1].length);
  if (/(?:\uFFFA|(?<![\p{L}\p{N}])\p{Script=Latin})$/u.test(before)) return false;
  if (!text.slice(start, end).includes(".")) {
    return content.trim() === text.slice(start, end) && !/(?:^\s*|[A-Za-z\d])$/u.test(before);
  }
  if (/(?<![\d.])0\.\d/u.test(content)) return false;
  return /^(?:[\s,;·&–—~-]|and\b|or\b|및|와|과)*$/u.test(content.replace(new RegExp(NUMBER, "gu"), ""));
}

const LABEL_END = String.raw`(?=$|[.:,)](?!\d)|\s*[(（])`;
const TYPED_LABEL = new RegExp(String.raw`^\s*(?<word>${KIND})\.?\s*(?<number>${NUMBER})${LABEL_END}`, "iu");
const ITEM_LABEL = new RegExp(
  String.raw`^\s*(?<number>${NUMBER})(?:${LABEL_END}|(?=\s))(?:[.:)]?\s+(?<word>${KIND})(?![\p{L}\p{N}]))?`,
  "iu",
);

/**
 * The label at the start of the bold text `text`: "Theorem 2.6 (many sets)." has the kind
 * "theorem" and the number "2.6", and "2.7. ★ Title" is the item 2.7, without a kind. `end` is
 * where the number ends. Null when the text does not start with a label.
 */
export function parseLabel(text) {
  const match = TYPED_LABEL.exec(text) ?? ITEM_LABEL.exec(text);
  if (!match) return null;
  const { word, number } = match.groups;
  return {
    kind: word ? KINDS.get(word.toLowerCase()) : null,
    number,
    isItem: match[0].trimStart().startsWith(number),
    end: match[0].indexOf(number) + number.length,
  };
}

/** The numbers of the `\tag`s in a formula. */
export function formulaTags(source) {
  if (!source.includes("\\tag")) return [];
  return [...source.matchAll(/\\tag\*?\s*\{\s*\(?([^{}()]*)\)?\s*\}/gu)]
    .map((match) => match[1].trim())
    .filter((number) => new RegExp(`^${NUMBER}$`, "u").test(number));
}

/**
 * Finds what a reference names among the labels of all files of the open document.
 *
 * `labels` lists `{ file, id, names, secondary }`: the names a target answers to, as made by
 * `labelNames` and `formulaName`, and whether it only stands in for a statement block that
 * is not there, as an item of a list does. The result maps a reference written in `file` to
 * its target, or to null when there is none or more than one.
 */
export function createReferenceResolver(labels) {
  const targets = new Map();
  for (const label of labels) {
    for (const name of label.names) {
      if (!targets.has(name)) targets.set(name, []);
      targets.get(name).push(label);
    }
  }

  return ({ kind, number }, file) => {
    const names = kind === "equation"
      ? [formulaName(number)]
      : kind !== null
        ? [`${kind} ${number}`]
        : [formulaName(number), ...(number.includes(".") ? [itemName(number)] : [])];
    let found = [...new Set(names.flatMap((name) => targets.get(name) ?? []))];
    if (found.some((label) => !label.secondary)) found = found.filter((label) => !label.secondary);
    const near = found.filter((label) => label.file === file);
    if (near.length) found = near;
    return found.length === 1 ? found[0] : null;
  };
}

const itemName = (number) => `item ${number}`;
export const formulaName = (number) => `formula ${number}`;

/**
 * The names of a block with this label; its type counts as the word the label leaves out,
 * except for a note, since "note 2" may say something else.
 */
export function labelNames({ kind, number, isItem }, blockType) {
  const word = kind ?? (blockType === "note" ? null : blockType);
  return [...(isItem ? [itemName(number)] : []), ...(word ? [`${word} ${number}`] : [])];
}
