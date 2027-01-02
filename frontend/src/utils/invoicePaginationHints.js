/**
 * Conservative pagination hints for the invoice print preview.
 * These checks are advisory only: they never move rows or alter invoice data.
 */
const CLOSING_FIELD_KEYS = new Set(["subtotal", "discount", "taxable_value", "cgst", "sgst", "igst", "round_off", "grand_total", "amount_words", "amount_paid", "credit_note_adjustment", "wallet_credit_applied", "balance_due", "bank_details", "terms", "signature"]);
const MINIMUM_PAGE_BALANCE_IMPROVEMENT = 0.005;

function getBlockBounds(block) {
  const bounds = block?.bounds || {};
  const keys = ["left", "top", "right", "bottom"];
  if (!keys.every(key => bounds[key] !== null && bounds[key] !== undefined && bounds[key] !== "")) return null;
  const rect = {
    left: Number(bounds.left),
    top: Number(bounds.top),
    right: Number(bounds.right),
    bottom: Number(bounds.bottom)
  };
  return Object.values(rect).every(Number.isFinite) ? rect : null;
}

function isClosingBlock(block) {
  return block?.type === "totals" ||
    (block?.type === "field" && CLOSING_FIELD_KEYS.has(block.fieldKey));
}

function measuredRowHeightMm(row) {
  const directHeight = Number(row?.height);
  if (Number.isFinite(directHeight) && directHeight > 0) return directHeight * 25.4 / 96;
  const top = Number(row?.top);
  const bottom = Number(row?.bottom);
  return Number.isFinite(top) && Number.isFinite(bottom) && bottom > top
    ? (bottom - top) * 25.4 / 96
    : null;
}


/**
 * Builds a preview-only row-move plan from browser-measured row heights.
 * The plan never changes invoice data or a saved design. It only proposes
 * moving complete, consecutive rows between adjacent, normally-sized pages.
 */
/**
 * Confirms that a live-preview row move improved actual page-space utilization.
 * Only complete, measured item pages are compared. Closing-only and expanded
 * tall-item pages are excluded. Unmeasured or changed page sets are unsafe.
 */
export function hasMeasuredInvoicePageBalanceImproved(beforePages = [], afterPages = [], options = {}) {
  const minimumImprovement=Math.max(0.001,Number(options?.minimumImprovement)||MINIMUM_PAGE_BALANCE_IMPROVEMENT);
  const collect=pages=>{
    if(!Array.isArray(pages)||!pages.length)return null;
    const allPages=new Map();
    const comparable=new Map();
    for(const page of pages){
      const pageNumber=Number(page?.pageNumber);
      const itemCount=Number(page?.itemCount);
      const closingOnly=page?.closingOnly===true;
      const expanded=page?.expandedTableForItem===true;
      const capacityValue=page?.itemCapacityMm;
      const capacity=capacityValue===null||capacityValue===undefined
        ?null:Number(capacityValue);
      const renderedHeightValue=page?.renderedItemHeightMm;
      const renderedHeight=renderedHeightValue===null||renderedHeightValue===undefined
        ?null:Number(renderedHeightValue);
      const firstItemValue=page?.firstItemNumber;
      const lastItemValue=page?.lastItemNumber;
      const closingPageHasNoItems=closingOnly&&itemCount===0;
      const firstItemNumber=firstItemValue===null||firstItemValue===undefined||
        (closingPageHasNoItems&&Number(firstItemValue)===0)
        ?null:Number(firstItemValue);
      const lastItemNumber=lastItemValue===null||lastItemValue===undefined||
        (closingPageHasNoItems&&Number(lastItemValue)===0)
        ?null:Number(lastItemValue);
      const reservedClosingValue=page?.reservedClosingSpaceMm;
      const reservedClosingSpace=reservedClosingValue===null||
        reservedClosingValue===undefined||reservedClosingValue===""
        ?0:Number(reservedClosingValue);
      const hasValidItemRange=Number.isInteger(firstItemNumber)&&
        Number.isInteger(lastItemNumber)&&firstItemNumber>=1&&
        lastItemNumber>=firstItemNumber&&lastItemNumber-firstItemNumber+1===itemCount;
      if(!Number.isInteger(pageNumber)||pageNumber<1||allPages.has(pageNumber)||
        !Number.isInteger(itemCount)||itemCount<0||
        (capacity!==null&&(!Number.isFinite(capacity)||capacity<0))||
        (renderedHeight!==null&&(!Number.isFinite(renderedHeight)||renderedHeight<0))||
        (firstItemNumber!==null&&(!Number.isInteger(firstItemNumber)||firstItemNumber<1))||
        (lastItemNumber!==null&&(!Number.isInteger(lastItemNumber)||lastItemNumber<1))||
        !Number.isFinite(reservedClosingSpace)||reservedClosingSpace<0||
        (closingOnly&&expanded)||
        (closingOnly&&(itemCount!==0||firstItemNumber!==null||lastItemNumber!==null))||
        (!closingOnly&&!hasValidItemRange))return null;

      const pageRecord={
        role:closingOnly?"closing-only":expanded?"expanded-tall-item":"item",
        itemCount,capacity,renderedHeight,firstItemNumber,lastItemNumber,
        reservedClosingSpace
      };
      allPages.set(pageNumber,pageRecord);
      if(closingOnly||expanded){
        if(expanded&&(!Number.isFinite(capacity)||capacity<=0||
          !Number.isFinite(renderedHeight)||renderedHeight<=0||
          renderedHeight>capacity+0.5))return null;
        continue;
      }

      const height=renderedHeight;
      if(itemCount<1||!Number.isFinite(capacity)||capacity<=0||
        !Number.isFinite(height)||height<=0||height>capacity+0.5)return null;
      comparable.set(pageNumber,{itemCount,capacity,utilization:height/capacity});
    }
    return comparable.size>=2?{allPages,comparable}:null;
  };
  const before=collect(beforePages);
  const after=collect(afterPages);
  if(!before||!after||before.allPages.size!==after.allPages.size||
    before.comparable.size!==after.comparable.size)return false;

  const allPageNumbers=[...before.allPages.keys()].sort((a,b)=>a-b);
  const afterAllPageNumbers=[...after.allPages.keys()].sort((a,b)=>a-b);
  if(allPageNumbers.some((number,index)=>number!==afterAllPageNumbers[index]))return false;
  for(const pageNumber of allPageNumbers){
    const previous=before.allPages.get(pageNumber);
    const next=after.allPages.get(pageNumber);
    if(previous.role!==next.role)return false;
    if(previous.role!=="item"){
      if(previous.itemCount!==next.itemCount||
        previous.firstItemNumber!==next.firstItemNumber||
        previous.lastItemNumber!==next.lastItemNumber||
        Math.abs(previous.reservedClosingSpace-next.reservedClosingSpace)>0.1||
        (previous.capacity===null)!==(next.capacity===null)||
        (previous.capacity!==null&&Math.abs(previous.capacity-next.capacity)>0.1)||
        (previous.renderedHeight===null)!==(next.renderedHeight===null)||
        (previous.renderedHeight!==null&&Math.abs(previous.renderedHeight-next.renderedHeight)>0.1)){
        return false;
      }
    }
  }

  const pageNumbers=[...before.comparable.keys()].sort((a,b)=>a-b);
  const afterPageNumbers=[...after.comparable.keys()].sort((a,b)=>a-b);
  if(pageNumbers.some((number,index)=>number!==afterPageNumbers[index]))return false;

  let beforeItemCount=0,afterItemCount=0;
  const beforeUtilization=[],afterUtilization=[];
  for(const pageNumber of pageNumbers){
    const previous=before.comparable.get(pageNumber);
    const next=after.comparable.get(pageNumber);
    if(Math.abs(previous.capacity-next.capacity)>0.1)return false;
    beforeItemCount+=previous.itemCount;
    afterItemCount+=next.itemCount;
    beforeUtilization.push(previous.utilization);
    afterUtilization.push(next.utilization);
  }
  if(beforeItemCount<=0||beforeItemCount!==afterItemCount)return false;

  const spread=values=>Math.max(...values)-Math.min(...values);
  return spread(beforeUtilization)-spread(afterUtilization)>=minimumImprovement;
}

/**
 * Restores a preview-only page-rebalance transaction in reverse move order.
 * The next-sibling anchor is used when it still belongs to the original body;
 * otherwise the row is appended, which preserves the original order for the
 * planner's boundary-row moves when the later moves are restored first.
 */
/**
 * Apply a measured row-move plan to the exact invoice preview document.
 * The caller owns the post-move audit and can roll back every recorded move
 * if print validation or the whole-invoice balance check does not pass.
 */
export function applyMeasuredPageRebalanceMoves(documentRef,moves=[]) {
  const plannedMoves=Array.isArray(moves)?moves:null;
  const appliedMoves=[];
  const changedSheets=new Set();
  if(!documentRef||typeof documentRef.querySelectorAll!=="function"||!plannedMoves){
    return {
      complete:false,appliedMoves,changedSheets:[],
      error:new Error("The invoice preview or page-move plan is unavailable.")
    };
  }
  const sheets=Array.from(documentRef.querySelectorAll(".design-sheet"));
  const sheetByNumber=new Map(sheets.map((sheet,index)=>[
    Number(sheet.getAttribute("data-page-number"))||index+1,sheet
  ]));
  const getItemBody=sheet=>sheet?.querySelector(
    '.design-block[data-block-type="items_table"] .design-items tbody'
  );
  for(const move of plannedMoves){
    const fromPageNumber=Number(move?.fromPageNumber);
    const toPageNumber=Number(move?.toPageNumber);
    const sourceSheet=sheetByNumber.get(fromPageNumber);
    const targetSheet=sheetByNumber.get(toPageNumber);
    const sourceBody=getItemBody(sourceSheet);
    const targetBody=getItemBody(targetSheet);
    const sourceRows=Array.from(sourceBody?.querySelectorAll("tr[data-item-number]")||[]);
    const targetRows=Array.from(targetBody?.querySelectorAll("tr[data-item-number]")||[]);
    const itemNumber=Number(move?.itemNumber);
    const row=sourceRows.find(candidate=>Number(candidate.getAttribute("data-item-number"))===itemNumber);
    const movingForward=toPageNumber===fromPageNumber+1;
    const movingBackward=toPageNumber===fromPageNumber-1;
    const destinationBoundaryNumber=Number(
      (movingForward?targetRows[0]:targetRows[targetRows.length-1])
        ?.getAttribute("data-item-number")
    );
    const isCorrectBoundaryMove=movingForward&&
      (move?.targetPosition===undefined||move?.targetPosition==="start")&&
      sourceRows.length>1&&row===sourceRows[sourceRows.length-1]&&
      destinationBoundaryNumber===itemNumber+1||
      movingBackward&&move?.targetPosition==="end"&&
      sourceRows.length>1&&row===sourceRows[0]&&
      destinationBoundaryNumber===itemNumber-1;
    if(!Number.isInteger(fromPageNumber)||!Number.isInteger(toPageNumber)||
      fromPageNumber<1||toPageNumber<1||(!movingForward&&!movingBackward)||
      !Number.isInteger(itemNumber)||itemNumber<1||
      !sourceBody||!targetBody||sourceBody===targetBody||
      !sourceRows.length||!targetRows.length||!row||!targetBody.firstElementChild||
      !isCorrectBoundaryMove){
      return {
        complete:false,
        appliedMoves,
        changedSheets:Array.from(changedSheets),
        error:new Error("The preview rows no longer match the measured adjacent-page move.")
      };
    }
    const recordedMove={
      row,
      sourceBody,
      originalNextSibling:row.nextSibling
    };
    appliedMoves.push(recordedMove);
    changedSheets.add(sourceSheet);
    changedSheets.add(targetSheet);
    try{
      if(move.targetPosition==="end"){
        if(typeof targetBody.appendChild!=="function")throw new Error("The destination page cannot accept an item row.");
        targetBody.appendChild(row);
      }else{
        if(typeof targetBody.insertBefore!=="function")throw new Error("The destination page cannot accept an item row.");
        targetBody.insertBefore(row,targetBody.firstElementChild);
      }
    }catch(error){
      return {
        complete:false,
        appliedMoves,
        changedSheets:Array.from(changedSheets),
        error
      };
    }
  }
  return {
    complete:true,
    appliedMoves,
    changedSheets:Array.from(changedSheets)
  };
}

export function rollbackMeasuredPageRebalanceMoves(appliedMoves = []) {
  const moves=Array.isArray(appliedMoves)?appliedMoves:[];
  let restoredCount=0;
  for(let index=moves.length-1;index>=0;index-=1){
    const move=moves[index];
    const row=move?.row;
    const sourceBody=move?.sourceBody;
    if(!row||typeof sourceBody?.insertBefore!=="function"){
      return {complete:false,restoredCount};
    }
    if(!Object.prototype.hasOwnProperty.call(move,"originalNextSibling")){
      return {
        complete:false,
        restoredCount,
        error:new Error("The original next-row position was not recorded.")
      };
    }
    const originalNextSibling=move.originalNextSibling||null;
    if(originalNextSibling&&originalNextSibling.parentNode!==sourceBody){
      return {
        complete:false,
        restoredCount,
        error:new Error("The original next-row position is no longer available.")
      };
    }
    try{
      sourceBody.insertBefore(row,originalNextSibling);
      restoredCount+=1;
    }catch(error){
      return {complete:false,restoredCount,error};
    }
  }
  return {complete:true,restoredCount};
}

export function buildMeasuredPageRebalancePlan(pages = [], options = {}) {
  const source = Array.isArray(pages) ? pages : [];
  const safetyGapMm = Math.max(1, Number(options.safetyGapMm) || 1.5);
  const minimumBalanceImprovement=MINIMUM_PAGE_BALANCE_IMPROVEMENT;
  const normalized = source.map((page, index) => {
    const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
    const tables = blocks.filter(block => block?.type === "items_table");
    const table = tables[0] || null;
    const rawCapacity = page?.itemCapacityMm;
    const capacity = rawCapacity === null || rawCapacity === undefined || rawCapacity === ""
      ? null
      : Number.isFinite(Number(rawCapacity)) ? Number(rawCapacity) : null;
    return {
      pageNumber: Number(page?.pageNumber) || index + 1,
      capacityMm: capacity,
      expanded: Boolean(page?.expandedTableForItem),
      closingOnly: Boolean(page?.closingOnly),
      table,
      tableCount: tables.length,
      rows: Array.isArray(table?.rows) ? table.rows.slice() : []
    };
  });

  const allRows = normalized.flatMap(page => page.rows);
  const itemNumbers = allRows.map(row => Number(row?.itemNumber));
  if (!allRows.length || itemNumbers.some(number => !Number.isInteger(number) || number < 1)) {
    return { moves: [], movedItemNumbers: [], pages: [] };
  }
  if (itemNumbers.some((number, index) => index > 0 && number !== itemNumbers[index - 1] + 1) ||
    normalized.some((page, index) => index > 0 && page.pageNumber !== normalized[index - 1].pageNumber + 1)) {
    return { moves: [], movedItemNumbers: [], pages: [] };
  }

  const hasSafeMeasuredRows = page => {
    // Rebalancing is safe only when each physical page has one unambiguous
    // item table. Multiple tables may represent intentional sections or
    // duplicate content; never move rows based on only the first table.
    if (page.closingOnly || page.expanded || page.tableCount !== 1 || !page.table ||
      !Number.isFinite(page.capacityMm) || page.capacityMm <= 0 || !page.rows.length) return false;
    const tableBounds = page.table.tableBounds || {};
    const tableEdges = ["left","top","right","bottom"].map(key =>
      Number(tableBounds[key])
    );
    const headerHeightPx=Number(page.table.headerHeightPx);
    if (!tableEdges.every(Number.isFinite) ||
      tableEdges[2] <= tableEdges[0] || tableEdges[3] <= tableEdges[1] ||
      !Number.isFinite(headerHeightPx) || headerHeightPx<0) return false;

    const rowsAreOrderedAndSeparate=page.rows.every((row,index)=>{
      if(index===0)return true;
      const previous=page.rows[index-1];
      const previousTop=Number(previous?.top);
      const previousBottom=Number(previous?.bottom);
      const currentTop=Number(row?.top);
      return [previousTop,previousBottom,currentTop].every(Number.isFinite) &&
        currentTop>=previousTop-2 && currentTop>=previousBottom-2;
    });
    if(!rowsAreOrderedAndSeparate)return false;

    return page.rows.every(row => {
      const height = measuredRowHeightMm(row);
      if (!Number.isFinite(height) || row?.geometryAvailable !== true ||
        row?.layoutGeometryAvailable !== true) return false;
      const fragments = Number(row?.renderedFragmentCount);
      // Only a positively measured, single-fragment row with a completed
      // cell-overflow check may be considered for a layout recommendation.
      if (!Number.isInteger(fragments) || fragments !== 1 ||
        !Array.isArray(row?.renderedFragments) ||
        row.renderedFragments.length !== 1) return false;
      if (!Array.isArray(row?.cellOverflowAxes) || row.cellOverflowAxes.length) return false;

      const rowEdges = ["left","top","right","bottom"].map(key => Number(row?.[key]));
      const fragmentEdges = ["left","top","right","bottom"].map(key =>
        Number(row.renderedFragments[0]?.[key])
      );
      if (!rowEdges.every(Number.isFinite) || !fragmentEdges.every(Number.isFinite)) return false;

      const [tableLeft,tableTop,tableRight,tableBottom] = tableEdges;
      const [left,top,right,bottom] = rowEdges;
      const [fragmentLeft,fragmentTop,fragmentRight,fragmentBottom] = fragmentEdges;
      const measuredHeightPx=Number(row?.height);
      if (!Number.isFinite(measuredHeightPx) ||
        Math.abs((bottom-top)-measuredHeightPx)>2) return false;
      const headerBottom=tableTop+headerHeightPx;
      const rowInsideTable = left >= tableLeft - 2 && top >= headerBottom - 2 &&
        right <= tableRight + 2 && bottom <= tableBottom + 2 &&
        right > left && bottom > top;
      const fragmentMatchesRow = Math.abs(fragmentLeft-left)<=2 &&
        Math.abs(fragmentTop-top)<=2 && Math.abs(fragmentRight-right)<=2 &&
        Math.abs(fragmentBottom-bottom)<=2;
      return rowInsideTable && fragmentMatchesRow;
    });
  };

  const safePages = normalized.map(hasSafeMeasuredRows);
  const balancingPageIndexes=normalized.map((page,index)=>({page,index}))
    .filter(({page})=>!page.closingOnly&&!page.expanded&&page.rows.length>0)
    .map(({index})=>index);
  if(balancingPageIndexes.length<2||
    balancingPageIndexes.some(index=>!safePages[index])){
    return {moves:[],movedItemNumbers:[],pages:[]};
  }
  const pageHeights=normalized.map(page=>page.rows.reduce(
    (sum,row)=>sum+measuredRowHeightMm(row),0
  ));
  const getBalanceSpread=heights=>{
    const utilization=balancingPageIndexes.map(index=>
      heights[index]/normalized[index].capacityMm
    );
    return Math.max(...utilization)-Math.min(...utilization);
  };
  const moves = [];
  const totalRows = allRows.length;
  const maximumMoves = Math.max(1, totalRows * normalized.length);
  let changed = true;

  while (changed && moves.length < maximumMoves) {
    changed = false;
    for (let pageIndex = 0; pageIndex < normalized.length - 1; pageIndex += 1) {
      const previous = normalized[pageIndex];
      const next = normalized[pageIndex + 1];
      if (!safePages[pageIndex] || !safePages[pageIndex + 1] ||
        !previous.rows.length || !next.rows.length) continue;

      let previousHeight = pageHeights[pageIndex];
      let nextHeight = pageHeights[pageIndex+1];

      while (moves.length < maximumMoves) {
        const previousUtilization = previousHeight / previous.capacityMm;
        const nextUtilization = nextHeight / next.capacityMm;
        const moveForward = previousUtilization >= nextUtilization;
        const source = moveForward ? previous : next;
        const target = moveForward ? next : previous;

        // Never empty an item page. Move only a boundary row so invoice order
        // remains contiguous when a row travels in either direction.
        if (source.rows.length <= 1) break;

        const candidate = moveForward ? source.rows[source.rows.length - 1] : source.rows[0];
        const candidateHeight = measuredRowHeightMm(candidate);
        const targetHeight = moveForward ? nextHeight : previousHeight;
        const targetCapacity = target.capacityMm;
        const adjacentItem = moveForward
          ? Number(candidate?.itemNumber) + 1 === Number(target.rows[0]?.itemNumber)
          : Number(candidate?.itemNumber) - 1 === Number(target.rows[target.rows.length - 1]?.itemNumber);

        if (!Number.isFinite(candidateHeight) || candidateHeight <= 0 || !adjacentItem ||
          targetHeight + candidateHeight > targetCapacity - safetyGapMm + 0.01) break;

        const beforeGap = Math.abs(previousUtilization - nextUtilization);
        const afterPreviousHeight = previousHeight + (moveForward ? -candidateHeight : candidateHeight);
        const afterNextHeight = nextHeight + (moveForward ? candidateHeight : -candidateHeight);
        const afterGap = Math.abs(
          afterPreviousHeight / previous.capacityMm -
          afterNextHeight / next.capacityMm
        );
        if (afterGap >= beforeGap - 0.000001) break;

        const beforeInvoiceSpread=getBalanceSpread(pageHeights);
        const nextPageHeights=pageHeights.slice();
        nextPageHeights[pageIndex]=afterPreviousHeight;
        nextPageHeights[pageIndex+1]=afterNextHeight;
        const afterInvoiceSpread=getBalanceSpread(nextPageHeights);
        if(beforeInvoiceSpread-afterInvoiceSpread<minimumBalanceImprovement-0.000001)break;

        if (moveForward) {
          previous.rows.pop();
          next.rows.unshift(candidate);
          previousHeight = afterPreviousHeight;
          nextHeight = afterNextHeight;
        } else {
          next.rows.shift();
          previous.rows.push(candidate);
          previousHeight = afterPreviousHeight;
          nextHeight = afterNextHeight;
        }
        pageHeights[pageIndex]=previousHeight;
        pageHeights[pageIndex+1]=nextHeight;

        moves.push({
          itemNumber: Number(candidate.itemNumber),
          fromPageNumber: source.pageNumber,
          toPageNumber: target.pageNumber,
          ...(!moveForward ? { targetPosition: "end" } : {}),
          rowHeightMm: Number(candidateHeight.toFixed(2))
        });
        changed = true;
      }
    }
  }

  return {
    moves,
    movedItemNumbers: moves.map(move => move.itemNumber),
    pages: normalized.map(page => ({
      pageNumber: page.pageNumber,
      itemNumbers: page.rows.map(row => Number(row.itemNumber)),
      renderedItemHeightMm: Number(page.rows.reduce((sum, row) => sum + measuredRowHeightMm(row), 0).toFixed(2)),
      itemCapacityMm: page.capacityMm
    }))
  };
}

export function analyzeInvoicePagination(pages = []) {
  const source = Array.isArray(pages) ? pages : [];
  const normalized = source.map((page, index) => {
    const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
    const tables = blocks.filter(block => block?.type === "items_table");
    return {
      pageNumber: Number(page?.pageNumber) || index + 1,
      blocks,
      tables,
      closingOnly: Boolean(page?.closingOnly),
      expandedTableForItem: Boolean(page?.expandedTableForItem),
      itemCapacityMm: page?.itemCapacityMm === null || page?.itemCapacityMm === undefined || page?.itemCapacityMm === ""
        ? null
        : Number.isFinite(Number(page.itemCapacityMm)) ? Number(page.itemCapacityMm) : null,
      reservedClosingSpaceMm: Math.max(0, Number(page?.reservedClosingSpaceMm) || 0),
      rows: tables.flatMap(table => Array.isArray(table.rows) ? table.rows : [])
    };
  });
  const warnings = [];

  // Physical page labels are a separate integrity signal from item numbering.
  // Duplicate labels can make a page appear to be missing, while a gap or
  // reversal means the printed sequence no longer matches the preview order.
  // Partial-page callers are supported: a single supplied page is not forced
  // to start at page one.
  const pageNumbers = normalized.map(page => page.pageNumber);
  const duplicatePageNumbers = [...new Set(pageNumbers.filter((number, index) =>
    pageNumbers.indexOf(number) !== index
  ))];
  const pageOrderBreaks = [];
  for (let index = 1; index < pageNumbers.length; index += 1) {
    if (pageNumbers[index] !== pageNumbers[index - 1] + 1) {
      pageOrderBreaks.push({
        previous: pageNumbers[index - 1],
        current: pageNumbers[index]
      });
    }
  }
  if (duplicatePageNumbers.length || pageOrderBreaks.length) {
    const details = [];
    if (duplicatePageNumbers.length) {
      details.push("repeated page labels " + duplicatePageNumbers.join(", "));
    }
    if (pageOrderBreaks.length) {
      details.push(pageOrderBreaks.map(pair =>
        pair.current > pair.previous
          ? "page " + pair.previous + " is followed by page " + pair.current
          : "page " + pair.current + " follows page " + pair.previous
      ).join("; "));
    }
    warnings.push({
      id: "printed-page-number-sequence",
      severity: "error",
      title: "Printed page order is incomplete or repeated",
      detail: "The preview's physical pages contain " + details.join("; ") +
        ". Check page breaks and page labels before printing. No invoice content has been changed.",
      pageNumbers,
      duplicatePageNumbers,
      fixable: false
    });
  }

  // Audit the physical print order of numbered rows across all item tables.
  // A clipped or omitted row can otherwise leave a visually plausible invoice
  // whose printed item sequence silently skips or repeats a line.
  const printedRows = normalized.flatMap(page => page.rows.map((row, rowIndex) => ({
    pageNumber: page.pageNumber,
    itemNumber: Number(row?.itemNumber),
    rowIndex
  })));
  if (printedRows.length && printedRows.every(row =>
    Number.isInteger(row.itemNumber) && row.itemNumber > 0
  )) {
    const seen = new Set();
    const duplicates = [];
    const outOfOrder = [];
    let previousItemNumber = null;
    printedRows.forEach(row => {
      if (seen.has(row.itemNumber)) {
        duplicates.push(row.itemNumber);
      } else {
        seen.add(row.itemNumber);
      }
      if (previousItemNumber !== null &&
        row.itemNumber < previousItemNumber &&
        !duplicates.includes(row.itemNumber) &&
        !outOfOrder.includes(row.itemNumber)) {
        outOfOrder.push(row.itemNumber);
      }
      previousItemNumber = row.itemNumber;
    });

    // Determine omissions from the complete set, not from gaps encountered
    // while scanning physical order. A later out-of-order row is present, not
    // missing; keep that diagnosis separate from the ordering error.
    const missing = [];
    let expected = 1;
    [...seen].sort((left, right) => left - right).some(itemNumber => {
      while (expected < itemNumber && missing.length < 10) {
        missing.push(expected);
        expected += 1;
      }
      expected = itemNumber + 1;
      return missing.length === 10;
    });
    if (duplicates.length || missing.length || outOfOrder.length || printedRows[0].itemNumber !== 1) {
      const parts = [];
      if (missing.length) parts.push("missing item numbers " + missing.join(", ") + (missing.length === 10 ? " (and possibly more)" : ""));
      if (duplicates.length) parts.push("repeated item numbers " + [...new Set(duplicates)].slice(0, 10).join(", "));
      if (outOfOrder.length) parts.push("out-of-order item numbers " + [...new Set(outOfOrder)].slice(0, 10).join(", "));
      if (printedRows[0].itemNumber !== 1 && !missing.includes(1)) parts.push("the first printed item is numbered " + printedRows[0].itemNumber + " instead of 1");
      warnings.push({
        id: "printed-item-number-sequence",
        severity: "error",
        title: "Printed item numbering is incomplete or out of order",
        detail: "The item rows across the preview contain " + parts.join("; ") + ". Check the page breaks and item-table rows before printing. No rows have been moved or changed.",
        itemNumbers: printedRows.map(row => row.itemNumber),
        pageNumbers: [...new Set(printedRows.map(row => row.pageNumber))],
        fixable: false
      });
    }
  }

  // Multiple item tables on one physical page make row ownership and measured
  // page capacity ambiguous. Surface this explicitly rather than allowing the
  // flattened row list to imply that automatic rebalancing is safe.
  normalized.filter(page => page.tables.length > 1).forEach(page => {
    warnings.push({
      id: "multiple-item-tables-page-" + page.pageNumber,
      severity: "warning",
      title: "More than one item table appears on this page",
      detail: "Page " + page.pageNumber + " contains " + page.tables.length + " item tables. Check that the tables are intentional and that their headings, rows and page breaks remain in the correct order. Automatic row rebalancing is disabled for pages with multiple item tables.",
      pageNumber: page.pageNumber,
      tableCount: page.tables.length,
      fixable: false
    });
  });

  // Browser-measured row fragments expose cases where a long description or
  // cell content is physically split/clipped. These are print blockers, not
  // candidates for automatic row movement: the content and row geometry need
  // to be corrected before pagination can be safely optimized.
  normalized.forEach(page => {
    page.rows.forEach((row, rowIndex) => {
      const fragments = Number(row?.renderedFragmentCount);
      if (Number.isFinite(fragments) && fragments > 1) {
        warnings.push({
          id: "split-item-row-" + page.pageNumber + "-" + (row.itemNumber ?? rowIndex + 1),
          severity: "error",
          title: "An invoice item row is split in the print layout",
          detail: "Item " + (row.itemNumber ?? rowIndex + 1) + " on page " + page.pageNumber + " appears in " + fragments + " rendered fragments. Increase the row's available height or adjust its content, then verify that the complete row prints together.",
          pageNumber: page.pageNumber,
          itemNumber: Number(row.itemNumber) || null,
          renderedFragmentCount: fragments,
          fixable: false
        });
      }
      const overflowAxes = Array.isArray(row?.cellOverflowAxes)
        ? [...new Set(row.cellOverflowAxes.map(axis => String(axis).toLowerCase()).filter(axis => ["x", "y", "horizontal", "vertical"].includes(axis)))]
        : [];
      if (overflowAxes.length) {
        warnings.push({
          id: "item-cell-overflow-" + page.pageNumber + "-" + (row.itemNumber ?? rowIndex + 1),
          severity: "error",
          title: "An invoice item cell overflows its row",
          detail: "Item " + (row.itemNumber ?? rowIndex + 1) + " on page " + page.pageNumber + " has content extending beyond its measured cell bounds (" + overflowAxes.join(", ") + "). Widen the affected column, reduce unnecessary spacing or allow the text to wrap, then recheck the print preview.",
          pageNumber: page.pageNumber,
          itemNumber: Number(row.itemNumber) || null,
          overflowAxes,
          fixable: false
        });
      }
    });
  });

  // Compare measured item-row rectangles with their owning table. A row can
  // have no scroll overflow and still be clipped by an ancestor's print box;
  // flag only complete, finite rectangles and allow a small sub-pixel tolerance.
  normalized.forEach(page => {
    page.tables.forEach((table, tableIndex) => {
      const tableBounds = getBlockBounds(table);
      if (!tableBounds || !Array.isArray(table.rows)) return;
      table.rows.forEach((row, rowIndex) => {
        const rowBounds = getBlockBounds({ bounds: row });
        if (!rowBounds) return;
        const clippedEdges = [];
        if (rowBounds.left < tableBounds.left - 2) clippedEdges.push("left");
        if (rowBounds.top < tableBounds.top - 2) clippedEdges.push("top");
        if (rowBounds.right > tableBounds.right + 2) clippedEdges.push("right");
        if (rowBounds.bottom > tableBounds.bottom + 2) clippedEdges.push("bottom");
        if (!clippedEdges.length) return;
        const itemNumber = row.itemNumber ?? rowIndex + 1;
        warnings.push({
          id: "item-row-outside-table-" + page.pageNumber + "-" + tableIndex + "-" + itemNumber,
          severity: "error",
          title: "An invoice item row extends beyond its table",
          detail: "Item " + itemNumber + " on page " + page.pageNumber + " extends beyond the measured item-table boundary (" + clippedEdges.join(", ") + "). Adjust the table or row layout and recheck the actual print preview.",
          pageNumber: page.pageNumber,
          itemNumber: Number(row.itemNumber) || null,
          clippedEdges,
          fixable: false
        });
      });
    });
  });

  // A single-row page is only considered an orphan when it is genuinely
  // between two populated item pages; first and last pages are valid cases.
  normalized.forEach((page, index) => {
    if (page.rows.length !== 1 || page.expandedTableForItem || index === 0 || index === normalized.length - 1) return;
    if (!normalized[index - 1].rows.length || !normalized[index + 1].rows.length) return;
    const row = page.rows[0];
    warnings.push({
      id: "single-item-page-" + page.pageNumber,
      severity: "warning",
      title: "A page contains only one invoice item",
      detail: "Page " + page.pageNumber + " contains a single item row between populated item-table pages. Consider adjusting the table height or spacing if the invoice layout allows.",
      pageNumber: page.pageNumber,
      itemNumber: Number(row.itemNumber) || null,
      fixable: false
    });
  });

  normalized.filter(page => page.closingOnly).forEach(page => {
    warnings.push({
      id: "closing-only-page-" + page.pageNumber,
      severity: "warning",
      title: "Closing details need their own page",
      detail: "A totals or closing section overlaps the item-table area. The print layout has kept every item row intact and placed the closing details on a separate final page. Move the closing elements below the item table to reduce the page count.",
      pageNumber: page.pageNumber,
      fixable: false
    });
  });

  // Invoice closing details should follow the final item row. Keep the
  // existing totals warning ID for compatibility, and also audit closing
  // fields that must not appear before customers have seen every item.
  let finalItemPageIndex = -1;
  normalized.forEach((page, index) => {
    if (page.rows.length) finalItemPageIndex = index;
  });
  if (finalItemPageIndex > 0) {
    const finalItemPageNumber = normalized[finalItemPageIndex].pageNumber;
    normalized.slice(0, finalItemPageIndex).forEach(page => {
      page.blocks.filter(block =>
        block?.type === "totals" && block.visible !== false && block.hasContent !== false
      ).forEach(block => {
        warnings.push({
          id: "totals-before-final-items-" + page.pageNumber + "-" + (block.id || "totals"),
          severity: "warning",
          title: "Invoice totals appear before the final item page",
          detail: "The totals section appears on page " + page.pageNumber + " while item rows continue on page " + finalItemPageNumber + ". Move the totals section after the final item table page so customers see the complete item list before the amount summary.",
          pageNumber: page.pageNumber,
          blockId: block.id,
          blockType: block.type,
          fixable: false
        });
      });
      page.blocks.filter(block =>
        block?.type === "field" &&
        CLOSING_FIELD_KEYS.has(String(block.fieldKey || "")) &&
        block.visible !== false &&
        block.hasContent !== false
      ).forEach(block => {
        const fieldLabel = block.label || String(block.fieldKey).replace(/_/g, " ");
        warnings.push({
          id: "closing-field-before-final-items-" + page.pageNumber + "-" + (block.id || block.fieldKey),
          severity: "warning",
          title: "Invoice closing details appear before the final item page",
          detail: fieldLabel + " appears on page " + page.pageNumber + " while item rows continue on page " + finalItemPageNumber + ". Keep invoice totals, payment, bank, terms and signature details after the complete item list.",
          pageNumber: page.pageNumber,
          blockId: block.id,
          blockType: block.type,
          fieldKey: block.fieldKey,
          finalItemPageNumber,
          fixable: false
        });
      });
    });
  }

  // Warn when closing areas physically collide. The user remains in control
  // of all element positions; the builder never repositions custom content.
  normalized.forEach(page => {
    const closingBlocks = page.blocks.filter(isClosingBlock).map(block => ({
      block,
      bounds: getBlockBounds(block)
    })).filter(item => item.bounds);
    for (let first = 0; first < closingBlocks.length; first += 1) {
      for (let second = first + 1; second < closingBlocks.length; second += 1) {
        const a = closingBlocks[first];
        const b = closingBlocks[second];
        const overlapWidth = Math.min(a.bounds.right, b.bounds.right) - Math.max(a.bounds.left, b.bounds.left);
        const overlapHeight = Math.min(a.bounds.bottom, b.bounds.bottom) - Math.max(a.bounds.top, b.bounds.top);
        if (overlapWidth <= 2 || overlapHeight <= 2) continue;
        const firstName = a.block.label || a.block.fieldKey?.replace(/_/g, " ") || "Totals";
        const secondName = b.block.label || b.block.fieldKey?.replace(/_/g, " ") || "Closing detail";
        warnings.push({
          id: "closing-block-overlap-" + page.pageNumber + "-" + (a.block.id || first) + "-" + (b.block.id || second),
          severity: "error",
          title: "Invoice closing sections overlap",
          detail: firstName + " overlaps " + secondName + " on page " + page.pageNumber + ". Move one of these elements so the amount and payment details remain readable.",
          pageNumber: page.pageNumber,
          blockId: a.block.id,
          relatedBlockId: b.block.id,
          blockType: a.block.type,
          fixable: false
        });
      }
    }
  });

  // Compare actual rendered row heights, not estimates. If the previous
  // page's last row can fit in the final page's measured spare capacity,
  // highlight a potential opportunity to reduce empty space.
  if (finalItemPageIndex > 0) {
    const finalPage = normalized[finalItemPageIndex];
    const previousItemPageIndex = finalItemPageIndex - 1;
    const previousPage = normalized[previousItemPageIndex];
    // A row can only be rebalanced from the immediately preceding physical
    // page. Skipping an empty page would suggest moving a row across a blank
    // or otherwise unrelated page and could leave the broken page untouched.
    const pagesAreAdjacent = Boolean(previousPage && finalPage &&
      previousPage.pageNumber + 1 === finalPage.pageNumber);
    if (finalPage && previousPage && pagesAreAdjacent &&
      !finalPage.expandedTableForItem && !previousPage.expandedTableForItem &&
      finalPage.itemCapacityMm !== null && previousPage.rows.length > 1) {
      const finalHeights = finalPage.rows.map(measuredRowHeightMm);
      const previousLastRowHeight = measuredRowHeightMm(previousPage.rows[previousPage.rows.length - 1]);
      if (finalHeights.every(height => Number.isFinite(height)) && Number.isFinite(previousLastRowHeight)) {
        const renderedFinalHeight = finalHeights.reduce((sum, height) => sum + height, 0);
        const unusedCapacityMm = finalPage.itemCapacityMm - renderedFinalHeight;
        if (unusedCapacityMm >= previousLastRowHeight + 1.5) {
          const table = finalPage.tables[0];
          const candidateRow = previousPage.rows[previousPage.rows.length - 1];
          warnings.push({
            id: "final-page-unused-capacity-" + finalPage.pageNumber,
            severity: "warning",
            title: "The final page may have room for another item",
            detail: "Page " + finalPage.pageNumber + " has about " + unusedCapacityMm.toFixed(1) + " mm of measured item space left. The last row on page " + previousPage.pageNumber + " measures " + previousLastRowHeight.toFixed(1) + " mm and may fit here. Review the preview before changing the table height or spacing.",
            pageNumber: finalPage.pageNumber,
            previousItemPageNumber: previousPage.pageNumber,
            itemNumber: Number(candidateRow.itemNumber) || null,
            blockId: table?.id,
            blockType: table?.type || "items_table",
            unusedCapacityMm: Number(unusedCapacityMm.toFixed(2)),
            candidateRowHeightMm: Number(previousLastRowHeight.toFixed(2)),
            fixable: false
          });
        }
      }
    }
  }

  // Also catch a totals block that physically starts before the final item row
  // on the same page. This is a measurement-only warning, never a calculation.
  normalized.forEach(page => {
    const rowRects = page.rows.map(row => ({
      left: Number(row.left), top: Number(row.top),
      right: Number(row.right), bottom: Number(row.bottom)
    })).filter(rect => Object.values(rect).every(Number.isFinite));
    if (!rowRects.length) return;
    page.blocks.filter(block => block?.type === "totals").forEach(block => {
      const totals = block.bounds || {};
      const bounds = {
        left: Number(totals.left), top: Number(totals.top),
        right: Number(totals.right), bottom: Number(totals.bottom)
      };
      if (!Object.values(bounds).every(Number.isFinite)) return;
      const overlapsItem = rowRects.some(row =>
        row.left < bounds.right - 2 && row.right > bounds.left + 2 &&
        row.top < bounds.bottom - 2 && row.bottom > bounds.top + 2
      );
      if (!overlapsItem) return;
      warnings.push({
        id: "totals-overlap-items-" + page.pageNumber + "-" + (block.id || "totals"),
        severity: "error",
        title: "The totals section overlaps invoice items",
        detail: "The totals section physically overlaps an item row on page " + page.pageNumber + ". Reposition the totals section so it does not cover item content, then review the print preview.",
        pageNumber: page.pageNumber,
        blockId: block.id,
        blockType: block.type,
        fixable: false
      });
    });
  });

  return warnings;
}
