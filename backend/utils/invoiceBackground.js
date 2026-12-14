const hasInvoiceBackgroundSignature=(buffer,mimeType)=>{
  if(!Buffer.isBuffer(buffer))return false;
  const type=String(mimeType||"").toLowerCase();
  if(type==="application/pdf")return buffer.length>=5&&buffer.subarray(0,5).toString("ascii")==="%PDF-";
  if(type==="image/png")return buffer.length>=8&&buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(type==="image/jpeg")return buffer.length>=3&&buffer[0]===255&&buffer[1]===216&&buffer[2]===255;
  if(type==="image/webp")return buffer.length>=12&&buffer.subarray(0,4).toString("ascii")==="RIFF"&&buffer.subarray(8,12).toString("ascii")==="WEBP";
  return false;
};


const getInvoiceBackgroundImageDimensions=(buffer,mimeType)=>{
  if(!Buffer.isBuffer(buffer))return null;
  const type=String(mimeType||"").toLowerCase();
  if(type==="image/png"){
    if(buffer.length<24||!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
      buffer.readUInt32BE(8)!==13||buffer.subarray(12,16).toString("ascii")!=="IHDR")return null;
    const width=buffer.readUInt32BE(16);
    const height=buffer.readUInt32BE(20);
    return width>0&&height>0?{width,height}:null;
  }
  if(type!=="image/webp"||buffer.length<25||
    buffer.subarray(0,4).toString("ascii")!=="RIFF"||
    buffer.subarray(8,12).toString("ascii")!=="WEBP")return null;
  const chunk=buffer.subarray(12,16).toString("ascii");
  const chunkLength=buffer.readUInt32LE(16);
  if(chunkLength>buffer.length-20)return null;
  if(chunk==="VP8X"&&chunkLength>=10&&buffer.length>=30){
    const width=1+buffer[24]+(buffer[25]<<8)+(buffer[26]<<16);
    const height=1+buffer[27]+(buffer[28]<<8)+(buffer[29]<<16);
    return {width,height};
  }
  if(chunk==="VP8 "&&chunkLength>=10&&buffer.length>=30&&
    buffer[23]===0x9d&&buffer[24]===0x01&&buffer[25]===0x2a){
    const width=buffer.readUInt16LE(26)&0x3fff;
    const height=buffer.readUInt16LE(28)&0x3fff;
    return width>0&&height>0?{width,height}:null;
  }
  if(chunk==="VP8L"&&chunkLength>=5&&buffer.length>=25&&buffer[20]===0x2f){
    const width=1+buffer[21]+((buffer[22]&0x3f)<<8);
    const height=1+((buffer[22]>>6)&0x03)+(buffer[23]<<2)+((buffer[24]&0x0f)<<10);
    return {width,height};
  }
  return null;
};

const isInvoicePrintImageWithinLimits=dimensions=>{
  const width=Number(dimensions?.width);
  const height=Number(dimensions?.height);
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0)return false;
  const longEdge=Math.max(width,height);
  const shortEdge=Math.min(width,height);
  return longEdge<=3600&&shortEdge<=2600&&width*height<=3600*2600;
};

module.exports={hasInvoiceBackgroundSignature,getInvoiceBackgroundImageDimensions,isInvoicePrintImageWithinLimits};

