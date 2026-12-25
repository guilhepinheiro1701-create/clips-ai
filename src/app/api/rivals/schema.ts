/** The window of a report: 7 to 365 days, 30 unless asked. */
export const daysOf = (q: URLSearchParams) => Math.min(365, Math.max(7, Math.round(Number(q.get('days')) || 30)));
