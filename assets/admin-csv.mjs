// Quote every cell and keep spreadsheet programs from treating text as formulas.
export function csvCell(value) {
  let text = String(value ?? '');
  if (typeof value !== 'number' && (/^[\r\n\t]/.test(text) || /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text))) {
    text = "'" + text;
  }
  return '"' + text.replaceAll('"', '""') + '"';
}
export function makeCsv(headers, records) {
  return [headers, ...records].map(row => {
    if (row.length !== headers.length) throw new RangeError('CSV column count mismatch');
    return row.map(csvCell).join(',');
  }).join('\r\n') + '\r\n';
}
export function idBatches(ids, size = 75) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('Invalid batch size');
  const unique = [...new Set(ids)];
  return Array.from({length: Math.ceil(unique.length / size)}, (_, i) => unique.slice(i * size, (i + 1) * size));
}
