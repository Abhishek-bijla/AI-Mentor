import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Markdown } from "../lib/markdown";
import { loadMath, speakMath } from "../lib/mathText";

describe("Markdown", () => {
  it("escapes raw HTML instead of rendering it", () => {
    const { container } = render(<Markdown text={'Hello <script>alert(1)</script> <img src=x onerror="alert(2)"> **<b>bold</b>**'} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
    expect(container.querySelector("strong")?.textContent).toBe("<b>bold</b>");
  });

  it("escapes HTML inside fenced code and keeps it verbatim", () => {
    const { container } = render(<Markdown text={"```python\nprint('<div>')\n```"} />);
    const code = container.querySelector("pre code");
    expect(code?.textContent).toBe("print('<div>')");
    expect(container.querySelector(".md div")).toBeNull();
  });

  it("renders headings, emphasis, inline code and lists", () => {
    const { container } = render(<Markdown text={"# Title\n\nSome *it* and `x = 1`.\n\n- a\n- b\n\n1. one\n2. two"} />);
    expect(container.querySelector("h3")?.textContent).toBe("Title");
    expect(container.querySelector("em")?.textContent).toBe("it");
    expect(container.querySelector("p code")?.textContent).toBe("x = 1");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
  });

  it("renders links as plain text, never anchors", () => {
    const { container } = render(<Markdown text={"See [docs](javascript:alert(1)) now"} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("docs");
  });
});

describe("formulas and tables", () => {
  const show = async (text: string) => { await loadMath(); return render(<Markdown text={text} />).container; };

  it("draws the formulas the model writes", async () => {
    const c = await show("We have\n\n\\[\nA = \\begin{bmatrix} 2 & 1 \\\\ 0 & 3 \\end{bmatrix}\n\\]\n\nso \\(v_1 = 4\\) and $x^2$.");
    expect(c.querySelectorAll("math")).toHaveLength(3);
    expect(c.querySelectorAll("mtable mtr")).toHaveLength(2);
    expect(c.querySelector(".math-block math")).not.toBeNull();
  });
  it("keeps + and - lines of a formula out of lists, and formulas inside their list item", async () => {
    const c = await show("\\[\n2 \\times 1\n+ 1 \\times 2\n\\]\n\n1. First\n   \\[ a = 1 \\]\n2. Second");
    expect(c.querySelectorAll("ul")).toHaveLength(0);
    expect(c.querySelectorAll("ol > li")).toHaveLength(2);
    expect(c.querySelector("ol > li math")).not.toBeNull();
  });
  it("leaves money, code and half-written or wrong formulas as text", async () => {
    const c = await show("It costs $5 and $6. `\\(x\\)` stays. \\(\\notacommand{\\) and \\[ still typing");
    expect(c.querySelectorAll("math")).toHaveLength(0);
    expect(c.textContent).toContain("$5 and $6");
    expect(c.textContent).toContain("still typing");
  });
  it("shows escaped brackets of a list as brackets", async () => {
    const c = await show("Take A = \\[\\[2, 0\\],\\[0, 1\\]\\]. Then \\[ x = 1 \\]");
    expect(c.textContent).toContain("Take A = [[2, 0],[0, 1]].");
    expect(c.querySelectorAll("math")).toHaveLength(1);
  });
  it("does not let a formula add links, images or HTML", async () => {
    const c = await show("\\(\\href{javascript:alert(1)}{x}\\) \\(\\htmlClass{a}{x}\\) \\(\\includegraphics{x.png}\\) \\(\\text{<img src=x onerror=alert(1)>}\\)");
    expect(c.querySelector("a, img, script, [onerror], [href]")).toBeNull();
  });
  it("draws tables and rules", async () => {
    const c = await show("| Item | `a|b` |\n|---|:-:|\n| **A** | 3 |\n| B |\n\nAfter\n\n---\n\nEnd");
    expect([...c.querySelectorAll("th")].map((x) => x.textContent)).toEqual(["Item", "a|b"]);
    expect(c.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(c.querySelector("td strong")?.textContent).toBe("A");
    expect(c.querySelectorAll("hr")).toHaveLength(1);
  });
  it("reads formulas as words", () => {
    expect(speakMath("So \\(x^2 = \\frac{1}{4}\\) costs $5 and $6.").replace(/\s+/g, " ")).toBe("So x squared equals 1 over 4 costs $5 and $6.");
  });
});
