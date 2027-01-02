const DEFAULT_ASSET_WAIT_TIMEOUT_MS = 4000;
const MAX_ASSET_WAIT_TIMEOUT_MS = 10000;

const CSS_IMAGE_VALUE_PROPERTIES = [
  ["backgroundImage", "background-image"],
  ["content", "content"],
  ["maskImage", "mask-image"],
  ["webkitMaskImage", "-webkit-mask-image"],
  ["borderImageSource", "border-image-source"],
  ["listStyleImage", "list-style-image"],
  ["shapeOutside", "shape-outside"],
  ["maskBorderSource", "mask-border-source"],
  ["webkitMaskBoxImageSource", "-webkit-mask-box-image-source"]
];

function normalizeTimeout(value) {
  const requested = Number(value);
  if (!Number.isFinite(requested)) return DEFAULT_ASSET_WAIT_TIMEOUT_MS;
  return Math.max(0, Math.min(MAX_ASSET_WAIT_TIMEOUT_MS, requested));
}

function isRequiredInvoicePreviewAsset(element) {
  return element?.getAttribute?.("data-invoice-print-required") === "true" ||
    element?.getAttribute?.("data-invoice-background-required") === "true";
}

function collectUnpreparedInvoicePdfBackgroundFrames(documentRef) {
  let frames = [];
  try {
    frames = Array.from(documentRef?.querySelectorAll?.(
      'iframe[data-invoice-background-unprepared="true"]'
    ) || []);
  } catch {
    return [];
  }
  return frames.filter(frame => isInvoicePreviewImageVisible(documentRef, frame));
}

function isInvoicePreviewImageVisible(documentRef, image) {
  if (!image) return false;
  let current = image;
  const visited = new Set();

  while (current && !visited.has(current)) {
    visited.add(current);
    const hiddenAttribute = current.getAttribute?.("hidden");
    if (current.hidden === true || (hiddenAttribute !== null && hiddenAttribute !== undefined)) return false;

    try {
      const view = documentRef?.defaultView || current.ownerDocument?.defaultView;
      const style = view?.getComputedStyle?.(current);
      if (style) {
        const display = String(style.display || "").toLowerCase();
        const visibility = String(style.visibility || "").toLowerCase();
        const contentVisibility = String(style.contentVisibility || "").toLowerCase();
        const opacity = Number.parseFloat(style.opacity);
        if (
          display === "none" ||
          contentVisibility === "hidden" ||
          (current === image && (visibility === "hidden" || visibility === "collapse")) ||
          (Number.isFinite(opacity) && opacity <= 0)
        ) {
          return false;
        }
      }
    } catch {
      // A restricted or lightweight document should not prevent asset checks.
    }

    current = current.parentElement || null;
  }

  return true;
}

/**
 * Wait for invoice fonts and image decoding without allowing a stalled resource
 * to block the actual-print audit forever. Incomplete images without decode()
 * support are left for the normal measurement audit to report.
 */

function findInvoiceCssFunctionEnd(source,openIndex){
  let depth=0;
  let quote="";
  let escaped=false;
  for(let index=openIndex;index<source.length;index+=1){
    const character=source[index];
    if(quote){
      if(escaped)escaped=false;
      else if(character==="\\")escaped=true;
      else if(character===quote)quote="";
      continue;
    }
    if(escaped){
      escaped=false;
      continue;
    }
    if(character==="\\"){
      escaped=true;
      continue;
    }
    if(character==="\""||character==="'"){
      quote=character;
      continue;
    }
    if(character==="(")depth+=1;
    else if(character===")"){
      depth-=1;
      if(depth===0)return index;
    }
  }
  return -1;
}

function findInvoiceCssFunctionRanges(value,functionNames){
  const source=String(value||"");
  const names=(Array.isArray(functionNames)?functionNames:[])
    .map(name=>String(name||"").toLowerCase())
    .filter(Boolean)
    .sort((left,right)=>right.length-left.length);
  const ranges=[];
  let quote="";
  let escaped=false;
  for(let index=0;index<source.length;index+=1){
    const character=source[index];
    if(quote){
      if(escaped)escaped=false;
      else if(character==="\\")escaped=true;
      else if(character===quote)quote="";
      continue;
    }
    if(escaped){
      escaped=false;
      continue;
    }
    if(character==="\\"){
      escaped=true;
      continue;
    }
    if(character==="\""||character==="'"){
      quote=character;
      continue;
    }
    const previous=source[index-1]||"";
    if(previous&&/[-_a-z0-9]/iu.test(previous))continue;
    const remaining=source.slice(index).toLowerCase();
    const name=names.find(candidate=>remaining.startsWith(candidate));
    if(!name)continue;
    let openIndex=index+name.length;
    while(/\s/u.test(source[openIndex]||""))openIndex+=1;
    if(source[openIndex]!=="(")continue;
    const closeIndex=findInvoiceCssFunctionEnd(source,openIndex);
    if(closeIndex<0)continue;
    ranges.push({
      start:index,
      end:closeIndex+1,
      openIndex,
      closeIndex,
      inner:source.slice(openIndex+1,closeIndex)
    });
  }
  return ranges;
}

function findInvoiceCssImageSetRanges(value){
  return findInvoiceCssFunctionRanges(value,["-webkit-image-set","image-set"]);
}

function extractInvoiceCssUrlSources(value){
  const source=String(value||"");
  return findInvoiceCssFunctionRanges(source,["url"]).map(range=>{
    let raw=String(range.inner||"").trim();
    if(raw.length>=2&&
      ((raw[0]==="\""&&raw[raw.length-1]==="\"")||
      (raw[0]==="'"&&raw[raw.length-1]==="'"))){
      raw=raw.slice(1,-1);
    }
    return decodeInvoiceCssUrlSource(raw);
  }).filter(Boolean);
}


function splitInvoiceCssTopLevelArguments(value){
  const source=String(value||"");
  const parts=[];
  let start=0;
  let depth=0;
  let quote="";
  let escaped=false;
  for(let index=0;index<source.length;index+=1){
    const character=source[index];
    if(quote){
      if(escaped)escaped=false;
      else if(character==="\\")escaped=true;
      else if(character===quote)quote="";
      continue;
    }
    if(escaped){
      escaped=false;
      continue;
    }
    if(character==="\\"){
      escaped=true;
      continue;
    }
    if(character==="\""||character==="'"){
      quote=character;
      continue;
    }
    if(character==="(")depth+=1;
    else if(character===")")depth=Math.max(0,depth-1);
    else if(character===","&&depth===0){
      parts.push(source.slice(start,index).trim());
      start=index+1;
    }
  }
  parts.push(source.slice(start).trim());
  return parts.filter(Boolean);
}

function decodeInvoiceCssUrlSource(value){
  return String(value||"").replace(/\\([0-9a-f]{1,6})\s?|\\([^\r\n])/giu,(whole,hex,escaped)=>{
    if(hex){
      const codePoint=Number.parseInt(hex,16);
      return Number.isFinite(codePoint)&&codePoint>0&&codePoint<=0x10ffff
        ?String.fromCodePoint(codePoint):"";
    }
    return escaped||whole;
  });
}

function parseInvoiceCssImageSetCandidate(candidate){
  const source=String(candidate||"").trim();
  const urlRange=findInvoiceCssFunctionRanges(source,["url"])[0];
  let rawSource="";
  let descriptorTail="";
  if(urlRange){
    rawSource=String(urlRange.inner||"").trim();
    if(rawSource.length>=2&&
      ((rawSource[0]==="\""&&rawSource[rawSource.length-1]==="\"")||
      (rawSource[0]==="'"&&rawSource[rawSource.length-1]==="'"))){
      rawSource=rawSource.slice(1,-1);
    }
    descriptorTail=source.slice(urlRange.end);
  }else{
    const stringMatch=/^\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)')/u.exec(source);
    if(!stringMatch)return null;
    rawSource=String(stringMatch[1]??stringMatch[2]??"");
    descriptorTail=source.slice(stringMatch[0].length);
  }
  if(!rawSource)return null;
  // A MIME type hint can exclude formats unsupported by the active browser.
  // Leave that image-set intact for the conservative all-URL fallback.
  if(/\btype\s*\(/iu.test(descriptorTail))return null;
  const resolutionMatch=/\s+(\d+(?:\.\d+)?|\.\d+)\s*(x|dppx|dpi|dpcm)(?=\s|$)/iu.exec(descriptorTail);
  let resolution=1;
  if(resolutionMatch){
    const amount=Number(resolutionMatch[1]);
    const unit=resolutionMatch[2].toLowerCase();
    if(!Number.isFinite(amount)||amount<=0)return null;
    resolution=unit==="dpi"?amount/96:unit==="dpcm"?amount*2.54/96:amount;
  }
  return {source:decodeInvoiceCssUrlSource(rawSource),resolution};
}

function selectInvoiceCssImageSetSource(inner,pixelRatio){
  const candidates=splitInvoiceCssTopLevelArguments(inner).map(parseInvoiceCssImageSetCandidate);
  if(!candidates.length||candidates.some(candidate=>!candidate))return null;
  const ratio=Math.max(0.1,Number(pixelRatio)||1);
  const above=candidates.filter(candidate=>candidate.resolution>=ratio)
    .sort((left,right)=>left.resolution-right.resolution);
  if(above.length)return above[0].source;
  return candidates.slice().sort((left,right)=>right.resolution-left.resolution)[0].source;
}

function extractInvoiceCssImageSources(imageValue,pixelRatio){
  const source=String(imageValue||"");
  const ranges=findInvoiceCssImageSetRanges(source);
  let ordinaryValue=source;
  const selectedSources=[];
  for(let index=ranges.length-1;index>=0;index-=1){
    const range=ranges[index];
    const selected=selectInvoiceCssImageSetSource(range.inner,pixelRatio);
    // Preserve unfamiliar image-set syntax for the generic URL scanner.
    if(!selected)continue;
    selectedSources.push(selected);
    ordinaryValue=ordinaryValue.slice(0,range.start)+" "+ordinaryValue.slice(range.end);
  }
  const sources=extractInvoiceCssUrlSources(ordinaryValue);
  return [...sources,...selectedSources];
}

function collectVisibleInvoiceCssBackgroundImages(documentRef) {
  let elements = [];
  try {
    elements = Array.from(documentRef?.querySelectorAll?.(".design-sheet, .design-sheet *") || []);
  } catch {
    return [];
  }
  const assets = new Map();
  elements.forEach(element => {
    if (!isInvoicePreviewImageVisible(documentRef, element)) return;
    const view = documentRef?.defaultView || element?.ownerDocument?.defaultView;
    [null, "::before", "::after"].forEach(pseudoElement => {
      let style;
      try {
        style = view?.getComputedStyle?.(element, pseudoElement || undefined);
      } catch {
        return;
      }
      if (!style) return;
      if (pseudoElement) {
        const display = String(style.display || "").toLowerCase();
        const visibility = String(style.visibility || "").toLowerCase();
        const contentVisibility = String(style.contentVisibility || "").toLowerCase();
        const content = String(style.content || "").trim().toLowerCase();
        const opacity = Number.parseFloat(style.opacity);
        if (
          display === "none" ||
          visibility === "hidden" ||
          visibility === "collapse" ||
          contentVisibility === "hidden" ||
          content === "none" ||
          content === "normal" ||
          (Number.isFinite(opacity) && opacity <= 0)
        ) return;
      }

      const imageSources = CSS_IMAGE_VALUE_PROPERTIES.map(([property, cssProperty]) => {
        let value;
        try {
          value = style[property];
          if ((value === undefined || value === null || value === "") &&
            typeof style.getPropertyValue === "function") {
            value = style.getPropertyValue(cssProperty);
          }
        } catch {
          value = "";
        }
        return String(value || "");
      });
      imageSources.forEach(imageValue => {
        if (!imageValue || imageValue.toLowerCase() === "none" || imageValue.toLowerCase() === "normal") return;
        const rawSources=extractInvoiceCssImageSources(imageValue,view?.devicePixelRatio);
        rawSources.forEach(rawSource=>{
          let source=String(rawSource||"").trim();
          if(!source||/^about:blank$/iu.test(source))return;
          try {
            source = new URL(source, documentRef?.baseURI || documentRef?.location?.href).href;
          } catch {
            // Keep the source unchanged; the document-scoped Image constructor can resolve it.
          }
          const required = isRequiredInvoicePreviewAsset(element);
          const existing = assets.get(source);
          if (existing) existing.required = existing.required || required;
          else assets.set(source, { source, required });
        });
      });
    });
  });
  return Array.from(assets.values());
}

function loadInvoiceCssBackgroundImage(source, ImageConstructor) {
  return new Promise(resolve => {
    let image;
    let settled = false;
    const finish = status => {
      if (settled) return;
      settled = true;
      resolve(status);
    };
    try {
      image = new ImageConstructor();
      image.onload = () => finish(Number(image.naturalWidth) > 0 ? "loaded" : "failed");
      image.onerror = () => finish("failed");
      image.src = source;
      if (typeof image.decode === "function") {
        Promise.resolve().then(() => image.decode())
          .then(() => finish("loaded"), () => finish("failed"));
      } else if (image.complete) {
        finish(Number(image.naturalWidth) > 0 ? "loaded" : "failed");
      }
    } catch {
      finish("failed");
    }
  });
}

export function buildInvoicePreviewAssetWarnings(readiness = {}) {
  const warnings = [];
  const failedRequiredImages = Math.max(0, Number(readiness.failedRequiredImageCount) || 0);
  const failedRequiredBackgroundImages = Math.min(
    failedRequiredImages, Math.max(0, Number(readiness.failedRequiredBackgroundElementCount) || 0)
  );
  const failedNonBackgroundRequiredImages = Math.max(0, failedRequiredImages - failedRequiredBackgroundImages);
  const failedOptionalImages = Math.max(0, Number(readiness.failedImageCount) - failedRequiredImages || 0);
  const unverifiedRequiredImages = Math.max(0, Number(readiness.unverifiedRequiredImageCount) || 0);
  const unverifiedRequiredBackgroundImages = Math.min(
    unverifiedRequiredImages, Math.max(0, Number(readiness.unverifiedRequiredBackgroundElementCount) || 0)
  );
  const unverifiedNonBackgroundRequiredImages = Math.max(0, unverifiedRequiredImages - unverifiedRequiredBackgroundImages);
  const unverifiedOptionalImages = Math.max(0, Number(readiness.unverifiedImageCount) - unverifiedRequiredImages || 0);
  const pendingRequiredImages = Math.max(0, Number(readiness.pendingRequiredImageCount) || 0);
  const pendingRequiredBackgroundImages = Math.min(
    pendingRequiredImages, Math.max(0, Number(readiness.pendingRequiredBackgroundElementCount) || 0)
  );
  const pendingNonBackgroundRequiredImages = Math.max(0, pendingRequiredImages - pendingRequiredBackgroundImages);
  const pendingImages = Math.max(0, Number(readiness.pendingImageCount) || 0);
  const pendingOptionalImages = Math.max(0, pendingImages - pendingRequiredImages);
  const pendingRequired = Math.max(0, Number(readiness.pendingRequiredBackgroundImageCount) || 0);
  const pendingOptional = Math.max(0,
    (Number(readiness.pendingBackgroundImageCount) || 0) - pendingRequired);
  const failedRequired = Math.max(0, Number(readiness.failedRequiredBackgroundImageCount) || 0);
  const failedOptional = Math.max(0,
    (Number(readiness.failedBackgroundImageCount) || 0) - failedRequired);
  const unverifiedRequired = Math.max(0, Number(readiness.unverifiedRequiredBackgroundImageCount) || 0);
  const unverifiedOptional = Math.max(0,
    (Number(readiness.unverifiedBackgroundImageCount) || 0) - unverifiedRequired);
  const unpreparedPdfBackgrounds = Math.max(0, Number(readiness.unpreparedRequiredBackgroundCount) || 0);

  if (unpreparedPdfBackgrounds) {
    warnings.push({
      id: "required-pdf-background-unprepared",
      severity: "error",
      blockId: "page-background",
      title: "An imported PDF background is not ready to print",
      detail: unpreparedPdfBackgrounds + " imported PDF background page" +
        (unpreparedPdfBackgrounds === 1 ? " is" : "s are") +
        " missing the print-ready page image. The preview is falling back to the original PDF viewer, which cannot be verified as a printable invoice background. Re-import the PDF or choose another reference before printing."
    });
  }
  if (failedRequiredBackgroundImages) {
    warnings.push({
      id: "required-background-image-assets-failed",
      severity: "error",
      blockId: "page-background",
      title: "The invoice reference background could not be loaded",
      detail: failedRequiredBackgroundImages + " required invoice background image" +
        (failedRequiredBackgroundImages === 1 ? " failed" : "s failed") +
        " to load. Restore the print-ready image or choose another reference before printing."
    });
  }
  if (failedNonBackgroundRequiredImages) {
    warnings.push({
      id: "required-image-assets-failed",
      severity: "error",
      title: "A required invoice image could not be loaded",
      detail: failedNonBackgroundRequiredImages + " required invoice image" +
        (failedNonBackgroundRequiredImages === 1 ? " failed" : "s failed") +
        " to load. Restore the missing file or correct its source before printing."
    });
  }
  if (failedOptionalImages) {
    warnings.push({
      id: "image-assets-failed",
      severity: "warning",
      title: "An optional invoice image could not be loaded",
      detail: failedOptionalImages + " optional invoice image" + (failedOptionalImages === 1 ? " failed" : "s failed") +
        " to load. This may be a business logo or other artwork. Printing can continue without it; restore the image if it is needed in the design."
    });
  }
  if (pendingRequiredBackgroundImages) {
    warnings.push({
      id: "required-background-image-assets-still-loading",
      severity: "error",
      blockId: "page-background",
      title: "The invoice reference background is still loading",
      detail: pendingRequiredBackgroundImages + " required invoice background image" +
        (pendingRequiredBackgroundImages === 1 ? " has" : "s have") +
        " not finished loading. Wait and recheck the actual print preview before printing."
    });
  }
  if (pendingNonBackgroundRequiredImages) {
    warnings.push({
      id: "required-image-assets-still-loading",
      severity: "error",
      title: "A required invoice image is still loading",
      detail: pendingNonBackgroundRequiredImages + " required invoice image" +
        (pendingNonBackgroundRequiredImages === 1 ? " has" : "s have") +
        " not finished loading. Wait and recheck the actual print preview before printing."
    });
  }
  if (pendingOptionalImages) {
    warnings.push({
      id: "image-assets-still-loading",
      severity: "warning",
      title: "A decorative invoice image is still loading",
      detail: pendingOptionalImages + " decorative invoice image" + (pendingOptionalImages === 1 ? " is" : "s are") +
        " still loading. Recheck the preview if this image is important to the design."
    });
  }
  if (unverifiedRequiredBackgroundImages) {
    warnings.push({
      id: "required-background-image-assets-unverified",
      severity: "error",
      blockId: "page-background",
      title: "The invoice reference background could not be verified",
      detail: unverifiedRequiredBackgroundImages + " required invoice background image" +
        (unverifiedRequiredBackgroundImages === 1 ? " could not" : "s could not") +
        " be checked by this browser. Choose another reference or restore the print-ready image before printing."
    });
  }
  if (unverifiedNonBackgroundRequiredImages || unverifiedOptionalImages) {
    const count = unverifiedNonBackgroundRequiredImages + unverifiedOptionalImages;
    warnings.push({
      id: "image-assets-unverified",
      severity: unverifiedNonBackgroundRequiredImages ? "error" : "warning",
      title: "Some invoice images could not be verified",
      detail: count + " invoice image" + (count === 1 ? " could not" : "s could not") +
        " be checked by this browser. Confirm these images in the actual print preview."
    });
  }
  if (pendingRequired) {
    warnings.push({
      id: "required-css-background-assets-still-loading",
      severity: "error",
      title: "A required invoice design image is still loading",
      detail: pendingRequired + " required CSS image asset" + (pendingRequired === 1 ? " has" : "s have") +
        " not finished loading. Wait and recheck the actual print preview before printing."
    });
  }
  if (failedRequired) {
    warnings.push({
      id: "required-css-background-assets-failed",
      severity: "error",
      title: "A required invoice design image could not be loaded",
      detail: failedRequired + " required CSS image asset" + (failedRequired === 1 ? " failed" : "s failed") +
        " to load. Restore the missing file or correct its source before printing."
    });
  }
  if (failedOptional) {
    warnings.push({
      id: "css-background-assets-failed",
      severity: "warning",
      title: "A decorative invoice image asset could not be loaded",
      detail: failedOptional + " CSS image asset" + (failedOptional === 1 ? " could not" : "s could not") +
        " be loaded. Check the asset source if this image is part of the intended design."
    });
  }
  if (unverifiedRequired || unverifiedOptional) {
    const count = unverifiedRequired + unverifiedOptional;
    warnings.push({
      id: "css-background-assets-unverified",
      severity: unverifiedRequired ? "error" : "warning",
      title: "Some CSS image assets could not be verified",
      detail: count + " CSS image asset" + (count === 1 ? " could not" : "s could not") +
        " be checked by this browser. Confirm these assets in the actual print preview."
    });
  }
  if (pendingOptional) {
    warnings.push({
      id: "css-background-assets-still-loading",
      severity: "warning",
      title: "A decorative invoice image asset is still loading",
      detail: pendingOptional + " CSS image asset" + (pendingOptional === 1 ? " is" : "s are") +
        " still loading. Recheck the preview if this image is important to the design."
    });
  }
  return warnings;
}

export async function waitForInvoicePreviewAssets(documentRef, options = {}) {
  const timeoutMs = normalizeTimeout(options?.timeoutMs);
  const images = Array.from(documentRef?.images || []);
  const visibleImages = images.filter((image) => isInvoicePreviewImageVisible(documentRef, image));
  const skippedImageCount = images.length - visibleImages.length;
  const cssBackgroundImages = collectVisibleInvoiceCssBackgroundImages(documentRef);
  const unpreparedPdfBackgroundFrames = collectUnpreparedInvoicePdfBackgroundFrames(documentRef);
  const ImageConstructor = documentRef?.defaultView?.Image;
  const backgroundStates = cssBackgroundImages.map(asset => ({
    required: asset.required,
    status: typeof ImageConstructor === "function" ? "pending" : "unverified"
  }));
  const imageStates = visibleImages.map(image => ({
    required: isRequiredInvoicePreviewAsset(image),
    backgroundRequired: image?.getAttribute?.("data-invoice-background-required") === "true",
    status: "pending"
  }));
  let pendingImageCount = imageStates.length;
  let fontsPending = false;

  const imageTasks = visibleImages.map((image, index) => {
    try {
      if (String(image?.loading || "").toLowerCase() === "lazy") image.loading = "eager";
    } catch {
      // Some lightweight document implementations expose a read-only loading field.
    }

    const settle = status => {
      imageStates[index].status = status;
      pendingImageCount = Math.max(0, pendingImageCount - 1);
    };
    if (typeof image?.decode !== "function") {
      const complete = image?.complete === true;
      const hasPixels = Number(image?.naturalWidth) > 0;
      settle(complete ? (hasPixels ? "loaded" : "failed") : "unverified");
      return Promise.resolve();
    }
    return Promise.resolve()
      .then(() => image.decode())
      .then(() => settle(Number(image?.naturalWidth) > 0 || image?.naturalWidth === undefined ? "loaded" : "failed"))
      .catch(() => settle("failed"));
  });

  let fontReady;
  try {
    fontReady = documentRef?.fonts?.ready;
  } catch {
    fontReady = null;
  }
  fontsPending = Boolean(fontReady && typeof fontReady.then === "function");
  const fontTask = fontsPending
    ? Promise.resolve(fontReady)
        .catch(() => undefined)
        .finally(() => {
          fontsPending = false;
        })
    : Promise.resolve();

  const backgroundTasks = cssBackgroundImages.map((asset, index) => {
    if (typeof ImageConstructor !== "function") return Promise.resolve();
    return loadInvoiceCssBackgroundImage(asset.source, ImageConstructor).then(status => {
      backgroundStates[index].status = status;
    });
  });
  const tasks = [...imageTasks, fontTask, ...backgroundTasks];
  const getImageCounts = () => ({
    failedImageCount: imageStates.filter(image => image.status === "failed").length,
    failedRequiredImageCount: imageStates.filter(image => image.required && image.status === "failed").length,
    failedRequiredBackgroundElementCount: imageStates.filter(image =>
      image.required && image.backgroundRequired && image.status === "failed"
    ).length,
    pendingRequiredImageCount: imageStates.filter(image => image.required && image.status === "pending").length,
    pendingRequiredBackgroundElementCount: imageStates.filter(image =>
      image.required && image.backgroundRequired && image.status === "pending"
    ).length,
    unverifiedImageCount: imageStates.filter(image => image.status === "unverified").length,
    unverifiedRequiredImageCount: imageStates.filter(image => image.required && image.status === "unverified").length,
    unverifiedRequiredBackgroundElementCount: imageStates.filter(image =>
      image.required && image.backgroundRequired && image.status === "unverified"
    ).length
  });
  const getBackgroundCounts = () => ({
    backgroundImageCount: cssBackgroundImages.length,
    unpreparedRequiredBackgroundCount: unpreparedPdfBackgroundFrames.length,
    pendingBackgroundImageCount: backgroundStates.filter(asset => asset.status === "pending").length,
    pendingRequiredBackgroundImageCount: backgroundStates.filter(asset => asset.required && asset.status === "pending").length,
    failedBackgroundImageCount: backgroundStates.filter(asset => asset.status === "failed").length,
    failedRequiredBackgroundImageCount: backgroundStates.filter(asset => asset.required && asset.status === "failed").length,
    unverifiedBackgroundImageCount: backgroundStates.filter(asset => asset.status === "unverified").length,
    unverifiedRequiredBackgroundImageCount: backgroundStates.filter(asset => asset.required && asset.status === "unverified").length
  });
  if (!pendingImageCount && !fontsPending && !backgroundStates.some(asset => asset.status === "pending")) {
    return {
      timedOut: false,
      timeoutMs,
      imageCount: images.length,
      visibleImageCount: visibleImages.length,
      skippedImageCount,
      pendingImageCount: 0,
      fontsPending: false,
      ...getImageCounts(),
      ...getBackgroundCounts()
    };
  }

  let timeoutHandle;
  const completed = await Promise.race([
    Promise.all(tasks).then(() => true),
    new Promise((resolve) => {
      timeoutHandle = setTimeout(() => resolve(false), timeoutMs);
    })
  ]);
  if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);

  return {
    timedOut: !completed,
    timeoutMs,
    imageCount: images.length,
    visibleImageCount: visibleImages.length,
    skippedImageCount,
    pendingImageCount,
    fontsPending,
    ...getImageCounts(),
    ...getBackgroundCounts()
  };
}

/**
 * Rejects async measurements that belong to an older preview or an iframe
 * document that has since been replaced. A closed/reopened preview must never
 * publish stale audit results over the currently visible invoice.
 */
export function isCurrentInvoicePreviewCheck(requestId, latestRequestId, frame, documentRef) {
  if (requestId !== latestRequestId || !frame || !documentRef) return false;
  try {
    return frame.contentDocument === documentRef;
  } catch {
    return false;
  }
}
