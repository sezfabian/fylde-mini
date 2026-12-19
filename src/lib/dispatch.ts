const londonTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/**
 * Return the UK calendar date ("YYYY-MM-DD") on which an order that our
 * prescriber approved at `approvedAt` will be dispatched by the pharmacy.
 *
 * Rules:
 *  - The pharmacy dispatches Monday to Friday only.
 *  - Orders approved BEFORE 12:00 (midday) UK time on a dispatch day go out
 *    the same day. At 12:00 or later, they go out on the next dispatch day.
 *  - `closures` lists extra closed dates ("YYYY-MM-DD", UK dates), e.g. bank
 *    holidays and Christmas. A closed date is never a dispatch day.
 *  - "UK time" means Europe/London, so remember GMT in winter and BST
 *    (GMT+1) in summer. The server itself runs in UTC.
 *
 * You may not add new npm dependencies for this part.
 */
export function nextDispatchDate(
  approvedAt: Date,
  closures: string[] = [],
): string {
  const { year, month, day, hour } = Object.fromEntries(
    londonTime.formatToParts(approvedAt).map(({ type, value }) => [type, value]),
  );

  // Use UTC midnight to advance UK calendar dates without DST or server offsets.
  const candidate = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number(hour) >= 12) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }

  const closed = new Set(closures);
  while (true) {
    const weekday = candidate.getUTCDay();
    const date = candidate.toISOString().slice(0, 10);
    if (weekday >= 1 && weekday <= 5 && !closed.has(date)) return date;
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
}
