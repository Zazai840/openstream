// Where the pointer is relative to the pill. The window ignores the mouse so
// it never steals clicks; forwarded mouse moves proved unreliable when the
// app has no window open (no Dock icon), so main polls the cursor position
// instead and only lets clicks through to the cancel cross.
const CANCEL_SIZE = 18;
const CANCEL_INSET = 8;

function pointerOverPill(point, bounds) {
  const over =
    point.x >= bounds.x && point.x < bounds.x + bounds.width &&
    point.y >= bounds.y && point.y < bounds.y + bounds.height;
  if (!over) return { over: false, overCancel: false };
  const right = bounds.x + bounds.width - CANCEL_INSET;
  const top = bounds.y + (bounds.height - CANCEL_SIZE) / 2;
  const overCancel =
    point.x >= right - CANCEL_SIZE && point.x < right &&
    point.y >= top && point.y < top + CANCEL_SIZE;
  return { over: true, overCancel };
}

module.exports = { pointerOverPill, CANCEL_SIZE, CANCEL_INSET };
