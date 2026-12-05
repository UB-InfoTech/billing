export function createRequestVersionTracker(){
  let currentVersion=0;
  return {
    next(){
      currentVersion+=1;
      return currentVersion;
    },
    isCurrent(version){
      return version===currentVersion;
    },
    invalidate(){
      currentVersion+=1;
      return currentVersion;
    }
  };
}
