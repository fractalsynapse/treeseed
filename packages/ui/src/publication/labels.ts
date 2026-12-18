const utcDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const utcTime = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', timeZone: 'UTC' });

export function publicationWithdrawalTime(value: string) {
  const instant = new Date(value);
  return `${utcDate.format(instant)} at ${utcTime.format(instant)} UTC`;
}
export function publicationAddress(path: string, externalOrigin?: string) {
  return externalOrigin ? new URL(path, externalOrigin).href : path;
}

export function publicEditionLabel(editionNumber: number | null) {
  return editionNumber === null ? null : `Edition ${editionNumber}`;
}
