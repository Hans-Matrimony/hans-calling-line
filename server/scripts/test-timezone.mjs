// Integration-test oracle: use the platform's named-zone offset, including seasonal DST.
// The production resolver uses calendar components rather than this offset-label API.
export function expectedUtcOffset(timezone, at = new Date()) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(at).find(part => part.type === 'timeZoneName').value;
  if (label === 'GMT') return 0;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(label);
  if (!match) throw new Error('Unexpected timezone offset: ' + label);
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) + Number(match[3]) / 60);
}
