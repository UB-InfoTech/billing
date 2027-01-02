export const normalizeRequestedResources=(resources=[])=>Array.from(new Set(
  (Array.isArray(resources)?resources:[])
    .map(resource=>String(resource??"").trim())
    .filter(resource=>resource&&resource.toLowerCase()!=="none")
));

export const getRequestedResourcesSignature=(resources=[])=>
  JSON.stringify(normalizeRequestedResources(resources));
