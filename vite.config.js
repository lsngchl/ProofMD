import { defineConfig } from "vite";

function katexWoff2Only() {
  return {
    name: "katex-woff2-only",
    enforce: "pre",
    transform(source, id) {
      const normalizedId = id.replaceAll("\\", "/");
      if (!normalizedId.endsWith("/katex/dist/katex.min.css")) return null;

      return source.replace(
        /,url\(fonts\/[^)]*\.woff\) format\("woff"\),url\(fonts\/[^)]*\.ttf\) format\("truetype"\)/g,
        "",
      );
    },
  };
}

const SAVED_PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "base-uri 'none'",
].join("; ");

/**
 * Makes `saved-page.html` from the viewer page: the same page with its script, styles, and fonts
 * inside it, and a place for the documents, which the app fills in when it saves one as HTML.
 */
function savedPageTemplate() {
  const replaceOnce = (text, pattern, replacement) => {
    if (text.split(pattern).length !== 2) throw new Error(`saved-page.html: expected one ${pattern}`);
    return text.replace(pattern, () => replacement);
  };
  return {
    name: "saved-page-template",
    enforce: "post",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => replaceOnce(html, "/src/main.js", "/src/saved-page.js"),
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const files = Object.values(bundle);
        const page = files.find(({ fileName }) => fileName === "index.html");
        const scripts = files.filter(({ type }) => type === "chunk");
        const styles = files.filter(({ fileName }) => fileName.endsWith(".css"));
        if (files.length !== 3 || scripts.length !== 1 || styles.length !== 1) {
          throw new Error(`saved-page.html must be one file: ${files.map(({ fileName }) => fileName).join(", ")}`);
        }

        let html = page.source;
        html = replaceOnce(html, /content="default-src 'self'[^"]*"/u, `content="${SAVED_PAGE_POLICY}"`);
        html = replaceOnce(html, /[ \t]*<script type="module"[^>]*><\/script>\s*/u, "");
        html = replaceOnce(html, /<link rel="stylesheet"[^>]*>/u, `<style>${styles[0].source}</style>`);
        html = replaceOnce(html, "</body>", [
          '<script type="application/json" id="savedDocuments">PROOFMD_DOCUMENTS</script>',
          `<script type="module">${scripts[0].code.replaceAll("</script", "<\\/script")}</script>`,
          "</body>",
        ].join("\n"));

        for (const { fileName } of files) delete bundle[fileName];
        this.emitFile({ type: "asset", fileName: "saved-page.html", source: html });
      },
    },
  };
}

// `vite build` makes the viewer, and `vite build --mode saved-page` adds the template beside it.
export default defineConfig(({ mode }) => {
  const savedPage = mode === "saved-page";
  return {
    base: "./",
    plugins: [katexWoff2Only(), ...(savedPage ? [savedPageTemplate()] : [])],
    build: {
      outDir: "dist-desktop",
      emptyOutDir: !savedPage,
      target: "es2020",
      sourcemap: false,
      ...(savedPage && {
        assetsInlineLimit: () => true,
        cssCodeSplit: false,
        modulePreload: false,
        rollupOptions: { output: { inlineDynamicImports: true } },
      }),
    },
  };
});
