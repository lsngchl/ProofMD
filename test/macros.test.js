import assert from "node:assert/strict";
import test from "node:test";
import { macroDefinitions } from "../src/macros.js";
import { compileMacros, renderMarkdown } from "../src/renderer.js";

test("extracts macro definitions from a LaTeX preamble", () => {
  const preamble = String.raw`
\documentclass{article}
\usepackage{amsmath} % \newcommand{\commented}{x}
\newcommand{\eps}{\varepsilon}
\newcommand\R{\mathbb{R}}
\renewcommand*{\phi}[1][x]{\varphi_{#1}}
\providecommand{\abs}[1]{\left|#1\right|}
\DeclareMathOperator{\supp}{supp}
\DeclareMathOperator*{\argmax}{arg\,max}
\def\norm#1{\lVert #1 \rVert}
\newcommand{\set}[1]{\{ #1 \}}
\newenvironment{proofsketch}{\begin{proof}}{\end{proof}}
\newcommand{\percent}{50\%}
\newcommand{\broken}{unclosed
`;
  assert.deepEqual(macroDefinitions(preamble), [
    String.raw`\newcommand{\eps}{\varepsilon}`,
    String.raw`\newcommand\R{\mathbb{R}}`,
    String.raw`\renewcommand*{\phi}[1][x]{\varphi_{#1}}`,
    String.raw`\providecommand{\abs}[1]{\left|#1\right|}`,
    String.raw`\newcommand{\supp}{\operatorname{supp}}`,
    String.raw`\newcommand{\argmax}{\operatorname*{arg\,max}}`,
    String.raw`\def\norm#1{\lVert #1 \rVert}`,
    String.raw`\newcommand{\set}[1]{\{ #1 \}}`,
    String.raw`\newcommand{\percent}{50\%}`,
  ]);
  assert.deepEqual(macroDefinitions(null), []);
});

test("renders documents with the user's macros", () => {
  const macros = compileMacros(String.raw`
\newcommand{\eps}{\varepsilon}
\DeclareMathOperator{\supp}{supp}
\renewcommand{\undefinedcommand}{x}
\newcommand{\twice}[1]{#1 #1}
`);
  // The rendering itself must match; the annotation keeps the TeX as written.
  const render = (source, options) => renderMarkdown(source, { documentId: "d", instanceId: 0, ...options })
    .replace(/<annotation[^>]*>.*?<\/annotation>/u, "");
  assert.equal(render(String.raw`$\eps + \supp f + \twice{y}$`, { macros }),
    render(String.raw`$\varepsilon + \operatorname{supp} f + y y$`));
  assert.match(render(String.raw`$\eps$`), /katex-error|color:#cc0000/u, "Without macros the command is unknown.");
});

test("keeps definitions made in a document within that document", () => {
  const macros = compileMacros("");
  const render = (source) => renderMarkdown(source, { documentId: "d", instanceId: 0, macros });
  const defined = render(String.raw`$\newcommand{\inner}{z}$ and $\inner$`);
  assert.doesNotMatch(defined, /katex-error|color:#cc0000/u);
  assert.match(render(String.raw`$\inner$`), /katex-error|color:#cc0000/u);
  assert.deepEqual(macros, {}, "Rendering should not change the compiled macros.");
});
