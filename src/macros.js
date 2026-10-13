const DEFINITION = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|g?def)(?![A-Za-z])/gu;

/**
 * The macro definitions in LaTeX preamble text, each as a standalone expression KaTeX
 * can evaluate: `\newcommand`, `\renewcommand`, `\providecommand`, `\def`, `\gdef`, and
 * `\DeclareMathOperator` (rewritten to `\newcommand` with `\operatorname`). Comments and
 * anything else, such as `\usepackage` or environments, are skipped, so a paper's
 * preamble can be used as it is.
 */
export function macroDefinitions(preamble) {
  const source = stripComments(typeof preamble === "string" ? preamble : "");
  const definitions = [];
  DEFINITION.lastIndex = 0;
  for (let match = DEFINITION.exec(source); match; match = DEFINITION.exec(source)) {
    const parsed = parseDefinition(source, match.index + match[0].length, match[1]);
    if (!parsed) continue;
    definitions.push(parsed.text ?? source.slice(match.index, parsed.end));
    DEFINITION.lastIndex = parsed.end;
  }
  return definitions;
}

function parseDefinition(source, start, command) {
  let index = skipSpaces(source, start);
  if (command === "def" || command === "gdef") {
    const nameEnd = readControlSequence(source, index);
    if (nameEnd < 0) return null;
    const bodyStart = source.indexOf("{", nameEnd);
    if (bodyStart < 0 || !/^(?:\s|#\d)*$/u.test(source.slice(nameEnd, bodyStart))) return null;
    const end = readGroup(source, bodyStart);
    return end < 0 ? null : { end };
  }

  const star = source[index] === "*";
  if (star) index = skipSpaces(source, index + 1);
  const name = readName(source, index);
  if (!name) return null;
  index = skipSpaces(source, name.end);

  if (command === "DeclareMathOperator") {
    const end = readGroup(source, index);
    if (end < 0) return null;
    const body = source.slice(index + 1, end - 1);
    return { end, text: `\\newcommand{${name.text}}{\\operatorname${star ? "*" : ""}{${body}}}` };
  }

  for (let optional = 0; optional < 2 && source[index] === "["; optional++) {
    const close = source.indexOf("]", index);
    if (close < 0) return null;
    index = skipSpaces(source, close + 1);
  }
  const end = readGroup(source, index);
  return end < 0 ? null : { end };
}

/** A macro name written as `\name` or `{\name}`. */
function readName(source, index) {
  if (source[index] === "{") {
    const inner = skipSpaces(source, index + 1);
    const nameEnd = readControlSequence(source, inner);
    if (nameEnd < 0) return null;
    const close = skipSpaces(source, nameEnd);
    return source[close] === "}" ? { text: source.slice(inner, nameEnd), end: close + 1 } : null;
  }
  const nameEnd = readControlSequence(source, index);
  return nameEnd < 0 ? null : { text: source.slice(index, nameEnd), end: nameEnd };
}

/** The end of the control sequence at `index` (`\name` or `\` and one character), or -1. */
function readControlSequence(source, index) {
  if (source[index] !== "\\" || index + 1 >= source.length) return -1;
  const letters = /^[A-Za-z]+/u.exec(source.slice(index + 1));
  return index + 1 + (letters ? letters[0].length : 1);
}

/** The end of the brace group starting at `index`, or -1 if there is none or it is unclosed. */
function readGroup(source, index) {
  if (source[index] !== "{") return -1;
  let depth = 0;
  for (let cursor = index; cursor < source.length; cursor++) {
    const character = source[cursor];
    if (character === "\\") {
      cursor++;
    } else if (character === "{") {
      depth++;
    } else if (character === "}" && --depth === 0) {
      return cursor + 1;
    }
  }
  return -1;
}

function skipSpaces(source, index) {
  while (index < source.length && /\s/u.test(source[index])) index++;
  return index;
}

/** Removes `%` comments, keeping escaped `\%`. */
function stripComments(source) {
  return source.replace(/(^|[^\\])((?:\\\\)*)%.*$/gmu, "$1$2");
}
