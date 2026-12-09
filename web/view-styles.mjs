// Keep the original cascade order even when a view's stylesheet loads later.
const groups = Array.from(document.querySelectorAll('template[data-styles-for]'), (anchor) => ({
  anchor,
  views: anchor.dataset.stylesFor.split(' '),
  ready: null,
}));

function load(group) {
  if (group.ready) return group.ready;
  const { anchor } = group;
  const link = anchor.content.querySelector('link').cloneNode();
  group.ready = new Promise((resolve, reject) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener(
      'error',
      () => {
        link.replaceWith(anchor);
        group.ready = null;
        reject(new Error('界面样式未能载入。'));
      },
      { once: true },
    );
    anchor.replaceWith(link);
  });
  return group.ready;
}

export function loadViewStyles(view) {
  return Promise.all(groups.filter((group) => group.views.includes(view)).map(load));
}
