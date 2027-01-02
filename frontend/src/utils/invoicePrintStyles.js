const PAGE_DIMENSIONS_MM = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  Letter: { width: 215.9, height: 279.4 }
};

function stripCssComments(cssText) {
  return String(cssText || "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function collectCssAtRules(cssText, atRulePattern) {
  const source = String(cssText || "");
  const pattern = new RegExp(
    atRulePattern.source,
    atRulePattern.flags.includes("g") ? atRulePattern.flags : atRulePattern.flags + "g"
  );
  const rules = [];
  let match;
  while ((match = pattern.exec(source))) {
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
    rules.push({
      prelude: source.slice(match.index, openingBrace).trim(),
      body: source.slice(openingBrace + 1, closingBrace)
    });
    pattern.lastIndex = closingBrace + 1;
  }

  return rules;
}

function isPrintMediaPrelude(prelude) {
  const source = String(prelude || "").replace(/^@media\b/i, "").trim();
  if (!source) return false;
  const queries = [];
  let depth = 0;
  let quote = "";
  let escaped = false;
  let current = "";
  for (const character of source) {
    if (quote) {
      current += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") depth = Math.max(0, depth - 1);
    if (character === "," && depth === 0) {
      queries.push(current.trim());
      current = "";
    } else current += character;
  }
  if (current.trim()) queries.push(current.trim());

  return queries.some(query => {
    const normalized = query.trim();
    if (!normalized) return false;
    const modifierMatch = normalized.match(/^(only|not)\s+/i);
    const modifier = String(modifierMatch?.[1] || "").toLowerCase();
    const condition = modifierMatch
      ? normalized.slice(modifierMatch[0].length).trim()
      : normalized;
    const mediaTypeMatch = condition.match(/^([a-z-]+)(?=\s|$)/i);

    if (!mediaTypeMatch) {
      // A query without a type defaults to all media types. Its feature
      // condition may match print, but only requires an explicit media type.
      // Treat it as print-applicable until device feature values are known.
      return modifier !== "only" && /[()]/.test(condition);
    }

    const mediaType = mediaTypeMatch[1].toLowerCase();
    if (mediaType === "print" || mediaType === "all") return modifier !== "not";
    if (mediaType === "screen" || mediaType === "speech") return modifier === "not";

    // Negating a non-print media type can match print. Unknown positive types
    // do not establish that the rule applies to a physical print device.
    return modifier === "not";
  });
}

function collectPrintMediaBlocks(cssText) {
  return collectCssAtRules(
    stripCssComments(cssText),
    /@media\b[^{}]*\{/gi
  ).filter(rule => isPrintMediaPrelude(rule.prelude)).map(rule => rule.body);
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
  return !match[2] || ["px", "mm", "cm", "in", "pt", "pc", "q", "%"].includes(match[2].toLowerCase());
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

const PAGE_MARGIN_PROPERTIES = new Set([
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left"
]);

function getPageDeclarationRecords(ruleBody) {
  return String(ruleBody || "").split(";").flatMap(entry => {
    const separator = entry.indexOf(":");
    if (separator < 1) return [];
    const property = entry.slice(0, separator).trim().toLowerCase();
    if (!property) return [];
    const rawValue = entry.slice(separator + 1).trim();
    const important = /\s*!important\s*$/i.test(rawValue);
    const value = rawValue.replace(/\s*!important\s*$/i, "").trim();
    return value ? [{ property, value, important }] : [];
  });
}

// @page declarations follow the CSS cascade too. Keep !important priority
// while folding repeated rules with the same selector, rather than allowing
// a later normal declaration to replace an earlier important one.
function hasLayeredInvoicePageRules(cssText) {
  const normalizedCssText = stripCssComments(cssText);
  const explicitLayerPageRules = collectCssAtRules(
    normalizedCssText, /@layer\b[^{}]*\{/gi
  ).some(layerRule =>
    collectCssAtRules(layerRule.body, /@page\b[^{}]*\{/gi).length > 0
  );
  // CSSImportRule text does not expose the imported stylesheet's nested rules
  // in every browser. A layered import may carry @page rules we cannot inspect.
  const layeredPageImport = /@import\b[^;]*\blayer(?:\s*\(|\s*;)/iu.test(normalizedCssText);
  return explicitLayerPageRules || layeredPageImport;
}

function hasUninspectableInvoiceStyleImports(cssText) {
  return /@import\b/iu.test(stripCssComments(cssText));
}

function collectEffectivePageRuleDeclarations(cssText) {
  const normalizedCssText = stripCssComments(cssText);
  const pageRulesByPrelude = new Map();
  collectCssAtRules(normalizedCssText, /@page\b[^{}]*\{/gi).forEach(rule => {
    const prelude = String(rule.prelude || "").replace(/^@page\b/i, "").trim();
    const current = pageRulesByPrelude.get(prelude) || {
      prelude,
      declarations: {},
      declarationPriorities: {},
      marginDeclarations: []
    };
    getPageDeclarationRecords(rule.body).forEach(declaration => {
      const hasExisting = Object.prototype.hasOwnProperty.call(
        current.declarations, declaration.property
      );
      const existingImportant = current.declarationPriorities[declaration.property] === true;
      if (!hasExisting || declaration.important || !existingImportant) {
        current.declarations[declaration.property] = declaration.value;
        current.declarationPriorities[declaration.property] = declaration.important;
      }
      if (PAGE_MARGIN_PROPERTIES.has(declaration.property)) {
        current.marginDeclarations.push(declaration);
      }
    });
    pageRulesByPrelude.set(prelude, current);
  });
  return Array.from(pageRulesByPrelude.values());
}

function arePageRuleMarginsZero(entries, requireAllSides) {
  const sides = { top: null, right: null, bottom: null, left: null };
  const apply = (side, value, important) => {
    const current = sides[side];
    if (!current || important || current.important !== true) {
      sides[side] = { value, important: important === true };
    }
  };

  for (const entry of Array.isArray(entries) ? entries : []) {
    const value = String(entry?.value || "").trim();
    const important = entry?.important === true;
    if (entry?.property === "margin") {
      const values = value.split(/\s+/u);
      if (values.length < 1 || values.length > 4) return false;
      const [top, right = top, bottom = top, left = right] = values;
      apply("top", top, important);
      apply("right", right, important);
      apply("bottom", bottom, important);
      apply("left", left, important);
    } else if (entry?.property === "margin-top") apply("top", value, important);
    else if (entry?.property === "margin-right") apply("right", value, important);
    else if (entry?.property === "margin-bottom") apply("bottom", value, important);
    else if (entry?.property === "margin-left") apply("left", value, important);
  }

  const values = Object.values(sides);
  if (requireAllSides && values.some(value => value === null)) return false;
  const declaredValues = values.filter(value => value !== null);
  return declaredValues.length > 0 &&
    declaredValues.every(entry => isZeroCssLength(entry.value));
}

function isSupportedPageMarginPrelude(prelude) {
  const normalized = String(prelude || "").replace(/\s+/gu, "").toLowerCase();
  if (!normalized) return true;
  return /^:(?:(?:first|left|right|blank))(?::(?:first|left|right|blank))*$/u.test(normalized);
}

export function buildSafeInvoicePageMarginFixPlan(measurements = {}, expectedPage = {}) {
  const pages = Array.isArray(measurements.pages) ? measurements.pages : [];
  const pageSize = String(expectedPage.pageSize || "").trim();
  const orientation = String(expectedPage.orientation || "portrait").trim().toLowerCase();
  const paper = PAGE_DIMENSIONS_MM[pageSize];
  const styles = measurements.printStyles;
  const geometry = measurements.printSheetGeometry;
  if (!pages.length || !paper || !["portrait", "landscape"].includes(orientation) ||
    !styles?.available || Number(styles.unreadableStyleSheetCount) > 0 ||
    !geometry?.hasPrintRules || !geometry?.base) {
    return { safe: false, reason: "missing-or-unreadable-measurements" };
  }

  const expectedWidthPx = (orientation === "landscape" ? paper.height : paper.width) * 96 / 25.4;
  const expectedHeightPx = (orientation === "landscape" ? paper.width : paper.height) * 96 / 25.4;
  const matches = (actual, expected) => {
    const value = Number(actual);
    return Number.isFinite(value) && Math.abs(value - expected) <= Math.max(2, expected * 0.0025);
  };
  if (hasLayeredInvoicePageRules(styles.cssText)) {
    return { safe: false, reason: "layered-page-rules-not-supported" };
  }
  if (hasUninspectableInvoiceStyleImports(styles.cssText)) {
    return { safe: false, reason: "imported-page-rules-not-inspectable" };
  }
  const pageRules = collectEffectivePageRuleDeclarations(styles.cssText);
  if (!pageRules.length || !pageRules.some(rule => !rule.prelude)) {
    return { safe: false, reason: "global-page-rule-missing" };
  }
  if (pageRules.some(rule => !isSupportedPageMarginPrelude(rule.prelude))) {
    return { safe: false, reason: "unsupported-named-page-rule" };
  }
  const globalRule = pageRules.find(rule => !rule.prelude);
  if (!matchesExpectedPageSize(globalRule?.declarations?.size, pageSize, orientation) ||
    pageRules.some(rule => rule.declarations.size &&
      !matchesExpectedPageSize(rule.declarations.size, pageSize, orientation))) {
    return { safe: false, reason: "paper-size-is-not-already-correct" };
  }
  const otherPrintErrors = analyzeInvoicePrintStyles(styles, { pageSize, orientation })
    .filter(issue => issue.severity === "error" && issue.id !== "invoice-print-page-margin-mismatch");
  if (otherPrintErrors.length) return { safe: false, reason: "other-print-errors-need-review" };

  const dimensionsMatch = pages.every(page =>
    matches(page?.width, expectedWidthPx) && matches(page?.height, expectedHeightPx)
  );
  if (!dimensionsMatch) return { safe: false, reason: "preview-does-not-match-paper" };

  const base = geometry.base || {};
  const last = geometry.lastPage || {};
  const transformProperties = ["transform", "translate", "rotate", "scale", "zoom"];
  for (const page of pages) {
    const isLastPage = page?.isLastPage === true;
    const effective = { ...base };
    if (isLastPage) {
      ["width", "height", ...transformProperties].forEach(key => {
        if (last[key + "Declared"] !== true) return;
        effective[key + "Declared"] = true;
        if (key === "width" || key === "height") effective[key + "Px"] = last[key + "Px"];
        else effective[key + "NonIdentity"] = last[key + "NonIdentity"];
      });
    }
    if (!effective.widthDeclared || !effective.heightDeclared ||
      transformProperties.some(key => effective[key + "Declared"] && effective[key + "NonIdentity"] === true)) {
      return { safe: false, reason: "print-sheet-geometry-is-not-safe" };
    }
    if (!matches(effective.widthPx, page.width) || !matches(effective.heightPx, page.height)) {
      return { safe: false, reason: "print-sheet-does-not-match-preview" };
    }
  }

  const pageRulePreludes = [...new Set(pageRules.map(rule => rule.prelude))];
  return {
    safe: true,
    pageSize,
    orientation,
    pageCount: pages.length,
    pageRulePreludes
  };
}

export function applySafeInvoicePageMarginFix(documentRef, measurements = {}, expectedPage = {}) {
  const plan = buildSafeInvoicePageMarginFixPlan(measurements, expectedPage);
  if (!plan.safe) return { ...plan, applied: false };
  if (!documentRef?.head || typeof documentRef.createElement !== "function") {
    return { safe: false, applied: false, reason: "preview-document-unavailable" };
  }
  let style = documentRef.querySelector?.('style[data-invoice-safe-page-margin-fix="true"]') || null;
  if (!style) {
    style = documentRef.createElement("style");
    style.setAttribute("data-invoice-safe-page-margin-fix", "true");
    documentRef.head.appendChild(style);
  }
  const zeroMargins = "margin:0!important;margin-top:0!important;margin-right:0!important;margin-bottom:0!important;margin-left:0!important;";
  style.textContent = plan.pageRulePreludes.map(prelude =>
    "@page" + (prelude ? " " + prelude : "") + "{" + zeroMargins + "}"
  ).join("\n");
  return { ...plan, applied: true };
}


export function isInvoiceItemRowKeepTogetherIssue(issue = {}) {
  const id = String(issue?.id || "");
  return id.startsWith("item-row-break-") || id.startsWith("item-row-split-");
}

export function findFirstVerifiedInvoiceItemRowIssue(issues = [], plan = {}) {
  const warnings=Array.isArray(issues)?issues:[];
  const targets=Array.isArray(plan?.rows)?plan.rows:[];
  return warnings.find(issue=>
    isInvoiceItemRowKeepTogetherIssue(issue)&&
    targets.some(target=>
      Number(target.pageNumber)===Number(issue.pageNumber)&&
      target.blockId===issue.blockId&&
      Number(target.itemNumber)===Number(issue.itemNumber)
    )
  );
}

function hasInvoiceKeepTogetherRule(row) {
  return [row?.breakInside, row?.pageBreakInside].some(value =>
    ["avoid", "avoid-page"].includes(String(value || "").trim().toLowerCase())
  );
}

export function buildSafeInvoiceItemRowKeepTogetherFixPlan(measurements = {}) {
  const pages = Array.isArray(measurements.pages) ? measurements.pages : [];
  if (!pages.length) return { safe: false, reason: "missing-page-measurements" };

  const pageNumbers = pages.map((page, index) =>
    Number(page?.pageNumber) || index + 1
  );
  if (pageNumbers.some(number => !Number.isInteger(number) || number < 1) ||
    new Set(pageNumbers).size !== pageNumbers.length) {
    return { safe: false, reason: "page-labels-are-not-unique" };
  }

  const rows = [];
  const seen = new Set();
  pages.forEach((page, pageIndex) => {
    const pageNumber = pageNumbers[pageIndex];
    const contentHeight = Number(page?.contentAreaHeightPx);
    const pageHeight = Number(page?.height);
    const availableHeight = Number.isFinite(contentHeight) && contentHeight > 0
      ? contentHeight
      : pageHeight;
    if (!Number.isFinite(availableHeight) || availableHeight <= 24) return;

    (Array.isArray(page?.blocks) ? page.blocks : []).forEach(block => {
      if (block?.type !== "items_table" || block.visible !== true ||
        block.tablePresent !== true || !String(block.id || "").trim() ||
        !Array.isArray(block.rows)) return;

      const tableBounds = block.tableBounds || {};
      const tableEdges = ["left", "top", "right", "bottom"].map(key =>
        Number(tableBounds[key])
      );
      if (!tableEdges.every(Number.isFinite) ||
        tableEdges[2] <= tableEdges[0] || tableEdges[3] <= tableEdges[1]) return;

      block.rows.forEach(row => {
        const itemNumber = Number(row?.itemNumber);
        const rowHeight = Number(row?.height);
        const rowEdges = ["left", "top", "right", "bottom"].map(key =>
          Number(row?.[key])
        );
        if (!Number.isInteger(itemNumber) || itemNumber < 1 ||
          row.visible !== true || row.geometryAvailable !== true ||
          row.layoutGeometryAvailable !== true ||
          !Number.isFinite(rowHeight) || rowHeight <= 0 ||
          rowHeight >= availableHeight - 24 ||
          !Number.isInteger(Number(row.renderedFragmentCount)) ||
          Number(row.renderedFragmentCount) < 1 ||
          !Array.isArray(row.cellOverflowAxes) || row.cellOverflowAxes.length ||
          (hasInvoiceKeepTogetherRule(row) && Number(row.renderedFragmentCount) === 1) ||
          !rowEdges.every(Number.isFinite)) return;

        const [left, top, right, bottom] = rowEdges;
        const [tableLeft, tableTop, tableRight, tableBottom] = tableEdges;
        if (left < tableLeft - 2 || top < tableTop - 2 ||
          right > tableRight + 2 || bottom > tableBottom + 2 ||
          bottom - top > rowHeight + 2) return;

        const fragments = row.renderedFragments;
        if (!Array.isArray(fragments) ||
          fragments.length !== Number(row.renderedFragmentCount)) return;
        const fragmentBoxes = fragments.map(fragment => ({
          left: Number(fragment?.left),
          top: Number(fragment?.top),
          right: Number(fragment?.right),
          bottom: Number(fragment?.bottom)
        }));
        const fragmentsAreContained = fragmentBoxes.every(fragment => {
          const edges = [fragment.left,fragment.top,fragment.right,fragment.bottom];
          if (!edges.every(Number.isFinite)) return false;
          return fragment.right > fragment.left && fragment.bottom > fragment.top &&
            fragment.left >= Math.max(left, tableLeft) - 2 &&
            fragment.top >= Math.max(top, tableTop) - 2 &&
            fragment.right <= Math.min(right, tableRight) + 2 &&
            fragment.bottom <= Math.min(bottom, tableBottom) + 2;
        });
        const orderedFragments=fragmentBoxes.slice().sort((a,b)=>a.top-b.top);
        const fragmentsCoverRow=orderedFragments.length>0&&
          orderedFragments[0].top>=top-2&&orderedFragments[0].top<=top+2&&
          orderedFragments[orderedFragments.length-1].bottom>=bottom-2&&
          orderedFragments[orderedFragments.length-1].bottom<=bottom+2&&
          orderedFragments.every((fragment,index)=>{
            if(fragment.left>left+2||fragment.right<right-2)return false;
            if(index===0)return true;
            return Math.abs(fragment.top-orderedFragments[index-1].bottom)<=2;
          });
        const fragmentsDoNotOverlap = fragmentBoxes.every((fragment,index) =>
          fragmentBoxes.slice(0,index).every(previous => {
            const overlapWidth=Math.min(fragment.right,previous.right)-
              Math.max(fragment.left,previous.left);
            const overlapHeight=Math.min(fragment.bottom,previous.bottom)-
              Math.max(fragment.top,previous.top);
            return overlapWidth<=2||overlapHeight<=2;
          })
        );
        if (!fragmentsAreContained || !fragmentsCoverRow || !fragmentsDoNotOverlap) return;

        const duplicateItemNumber = block.rows.filter(item =>
          Number(item?.itemNumber) === itemNumber
        ).length !== 1;
        if (duplicateItemNumber) return;

        const key = pageNumber + ":" + block.id + ":" + itemNumber;
        if (seen.has(key)) return;
        seen.add(key);
        rows.push({ pageNumber, blockId: String(block.id), itemNumber });
      });
    });
  });

  if (!rows.length) {
    return { safe: false, reason: "no-verified-safe-item-rows" };
  }
  return { safe: true, pageCount: pages.length, rowCount: rows.length, rows };
}

function findMeasuredInvoiceItemRow(documentRef, target) {
  const sheets = Array.from(documentRef?.querySelectorAll?.(".design-sheet") || []);
  const matchingSheets = sheets.filter((sheet, index) => {
    const raw = sheet.getAttribute?.("data-page-number");
    const declared = raw === null || raw === undefined || String(raw).trim() === ""
      ? null
      : Number(raw);
    const pageNumber = Number.isInteger(declared) && declared > 0 ? declared : index + 1;
    return pageNumber === target.pageNumber;
  });
  if (matchingSheets.length !== 1) return null;

  const blocks = Array.from(matchingSheets[0].querySelectorAll?.(
    '.design-block[data-block-type="items_table"]'
  ) || []).filter(block =>
    String(block.getAttribute?.("data-block-id") || "") === target.blockId
  );
  if (blocks.length !== 1) return null;

  const rows = Array.from(blocks[0].querySelectorAll?.(
    ".design-items tbody tr[data-item-number]"
  ) || []).filter(row =>
    Number(row.getAttribute?.("data-item-number")) === target.itemNumber
  );
  return rows.length === 1 ? rows[0] : null;
}

export function applySafeInvoiceItemRowKeepTogetherFix(documentRef, measurements = {}) {
  const plan = buildSafeInvoiceItemRowKeepTogetherFixPlan(measurements);
  if (!plan.safe) return { ...plan, applied: false };
  if (typeof documentRef?.querySelectorAll !== "function") {
    return { safe: false, applied: false, reason: "preview-document-unavailable" };
  }

  const elements = plan.rows.map(target => findMeasuredInvoiceItemRow(documentRef, target));
  if (elements.some(element => !element || typeof element.style?.setProperty !== "function")) {
    return { safe: false, applied: false, reason: "measured-row-no-longer-matches-preview" };
  }

  const previousStyles = elements.map(element => ({
    breakInside: element.style.getPropertyValue?.("break-inside") || "",
    breakInsidePriority: element.style.getPropertyPriority?.("break-inside") || "",
    pageBreakInside: element.style.getPropertyValue?.("page-break-inside") || "",
    pageBreakInsidePriority: element.style.getPropertyPriority?.("page-break-inside") || ""
  }));
  try {
    elements.forEach(element => {
      element.style.setProperty("break-inside", "avoid", "important");
      element.style.setProperty("page-break-inside", "avoid", "important");
    });
  } catch {
    elements.forEach((element, index) => {
      const previous = previousStyles[index];
      try {
        if (previous.breakInside) {
          element.style.setProperty("break-inside", previous.breakInside, previous.breakInsidePriority);
        } else {
          element.style.removeProperty?.("break-inside");
        }
        if (previous.pageBreakInside) {
          element.style.setProperty("page-break-inside", previous.pageBreakInside, previous.pageBreakInsidePriority);
        } else {
          element.style.removeProperty?.("page-break-inside");
        }
      } catch {
        // The preview will be reloaded if a browser refuses a rollback.
      }
    });
    return { safe: false, applied: false, reason: "preview-row-style-could-not-be-updated" };
  }

  return { ...plan, applied: true, appliedCount: elements.length };
}

function toMillimetres(value, unit) {
  const number = Number(value);
  const factors = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, q: 0.25 };
  return Number.isFinite(number) && factors[unit.toLowerCase()]
    ? number * factors[unit.toLowerCase()]
    : null;
}

function matchesExpectedPageSize(value, pageSize, orientation) {
  const expected = PAGE_DIMENSIONS_MM[pageSize];
  if (!expected || !String(value || "").trim()) return false;
  const expectedLandscape = orientation === "landscape";
  const tokens = String(value).trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const namedPageSizes = new Set(["a4", "a5", "letter"]);
  const pageSizeTokens = tokens.filter(token => namedPageSizes.has(token));
  const orientationTokens = tokens.filter(token =>
    token === "portrait" || token === "landscape"
  );

  // The descriptor grammar permits one page-size keyword and, optionally,
  // one orientation keyword. Do not accept a matching keyword buried in an
  // otherwise invalid descriptor such as "A4 portrait 20mm".
  if (pageSizeTokens.length || orientationTokens.length) {
    if (pageSizeTokens.length !== 1 ||
      orientationTokens.length > 1 ||
      tokens.length !== pageSizeTokens.length + orientationTokens.length ||
      tokens.some(token =>
        !namedPageSizes.has(token) && token !== "portrait" && token !== "landscape"
      )) {
      return false;
    }
    const namedOrientation = orientationTokens[0] || "portrait";
    return pageSizeTokens[0] === pageSize.toLowerCase() &&
      namedOrientation === (expectedLandscape ? "landscape" : "portrait");
  }

  // The dimension form is exactly two absolute lengths (width then height).
  // Requiring full-token matches avoids silently ignoring extra invalid terms.
  if (tokens.length !== 2) return false;
  const lengthPattern = /^([+-]?(?:\d+\.?\d*|\.\d+))(mm|cm|in|pt|pc|px|q)$/iu;
  const dimensions = tokens.map(token => {
    const match = token.match(lengthPattern);
    return match ? toMillimetres(match[1], match[2]) : null;
  });
  if (dimensions.some(value => value === null)) return false;

  const expectedWidth = expectedLandscape ? expected.height : expected.width;
  const expectedHeight = expectedLandscape ? expected.width : expected.height;
  return Math.abs(dimensions[0] - expectedWidth) <= 0.5 &&
    Math.abs(dimensions[1] - expectedHeight) <= 0.5;
}

function splitTopLevelSelectors(selectorList) {
  const selectors = [];
  let depth = 0;
  let bracketDepth = 0;
  let quote = "";
  let escaped = false;
  let current = "";
  for (const character of String(selectorList || "")) {
    if (quote) {
      current += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") depth = Math.max(0, depth - 1);
    else if (character === "[") bracketDepth += 1;
    else if (character === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if (character === "," && depth === 0 && bracketDepth === 0) {
      if (current.trim()) selectors.push(current.trim());
      current = "";
    } else current += character;
  }
  if (current.trim()) selectors.push(current.trim());
  return selectors;
}

function skipCssFunction(source, openingIndex) {
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = openingIndex; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return source.length;
}

function getSelectorTargetCompound(selector) {
  const source = String(selector || "").trim();
  let start = 0;
  let depth = 0;
  let bracketDepth = 0;
  let quote = "";
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") depth = Math.max(0, depth - 1);
    else if (character === "[") bracketDepth += 1;
    else if (character === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if (depth === 0 && bracketDepth === 0 &&
      (character === ">" || character === "+" || character === "~" || /\s/u.test(character))) {
      start = index + 1;
    }
  }
  return source.slice(start).trim();
}

function stripNonTargetSelectorFunctions(selector) {
  const source = String(selector || "");
  const excludedFunctions = new Set(["not", "has", "nth-child", "nth-last-child", "host-context"]);
  let output = "";
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] !== ":") {
      output += source[index];
      continue;
    }
    const nameMatch = source.slice(index).match(/^:([a-z-]+)\s*\(/i);
    if (!nameMatch) {
      output += source[index];
      continue;
    }
    const name = nameMatch[1].toLowerCase();
    const openingIndex = index + nameMatch[0].lastIndexOf("(");
    if (excludedFunctions.has(name)) {
      index = skipCssFunction(source, openingIndex) - 1;
      continue;
    }
    output += nameMatch[0];
    index += nameMatch[0].length - 1;
  }
  return output;
}

function selectorTargetsInvoiceSheet(selector) {
  const target = getSelectorTargetCompound(selector);
  const searchable = stripNonTargetSelectorFunctions(target);
  return /\.design-sheet(?![a-zA-Z0-9_-])/iu.test(searchable);
}

function selectorTargetsInvoiceLastPage(selector) {
  const target = getSelectorTargetCompound(selector);
  const searchable = stripNonTargetSelectorFunctions(target);
  return /\.design-sheet(?![a-zA-Z0-9_-])/iu.test(searchable) &&
    /\.is-last-page(?![a-zA-Z0-9_-])/iu.test(searchable);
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
  const match=String(value||"").trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(mm|cm|in|pt|pc|px|q)$/i);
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
  const match=String(value||"").trim().match(/^([-+]?(?:\d+(?:\.\d*)?|\.\d+))(?:px|cm|mm|q|in|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|%|deg|grad|rad|turn)?$/iu);
  return Boolean(match)&&Math.abs(Number(match[1]))<0.0000001;
}

function isIdentityTranslate(value) {
  const normalized=String(value||"").trim().toLowerCase();
  if(normalized==="none")return true;
  const parts=normalized.split(/\s+/u);
  return parts.length>=1&&parts.length<=3&&parts.every(isZeroTransformLength);
}

function isIdentityRotate(value) {
  const normalized=String(value||"").trim().toLowerCase();
  if(normalized==="none")return true;
  const parts=normalized.split(/\s+/u);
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
  const printBodies=collectPrintMediaBlocks(cssText);
  const base=createPrintSheetGeometryState();
  const lastPage=createPrintSheetGeometryState();
  printBodies.flatMap(extractSelectorRules).forEach(rule=>{
    const selectors=splitTopLevelSelectors(rule.selector);
    const appliesToSheet=selectors.some(selector=>selectorTargetsInvoiceSheet(selector));
    if(!appliesToSheet)return;
    const appliesToRegularPage=selectors.some(selector=>
      selectorTargetsInvoiceSheet(selector)&&!selectorTargetsInvoiceLastPage(selector)
    );
    const appliesToLastPage=selectors.some(selector=>
      selectorTargetsInvoiceLastPage(selector)
    );
    if(appliesToRegularPage)applyPrintSheetGeometryDeclarations(base,rule.declarations);
    if(appliesToLastPage)applyPrintSheetGeometryDeclarations(lastPage,rule.declarations);
  });
  return {available:true,hasPrintRules:printBodies.length>0,base,lastPage};
}

const MODERN_FORCED_PAGE_BREAK_VALUES = new Set([
  "page", "left", "right", "recto", "verso", "all", "always"
]);
const LEGACY_FORCED_PAGE_BREAK_VALUES = new Set([
  "always", "left", "right", "recto", "verso"
]);

function hasForcedPageBreak(value, legacy = false) {
  // CSS break properties accept one keyword, not a token list. The legacy
  // page-break-* aliases have a narrower value set than break-before/after.
  // Requiring an exact match avoids treating invalid declarations such as
  // "page invalid-value" or "page-break-before: all" as real page breaks.
  const normalized = String(value || "").trim().toLowerCase();
  return (legacy ? LEGACY_FORCED_PAGE_BREAK_VALUES : MODERN_FORCED_PAGE_BREAK_VALUES)
    .has(normalized);
}

function hasForcedPageBreakAfter(declarations) {
  return hasForcedPageBreak(declarations["break-after"]) ||
    hasForcedPageBreak(declarations["page-break-after"], true);
}

function hasPageBreak(declarations) {
  return hasForcedPageBreakAfter(declarations) ||
    hasForcedPageBreak(declarations["break-before"]) ||
    hasForcedPageBreak(declarations["page-break-before"], true);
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
  const seenStyleNodes = new Set();
  let unreadableStyleSheetCount = 0;

  // Preserve stylesheet order. Appended preview-only @page corrections must
  // be audited after the stylesheets they override, not before linked CSS.
  try {
    Array.from(documentRef.styleSheets || []).forEach(sheet => {
      const ownerNode = sheet?.ownerNode;
      if (ownerNode && knownStyleNodes.has(ownerNode)) {
        seenStyleNodes.add(ownerNode);
        const cssText = String(ownerNode.textContent || "");
        if (cssText.trim()) cssParts.push(cssText);
        return;
      }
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

  // Include detached/mock style nodes that are not represented in styleSheets.
  styleNodes.forEach(node => {
    if (seenStyleNodes.has(node)) return;
    const cssText = String(node?.textContent || "");
    if (cssText.trim()) cssParts.push(cssText);
  });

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
  if (hasLayeredInvoicePageRules(cssText)) {
    add(
      "invoice-print-layered-page-rules-unsupported",
      "Layered print-page settings cannot be checked safely",
      "This design places @page settings inside a CSS cascade layer or a layered import. Their priority can differ from the preview-only margin correction. Move the @page rules into an unlayered stylesheet, then reopen the actual print preview."
    );
  } else if (hasUninspectableInvoiceStyleImports(cssText)) {
    add(
      "invoice-print-imported-stylesheet-uninspectable",
      "Imported print settings cannot be checked safely",
      "This design imports another stylesheet. It may contain page-size or browser-margin rules that are not visible in the current preview audit. Inline the imported styles or remove the import, then reopen the actual print preview before applying automatic print corrections."
    );
  }
  const pageRuleRecords = collectCssAtRules(cssText, /@page\b[^{}]*\{/gi);
  const pageRules = pageRuleRecords.map(rule => rule.body);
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
    // Repeated @page rules with the same selector participate in one CSS
    // cascade, including !important priority for page descriptors and margins.
    const pageDeclarations = collectEffectivePageRuleDeclarations(cssText);
    const globalPageDeclarations = pageDeclarations.filter(rule => !rule.prelude);
    const conditionalPageDeclarations = pageDeclarations.filter(rule => Boolean(rule.prelude));
    const hasPageMarginDeclarations = rule => rule.marginDeclarations.length > 0;
    const pageSize = expectedPage.pageSize;
    const orientation = requestedOrientation;
    const declaredPageSizeRules = pageDeclarations
      .filter(rule => String(rule.declarations.size || "").trim());
    const hasGlobalPageSize = globalPageDeclarations.some(rule =>
      String(rule.declarations.size || "").trim()
    );
    if (pageSize && supportedPageSize && supportedOrientation && (
      !hasGlobalPageSize || declaredPageSizeRules.some(rule =>
        !matchesExpectedPageSize(rule.declarations.size, pageSize, orientation)
      )
    )) {
      add(
        "invoice-print-paper-size-mismatch",
        "Print paper size or orientation does not match",
        "The print stylesheet must define the selected " + pageSize + " " + orientation +
          " paper size in its global @page rule. Any page-specific size overrides must match it."
      );
    }

    // page-orientation rotates the page after layout. That rotation can
    // invalidate the editor's measured portrait/landscape geometry even when
    // the @page size descriptor itself matches the selected paper.
    const pageRotationRules = pageDeclarations.filter(rule =>
      ["rotate-left", "rotate-right"].includes(
        String(rule.declarations["page-orientation"] || "").trim().toLowerCase()
      )
    );
    if (pageRotationRules.length) {
      add(
        "invoice-print-page-rotation-unsupported",
        "Print stylesheet rotates the invoice page",
        "A page-specific page-orientation setting rotates the page after layout. This audit cannot safely reconcile that rotation with the selected " +
          String(pageSize || "paper") + " " + String(orientation || "orientation") +
          " layout. Remove the rotation or use page-orientation: upright, then reopen the actual print preview."
      );
    }

    const globalMarginRules = globalPageDeclarations.filter(hasPageMarginDeclarations);
    const conditionalMarginRules = conditionalPageDeclarations.filter(hasPageMarginDeclarations);
    if (!globalMarginRules.length ||
      globalMarginRules.some(rule => !arePageRuleMarginsZero(rule.marginDeclarations, true)) ||
      conditionalMarginRules.some(rule => !arePageRuleMarginsZero(rule.marginDeclarations, false))) {
      add(
        "invoice-print-page-margin-mismatch",
        "Browser print margins are not set to zero",
        "The global @page rule must define zero browser margins, and page-specific rules must not introduce non-zero margins. The invoice already includes its own measured design margins."
      );
    }
  }

  const printBodies = collectPrintMediaBlocks(cssText);
  if (!printBodies.length) {
    add(
      "invoice-print-media-rules-missing",
      "Print-specific page rules are missing",
      "The stylesheet has no readable @media print rules. Page breaks and print-only spacing cannot be verified."
    );
  } else {
    const rules = printBodies.flatMap(extractSelectorRules);
    const sheetRules = rules.filter(rule =>
      splitTopLevelSelectors(rule.selector).some(selector =>
        selectorTargetsInvoiceSheet(selector) && !selectorTargetsInvoiceLastPage(selector)
      )
    );
    if (!sheetRules.some(rule => hasPageBreak(rule.declarations))) {
      add(
        "invoice-print-page-break-missing",
        "Invoice pages may run together when printed",
        "The print stylesheet does not force each invoice sheet to start a separate printed page. Add break-before: page or break-after: page (or the legacy page-break equivalent) to .design-sheet."
      );
    }
    if (!sheetRules.some(rule => arePageMarginsZero(rule.declarations))) {
      add(
        "invoice-print-sheet-margin-missing",
        "Invoice sheets have no zero-margin print rule",
        "The print stylesheet must remove screen spacing around each .design-sheet so the physical paper edges match the measured page geometry."
      );
    }
    // A final-page reset is needed only when the sheet separator uses
    // break-after. A break-before rule cannot leave a trailing blank page.
    const usesForcedBreakAfter=sheetRules.some(rule=>
      hasForcedPageBreakAfter(rule.declarations)
    );
    if(usesForcedBreakAfter){
      const finalPageRules = rules.filter(rule =>
        splitTopLevelSelectors(rule.selector).some(selector => selectorTargetsInvoiceLastPage(selector))
      );
      if (!finalPageRules.some(rule => hasAutomaticPageBreak(rule.declarations))) {
        add(
          "invoice-print-final-page-break-missing",
          "The final invoice page may create a blank page",
          "The print stylesheet uses break-after for invoice sheets, so it must cancel that break on .design-sheet.is-last-page to prevent a trailing blank page."
        );
      }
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
