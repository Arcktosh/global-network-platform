import { Content } from './results.js';
// Formula-safe CSV cells. Exact signed numeric strings are valid financial quantities.
export function csvCell(value: unknown) {
  let s = String(value ?? '');
  if ((/^[\s]*[=+\-@]/.test(s) && !/^[-]?\d+(\.\d+)?$/.test(s)) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export function csvReport(name: string, headers: string[], rows: unknown[][]) {
  const data = [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return new Content('text/csv; charset=utf-8', data, name.endsWith('.csv') ? name : name + '.csv');
}
