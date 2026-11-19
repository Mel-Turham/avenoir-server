const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const dateFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

export const zonedDate = (instant: Date, timeZone: string) =>
  dateFormatter(timeZone).format(instant);

export const shiftDate = (isoDate: string, days: number) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export const weekday = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).getUTCDay();

const offsetMinutes = (instant: Date, timeZone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - instant.getTime()) / MINUTE);
};

export const zonedMidnight = (isoDate: string, timeZone: string) => {
  const guess = Date.parse(`${isoDate}T00:00:00Z`);
  const first = guess - offsetMinutes(new Date(guess), timeZone) * MINUTE;
  return new Date(guess - offsetMinutes(new Date(first), timeZone) * MINUTE);
};

export const zonedWeek = (now: Date, timeZone: string, weekStartsOn: number) => {
  const today = zonedDate(now, timeZone);
  const startDate = shiftDate(today, -((weekday(today) - weekStartsOn + 7) % 7));
  const days = Array.from({ length: 7 }, (_, index) => shiftDate(startDate, index));
  return {
    today,
    days,
    start: zonedMidnight(startDate, timeZone),
    end: zonedMidnight(shiftDate(startDate, 7), timeZone),
  };
};

export { DAY };
