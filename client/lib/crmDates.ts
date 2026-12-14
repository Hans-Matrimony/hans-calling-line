/** CRM MySQL values are UTC; also accept normal ISO timestamps from JSON. */
export function parseCrmDate(value: string | null | undefined): Date | null {
  if (!value || typeof value !== 'string') return null;
  const text=value.trim();
  if (!text) return null;
  const date=new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(text)?text:text.replace(' ','T')+'Z');
  return Number.isFinite(date.getTime())?date:null;
}

export function formatCrmDate(value: string | null | undefined, options?: Intl.DateTimeFormatOptions): string {
  const date=parseCrmDate(value);
  return date?date.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',...options}):'Date unavailable';
}
