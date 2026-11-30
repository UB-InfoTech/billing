function getInvoiceCanvasScaleSettings(availableWidth,pageWidth,{isMobile=false,orientation="portrait"}={}) {
  const width=Number(availableWidth);
  const page=Number(pageWidth);
  const safeWidth=Number.isFinite(width)&&width>0?width:320;
  const safePage=Number.isFinite(page)&&page>0?page:794;
  const fitScale=Math.max(0.25,Math.min(1,safeWidth/safePage));
  // Keep the full page comfortable to edit while reducing unnecessary
  // horizontal scrolling in narrower desktop workspaces. Phone defaults
  // remain slightly larger because the user can choose Fit width explicitly.
  const readableFloor=orientation==="landscape"?(isMobile?0.62:0.68):(isMobile?0.76:0.82);
  const readableScale=Math.min(1,Math.max(fitScale,readableFloor));
  return {fitScale,readableScale};
}

export {getInvoiceCanvasScaleSettings};
