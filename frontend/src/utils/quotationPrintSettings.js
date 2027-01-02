const PAGE_DIMENSIONS = Object.freeze({
  A4: Object.freeze({ portrait: Object.freeze({ widthMm: 210, heightMm: 297 }), landscape: Object.freeze({ widthMm: 297, heightMm: 210 }) }),
  A5: Object.freeze({ portrait: Object.freeze({ widthMm: 148, heightMm: 210 }), landscape: Object.freeze({ widthMm: 210, heightMm: 148 }) })
});

function getQuotationPrintPageSetup(pageSize, orientation) {
  const requestedPageSize = String(pageSize || "").toUpperCase();
  const safePageSize = Object.prototype.hasOwnProperty.call(PAGE_DIMENSIONS, requestedPageSize)
    ? requestedPageSize
    : "A4";
  const safeOrientation = orientation === "landscape" ? "landscape" : "portrait";
  const dimensions = PAGE_DIMENSIONS[safePageSize][safeOrientation];
  const className = "quotation-print-" + safePageSize.toLowerCase() + "-" + safeOrientation;
  const pageName = "quotationDocument";

  return Object.freeze({
    pageSize: safePageSize,
    orientation: safeOrientation,
    widthMm: dimensions.widthMm,
    heightMm: dimensions.heightMm,
    className,
    pageName,
    pageRule: "@page " + pageName + " { size: " + safePageSize + " " + safeOrientation + "; margin: 0; }\n" +
      ".quotation-print-document." + className + " { page: " + pageName + "; }"
  });
}

export { getQuotationPrintPageSetup };
