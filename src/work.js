import { createInputIndex } from "./inputs.js";
import { connectReferences } from "./reference-plugin.js";
import { createReferenceFinder } from "./references.js";

/**
 * The open document together with the other documents of its work, as the host sent them:
 *
 *     related: [{ name, source, inputs }]
 *
 * `name` is a document's file name in the folder they share, and `inputs` its files (see inputs.js).
 * A reference is looked up in its own document first. One with a number of several parts, such as
 * "Theorem 2.4", that names nothing there may name a statement of another document; "Theorem 1"
 * may not, since every paper has one.
 *
 * `readOutline(text, key)` gives the outline of a file's text, where `key` tells the files apart.
 * Other documents are read only when a reference needs them.
 */
export function createWork({ source, inputs }, related, readOutline) {
  const documents = new Map([[null, { name: null, source, inputs }]]);
  for (const document of Array.isArray(related) ? related : []) {
    if (typeof document?.name !== "string" || typeof document.source !== "string") continue;
    documents.set(document.name, {
      name: document.name,
      source: document.source,
      inputs: createInputIndex(document.inputs),
    });
  }

  let findAnywhere = null;
  const connect = (document) => {
    document.references ??= connectReferences(
      document.source,
      document.inputs,
      (text, file) => readOutline(text, document.name === null ? file : `${document.name}\n${file}`),
    );
    return document.references;
  };

  /** The target `{ document, file, id }` of a reference written in the document `from`, or null. */
  function resolve(from, file, reference) {
    const own = connect(documents.get(from)).find(reference, file);
    if (own.length) return own.length === 1 ? { document: from, file: own[0].file, id: own[0].id } : null;
    if (documents.size === 1 || !reference.number.includes(".")) return null;
    findAnywhere ??= createReferenceFinder([...documents.values()].flatMap((document) =>
      connect(document).labels.map((label) => ({ ...label, document: document.name }))));
    const found = findAnywhere(reference, undefined);
    return found.length === 1 ? { document: found[0].document, file: found[0].file, id: found[0].id } : null;
  }

  return {
    /** The `findReference` for rendering the file `file` of the document `name`, null for the open one. */
    finder: (name, file) => (reference) => {
      const target = resolve(name, file, reference);
      return target && { ...target, ...reference, isHere: target.document === name && target.file === file };
    },
    /** Which of the files brought in to open, one inside the other, to reach a file of the open document. */
    route: (file) => connect(documents.get(null)).route(file),
    /** What a reference to the document `name` leads to in it now, whatever has changed since it was rendered. */
    find: (name, reference) => {
      const found = documents.has(name) ? connect(documents.get(name)).find(reference, undefined) : [];
      return found.length === 1 ? { document: name, file: found[0].file, id: found[0].id } : null;
    },
    /** The text of a file, or null when it is not there. */
    textOf: (name, file) => {
      const document = documents.get(name);
      if (!document) return null;
      return file === document.inputs.rootId ? document.source : document.inputs.files.get(file)?.source ?? null;
    },
  };
}
