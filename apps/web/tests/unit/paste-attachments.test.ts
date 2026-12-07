import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "@/components/workspace/attachments/html-to-markdown";
import { embedLink } from "@/components/workspace/attachments/model";
import { IMAGE_TOKEN_RE, dataUriFile, imageToken, imageUrlOf, isRichHtml } from "@/components/workspace/attachments/paste-detect";
import { addPlaceholders, finishUpload, uploadPlaceholders } from "@/components/workspace/attachments/upload-field";
import { encodePath, rewriteAttachmentLinks, shortestTarget } from "@/lib/attachments/links";
import { createAttachmentLookup } from "@/lib/markdown/attachments";
import { renderMarkdown } from "@/lib/markdown/render";
import { renderSharedNote } from "@/lib/shares";

const md = (html: string) => htmlToMarkdown(html).markdown;

describe("clipboard HTML to Markdown", () => {
  it("converts Google Docs: drops the normal-weight wrapper, reads styled spans", () => {
    const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr"><span style="font-weight:400">Title</span></h1><p dir="ltr"><span style="font-weight:700">Bold</span><span> and </span><span style="font-style:italic">it</span></p><ul><li><p>one</p></li><li><p>two</p><ul><li>nested</li></ul></li></ul></b>`;
    expect(md(html)).toBe("# Title\n\n**Bold** and *it*\n\n- one\n- two\n  - nested");
  });

  it("converts headings, ordered lists with a start, quotes, rules and strikethrough", () => {
    expect(md(`<h2>Plan</h2><ol start="3"><li>c</li><li>d</li></ol><blockquote><p>q</p></blockquote><hr><p><del>gone</del> <s>x</s></p>`)).toBe(
      "## Plan\n\n3. c\n4. d\n\n> q\n\n---\n\n~~gone~~ ~~x~~",
    );
  });

  it("converts tables to GFM, escaping pipes in cells", () => {
    expect(md(`<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2|x</td></tr></tbody></table>`)).toBe(
      "| A   | B   |\n| --- | --- |\n| 1   | 2\\|x |",
    );
  });

  it("keeps the code language and fences code that contains backticks", () => {
    expect(md(`<div class="highlight highlight-source-js"><pre>const a = 1;\n\`\`\`x</pre></div>`)).toBe("````js\nconst a = 1;\n```x\n````");
    expect(md(`<pre><code class="language-python">print(1)\n</code></pre>`)).toBe("```python\nprint(1)\n```");
    expect(md(`<p>run <code>ls -la</code></p>`)).toBe("run `ls -la`");
  });

  it("converts task lists", () => {
    expect(md(`<ul><li><input type="checkbox" checked disabled> done</li><li><input type="checkbox"> todo</li></ul>`)).toBe("- [x] done\n- [ ] todo");
  });

  it("drops scripts, styles, frames, forms and unsafe links", () => {
    const out = md(
      `<style>p{color:red}</style><script>alert(1)</script><p onclick="x()">Hi <a href="javascript:alert(1)">bad</a> <a href="data:text/html,x">d</a> <a href="https://ok.example/a?b=1">ok</a></p><iframe src="https://evil.example"></iframe><form><input value="secret"><button>Go</button></form><!-- note -->`,
    );
    expect(out).toBe("Hi bad d [ok](https://ok.example/a?b=1)");
    expect(out).not.toMatch(/script|javascript|iframe|secret|alert/i);
  });

  it("returns images as tokens in order, with their source and alt", () => {
    const r = htmlToMarkdown(`<p>a <img src="https://x.example/cat.png" alt="A [cat]"> b <img src="data:image/png;base64,AAAA"><img alt="no src"></p>`);
    expect(r.images).toEqual([
      { src: "https://x.example/cat.png", alt: "A cat" },
      { src: "data:image/png;base64,AAAA", alt: "" },
    ]);
    expect(r.markdown).toBe(`a ${imageToken(0)} b ${imageToken(1)}no src`);
    expect([...r.markdown.matchAll(IMAGE_TOKEN_RE)].map((m) => m[1])).toEqual(["0", "1"]);
  });

  it("reads Word list paragraphs and drops their bullet glyphs", () => {
    const word = `<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>·<span style='font:7.0pt'>&nbsp;&nbsp; </span></span><![endif]>First<o:p></o:p></p><p class=MsoListParagraphCxSpLast><span style='mso-list:Ignore'>·</span>Second</p><p class=MsoNormal><b>Done</b></p>`;
    expect(md(word)).toBe("- First\n- Second\n\n**Done**");
  });

  it("reads protocol-relative images and drops relative links to text", () => {
    const r = htmlToMarkdown(`<p><a href="/wiki/Tide">Tide</a> <img src="//upload.example.org/a.png" alt="a"></p>`);
    expect(r.images).toEqual([{ src: "https://upload.example.org/a.png", alt: "a" }]);
    expect(r.markdown).toBe(`Tide ${imageToken(0)}`);
  });

  it("ignores the Windows clipboard fragment markers", () => {
    expect(md(`<html><body><!--StartFragment--><p><strong>x</strong></p><!--EndFragment--></body></html>`)).toBe("**x**");
  });
});

describe("paste detection", () => {
  it("treats code-editor HTML as plain text and structured HTML as rich", () => {
    const vscode = `<meta charset="utf-8"><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Consolas;white-space: pre;"><div><span style="color: #569cd6;">const</span> a = 1;</div></div>`;
    expect(isRichHtml(vscode)).toBe(false);
    expect(isRichHtml("<p>just text</p>")).toBe(false);
    expect(isRichHtml(`<b style="font-weight:normal"><p>docs text</p></b>`)).toBe(false);
    expect(isRichHtml(`<p>see <a href="https://x.example">x</a></p>`)).toBe(true);
    expect(isRichHtml(`<span style="font-weight:700">bold</span>`)).toBe(true);
    expect(isRichHtml(`<ul><li>a</li></ul>`)).toBe(true);
    expect(isRichHtml("")).toBe(false);
  });

  it("recognises a pasted image link", () => {
    expect(imageUrlOf(" https://x.example/a/cat.PNG?w=2 ")).toBe("https://x.example/a/cat.PNG?w=2");
    expect(imageUrlOf("https://x.example/page")).toBeNull();
    expect(imageUrlOf("see https://x.example/cat.png")).toBeNull();
    expect(imageUrlOf("ftp://x.example/cat.png")).toBeNull();
    expect(imageUrlOf("javascript:alert(1)//.png")).toBeNull();
  });

  it("turns a base64 data image into a file and refuses anything else", () => {
    const png = "iVBORw0KGgo=";
    const f = dataUriFile(`data:image/png;base64,${png}`, "image")!;
    expect(f.name).toBe("image.png");
    expect(f.type).toBe("image/png");
    expect(f.size).toBe(8);
    expect(dataUriFile(`data:image/jpeg;base64,${png}`, "x")!.name).toBe("x.jpg");
    expect(dataUriFile(`data:image/svg+xml;base64,${png}`, "x")!.name).toBe("x.svg");
    expect(dataUriFile("data:text/html;base64,PHNjcmlwdD4=", "x")).toBeNull();
    expect(dataUriFile("data:image/png,rawtext", "x")).toBeNull();
    expect(dataUriFile(`data:image/png;base64,${"A".repeat(400)}`, "x", 100)).toBeNull();
  });
});

describe("link format", () => {
  it("writes a wikilink or a Markdown embed", () => {
    expect(embedLink("Attachments/my photo.png")).toBe("![[Attachments/my photo.png]]");
    expect(embedLink("Attachments/my photo.png", "markdown")).toBe("![my photo](Attachments/my%20photo.png)");
    expect(embedLink("a|b.png", "markdown")).toBe("![a|b](a%7Cb.png)");
  });

  it("finishes an upload in the chosen format, inline, or with a fallback", () => {
    let state = EditorState.create({ doc: "# T\nsee  here", extensions: [uploadPlaceholders] });
    state = state.update({ effects: addPlaceholders.of([{ id: 1, pos: 8, name: "a" }, { id: 2, pos: 9, name: "b" }]) }).state;
    state = state.update(finishUpload(state, 1, "A/x y.png", 0, 0, { format: "markdown", inline: true })!).state;
    expect(state.doc.toString()).toBe("# T\nsee ![x y](A/x%20y.png) here");
    const at = state.doc.toString().indexOf(" here") + 1;
    expect(at).toBeGreaterThan(0);
    state = state.update(finishUpload(state, 2, null, 0, 0, { fallback: "![c](<https://x.example/c.png>)" })!).state;
    expect(state.doc.toString()).toBe("# T\nsee ![x y](A/x%20y.png) ![c](<https://x.example/c.png>)here");
  });
});

describe("rewriting links to a moved attachment", () => {
  const items = [
    { path: "Attachments/photo.png", mime: "image/png" },
    { path: "Old/deeper/x/photo.png", mime: "image/png" },
    { path: "Attachments/my doc.pdf", mime: "application/pdf" },
    { path: "other.png", mime: "image/png" },
  ];
  const before = createAttachmentLookup(items);
  const moves = new Map([
    ["Attachments/photo.png", "Media/cover.png"],
    ["Attachments/my doc.pdf", "Docs/the doc.pdf"],
  ]);
  const after = createAttachmentLookup(items.map((i) => ({ ...i, path: moves.get(i.path) ?? i.path })));
  const moved = (t: string) => {
    const hit = before(t);
    return hit ? (moves.get(hit.path) ?? null) : null;
  };
  const rewrite = (s: string) => rewriteAttachmentLinks(s, moved, shortestTarget((t) => after(t)?.path ?? null));

  it("rewrites wikilinks, keeping size, alias and fragment", () => {
    expect(rewrite("![[photo.png]] ![[photo.png|300]] ![[Attachments/photo.png|Cap|300x200]] [[my doc.pdf#page=3|the doc]]")).toBe(
      "![[cover.png]] ![[cover.png|300]] ![[Media/cover.png|Cap|300x200]] [[the doc.pdf#page=3|the doc]]",
    );
  });

  it("rewrites Markdown images and links, encoded, angled and titled", () => {
    expect(rewrite(`![alt|300](Attachments/photo.png) [d](Attachments/my%20doc.pdf#page=2) [e](<Attachments/my doc.pdf> "T") [f](attachment:Attachments%2Fphoto.png)`)).toBe(
      `![alt|300](Media/cover.png) [d](Docs/the%20doc.pdf#page=2) [e](<Docs/the doc.pdf> "T") [f](attachment:Media/cover.png)`,
    );
  });

  it("leaves other files, notes, web links and code alone", () => {
    const text = "![[other.png]] [[photo]] ![x](https://x.example/photo.png) `![[photo.png]]`\n```\n![[photo.png]]\n```\n![[Old/deeper/x/photo.png]]";
    expect(rewrite(text)).toBeNull();
  });

  it("writes the full path when the bare name would resolve elsewhere", () => {
    const items2 = [
      { path: "a/pic.png", mime: "image/png" },
      { path: "b/pic.png", mime: "image/png" },
    ];
    const b2 = createAttachmentLookup(items2);
    const m2 = new Map([["a/pic.png", "c/deeper/pic.png"]]);
    const a2 = createAttachmentLookup(items2.map((i) => ({ ...i, path: m2.get(i.path) ?? i.path })));
    const out = rewriteAttachmentLinks(
      "![[pic.png]]",
      (t) => {
        const h = b2(t);
        return h ? (m2.get(h.path) ?? null) : null;
      },
      shortestTarget((t) => a2(t)?.path ?? null),
    );
    // "pic.png" now resolves to b/pic.png (shorter), so the link must name the moved file in full.
    expect(out).toBe("![[c/deeper/pic.png]]");
  });

  it("encodes every path segment", () => {
    expect(encodePath("A b/c#d/e?.png")).toBe("A%20b/c%23d/e%3F.png");
  });
});

describe("embed sizes", () => {
  const lookup = createAttachmentLookup([{ path: "A/photo.png", mime: "image/png", sha256: "a".repeat(64) }]);
  it("sizes wikilink and Markdown images in the reading view and on share pages", () => {
    for (const render of [(s: string) => renderMarkdown(s, () => true, lookup), (s: string) => renderSharedNote(s, { attachments: lookup })]) {
      expect(render("![[photo.png|300]]")).toMatch(/<img[^>]*width="300"/);
      expect(render("![[photo.png|300x200]]")).toMatch(/<img[^>]*width="300"[^>]*height="200"|<img[^>]*height="200"[^>]*width="300"/);
      expect(render("![Cap|240](A/photo.png)")).toMatch(/<img[^>]*width="240"/);
    }
  });
});
