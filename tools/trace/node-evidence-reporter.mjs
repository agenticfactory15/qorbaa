// Node's event stream keeps file identity and marks disabled tests explicitly.
export default async function* reporter(events) {
  const results = [];
  for await (const { type, data } of events) {
    if (!['test:pass','test:fail'].includes(type) || data.details?.type === 'suite') continue;
    const status = data.skip || data.todo ? 'skipped' : type === 'test:pass' ? 'passed' : 'failed';
    results.push({ file:data.file, title:data.name, status });
  }
  yield JSON.stringify(results);
}
