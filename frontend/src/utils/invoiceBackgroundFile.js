export async function verifyInvoiceBackgroundImageFile(file){
  if(!file||typeof file.arrayBuffer!=="function"||!Number(file.size)){
    throw new Error("Choose a non-empty JPG, PNG or WebP image.");
  }
  if(typeof Image==="undefined"||typeof URL?.createObjectURL!=="function"){
    throw new Error("This browser cannot verify the imported image. Try a current browser or export the image again.");
  }
  let objectUrl="";
  let image=null;
  try{
    objectUrl=URL.createObjectURL(file);
    image=new Image();
    image.decoding="async";
    await new Promise((resolve,reject)=>{
      image.onload=resolve;
      image.onerror=()=>reject(new Error("Image decoding failed."));
      image.src=objectUrl;
    });
    if(!(image.naturalWidth>0&&image.naturalHeight>0)){
      throw new Error("The image has no readable pixels.");
    }
    if(typeof image.decode==="function")await image.decode();
    return {width:image.naturalWidth,height:image.naturalHeight};
  }catch{
    throw new Error("This image could not be opened. Choose a valid JPG, PNG or WebP file.");
  }finally{
    if(image){
      image.onload=null;
      image.onerror=null;
      image.src="";
    }
    if(objectUrl)URL.revokeObjectURL(objectUrl);
  }
}

