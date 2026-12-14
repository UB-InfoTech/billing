const PAGE_DIMENSIONS_MM = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  Letter: { width: 215.9, height: 279.4 }
};

function stripCssComments(cssText) {
  return String(cssText || "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function collectCssBlocks(cssText, atRulePattern) {
  const source = String(cssText || "");
  const pattern = new RegExp(
    atRulePattern.source,
    atRulePattern.flags.includes("g") ? atRulePattern.flags : atRulePattern.flags + "g"
  );
  const blocks = [];
  while (pattern.exec(source)) {
    const openingBrace = pattern.lastIndex - 1;
    let depth = 0;
    let quote = "";
    let escaped = false;
    let closingBrace = -1;

    for (let index = openingBrace; index < source.length; index += 1) {
      const character = source[index];
      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (character === "\\") {
          escaped = true;
        } else if (character === quote) {
          quote = "";
        }
        continue;
      }
      if (character === "\"" || character === "'") {
        quote = character;
        continue;
      }
      if (character === "{") depth += 1;
      if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          closingBrace = index;
          break;
        }
      }
    }

    if (closingBrace < 0) break;
    blocks.push(source.slice(openingBrace + 1, closingBrace));
    pattern.lastIndex = closingBrace + 1;
  }

  return blocks;
}

function parseDeclarations(ruleBody) {
  const declarations = {};
  String(ruleBody || "").split(";").forEach(entry => {
    const separator = entry.indexOf(":");
    if (separator < 1) return;
    const property = entry.slice(0, separator).trim().toLowerCase();
    const value = entry.slice(separator + 1).replace(/\s*!important\s*$/i, "").trim();
    if (property && value) declarations[property] = value;
  });
  return declarations;
}

function isZeroCssLength(value) {
  const match = String(value || "").trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))(?:([a-z%]+))?$/i);
  if (!match || Number(match[1]) !== 0) return false;
  return !match[2] || ["px", "mm", "cm", "in", "pt", "pc", "%"].includes(match[2].toLowerCase());
}

function arePageMarginsZero(declarations) {
  const shorthand = declarations.margin;
  let sides = [null, null, null, null];

  if (shorthand) {
    const values = shorthand.trim().split(/\s+/);
    if (values.length === 1) sides = [values[0], values[0], values[0], values[0]];
    else if (values.length === 2) sides = [values[0], values[1], values[0], values[1]];
    else if (values.length === 3) sides = [values[0], values[1], values[2], values[1]];
    else if (values.length === 4) sides = values;
    else return false;
  }

  ["margin-top", "margin-right", "margin-bottom", "margin-left"].forEach((key, index) => {
    if (declarations[key] !== undefined) sides[index] = declarations[key];
  });

  return sides.every(value => value !== null && isZeroCssLength(value));
}

function toMillimetres(value, unit) {
  const number = Number(value);
  const factors = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 };
  return Number.isFinite(number) && factors[unit.toLowerCase()]
    ? number * factors[unit.toLowerCase()]
    : null;
}

function matchesExpectedPageSize(value, pageSize, orientation) {
  const expected = PAGE_DIMENSIONS_MM[pageSize];
  if (!expected || !String(value || "").trim()) return false;
  const expectedLandscape = orientation === "landscape";
  const normalized = String(value).trim().toLowerCase().replace(/\s+/g, " ");
  const namedSize = normalized.match(/\b(a4|a5|letter)\b/);

  if (namedSize) {
    const namedOrientation = /\blandscape\b/.test(normalized)
      ? "landscape"
      : "portrait";
    return namedSize[1].toLowerCase() === pageSize.toLowerCase() &&
      namedOrientation === (expectedLandscape ? "landscape" : "portrait");
  }

  const dimensions = Array.from(normalized.matchAll(/([+-]?(?:\d+\.?\d*|\.\d+))\s*(mm|cm|in|pt|pc|px)\b/gi))
    .slice(0, 2)
    .map(match => toMillimetres(match[1], match[2]));
  if (dimensions.length !== 2 || dimensions.some(value => value === null)) return false;

  const expectedWidth = expectedLandscape ? expected.height : expected.width;
  const expectedHeight = expectedLandscape ? expected.width : expected.height;
  return Math.abs(dimensions[0] - expectedWidth) <= 0.5 &&
    Math.abs(dimensions[1] - expectedHeight) <= 0.5;
}

function extractSelectorRules(cssText) {
  const rules = [];
  const pattern = /([^{}@]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(cssText))) {
    const selector = match[1].trim().toLowerCase();
    if (selector) rules.push({ selector, declarations: parseDeclarations(match[2]) });
  }
  return rules;
}

function parseCssLengthPixels(value) {
  const match=String(value||"").trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(mm|cm|in|pt|pc|px)$/i);
  if(!match)return null;
  const millimetres=toMillimetres(match[1],match[2]);
  return millimetres===null?null:millimetres*96/25.4;
}

function createPrintSheetGeometryState() {
  return {
    widthDeclared:false,widthPx:null,widthRaw:null,
    heightDeclared:false,heightPx:null,heightRaw:null,
    transformDeclared:false,transform:null,transformNonIdentity:false,
    translateDeclared:false,translate:null,translateNonIdentity:false,
    rotateDeclared:false,rotate:null,rotateNonIdentity:false,
    scaleDeclared:false,scale:null,scaleNonIdentity:false,
    zoomDeclared:false,zoom:null,zoomNonIdentity:false
  };
}

function isZeroTransformLength(value) {
  const match=String(value||"").trim().match(/^([-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))(?:px|cm|mm|q|in|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|%|deg|grad|rad|turn)?$/iu);
  return Boolean(match)&&Math.abs(Number(match[1]))<0.0000001;
}

function isIdentityTranslate(value) {
  const normalized=String(value||"").trim().toLowerCase();
  if(normalized==="none")return true;
  const parts=normalized.split(/\\s+/u);
  return parts.length>=1&&parts.length<=3&&parts.every(isZeroTransformLength);
}

function isIdentityRotate(value) {
  const normalized=String(value||"").trim().toLowerCase();
  if(normalized==="none")return true;
  const parts=normalized.split(/\\s+/u);
  return isZeroTransformLength(parts[parts.length-1]);
}

function applyPrintSheetGeometryDeclarations(state,declarations) {
  ["width","height"].forEach(property=>{
    if(declarations[property]===undefined)return;
    state[property+"Declared"]=true;
    state[property+"Raw"]=String(declarations[property]);
    state[property+"Px"]=parseCssLengthPixels(declarations[property]);
  });
  if(declarations.transform!==undefined){
    state.transformDeclared=true;
    state.transform=String(declarations.transform);

    state.transformNonIdentity=state.transform.trim().toLowerCase()!=="none";
  }
  if(declarations.translate!==undefined){
    state.translateDeclared=true;
    state.translate=String(declarations.translate);
    state.translateNonIdentity=!isIdentityTranslate(state.translate);
  }
  if(declarations.rotate!==undefined){
    state.rotateDeclared=true;
    state.rotate=String(declarations.rotate);
    state.rotateNonIdentity=!isIdentityRotate(state.rotate);
  }
  if(declarations.scale!==undefined){
    state.scaleDeclared=true;
    state.scale=String(declarations.scale);
    const values=state.scale.trim().toLowerCase().split(/\s+/u);
    state.scaleNonIdentity=values.some(value=>value!=="none"&&Math.abs(Number(value)-1)>0.0001);
  }
  if(declarations.zoom!==undefined){
    state.zoomDeclared=true;
    state.zoom=String(declarations.zoom);
    const normalized=state.zoom.trim().toLowerCase();
    state.zoomNonIdentity=!["normal","1","1.0","1.00","100%"].includes(normalized);
  }
}

export function measureInvoicePrintSheetGeometry(styles) {
  if(!styles||styles.available===false)return null;
  const cssText=stripCssComments(styles.cssText);
  const printBodies=collectCssBlocks(cssText,/@media\s+print\b[^{}]*\{/gi);
  const base=createPrintSheetGeometryState();
  const lastPage=createPrintSheetGeometryState();
  printBodies.flatMap(extractSelectorRules).forEach(rule=>{
    const selectors=String(rule.selector||"").split(",");
    const appliesToSheet=selectors.some(selector=>selector.includes(".design-sheet"));
    if(!appliesToSheet)return;
    const appliesToRegularPage=selectors.some(selector=>
      selector.includes(".design-sheet")&&!selector.includes(".is-last-page")
    );
    const appliesToLastPage=selectors.some(selector=>
      selector.includes(".design-sheet")&&selector.includes(".is-last-page")
    );
    if(appliesToRegularPage)applyPrintSheetGeometryDeclarations(base,rule.declarations);
    if(appliesToLastPage)applyPrintSheetGeometryDeclarations(lastPage,rule.declarations);
  });
  return {available:true,hasPrintRules:printBodies.length>0,base,lastPage};
}

function hasPageBreak(declarations) {
  return String(declarations["break-after"] || "").toLowerCase().split(/\s+/).includes("page") ||
    String(declarations["page-break-after"] || "").toLowerCase() === "always";
}

function hasAutomaticPageBreak(declarations) {
  return String(declarations["break-after"] || "").toLowerCase() === "auto" ||
    String(declarations["page-break-after"] || "").toLowerCase() === "auto";
}

export function collectInvoicePrintStyles(documentRef) {
  if (!documentRef || (!documentRef.documentElement && !documentRef.styleSheets)) return null;

  const cssParts = [];
  const styleNodes = Array.from(documentRef.querySelectorAll?.("style") || []);
  const knownStyleNodes = new Set(styleNodes);
  let unreadableStyleSheetCount = 0;

  styleNodes.forEach(node => {
    const cssText = String(node?.textContent || "");
    if (cssText.trim()) cssParts.push(cssText);
  });

  try {
    Array.from(documentRef.styleSheets || []).forEach(sheet => {
      if (sheet?.ownerNode && knownStyleNodes.has(sheet.ownerNode)) return;
      try {
        const rules = Array.from(sheet?.cssRules || []);
        if (rules.length) cssParts.push(rules.map(rule => rule.cssText || "").join("\n"));
      } catch {
        unreadableStyleSheetCount += 1;
      }
    });
  } catch {
    unreadableStyleSheetCount += 1;
  }

  return {
    available: true,
    cssText: cssParts.join("\n"),
    styleCount: cssParts.length,
    unreadableStyleSheetCount
  };
}

export function analyzeInvoicePrintStyles(styles, expectedPage = {}) {
  if (!styles || styles.available === false) return [];
  const cssText = stripCssComments(styles.cssText);
  const warnings = [];
  const add = (id, title, detail, severity = "error") => {
    warnings.push({ id, severity, title, detail });
  };
  const pageRules = collectCssBlocks(cssText, /@page\b[^{}]*\{/gi);
  const requestedPageSize = String(expectedPage.pageSize || "").trim();
  const requestedOrientation = String(expectedPage.orientation || "portrait").trim().toLowerCase();
  const supportedPageSize = Object.prototype.hasOwnProperty.call(PAGE_DIMENSIONS_MM, requestedPageSize);
  const supportedOrientation = ["portrait", "landscape"].includes(requestedOrientation);

  // Never silently normalize an invalid design setting to A4 portrait during
  // print validation. The geometry fallback is useful for keeping the editor
  // renderable, but it must not make an unsupported selection appear printable.
  if (requestedPageSize && !supportedPageSize) {
    add(
      "invoice-print-unsupported-paper-size",
      "Selected paper size cannot be validated",
      "The selected paper size (“" + requestedPageSize + "”) is not supported. Choose A4, A5 or Letter before printing."
    );
  }
  if (!supportedOrientation) {
    add(
      "invoice-print-unsupported-orientation",
      "Selected page orientation cannot be validated",
      "The selected orientation (“" + requestedOrientation + "”) is not supported. Choose Portrait or Landscape before printing."
    );
  }

  if (!pageRules.length) {
    add(
      "invoice-print-page-rule-missing",
      "Paper settings are missing from the print stylesheet",
      "The actual invoice preview has no readable @page rule. The browser may use a different paper size, orientation or page margin when printing."
    );
  } else {
    const pageDeclarations = pageRules.map(parseDeclarations);
    const pageSize = expectedPage.pageSize;
    const orientation = requestedOrientation;
    if (pageSize && supportedPageSize && supportedOrientation && pageDeclarations.some(declarations =>
      !matchesExpectedPageSize(declarations.size, pageSize, orientation)
    )) {
      add(
        "invoice-print-paper-size-mismatch",
        "Print paper size or orientation does not match",
        "The print stylesheet does not consistently declare " + pageSize + " " + orientation + ". Correct the @page size so the printed paper matches the measured invoice pages."
      );
    }
    if (pageDeclarations.some(declarations => !arePageMarginsZero(declarations))) {
      add(
        "invoice-print-page-margin-mismatch",
        "Browser print margins are not set to zero",
        "The print stylesheet must use zero @page margins because the invoice already includes its own measured design margins. Non-zero browser margins can shift or clip invoice content."
      );
    }
  }

  const printBodies = collectCssBlocks(cssText, /@media\s+print\b[^{}]*\{/gi);
  if (!printBodies.length) {
    add(
      "invoice-print-media-rules-missing",
      "Print-specific page rules are missing",
      "The stylesheet has no readable @media print rules. Page breaks and print-only spacing cannot be verified."
    );
  } else {
    const rules = printBodies.flatMap(extractSelectorRules);
    const sheetRules = rules.filter(rule =>
      rule.selector.split(",").some(selector =>
        selector.includes(".design-sheet") && !selector.includes(".is-last-page")
      )
    );
    if (!sheetRules.some(rule => hasPageBreak(rule.declarations))) {
      add(
        "invoice-print-page-break-missing",
        "Invoice pages may run together when printed",
        "The print stylesheet does not force each invoice sheet to start a separate printed page. Add break-after: page (or page-break-after: always) to .design-sheet."
      );
    }
    if (!sheetRules.some(rule => arePageMarginsZero(rule.declarations))) {
      add(
        "invoice-print-sheet-margin-missing",
        "Invoice sheets have no zero-margin print rule",
        "The print stylesheet must remove screen spacing around each .design-sheet so the physical paper edges match the measured page geometry."
      );
    }
    const finalPageRules = rules.filter(rule =>
      rule.selector.split(",").some(selector => selector.includes(".design-sheet.is-last-page"))
    );
    if (!finalPageRules.some(rule => hasAutomaticPageBreak(rule.declarations))) {
      add(
        "invoice-print-final-page-break-missing",
        "The final invoice page may create a blank page",
        "The print stylesheet must cancel the page break after .design-sheet.is-last-page so printing ends after the final invoice sheet."
      );
    }
  }

  if (Number(styles.unreadableStyleSheetCount) > 0) {
    add(
      "invoice-print-stylesheet-partially-unreadable",
      "Some print styles could not be checked",
      "One or more linked stylesheets could not be inspected by the browser. The invoice's inline print rules were checked, but external styles may still affect the printed result.",
      "warning"
    );
  }

  return warnings;
}
