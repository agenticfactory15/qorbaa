// Mobile pickers (iOS, Android) grey out files whose extension has no known MIME type, and «.ged» has none. So the file
// inputs take any file and the choice is checked here, after it is made (owner's report: he had to rename his file to .txt).
const ALLOWED = ['ged', 'txt', 'xlsx', 'csv'];

/** An Arabic message when the chosen file cannot be an import file, otherwise null. The server still reads and checks the content. */
export function importFileProblem(file: { name: string; size: number }): string | null {
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot + 1).trim().toLowerCase() : '';
  if (!ALLOWED.includes(ext)) return 'هذا الملف غير مدعوم. اختر ملف شجرة بصيغة ‎.ged‎، أو جدول Excel بصيغة ‎.xlsx‎ أو ‎.csv‎.';
  if (file.size === 0) return 'الملف فارغ. اختر ملفًا آخر.';
  return null;
}
