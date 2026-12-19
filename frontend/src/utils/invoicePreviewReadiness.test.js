import test from "node:test";
import assert from "node:assert/strict";
import { waitForInvoicePreviewAssets, isCurrentInvoicePreviewCheck } from "./invoicePreviewReadiness.js";

test("preview readiness waits for fonts and decoded images and eagerly loads lazy images", async () => {
  const image = {
    loading: "lazy",
    decode: async () => undefined
  };
  const result = await waitForInvoicePreviewAssets({
    images: [image],
    fonts: { ready: Promise.resolve() }
  }, { timeoutMs: 50 });

  assert.equal(image.loading, "eager");
  assert.equal(result.timedOut, false);
  assert.equal(result.imageCount, 1);
  assert.equal(result.pendingImageCount, 0);
  assert.equal(result.fontsPending, false);
});

test("hidden invoice images do not delay preview readiness or get forced eager", async () => {
  const styles = new Map();
  const decoded = [];
  const makeImage = (name, parentElement, loading = "lazy") => ({
    name,
    parentElement,
    loading,
    getAttribute: () => null,
    decode: async () => { decoded.push(name); }
  });
  const hiddenParent = {};
  const transparentParent = {};
  const visibleParent = {};
  styles.set(hiddenParent, { display: "none", visibility: "visible", opacity: "1" });
  styles.set(transparentParent, { display: "block", visibility: "visible", opacity: "0" });
  styles.set(visibleParent, { display: "block", visibility: "visible", opacity: "1" });

  const visibleImage = makeImage("visible", visibleParent);
  const hiddenImage = makeImage("hidden", hiddenParent);
  const transparentImage = makeImage("transparent", transparentParent);
  const documentRef = {
    images: [visibleImage, hiddenImage, transparentImage],
    defaultView: {
      getComputedStyle: element => styles.get(element) || {
        display: "block", visibility: "visible", opacity: "1"
      }
    }
  };

  const result = await waitForInvoicePreviewAssets(documentRef, {
    timeoutMs: 50
  });

  assert.equal(result.timedOut, false);
  assert.equal(result.imageCount, 3);
  assert.equal(result.visibleImageCount, 1);
  assert.equal(result.skippedImageCount, 2);
  assert.equal(result.pendingImageCount, 0);
  assert.equal(visibleImage.loading, "eager");
  assert.equal(hiddenImage.loading, "lazy");
  assert.equal(transparentImage.loading, "lazy");
  assert.deepEqual(decoded, ["visible"]);
});

test("an explicitly visible image can render inside a visibility-hidden parent", async () => {
  const parent = {};
  const image = {
    loading: "lazy",
    parentElement: parent,
    getAttribute: () => null,
    decode: async () => undefined
  };
  const styles = new Map([
    [image, { display: "block", visibility: "visible", opacity: "1" }],
    [parent, { display: "block", visibility: "hidden", opacity: "1" }]
  ]);
  const result = await waitForInvoicePreviewAssets({
    images: [image],
    defaultView: { getComputedStyle: element => styles.get(element) }
  }, { timeoutMs: 50 });

  assert.equal(result.timedOut, false);
  assert.equal(result.visibleImageCount, 1);
  assert.equal(result.skippedImageCount, 0);
  assert.equal(image.loading, "eager");
});

test("a stalled font and image decode time out instead of freezing the print audit", async () => {
  const never = new Promise(() => {});
  const result = await waitForInvoicePreviewAssets({
    images: [{ loading: "eager", decode: () => never }],
    fonts: { ready: never }
  }, { timeoutMs: 10 });

  assert.equal(result.timedOut, true);
  assert.equal(result.imageCount, 1);
  assert.equal(result.pendingImageCount, 1);
  assert.equal(result.fontsPending, true);
  assert.equal(result.timeoutMs, 10);
});

test("failed image and font resources settle without rejecting preview readiness", async () => {
  const result = await waitForInvoicePreviewAssets({
    images: [{ complete: true, decode: async () => { throw new Error("broken image"); } }],
    fonts: { ready: Promise.reject(new Error("font unavailable")) }
  }, { timeoutMs: 50 });

  assert.equal(result.timedOut, false);
  assert.equal(result.pendingImageCount, 0);
  assert.equal(result.fontsPending, false);
});

test("preview readiness accepts documents without image or font APIs", async () => {
  assert.deepEqual(
    await waitForInvoicePreviewAssets({}, { timeoutMs: 50 }),
    {
      timedOut: false,
      timeoutMs: 50,
      imageCount: 0,
      visibleImageCount: 0,
      skippedImageCount: 0,
      pendingImageCount: 0,
      fontsPending: false
    }
  );
});

test("preview readiness clamps excessive timeouts", async () => {
  const result = await waitForInvoicePreviewAssets({}, { timeoutMs: 60000 });
  assert.equal(result.timeoutMs, 10000);
});

test("stale actual-print checks cannot publish results into a newer preview", () => {
  const documentRef = {};
  const frame = { contentDocument: documentRef };
  assert.equal(isCurrentInvoicePreviewCheck(3, 3, frame, documentRef), true);
  assert.equal(isCurrentInvoicePreviewCheck(2, 3, frame, documentRef), false);
  assert.equal(isCurrentInvoicePreviewCheck(3, 3, frame, {}), false);
  assert.equal(isCurrentInvoicePreviewCheck(3, 3, null, documentRef), false);
  assert.equal(isCurrentInvoicePreviewCheck(3, 3, frame, null), false);
});
