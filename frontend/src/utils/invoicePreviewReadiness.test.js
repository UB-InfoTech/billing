import test from "node:test";
import assert from "node:assert/strict";
import { waitForInvoicePreviewAssets, isCurrentInvoicePreviewCheck, buildInvoicePreviewAssetWarnings } from "./invoicePreviewReadiness.js";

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
  assert.equal(result.pendingRequiredImageCount, 0);
  assert.equal(result.fontsPending, true);
  assert.equal(result.timeoutMs, 10);
});

test("stalled required image elements block printing while optional images remain warnings", async () => {
  const never = new Promise(() => {});
  const images = [
    { loading: "eager", decode: () => never,
      getAttribute: name => name === "data-invoice-background-required" ? "true" : null },
    { loading: "eager", decode: () => never, getAttribute: () => null }
  ];
  const result = await waitForInvoicePreviewAssets({ images }, { timeoutMs: 5 });
  const warnings = buildInvoicePreviewAssetWarnings(result);

  assert.equal(result.timedOut, true);
  assert.equal(result.pendingImageCount, 2);
  assert.equal(result.pendingRequiredImageCount, 1);
  const backgroundIssue=warnings.find(issue => issue.id === "required-background-image-assets-still-loading");
  assert.equal(backgroundIssue?.severity, "error");
  assert.equal(backgroundIssue?.blockId, "page-background");
  assert.equal(warnings.find(issue => issue.id === "image-assets-still-loading")?.severity, "warning");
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

test("failed required img elements block printing while optional logo failures remain warnings", async () => {
  const makeImage = (required, naturalWidth = 0) => ({
    complete: true,
    naturalWidth,
    getAttribute: name => name === "data-invoice-background-required" && required ? "true" : null,
    decode: async () => { throw new Error("image decode failed"); }
  });
  const result = await waitForInvoicePreviewAssets({
    images: [makeImage(true), makeImage(false)]
  }, { timeoutMs: 50 });
  const warnings = buildInvoicePreviewAssetWarnings(result);

  assert.equal(result.failedImageCount, 2);
  assert.equal(result.failedRequiredImageCount, 1);
  const backgroundIssue=warnings.find(issue => issue.id === "required-background-image-assets-failed");
  assert.equal(backgroundIssue?.severity, "error");
  assert.equal(backgroundIssue?.blockId, "page-background");
  const optionalIssue=warnings.find(issue => issue.id === "image-assets-failed");
  assert.equal(optionalIssue?.severity, "warning");
  assert.match(optionalIssue?.title || "", /optional invoice image/i);
  assert.match(optionalIssue?.detail || "", /printing can continue without it/i);
});

test("completed images without decode support are checked using their natural dimensions", async () => {
  const result = await waitForInvoicePreviewAssets({
    images: [
      { complete: true, naturalWidth: 0, getAttribute: name => name === "data-invoice-background-required" ? "true" : null },
      { complete: true, naturalWidth: 80, getAttribute: () => null },
      { complete: false, naturalWidth: 0, getAttribute: () => null }
    ]
  }, { timeoutMs: 50 });

  assert.equal(result.failedImageCount, 1);
  assert.equal(result.failedRequiredImageCount, 1);
  assert.equal(result.unverifiedImageCount, 1);
  assert.equal(result.pendingImageCount, 0);
});

test("an imported PDF viewer without its print-ready raster companion blocks printing", async () => {
  const visibleFrame = {
    getAttribute: name => name === "data-invoice-background-unprepared" ? "true" : null
  };
  const hiddenFrame = {
    getAttribute: name => name === "data-invoice-background-unprepared" ? "true" : null
  };
  const styles = new Map([
    [visibleFrame, { display: "block", visibility: "visible", opacity: "1" }],
    [hiddenFrame, { display: "none", visibility: "visible", opacity: "1" }]
  ]);
  const result = await waitForInvoicePreviewAssets({
    images: [],
    querySelectorAll: selector =>
      selector === 'iframe[data-invoice-background-unprepared="true"]'
        ? [visibleFrame, hiddenFrame]
        : [],
    defaultView: {
      getComputedStyle: element => styles.get(element) || {
        display: "block", visibility: "visible", opacity: "1"
      }
    }
  }, { timeoutMs: 50 });
  const issue = buildInvoicePreviewAssetWarnings(result).find(
    warning => warning.id === "required-pdf-background-unprepared"
  );

  assert.equal(result.unpreparedRequiredBackgroundCount, 1,
    "only visible imported PDF fallback frames should be counted");
  assert.equal(issue?.severity, "error",
    "an imported PDF viewer is not a verified printable page background");
  assert.equal(issue?.blockId, "page-background",
    "the finding should offer the existing replace-reference recovery action");
  assert.match(issue?.detail || "", /print-ready page image/u);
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
      fontsPending: false,
      failedImageCount: 0,
      failedRequiredImageCount: 0,
      failedRequiredBackgroundElementCount: 0,
      pendingRequiredImageCount: 0,
      pendingRequiredBackgroundElementCount: 0,
      unverifiedImageCount: 0,
      unverifiedRequiredImageCount: 0,
      unverifiedRequiredBackgroundElementCount: 0,
      backgroundImageCount: 0,
      pendingBackgroundImageCount: 0,
      pendingRequiredBackgroundImageCount: 0,
      failedBackgroundImageCount: 0,
      failedRequiredBackgroundImageCount: 0,
      unverifiedBackgroundImageCount: 0,
      unverifiedRequiredBackgroundImageCount: 0,
      unpreparedRequiredBackgroundCount: 0
    }
  );
});

test("explicit required print-asset markers block on failed invoice images",async()=>{
  const image={
    loading:"eager",complete:true,naturalWidth:0,
    getAttribute:name=>name==="data-invoice-print-required"?"true":null
  };
  const result=await waitForInvoicePreviewAssets({images:[image]},{timeoutMs:50});
  const warnings=buildInvoicePreviewAssetWarnings(result);
  assert.equal(result.failedImageCount,1);
  assert.equal(result.failedRequiredImageCount,1);
  assert.equal(warnings.find(issue=>issue.id==="required-image-assets-failed")?.severity,"error");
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


test("visible CSS background images are decoded before the print audit and duplicate URLs are checked once", async () => {
  const elements = [
    { backgroundImage: 'url("/assets/letterhead.png")' },
    { backgroundImage: "linear-gradient(#fff, #fff), url('/assets/letterhead.png'), url(../assets/watermark.png)" },
    { backgroundImage: "none" }
  ];
  const created = [];
  class MockImage {
    constructor() { this.complete = false; this.naturalWidth = 100; }
    set src(value) { this.source = value; created.push(value); }
    decode() { return Promise.resolve(); }
  }
  const documentRef = {
    baseURI: "https://billing.example/invoice/preview.html",
    images: [],
    querySelectorAll: selector => selector === ".design-sheet, .design-sheet *" ? elements : [],
    defaultView: {
      Image: MockImage,
      getComputedStyle: element => ({
        display: "block", visibility: "visible", contentVisibility: "visible",
        opacity: "1", backgroundImage: element.backgroundImage
      })
    }
  };

  const result = await waitForInvoicePreviewAssets(documentRef, { timeoutMs: 50 });
  assert.equal(result.backgroundImageCount, 2);
  assert.equal(result.pendingBackgroundImageCount, 0);
  assert.equal(result.failedBackgroundImageCount, 0);
  assert.deepEqual(created.sort(), [
    "https://billing.example/assets/letterhead.png",
    "https://billing.example/assets/watermark.png"
  ]);
});

test("failed required CSS image assets block printing while optional decorative failures remain warnings", async () => {
  const elements = [
    {
      maskImage: 'url("/assets/required-paper.png")',
      getAttribute: name => name === "data-invoice-background-required" ? "true" : null
    },
    { backgroundImage: 'url("/assets/decoration.png")', getAttribute: () => null }
  ];
  class MockImage {
    set src(value) { this.source = value; }
    decode() {
      return this.source.includes("required-paper")
        ? Promise.reject(new Error("missing required background"))
        : Promise.reject(new Error("missing decoration"));
    }
  }
  const documentRef = {
    baseURI: "https://billing.example/preview.html",
    images: [],
    querySelectorAll: selector => selector === ".design-sheet, .design-sheet *" ? elements : [],
    defaultView: {
      Image: MockImage,
      getComputedStyle: element => ({
        display: "block", visibility: "visible", contentVisibility: "visible",
        opacity: "1", backgroundImage: element.backgroundImage, maskImage: element.maskImage || "none"
      })
    }
  };

  const result = await waitForInvoicePreviewAssets(documentRef, { timeoutMs: 50 });
  const warnings = buildInvoicePreviewAssetWarnings(result);
  assert.equal(result.failedBackgroundImageCount, 2);
  assert.equal(result.failedRequiredBackgroundImageCount, 1);
  const requiredIssue = warnings.find(issue => issue.id === "required-css-background-assets-failed");
  const decorativeIssue = warnings.find(issue => issue.id === "css-background-assets-failed");
  assert.equal(requiredIssue?.severity, "error");
  assert.equal(decorativeIssue?.severity, "warning");
  assert.match(requiredIssue?.title || "", /design image/i);
  assert.match(requiredIssue?.detail || "", /required CSS image asset/i);
  assert.match(decorativeIssue?.detail || "", /CSS image asset/i);
  assert.doesNotMatch(decorativeIssue?.detail || "", /background/i);
});

test("pending required CSS backgrounds are reported after a bounded readiness timeout", async () => {
  const element = {
    backgroundImage: 'url("/assets/stalled-paper.png")',
    getAttribute: name => name === "data-invoice-background-required" ? "true" : null
  };
  class MockImage {
    set src(value) { this.source = value; }
    decode() { return new Promise(() => {}); }
  }
  const result = await waitForInvoicePreviewAssets({
    baseURI: "https://billing.example/preview.html",
    images: [],
    querySelectorAll: selector => selector === ".design-sheet, .design-sheet *" ? [element] : [],
    defaultView: {
      Image: MockImage,
      getComputedStyle: item => ({
        display: "block", visibility: "visible", contentVisibility: "visible",
        opacity: "1", backgroundImage: item.backgroundImage
      })
    }
  }, { timeoutMs: 5 });

  assert.equal(result.timedOut, true);
  assert.equal(result.pendingBackgroundImageCount, 1);
  assert.equal(result.pendingRequiredBackgroundImageCount, 1);
  assert.equal(buildInvoicePreviewAssetWarnings(result)[0].severity, "error");
});

test("hidden CSS background images are skipped and are not fetched for print readiness", async () => {
  let imageCreated = 0;
  const parent = {};
  const hiddenElement = { parentElement: parent, backgroundImage: 'url("/hidden.png")' };
  class MockImage { constructor() { imageCreated += 1; } }
  const documentRef = {
    baseURI: "https://billing.example/preview.html",
    images: [],
    querySelectorAll: selector => selector === ".design-sheet, .design-sheet *" ? [hiddenElement] : [],
    defaultView: {
      Image: MockImage,
      getComputedStyle: element => ({
        display: element === parent ? "none" : "block",
        visibility: "visible", contentVisibility: "visible", opacity: "1",
        backgroundImage: element.backgroundImage || "none"
      })
    }
  };

  const result = await waitForInvoicePreviewAssets(documentRef, { timeoutMs: 50 });
  assert.equal(imageCreated, 0);
  assert.equal(result.backgroundImageCount, 0);
});

test("required CSS background images are flagged as unverified when the browser has no image loader API", async () => {
  const element = {
    backgroundImage: 'url("/assets/paper.png")',
    getAttribute: name => name === "data-invoice-background-required" ? "true" : null
  };
  const result = await waitForInvoicePreviewAssets({
    baseURI: "https://billing.example/preview.html",
    images: [],
    querySelectorAll: selector => selector === ".design-sheet, .design-sheet *" ? [element] : [],
    defaultView: {
      getComputedStyle: item => ({
        display: "block", visibility: "visible", contentVisibility: "visible",
        opacity: "1", backgroundImage: item.backgroundImage
      })
    }
  }, { timeoutMs: 50 });

  assert.equal(result.unverifiedRequiredBackgroundImageCount, 1);
  assert.equal(buildInvoicePreviewAssetWarnings(result)[0].id, "css-background-assets-unverified");
  assert.equal(buildInvoicePreviewAssetWarnings(result)[0].severity, "error",
    "a required CSS background that cannot be verified must block printing");
});


test("visible before and after pseudo-element image assets are included in print readiness", async () => {
  const sheet = {};
  const pseudoStyles = new Map([
    ["::before", { display:"block", visibility:"visible", contentVisibility:"visible", opacity:"1", backgroundImage:'url("/assets/before.png")', content:'""' }],
    ["::after", { display:"inline", visibility:"visible", contentVisibility:"visible", opacity:"1", backgroundImage:"none", content:'url("/assets/after-logo.svg")' }]
  ]);
  const created = [];
  class MockImage {
    set src(value) { created.push(value); this.source = value; }
    decode() { return Promise.resolve(); }
  }
  const documentRef = {
    baseURI:"https://billing.example/preview.html",
    images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[sheet]:[],
    defaultView:{
      Image:MockImage,
      getComputedStyle:(element,pseudo)=>pseudo
        ?pseudoStyles.get(pseudo)||{display:"none",visibility:"hidden",contentVisibility:"visible",opacity:"1",backgroundImage:"none",content:"none"}
        :{display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",backgroundImage:"none",content:"none"}
    }
  };

  const result=await waitForInvoicePreviewAssets(documentRef,{timeoutMs:50});
  assert.equal(result.backgroundImageCount,2);
  assert.equal(result.failedBackgroundImageCount,0);
  assert.deepEqual(created.sort(),[
    "https://billing.example/assets/after-logo.svg",
    "https://billing.example/assets/before.png"
  ]);
});

test("pseudo-element backgrounds are ignored when content suppresses generation", async () => {
  const inactive = {
    id:"inactive-pseudo",
    getAttribute:name=>name==="data-invoice-background-required"?"true":null
  };
  const generated = {
    id:"generated-empty-pseudo",
    getAttribute:name=>name==="data-invoice-background-required"?"true":null
  };
  const pseudoStyles = new Map([
    [inactive.id+"::before", {
      display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",
      backgroundImage:'url("/assets/should-not-load-none.png")',content:"none"
    }],
    [inactive.id+"::after", {
      display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",
      backgroundImage:'url("/assets/should-not-load-normal.png")',content:"normal"
    }],
    [generated.id+"::before", {
      display:"inline",visibility:"visible",contentVisibility:"visible",opacity:"1",
      backgroundImage:'url("/assets/generated-empty-content.png")',content:'""'
    }]
  ]);
  const created=[];
  class MockImage {
    set src(value){this.source=value;created.push(value);}
    decode(){
      return this.source.includes("should-not-load")
        ?Promise.reject(new Error("An ungenerated pseudo-element must not be loaded"))
        :Promise.resolve();
    }
  }
  const documentRef={
    baseURI:"https://billing.example/preview.html",
    images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[inactive,generated]:[],
    defaultView:{
      Image:MockImage,
      getComputedStyle:(element,pseudo)=>{
        if(pseudo)return pseudoStyles.get(element.id+pseudo)||{
          display:"none",visibility:"hidden",contentVisibility:"visible",
          opacity:"1",backgroundImage:"none",content:"none"
        };
        return {
          display:"block",visibility:"visible",contentVisibility:"visible",
          opacity:"1",backgroundImage:"none",content:"none"
        };
      }
    }
  };

  const result=await waitForInvoicePreviewAssets(documentRef,{timeoutMs:50});
  assert.equal(result.backgroundImageCount,1,
    "content:none and content:normal do not generate pseudo-elements, while content:\"\" does");
  assert.equal(result.failedBackgroundImageCount,0,
    "unused pseudo-element declarations must not create false image failures");
  assert.equal(result.failedRequiredBackgroundImageCount,0,
    "an unused required pseudo-element background must not block printing");
  assert.deepEqual(created,["https://billing.example/assets/generated-empty-content.png"]);
});

test("hidden CSS pseudo-element backgrounds are excluded from print asset loading", async () => {
  const sheet = {};
  const pseudoStyles = new Map([
    ["::before", {display:"none",visibility:"visible",contentVisibility:"visible",opacity:"1",backgroundImage:'url("/assets/hidden.png")',content:"none"}],
    ["::after", {display:"block",visibility:"hidden",contentVisibility:"visible",opacity:"1",backgroundImage:'url("/assets/hidden-after.png")',content:"none"}]
  ]);
  let imageCount=0;
  class MockImage { constructor(){imageCount+=1;} }
  const result=await waitForInvoicePreviewAssets({
    baseURI:"https://billing.example/preview.html",
    images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[sheet]:[],
    defaultView:{
      Image:MockImage,
      getComputedStyle:(element,pseudo)=>pseudo
        ?pseudoStyles.get(pseudo)||{display:"none",visibility:"hidden",contentVisibility:"visible",opacity:"1",backgroundImage:"none",content:"none"}
        :{display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",backgroundImage:"none",content:"none"}
    }
  },{timeoutMs:50});

  assert.equal(imageCount,0);
  assert.equal(result.backgroundImageCount,0);
});


test("visible CSS mask, border, list-marker and shape images are checked once before printing", async () => {
  const requiredMask = {
    maskImage: 'url("/assets/company-mask.svg")',
    backgroundImage: 'url("/assets/company-mask.svg")',
    getAttribute: name => name === "data-invoice-background-required" ? "true" : null
  };
  const borderImage = {};
  const listImage = {};
  const shapeImage = {};
  const elements = [requiredMask, borderImage, listImage, shapeImage];
  const created = [];
  class MockImage {
    set src(value) { this.source = value; created.push(value); }
    decode() { return Promise.resolve(); }
  }
  const documentRef = {
    baseURI: "https://billing.example/preview.html",
    images: [],
    querySelectorAll: selector => selector === ".design-sheet, .design-sheet *" ? elements : [],
    defaultView: {
      Image: MockImage,
      getComputedStyle: element => ({
        display: "block", visibility: "visible", contentVisibility: "visible",
        opacity: "1", backgroundImage: element.backgroundImage || "none",
        content: "none",
        getPropertyValue: property => {
          if (element === borderImage && property === "border-image-source") return 'url("/assets/border-frame.png")';
          if (element === listImage && property === "list-style-image") return 'url("/assets/item-marker.png")';
          if (element === shapeImage && property === "shape-outside") return 'url("/assets/text-wrap.png")';
          return "";
        },
        maskImage: element.maskImage || "none"
      })
    }
  };

  const result = await waitForInvoicePreviewAssets(documentRef, { timeoutMs: 50 });
  assert.equal(result.backgroundImageCount, 4);
  assert.equal(result.failedBackgroundImageCount, 0);
  assert.equal(result.unverifiedBackgroundImageCount, 0);
  assert.equal(result.failedRequiredBackgroundImageCount, 0);
  assert.deepEqual(created.sort(), [
    "https://billing.example/assets/border-frame.png",
    "https://billing.example/assets/company-mask.svg",
    "https://billing.example/assets/item-marker.png",
    "https://billing.example/assets/text-wrap.png"
  ]);
});


test("required and optional pseudo-element artwork keeps blocking status when shared URLs are deduplicated",async()=>{
  const requiredElement={
    getAttribute:name=>name==="data-invoice-background-required"?"true":null
  };
  const optionalElement={getAttribute:()=>null};
  const elements=[requiredElement,optionalElement];
  const styles=new Map([
    [requiredElement,{
      "::before":{
        display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",
        backgroundImage:'url("/assets/shared-letterhead.png")',content:""
      }
    }],
    [optionalElement,{
      "::before":{
        display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",
        backgroundImage:'url("/assets/shared-letterhead.png")',content:""
      },
      "::after":{
        display:"inline",visibility:"visible",contentVisibility:"visible",opacity:"1",
        backgroundImage:'url("/assets/optional-decoration.png")',content:""
      }
    }]
  ]);
  const requested=[];
  class MockImage{
    set src(value){this.source=value;requested.push(value);}
    decode(){return Promise.reject(new Error("missing invoice artwork"));}
  }
  const documentRef={
    baseURI:"https://billing.example/preview.html",
    images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?elements:[],
    defaultView:{
      Image:MockImage,
      getComputedStyle:(element,pseudo)=>{
        if(pseudo)return styles.get(element)?.[pseudo]||{
          display:"none",visibility:"hidden",contentVisibility:"visible",
          opacity:"1",backgroundImage:"none",content:"none"
        };
        return {
          display:"block",visibility:"visible",contentVisibility:"visible",
          opacity:"1",backgroundImage:"none",content:"none"
        };
      }
    }
  };

  const result=await waitForInvoicePreviewAssets(documentRef,{timeoutMs:50});
  const warnings=buildInvoicePreviewAssetWarnings(result);
  const requiredWarning=warnings.find(item=>item.id==="required-css-background-assets-failed");
  const optionalWarning=warnings.find(item=>item.id==="css-background-assets-failed");

  assert.equal(result.backgroundImageCount,2,
    "a shared CSS image URL must be checked once even when both pseudo-elements use it");
  assert.equal(result.failedBackgroundImageCount,2);
  assert.equal(result.failedRequiredBackgroundImageCount,1,
    "the shared URL must retain its required status when a required element references it");
  assert.deepEqual(requested.sort(),[
    "https://billing.example/assets/optional-decoration.png",
    "https://billing.example/assets/shared-letterhead.png"
  ]);
  assert.equal(requiredWarning?.severity,"error",
    "a failed required pseudo-element background must block invoice printing");
  assert.equal(optionalWarning?.severity,"warning",
    "an independent failed decorative pseudo-element must remain non-blocking");
});


test("CSS image-set readiness validates only the resolution selected for the current device scale",async()=>{
  const makeDocument=devicePixelRatio=>{
    const element={backgroundImage:'image-set(url("/assets/letterhead-1x.png") 1x, url("/assets/letterhead-2x.png") 2x)'};
    const requested=[];
    class MockImage{
      set src(value){this.source=value;requested.push(value);}
      decode(){
        return this.source.includes("-"+devicePixelRatio+"x.png")
          ?Promise.resolve()
          :Promise.reject(new Error("an unselected density file is unavailable"));
      }
    }
    return {
      documentRef:{
        baseURI:"https://billing.example/preview.html",
        images:[],
        querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[element]:[],
        defaultView:{
          Image:MockImage,
          devicePixelRatio,
          getComputedStyle:item=>({
            display:"block",visibility:"visible",contentVisibility:"visible",
            opacity:"1",backgroundImage:item.backgroundImage||"none",content:"none"
          })
        }
      },
      requested
    };
  };

  const oneX=makeDocument(1);
  const oneXResult=await waitForInvoicePreviewAssets(oneX.documentRef,{timeoutMs:50});
  assert.equal(oneXResult.backgroundImageCount,1);
  assert.equal(oneXResult.failedBackgroundImageCount,0);
  assert.deepEqual(oneX.requested,["https://billing.example/assets/letterhead-1x.png"]);

  const twoX=makeDocument(2);
  const twoXResult=await waitForInvoicePreviewAssets(twoX.documentRef,{timeoutMs:50});
  assert.equal(twoXResult.backgroundImageCount,1);
  assert.equal(twoXResult.failedBackgroundImageCount,0);
  assert.deepEqual(twoX.requested,["https://billing.example/assets/letterhead-2x.png"]);
});

test("CSS image-set selects the nearest available higher density and falls back to the highest lower density",async()=>{
  const makeDocument=devicePixelRatio=>{
    const element={backgroundImage:'-webkit-image-set(url("/assets/paper-1x.png") 1x, url("/assets/paper-2x.png") 2x)'};
    const requested=[];
    class MockImage{
      set src(value){this.source=value;requested.push(value);}
      decode(){return Promise.resolve();}
    }
    return {
      documentRef:{
        baseURI:"https://billing.example/preview.html",images:[],
        querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[element]:[],
        defaultView:{
          Image:MockImage,devicePixelRatio,
          getComputedStyle:item=>({
            display:"block",visibility:"visible",contentVisibility:"visible",
            opacity:"1",backgroundImage:item.backgroundImage||"none",content:"none"
          })
        }
      },
      requested
    };
  };
  const between=makeDocument(1.5);
  const betweenResult=await waitForInvoicePreviewAssets(between.documentRef,{timeoutMs:50});
  assert.equal(betweenResult.backgroundImageCount,1);
  assert.deepEqual(between.requested,["https://billing.example/assets/paper-2x.png"]);

  const above=makeDocument(3);
  const aboveResult=await waitForInvoicePreviewAssets(above.documentRef,{timeoutMs:50});
  assert.equal(aboveResult.backgroundImageCount,1);
  assert.deepEqual(above.requested,["https://billing.example/assets/paper-2x.png"]);
});


test("CSS image-set with MIME type hints uses a conservative fallback instead of guessing browser format support",async()=>{
  const element={
    backgroundImage:'image-set(url("/assets/paper.png") 1x type("image/png"), url("/assets/paper.avif") 2x type("image/avif"))'
  };
  const requested=[];
  class MockImage{
    set src(value){this.source=value;requested.push(value);}
    decode(){return Promise.resolve();}
  }
  const result=await waitForInvoicePreviewAssets({
    baseURI:"https://billing.example/preview.html",images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[element]:[],
    defaultView:{
      Image:MockImage,devicePixelRatio:1,
      getComputedStyle:item=>({
        display:"block",visibility:"visible",contentVisibility:"visible",
        opacity:"1",backgroundImage:item.backgroundImage,content:"none"
      })
    }
  },{timeoutMs:50});

  assert.equal(result.backgroundImageCount,2,
    "MIME-hinted candidates remain visible to the fallback scanner when their browser support cannot be inferred safely");
  assert.deepEqual(requested.sort(),[
    "https://billing.example/assets/paper.avif",
    "https://billing.example/assets/paper.png"
  ]);
});


test("literal CSS pseudo-element text containing url and image-set syntax is not treated as image assets",async()=>{
  const element={backgroundImage:'url("/assets/real-letterhead.png")'};
  const requested=[];
  class MockImage{
    set src(value){this.source=value;requested.push(value);}
    decode(){return Promise.resolve();}
  }
  const documentRef={
    baseURI:"https://billing.example/preview.html",
    images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[element]:[],
    defaultView:{
      Image:MockImage,
      devicePixelRatio:2,
      getComputedStyle:(item,pseudo)=>{
        if(pseudo==="::before"){
          return {
            display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",
            backgroundImage:"none",
            content:'"Example text: url(/assets/not-an-image.png) image-set(url(/assets/not-1x.png) 1x, url(/assets/not-2x.png) 2x)"'
          };
        }
        return {
          display:"block",visibility:"visible",contentVisibility:"visible",opacity:"1",
          backgroundImage:item.backgroundImage||"none",content:"none"
        };
      }
    }
  };
  const result=await waitForInvoicePreviewAssets(documentRef,{timeoutMs:50});
  assert.equal(result.backgroundImageCount,1,
    "only a real CSS image function should be counted as a print asset");
  assert.equal(result.failedBackgroundImageCount,0);
  assert.deepEqual(requested,["https://billing.example/assets/real-letterhead.png"]);
});


test("CSS image-set parses escaped parentheses and commas inside unquoted URL candidates",async()=>{
  const slash=String.fromCharCode(92);
  const element={
    backgroundImage:
      "image-set(url(/assets/letterhead"+slash+",final"+slash+")1x.png) 1x, "+
      "url(/assets/letterhead"+slash+",final"+slash+")2x.png) 2x)"
  };
  const requested=[];
  class MockImage{
    set src(value){this.source=value;requested.push(value);}
    decode(){return Promise.resolve();}
  }
  const result=await waitForInvoicePreviewAssets({
    baseURI:"https://billing.example/preview.html",
    images:[],
    querySelectorAll:selector=>selector===".design-sheet, .design-sheet *"?[element]:[],
    defaultView:{
      Image:MockImage,
      devicePixelRatio:2,
      getComputedStyle:item=>({
        display:"block",visibility:"visible",contentVisibility:"visible",
        opacity:"1",backgroundImage:item.backgroundImage||"none",content:"none"
      })
    }
  },{timeoutMs:50});

  assert.equal(result.backgroundImageCount,1,
    "escaped commas and closing parentheses must not split or truncate a CSS candidate");
  assert.equal(result.failedBackgroundImageCount,0);
  assert.deepEqual(requested,[
    "https://billing.example/assets/letterhead,final)2x.png"
  ]);
});
