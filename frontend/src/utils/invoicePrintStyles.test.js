import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeInvoicePrintStyles,
  collectInvoicePrintStyles,
  measureInvoicePrintSheetGeometry,
  buildSafeInvoicePageMarginFixPlan,
  applySafeInvoicePageMarginFix,
  buildSafeInvoiceItemRowKeepTogetherFixPlan,
  applySafeInvoiceItemRowKeepTogetherFix,
  isInvoiceItemRowKeepTogetherIssue,
  findFirstVerifiedInvoiceItemRowIssue
} from "./invoicePrintStyles.js";
import {analyzeRenderedInvoiceMetrics,measureRenderedInvoiceDocument} from "./invoiceRenderedPrintCheck.js";

const validPrintCss = `
  @page { size: A4 portrait; margin: 0; }
  @media print {
    body { print-color-adjust: exact; }
    .design-sheet { margin: 0; break-after: page; page-break-after: always; }
    .design-sheet.is-last-page { break-after: auto; page-break-after: auto; }
  }
`;
test("print media query lists and the only modifier are inspected for layout and page-break rules", () => {
  const printMediaQueries = ["only print", "screen, print", "print and (color)", "all"];
  printMediaQueries.forEach(mediaQuery => {
    const cssText = validPrintCss
      .replace("@media print", "@media " + mediaQuery)
      .replace(".design-sheet { margin: 0;", ".design-sheet { width: 210mm; height: 297mm; margin: 0;");
    const styles = { available: true, cssText, unreadableStyleSheetCount: 0 };
    assert.deepEqual(
      analyzeInvoicePrintStyles(styles, { pageSize: "A4", orientation: "portrait" }),
      [],
      "valid print media query should retain all print validation: " + mediaQuery
    );
    const geometry = measureInvoicePrintSheetGeometry(styles);
    assert.equal(geometry.hasPrintRules, true, "print geometry should be measured: " + mediaQuery);
    assert.equal(geometry.base.widthDeclared, true, "sheet width should be measured: " + mediaQuery);
    assert.ok(Math.abs(geometry.base.widthPx - 210 * 96 / 25.4) < 0.01);
    assert.ok(Math.abs(geometry.base.heightPx - 297 * 96 / 25.4) < 0.01);
  });

  const screenOnlyStyles = {
    available: true,
    cssText: validPrintCss.replace("@media print", "@media screen and (color)")
  };
  assert.ok(
    analyzeInvoicePrintStyles(screenOnlyStyles, { pageSize: "A4", orientation: "portrait" })
      .some(issue => issue.id === "invoice-print-media-rules-missing"),
    "screen-only rules must not be mistaken for print rules"
  );
  assert.equal(measureInvoicePrintSheetGeometry(screenOnlyStyles).hasPrintRules, false);
});


test("feature-only media queries are conservatively inspected for print rules", () => {
  const featureOnlyQueries = [
    "(color)",
    "(min-width: 0px)",
    "not (color)",
    "screen, (color)",
    "not screen"
  ];
  featureOnlyQueries.forEach(mediaQuery => {
    const cssText = validPrintCss
      .replace("@media print", "@media " + mediaQuery)
      .replace(".design-sheet { margin: 0;", ".design-sheet { width: 210mm; height: 297mm; margin: 0;");
    const styles = { available: true, cssText };
    assert.equal(
      analyzeInvoicePrintStyles(styles, { pageSize: "A4", orientation: "portrait" })
        .some(issue => issue.id === "invoice-print-media-rules-missing"),
      false,
      "potentially print-applicable media query must be inspected: " + mediaQuery
    );
    const geometry = measureInvoicePrintSheetGeometry(styles);
    assert.equal(geometry.hasPrintRules, true, "print stylesheet must be discoverable: " + mediaQuery);
    assert.equal(geometry.base.widthDeclared, true, "physical sheet width must be measured: " + mediaQuery);
    assert.ok(Math.abs(geometry.base.widthPx - 210 * 96 / 25.4) < 0.01);
  });

  const excludedQueries = [
    "screen and (color)",
    "not print",
    "only (color)",
    "speech"
  ];
  excludedQueries.forEach(mediaQuery => {
    const styles = {
      available: true,
      cssText: validPrintCss.replace("@media print", "@media " + mediaQuery)
    };
    assert.ok(
      analyzeInvoicePrintStyles(styles, { pageSize: "A4", orientation: "portrait" })
        .some(issue => issue.id === "invoice-print-media-rules-missing"),
      "non-print or invalid media query must not satisfy print validation: " + mediaQuery
    );
    assert.equal(measureInvoicePrintSheetGeometry(styles).hasPrintRules, false);
  });
});

test("valid A4 portrait print rules pass the stylesheet audit", () => {
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: validPrintCss }, {
      pageSize: "A4",
      orientation: "portrait"
    }),
    []
  );
});

test("zero quarter-millimetre page margins are accepted as valid zero CSS lengths", () => {
  const css = validPrintCss.replace(
    "margin: 0;",
    "margin: 0q; margin-left: 0Q;"
  );
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: css }, {
      pageSize: "A4",
      orientation: "portrait"
    }),
    []
  );
});

test("conditional @page rules inherit global paper size and margins when they omit those descriptors", () => {
  const css = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; }\n" +
      "@page :first { margin-top: 0; }\n" +
      "@page :left { bleed: 0; }"
  );
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: css }, {
      pageSize: "A4",
      orientation: "portrait"
    }),
    []
  );
});

test("conditional @page rules cannot change paper size or introduce non-zero margins", () => {
  const sizeOverride = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; }\n" +
      "@page :left { size: A5 landscape; }"
  );
  const sizeWarnings = analyzeInvoicePrintStyles({ available: true, cssText: sizeOverride }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.ok(sizeWarnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"));

  const marginOverride = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; }\n" +
      "@page :first { margin-top: 2mm; }"
  );
  const marginWarnings = analyzeInvoicePrintStyles({ available: true, cssText: marginOverride }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.ok(marginWarnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"));
});

test("page-orientation rotation is blocked when it can change printed page geometry", () => {
  const globalRotationCss = validPrintCss.replace(
    "size: A4 portrait;",
    "size: A4 portrait; page-orientation: rotate-left;"
  );
  const globalWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: globalRotationCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  const globalIssue = globalWarnings.find(issue =>
    issue.id === "invoice-print-page-rotation-unsupported"
  );
  assert.ok(globalIssue);
  assert.equal(globalIssue.severity, "error");

  const conditionalRotationCss = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; } " +
      "@page :left { page-orientation: rotate-right; }"
  );
  const conditionalWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: conditionalRotationCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(conditionalWarnings.some(issue =>
    issue.id === "invoice-print-page-rotation-unsupported"
  ), "rotation on only a subset of pages must also block printing");

  const uprightCss = validPrintCss.replace(
    "size: A4 portrait;",
    "size: A4 portrait; page-orientation: upright;"
  );
  const uprightWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: uprightCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(uprightWarnings.some(issue =>
    issue.id === "invoice-print-page-rotation-unsupported"
  ), false, "the normal upright page orientation must remain supported");
});

test("a stylesheet without a global @page size remains blocked", () => {
  const css = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { margin: 0; }\n" +
      "@page :first { margin-top: 0; }"
  );
  const warnings = analyzeInvoicePrintStyles({ available: true, cssText: css }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.ok(warnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"));
});

test("A5 landscape and physical page dimensions are validated", () => {
  const named = validPrintCss.replace("A4 portrait", "A5 landscape");
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: named }, {
      pageSize: "A5",
      orientation: "landscape"
    }),
    []
  );

  const physical = validPrintCss.replace("A4 portrait", "297mm 210mm");
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: physical }, {
      pageSize: "A4",
      orientation: "landscape"
    }),
    []
  );
});

test("quarter-millimetre page sizes validate for A4 portrait and A5 landscape", () => {
  const a4QuarterUnits = validPrintCss.replace("A4 portrait", "840q 1188Q");
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: a4QuarterUnits }, {
      pageSize: "A4",
      orientation: "portrait"
    }),
    []
  );

  const a5LandscapeQuarterUnits = validPrintCss.replace("A4 portrait", "840Q 592q");
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: a5LandscapeQuarterUnits }, {
      pageSize: "A5",
      orientation: "landscape"
    }),
    []
  );
});

test("paper-size matching rejects trailing or duplicate invalid descriptor tokens", () => {
  const invalidGlobalValues = [
    "A4 portrait 10mm",
    "A4 landscape portrait",
    "A4 unsupported",
    "210mm 297mm 10mm",
    "210mm 297mm portrait"
  ];

  invalidGlobalValues.forEach(value => {
    const css = validPrintCss.replace("size: A4 portrait", "size: " + value);
    const warnings = analyzeInvoicePrintStyles(
      { available: true, cssText: css },
      { pageSize: "A4", orientation: "portrait" }
    );
    assert.ok(warnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"),
      "invalid global size descriptor must not pass: " + value);
  });

  const invalidConditional = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; } " +
      "@page :left { size: 210mm 297mm 10mm; }"
  );
  const conditionalWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: invalidConditional },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(conditionalWarnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"),
    "a malformed page-specific size descriptor must also block printing");

  const validReordered = validPrintCss.replace("size: A4 portrait", "size: portrait A4");
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: validReordered }, {
      pageSize: "A4", orientation: "portrait"
    }),
    [],
    "the valid page-size/orientation order must remain supported"
  );

  const validImplicitPortrait = validPrintCss.replace("size: A4 portrait", "size: A4");
  assert.deepEqual(
    analyzeInvoicePrintStyles({ available: true, cssText: validImplicitPortrait }, {
      pageSize: "A4", orientation: "portrait"
    }),
    [],
    "a page-size keyword without an orientation uses the portrait default"
  );
});

test("unsupported paper sizes are explicitly blocked instead of silently falling back to A4", () => {
  const warnings = analyzeInvoicePrintStyles(
    { available: true, cssText: validPrintCss },
    { pageSize: "A3", orientation: "portrait" }
  );
  assert.ok(warnings.some(issue =>
    issue.id === "invoice-print-unsupported-paper-size" && issue.severity === "error"
  ));
  assert.equal(warnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"), false);
});

test("unsupported orientations are explicitly blocked instead of being treated as portrait", () => {
  const warnings = analyzeInvoicePrintStyles(
    { available: true, cssText: validPrintCss },
    { pageSize: "A4", orientation: "sideways" }
  );
  assert.ok(warnings.some(issue =>
    issue.id === "invoice-print-unsupported-orientation" && issue.severity === "error"
  ));
  assert.equal(warnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"), false);
});

test("paper size and non-zero browser margins block an unsafe print stylesheet", () => {
  const css = validPrintCss
    .replace("A4 portrait", "A5 portrait")
    .replace("margin: 0;", "margin: 5mm;");
  const warnings = analyzeInvoicePrintStyles({ available: true, cssText: css }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.ok(warnings.some(issue => issue.id === "invoice-print-paper-size-mismatch" && issue.severity === "error"));
  assert.ok(warnings.some(issue => issue.id === "invoice-print-page-margin-mismatch" && issue.severity === "error"));
});

test("missing page separation is reported without requiring an irrelevant final-page reset", () => {
  const css = validPrintCss
    .replace("break-after: page; page-break-after: always;", "margin: 0;")
    .replace("break-after: auto; page-break-after: auto;", "margin: 0;");
  const warnings = analyzeInvoicePrintStyles({ available: true, cssText: css }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.ok(warnings.some(issue => issue.id === "invoice-print-page-break-missing"));
  assert.equal(warnings.some(issue => issue.id === "invoice-print-final-page-break-missing"),false,
    "a missing separator is already reported; do not add a second warning about cancelling a break that is not used");
});

test("invalid compound page-break values cannot satisfy print separation validation", () => {
  const invalidAfter = validPrintCss.replace(
    "break-after: page; page-break-after: always;",
    "break-after: page invalid-value; page-break-after: always invalid-value;"
  );
  const invalidAfterWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: invalidAfter },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(invalidAfterWarnings.some(issue => issue.id === "invoice-print-page-break-missing"),
    "a forced keyword followed by an invalid token is an invalid declaration");

  const invalidBefore = validPrintCss
    .replace("break-after: page; page-break-after: always;", "margin: 0;")
    .replace(".design-sheet.is-last-page { break-after: auto; page-break-after: auto; }",
      ".design-sheet.is-last-page { margin: 0; }")
    .replace(".design-sheet { margin: 0;", ".design-sheet { margin: 0; break-before: page invalid-value;");
  const invalidBeforeWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: invalidBefore },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(invalidBeforeWarnings.some(issue => issue.id === "invoice-print-page-break-missing"),
    "invalid break-before declarations must not be treated as page separators");
});

test("modern and legacy page-break properties validate only their supported forced values", () => {
  const invalidLegacy = validPrintCss
    .replace("break-after: page; page-break-after: always;", "page-break-before: all;")
    .replace("break-after: auto; page-break-after: auto;", "margin: 0;");
  const legacyWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: invalidLegacy },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(legacyWarnings.some(issue => issue.id === "invoice-print-page-break-missing"),
    "the modern 'all' keyword is not a valid legacy page-break-* value");

  const modernAll = validPrintCss
    .replace("break-after: page; page-break-after: always;", "break-before: all;")
    .replace("break-after: auto; page-break-after: auto;", "margin: 0;");
  const modernWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: modernAll },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(modernWarnings.some(issue => issue.id === "invoice-print-page-break-missing"), false,
    "the modern 'all' keyword must remain supported");
});

test("forced break-after requires an explicit final-page reset",()=>{
  const css=validPrintCss.replace(
    ".design-sheet.is-last-page { break-after: auto; page-break-after: auto; }",
    ".design-sheet.is-last-page { margin: 0; }"
  );
  const warnings=analyzeInvoicePrintStyles({available:true,cssText:css},{
    pageSize:"A4",orientation:"portrait"
  });
  assert.equal(warnings.some(issue=>issue.id==="invoice-print-page-break-missing"),false);
  assert.ok(warnings.some(issue=>issue.id==="invoice-print-final-page-break-missing"));
});

test("pure break-before page rules separate sheets without requiring a trailing break reset",()=>{
  const css=validPrintCss
    .replace(".design-sheet { margin: 0; break-after: page; page-break-after: always; }",
      ".design-sheet { margin: 0; }\n    .design-sheet + .design-sheet { break-before: page; }")
    .replace(".design-sheet.is-last-page { break-after: auto; page-break-after: auto; }",
      ".design-sheet.is-last-page { margin: 0; }");
  const warnings=analyzeInvoicePrintStyles({available:true,cssText:css},{
    pageSize:"A4",orientation:"portrait"
  });
  assert.equal(warnings.some(issue=>issue.id==="invoice-print-page-break-missing"),false);
  assert.equal(warnings.some(issue=>issue.id==="invoice-print-final-page-break-missing"),false,
    "break-before separates subsequent sheets and cannot create a trailing blank page");
});

test("print sheet selectors must target the invoice sheet itself, not merely mention its class", () => {
  const decoyCss = validPrintCss
    .replace(".design-sheet { margin: 0; break-after: page; page-break-after: always; }",
      ".not-design-sheet, .design-sheet-wrapper, .design-sheet1, .design-sheet_wrapper, :not(.design-sheet) { margin: 0; break-after: page; }")
    .replace(".design-sheet.is-last-page { break-after: auto; page-break-after: auto; }",
      ".not-design-sheet.is-last-page { break-after: auto; }");
  const warnings = analyzeInvoicePrintStyles(
    { available: true, cssText: decoyCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(warnings.some(issue => issue.id === "invoice-print-page-break-missing"),
    "selectors that do not target .design-sheet must not satisfy page-break validation");
  const decoyGeometry = measureInvoicePrintSheetGeometry({
    available: true,
    cssText: "@media print { .design-sheet-wrapper { width: 200mm; height: 280mm; } }"
  });
  assert.equal(decoyGeometry.base.widthDeclared, false,
    "a similarly named wrapper must not be treated as the invoice sheet");
});

test("descendant invoice-sheet selectors and nested selector lists retain real print geometry", () => {
  const css = `
    @page { size: A4 portrait; margin: 0; }
    @media print {
      .invoice-document .design-sheet:not(.is-last-page) { width: 210mm; height: 297mm; margin: 0; break-after: page; }
      .design-sheet.is-last-page.invoice-final { height: 297mm; break-after: auto; }
      :is(.design-sheet, .other-sheet) { color: black; }
    }
  `;
  const warnings = analyzeInvoicePrintStyles(
    { available: true, cssText: css },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(warnings.some(issue => issue.id === "invoice-print-page-break-missing"), false);
  assert.equal(warnings.some(issue => issue.id === "invoice-print-final-page-break-missing"), false);
  const geometry = measureInvoicePrintSheetGeometry({ available: true, cssText: css });
  assert.equal(geometry.base.widthDeclared, true);
  assert.ok(Math.abs(geometry.base.widthPx - 210 * 96 / 25.4) < 0.01);
  assert.equal(geometry.base.heightDeclared, true);
  assert.equal(geometry.lastPage.heightDeclared, true);
});

test("legacy page-break-before is accepted when it separates invoice sheets", () => {
  const css = validPrintCss
    .replace("break-after: page; page-break-after: always;", "page-break-before: always; break-after: page;")
    .replace("break-after: auto; page-break-after: auto;", "page-break-before: always; break-after: auto;");
  const warnings = analyzeInvoicePrintStyles({ available: true, cssText: css }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(warnings.some(issue => issue.id === "invoice-print-page-break-missing"), false);
});

test("missing @page settings and print media rules are reported", () => {
  const warnings = analyzeInvoicePrintStyles({ available: true, cssText: ".design-sheet { margin: 0; }" }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.ok(warnings.some(issue => issue.id === "invoice-print-page-rule-missing"));
  assert.ok(warnings.some(issue => issue.id === "invoice-print-media-rules-missing"));
});

test("inline and readable stylesheet rules are collected while inaccessible sheets are counted", () => {
  const inlineStyle = { textContent: validPrintCss };
  const externalSheet = {
    ownerNode: { tagName: "LINK" },
    cssRules: [{ cssText: "@media print { .design-sheet { break-after: page; } }" }]
  };
  const inaccessibleSheet = {
    ownerNode: { tagName: "LINK" },
    get cssRules() { throw new Error("cross-origin stylesheet"); }
  };
  const documentRef = {
    documentElement: {},
    querySelectorAll: selector => selector === "style" ? [inlineStyle] : [],
    styleSheets: [externalSheet, inaccessibleSheet]
  };
  const profile = collectInvoicePrintStyles(documentRef);
  assert.equal(profile.available, true);
  assert.equal(profile.styleCount, 2);
  assert.equal(profile.unreadableStyleSheetCount, 1);
  assert.match(profile.cssText, /@page/);
  assert.match(profile.cssText, /break-after: page/);
  assert.ok(analyzeInvoicePrintStyles(profile, { pageSize: "A4", orientation: "portrait" })
    .some(issue => issue.id === "invoice-print-stylesheet-partially-unreadable" && issue.severity === "warning"));
});

test("documents without an inspectable stylesheet context are left to existing page measurements", () => {
  assert.equal(collectInvoicePrintStyles({ querySelectorAll: () => [] }), null);
  assert.deepEqual(analyzeInvoicePrintStyles(null, { pageSize: "A4", orientation: "portrait" }), []);
});

test("the rendered invoice audit includes the print stylesheet used by the actual preview", () => {
  const rect = { left: 0, top: 0, right: 794, bottom: 1123, width: 794, height: 1123 };
  const sheet = {
    clientWidth: 794,
    clientHeight: 1123,
    getBoundingClientRect: () => rect,
    getAttribute: name => name === "data-page-number" ? "1" : null,
    classList: { contains: name => name === "is-last-page" },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const documentFor = cssText => ({
    documentElement: {},
    querySelectorAll: selector => selector === "style"
      ? [{ textContent: cssText }]
      : selector === ".design-sheet" ? [sheet] : [],
    styleSheets: []
  });

  const validMeasurements = measureRenderedInvoiceDocument(documentFor(validPrintCss));
  assert.match(validMeasurements.printStyles.cssText, /@page/);
  const validAudit = analyzeRenderedInvoiceMetrics(validMeasurements, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(validAudit.warnings.some(issue => issue.id.startsWith("invoice-print-")), false);

  const invalidCss = validPrintCss
    .replace("A4 portrait", "A5 portrait")
    .replace("break-after: page; page-break-after: always;", "margin: 0;");
  const invalidAudit = analyzeRenderedInvoiceMetrics(
    measureRenderedInvoiceDocument(documentFor(invalidCss)),
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(invalidAudit.hasErrors, true);
  assert.ok(invalidAudit.warnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"));
  assert.ok(invalidAudit.warnings.some(issue => issue.id === "invoice-print-page-break-missing"));
});


test("print-only page dimensions and scale are measured separately from the screen preview",()=>{
  const geometry=measureInvoicePrintSheetGeometry({
    available:true,
    cssText:`
      @media print {
        .design-sheet { width: 205mm; height: 297mm; transform: scale(.98); }
        .design-sheet.is-last-page { height: 296mm; }
      }
    `
  });
  assert.equal(geometry.available,true);
  assert.equal(geometry.base.widthDeclared,true);
  assert.ok(Math.abs(geometry.base.widthPx-(205*96/25.4))<0.01);
  assert.equal(geometry.base.heightDeclared,true);
  assert.equal(geometry.base.transformNonIdentity,true);
  assert.equal(geometry.lastPage.heightDeclared,true);
  assert.ok(Math.abs(geometry.lastPage.heightPx-(296*96/25.4))<0.01);
});

test("print sheet geometry converts quarter-millimetre dimensions to physical pixels", () => {
  const geometry = measureInvoicePrintSheetGeometry({
    available: true,
    cssText: `
      @media print {
        .design-sheet { width: 840q; height: 1188Q; }
        .design-sheet.is-last-page { height: 1188q; }
      }
    `
  });

  const expectedWidthPx = 210 * 96 / 25.4;
  const expectedHeightPx = 297 * 96 / 25.4;
  assert.ok(Math.abs(geometry.base.widthPx - expectedWidthPx) < 0.01);
  assert.ok(Math.abs(geometry.base.heightPx - expectedHeightPx) < 0.01);
  assert.ok(Math.abs(geometry.lastPage.heightPx - expectedHeightPx) < 0.01);
});

test("the actual print audit blocks print-only dimensions that differ from the measured preview",()=>{
  const cssText=`@page { size: A4 portrait; margin: 0; }
    @media print {
      .design-sheet { width: 205mm; height: 297mm; break-after: page; }
      .design-sheet.is-last-page { break-after: auto; }
    }`;
  const printStyles={available:true,cssText,unreadableStyleSheetCount:0};
  const printSheetGeometry=measureInvoicePrintSheetGeometry(printStyles);
  const result=analyzeRenderedInvoiceMetrics({
    printStyles,printSheetGeometry,
    pages:[{
      pageNumber:1,isLastPage:true,width:794,height:1123,
      blocks:[]
    }]
  },{pageSize:"A4",orientation:"portrait"});
  const issue=result.warnings.find(item=>item.id==="print-preview-dimension-mismatch-1");
  assert.ok(issue);
  assert.equal(issue.severity,"error");
  assert.equal(result.pageLayouts[0].printDimensionsMatch,false);
});


test("print sheet geometry detects individual translate and rotate properties conservatively",()=>{
  const geometry=measureInvoicePrintSheetGeometry({
    available:true,
    cssText:`
      @media print {
        .design-sheet { width: 210mm; height: 297mm; translate: 0 3px; rotate: 0deg; }
        .design-sheet.is-last-page { translate: 0 0; rotate: 2deg; }
      }
    `
  });
  assert.equal(geometry.base.translateDeclared,true);
  assert.equal(geometry.base.translateNonIdentity,true);
  assert.equal(geometry.base.rotateDeclared,true);
  assert.equal(geometry.base.rotateNonIdentity,false);
  assert.equal(geometry.lastPage.translateDeclared,true);
  assert.equal(geometry.lastPage.translateNonIdentity,false);
  assert.equal(geometry.lastPage.rotateDeclared,true);
  assert.equal(geometry.lastPage.rotateNonIdentity,true);
});

test("zero-valued individual transform properties do not create false print warnings",()=>{
  const geometry=measureInvoicePrintSheetGeometry({
    available:true,
    cssText:`
      @media print {
        .design-sheet { translate: 0px 0%; rotate: 0deg; }
      }
    `
  });
  assert.equal(geometry.base.translateNonIdentity,false);
  assert.equal(geometry.base.rotateNonIdentity,false);
});


test("repeated matching @page rules are audited by their effective cascade", () => {
  const css = "@page { size: A4 portrait; margin: 5mm; }\n" +
    "@page { margin: 0; margin-top: 0; margin-right: 0; margin-bottom: 0; margin-left: 0; }\n" +
    "@page :first { margin-top: 3mm; }\n" +
    "@page :first { margin: 0; margin-top: 0; margin-right: 0; margin-bottom: 0; margin-left: 0; }\n" +
    "@media print { .design-sheet { width: 210mm; height: 297mm; margin: 0; break-after: page; } .design-sheet.is-last-page { break-after: auto; } }";
  const warnings = analyzeInvoicePrintStyles({ available: true, cssText: css }, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(warnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"), false);
});

test("repeated @page rules honor !important when resolving effective margins", () => {
  const importantZeroThenNormalNonZero = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0 !important; }\n" +
      "@page { margin: 6mm; }"
  );
  const zeroWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: importantZeroThenNormalNonZero },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(zeroWarnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"), false,
    "a later normal declaration must not override an earlier important zero margin");

  const importantNonZeroThenNormalZero = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 6mm !important; }\n" +
      "@page { margin: 0; }"
  );
  const nonZeroWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: importantNonZeroThenNormalZero },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(nonZeroWarnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"),
    "a later normal zero margin must not hide an earlier important non-zero margin");

  const importantLonghand = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; margin-top: 6mm !important; }\n" +
      "@page { margin-top: 0; }"
  );
  const longhandWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: importantLonghand },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(longhandWarnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"),
    "an important longhand must survive a later normal shorthand-side override");

  const laterImportantZero = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait; margin: 0; margin-top: 6mm !important; }\n" +
      "@page { margin-top: 0 !important; }"
  );
  const laterImportantWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: laterImportantZero },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(laterImportantWarnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"), false,
    "a later important longhand must override an earlier important longhand");
});

test("repeated @page rules honor !important when resolving paper size", () => {
  const importantExpectedThenNormalWrong = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A4 portrait !important; margin: 0; }\n" +
      "@page { size: A5 landscape; }"
  );
  const expectedWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: importantExpectedThenNormalWrong },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(expectedWarnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"), false,
    "a later normal paper-size declaration must not override an earlier important value");

  const importantWrongThenNormalExpected = validPrintCss.replace(
    "@page { size: A4 portrait; margin: 0; }",
    "@page { size: A5 landscape !important; margin: 0; }\n" +
      "@page { size: A4 portrait; }"
  );
  const wrongWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: importantWrongThenNormalExpected },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(wrongWarnings.some(issue => issue.id === "invoice-print-paper-size-mismatch"),
    "a later normal paper-size declaration must not conceal an earlier important mismatch");
});

test("stylesheet collection preserves the cascade order of inline and linked styles", () => {
  const early = { textContent: "@page { size: A4 portrait; margin: 5mm; }" };
  const late = { textContent: "@page { margin: 0; }" };
  const linked = {
    ownerNode: { tagName: "LINK" },
    cssRules: [{ cssText: "@page :first { margin-top: 4mm; }" }]
  };
  const profile = collectInvoicePrintStyles({
    documentElement: {},
    querySelectorAll: selector => selector === "style" ? [early, late] : [],
    styleSheets: [
      { ownerNode: early },
      linked,
      { ownerNode: late }
    ]
  });
  assert.ok(profile.cssText.indexOf("margin: 5mm") < profile.cssText.indexOf("margin-top: 4mm"));
  assert.ok(profile.cssText.indexOf("margin-top: 4mm") < profile.cssText.lastIndexOf("margin: 0"));
  assert.equal(profile.styleCount, 3);
});

function makeSafePageMarginMeasurements(cssText) {
  const printStyles = { available: true, cssText, unreadableStyleSheetCount: 0 };
  return {
    printStyles,
    printSheetGeometry: measureInvoicePrintSheetGeometry(printStyles),
    pages: [{ pageNumber: 1, isLastPage: true, width: 794, height: 1123, blocks: [] }]
  };
}

const safePageMarginCss =
  "@page { size: A4 portrait; margin: 5mm; }\n" +
  "@page :first { margin-top: 2mm; }\n" +
  "@media print {\n" +
  "  .design-sheet { width: 210mm; height: 297mm; margin: 0; break-after: page; }\n" +
  "  .design-sheet.is-last-page { break-after: auto; }\n" +
  "}";

test("layered @page rules block unsafe one-click browser-margin correction", () => {
  const layeredCss = safePageMarginCss.replace(
    "@page { size: A4 portrait; margin: 5mm; }",
    "@layer print-settings { @page { size: A4 portrait; margin: 5mm !important; } }"
  );
  const warnings = analyzeInvoicePrintStyles(
    { available: true, cssText: layeredCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  const unsupported = warnings.find(issue =>
    issue.id === "invoice-print-layered-page-rules-unsupported"
  );
  assert.ok(unsupported);
  assert.equal(unsupported.severity, "error");

  const layeredMeasurements = makeSafePageMarginMeasurements(layeredCss);
  const plan = buildSafeInvoicePageMarginFixPlan(layeredMeasurements, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(plan.safe, false);
  assert.equal(plan.reason, "layered-page-rules-not-supported");

  const unrelatedLayerCss = safePageMarginCss.replace(
    "@media print",
    "@layer theme { .invoice-title { color: #123456; } }\n@media print"
  );
  const unrelatedWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: unrelatedLayerCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(unrelatedWarnings.some(issue =>
    issue.id === "invoice-print-layered-page-rules-unsupported"
  ), false, "unrelated layered styles must not block the page-margin audit");

  const layeredImportCss = "@import url('print-settings.css') layer(print-settings);\n" +
    safePageMarginCss;
  const importWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: layeredImportCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(importWarnings.some(issue =>
    issue.id === "invoice-print-layered-page-rules-unsupported"
  ), "a layered import must be treated as uninspectable page CSS");

  const importedPlan = buildSafeInvoicePageMarginFixPlan(
    makeSafePageMarginMeasurements(layeredImportCss),
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(importedPlan.safe, false);
  assert.equal(importedPlan.reason, "layered-page-rules-not-supported");

  const anonymousLayerImportCss =
    "@import url('print-settings.css') layer;\n" + safePageMarginCss;
  const anonymousImportWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: anonymousLayerImportCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(anonymousImportWarnings.some(issue =>
    issue.id === "invoice-print-layered-page-rules-unsupported"
  ), "an anonymous layered import must also be treated as uninspectable page CSS");
  const anonymousImportPlan = buildSafeInvoicePageMarginFixPlan(
    makeSafePageMarginMeasurements(anonymousLayerImportCss),
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(anonymousImportPlan.safe, false);
  assert.equal(anonymousImportPlan.reason, "layered-page-rules-not-supported");

  const ordinaryImportCss =
    "@import url('shared-print.css');\n" + safePageMarginCss;
  const ordinaryImportWarnings = analyzeInvoicePrintStyles(
    { available: true, cssText: ordinaryImportCss },
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.ok(ordinaryImportWarnings.some(issue =>
    issue.id === "invoice-print-imported-stylesheet-uninspectable"
  ), "ordinary imports must not hide page rules from the print audit");
  const ordinaryImportPlan = buildSafeInvoicePageMarginFixPlan(
    makeSafePageMarginMeasurements(ordinaryImportCss),
    { pageSize: "A4", orientation: "portrait" }
  );
  assert.equal(ordinaryImportPlan.safe, false);
  assert.equal(ordinaryImportPlan.reason, "imported-page-rules-not-inspectable");
});

test("safe browser-margin correction requires measured paper and print-sheet agreement", () => {
  const measurements = makeSafePageMarginMeasurements(safePageMarginCss);
  const plan = buildSafeInvoicePageMarginFixPlan(measurements, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(plan.safe, true);
  assert.deepEqual(plan.pageRulePreludes, ["", ":first"]);

  const commentedRules = makeSafePageMarginMeasurements(
    safePageMarginCss.replace("@page :first", "@page /* selector comment */ :first")
  );
  const commentedPlan = buildSafeInvoicePageMarginFixPlan(commentedRules, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(commentedPlan.safe, true,
    "comments in @page syntax must be normalized before checking a safe preview correction");

  const wrongPaper = buildSafeInvoicePageMarginFixPlan({
    ...measurements,
    pages: [{ pageNumber: 1, isLastPage: true, width: 790, height: 1123, blocks: [] }]
  }, { pageSize: "A4", orientation: "portrait" });
  assert.equal(wrongPaper.safe, false);
  assert.equal(wrongPaper.reason, "preview-does-not-match-paper");

  const subtlyWrongPrintSheet = makeSafePageMarginMeasurements(
    safePageMarginCss.replace("width: 210mm", "width: 209.2mm")
  );
  const subtlyWrongPlan = buildSafeInvoicePageMarginFixPlan(subtlyWrongPrintSheet, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(subtlyWrongPlan.safe, false,
    "a print-only sheet that differs by about 0.8 mm must not receive an automatic margin correction");
  assert.equal(subtlyWrongPlan.reason, "print-sheet-does-not-match-preview");

  const transformed = buildSafeInvoicePageMarginFixPlan({
    ...measurements,
    printSheetGeometry: {
      ...measurements.printSheetGeometry,
      base: { ...measurements.printSheetGeometry.base, transformDeclared: true, transformNonIdentity: true }
    }
  }, { pageSize: "A4", orientation: "portrait" });
  assert.equal(transformed.safe, false);
  assert.equal(transformed.reason, "print-sheet-geometry-is-not-safe");

  const namedPage = makeSafePageMarginMeasurements(safePageMarginCss.replace(
    "@page :first", "@page invoice"
  ));
  const namedPlan = buildSafeInvoicePageMarginFixPlan(namedPage, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(namedPlan.safe, false);
  assert.equal(namedPlan.reason, "unsupported-named-page-rule");
});

test("safe browser-margin correction changes only the open preview and clears its margin warning", () => {
  const importantMarginCss = safePageMarginCss
    .replace("margin: 5mm;", "margin: 5mm !important;")
    .replace("margin-top: 2mm;", "margin-top: 2mm !important;");
  const measurements = makeSafePageMarginMeasurements(importantMarginCss);
  const appended = [];
  const documentRef = {
    head: { appendChild: style => appended.push(style) },
    createElement: tag => ({
      tagName: tag,
      setAttribute(name, value) { this[name] = value; },
      textContent: ""
    }),
    querySelector: () => null
  };
  const result = applySafeInvoicePageMarginFix(documentRef, measurements, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(result.applied, true);
  assert.equal(appended.length, 1);
  assert.match(appended[0].textContent, /@page\s*\{margin:0!important;margin-top:0!important;margin-right:0!important;margin-bottom:0!important;margin-left:0!important;\}/);
  assert.match(appended[0].textContent, /@page :first/);

  const correctedStyles = {
    ...measurements.printStyles,
    cssText: measurements.printStyles.cssText + "\n" + appended[0].textContent
  };
  const warnings = analyzeInvoicePrintStyles(correctedStyles, {
    pageSize: "A4",
    orientation: "portrait"
  });
  assert.equal(warnings.some(issue => issue.id === "invoice-print-page-margin-mismatch"), false);
});


function makeKeepTogetherRow(itemNumber, overrides = {}) {
  const top = 100 + itemNumber * 45;
  const height = 30;
  return {
    itemNumber,
    visible: true,
    geometryAvailable: true,
    layoutGeometryAvailable: true,
    left: 20,
    top,
    right: 760,
    bottom: top + height,
    height,
    renderedFragments: [{
      left: 20, top, right: 760, bottom: top + height,
      width: 740, height
    }],
    renderedFragmentCount: 1,
    cellOverflowAxes: [],
    breakInside: "auto",
    pageBreakInside: "auto",
    ...overrides
  };
}

function makeKeepTogetherMeasurements(rows, pageOverrides = {}) {
  return {
    pages: [{
      pageNumber: 1,
      height: 1123,
      contentAreaHeightPx: 1030,
      blocks: [{
        id: "items",
        type: "items_table",
        visible: true,
        tablePresent: true,
        tableBounds: { left: 10, top: 90, right: 780, bottom: 1120, width: 770, height: 1030 },
        rows
      }],
      ...pageOverrides
    }]
  };
}

test("keep-together action recognizes both missing and split item-row findings",()=>{
  assert.equal(isInvoiceItemRowKeepTogetherIssue({
    id:"item-row-break-2-items-4"
  }),true);
  assert.equal(isInvoiceItemRowKeepTogetherIssue({
    id:"item-row-split-2-items-4"
  }),true);
  assert.equal(isInvoiceItemRowKeepTogetherIssue({
    id:"item-row-table-overflow-2-items-4"
  }),false);
  assert.equal(isInvoiceItemRowKeepTogetherIssue({
    id:"rendered-text-overflow-2-notes"
  }),false);
});

test("first verified keep-together repair finding respects the visible page filter",()=>{
  const plan={rows:[
    {pageNumber:1,blockId:"items",itemNumber:2},
    {pageNumber:2,blockId:"items",itemNumber:3}
  ]};
  const pageTwo={
    id:"item-row-split-2-items-3",pageNumber:2,blockId:"items",itemNumber:3
  };
  const unrelatedPageTwo={
    id:"item-row-split-2-items-4",pageNumber:2,blockId:"items",itemNumber:4
  };
  assert.equal(
    findFirstVerifiedInvoiceItemRowIssue([pageTwo,unrelatedPageTwo],plan),
    pageTwo,
    "a selected page should expose its first verified repair even when another page has an earlier finding"
  );
  assert.equal(
    findFirstVerifiedInvoiceItemRowIssue([unrelatedPageTwo],plan),
    undefined,
    "an unverified visible row must not expose the automatic repair"
  );
});

test("safe item-row keep-together plan includes only fully measured, non-overflowing rows that fit a page", () => {
  const measurements = makeKeepTogetherMeasurements([
    makeKeepTogetherRow(1),
    makeKeepTogetherRow(2, { breakInside: "avoid" }),
    makeKeepTogetherRow(3, { cellOverflowAxes: ["width"] }),
    makeKeepTogetherRow(4, { top: 105, bottom: 1115, height: 1010 }),
    makeKeepTogetherRow(5, { layoutGeometryAvailable: false }),
    makeKeepTogetherRow(6, { breakInside: "avoid-column" }),
    makeKeepTogetherRow(7, {
      height: 70,
      bottom: 100 + 7 * 45 + 70,
      renderedFragmentCount: 2,
      renderedFragments: [
        { left: 20, top: 415, right: 760, bottom: 445, width: 740, height: 30 },
        { left: 20, top: 445, right: 760, bottom: 485, width: 740, height: 40 }
      ]
    })
  ]);
  const plan = buildSafeInvoiceItemRowKeepTogetherFixPlan(measurements);
  assert.equal(plan.safe, true);
  assert.equal(plan.rowCount, 3);
  assert.deepEqual(plan.rows, [
    { pageNumber: 1, blockId: "items", itemNumber: 1 },
    { pageNumber: 1, blockId: "items", itemNumber: 6 },
    { pageNumber: 1, blockId: "items", itemNumber: 7 }
  ]);
});

test("a measured split row can be reinforced when its existing keep-together rule failed",()=>{
  const alreadyProtected=makeKeepTogetherRow(1,{
    height:70,
    bottom:215,
    breakInside:"avoid",
    pageBreakInside:"avoid",
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:145,right:760,bottom:175,width:740,height:30},
      {left:20,top:175,right:760,bottom:215,width:740,height:40}
    ]
  });
  const plan=buildSafeInvoiceItemRowKeepTogetherFixPlan(
    makeKeepTogetherMeasurements([alreadyProtected])
  );
  assert.equal(plan.safe,true,
    "the browser has proved that the current CSS rule failed, so a stronger inline preview-only override may be attempted");
  assert.deepEqual(plan.rows,[
    {pageNumber:1,blockId:"items",itemNumber:1}
  ]);
});

test("preview override strengthens existing normal keep-together rules on a measured split row",()=>{
  const splitRow=makeKeepTogetherRow(1,{
    height:70,bottom:215,
    breakInside:"avoid",pageBreakInside:"avoid",
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:145,right:760,bottom:175,width:740,height:30},
      {left:20,top:175,right:760,bottom:215,width:740,height:40}
    ]
  });
  const measurements=makeKeepTogetherMeasurements([splitRow]);
  const styles=new Map([
    ["break-inside",{value:"avoid",priority:""}],
    ["page-break-inside",{value:"avoid",priority:""}]
  ]);
  const rowElement={
    getAttribute:name=>name==="data-item-number"?"1":null,
    style:{
      setProperty:(name,value,priority)=>styles.set(name,{value,priority}),
      getPropertyValue:name=>styles.get(name)?.value||"",
      getPropertyPriority:name=>styles.get(name)?.priority||"",
      removeProperty:name=>styles.delete(name)
    }
  };
  const tableBlock={
    getAttribute:name=>name==="data-block-id"?"items":null,
    querySelectorAll:selector=>selector===".design-items tbody tr[data-item-number]"?[rowElement]:[]
  };
  const sheet={
    getAttribute:name=>name==="data-page-number"?"1":null,
    querySelectorAll:selector=>selector==='.design-block[data-block-type="items_table"]'?[tableBlock]:[]
  };
  const documentRef={
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[]
  };
  const result=applySafeInvoiceItemRowKeepTogetherFix(documentRef,measurements);
  assert.equal(result.applied,true);
  assert.equal(result.appliedCount,1);
  assert.deepEqual(styles.get("break-inside"),{value:"avoid",priority:"important"});
  assert.deepEqual(styles.get("page-break-inside"),{value:"avoid",priority:"important"});
});

test("safe keep-together plan accepts split rows only when fragments are complete, contained and non-overlapping",()=>{
  const valid=makeKeepTogetherRow(1,{
    height:70,bottom:215,
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:145,right:760,bottom:175,width:740,height:30},
      {left:20,top:175,right:760,bottom:215,width:740,height:40}
    ]
  });
  const outside=makeKeepTogetherRow(2,{
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:190,right:760,bottom:220,width:740,height:30},
      {left:20,top:1080,right:760,bottom:1125,width:740,height:45}
    ]
  });
  const incomplete=makeKeepTogetherRow(3,{renderedFragmentCount:2});
  const mismatched=makeKeepTogetherRow(4,{
    renderedFragmentCount:2,
    renderedFragments:[{
      left:20,top:280,right:760,bottom:310,width:740,height:30
    }]
  });
  const overlapping=makeKeepTogetherRow(5,{
    height:65,bottom:390,
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:325,right:760,bottom:370,width:740,height:45},
      {left:20,top:360,right:760,bottom:390,width:740,height:30}
    ]
  });
  const partial=makeKeepTogetherRow(6,{
    height:70,bottom:440,
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:375,right:760,bottom:415,width:740,height:40},
      {left:20,top:415,right:760,bottom:435,width:740,height:20}
    ]
  });
  const gap=makeKeepTogetherRow(7,{
    height:70,bottom:485,
    renderedFragmentCount:2,
    renderedFragments:[
      {left:20,top:415,right:760,bottom:445,width:740,height:30},
      {left:20,top:455,right:760,bottom:485,width:740,height:30}
    ]
  });
  const narrow=makeKeepTogetherRow(8,{
    height:70,bottom:530,
    renderedFragmentCount:2,
    renderedFragments:[
      {left:30,top:460,right:750,bottom:495,width:720,height:35},
      {left:30,top:495,right:750,bottom:530,width:720,height:35}
    ]
  });
  const plan=buildSafeInvoiceItemRowKeepTogetherFixPlan(
    makeKeepTogetherMeasurements([valid,outside,incomplete,mismatched,overlapping,partial,gap,narrow])
  );
  assert.equal(plan.safe,true);
  assert.deepEqual(plan.rows,[
    {pageNumber:1,blockId:"items",itemNumber:1}
  ]);
});

test("item-row keep-together plan refuses ambiguous page labels and duplicate row numbers", () => {
  const duplicateRows = makeKeepTogetherMeasurements([
    makeKeepTogetherRow(1),
    makeKeepTogetherRow(1)
  ]);
  assert.equal(buildSafeInvoiceItemRowKeepTogetherFixPlan(duplicateRows).safe, false);

  const duplicatePages = {
    pages: [
      duplicateRows.pages[0],
      { ...duplicateRows.pages[0], pageNumber: 1 }
    ]
  };
  const plan = buildSafeInvoiceItemRowKeepTogetherFixPlan(duplicatePages);
  assert.equal(plan.safe, false);
  assert.equal(plan.reason, "page-labels-are-not-unique");
});

test("keep-together preview fix updates only measured item rows and remains outside saved design data", () => {
  const measurements = makeKeepTogetherMeasurements([
    makeKeepTogetherRow(1),
    makeKeepTogetherRow(2)
  ]);
  const styles = [new Map(), new Map()];
  const rowElements = [1, 2].map((itemNumber, index) => ({
    getAttribute: name => name === "data-item-number" ? String(itemNumber) : null,
    style: {
      setProperty: (name, value, priority) => styles[index].set(name, { value, priority }),
      getPropertyValue: name => styles[index].get(name)?.value || "",
      getPropertyPriority: name => styles[index].get(name)?.priority || "",
      removeProperty: name => styles[index].delete(name)
    }
  }));
  const tableBlock = {
    getAttribute: name => name === "data-block-id" ? "items" : null,
    querySelectorAll: selector => selector === ".design-items tbody tr[data-item-number]" ? rowElements : []
  };
  const sheet = {
    getAttribute: name => name === "data-page-number" ? "1" : null,
    querySelectorAll: selector => selector === '.design-block[data-block-type="items_table"]' ? [tableBlock] : []
  };
  const documentRef = {
    querySelectorAll: selector => selector === ".design-sheet" ? [sheet] : []
  };

  const savedRowsBefore = JSON.stringify(measurements);
  const result = applySafeInvoiceItemRowKeepTogetherFix(documentRef, measurements);
  assert.equal(result.applied, true);
  assert.equal(result.appliedCount, 2);
  for (const style of styles) {
    assert.deepEqual(style.get("break-inside"), { value: "avoid", priority: "important" });
    assert.deepEqual(style.get("page-break-inside"), { value: "avoid", priority: "important" });
  }
  assert.equal(JSON.stringify(measurements), savedRowsBefore,
    "the fix must alter only the live preview DOM, never the saved invoice measurements or design");
});

test("keep-together preview fix makes no partial change when a measured row no longer exists", () => {
  const measurements = makeKeepTogetherMeasurements([
    makeKeepTogetherRow(1),
    makeKeepTogetherRow(2)
  ]);
  const appliedStyles = new Map();
  const onlyRow = {
    getAttribute: name => name === "data-item-number" ? "1" : null,
    style: { setProperty: (name, value) => appliedStyles.set(name, value) }
  };
  const tableBlock = {
    getAttribute: name => name === "data-block-id" ? "items" : null,
    querySelectorAll: () => [onlyRow]
  };
  const sheet = {
    getAttribute: name => name === "data-page-number" ? "1" : null,
    querySelectorAll: () => [tableBlock]
  };
  const documentRef = { querySelectorAll: () => [sheet] };

  const result = applySafeInvoiceItemRowKeepTogetherFix(documentRef, measurements);
  assert.equal(result.applied, false);
  assert.equal(result.reason, "measured-row-no-longer-matches-preview");
  assert.equal(appliedStyles.size, 0);
});
