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
    { timedOut: false, timeoutMs: 50, imageCount: 0, pendingImageCount: 0, fontsPending: false }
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
