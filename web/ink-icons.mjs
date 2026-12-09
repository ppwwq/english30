const ns = 'http://www.w3.org/2000/svg';
export function createIcon(name) {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', new URL('./ink-icons.svg#' + name, import.meta.url).href);
  svg.append(use);
  return svg;
}

export function inkIcon(control, name, label, shortLabel) {
  control.classList.add('ink-icon-control');
  control.setAttribute('aria-label', label);
  control.title = label;
  control.replaceChildren(createIcon(name));
  if (shortLabel) {
    const text = document.createElement('span');
    text.className = 'paper-control-label';
    text.textContent = shortLabel;
    control.append(text);
  }
}
