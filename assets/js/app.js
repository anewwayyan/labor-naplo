const pages = ['home', 'results', 'documents', 'profile'];
const allNavButtons = document.querySelectorAll('[data-page]');
const toast = document.getElementById('toast');
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

function navigate(page) {
  if (!pages.includes(page)) return;
  pages.forEach(name => document.getElementById(`page-${name}`).classList.toggle('active', name === page));
  allNavButtons.forEach(button => button.classList.toggle('active', button.dataset.page === page));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (page === 'documents') loadReports();
  if (page === 'results') loadLabValues();
  if (page === 'home') loadLatestLabValues();
}

allNavButtons.forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.go)));

const fileInput = document.getElementById('fileInput');
const dropzone = document.getElementById('dropzone');
const selectedFile = document.getElementById('selectedFile');
const fileName = document.getElementById('fileName');
const fileSize = document.getElementById('fileSize');
const uploadButton = document.getElementById('uploadFile');
const firstUploadPrompt = document.getElementById('firstUploadPrompt');

function hideFirstUploadPrompt() {
  if (firstUploadPrompt) firstUploadPrompt.hidden = true;
}
let selectedPdfFile = null;

const reportsList = document.getElementById('reportsList');
const reportsLoading = document.getElementById('reportsLoading');
const reportsEmpty = document.getElementById('reportsEmpty');
const reportsError = document.getElementById('reportsError');
const reportsCount = document.getElementById('reportsCount');
let reportsLoaded = false;
let reportsLoadingNow = false;
let activePdfObjectUrl = null;
const pdfPreview = document.getElementById('pdfPreview');
const pdfPreviewFrame = document.getElementById('pdfPreviewFrame');
const pdfPreviewTitle = document.getElementById('pdfPreviewTitle');
const pdfPreviewError = document.getElementById('pdfPreviewError');
const pdfPreviewLoading = document.getElementById('pdfPreviewLoading');

function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value) {
  if (!value) return 'Nincs megadva';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Nincs megadva';
  return new Intl.DateTimeFormat('hu-HU').format(date);
}

function statusText(status) {
  const labels = {
    Draft: 'Feldolgozásra vár',
    Review: 'Ellenőrzés szükséges',
    Approved: 'Jóváhagyva',
    DeletePending: 'Törlésre vár'
  };
  return labels[status] || 'Ismeretlen állapot';
}

function appendReportDetail(container, label, value) {
  const item = document.createElement('div');
  item.className = 'report-detail';
  const caption = document.createElement('span');
  caption.textContent = label;
  const content = document.createElement('strong');
  content.textContent = value;
  item.append(caption, content);
  container.append(item);
}

async function deleteReport(reportId, button) {
  if (!window.confirm('Biztosan törlöd ezt a leletet? A PDF-fájl eltávolításra kerül, és a művelet nem vonható vissza.')) {
    return;
  }
  if (!window.LABORNAPLO_AUTH?.deleteReport) {
    showToast('A törlés szolgáltatás még nem érhető el. Frissítsd az oldalt később.');
    return;
  }

  button.disabled = true;
  button.textContent = 'Törlés…';
  try {
    await window.LABORNAPLO_AUTH.deleteReport(reportId);
    reportsLoaded = false;
    showToast('A lelet törlése sikerült.');
    await loadReports(true);
  } catch (error) {
    console.error('[Leletke report delete]', error);
    showToast(error?.message || 'A lelet törlése nem sikerült. Próbáld újra.');
    button.disabled = false;
    button.textContent = 'Törlés';
  }
}

function closePdfPreview() {
  pdfPreview.hidden = true;
  pdfPreviewFrame.removeAttribute('src');
  if (activePdfObjectUrl) {
    URL.revokeObjectURL(activePdfObjectUrl);
    activePdfObjectUrl = null;
  }
  pdfPreviewError.hidden = true;
  pdfPreviewLoading.hidden = true;
  document.body.classList.remove('pdf-preview-open');
}

async function openPdfPreview(report, button) {
  if (!window.LABORNAPLO_AUTH?.getReportPdf) {
    showToast('A PDF-megjelenítés még nem érhető el. Frissítsd az oldalt később.');
    return;
  }

  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'Megnyitás…';
  pdfPreview.hidden = false;
  pdfPreviewTitle.textContent = report.originalFileName || 'Laborlelet.pdf';
  pdfPreviewLoading.hidden = false;
  pdfPreviewError.hidden = true;
  document.body.classList.add('pdf-preview-open');

  try {
    const pdfBlob = await window.LABORNAPLO_AUTH.getReportPdf(report.reportId);
    if (pdfPreview.hidden) return;
    if (activePdfObjectUrl) URL.revokeObjectURL(activePdfObjectUrl);
    activePdfObjectUrl = URL.createObjectURL(pdfBlob);
    // Keep the browser's built-in PDF controls available for page navigation
    // and zoom. The temporary object URL is revoked when the viewer closes.
    pdfPreviewFrame.src = activePdfObjectUrl;
  } catch (error) {
    console.error('[Leletke PDF preview]', error);
    pdfPreviewError.textContent = error?.message || 'A PDF megnyitása nem sikerült.';
    pdfPreviewError.hidden = false;
  } finally {
    pdfPreviewLoading.hidden = true;
    button.disabled = false;
    button.textContent = originalText;
  }
}

function renderReports(reports) {
  reportsList.replaceChildren();
  reportsCount.textContent = `${reports.length} ${reports.length === 1 ? 'lelet' : 'lelet'}`;

  if (reports.length === 0) {
    reportsEmpty.hidden = false;
    return;
  }

  reportsEmpty.hidden = true;
  for (const report of reports) {
    const card = document.createElement('article');
    card.className = 'card report-card';

    const header = document.createElement('div');
    header.className = 'report-card-header';

    const file = document.createElement('div');
    file.className = 'report-file';
    const icon = document.createElement('div');
    icon.className = 'file-badge';
    icon.textContent = '▤';
    const nameWrap = document.createElement('div');
    nameWrap.className = 'report-file-name';
    const name = document.createElement('strong');
    name.textContent = report.originalFileName || 'Névtelen lelet.pdf';
    const uploaded = document.createElement('span');
    uploaded.textContent = `Feltöltve: ${formatDate(report.createdAt)}`;
    nameWrap.append(name, uploaded);
    file.append(icon, nameWrap);

    const actions = document.createElement('div');
    actions.className = 'report-card-actions';
    const status = document.createElement('span');
    status.className = `report-status ${report.status === 'Approved' ? 'is-approved' : report.status === 'Draft' ? 'is-draft' : report.status === 'Review' ? 'is-review' : ''}`;
    status.textContent = statusText(report.status);

    const deleteButton = document.createElement('button');
    const previewButton = document.createElement('button');
    previewButton.type = 'button';
    previewButton.className = 'report-preview-btn';
    previewButton.textContent = 'PDF megtekintése';
    previewButton.setAttribute('aria-label', `PDF megtekintése: ${report.originalFileName || 'Névtelen lelet'}`);
    previewButton.addEventListener('click', () => openPdfPreview(report, previewButton));

    deleteButton.type = 'button';
    deleteButton.className = 'report-delete-btn';
    deleteButton.textContent = 'Törlés';
    deleteButton.setAttribute('aria-label', `Lelet törlése: ${report.originalFileName || 'Névtelen lelet'}`);
    deleteButton.addEventListener('click', () => deleteReport(report.reportId, deleteButton));
    if (report.status === 'Draft' || report.status === 'Review') {
      const processButton = document.createElement('button');
      processButton.type = 'button';
      processButton.className = 'report-preview-btn';
      processButton.textContent = report.status === 'Review'
        ? 'Ellenőrzés'
        : 'Jóváhagyás';
      processButton.addEventListener('click', () => {
        if (report.status === 'Review') openReportReview(report);
        else startReportExtraction(report, processButton);
      });
      actions.append(status, processButton, previewButton, deleteButton);
    } else {
      actions.append(status);
      if (!report.sampleDate && report.status === 'Approved') {
        const dateButton = document.createElement('button');
        dateButton.type = 'button';
        dateButton.className = 'report-preview-btn';
        dateButton.textContent = 'Mintavételi dátum felismerése';
        dateButton.addEventListener('click', () => startReportExtraction(report, dateButton));
        actions.append(dateButton);
      }
      actions.append(previewButton, deleteButton);
    }
    header.append(file, actions);

    const details = document.createElement('div');
    details.className = 'report-details';
    appendReportDetail(details, 'Laboratórium', report.labName || 'Nincs megadva');
    appendReportDetail(details, 'Mintavétel dátuma', formatDate(report.sampleDate));
    appendReportDetail(details, 'Fájlméret', formatBytes(report.fileSizeBytes));

    card.append(header, details);
    reportsList.append(card);
  }
}

async function loadReports(force = false) {
  if (reportsLoadingNow || (reportsLoaded && !force)) return;
  if (!window.LABORNAPLO_AUTH?.listReports) {
    reportsError.hidden = false;
    reportsError.textContent = 'A leletlista szolgáltatás még nem érhető el. Frissítsd az oldalt később.';
    return;
  }

  reportsLoadingNow = true;
  reportsLoading.hidden = false;
  reportsEmpty.hidden = true;
  reportsError.hidden = true;
  try {
    const reports = await window.LABORNAPLO_AUTH.listReports();
    renderReports(reports);
    if (reports.length > 0) hideFirstUploadPrompt();
    reportsLoaded = true;
  } catch (error) {
    console.error('[Leletke reports]', error);
    reportsError.textContent = error?.message || 'A leletek betöltése nem sikerült.';
    reportsError.hidden = false;
  } finally {
    reportsLoading.hidden = true;
    reportsLoadingNow = false;
  }
}

document.getElementById('refreshReports').addEventListener('click', () => loadReports(true));

function clearSelectedFile() {
  selectedPdfFile = null;
  fileInput.value = '';
  uploadButton.disabled = true;
  selectedFile.classList.remove('visible');
}

function handleFile(file) {
  if (!file) return;
  const isPdf = /\.pdf$/i.test(file.name) &&
    (!file.type || file.type === 'application/pdf' || file.type === 'application/octet-stream');
  if (!isPdf) {
    clearSelectedFile();
    showToast('Csak PDF-fájlt lehet kiválasztani.');
    return;
  }
  if (file.size > 4 * 1024 * 1024) {
    clearSelectedFile();
    showToast('A fájl túl nagy. Az ingyenes OCR-hez legfeljebb 4 MB-os PDF tölthető fel.');
    return;
  }
  selectedPdfFile = file;
  fileName.textContent = file.name;
  fileSize.textContent = formatBytes(file.size);
  selectedFile.classList.add('visible');
  uploadButton.disabled = false;
  showToast('A PDF kiválasztva. Feltöltésre kész.');
}

document.getElementById('topUpload').addEventListener('click', () => {
  navigate('home');
  document.getElementById('upload-area').scrollIntoView({ behavior: 'smooth', block: 'center' });
  fileInput.click();
});
dropzone.addEventListener('click', event => {
  if (event.target.closest('button')) return;
  fileInput.click();
});
dropzone.addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileInput.click(); }
});
fileInput.addEventListener('change', () => handleFile(fileInput.files[0]));
document.getElementById('removeFile').addEventListener('click', () => {
  clearSelectedFile();
  showToast('A kiválasztott fájl eltávolítva.');
});

['dragenter', 'dragover'].forEach(type => dropzone.addEventListener(type, event => {
  event.preventDefault(); dropzone.classList.add('dragover');
}));
['dragleave', 'drop'].forEach(type => dropzone.addEventListener(type, event => {
  event.preventDefault(); dropzone.classList.remove('dragover');
}));
dropzone.addEventListener('drop', event => handleFile(event.dataTransfer.files[0]));

uploadButton.addEventListener('click', async () => {
  const file = selectedPdfFile;
  if (!file) {
    showToast('Előbb válassz ki egy PDF-fájlt.');
    return;
  }
  if (!window.LABORNAPLO_AUTH?.uploadPdf) {
    showToast('A biztonságos feltöltés még nem érhető el. Frissítsd az oldalt.');
    return;
  }

  uploadButton.disabled = true;
  uploadButton.classList.add('is-loading');
  uploadButton.setAttribute('aria-busy', 'true');
  uploadButton.textContent = 'Feltöltés…';
  try {
    const result = await window.LABORNAPLO_AUTH.uploadPdf(file);
    const uploadedName = result.report.originalFileName || file.name;
    clearSelectedFile();
    hideFirstUploadPrompt();
    showToast(`Sikeres feltöltés: ${uploadedName}`);
    reportsLoaded = false;
    if (document.getElementById('page-documents').classList.contains('active')) {
      await loadReports(true);
    }
  } catch (error) {
    console.error('[Leletke upload]', error);
    showToast(error?.message || 'A feltöltés nem sikerült. Próbáld újra.');
    uploadButton.disabled = !selectedPdfFile;
  } finally {
    uploadButton.classList.remove('is-loading');
    uploadButton.removeAttribute('aria-busy');
    uploadButton.textContent = 'Feltöltés';
  }
});


// Laboratory OCR review and approved result rendering.
const reviewPanel = document.getElementById('reviewPanel');
const reviewValuesContainer = document.getElementById('reviewValues');
const reviewReportName = document.getElementById('reviewReportName');
const reviewStatus = document.getElementById('reviewStatus');
const approveValuesButton = document.getElementById('approveValuesButton');
const cancelReviewButton = document.getElementById('cancelReviewButton');
const labValuesList = document.getElementById('labValuesList');
const labValuesEmpty = document.getElementById('labValuesEmpty');
const labValuesError = document.getElementById('labValuesError');
const labValuesCount = document.getElementById('labValuesCount');
let activeReviewReport = null;
let reviewItems = [];
let labValuesLoading = false;
let labValuesCache = null;
let labValuesRequest = null;

async function getCachedLabValues(force = false) {
  if (labValuesRequest) return labValuesRequest;
  if (!force && Array.isArray(labValuesCache)) return labValuesCache;
  labValuesRequest = window.LABORNAPLO_AUTH.listLabValues();
  try {
    labValuesCache = await labValuesRequest;
    return labValuesCache;
  } finally {
    labValuesRequest = null;
  }
}

function setReviewStatus(message, state = '') {
  reviewStatus.textContent = message;
  reviewStatus.dataset.state = state;
}

function createReviewField(label, value, field) {
  const wrapper = document.createElement('label');
  wrapper.className = 'review-field';
  const caption = document.createElement('span');
  caption.textContent = label;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value ?? '';
  input.dataset.field = field;
  input.autocomplete = 'off';
  wrapper.append(caption, input);
  return wrapper;
}

function renderReviewItems() {
  reviewValuesContainer.replaceChildren();
  reviewItems.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'review-value-row';
    row.dataset.index = String(index);
    row.append(
      createReviewField('Vizsgálat neve', item.rawParameterName || '', 'parameterName'),
      createReviewField('Eredmény', item.parsedNumericValue ?? item.rawValue ?? '', 'value'),
      createReviewField('Mértékegység', item.unit || '', 'unit'),
      createReviewField('Referencia-tartomány', normalizeReferenceLimit(item.referenceRange || ''), 'referenceRange')
    );
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'review-remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Érték eltávolítása');
    remove.addEventListener('click', () => {
      reviewItems.splice(index, 1);
      renderReviewItems();
      setReviewStatus('A törölt sor nem kerül mentésre.');
    });
    row.append(remove);
    reviewValuesContainer.append(row);
  });
  approveValuesButton.disabled = reviewItems.length === 0;
}

function showReportReview(report, items) {
  activeReviewReport = report;
  reviewItems = Array.isArray(items) ? items.map(item => ({ ...item })) : [];
  reviewReportName.textContent = report.originalFileName || 'Feltöltött laborlelet';
  reviewPanel.hidden = false;
  setReviewStatus(reviewItems.length + ' felismert érték. Mentés előtt ellenőrizd őket.');
  renderReviewItems();
  navigate('results');
  reviewPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function openReportReview(report) {
  if (!window.LABORNAPLO_AUTH?.listExtractedReportValues) {
    showToast('Az ellenőrző felület még nem érhető el. Frissítsd az oldalt.');
    return;
  }
  try {
    const items = await window.LABORNAPLO_AUTH.listExtractedReportValues(report.reportId);
    showReportReview(report, items);
  } catch (error) {
    showToast(error?.message || 'A kinyert értékek betöltése nem sikerült.');
  }
}

async function startReportExtraction(report, button) {
  if (!window.LABORNAPLO_AUTH?.extractReportValues) {
    showToast('A leletfeldolgozás még nincs összekötve az API-val.');
    return;
  }
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = 'Feldolgozás…';
  try {
    const result = await window.LABORNAPLO_AUTH.extractReportValues(report.reportId);
    if (report.status === 'Approved' && result.alreadyProcessed) {
      showToast(result.metadataUpdated
        ? 'A mintavételi dátum felismerése sikerült.'
        : 'A dátumot nem sikerült biztosan felismerni. A lelet adatai nem változtak.');
      reportsLoaded = false;
      labValuesCache = null;
      latestLabValuesLoaded = false;
      await loadReports(true);
      return;
    }
    showToast(result.alreadyProcessed ? 'A lelet már fel van dolgozva.' : 'A lelet feldolgozása elkészült.');
    showReportReview(report, result.items || []);
    reportsLoaded = false;
  } catch (error) {
    console.error('[Leletke OCR]', error);
    showToast(error?.message || 'A lelet feldolgozása nem sikerült.');
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

function normalizeReferenceLimit(value) {
  const text = String(value || '').trim();
  const limit = text.match(/^(?:([<>≤≥])\s*(-?\d+(?:[.,]\d+)?)|(-?\d+(?:[.,]\d+)?)\s*([<>≤≥]))$/);
  if (!limit) return text;
  const inverse = { '<': '>', '>': '<', '≤': '≥', '≥': '≤' };
  const operator = limit[1] || inverse[limit[4]];
  const number = limit[2] || limit[3];
  return operator + number.replace(',', '.');
}

function parseReferenceRange(value) {
  const text = normalizeReferenceLimit(value);
  const limit = text.match(/^([<>≤≥])\s*(-?\d+(?:[.,]\d+)?)$/);
  if (limit) {
    const number = Number(limit[2].replace(',', '.'));
    if (!Number.isFinite(number)) return { low: null, high: null, operator: null };
    return limit[1] === '<' || limit[1] === '≤'
      ? { low: null, high: number, operator: limit[1] }
      : { low: number, high: null, operator: limit[1] };
  }
  const openLower = text.match(/^(-?\d+(?:[.,]\d+)?)\s*(?:-|–|—)$/);
  if (openLower) {
    const low = Number(openLower[1].replace(',', '.'));
    return Number.isFinite(low) ? { low, high: null, operator: null }
      : { low: null, high: null, operator: null };
  }
  const openUpper = text.match(/^(?:-|–|—)\s*(-?\d+(?:[.,]\d+)?)$/);
  if (openUpper) {
    const high = Number(openUpper[1].replace(',', '.'));
    return Number.isFinite(high) ? { low: null, high, operator: null }
      : { low: null, high: null, operator: null };
  }
  const match = text.match(/(-?\d+(?:[.,]\d+)?)\s*(?:-|–|—|\bto\b)\s*(-?\d+(?:[.,]\d+)?)/i);
  if (!match) return { low: null, high: null, operator: null };
  const low = Number(match[1].replace(',', '.'));
  const high = Number(match[2].replace(',', '.'));
  return Number.isFinite(low) && Number.isFinite(high) && low <= high
    ? { low, high, operator: null } : { low: null, high: null, operator: null };
}

function isOutsideReference(value, range) {
  if (value === null || (range.operator === null && range.low === null && range.high === null)) return null;
  if (range.operator === '<') return value >= range.high;
  if (range.operator === '≤') return value > range.high;
  if (range.operator === '>') return value <= range.low;
  if (range.operator === '≥') return value < range.low;
  if (range.low !== null && value < range.low) return true;
  if (range.high !== null && value > range.high) return true;
  return false;
}

cancelReviewButton.addEventListener('click', () => {
  if (!activeReviewReport) return;
  reviewPanel.hidden = true;
  activeReviewReport = null;
  reviewItems = [];
  approveValuesButton.disabled = false;
  reportsLoaded = false;
  navigate('documents');
  showToast('Az ellenőrzés megszakítva. A lelet nem lett jóváhagyva.');
});

approveValuesButton.addEventListener('click', async () => {
  if (!activeReviewReport || !window.LABORNAPLO_AUTH?.approveReportValues) return;
  const rows = [...reviewValuesContainer.querySelectorAll('.review-value-row')];
  const values = [];
  try {
    for (const row of rows) {
      const read = field => row.querySelector('[data-field="' + field + '"]')?.value.trim() || '';
      const parameterName = read('parameterName');
      const rawValue = read('value');
      const unit = read('unit');
      const referenceRange = read('referenceRange');
      if (!parameterName || !rawValue) throw new Error('A vizsgálat neve és eredménye nem maradhat üresen.');
      const numericText = rawValue.replace(',', '.');
      const numeric = /^-?\d+(?:\.\d+)?$/.test(numericText) ? Number(numericText) : null;
      const range = parseReferenceRange(referenceRange);
      const isAbnormal = isOutsideReference(numeric, range);
      values.push({
        extractedValueId: reviewItems[Number(row.dataset.index)]?.extractedValueId,
        parameterName,
        valueNumeric: numeric,
        valueText: numeric === null ? rawValue : null,
        unit,
        referenceRange: normalizeReferenceLimit(referenceRange).replace(/\s*(?:-|–|—|\bto\b)\s*/i, '–'),
        referenceLow: range.low,
        referenceHigh: range.high,
        isAbnormal
      });
    }
    if (!values.length) throw new Error('Legalább egy laborértéket hagyj meg a mentéshez.');
    approveValuesButton.disabled = true;
    setReviewStatus('Mentés folyamatban…');
    await window.LABORNAPLO_AUTH.approveReportValues(activeReviewReport.reportId, values);
    setReviewStatus('A jóváhagyott laborértékek mentése sikerült.', 'success');
    reviewPanel.hidden = true;
    activeReviewReport = null;
    reviewItems = [];
    showToast('A laborértékek mentése sikerült.');
    await loadLabValues(true);
    latestLabValuesLoaded = false;
    await loadLatestLabValues();
    reportsLoaded = false;
  } catch (error) {
    setReviewStatus(error?.message || 'A mentés nem sikerült. Ellenőrizd az adatokat.', 'error');
    approveValuesButton.disabled = false;
  }
});

let labFavoritesCache = null;
let labFavoritesRequest = null;
let labFavoritesAvailable = true;
let labFavoritesWarningShown = false;

function normalizeFavoriteKey(value) {
  return String(value || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

async function getLabFavorites(force = false) {
  if (labFavoritesRequest) return labFavoritesRequest;
  if (!force && Array.isArray(labFavoritesCache)) return labFavoritesCache;
  labFavoritesRequest = window.LABORNAPLO_AUTH.listLabFavorites();
  try {
    labFavoritesCache = await labFavoritesRequest;
    return labFavoritesCache;
  } finally {
    labFavoritesRequest = null;
  }
}

async function toggleLabFavorite(item, button) {
  if (!window.LABORNAPLO_AUTH?.saveLabFavorite || !window.LABORNAPLO_AUTH?.deleteLabFavorite) {
    showToast('A kedvencek szolgáltatás még nem érhető el.');
    return;
  }
  const key = normalizeFavoriteKey(item.parameterName || item.originalParameterName);
  const existing = (labFavoritesCache || []).find(favorite => favorite.normalizedName === key);
  button.disabled = true;
  try {
    if (existing) {
      await window.LABORNAPLO_AUTH.deleteLabFavorite(key);
      labFavoritesCache = labFavoritesCache.filter(favorite => favorite.normalizedName !== key);
      showToast('Eltávolítva a kedvencek közül.');
    } else {
      const displayName = item.parameterName || item.originalParameterName || 'Laborvizsgálat';
      await window.LABORNAPLO_AUTH.saveLabFavorite(displayName);
      labFavoritesCache = [...(labFavoritesCache || []), { normalizedName: key, displayName }];
      showToast('Hozzáadva a kedvencekhez.');
    }
    await loadLabValues(true);
    latestLabValuesLoaded = false;
    await loadLatestLabValues(true);
  } catch (error) {
    showToast(error?.message || 'A kedvenc módosítása nem sikerült.');
    button.disabled = false;
  }
}

function getLabValueStatus(item) {
  const numeric = item.valueNumeric === null || item.valueNumeric === undefined || item.valueNumeric === ''
    ? null : Number(String(item.valueNumeric).replace(',', '.'));
  if (numeric === null || !Number.isFinite(numeric)) return null;

  const parsedRange = parseReferenceRange(item.referenceRange || '');
  const low = item.referenceLow ?? parsedRange.low;
  const high = item.referenceHigh ?? parsedRange.high;

  if (parsedRange.operator === '<') return numeric >= high ? 'high' : 'normal';
  if (parsedRange.operator === '≤') return numeric > high ? 'high' : 'normal';
  if (parsedRange.operator === '>') return numeric <= low ? 'low' : 'normal';
  if (parsedRange.operator === '≥') return numeric < low ? 'low' : 'normal';

  if (low !== null && low !== undefined && numeric < Number(low)) return 'low';
  if (high !== null && high !== undefined && numeric > Number(high)) return 'high';
  if ((low !== null && low !== undefined) || (high !== null && high !== undefined)) return 'normal';
  return null;
}

function createLabValueCard(item, favoriteKeys) {
  const card = document.createElement('article');
  card.className = 'card lab-value-card';
  const main = document.createElement('div');
  main.className = 'lab-value-main';
  const name = document.createElement('div');
  name.className = 'lab-value-name';
  name.textContent = item.parameterName || 'Laborvizsgálat';
  const result = document.createElement('strong');
  result.className = 'lab-value-result';
  result.textContent = String(item.valueNumeric ?? item.valueText ?? '—') + (item.unit ? ' ' + item.unit : '');
  main.append(name, result);
  const meta = document.createElement('div');
  meta.className = 'lab-value-meta';
  if (item.referenceRange) {
    const reference = document.createElement('span');
    reference.textContent = 'Referencia: ' + normalizeReferenceLimit(item.referenceRange);
    meta.append(reference);
  }
  const status = getLabValueStatus(item);
  if (status) {
    const flag = document.createElement('span');
    flag.className = 'lab-value-flag is-' + status;
    flag.textContent = status === 'low' ? 'Alacsony' : status === 'high' ? 'Magas' : 'Normál';
    meta.append(flag);
  }
  card.append(main, meta);
  if (labFavoritesAvailable) {
    const favoriteButton = document.createElement('button');
    favoriteButton.type = 'button';
    favoriteButton.className = 'text-btn lab-favorite-toggle';
    const key = normalizeFavoriteKey(item.parameterName || item.originalParameterName);
    const isFavorite = favoriteKeys.has(key);
    favoriteButton.textContent = isFavorite ? '★ Kedvenc' : '☆ Kedvencekhez';
    favoriteButton.setAttribute('aria-pressed', String(isFavorite));
    favoriteButton.addEventListener('click', () => toggleLabFavorite(item, favoriteButton));
    card.append(favoriteButton);
  }
  return card;
}

async function loadLabValues(force = false) {
  if (labValuesLoading) return;
  if (!window.LABORNAPLO_AUTH?.listLabValues) {
    labValuesError.hidden = false;
    labValuesError.textContent = 'A laboreredmények szolgáltatás még nem érhető el.';
    return;
  }
  labValuesLoading = true;
  labValuesError.hidden = true;
  try {
    const items = await getCachedLabValues(force);
    let favorites = [];
    labFavoritesAvailable = false;
    if (window.LABORNAPLO_AUTH?.listLabFavorites) {
      try {
        favorites = await getLabFavorites(force);
        labFavoritesAvailable = true;
      } catch (favoriteError) {
        labFavoritesCache = [];
        if (!labFavoritesWarningShown) {
          showToast('A kedvencek még nem érhetők el. Az adatbázis-migráció telepítése szükséges.');
          labFavoritesWarningShown = true;
        }
      }
    }
    const favoriteKeys = new Set(favorites.map(favorite => favorite.normalizedName));
    labValuesList.replaceChildren();
    const groups = new Map();
    for (const item of items) {
      const key = item.reportId || item.originalFileName || 'unknown-report';
      if (!groups.has(key)) groups.set(key, { items: [], sampleDate: item.sampleDate || null });
      groups.get(key).items.push(item);
      if (!groups.get(key).sampleDate && item.sampleDate) groups.get(key).sampleDate = item.sampleDate;
    }
    const orderedGroups = [...groups.entries()].sort((a, b) =>
      String(b[1].sampleDate || '').localeCompare(String(a[1].sampleDate || ''))
    );
    labValuesCount.textContent = orderedGroups.length + ' lelet · ' + items.length + ' érték · ' + favorites.length + ' kedvenc';
    labValuesEmpty.hidden = items.length > 0;
    for (const [, group] of orderedGroups) {
      const heading = document.createElement('div');
      heading.className = 'latest-lab-report-heading';
      const title = document.createElement('strong');
      title.textContent = group.items[0]?.originalFileName || group.items[0]?.labName || 'Laborlelet';
      const date = document.createElement('span');
      date.textContent = 'Mintavétel: ' + formatDate(group.sampleDate);
      heading.append(title, date);
      labValuesList.append(heading);

      const matchingFavorites = group.items.filter(item =>
        favoriteKeys.has(normalizeFavoriteKey(item.parameterName || item.originalParameterName))
      );
      const previewItems = favorites.length ? matchingFavorites : group.items;
      const hiddenItems = favorites.length ? group.items.filter(item => !matchingFavorites.includes(item)) : [];
      const list = document.createElement('div');
      list.className = 'lab-report-values';
      previewItems.forEach(item => list.append(createLabValueCard(item, favoriteKeys)));
      if (favorites.length && !matchingFavorites.length) {
        const emptyFavorite = document.createElement('p');
        emptyFavorite.className = 'small-muted';
        emptyFavorite.textContent = 'Ebben a leletben nincs megjelölt kedvenc vizsgálat.';
        list.append(emptyFavorite);
      }
      if (hiddenItems.length) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'text-btn lab-report-expand';
        more.textContent = 'Teljes lelet kibontása (' + hiddenItems.length + ' további érték)';
        let expanded = false;
        more.addEventListener('click', () => {
          expanded = !expanded;
          if (expanded) {
            hiddenItems.forEach(item => list.append(createLabValueCard(item, favoriteKeys)));
            more.textContent = 'Lelet összecsukása';
          } else {
            [...list.querySelectorAll('.lab-value-card')].forEach(card => {
              const cardName = card.querySelector('.lab-value-name')?.textContent || '';
              if (hiddenItems.some(item => (item.parameterName || 'Laborvizsgálat') === cardName)) card.remove();
            });
            more.textContent = 'Teljes lelet kibontása (' + hiddenItems.length + ' további érték)';
          }
        });
        list.append(more);
      }
      labValuesList.append(list);
    }
  } catch (error) {
    labValuesError.textContent = error?.message || 'A laboreredmények betöltése nem sikerült.';
    labValuesError.hidden = false;
  } finally {
    labValuesLoading = false;
  }
}

const latestLabValuesList = document.getElementById('latestLabValuesList');
const latestLabValuesEmpty = document.getElementById('latestLabValuesEmpty');
const latestLabValuesLoading = document.getElementById('latestLabValuesLoading');
const latestLabValuesError = document.getElementById('latestLabValuesError');
let latestLabValuesLoaded = false;
let latestLabValuesLoadingNow = false;

async function loadLatestLabValues(force = false) {
  if (latestLabValuesLoadingNow || (latestLabValuesLoaded && !force)) return;
  if (!window.LABORNAPLO_AUTH?.listLabValues) {
    latestLabValuesError.hidden = false;
    latestLabValuesError.textContent = 'A laboreredmények szolgáltatás még nem érhető el.';
    return;
  }
  latestLabValuesLoadingNow = true;
  latestLabValuesLoading.hidden = false;
  latestLabValuesEmpty.hidden = true;
  latestLabValuesError.hidden = true;
  try {
    const items = await getCachedLabValues(force);
    latestLabValuesList.replaceChildren();
    if (!items.length) {
      latestLabValuesEmpty.hidden = false;
      latestLabValuesLoaded = true;
      return;
    }

    const reportGroups = new Map();
    for (const item of items) {
      const key = item.reportId || item.originalFileName || 'latest';
      const date = item.sampleDate || item.createdAt || '';
      const current = reportGroups.get(key);
      if (!current || String(date) > String(current.date)) reportGroups.set(key, { date, items: [] });
      reportGroups.get(key).items.push(item);
    }
    const latest = [...reportGroups.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    const reportTitle = latest.items[0]?.originalFileName || latest.items[0]?.labName || 'Legutóbbi lelet';
    const heading = document.createElement('div');
    heading.className = 'latest-lab-report-heading';
    const title = document.createElement('strong');
    title.textContent = reportTitle;
    const date = document.createElement('span');
    date.textContent = 'Mintavétel: ' + formatDate(latest.items[0]?.sampleDate);
    heading.append(title, date);
    latestLabValuesList.append(heading);

    for (const item of latest.items) {
      const card = document.createElement('article');
      card.className = 'card lab-value-card';
      const main = document.createElement('div');
      main.className = 'lab-value-main';
      const name = document.createElement('div');
      name.className = 'lab-value-name';
      name.textContent = item.parameterName || 'Laborvizsgálat';
      const result = document.createElement('strong');
      result.className = 'lab-value-result';
      result.textContent = String(item.valueNumeric ?? item.valueText ?? '—') + (item.unit ? ' ' + item.unit : '');
      main.append(name, result);
      const meta = document.createElement('div');
      meta.className = 'lab-value-meta';
      if (item.referenceRange) {
        const reference = document.createElement('span');
        reference.textContent = 'Referencia: ' + item.referenceRange;
        meta.append(reference);
      }
      const status = getLabValueStatus(item);
      if (status) {
        const flag = document.createElement('span');
        flag.className = 'lab-value-flag is-' + status;
        flag.textContent = status === 'low' ? 'Alacsony' : status === 'high' ? 'Magas' : 'Normál';
        meta.append(flag);
      }
      card.append(main, meta);
      latestLabValuesList.append(card);
    }
    latestLabValuesLoaded = true;
  } catch (error) {
    latestLabValuesError.textContent = error?.message || 'A legutóbbi eredmények betöltése nem sikerült.';
    latestLabValuesError.hidden = false;
  } finally {
    latestLabValuesLoading.hidden = true;
    latestLabValuesLoadingNow = false;
  }
}

document.getElementById('refreshLabValues').addEventListener('click', () => loadLabValues(true));


document.getElementById('pdfPreviewClose').addEventListener('click', closePdfPreview);
document.getElementById('pdfPreviewBackdrop').addEventListener('click', closePdfPreview);
document.getElementById('pdfPreviewFullscreen').addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) await pdfPreview.querySelector('.pdf-preview-panel').requestFullscreen();
    else await document.exitFullscreen();
  } catch (error) {
    showToast('A teljes képernyős mód nem érhető el ebben a böngészőben.');
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !pdfPreview.hidden && !document.fullscreenElement) closePdfPreview();
});


// Profile data is fetched from the authenticated API and is never persisted in browser storage.
    const profileForm = document.getElementById('profileForm');
    const profileStatus = document.getElementById('profileStatus');
    const saveProfileButton = document.getElementById('saveProfileButton');
    const profileDateOfBirth = document.getElementById('profileDateOfBirth');

    // Birth dates must be between 1900-01-01 and today's local date.
    // Compute max at runtime so the allowed latest date advances automatically.
    function updateBirthDateLimits() {
      const now = new Date();
      const today = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0')
      ].join('-');
      profileDateOfBirth.min = '1900-01-01';
      profileDateOfBirth.max = today;
    }

    updateBirthDateLimits();
    const homeGreeting = document.getElementById('homeGreeting');
    let profileLoaded = false;
    let profileLoading = false;
    let profileSaving = false;

    function setProfileStatus(message, state = '') {
      profileStatus.textContent = message;
      profileStatus.dataset.state = state;
    }

    function renderGreeting(profile) {
      const enabled = profile?.greetingEnabled !== false;
      const name = (profile?.preferredName || profile?.firstName || '').trim();
      homeGreeting.textContent = name ? `Szia, ${name}!` : 'Szia!';
      homeGreeting.hidden = !enabled;
    }

    function fillProfile(profile) {
      document.getElementById('profileFirstName').value = profile.firstName || '';
      document.getElementById('profilePreferredName').value = profile.preferredName || '';
      document.getElementById('profileDateOfBirth').value = profile.dateOfBirth || '';
      document.getElementById('profileSex').value = profile.sex || '';
      document.getElementById('profileGreetingEnabled').checked = profile.greetingEnabled !== false;
      renderGreeting(profile);
    }

    async function loadProfile(force = false, bootstrap = null) {
      if (!bootstrap && (profileLoading || (profileLoaded && !force))) return;
      if (typeof window.laborNaploApiRequest !== 'function') {
        setProfileStatus('A biztonságos kapcsolat még nem áll készen. Próbáld újra később.', 'error');
        return;
      }
      profileLoading = true;
      saveProfileButton.disabled = true;
      setProfileStatus('Profil betöltése…');
      try {
        let data = bootstrap;
        if (!data) {
          const response = await window.laborNaploApiRequest('/api/profile', { method: 'GET' });
          data = await response.json();
          if (!response.ok || !data.profile) throw new Error(data.message || 'A profil betöltése nem sikerült.');
        }
        fillProfile(data.profile);
        profileLoaded = true;
        setProfileStatus(data.profileExists ? 'A profilod betöltve.' : 'Még nem adtál meg profiladatokat.');
        saveProfileButton.disabled = false;
      } catch (error) {
        setProfileStatus(error.message || 'A profil jelenleg nem érhető el.', 'error');
        saveProfileButton.disabled = true;
      } finally {
        profileLoading = false;
      }
    }

    profileForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (profileSaving || !profileLoaded || typeof window.laborNaploApiRequest !== 'function') return;
      updateBirthDateLimits();
      if (!profileDateOfBirth.checkValidity()) {
        profileDateOfBirth.reportValidity();
        setProfileStatus('A születési dátum 1900. január 1. és a mai nap közé essen.', 'error');
        return;
      }
      const payload = {
        firstName: document.getElementById('profileFirstName').value,
        preferredName: document.getElementById('profilePreferredName').value,
        dateOfBirth: document.getElementById('profileDateOfBirth').value || null,
        sex: document.getElementById('profileSex').value || null,
        greetingEnabled: document.getElementById('profileGreetingEnabled').checked
      };
      profileSaving = true;
      saveProfileButton.disabled = true;
      saveProfileButton.textContent = 'Mentés…';
      setProfileStatus('Mentés folyamatban…');
      try {
        const response = await window.laborNaploApiRequest('/api/profile', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok || data.saved !== true || !data.profile) throw new Error(data.message || 'A mentés nem sikerült.');
        fillProfile(data.profile);
        setProfileStatus('A profilod sikeresen mentve.', 'success');
        showToast('A profil mentése sikerült.');
      } catch (error) {
        setProfileStatus(error.message || 'A mentés nem sikerült. Próbáld újra.', 'error');
      } finally {
        profileSaving = false;
        saveProfileButton.disabled = false;
        saveProfileButton.textContent = 'Mentés';
      }
    });

    // TAJ data is handled separately from the editable profile fields.
    const tajForm = document.getElementById('tajForm');
    const tajInput = document.getElementById('tajNumberInput');
    const tajStatus = document.getElementById('tajStatus');
    const saveTajButton = document.getElementById('saveTajButton');
    let tajLoaded = false;
    let tajSaving = false;
    let tajChangeCount = 0;

    function setTajStatus(message, state = '') {
      tajStatus.textContent = message;
      tajStatus.dataset.state = state;
    }

    function formatTajInput(value) {
      const digits = value.replace(/\D/g, '').slice(0, 9);
      return digits.replace(/^(\d{3})(\d{0,3})(\d{0,3})$/, (_, a, b, c) =>
        [a, b, c].filter(Boolean).join('-'));
    }

    tajInput.addEventListener('input', () => {
      const position = tajInput.selectionStart;
      tajInput.value = formatTajInput(tajInput.value);
      if (position !== null) tajInput.setSelectionRange(tajInput.value.length, tajInput.value.length);
    });

    async function loadTaj() {
      if (typeof window.laborNaploApiRequest !== 'function') {
        setTajStatus('A biztonságos kapcsolat még nem áll készen.', 'error');
        return;
      }
      saveTajButton.disabled = true;
      setTajStatus('TAJ-adat betöltése…');
      try {
        const response = await window.laborNaploApiRequest('/api/profile/taj', { method: 'GET' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'A TAJ-adat betöltése nem sikerült.');
        tajChangeCount = data.tajChangeCount || 0;
        tajLoaded = true;
        tajInput.value = data.tajNumber
          ? formatTajInput(data.tajNumber)
          : '';
        if (data.tajNumber) {
          setTajStatus(data.tajCanChange
            ? 'A mentett TAJ-szám látható fent. Még egyszer módosíthatod.'
            : 'A mentett TAJ-szám látható fent. A módosítási lehetőség elfogyott.');
        } else {
          setTajStatus('Még nem adtál meg TAJ-számot. Az első mentés után egyszer módosíthatod.');
        }
        tajInput.disabled = !data.tajCanChange && Boolean(data.tajNumber);
        saveTajButton.disabled = !data.tajCanChange;
      } catch (error) {
        setTajStatus(error.message || 'A TAJ-adat jelenleg nem érhető el.', 'error');
      }
    }

    tajForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (tajSaving || !tajLoaded || !tajInput.value.trim()) {
        if (!tajInput.value.trim()) setTajStatus('Add meg a 9 számjegyű TAJ-számot.', 'error');
        return;
      }
      tajSaving = true;
      saveTajButton.disabled = true;
      saveTajButton.textContent = 'Mentés…';
      setTajStatus('Titkosított mentés folyamatban…');
      try {
        const response = await window.laborNaploApiRequest('/api/profile/taj', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tajNumber: tajInput.value })
        });
        const data = await response.json();
        if (!response.ok || data.saved !== true) throw new Error(data.message || 'A TAJ-szám mentése nem sikerült.');
        tajChangeCount = data.tajChangeCount;
        tajInput.value = formatTajInput(data.tajNumber || tajInput.value);
        tajInput.disabled = !data.tajCanChange;
        saveTajButton.disabled = !data.tajCanChange;
        setTajStatus(data.tajCanChange
          ? 'A TAJ-szám mentve. A teljes szám látható a mezőben; még egyszer módosíthatod.'
          : 'A TAJ-szám mentve. A teljes szám látható a mezőben; a módosítási lehetőség elfogyott.', 'success');
        showToast('A TAJ-szám mentése sikerült.');
      } catch (error) {
        setTajStatus(error.message || 'A TAJ-szám mentése nem sikerült.', 'error');
        saveTajButton.disabled = false;
      } finally {
        tajSaving = false;
        saveTajButton.textContent = 'TAJ-szám mentése';
      }
    });

    window.addEventListener('labor-naplo-signed-out', () => {
      labValuesCache = null;
      labValuesRequest = null;
      labFavoritesCache = null;
      labFavoritesRequest = null;
      labFavoritesAvailable = true;
      labFavoritesWarningShown = false;
      latestLabValuesLoaded = false;
      profileLoaded = false;
      tajLoaded = false;
      tajChangeCount = 0;
      tajForm.reset();
      tajInput.disabled = false;
      saveTajButton.disabled = true;
      setTajStatus('');
      profileForm.reset();
      renderGreeting(null);
      saveProfileButton.disabled = true;
      latestLabValuesList.replaceChildren();
      labValuesList.replaceChildren();
      setProfileStatus('');
    });

    window.addEventListener('labor-naplo-authenticated', () => {
      // Reports load independently in the background and never delay the dashboard.
      loadReports(true);
      loadTaj();
      window.LABORNAPLO_AUTH.getBootstrap().then(data => {
        if (!data || !data.profile || !Array.isArray(data.labValues)) {
          throw new Error('A kezdőoldal szerverválasza hiányos.');
        }
        labValuesCache = data.labValues;
        loadProfile(false, data);
        loadLatestLabValues();
      }).catch(error => {
        console.warn('[Leletke bootstrap fallback]', error);
        Promise.allSettled([loadProfile(true), loadLatestLabValues(true)]);
      });
    });
