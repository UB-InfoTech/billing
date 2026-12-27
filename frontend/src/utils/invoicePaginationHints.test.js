import test from "node:test";
import assert from "node:assert/strict";
import { analyzeInvoicePagination, applyMeasuredPageRebalanceMoves, buildMeasuredPageRebalancePlan, hasMeasuredInvoicePageBalanceImproved, rollbackMeasuredPageRebalanceMoves } from "./invoicePaginationHints.js";

const px = mm => mm * 96 / 25.4;
const row = (itemNumber, heightMm, overrides = {}) => {
  const height=px(heightMm);
  const top=100+(itemNumber-1)*200;
  const left=20;
  const right=680;
  const bottom=top+height;
  return {
    itemNumber,
    height,
    top,
    bottom,
    left,
    right,
    geometryAvailable:true,
    layoutGeometryAvailable:true,
    renderedFragments:[{
      left,top,right,bottom,width:right-left,height:bottom-top
    }],
    renderedFragmentCount:1,
    cellOverflowAxes:[],
    ...overrides
  };
};
const page = (pageNumber, capacityMm, itemRows) => {
  let nextTop=100;
  const rows=itemRows.map(source=>{
    const height=Number(source?.height);
    const itemNumber=Number(source?.itemNumber);
    const defaultTop=100+(itemNumber-1)*200;
    const defaultBottom=defaultTop+height;
    const fragment=Array.isArray(source?.renderedFragments)?source.renderedFragments[0]:null;
    const hasDefaultGeometry=Number(source?.left)===20&&
      Number(source?.right)===680&&Number(source?.top)===defaultTop&&
      Number(source?.bottom)===defaultBottom&&
      Number(fragment?.left)===20&&Number(fragment?.top)===defaultTop&&
      Number(fragment?.right)===680&&Number(fragment?.bottom)===defaultBottom;
    if(!hasDefaultGeometry)return source;
    const top=nextTop;
    const bottom=top+height;
    nextTop=bottom+8;
    return {
      ...source,
      top,bottom,
      renderedFragments:[{
        left:20,top,right:680,bottom,width:660,height:bottom-top
      }]
    };
  });
  return {
    pageNumber,
    itemCapacityMm:capacityMm,
    blocks:[{
      id:"items-"+pageNumber,
      type:"items_table",
      bounds:{left:0,top:0,right:700,bottom:2200},
      tableBounds:{left:0,top:0,right:700,bottom:2200},
      headerPresent:true,
      headerVisible:true,
      headerHeightPx:50,
      rows
    }]
  };
};

test("actual page balance is accepted only when browser-measured utilization spread improves",()=>{
  const before=[
    {pageNumber:1,itemCount:3,firstItemNumber:1,lastItemNumber:3,itemCapacityMm:100,renderedItemHeightMm:60},
    {pageNumber:2,itemCount:1,firstItemNumber:4,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:20}
  ];
  const improved=[
    {pageNumber:1,itemCount:2,firstItemNumber:1,lastItemNumber:2,itemCapacityMm:100,renderedItemHeightMm:40},
    {pageNumber:2,itemCount:2,firstItemNumber:3,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:40}
  ];
  const unchanged=[
    {pageNumber:1,itemCount:3,firstItemNumber:1,lastItemNumber:3,itemCapacityMm:100,renderedItemHeightMm:60},
    {pageNumber:2,itemCount:1,firstItemNumber:4,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:20}
  ];
  const worsened=[
    {pageNumber:1,itemCount:2,firstItemNumber:1,lastItemNumber:2,itemCapacityMm:100,renderedItemHeightMm:75},
    {pageNumber:2,itemCount:2,firstItemNumber:3,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:25}
  ];
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,improved),true);
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,unchanged),false);
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,worsened),false);
});

test("actual page balance ignores closing-only pages and rejects incomplete or mismatched measurements",()=>{
  const before=[
    {pageNumber:1,itemCount:3,firstItemNumber:1,lastItemNumber:3,itemCapacityMm:100,renderedItemHeightMm:60},
    {pageNumber:2,itemCount:1,firstItemNumber:4,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:20},
    {pageNumber:3,itemCount:0,itemCapacityMm:0,renderedItemHeightMm:0,closingOnly:true,firstItemNumber:0,lastItemNumber:0},
    {pageNumber:4,itemCount:1,itemCapacityMm:120,renderedItemHeightMm:100,expandedTableForItem:true,firstItemNumber:7,lastItemNumber:7}
  ];
  const after=[
    {pageNumber:1,itemCount:2,firstItemNumber:1,lastItemNumber:2,itemCapacityMm:100,renderedItemHeightMm:40},
    {pageNumber:2,itemCount:2,firstItemNumber:3,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:40},
    {pageNumber:3,itemCount:0,itemCapacityMm:0,renderedItemHeightMm:0,closingOnly:true,firstItemNumber:0,lastItemNumber:0},
    {pageNumber:4,itemCount:1,itemCapacityMm:120,renderedItemHeightMm:100,expandedTableForItem:true,firstItemNumber:7,lastItemNumber:7}
  ];
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,after),true);
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],renderedItemHeightMm:null},after[2],after[3]
  ]),false);
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],firstItemNumber:undefined,lastItemNumber:undefined},after[2],after[3]
  ]),false,"ordinary item pages require their measured item range");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],lastItemNumber:5},after[2],after[3]
  ]),false,"the measured item range must match the number of rows");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],after[2],{...after[3],firstItemNumber:undefined,lastItemNumber:undefined}
  ]),false,"expanded tall-item pages require their assigned item range");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],itemCapacityMm:80},after[2],after[3]
  ]),false);
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],itemCount:1},after[2],after[3]
  ]),false);
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],pageNumber:5},after[2],after[3]
  ]),false,"the physical item-page set must remain unchanged");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],{...after[1],pageNumber:1},after[2],after[3]
  ]),false,"duplicate physical item-page labels must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,after.slice(0,3)),false,
    "removing an expanded tall-item page must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],{...after[2],pageNumber:4},after[3]
  ]),false,"moving a closing-only page must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],{...after[2],closingOnly:false},after[3]
  ]),false,"changing the closing-only page role must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],{...after[2],reservedClosingSpaceMm:"not-measured"},after[3]
  ]),false,"invalid closing-space measurements must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],{...after[2],firstItemNumber:1,lastItemNumber:1},after[3]
  ]),false,"adding an item range to a no-item closing page must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],after[2],{...after[3],firstItemNumber:8,lastItemNumber:8}
  ]),false,"changing the actual item assigned to an expanded page must invalidate the comparison");
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,[
    after[0],after[1],after[2],{...after[3],renderedItemHeightMm:90}
  ]),false,"changing the measured height of an expanded tall-item page must invalidate the comparison");
});

test("actual page balance requires a meaningful reduction in utilization spread",()=>{
  const before=[
    {pageNumber:1,itemCount:2,firstItemNumber:1,lastItemNumber:2,itemCapacityMm:100,renderedItemHeightMm:50},
    {pageNumber:2,itemCount:2,firstItemNumber:3,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:48}
  ];
  const tinyChange=[
    {pageNumber:1,itemCount:2,firstItemNumber:1,lastItemNumber:2,itemCapacityMm:100,renderedItemHeightMm:49.8},
    {pageNumber:2,itemCount:2,firstItemNumber:3,lastItemNumber:4,itemCapacityMm:100,renderedItemHeightMm:48.2}
  ];
  assert.equal(hasMeasuredInvoicePageBalanceImproved(before,tinyChange),false);
});

test("measured page rebalance does not propose a local move that leaves whole-invoice balance unchanged",()=>{
  const pages=[
    page(1,100,[row(1,90)]),
    page(2,100,[row(2,50),row(3,10)]),
    page(3,100,[row(4,30)]),
    page(4,100,[row(5,10)])
  ];
  const plan=buildMeasuredPageRebalancePlan(pages);
  assert.deepEqual(plan.moves,[],
    "improving only the middle page pair while the invoice-wide utilization spread stays unchanged must not offer a misleading balance action");
});

test("partial measured page moves retain enough information to restore every earlier row",()=>{
  const makeRow=itemNumber=>({
    itemNumber,parentNode:null,
    getAttribute(name){return name==="data-item-number"?String(itemNumber):null;},
    get nextSibling(){
      const siblings=this.parentNode?.children||[];
      const index=siblings.indexOf(this);
      return index>=0?siblings[index+1]||null:null;
    }
  });
  const makeBody=rows=>{
    const body={children:[]};
    Object.defineProperty(body,"firstElementChild",{get:()=>body.children[0]||null});
    body.querySelectorAll=selector=>selector==="tr[data-item-number]"?body.children.slice():[];
    body.insertBefore=(row,reference)=>{
      if(reference&&reference.parentNode!==body)throw new Error("Invalid sibling reference");
      if(row.parentNode){
        const previous=row.parentNode.children.indexOf(row);
        if(previous>=0)row.parentNode.children.splice(previous,1);
      }
      const index=reference?body.children.indexOf(reference):body.children.length;
      body.children.splice(index,0,row);
      row.parentNode=body;
      return row;
    };
    body.appendChild=row=>body.insertBefore(row,null);
    rows.forEach(row=>body.appendChild(row));
    return body;
  };
  const sourceBody=makeBody([makeRow(1),makeRow(2)]);
  const targetBody=makeBody([makeRow(3)]);
  const makeSheet=(pageNumber,body)=>({
    getAttribute:name=>name==="data-page-number"?String(pageNumber):null,
    querySelector:selector=>selector==='.design-block[data-block-type="items_table"] .design-items tbody'
      ?body:null
  });
  const firstSheet=makeSheet(1,sourceBody);
  const secondSheet=makeSheet(2,targetBody);
  const documentRef={querySelectorAll:selector=>selector===".design-sheet"
    ?[firstSheet,secondSheet]:[]};
  const nonBoundary=applyMeasuredPageRebalanceMoves(documentRef,[
    {fromPageNumber:1,toPageNumber:2,itemNumber:1}
  ]);
  assert.equal(nonBoundary.complete,false,
    "a row that is no longer at the measured source boundary must not move");
  assert.equal(nonBoundary.appliedMoves.length,0);
  assert.deepEqual(sourceBody.children.map(row=>row.itemNumber),[1,2]);
  assert.deepEqual(targetBody.children.map(row=>row.itemNumber),[3]);

  const result=applyMeasuredPageRebalanceMoves(documentRef,[
    {fromPageNumber:1,toPageNumber:2,itemNumber:2},
    {fromPageNumber:1,toPageNumber:2,itemNumber:99}
  ]);
  assert.equal(result.complete,false);
  assert.equal(result.appliedMoves.length,1);
  assert.equal(result.changedSheets.length,2);
  assert.deepEqual(sourceBody.children.map(row=>row.itemNumber),[1]);
  assert.deepEqual(targetBody.children.map(row=>row.itemNumber),[2,3]);
  const rollback=rollbackMeasuredPageRebalanceMoves(result.appliedMoves);
  assert.deepEqual(rollback,{complete:true,restoredCount:1});
  assert.deepEqual(sourceBody.children.map(row=>row.itemNumber),[1,2]);
  assert.deepEqual(targetBody.children.map(row=>row.itemNumber),[3]);
});

test("measured page application moves a backward boundary row to the page end and restores it",()=>{
  const makeRow=itemNumber=>({
    itemNumber,parentNode:null,
    getAttribute:name=>name==="data-item-number"?String(itemNumber):null,
    get nextSibling(){
      const siblings=this.parentNode?.children||[];
      const index=siblings.indexOf(this);
      return index>=0?siblings[index+1]||null:null;
    }
  });
  const makeBody=rows=>{
    const body={children:[]};
    Object.defineProperty(body,"firstElementChild",{get:()=>body.children[0]||null});
    body.querySelectorAll=selector=>selector==="tr[data-item-number]"?body.children.slice():[];
    body.insertBefore=(row,reference)=>{
      if(reference&&reference.parentNode!==body)throw new Error("Invalid sibling reference");
      if(row.parentNode){
        const previous=row.parentNode.children.indexOf(row);
        if(previous>=0)row.parentNode.children.splice(previous,1);
      }
      const index=reference?body.children.indexOf(reference):body.children.length;
      body.children.splice(index,0,row);
      row.parentNode=body;
      return row;
    };
    body.appendChild=row=>body.insertBefore(row,null);
    rows.forEach(row=>body.appendChild(row));
    return body;
  };
  const previousBody=makeBody([makeRow(1),makeRow(2)]);
  const nextBody=makeBody([makeRow(3),makeRow(4)]);
  const makeSheet=(pageNumber,body)=>({
    getAttribute:name=>name==="data-page-number"?String(pageNumber):null,
    querySelector:selector=>selector==='.design-block[data-block-type="items_table"] .design-items tbody'
      ?body:null
  });
  const documentRef={querySelectorAll:selector=>selector===".design-sheet"
    ?[makeSheet(1,previousBody),makeSheet(2,nextBody)]:[]};
  const result=applyMeasuredPageRebalanceMoves(documentRef,[{
    fromPageNumber:2,toPageNumber:1,itemNumber:3,targetPosition:"end"
  }]);
  assert.equal(result.complete,true);
  assert.equal(result.appliedMoves.length,1);
  assert.deepEqual(previousBody.children.map(row=>row.itemNumber),[1,2,3]);
  assert.deepEqual(nextBody.children.map(row=>row.itemNumber),[4]);
  const rollback=rollbackMeasuredPageRebalanceMoves(result.appliedMoves);
  assert.deepEqual(rollback,{complete:true,restoredCount:1});
  assert.deepEqual(previousBody.children.map(row=>row.itemNumber),[1,2]);
  assert.deepEqual(nextBody.children.map(row=>row.itemNumber),[3,4]);
});

test("measured page application rejects non-adjacent and mismatched row moves",()=>{
  const makeDocument=pageItems=>{
    const makeRow=itemNumber=>({
      itemNumber,parentNode:null,
      getAttribute:name=>name==="data-item-number"?String(itemNumber):null,
      get nextSibling(){
        const siblings=this.parentNode?.children||[];
        const index=siblings.indexOf(this);
        return index>=0?siblings[index+1]||null:null;
      }
    });
    const sheets=pageItems.map((items,index)=>{
      const body={children:[]};
      Object.defineProperty(body,"firstElementChild",{get:()=>body.children[0]||null});
      body.querySelectorAll=selector=>selector==="tr[data-item-number]"?body.children.slice():[];
      body.insertBefore=(row,reference)=>{
        if(reference&&reference.parentNode!==body)throw new Error("Invalid sibling reference");
        if(row.parentNode){
          const previous=row.parentNode.children.indexOf(row);
          if(previous>=0)row.parentNode.children.splice(previous,1);
        }
        const targetIndex=reference?body.children.indexOf(reference):body.children.length;
        body.children.splice(targetIndex,0,row);
        row.parentNode=body;
        return row;
      };
      body.appendChild=row=>body.insertBefore(row,null);
      items.forEach(itemNumber=>body.appendChild(makeRow(itemNumber)));
      return {
        body,
        sheet:{
          getAttribute:name=>name==="data-page-number"?String(index+1):null,
          querySelector:selector=>selector==='.design-block[data-block-type="items_table"] .design-items tbody'
            ?body:null
        }
      };
    });
    return {
      documentRef:{querySelectorAll:selector=>selector===".design-sheet"
        ?sheets.map(item=>item.sheet):[]},
      bodies:sheets.map(item=>item.body)
    };
  };

  const nonAdjacent=makeDocument([[1,2],[3,4],[5,6]]);
  const nonAdjacentResult=applyMeasuredPageRebalanceMoves(nonAdjacent.documentRef,[
    {fromPageNumber:1,toPageNumber:3,itemNumber:2}
  ]);
  assert.equal(nonAdjacentResult.complete,false);
  assert.equal(nonAdjacentResult.appliedMoves.length,0);
  assert.deepEqual(nonAdjacent.bodies.map(body=>body.children.map(row=>row.itemNumber)),
    [[1,2],[3,4],[5,6]]);

  const wrongNeighbor=makeDocument([[1,2],[4,5]]);
  const wrongNeighborResult=applyMeasuredPageRebalanceMoves(wrongNeighbor.documentRef,[
    {fromPageNumber:1,toPageNumber:2,itemNumber:2}
  ]);
  assert.equal(wrongNeighborResult.complete,false);
  assert.equal(wrongNeighborResult.appliedMoves.length,0);
  assert.deepEqual(wrongNeighbor.bodies.map(body=>body.children.map(row=>row.itemNumber)),
    [[1,2],[4,5]]);

  const wrongDirection=makeDocument([[1,2],[3,4]]);
  const wrongDirectionResult=applyMeasuredPageRebalanceMoves(wrongDirection.documentRef,[
    {fromPageNumber:2,toPageNumber:1,itemNumber:3,targetPosition:"start"}
  ]);
  assert.equal(wrongDirectionResult.complete,false);
  assert.equal(wrongDirectionResult.appliedMoves.length,0);
  assert.deepEqual(wrongDirection.bodies.map(body=>body.children.map(row=>row.itemNumber)),
    [[1,2],[3,4]]);
});

test("page-balance rollback restores multiple forward moves in original row order",()=>{
  const makeRow=id=>({
    id,parentNode:null,
    get nextSibling(){
      const siblings=this.parentNode?.children||[];
      const index=siblings.indexOf(this);
      return index>=0?siblings[index+1]||null:null;
    }
  });
  const makeBody=rows=>{
    const body={children:[]};
    body.insertBefore=(row,reference)=>{
      if(reference&&reference.parentNode!==body)throw new Error("Invalid sibling reference");
      if(row.parentNode){
        const previous=row.parentNode.children.indexOf(row);
        if(previous>=0)row.parentNode.children.splice(previous,1);
      }
      const index=reference?body.children.indexOf(reference):body.children.length;
      body.children.splice(index,0,row);
      row.parentNode=body;
      return row;
    };
    body.appendChild=row=>body.insertBefore(row,null);
    rows.forEach(row=>body.appendChild(row));
    return body;
  };
  const rows=[1,2,3,4].map(makeRow);
  const source=makeBody(rows);
  const target=makeBody([makeRow(5)]);
  const applied=[];
  for(const row of [rows[1],rows[2]]){
    const originalNextSibling=row.nextSibling;
    applied.push({row,sourceBody:source,originalNextSibling});
    target.appendChild(row);
  }
  assert.deepEqual(source.children.map(row=>row.id),[1,4]);
  const result=rollbackMeasuredPageRebalanceMoves(applied);
  assert.deepEqual(result,{complete:true,restoredCount:2});
  assert.deepEqual(source.children.map(row=>row.id),[1,2,3,4]);
  assert.deepEqual(target.children.map(row=>row.id),[5]);
});

test("page-balance rollback restores multiple backward moves in original row order",()=>{
  const makeRow=id=>({
    id,parentNode:null,
    get nextSibling(){
      const siblings=this.parentNode?.children||[];
      const index=siblings.indexOf(this);
      return index>=0?siblings[index+1]||null:null;
    }
  });
  const makeBody=rows=>{
    const body={children:[]};
    body.insertBefore=(row,reference)=>{
      if(reference&&reference.parentNode!==body)throw new Error("Invalid sibling reference");
      if(row.parentNode){
        const previous=row.parentNode.children.indexOf(row);
        if(previous>=0)row.parentNode.children.splice(previous,1);
      }
      const index=reference?body.children.indexOf(reference):body.children.length;
      body.children.splice(index,0,row);
      row.parentNode=body;
      return row;
    };
    body.appendChild=row=>body.insertBefore(row,null);
    rows.forEach(row=>body.appendChild(row));
    return body;
  };
  const previousPage=makeBody([makeRow(1),makeRow(2)]);
  const nextRows=[makeRow(3),makeRow(4)];
  const nextPage=makeBody(nextRows);
  const applied=[];
  for(const row of nextRows.slice()){
    const originalNextSibling=row.nextSibling;
    applied.push({row,sourceBody:nextPage,originalNextSibling});
    previousPage.appendChild(row);
  }
  assert.deepEqual(previousPage.children.map(row=>row.id),[1,2,3,4]);
  const result=rollbackMeasuredPageRebalanceMoves(applied);
  assert.deepEqual(result,{complete:true,restoredCount:2});
  assert.deepEqual(previousPage.children.map(row=>row.id),[1,2]);
  assert.deepEqual(nextPage.children.map(row=>row.id),[3,4]);
});

test("page-balance rollback reports incomplete restoration instead of claiming success",()=>{
  assert.deepEqual(
    rollbackMeasuredPageRebalanceMoves([{row:null,sourceBody:null}]),
    {complete:false,restoredCount:0}
  );
  const insertionFailure=rollbackMeasuredPageRebalanceMoves([{
    row:{id:"moved-row"},
    sourceBody:{insertBefore(){throw new Error("simulated restore failure");}},
    originalNextSibling:null
  }]);
  assert.equal(insertionFailure.complete,false);
  assert.equal(insertionFailure.restoredCount,0);
  assert.match(insertionFailure.error?.message||"",/simulated restore failure/u);
  const missingAnchor=rollbackMeasuredPageRebalanceMoves([{
    row:{id:"missing-anchor-row"},
    sourceBody:{insertBefore(){throw new Error("must not invent an original position");}}
  }]);
  assert.equal(missingAnchor.complete,false);
  assert.equal(missingAnchor.restoredCount,0);
  assert.match(missingAnchor.error?.message||"",/was not recorded/u);
  const removedAnchor={parentNode:null};
  const staleAnchor=rollbackMeasuredPageRebalanceMoves([{
    row:{id:"stale-anchor-row"},
    sourceBody:{insertBefore(){throw new Error("must not append without the original position");}},
    originalNextSibling:removedAnchor
  }]);
  assert.equal(staleAnchor.complete,false);
  assert.equal(staleAnchor.restoredCount,0);
  assert.match(staleAnchor.error?.message||"",/original next-row position/u);
  assert.deepEqual(
    rollbackMeasuredPageRebalanceMoves([]),
    {complete:true,restoredCount:0}
  );
});

test("measured page rebalance can move a boundary row backward into earlier unused space", () => {
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30)]),
    page(2, 100, [row(2, 25), row(3, 35)])
  ]);

  assert.deepEqual(plan.moves.map(move => ({
    itemNumber: move.itemNumber,
    from: move.fromPageNumber,
    to: move.toPageNumber,
    targetPosition: move.targetPosition
  })), [{
    itemNumber: 2,
    from: 2,
    to: 1,
    targetPosition: "end"
  }]);
  assert.deepEqual(plan.pages.map(itemPage => itemPage.itemNumbers), [[1, 2], [3]]);
  assert.deepEqual(plan.pages.flatMap(itemPage => itemPage.itemNumbers), [1, 2, 3]);
});

test("measured page rebalance still moves rows forward when the earlier page is fuller", () => {
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 50), row(2, 20)]),
    page(2, 100, [row(3, 40)])
  ]);

  assert.equal(plan.moves.length, 1);
  assert.deepEqual(plan.moves[0], {
    itemNumber: 2,
    fromPageNumber: 1,
    toPageNumber: 2,
    rowHeightMm: 20
  });
  assert.deepEqual(plan.pages.map(itemPage => itemPage.itemNumbers), [[1], [2, 3]]);
});

test("bidirectional balancing never empties a page or splits the invoice item sequence", () => {
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 20), row(2, 20)]),
    page(2, 100, [row(3, 20), row(4, 50)]),
    page(3, 100, [row(5, 25), row(6, 25)])
  ]);

  const itemNumbers = plan.pages.flatMap(itemPage => itemPage.itemNumbers);
  assert.deepEqual(itemNumbers, [1, 2, 3, 4, 5, 6]);
  assert.ok(plan.pages.every(itemPage => itemPage.itemNumbers.length > 0));
  assert.ok(plan.moves.every(move =>
    Math.abs(move.fromPageNumber - move.toPageNumber) === 1 &&
    ["start", "end"].includes(move.targetPosition || "start")
  ));
});

test("measured page rebalance refuses pages with invalid numbering or incomplete row measurements", () => {
  const outOfSequencePages = [
    page(1, 100, [row(1, 30), row(2, 20)]),
    page(3, 100, [row(3, 20), row(4, 30)])
  ];
  assert.deepEqual(
    buildMeasuredPageRebalancePlan(outOfSequencePages).moves,
    []
  );

  const incomplete = row(2, 20);
  incomplete.geometryAvailable = false;
  const unsafe = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30), incomplete]),
    page(2, 100, [row(3, 20), row(4, 30)])
  ]);
  assert.deepEqual(unsafe.moves, []);
});


test("measured page rebalance refuses multiple item tables even when a move would otherwise improve balance", () => {
  const first = page(1, 100, [row(1, 65), row(2, 20)]);
  first.blocks.push({ id: "items-extra", type: "items_table", rows: [] });
  const plan = buildMeasuredPageRebalancePlan([
    first,
    page(2, 100, [row(3, 10), row(4, 10)])
  ]);

  assert.deepEqual(plan.moves, []);
  assert.deepEqual(plan.movedItemNumbers, []);
});


test("pagination audit warns when a measured item row is split across printed fragments", () => {
  const split = row(7, 24);
  split.renderedFragmentCount = 2;
  const warnings = analyzeInvoicePagination([page(1, 100, [split])]);
  const warning = warnings.find(item => item.id === "split-item-row-1-7");
  assert.ok(warning);
  assert.equal(warning.severity, "error");
  assert.equal(warning.renderedFragmentCount, 2);
  assert.equal(warning.fixable, false);
});

test("pagination audit warns for horizontal and vertical item-cell overflow without suggesting unsafe fixes", () => {
  const overflowing = row(3, 28);
  overflowing.cellOverflowAxes = ["x", "vertical", "x", "unknown"];
  const warnings = analyzeInvoicePagination([page(2, 100, [overflowing])]);
  const warning = warnings.find(item => item.id === "item-cell-overflow-2-3");
  assert.ok(warning);
  assert.equal(warning.severity, "error");
  assert.deepEqual(warning.overflowAxes, ["x", "vertical"]);
  assert.equal(warning.fixable, false);
});

test("pagination audit does not flag complete rows with no measured overflow", () => {
  const warnings = analyzeInvoicePagination([page(1, 100, [row(1, 28)])]);
  assert.equal(warnings.some(item => item.id.startsWith("split-item-row-") || item.id.startsWith("item-cell-overflow-")), false);
});

test("pagination audit warns when a measured item row extends beyond its owning table bounds", () => {
  const overflowing = row(5, 24);
  Object.assign(overflowing, { left: -3, top: 10, right: 710, bottom: 905 });
  const overflowingPage=page(4,100,[overflowing]);
  overflowingPage.blocks[0].bounds.bottom=900;
  const warnings = analyzeInvoicePagination([overflowingPage]);
  const warning = warnings.find(item => item.id === "item-row-outside-table-4-0-5");
  assert.ok(warning);
  assert.equal(warning.severity, "error");
  assert.deepEqual(warning.clippedEdges, ["left", "right", "bottom"]);
  assert.equal(warning.fixable, false);
});

test("pagination audit ignores rows fully inside table bounds and incomplete row rectangles", () => {
  const inside = row(1, 24);
  Object.assign(inside, { left: 1, top: 1, right: 699, bottom: 899 });
  const incomplete = row(2, 24);
  incomplete.left = 0;
  const warnings = analyzeInvoicePagination([page(1, 100, [inside, incomplete])]);
  assert.equal(warnings.some(item => item.id.startsWith("item-row-outside-table-")), false);
});


test("pagination audit catches missing item numbers across physical pages", () => {
  const warnings = analyzeInvoicePagination([
    page(1, 100, [row(1, 24), row(3, 24)]),
    page(2, 100, [row(4, 24)])
  ]);
  const warning = warnings.find(item => item.id === "printed-item-number-sequence");
  assert.ok(warning);
  assert.equal(warning.severity, "error");
  assert.match(warning.detail, /missing item numbers 2/);
  assert.equal(warning.fixable, false);
});

test("pagination audit catches duplicated and out-of-order printed item numbers", () => {
  const warnings = analyzeInvoicePagination([
    page(1, 100, [row(1, 24), row(2, 24), row(2, 24)]),
    page(2, 100, [row(4, 24), row(3, 24)])
  ]);
  const warning = warnings.find(item => item.id === "printed-item-number-sequence");
  assert.ok(warning);
  assert.match(warning.detail, /repeated item numbers 2/);
  assert.match(warning.detail, /out-of-order item numbers 3/);
  assert.doesNotMatch(warning.detail, /missing item numbers/,
    "item 3 is present later in the physical sequence, so it is out of order rather than missing");
});

test("pagination audit distinguishes genuinely missing rows from rows printed out of order", () => {
  const warnings = analyzeInvoicePagination([
    page(1, 100, [row(1, 24), row(3, 24), row(2, 24)])
  ]);
  const warning = warnings.find(item => item.id === "printed-item-number-sequence");
  assert.ok(warning);
  assert.match(warning.detail, /out-of-order item numbers 2/);
  assert.doesNotMatch(warning.detail, /missing item numbers/,
    "the complete set contains 1, 2 and 3 even though page order is wrong");

  const actuallyMissing = analyzeInvoicePagination([
    page(1, 100, [row(1, 24), row(3, 24)])
  ]).find(item => item.id === "printed-item-number-sequence");
  assert.ok(actuallyMissing);
  assert.match(actuallyMissing.detail, /missing item numbers 2/);
});

test("pagination audit does not assume numbering when row identifiers are not numeric", () => {
  const unnumbered = row(1, 24);
  unnumbered.itemNumber = "custom-line-A";
  const warnings = analyzeInvoicePagination([page(1, 100, [unnumbered])]);
  assert.equal(warnings.some(item => item.id === "printed-item-number-sequence"), false);
});

test("pagination audit reports a print sequence that starts after item one", () => {
  const warnings = analyzeInvoicePagination([page(1, 100, [row(2, 24), row(3, 24)])]);
  const warning = warnings.find(item => item.id === "printed-item-number-sequence");
  assert.ok(warning);
  assert.match(warning.detail, /missing item numbers 1/);
});

test("measured page rebalance refuses visually overlapping or out-of-order rows",()=>{
  const overlapFirst=row(1,30);
  const overlapSecond=row(2,25);
  overlapSecond.top=overlapFirst.top+20;
  overlapSecond.bottom=overlapSecond.top+overlapSecond.height;
  overlapSecond.renderedFragments=[{
    left:overlapSecond.left,top:overlapSecond.top,
    right:overlapSecond.right,bottom:overlapSecond.bottom,
    width:overlapSecond.right-overlapSecond.left,
    height:overlapSecond.bottom-overlapSecond.top
  }];
  const overlapping=buildMeasuredPageRebalancePlan([
    page(1,100,[overlapFirst,overlapSecond]),
    page(2,100,[row(3,20),row(4,30)])
  ]);
  assert.deepEqual(overlapping.moves,[]);

  const orderedFirst=row(1,30);
  const outOfOrderSecond=row(2,25);
  outOfOrderSecond.top=orderedFirst.top-10;
  outOfOrderSecond.bottom=outOfOrderSecond.top+outOfOrderSecond.height;
  outOfOrderSecond.renderedFragments=[{
    left:outOfOrderSecond.left,top:outOfOrderSecond.top,
    right:outOfOrderSecond.right,bottom:outOfOrderSecond.bottom,
    width:outOfOrderSecond.right-outOfOrderSecond.left,
    height:outOfOrderSecond.bottom-outOfOrderSecond.top
  }];
  const outOfOrder=buildMeasuredPageRebalancePlan([
    page(1,100,[orderedFirst,outOfOrderSecond]),
    page(2,100,[row(3,20),row(4,30)])
  ]);
  assert.deepEqual(outOfOrder.moves,[]);
});

test("measured page rebalance requires the actual table rectangle and keeps rows below the header",()=>{
  const missingTableBounds=[
    page(1,100,[row(1,30),row(2,25)]),
    page(2,100,[row(3,20),row(4,30)])
  ];
  delete missingTableBounds[0].blocks[0].tableBounds;
  assert.deepEqual(buildMeasuredPageRebalancePlan(missingTableBounds).moves,[]);

  const inHeader=(itemNumber,top)=>{
    const measured=row(itemNumber,2);
    measured.top=top;
    measured.bottom=top+measured.height;
    measured.renderedFragments=[{
      left:measured.left,top:measured.top,right:measured.right,bottom:measured.bottom,
      width:measured.right-measured.left,height:measured.bottom-measured.top
    }];
    return measured;
  };
  const rowsInHeader=[
    page(1,100,[inHeader(1,0),inHeader(2,10)]),
    page(2,100,[row(3,20),row(4,30)])
  ];
  assert.deepEqual(buildMeasuredPageRebalancePlan(rowsInHeader).moves,[],
    "rows rendered within the header's measured vertical range must not be moved automatically");
});

test("measured page rebalance refuses rows outside any item-table edge",()=>{
  const invalidRows=[
    row(2,25,{left:-5}),
    row(2,25,{top:-5,bottom:px(25)-5}),
    row(2,25,{right:710}),
    row(2,25,{bottom:920,top:920-px(25)}),
    row(2,25,{height:px(25)+12})
  ];
  for(const invalidRow of invalidRows){
    const plan=buildMeasuredPageRebalancePlan([
      page(1,100,[row(1,30),invalidRow]),
      page(2,100,[row(3,20),row(4,30)])
    ]);
    assert.deepEqual(plan.moves,[],
      "a row outside the measured table rectangle must never be moved automatically");
  }
});

test("measured page rebalance refuses incomplete or out-of-row rendered fragment geometry",()=>{
  const missingFragmentGeometry=row(2,25,{
    renderedFragments:[{left:20,top:120,right:680,bottom:150,width:660}]
  });
  const outsideFragment=row(2,25,{
    renderedFragments:[{
      left:20,top:120,right:690,bottom:150,width:670,height:30
    }]
  });
  const partialFragment=row(2,25,{
    renderedFragments:[{
      left:20,top:120,right:680,bottom:145,width:660,height:25
    }]
  });
  for(const invalidRow of [missingFragmentGeometry,outsideFragment,partialFragment]){
    const plan=buildMeasuredPageRebalancePlan([
      page(1,100,[row(1,30),invalidRow]),
      page(2,100,[row(3,20),row(4,30)])
    ]);
    assert.deepEqual(plan.moves,[],
      "a row without a complete fragment contained in its measured rectangle is not safe to rebalance");
  }
});

test("measured page rebalance refuses rows when browser geometry is not positively confirmed", () => {
  const missingGeometry = row(2, 25);
  delete missingGeometry.geometryAvailable;
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30), missingGeometry]),
    page(2, 100, [row(3, 20), row(4, 30)])
  ]);
  assert.deepEqual(plan.moves, []);
});

test("measured page rebalance refuses rows when fragment count or cell-overflow checks are missing", () => {
  const missingFragments = row(2, 25);
  delete missingFragments.renderedFragmentCount;
  const missingOverflowCheck = row(4, 25);
  delete missingOverflowCheck.cellOverflowAxes;
  const missingFragmentPlan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30), missingFragments]),
    page(2, 100, [row(3, 20), row(4, 30)])
  ]);
  const missingOverflowPlan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30), row(2, 25)]),
    page(2, 100, [row(3, 20), missingOverflowCheck])
  ]);
  assert.deepEqual(missingFragmentPlan.moves, []);
  assert.deepEqual(missingOverflowPlan.moves, []);
});

test("measured page rebalance refuses rows split into multiple rendered fragments", () => {
  const fragmented = row(2, 25);
  fragmented.renderedFragmentCount = 2;
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30), fragmented]),
    page(2, 100, [row(3, 20), row(4, 30)])
  ]);
  assert.deepEqual(plan.moves, []);
});
