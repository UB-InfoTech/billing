const DEFAULT_ASSET_WAIT_TIMEOUT_MS = 4000;
const MAX_ASSET_WAIT_TIMEOUT_MS = 10000;

function normalizeTimeout(value) {
  const requested = Number(value);
  if (!Number.isFinite(requested)) return DEFAULT_ASSET_WAIT_TIMEOUT_MS;
  return Math.max(0, Math.min(MAX_ASSET_WAIT_TIMEOUT_MS, requested));
}

function isInvoicePreviewImageVisible(documentRef, image) {
  if (!image) return false;
  let current = image;
  const visited = new Set();
  let visibilityApiAvailable = false;

  while (current && !visited.has(current)) {
    visited.add(current);
    if (current.hidden === true || current.getAttribute?.("hidden") !== null) return false;

    try {
      const view = documentRef?.defaultView || current.ownerDocument?.defaultView;
      const style = view?.getComputedStyle?.(current);
      if (style) {
        visibilityApiAvailable = true;
        const display = String(style.display || "").toLowerCase();
        const visibility = String(style.visibility || "").toLowerCase();
        const contentVisibility = String(style.contentVisibility || "").toLowerCase();
        const opacity = Number.parseFloat(style.opacity);
        if (
          display === "none" ||
          visibility === "hidden" ||
          visibility === "collapse" ||
          contentVisibility === "hidden" ||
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

  return visibilityApiAvailable ? true : true;
}

/**
 * Wait for invoice fonts and image decoding without allowing a stalled resource
 * to block the actual-print audit forever. Incomplete images without decode()
 * support are left for the normal measurement audit to report.
 */
export async function waitForInvoicePreviewAssets(documentRef, options = {}) {
  const timeoutMs = normalizeTimeout(options?.timeoutMs);
  const images = Array.from(documentRef?.images || []);
  const visibleImages = images.filter((image) => isInvoicePreviewImageVisible(documentRef, image));
  const skippedImageCount = images.length - visibleImages.length;
  let pendingImageCount = 0;
  let fontsPending = false;

  const imageTasks = visibleImages.map((image) => {
    try {
      if (String(image?.loading || "").toLowerCase() === "lazy") image.loading = "eager";
    } catch {
      // Some lightweight document implementations expose a read-only loading field.
    }

    if (typeof image?.decode !== "function") return Promise.resolve();
    pendingImageCount += 1;
    return Promise.resolve()
      .then(() => image.decode())
      .catch(() => undefined)
      .finally(() => {
        pendingImageCount = Math.max(0, pendingImageCount - 1);
      });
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

  const tasks = [...imageTasks, fontTask];
  if (!pendingImageCount && !fontsPending) {
    return {
      timedOut: false,
      timeoutMs,
      imageCount: images.length,
      visibleImageCount: visibleImages.length,
      skippedImageCount,
      pendingImageCount: 0,
      fontsPending: false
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
    fontsPending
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
