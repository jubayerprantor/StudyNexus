import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownMath } from "./MarkdownMath";

const show = (content: string) => render(<MarkdownMath content={content} />).container;

describe("notes", () => {
  // Notes can come from someone else's roadmap or backup.
  it.each([
    ["an image", "<img src=x onerror=alert(1)>"],
    ["a script", "<script>alert(1)</script>"],
    ["a script link", "[open](javascript:alert(1))"],
    ["a link that breaks out of its address", '[a](https://example.com/"onmouseover=alert(1))'],
    ["a script link in maths", "$\\href{javascript:alert(1)}{x}$"],
    ["an attribute in maths", "$\\htmlData{a=b}{x}$"],
    ["an image in maths", "$\\includegraphics{https://example.com/a.png}$"],
    ["HTML in maths", "$<img src=x onerror=alert(1)>$"],
    ["a script in a maths block", "$$\n<script>alert(1)</script>\n$$"],
    ["an unknown maths command", "$\\nope<img src=x>$"],
    ["HTML in a code block", "```html\n<img src=x onerror=alert(1)>\n```"],
    ["HTML that closes a code block", "```js\n</code></pre><script>alert(1)</script>\n```"],
    ["HTML as a code language", "```<img/src=x>\ncode\n```"],
  ])("show %s as text", (_, content) => {
    const page = show(content);
    expect(page.querySelectorAll("script, img, iframe, object, embed")).toHaveLength(0);
    for (const element of page.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        expect(name).not.toMatch(/^on/i);
        if (name === "href") expect(value).toMatch(/^https?:/);
      }
    }
  });

  it("keep code exactly as it was typed", () => {
    const code = 'fn main() {\n    println!("a < b && c"); // 1\n}';
    expect(show(`\`\`\`rust\n${code}\n\`\`\``).querySelector("pre")).toHaveTextContent(code, {
      normalizeWhitespace: false,
    });
  });

  it("tell prices from maths", () => {
    expect(show("It costs $5 and $10").querySelector(".katex")).toBeNull();
    expect(show("So $x^2$ grows").querySelector(".katex")).not.toBeNull();
  });
});
