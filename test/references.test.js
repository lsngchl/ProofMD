import assert from "node:assert/strict";
import test from "node:test";
import { createInputIndex } from "../src/inputs.js";
import { connectReferences } from "../src/reference-plugin.js";
import { findReferences, formulaTags, parseLabel } from "../src/references.js";
import { readOutline, renderMarkdown } from "../src/renderer.js";

/**
 * Renders the document `files["main.md"]` and the files it brings in, all in one folder, and
 * gives for each file its references as "linked text > label", with the label's file before it
 * when that is another one. A label is told by the names it answers to.
 */
function linksOf(files) {
  const targets = Object.fromEntries(Object.keys(files).map((name) => [name, name]));
  const inputs = createInputIndex({
    id: "main.md",
    targets,
    files: Object.entries(files).filter(([id]) => id !== "main.md").map(([id, source]) => ({ id, source, targets })),
  });
  const references = connectReferences(files["main.md"], inputs, readOutline);
  return Object.fromEntries(Object.entries(files).map(([file, source]) => {
    const html = renderMarkdown(source, { findReference: references.finder(file) });
    const found = html.matchAll(
      /<span class="reference"[^>]* data-reference-file="([^"]*)" data-reference-label="(\d+)">([^<]*)<\/span>/gu,
    );
    return [file, [...found].map(([, target, id, text]) => {
      const { names } = readOutline(files[target]).labels.find((label) => label.id === id);
      return `${text} > ${target === file ? "" : `${target}: `}${names.join(", ")}`;
    })];
  }));
}

const links = (...lines) => linksOf({ "main.md": lines.join("\n") })["main.md"].map((link) => link.split(" > ")[0]);
const block = (type, label) => `::: ${type}\n**${label}** Text.\n:::\n`;
const BOOK = [
  block("theorem", "Theorem 2.4."), block("theorem", "Theorem 2.5 (many sets)."),
  block("proposition", "Proposition 2.4.1 (bounds)."), block("note", "2.4. ★ 첫째 항목."),
  block("note", "2.6. Second item."), block("note", "2.9. 셋째 항목."),
  "$$\nx\\tag{2.6.2}\n$$\n",
].join("\n");
const inBook = (text) => links(BOOK, text);

test("links statements, formulas and numbered items by their labels", () => {
  assert.deepEqual(
    linksOf({ "main.md": `${BOOK}\nBy Proposition 2.4.1, Theorem 2.5 and (2.6.2), 앞의 것(2.4)에서 나온다(2.6, 2.9).` })["main.md"],
    [
      "Proposition 2.4.1 > proposition 2.4.1", "Theorem 2.5 > theorem 2.5", "2.6.2 > formula 2.6.2",
      "2.4 > item 2.4", "2.6 > item 2.6", "2.9 > item 2.9",
    ],
  );
});

test("leaves a number in a sentence as text, since it may be a value", () => {
  assert.deepEqual(inBook("2.4는 2.6에서, In 2.4, 값은 2.6이다, 2.4–2.6, (2.4에서), (see 2.6), by 2.6.2"), []);
  assert.deepEqual(inBook("By Theorem 2.4, 2.5 is the best. Theorem 2.4와 2.5. Lemma 2.4, 2.6"), ["Theorem 2.4", "Theorem 2.4"]);
  assert.deepEqual(inBook("Note 2.4 and note 2.6"), []);
});

test("leaves a number without a target as text", () => {
  assert.deepEqual(inBook("Theorem 2.6, Lemma 2.4, Question 2.4, (2.7), (2.6.3), (2.4.1), Section 2.4."), []);
});

test("reads lists and ranges, plural and Korean words, and abbreviations", () => {
  assert.deepEqual(inBook("Theorems 2.4 and 2.5."), ["Theorems 2.4", "2.5"]);
  assert.deepEqual(inBook("Theorem 2.4–2.5, 정리 2.4~2.5"), ["Theorem 2.4", "2.5", "정리 2.4", "2.5"]);
  assert.deepEqual(inBook("(2.6–2.9) (2.4-2.6) (2.4~2.9)"), ["2.6", "2.9", "2.4", "2.6", "2.4", "2.9"]);
  assert.deepEqual(inBook("앞의 것(2.4, 3.3–2.6, 2.9)과 dispersion(2.4와 2.6)"), ["2.4", "2.6", "2.9", "2.4", "2.6"]);
  assert.deepEqual(inBook("정리 2.4와 명제 2.4.1, Thm. 2.5, Prop. 2.4.1"), ["정리 2.4", "명제 2.4.1", "Thm. 2.5", "Prop. 2.4.1"]);
  assert.deepEqual(inBook("equation (2.6.2), Eq. 2.6.2, 식 (2.6.2)"), ["2.6.2", "Eq. 2.6.2", "2.6.2"]);
  assert.deepEqual(inBook("이 정리(2.6)와 the theorem (2.9)"), ["2.6", "2.9"]);
});

test("keeps a word with its number across emphasis and line ends", () => {
  assert.deepEqual(inBook("**Theorem** 2.4, *Theorem 2.5* and Theorem\n2.4"), ["2.4", "Theorem 2.5", "2.4"]);
});

test("leaves amounts, decimals, dates, versions and file names alone", () => {
  for (const text of [
    "0.52와 1.239", "2.6%", "2.4배", "2.4차원", "2.6 이상", "약 2.4", "about 2.6", "version 2.4", "v2.4", "= 2.4", "$x$2.4",
    "-2.4", "f(2.4)", "$f$(2.4)", "(약 2.4)", "(2.4배)", "2.4.5", "12.4", "2.45", "notes-2.4.md", "2.4.md", "2.4-type", "$2.4", "(0.5, 2.6)", "2026-2.4",
    "Theorem 2.4' and 2.4x",
  ]) {
    assert.deepEqual(inBook(text), [], text);
  }
  assert.deepEqual(inBook("Theorems 2.4 and 2.5 times"), ["Theorems 2.4"]);
  assert.deepEqual(links("$$x\\tag{12}$$", "", "$$x\\tag{27}$$", "", "Seen (2026-12-27) and 2026.12.27, by (12)."), ["12"]);
  assert.deepEqual(links("$$x\\tag{3}$$", "", "The residue (3,840) in (3)."), ["3"]);
});

test("leaves formulas, code, links, citations and titles of files alone", () => {
  assert.deepEqual(inBook("$2.4$, `Theorem 2.4`, [Theorem 2.4](#x), [see 2.6](a.md), <https://a.org/2.4>"), []);
  assert.deepEqual(inBook("\\[ 2.4 \\]\n\n```\nTheorem 2.4\n```\n\n\\input[**2.4의 내용**]{a.md}"), []);
  assert.deepEqual(inBook("[4, Theorem 2.4], Theorem 2.4 of [Ma], Theorem 2.5 in [other notes](a.md)."), []);
});

test("leaves statements of a document named beside them alone", () => {
  assert.deepEqual(inBook("[Other](a.md) Theorem 2.4, 2.5; [other](a.md)의 Theorem 2.4; `a.md` Theorem 2.4."), []);
  assert.deepEqual(inBook("[Other](a.md); Theorem 2.4."), ["Theorem 2.4"]);
});

test("links whole numbers only after a word or as a formula", () => {
  const book = [block("lemma", "Lemma 2."), block("note", "3. Third."), "$$\nx\\tag{2}\n$$\n", "$$\ny\\tag{3}\n$$\n"];
  assert.deepEqual(links(...book, "By Lemma 2, (2) and resolvent (3), 2 of 3 sets."), ["Lemma 2", "2", "3"]);
  assert.deepEqual(links(...book, "(2) The second case.\n\n$f$(2), f(3), the pair (2, 3), (2,3)"), []);
});

test("does not link a label to itself, but links references inside labels", () => {
  assert.deepEqual(links(BOOK), []);
  assert.deepEqual(inBook(block("remark", "Remark (Proposition 2.4.1 and Theorem 2.4).")), ["Proposition 2.4.1", "Theorem 2.4"]);
  assert.deepEqual(inBook("## 2.4. Heading\n\n## Proof of Theorem 2.4"), ["Theorem 2.4"]);
});

test("uses items of a list where no statement block has the number", () => {
  assert.deepEqual(
    linksOf({ "main.md": "- **2.7. ★** First.\n- **3.2.** Uses it (2.7).\n\nSee above (3.2)." })["main.md"],
    ["2.7 > item 2.7", "3.2 > item 3.2"],
  );
  assert.deepEqual(
    linksOf({ "main.md": `- **2.7.** First.\n\n${block("note", "2.7. First.")}\nSee above (2.7).` })["main.md"],
    ["2.7 > item 2.7"],
  );
});

test("finds a statement by its type when the label starts with the number", () => {
  const book = [block("theorem", "2.6. (Many sets.)"), block("note", "2.7 Lemma.")];
  assert.deepEqual(links(...book, "Theorem 2.6, (2.6), Lemma 2.7, Lemma 2.6."), ["Theorem 2.6", "2.6", "Lemma 2.7"]);
});

test("links across files brought in, folded, nested or in place", () => {
  assert.deepEqual(linksOf({
    "main.md": `${block("note", "2.4. Item.")}\n\\input[Title]{a.md}\n\nBy Theorem 2.4 and (2.4.4).`,
    "a.md": `\\input{b.md}\n\nAs before (2.4), by Theorem 2.4.`,
    "b.md": `::: steps\n**Theorem 2.4.** Text.\n\n$$\nx\\tag{2.4.4}\n$$\n:::\n\nSee above (2.4).\n\n\\input{main.md}`,
  }), {
    "main.md": ["Theorem 2.4 > b.md: theorem 2.4", "2.4.4 > b.md: formula 2.4.4"],
    "a.md": ["2.4 > main.md: item 2.4", "Theorem 2.4 > b.md: theorem 2.4"],
    "b.md": ["2.4 > main.md: item 2.4"],
  });
});

test("prefers a repeated label in the same file and links none when that does not decide", () => {
  const lemma = block("lemma", "Lemma 1.1.");
  assert.deepEqual(linksOf({
    "main.md": "\\input{a.md}\n\n\\input{b.md}\n\n\\input{c.md}\n\nLemma 1.1.",
    "a.md": `${lemma}\nLemma 1.1.`,
    "b.md": `${lemma}\n${lemma}\nLemma 1.1.`,
    "c.md": "Lemma 1.1.",
  }), { "main.md": [], "a.md": ["Lemma 1.1 > lemma 1.1"], "b.md": [], "c.md": [] });
});

test("tells which files to open to reach a file", () => {
  const targets = { "a.md": "a.md", "b.md": "b.md", "c.md": "c.md" };
  const file = (id, source) => ({ id, source, targets });
  const main = "\\input{missing.md}\n\n\\input[A]{a.md}\n\n`\\input{c.md}`";
  const references = connectReferences(main, createInputIndex({
    id: "main.md",
    targets,
    files: [file("a.md", "- \\input{missing.md}\n- \\input[B]{b.md}"), file("b.md", "\\input{a.md}"), file("c.md", "")],
  }), readOutline);
  assert.deepEqual(references.route("main.md"), []);
  assert.deepEqual(references.route("b.md"), [1, 1]);
  assert.equal(references.route("c.md"), null);
});

test("changes nothing but the wrapping of references", () => {
  const source = `${BOOK}\nBy Theorem 2.4, *Theorem 2.5* & (2.9) <b>.`;
  const { finder } = connectReferences(source, createInputIndex({ id: "main.md" }), readOutline);
  const linked = renderMarkdown(source, { findReference: finder("main.md") });
  assert.equal([...linked.matchAll(/class="reference"/gu)].length, 3);
  assert.equal(
    linked.replace(/<span class="reference"[^>]*>([^<]*)<\/span>/gu, "$1").replace(/ data-label="\d+"/gu, ""),
    renderMarkdown(source),
  );
});

test("marks formulas in a line of text as targets too", () => {
  assert.match(
    renderMarkdown("So \\[ x\\tag{1.2} \\] and (1.2).", { findReference: () => null }),
    /<span class="math-display" data-label="0">/u,
  );
});

test("reads labels", () => {
  const label = (text) => {
    const { kind, number, isItem } = parseLabel(text) ?? {};
    return number && `${isItem ? "item " : ""}${kind ?? "-"} ${number}`;
  };
  assert.equal(label("Theorem 2.6."), "theorem 2.6");
  assert.equal(label("Lemma B.4.1 (a bound)."), "lemma B.4.1");
  assert.equal(label("따름정리 3."), "corollary 3");
  assert.equal(label("2.7. ★ 넷째 항목."), "item - 2.7");
  assert.equal(label("A.1. 다섯째 항목"), "item - A.1");
  assert.equal(label("2.6 Theorem."), "item theorem 2.6");
  for (const text of ["Remark (Theorem 2.4).", "Proposition A.1 in steps.", "2.6의 내용", "Theorems 2.4 and 2.5.", "Definition.", "2.4x."]) {
    assert.equal(label(text), text === "2.4x." ? "item - 2.4x" : undefined, text);
  }
});

test("reads the numbers of formulas", () => {
  assert.deepEqual(formulaTags("x\\tag{2.6.2}"), ["2.6.2"]);
  assert.deepEqual(formulaTags("x\\tag{1}\\\\y\\tag*{(A.2)}"), ["1", "A.2"]);
  assert.deepEqual(formulaTags("x\\tag{$*$}"), []);
});

test("reports where a reference is in the text", () => {
  assert.deepEqual(findReferences("By Theorem 2.4."), [
    { start: 3, numberStart: 11, end: 14, kind: "theorem", number: "2.4" },
  ]);
});
