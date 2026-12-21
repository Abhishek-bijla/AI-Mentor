import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Markdown } from "../lib/markdown";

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
