export function buildInvoicePageNavigation(pageLayouts = [], warnings = []) {
  const pages = Array.isArray(pageLayouts) ? pageLayouts : [];
  const issues = Array.isArray(warnings) ? warnings : [];

  return pages.map((page, index) => {
    const pageNumber = Number(page?.pageNumber) > 0 ? Number(page.pageNumber) : index + 1;
    const pageIssues = issues.filter(issue => {
      const issuePage = Number(issue?.pageNumber);
      if (Number.isInteger(issuePage) && issuePage > 0) return issuePage === pageNumber;
      return Array.isArray(issue?.affectedPages) &&
        issue.affectedPages.some(affectedPage => Number(affectedPage) === pageNumber);
    });
    const errorCount = pageIssues.filter(issue => issue?.severity === "error").length;
    const warningCount = pageIssues.length - errorCount;

    const itemCapacityMm = page?.itemCapacityMm === null || page?.itemCapacityMm === undefined
      ? null : Number(page.itemCapacityMm);
    const renderedItemHeightMm = page?.renderedItemHeightMm === null || page?.renderedItemHeightMm === undefined
      ? null : Number(page.renderedItemHeightMm);
    const itemSpaceUsedPercent = page?.itemSpaceUsedPercent === null || page?.itemSpaceUsedPercent === undefined
      ? null : Number(page.itemSpaceUsedPercent);
    const firstItemNumber = Number(page?.firstItemNumber);
    const lastItemNumber = Number(page?.lastItemNumber);
    const hasItemRange = Number.isInteger(firstItemNumber) && firstItemNumber > 0 &&
      Number.isInteger(lastItemNumber) && lastItemNumber >= firstItemNumber;
    const itemRangeLabel = hasItemRange
      ? firstItemNumber === lastItemNumber
        ? "Item " + firstItemNumber
        : "Items " + firstItemNumber + "–" + lastItemNumber
      : null;

    return {
      pageNumber,
      itemCount: Math.max(0, Number(page?.itemCount) || 0),
      ...(hasItemRange ? { firstItemNumber, lastItemNumber, itemRangeLabel } : {}),
      closingOnly: Boolean(page?.closingOnly),
      expandedTableForItem: Boolean(page?.expandedTableForItem),
      reservedClosingSpaceMm: Math.max(0, Number(page?.reservedClosingSpaceMm) || 0),
      itemCapacityMm: Number.isFinite(itemCapacityMm) ? itemCapacityMm : null,
      renderedItemHeightMm: Number.isFinite(renderedItemHeightMm) ? renderedItemHeightMm : null,
      itemSpaceUsedPercent: Number.isFinite(itemSpaceUsedPercent) ? itemSpaceUsedPercent : null,
      ...(page?.pageNumberLabelChecked===true?{
        pageNumberLabelChecked:true,
        pageNumberLabelCorrect:page.pageNumberLabelCorrect===true,
        pageNumberLabelText:String(page.pageNumberLabelText||"")
      }:{}),
      ...(page?.pageNumberBadgePositionChecked===true?{
        pageNumberBadgePositionChecked:true,
        pageNumberBadgePositionSafe:page.pageNumberBadgePositionSafe===true
      }:{}),
      ...(page?.continuationCaptionChecked===true?{
        continuationCaptionChecked:true,
        continuationCaptionCorrect:page.continuationCaptionCorrect===true
      }:{}),
      errorCount,
      warningCount,
      issueCount: pageIssues.length
    };
  });
}

/**
 * Filters findings to a chosen page without hiding invoice-wide findings.
 * Issues affecting more than one page remain visible on each affected page.
 */
export function filterInvoicePreviewWarnings(warnings = [], pageNumber = null) {
  const issues = Array.isArray(warnings) ? warnings : [];
  const selectedPage = Number(pageNumber);
  if (!Number.isInteger(selectedPage) || selectedPage < 1) return issues.slice();

  return issues.filter(issue => {
    const affectedPages = Array.isArray(issue?.affectedPages)
      ? issue.affectedPages.map(Number).filter(number => Number.isInteger(number) && number > 0)
      : [];
    const issuePage = Number(issue?.pageNumber);
    if (Number.isInteger(issuePage) && issuePage > 0) return issuePage === selectedPage;
    if (affectedPages.length) return affectedPages.includes(selectedPage);
    return true;
  });
}

// Page-navigation emphasis is for on-screen review only. It must never alter
// the invoice's print output when a user prints from the open preview.
export const INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS =
  "@media screen{.design-sheet.invoice-preview-page-highlight{outline:3px solid #2876c7!important;outline-offset:3px!important}}";
