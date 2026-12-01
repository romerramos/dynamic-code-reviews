// The agent's pointer, drawn into the app's own page while browse records a QA review (Start QA
// review). browse clicks through the DevTools protocol: real input events, but no system pointer, and
// its recording shows none, so the clip would show the app changing by itself. This draws a pointer at
// the coordinates of those same events, and a ring on each click, inside the recorded frames: it can
// only be where the app was actually pointed at. Run it in the tab after each page load; a new page
// starts with the pointer where the last one left it. The same pointer as the review's (app-agent.js).
(() => {
  if (window.__dcrPointer) return 'already drawn';
  window.__dcrPointer = true;
  const MOVE = 'transform .18s cubic-bezier(.2,.7,.3,1)';
  const pointer = document.createElement('div');
  pointer.setAttribute('data-dcr-overlay', '');
  pointer.setAttribute('aria-hidden', 'true');
  pointer.style.cssText = `position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:24px;height:24px;transform:translate(-200px,-200px);transition:${MOVE};will-change:transform`;
  pointer.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.45))"><path d="M4 2.5 4 19.5 8.6 15.4 11.5 21.6 14.3 20.3 11.4 14.2 17.6 14.2Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  document.documentElement.append(pointer);
  const pointAt = (x, y) => {
    pointer.style.transform = `translate(${x - 4}px, ${y - 2.5}px)`;
    try { sessionStorage.setItem('dcr-qa-pointer', JSON.stringify([x, y])); } catch { /* this page only */ }
  };
  const ripple = (x, y) => {
    const ring = document.createElement('div');
    ring.setAttribute('data-dcr-overlay', '');
    ring.style.cssText = `position:fixed;left:${x - 14}px;top:${y - 14}px;z-index:2147483646;pointer-events:none;width:28px;height:28px;border-radius:50%;border:2px solid rgba(79,75,196,.9);background:rgba(79,75,196,.18);transform:scale(.4);opacity:1;transition:transform .35s ease-out,opacity .45s ease-out`;
    document.documentElement.append(ring);
    requestAnimationFrame(() => { ring.style.transform = 'scale(1.3)'; ring.style.opacity = '0'; });
    setTimeout(() => ring.remove(), 500);
  };
  // Where the last page left it, without gliding in from the corner.
  try {
    const last = JSON.parse(sessionStorage.getItem('dcr-qa-pointer') || 'null');
    if (Array.isArray(last)) { pointer.style.transition = 'none'; pointAt(last[0], last[1]); requestAnimationFrame(() => { pointer.style.transition = MOVE; }); }
  } catch { /* starts off screen */ }
  addEventListener('mousemove', event => pointAt(event.clientX, event.clientY), true);
  addEventListener('mousedown', event => { pointAt(event.clientX, event.clientY); ripple(event.clientX, event.clientY); }, true);
  return 'drawn';
})()
