// Every file: URL has the opaque origin "null", so an origin comparison lets a
// dropped .html file replace the page (and keep its preload bridge). Compare
// the page itself.
function isSamePage(currentUrl, targetUrl) {
  try {
    const a = new URL(currentUrl);
    const b = new URL(targetUrl);
    return a.protocol === b.protocol && a.host === b.host && a.pathname === b.pathname;
  } catch {
    return false;
  }
}

// Only the window's own top frame may call its IPC handlers: an iframe, or
// another window, never has a legitimate reason to.
function isTrustedSender(event, window) {
  if (!window || window.isDestroyed()) return false;
  return event.sender === window.webContents && event.senderFrame === event.sender.mainFrame;
}

module.exports = { isSamePage, isTrustedSender };
