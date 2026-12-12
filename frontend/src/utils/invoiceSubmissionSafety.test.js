import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("a pending invoice save locks the complete form and shows a separate progress message",()=>{
  assert.ok(orderPage.includes('aria-busy={orderSubmitting} inert={orderSubmitting}'));
  const modalRoot=orderPage.indexOf('ref={modalRef} className="modal show d-block invoice-modal-backdrop"');
  const modalContent=orderPage.indexOf('className="modal-content invoice-create-modal border-0"',modalRoot);
  const headerClose=orderPage.indexOf('aria-label="Close invoice form"',modalContent);
  const cancel=orderPage.indexOf('className="btn btn-light border" onClick={closeInvoiceForm} disabled={orderSubmitting}>Cancel</button>',modalContent);
  const shield=orderPage.indexOf('className="invoice-submission-shield" data-invoice-saving-focus="true" tabIndex="0" role="status" aria-live="polite"');
  assert.ok(modalRoot>=0&&modalContent>modalRoot&&headerClose>modalContent&&cancel>modalContent);
  assert.ok(shield>cancel,"the progress layer must remain outside the inert content but inside the focus scope");
  assert.ok(orderPage.includes('aria-busy={orderSubmitting} inert={orderSubmitting}'));
  assert.ok(orderPage.includes("if(orderSubmitting&&savingTarget){"));
  assert.ok(orderPage.includes("Saving invoice"));
  assert.ok(orderPage.includes("Please keep this window open while your invoice is being saved."));
  assert.ok(stylesheet.includes(".invoice-submission-shield{"));
  assert.ok(stylesheet.includes(".invoice-a4-dialog{position:relative;"));
});

test("leaving the browser during an invoice submission prompts the user",()=>{
  const guardStart=orderPage.indexOf("if(!showModal||!orderSubmitting)return undefined;");
  const guardEnd=orderPage.indexOf("},[showModal,orderSubmitting]);",guardStart);
  const guard=orderPage.slice(guardStart,guardEnd);
  assert.ok(guardStart>=0&&guardEnd>guardStart);
  assert.ok(guard.includes('window.addEventListener("beforeunload",preventLeaving);'));
  assert.ok(guard.includes('return ()=>window.removeEventListener("beforeunload",preventLeaving);'));
});

test("invoice submission always clears its busy state in the request finally block",()=>{
  const submitStart=orderPage.indexOf("const handleSubmit = async (e) =>");
  const submittingStart=orderPage.indexOf("setOrderSubmitting(true);",submitStart);
  const submittingEnd=orderPage.indexOf("setOrderSubmitting(false);",submittingStart);
  assert.ok(submitStart>=0&&submittingStart>submitStart);
  assert.ok(submittingEnd>submittingStart);
  assert.ok(orderPage.slice(submittingStart,submittingEnd).includes("await axios."));
  assert.ok(orderPage.slice(submittingEnd-120,submittingEnd+80).includes("finally"));
});
