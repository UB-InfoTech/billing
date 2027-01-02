import test from "node:test";
import assert from "node:assert/strict";
import {createInvoiceBackgroundCleanupQueue} from "./invoiceBackgroundCleanupQueue.js";

test("a sidecar re-upload waits for the same URL cleanup to finish",async()=>{
  const queue=createInvoiceBackgroundCleanupQueue();
  const url="/uploads/invoice-designs/business-pdf-p2-print.png";
  let finishDelete;
  let cleanupStarted=false;
  let uploadStarted=false;
  let cleanupCalls=0;
  const deletion=queue.discard(url,()=>{
    cleanupCalls+=1;
    cleanupStarted=true;
    return new Promise(resolve=>{finishDelete=resolve;});
  });
  const duplicate=queue.discard(url,()=>{cleanupCalls+=1;});
  assert.strictEqual(duplicate,deletion,
    "duplicate cleanup requests for the same image should share one in-flight operation");
  await Promise.resolve();
  assert.equal(cleanupStarted,true);
  const upload=queue.wait([
    "/uploads/invoice-designs/business-pdf-p2-print.webp",
    url
  ]).then(()=>{uploadStarted=true;});
  await Promise.resolve();
  assert.equal(uploadStarted,false,
    "uploading either image format must wait while the same page's old sidecar is being removed");
  finishDelete();
  await Promise.all([deletion,upload]);
  assert.equal(uploadStarted,true);
  assert.equal(cleanupCalls,1,
    "the same sidecar should be removed only once even when multiple UI actions request cleanup");
  await queue.wait([url]);
});

test("failed sidecar cleanup does not leave a permanently blocked upload",async()=>{
  const queue=createInvoiceBackgroundCleanupQueue();
  const url="/uploads/invoice-designs/business-pdf-p1-print.webp";
  await assert.rejects(
    queue.discard(url,()=>Promise.reject(new Error("temporary delete failure"))),
    /temporary delete failure/
  );
  let uploadStarted=false;
  await queue.wait([url]).then(()=>{uploadStarted=true;});
  assert.equal(uploadStarted,true,
    "a failed cleanup must release its queue entry so a later upload can proceed");
});
