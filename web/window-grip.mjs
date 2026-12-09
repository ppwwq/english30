const arrowSteps = new Map([
  ['ArrowLeft', [-16, 0]],
  ['ArrowRight', [16, 0]],
  ['ArrowUp', [0, -16]],
  ['ArrowDown', [0, 16]],
]);

export function bindWindowGrip(handle, { read, change, active = () => true }) {
  let start,
    frame = 0,
    pending = null;
  const flush = () => {
    frame = 0;
    if (!pending || !start) return;
    const delta = pending;
    pending = null;
    change(start.box, delta.dx, delta.dy);
  };
  handle.onpointerdown = (event) => {
    if (!active() || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    start = { id: event.pointerId, x: event.clientX, y: event.clientY, box: read() };
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = (event) => {
    if (event.pointerId !== start?.id) return;
    pending = { dx: event.clientX - start.x, dy: event.clientY - start.y };
    if (!frame) frame = requestAnimationFrame(flush);
  };
  handle.onlostpointercapture = () => {
    if (frame) {
      cancelAnimationFrame(frame);
      flush();
    }
    start = null;
    pending = null;
  };
  handle.onkeydown = (event) => {
    const step = arrowSteps.get(event.key);
    if (!step || !active()) return;
    event.preventDefault();
    event.stopPropagation();
    change(read(), ...step);
  };
}
