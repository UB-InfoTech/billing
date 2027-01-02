const RESIZE_DIRECTIONS = new Set(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);

const toFiniteNumber = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Place a block against one page edge or in the centre of one axis.
 * The element's size and its other axis are kept unchanged.
 */
function getInvoiceBlockAlignmentPatch(block, alignment) {
  if (!block) return null;

  const width = clamp(toFiniteNumber(block.w, 0), 0, 100);
  const height = clamp(toFiniteNumber(block.h, 0), 0, 100);

  if (alignment === "left") return { x: 0 };
  if (alignment === "center") return { x: (100 - width) / 2 };
  if (alignment === "right") return { x: 100 - width };
  if (alignment === "top") return { y: 0 };
  if (alignment === "middle") return { y: (100 - height) / 2 };
  if (alignment === "bottom") return { y: 100 - height };
  return null;
}

/**
 * Return a safe percentage-based geometry patch for resizing one invoice block.
 * The opposite edge stays fixed when resizing from the north or west.
 */
function getInvoiceBlockResizePatch(block, handle, deltaX = 0, deltaY = 0) {
  if (!block || !RESIZE_DIRECTIONS.has(handle)) return null;

  const minWidth = 3;
  const minHeight = 2;
  const x = clamp(toFiniteNumber(block.x, 0), 0, 100 - minWidth);
  const y = clamp(toFiniteNumber(block.y, 0), 0, 100 - minHeight);
  const width = clamp(toFiniteNumber(block.w, minWidth), minWidth, 100 - x);
  const height = clamp(toFiniteNumber(block.h, minHeight), minHeight, 100 - y);
  const dx = toFiniteNumber(deltaX, 0);
  const dy = toFiniteNumber(deltaY, 0);
  const right = x + width;
  const bottom = y + height;

  let nextX = x;
  let nextY = y;
  let nextWidth = width;
  let nextHeight = height;

  if (handle.includes("w")) {
    nextX = clamp(x + dx, 0, right - minWidth);
    nextWidth = right - nextX;
  } else if (handle.includes("e")) {
    nextWidth = clamp(width + dx, minWidth, 100 - x);
  }

  if (handle.includes("n")) {
    nextY = clamp(y + dy, 0, bottom - minHeight);
    nextHeight = bottom - nextY;
  } else if (handle.includes("s")) {
    nextHeight = clamp(height + dy, minHeight, 100 - y);
  }

  return { x: nextX, y: nextY, w: nextWidth, h: nextHeight };
}


/**
 * Align a group by its collective outer edges or collective centre line.
 * Returns one position patch per selected block; sizes remain unchanged.
 */
function getInvoiceGroupAlignmentPatches(blocks, alignment) {
  if (!Array.isArray(blocks) || blocks.length < 2) return [];
  const items = blocks.filter(block => block && block.id).map(block => ({
    id: block.id,
    x: toFiniteNumber(block.x, 0),
    y: toFiniteNumber(block.y, 0),
    w: Math.max(0, toFiniteNumber(block.w, 0)),
    h: Math.max(0, toFiniteNumber(block.h, 0))
  }));
  if (items.length < 2) return [];

  if (["left", "center", "right"].includes(alignment)) {
    const left = Math.min(...items.map(item => item.x));
    const right = Math.max(...items.map(item => item.x + item.w));
    return items.map(item => ({
      id: item.id,
      x: alignment === "left" ? left
        : alignment === "center" ? (left + right - item.w) / 2
          : right - item.w
    }));
  }
  if (["top", "middle", "bottom"].includes(alignment)) {
    const top = Math.min(...items.map(item => item.y));
    const bottom = Math.max(...items.map(item => item.y + item.h));
    return items.map(item => ({
      id: item.id,
      y: alignment === "top" ? top
        : alignment === "middle" ? (top + bottom - item.h) / 2
          : bottom - item.h
    }));
  }
  return [];
}

/**
 * Evenly distribute at least three blocks by the clear gap between them.
 * The first and last blocks stay fixed; overlapping layouts are left unchanged.
 */
function getInvoiceGroupDistributionPatches(blocks, axis = "horizontal") {
  if (!Array.isArray(blocks) || blocks.length < 3) return [];
  if (axis !== "horizontal" && axis !== "vertical") return [];

  const horizontal = axis === "horizontal";
  const ids = new Set();
  const items = [];

  // Operate on the complete selection. Never silently omit malformed blocks
  // or move only part of a selected group.
  for (const block of blocks) {
    if (!block || block.id === undefined || block.id === null || block.id === "" || ids.has(block.id)) {
      return [];
    }
    ids.add(block.id);

    const x = Number(block.x);
    const y = Number(block.y);
    const width = Number(block.w);
    const height = Number(block.h);
    if (![x, y, width, height].every(Number.isFinite) ||
      width <= 0 || height <= 0 ||
      x < 0 || y < 0 || x + width > 100.001 || y + height > 100.001) {
      return [];
    }

    items.push({
      id: block.id,
      start: horizontal ? x : y,
      size: horizontal ? width : height,
      index: items.length
    });
  }

  items.sort((a, b) => a.start - b.start || a.index - b.index);

  // Distribution is a spacing tool, not an overlap-repair action. Existing
  // overlaps need a separate, explicitly reviewed layout correction.
  for (let index = 1; index < items.length; index += 1) {
    if (items[index - 1].start + items[index - 1].size > items[index].start + 0.001) {
      return [];
    }
  }

  const start = items[0].start;
  const end = items[items.length - 1].start + items[items.length - 1].size;
  const totalSize = items.reduce((sum, item) => sum + item.size, 0);
  const gap = (end - start - totalSize) / (items.length - 1);
  if (!Number.isFinite(gap) || gap < -0.000001) return [];

  let cursor = start;
  return items.map(item => {
    const patch = horizontal ? { id: item.id, x: cursor } : { id: item.id, y: cursor };
    cursor += item.size + Math.max(0, gap);
    return patch;
  });
}

/**
 * Move a selected group by one shared delta while keeping its outer bounds on-page.
 */
function getInvoiceGroupMovePatches(blocks, deltaX = 0, deltaY = 0) {
  if (!Array.isArray(blocks) || !blocks.length) return [];
  const items = blocks.filter(block => block && block.id).map(block => ({
    id: block.id,
    x: toFiniteNumber(block.x, 0),
    y: toFiniteNumber(block.y, 0),
    w: Math.max(0, toFiniteNumber(block.w, 0)),
    h: Math.max(0, toFiniteNumber(block.h, 0))
  }));
  if (!items.length) return [];

  const left = Math.min(...items.map(item => item.x));
  const top = Math.min(...items.map(item => item.y));
  const right = Math.max(...items.map(item => item.x + item.w));
  const bottom = Math.max(...items.map(item => item.y + item.h));
  const dx = clamp(toFiniteNumber(deltaX, 0), -left, 100 - right);
  const dy = clamp(toFiniteNumber(deltaY, 0), -top, 100 - bottom);

  return items.map(item => ({ id: item.id, x: item.x + dx, y: item.y + dy }));
}

/**
 * Resize several elements as one selection, preserving their relative positions.
 * The opposite outer edge remains fixed for west/north handles.
 */
function getInvoiceGroupResizePatches(blocks, handle, deltaX = 0, deltaY = 0) {
  if (!Array.isArray(blocks) || blocks.length < 2 || !RESIZE_DIRECTIONS.has(handle)) return [];
  const items = blocks.filter(block => block && block.id).map(block => ({
    id: block.id,
    x: toFiniteNumber(block.x, NaN),
    y: toFiniteNumber(block.y, NaN),
    w: toFiniteNumber(block.w, NaN),
    h: toFiniteNumber(block.h, NaN)
  }));
  if (items.length < 2 || items.some(item =>
    ![item.x, item.y, item.w, item.h].every(Number.isFinite) || item.w <= 0 || item.h <= 0
  )) return [];

  const left = Math.min(...items.map(item => item.x));
  const top = Math.min(...items.map(item => item.y));
  const right = Math.max(...items.map(item => item.x + item.w));
  const bottom = Math.max(...items.map(item => item.y + item.h));
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return [];

  const minScaleX = Math.max(...items.map(item => 3 / item.w));
  const minScaleY = Math.max(...items.map(item => 2 / item.h));
  const dx = toFiniteNumber(deltaX, 0);
  const dy = toFiniteNumber(deltaY, 0);
  let nextLeft = left;
  let nextRight = right;
  let nextTop = top;
  let nextBottom = bottom;

  if (handle.includes("w")) nextLeft = clamp(left + dx, 0, right - width * minScaleX);
  else if (handle.includes("e")) nextRight = clamp(right + dx, left + width * minScaleX, 100);
  if (handle.includes("n")) nextTop = clamp(top + dy, 0, bottom - height * minScaleY);
  else if (handle.includes("s")) nextBottom = clamp(bottom + dy, top + height * minScaleY, 100);

  const scaleX = (nextRight - nextLeft) / width;
  const scaleY = (nextBottom - nextTop) / height;
  if (![scaleX, scaleY].every(Number.isFinite) || scaleX <= 0 || scaleY <= 0) return [];

  return items.map(item => ({
    id: item.id,
    x: nextLeft + (item.x - left) * scaleX,
    y: nextTop + (item.y - top) * scaleY,
    w: item.w * scaleX,
    h: item.h * scaleY
  }));
}

/**
 * Snap a multi-element selection as one object to page guides and nearby
 * unselected elements. Returns a shared delta and the guides to display.
 */
function getInvoiceGroupSnapMove(blocks, allBlocks, deltaX = 0, deltaY = 0, tolerance = 1.25) {
  const fallback = {
    deltaX: toFiniteNumber(deltaX, 0),
    deltaY: toFiniteNumber(deltaY, 0),
    guides: { vertical: [], horizontal: [] }
  };
  if (!Array.isArray(blocks) || !blocks.length || !Array.isArray(allBlocks)) return fallback;

  const items = blocks.filter(block => block && block.id).map(block => ({
    id: block.id,
    x: toFiniteNumber(block.x, NaN),
    y: toFiniteNumber(block.y, NaN),
    w: toFiniteNumber(block.w, NaN),
    h: toFiniteNumber(block.h, NaN)
  })).filter(item => [item.x, item.y, item.w, item.h].every(Number.isFinite) && item.w > 0 && item.h > 0);
  if (!items.length) return fallback;

  const selectedIds = new Set(items.map(item => item.id));
  const others = allBlocks.filter(block => block && block.id && !selectedIds.has(block.id) && block.visible !== false);
  const left = Math.min(...items.map(item => item.x));
  const top = Math.min(...items.map(item => item.y));
  const right = Math.max(...items.map(item => item.x + item.w));
  const bottom = Math.max(...items.map(item => item.y + item.h));
  const width = right - left;
  const height = bottom - top;
  const verticalLines = [5, 50, 95];
  const horizontalLines = [5, 50, 95];

  others.forEach(block => {
    const x = toFiniteNumber(block.x, NaN);
    const y = toFiniteNumber(block.y, NaN);
    const w = toFiniteNumber(block.w, NaN);
    const h = toFiniteNumber(block.h, NaN);
    if ([x, y, w, h].every(Number.isFinite)) {
      verticalLines.push(x, x + w / 2, x + w);
      horizontalLines.push(y, y + h / 2, y + h);
    }
  });

  const snapAxis = (origin, size, lines) => {
    let bestPosition = origin;
    let bestGuide = null;
    let bestDistance = Math.max(0, toFiniteNumber(tolerance, 1.25));
    [0, size / 2, size].forEach(offset => {
      lines.forEach(line => {
        const candidate = line - offset;
        if (candidate < 0 || candidate > 100 - size) return;
        const distance = Math.abs(candidate - origin);
        if (distance <= bestDistance) {
          bestDistance = distance;
          bestPosition = candidate;
          bestGuide = line;
        }
      });
    });
    return { position: bestPosition, guide: bestGuide };
  };

  const snappedX = snapAxis(left + toFiniteNumber(deltaX, 0), width, verticalLines);
  const snappedY = snapAxis(top + toFiniteNumber(deltaY, 0), height, horizontalLines);
  return {
    deltaX: snappedX.position - left,
    deltaY: snappedY.position - top,
    guides: {
      vertical: snappedX.guide === null ? [] : [snappedX.guide],
      horizontal: snappedY.guide === null ? [] : [snappedY.guide]
    }
  };
}

/**
 * Find visible invoice elements intersected by a percentage-based canvas selection.
 * Edge-only contact is not treated as a selection.
 */
function getInvoiceMarqueeSelection(blocks, selection) {
  if (!Array.isArray(blocks) || !selection) return [];

  const x = toFiniteNumber(selection.x, NaN);
  const y = toFiniteNumber(selection.y, NaN);
  const width = toFiniteNumber(selection.w, NaN);
  const height = toFiniteNumber(selection.h, NaN);
  if (![x, y, width, height].every(Number.isFinite) || width === 0 || height === 0) return [];

  const left = Math.min(x, x + width);
  const right = Math.max(x, x + width);
  const top = Math.min(y, y + height);
  const bottom = Math.max(y, y + height);

  return blocks.filter(block => {
    if (!block || !block.id || block.visible === false) return false;
    const blockX = toFiniteNumber(block.x, NaN);
    const blockY = toFiniteNumber(block.y, NaN);
    const blockWidth = toFiniteNumber(block.w, NaN);
    const blockHeight = toFiniteNumber(block.h, NaN);
    if (![blockX, blockY, blockWidth, blockHeight].every(Number.isFinite)) return false;
    if (blockWidth <= 0 || blockHeight <= 0) return false;

    return blockX < right
      && blockX + blockWidth > left
      && blockY < bottom
      && blockY + blockHeight > top;
  }).map(block => block.id);
}


/**
 * Keep the selected-element toolbar readable at every canvas zoom level
 * while keeping it inside the visible page.
 */
function getInvoiceContextToolbarPosition(blockOrBlocks, options = {}) {
  const blocks = (Array.isArray(blockOrBlocks) ? blockOrBlocks : [blockOrBlocks])
    .filter(block => block && block.visible !== false);
  if (!blocks.length) return null;

  const pageWidth = toFiniteNumber(options.pageWidth, 794);
  const pageHeight = toFiniteNumber(options.pageHeight, 1123);
  const canvasScale = Math.max(0.1, toFiniteNumber(options.scale, 1));
  const toolbarWidth = clamp(toFiniteNumber(options.toolbarWidth, 252), 160, 420);
  const toolbarHeight = clamp(toFiniteNumber(options.toolbarHeight, 44), 36, 100);
  const gap = clamp(toFiniteNumber(options.gap, 8), 0, 24);
  const margin = clamp(toFiniteNumber(options.margin, 4), 0, 20);

  if (pageWidth <= 0 || pageHeight <= 0) return null;

  const bounds = blocks.map(block => {
    const x = clamp(toFiniteNumber(block.x, 0), 0, 100);
    const y = clamp(toFiniteNumber(block.y, 0), 0, 100);
    const width = clamp(toFiniteNumber(block.w, 0), 0, 100);
    const height = clamp(toFiniteNumber(block.h, 0), 0, 100);
    return { left: x, top: y, right: Math.min(100, x + width), bottom: Math.min(100, y + height) };
  });
  const selectionLeft = Math.min(...bounds.map(item => item.left));
  const selectionTop = Math.min(...bounds.map(item => item.top));
  const selectionBottom = Math.max(...bounds.map(item => item.bottom));

  const visibleWidth = Math.min(toolbarWidth, Math.max(80, pageWidth * canvasScale - margin * 2));
  const localWidth = visibleWidth / canvasScale;
  const localHeight = toolbarHeight / canvasScale;
  const localGap = gap / canvasScale;
  const localMargin = margin / canvasScale;
  const blockTop = selectionTop * pageHeight / 100;
  const blockBottom = selectionBottom * pageHeight / 100;
  const spaceAbove = blockTop - localMargin;
  const spaceBelow = pageHeight - blockBottom - localMargin;
  const placement = spaceAbove >= localHeight + localGap || spaceAbove >= spaceBelow
    ? "above"
    : "below";

  const maxLeft = Math.max(localMargin, pageWidth - localWidth - localMargin);
  const left = clamp(selectionLeft * pageWidth / 100, localMargin, maxLeft);
  const maxTop = Math.max(localMargin, pageHeight - localHeight - localMargin);
  const requestedTop = placement === "above"
    ? blockTop - localHeight - localGap
    : blockBottom + localGap;
  const top = clamp(requestedTop, localMargin, maxTop);

  return {
    left,
    top,
    width: visibleWidth,
    scale: 1 / canvasScale,
    placement
  };
}


/**
 * Snap an element's absolute top-left position to the selected page grid.
 * Geometry stays inside the page even when the last grid interval does not
 * divide the remaining space evenly.
 */
function getInvoiceGridSnapPosition(x, y, width, height, step = 2) {
  const requestedSpacing = toFiniteNumber(step, 2);
  const spacing = clamp(requestedSpacing > 0 ? requestedSpacing : 2, 0.25, 10);
  const safeWidth = clamp(toFiniteNumber(width, 0), 0, 100);
  const safeHeight = clamp(toFiniteNumber(height, 0), 0, 100);
  const snappedX = clamp(Math.round(toFiniteNumber(x, 0) / spacing) * spacing, 0, 100 - safeWidth);
  const snappedY = clamp(Math.round(toFiniteNumber(y, 0) / spacing) * spacing, 0, 100 - safeHeight);

  return {
    x: snappedX,
    y: snappedY,
    guides: {
      vertical: [snappedX],
      horizontal: [snappedY]
    }
  };
}

/**
 * Snap a group's outer top-left corner to the selected grid while preserving
 * every member's relative position.
 */
function getInvoiceGroupGridSnapMove(blocks, deltaX = 0, deltaY = 0, step = 2) {
  const fallback = {
    deltaX: toFiniteNumber(deltaX, 0),
    deltaY: toFiniteNumber(deltaY, 0),
    guides: { vertical: [], horizontal: [] }
  };
  if (!Array.isArray(blocks) || !blocks.length) return fallback;

  const items = [];
  const ids = new Set();
  for (const block of blocks) {
    if (!block || block.id === undefined || block.id === null || block.id === "" || ids.has(block.id)) return fallback;
    ids.add(block.id);
    const x = Number(block.x);
    const y = Number(block.y);
    const w = Number(block.w);
    const h = Number(block.h);
    if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 100.001 || y + h > 100.001) {
      return fallback;
    }
    items.push({ x, y, w, h });
  }

  const left = Math.min(...items.map(item => item.x));
  const top = Math.min(...items.map(item => item.y));
  const right = Math.max(...items.map(item => item.x + item.w));
  const bottom = Math.max(...items.map(item => item.y + item.h));
  const snapped = getInvoiceGridSnapPosition(
    left + toFiniteNumber(deltaX, 0),
    top + toFiniteNumber(deltaY, 0),
    right - left,
    bottom - top,
    step
  );

  return {
    deltaX: snapped.x - left,
    deltaY: snapped.y - top,
    guides: snapped.guides
  };
}

/**
 * Convert one block measurement between the editor's percentage geometry and
 * the printable area's real millimetre dimensions.
 */
function getInvoiceBlockMeasurement(block, key, contentWidthMm, contentHeightMm) {
  if (!block || !["x", "y", "w", "h"].includes(key)) return null;
  const dimension = key === "x" || key === "w" ? Number(contentWidthMm) : Number(contentHeightMm);
  const value = Number(block[key]);
  if (!Number.isFinite(dimension) || dimension <= 0 || !Number.isFinite(value)) return null;
  const bounds = getInvoiceBlockMeasurementBounds(block, key, contentWidthMm, contentHeightMm);
  if (!bounds) return null;
  const safeValue = clamp(value, bounds.min * 100 / dimension, bounds.max * 100 / dimension);
  return Number((safeValue * dimension / 100).toFixed(1));
}

/**
 * Return the safe physical range for an element edge or dimension.
 * Width and height retain the same minimum sizes used by the canvas handles.
 */
function getInvoiceBlockMeasurementBounds(block, key, contentWidthMm, contentHeightMm) {
  if (!block || !["x", "y", "w", "h"].includes(key)) return null;
  const horizontal = key === "x" || key === "w";
  const dimension = Number(horizontal ? contentWidthMm : contentHeightMm);
  if (!Number.isFinite(dimension) || dimension <= 0) return null;

  const width = clamp(toFiniteNumber(block.w, 3), 3, 100);
  const height = clamp(toFiniteNumber(block.h, 2), 2, 100);
  const x = clamp(toFiniteNumber(block.x, 0), 0, 100 - width);
  const y = clamp(toFiniteNumber(block.y, 0), 0, 100 - height);
  const bounds = {
    x: { min: 0, max: 100 - width },
    y: { min: 0, max: 100 - height },
    w: { min: 3, max: 100 - x },
    h: { min: 2, max: 100 - y }
  }[key];

  return {
    min: bounds.min * dimension / 100,
    max: bounds.max * dimension / 100
  };
}

/**
 * Convert a millimetre value to a percentage patch without allowing a block
 * to collapse or extend outside the printable page area.
 */
function getInvoiceBlockMeasurementPatch(block, key, millimetres, contentWidthMm, contentHeightMm) {
  const bounds = getInvoiceBlockMeasurementBounds(block, key, contentWidthMm, contentHeightMm);
  if (!bounds) return null;
  const dimension = key === "x" || key === "w" ? Number(contentWidthMm) : Number(contentHeightMm);
  const requested = Number(millimetres);
  if (!Number.isFinite(requested)) return null;

  const safeMillimetres = clamp(requested, bounds.min, bounds.max);
  return {
    [key]: Number((safeMillimetres / dimension * 100).toFixed(4))
  };
}

/**
 * Pointer events from a second touch or another active pointer must not
 * move or finish the drag that owns the canvas gesture.
 */
function isInvoicePointerIdMatch(activePointerId, eventPointerId) {
  return activePointerId === null || activePointerId === undefined ||
    eventPointerId === activePointerId;
}

/**
 * Return the exact design and history state to restore after an interrupted
 * pointer gesture. A marquee selection is transient and never changes design.
 */
function getInvoiceDragCancelSnapshot(drag) {
  if (!drag || drag.mode === "marquee" || drag.didMove !== true || !drag.initialDesign) {
    return null;
  }
  return {
    design: drag.initialDesign,
    history: drag.initialHistory ?? null
  };
}

export { getInvoiceBlockResizePatch, getInvoiceBlockAlignmentPatch, getInvoiceContextToolbarPosition, getInvoiceGroupAlignmentPatches, getInvoiceGroupDistributionPatches, getInvoiceGroupMovePatches, getInvoiceGroupResizePatches, getInvoiceGroupSnapMove, getInvoiceGridSnapPosition, getInvoiceGroupGridSnapMove, getInvoiceMarqueeSelection, getInvoiceBlockMeasurement, getInvoiceBlockMeasurementBounds, getInvoiceBlockMeasurementPatch, isInvoicePointerIdMatch, getInvoiceDragCancelSnapshot };
