import test from "node:test";
import assert from "node:assert/strict";
import {createRequestVersionTracker} from "./requestVersion.js";

test("the newest request version remains current",()=>{
  const tracker=createRequestVersionTracker();
  const first=tracker.next();
  const second=tracker.next();
  assert.equal(tracker.isCurrent(first),false);
  assert.equal(tracker.isCurrent(second),true);
});

test("invalidating a request prevents its eventual response from being applied",()=>{
  const tracker=createRequestVersionTracker();
  const request=tracker.next();
  tracker.invalidate();
  assert.equal(tracker.isCurrent(request),false);
});

test("independent request trackers do not invalidate each other",()=>{
  const firstTracker=createRequestVersionTracker();
  const secondTracker=createRequestVersionTracker();
  const first=firstTracker.next();
  const second=secondTracker.next();
  firstTracker.next();
  assert.equal(firstTracker.isCurrent(first),false);
  assert.equal(secondTracker.isCurrent(second),true);
});
