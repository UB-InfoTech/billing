const hasInvoiceBackgroundSignature=(buffer,mimeType)=>{
  if(!Buffer.isBuffer(buffer))return false;
  const type=String(mimeType||"").toLowerCase();
  if(type==="application/pdf")return buffer.length>=5&&buffer.subarray(0,5).toString("ascii")==="%PDF-";
  if(type==="image/png")return buffer.length>=8&&buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(type==="image/jpeg")return buffer.length>=3&&buffer[0]===255&&buffer[1]===216&&buffer[2]===255;
  if(type==="image/webp")return buffer.length>=12&&buffer.subarray(0,4).toString("ascii")==="RIFF"&&buffer.subarray(8,12).toString("ascii")==="WEBP";
  return false;
};


const PNG_CRC_TABLE=Uint32Array.from({length:256},(_,index)=>{
  let value=index;
  for(let bit=0;bit<8;bit+=1)value=(value>>>1)^((value&1)?0xedb88320:0);
  return value>>>0;
});

const getPngDimensions=buffer=>{
  let offset=8;
  let width=0,height=0,hasHeader=false,hasImageData=false;
  while(offset<buffer.length){
    if(buffer.length-offset<12)return null;
    const chunkLength=buffer.readUInt32BE(offset);
    if(chunkLength>buffer.length-offset-12)return null;
    const chunkType=buffer.toString("ascii",offset+4,offset+8);
    const dataStart=offset+8;
    const crcOffset=dataStart+chunkLength;
    let crc=0xffffffff;
    for(let index=offset+4;index<crcOffset;index+=1){
      crc=PNG_CRC_TABLE[(crc^buffer[index])&0xff]^(crc>>>8);
    }
    if(((crc^0xffffffff)>>>0)!==buffer.readUInt32BE(crcOffset))return null;

    if(!hasHeader){
      if(chunkType!=="IHDR"||chunkLength!==13)return null;
      width=buffer.readUInt32BE(dataStart);
      height=buffer.readUInt32BE(dataStart+4);
      if(width<=0||height<=0)return null;
      hasHeader=true;
    }else if(chunkType==="IHDR"){
      return null;
    }
    if(chunkType==="IDAT"&&chunkLength>0)hasImageData=true;
    if(chunkType==="IEND"){
      if(chunkLength!==0||!hasImageData||crcOffset+4!==buffer.length)return null;
      return {width,height};
    }
    offset=crcOffset+4;
  }
  return null;
};

const getWebpDimensions=buffer=>{
  if(buffer.length<20||buffer.readUInt32LE(4)!==buffer.length-8)return null;
  let offset=12,width=0,height=0,hasImageData=false;
  while(offset+8<=buffer.length){
    const chunkType=buffer.toString("ascii",offset,offset+4);
    const chunkLength=buffer.readUInt32LE(offset+4);
    const dataStart=offset+8;
    if(chunkLength>buffer.length-dataStart)return null;

    if(chunkType==="VP8X"&&chunkLength>=10){
      width=1+buffer[dataStart+4]+(buffer[dataStart+5]<<8)+(buffer[dataStart+6]<<16);
      height=1+buffer[dataStart+7]+(buffer[dataStart+8]<<8)+(buffer[dataStart+9]<<16);
    }else if(chunkType==="VP8 "&&chunkLength>=10&&
      buffer[dataStart+3]===0x9d&&buffer[dataStart+4]===0x01&&buffer[dataStart+5]===0x2a){
      width=buffer.readUInt16LE(dataStart+6)&0x3fff;
      height=buffer.readUInt16LE(dataStart+8)&0x3fff;
      hasImageData=width>0&&height>0;
    }else if(chunkType==="VP8L"&&chunkLength>=5&&buffer[dataStart]===0x2f){
      width=1+buffer[dataStart+1]+((buffer[dataStart+2]&0x3f)<<8);
      height=1+((buffer[dataStart+2]>>6)&0x03)+(buffer[dataStart+3]<<2)+((buffer[dataStart+4]&0x0f)<<10);
      hasImageData=width>0&&height>0;
    }

    if((chunkType==="VP8 "||chunkType==="VP8L")&&width>0&&height>0)hasImageData=true;
    offset=dataStart+chunkLength+(chunkLength%2);
  }
  return width>0&&height>0&&hasImageData?{width,height}:null;
};

const getInvoiceBackgroundImageDimensions=(buffer,mimeType)=>{
  if(!Buffer.isBuffer(buffer))return null;
  const type=String(mimeType||"").toLowerCase();
  if(type==="image/png"){
    if(buffer.length<8||!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return null;
    return getPngDimensions(buffer);
  }
  if(type==="image/webp"&&buffer.subarray(0,4).toString("ascii")==="RIFF"&&
    buffer.subarray(8,12).toString("ascii")==="WEBP"){
    return getWebpDimensions(buffer);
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

