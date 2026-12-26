import { expect, test } from "@playwright/test";

/** A three-page PDF written by hand, so the check needs no extra library. */
function pdf(): Buffer {
  const pages = ["Contents and preface of these short notes.", "Heaps keep the smallest key at the root of the tree.", "A graph has vertices and edges between them."];
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  pages.forEach((t, i) => {
    const s = `BT /F1 14 Tf 60 700 Td (${t}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

test("the original PDF opens at the cited page", async ({ page, context }) => {
  const blocked: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) blocked.push(m.text()); });
  const file = pdf();
  await page.goto("/#library");
  // Books left by other tests on the same server would be cited too.
  await page.evaluate(async () => {
    const h = { "X-MentorOS-Token": document.querySelector('meta[name="mentoros-token"]')!.getAttribute("content")! };
    for (const d of await (await fetch("/api/documents", { headers: h })).json()) await fetch(`/api/documents/${d.id}`, { method: "DELETE", headers: h });
  });
  await page.reload();
  await page.getByTestId("import-file").setInputFiles({ name: "Short notes.pdf", mimeType: "application/pdf", buffer: file });
  await expect(page.getByText("Added “Short notes”")).toBeVisible();
  await page.goto("/#lesson/dp.knapsack01");
  await page.getByTestId("ask").fill("Where do heaps keep the smallest key?");
  await page.getByTestId("send").click();
  await page.locator("[data-testid=cite]:enabled").last().click();
  await expect(page.getByTestId("page-reader")).toContainText("page 2");
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "Open original" }).click();
  const tab = await opened;
  await expect.poll(() => tab.url()).toMatch(/^blob:.*#page=2$/);
  const same = await page.evaluate(async (u) => (await (await fetch(u.split("#")[0])).arrayBuffer()).byteLength, tab.url());
  expect(same).toBe(file.length);
  expect(blocked).toEqual([]);
});
