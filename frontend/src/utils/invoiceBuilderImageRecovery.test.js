import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");

test("actual print findings offer direct replacement for missing, broken and low-resolution image elements",()=>{
  assert.ok(builder.includes('const canReplaceImage=issueBlock?.type==="image"&&'));
  assert.ok(builder.includes('/^(missing-image-source|broken-image|low-resolution-image)-/.test(String(issue.id||""))'));
  assert.ok(builder.includes('>Replace image</button>'));
  assert.ok(builder.includes('imageReplacementTargetRef.current=issue.blockId;'));
  assert.ok(builder.includes('elementImageRef.current?.click();'));
});

test("replacing an image updates the existing block without changing its layout or image settings",()=>{
  const start=builder.indexOf("const handleElementImageUpload=file=>{");
  const end=builder.indexOf("const handleUpload=async file=>",start);
  assert.ok(start>=0&&end>start,"The image upload handler must remain discoverable.");
  const handler=builder.slice(start,end);
  assert.ok(handler.includes('block.id===replacementTargetId&&block.type==="image"'));
  assert.ok(handler.includes("updateBlock(replacementTargetId,{"));
  assert.ok(handler.includes("imageUrl,"));
  assert.ok(handler.includes('label:file.name||target.label||"Image"'));
  assert.ok(handler.includes("selectSingleBlock(replacementTargetId);"));
  assert.ok(handler.includes("closeActualPrintPreview();"));
  assert.ok(handler.includes("setMessage(\"Image replaced."));
  const replacement=handler.slice(handler.indexOf("updateBlock(replacementTargetId,{"),
    handler.indexOf("});",handler.indexOf("updateBlock(replacementTargetId,{"))+3);
  for(const layoutProperty of ["x:","y:","w:","h:","fontSize:","imageFit:"]){
    assert.equal(replacement.includes(layoutProperty),false,
      "Replacing an image must not overwrite "+layoutProperty+" on the existing element.");
  }
});

test("choosing a new image clears any replacement target and still adds a new element",()=>{
  assert.ok(builder.includes('onClick={()=>{imageReplacementTargetRef.current="";elementImageRef.current?.click();}}'));
  const start=builder.indexOf("const handleElementImageUpload=file=>{");
  const end=builder.indexOf("const handleUpload=async file=>",start);
  const handler=builder.slice(start,end);
  assert.ok(handler.includes('addBlock("image","",findOpenPalettePosition(20,14),{w:20,h:14}'));
  assert.ok(handler.indexOf('if(replacementTargetId){')<handler.indexOf('addBlock("image"'),
    "The selected element should be replaced instead of adding a duplicate image.");
});

test("image replacement validates file type and size and leaves the input ready for retry",()=>{
  const start=builder.indexOf("const handleElementImageUpload=file=>{");
  const end=builder.indexOf("const handleUpload=async file=>",start);
  const handler=builder.slice(start,end);
  assert.ok(handler.indexOf('elementImageRef.current.value="";')<handler.indexOf("const allowed="),
    "The file input must reset before validation so the same file can be selected again.");
  assert.ok(handler.includes('["image/png","image/jpeg","image/webp","image/gif"]'));
  assert.ok(handler.includes("Number(file.size)>180*1024"));
  assert.ok(handler.includes("reader.onerror=()=>{"));
  assert.ok(handler.includes("reader.onabort=()=>{"));
  assert.ok(handler.includes("setElementImageLoading(false);"));
});
