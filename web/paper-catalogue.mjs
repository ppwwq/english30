let request;
let practiceRequest;
let lessonRequest;

function takePrefetched(url) {
  const store = globalThis.__e30Fetch;
  const early = store?.[url];
  if (early) delete store[url];
  return early || fetch(url);
}

export function loadPaperCatalogue() {
  return (request ||= takePrefetched('./papers/catalogue.json')
    .then((response) => {
      if (!response.ok) throw Error('原卷目录未能载入，请重试。');
      return response.json();
    })
    .catch((error) => {
      request = null;
      throw error;
    }));
}

export function loadPracticeCatalogue() {
  return (practiceRequest ||= takePrefetched('./papers/practice-catalogue.json')
    .then((response) => {
      if (!response.ok) throw Error('原卷精练目录载入失败，请重试。');
      return response.json();
    })
    .catch((error) => {
      practiceRequest = null;
      throw error;
    }));
}

export function loadLessonCatalogue() {
  return (lessonRequest ||= takePrefetched('./lesson-catalogue.json')
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => {
      lessonRequest = null;
      return null;
    }));
}
