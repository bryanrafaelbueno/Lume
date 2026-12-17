import { describe, expect, it } from "vitest";
import { buildIconCatalog, isAllowedIconUrl, monochromeSvg, prepareSvgForDisplay } from "../src/modules/icons";

describe("remote icon catalog (SVGL + theSVG, Delta.tools-compatible sources)", () => {
  it("normalizes brand icons, merges category counts and whitelists hosts", () => {
    const catalog = buildIconCatalog(
      [
        { id: 1, title: "Devin", category: ["AI", "Software"], route: "https://svgl.app/library/devin.svg" },
        { id: 2, title: "Unsafe", category: ["Bad"], route: "https://evil.example/unsafe.svg" },
      ],
      [
        { category: "AI", total: 80 },
        { category: "Software", total: 291 },
      ],
      [
        {
          slug: "acme",
          title: "Acme",
          aliases: ["Acme Corp"],
          categories: ["Software"],
          variants: { default: "/icons/acme/color.svg" },
        },
      ],
    );
    expect(catalog.total).toBe(2);
    expect(catalog.icons[0]).toMatchObject({
      id: 1,
      title: "Devin",
      url: "https://api.svgl.app/svg/devin.svg",
      source: "svgl",
    });
    expect(catalog.icons[1]).toMatchObject({
      title: "Acme",
      url: "https://thesvg.org/icons/acme/color.svg",
      source: "thesvg",
      aliases: ["Acme Corp"],
    });
    expect(catalog.categories.find((entry) => entry.category === "AI")?.total).toBe(80);
    expect(catalog.categories.find((entry) => entry.category === "Software")?.total).toBe(292);
    expect(isAllowedIconUrl("https://api.svgl.app/svg/devin.svg")).toBe(true);
    expect(isAllowedIconUrl("https://thesvg.org/icons/acme/color.svg")).toBe(true);
    expect(isAllowedIconUrl("http://api.svgl.app/svg/devin.svg")).toBe(false);
    expect(isAllowedIconUrl("https://evil.example/icon.svg")).toBe(false);
    const recolored = monochromeSvg(
      '<svg viewBox="0 0 24 24"><path fill="#ffffff" stroke="none" style="fill:#fff"/></svg>',
      "#ff5c5c",
    );
    expect(recolored).toContain('fill="#ff5c5c"');
    expect(recolored).toContain('stroke="none"');
    expect(recolored).toContain("fill:#ff5c5c");

    // Only dark monochrome icons are lifted on dark surfaces; colored logos stay untouched.
    const blackLogo = '<svg viewBox="0 0 24 24"><path fill="#000000" d="M2 2h20v20H2z"/></svg>';
    const darkAdapted = prepareSvgForDisplay(blackLogo, null, "dark");
    expect(darkAdapted).toContain("#e5e7eb");
    expect(darkAdapted).not.toContain("#000000");
    expect(prepareSvgForDisplay(blackLogo, null, "light")).toContain("#000000");
    const coloredLogo = '<svg viewBox="0 0 24 24"><path fill="#ff5c5c" d="M2 2h20v20H2z"/></svg>';
    expect(prepareSvgForDisplay(coloredLogo, null, "dark")).toContain("#ff5c5c");
    expect(prepareSvgForDisplay(coloredLogo, "#38bdf8", "dark")).toContain("#38bdf8");
  });
});
