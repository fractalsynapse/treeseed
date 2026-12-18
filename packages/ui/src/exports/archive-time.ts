const archiveDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/New_York' });
const archiveClock = new Intl.DateTimeFormat('en-US', { timeStyle: 'short', timeZone: 'America/New_York' });
export function formatArchiveTime(value: string, separator = ' at ') {
  const recorded = new Date(value);
  return archiveDay.format(recorded) + separator + archiveClock.format(recorded).replace('AM', 'a.m.').replace('PM', 'p.m.') + ' ET';
}

export function formatArchiveDate(value: string) {
  return archiveDay.format(new Date(value));
}
