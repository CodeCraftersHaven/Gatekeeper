export type Holiday = "new-year" | "valentines" | "easter" | "halloween" | "thanksgiving" | "christmas";

export const holidayIcons: Record<Holiday, readonly string[]> = {
  "new-year": ["✨", "🎉", "🎆"],
  valentines: ["💌", "💖", "🌹"],
  easter: ["🌷", "🐣", "🥚"],
  halloween: ["🎃", "👻", "🦇"],
  thanksgiving: ["🍂", "🍁", "🌽"],
  christmas: ["🎄", "❄️", "🎁"],
};

function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function holidayDates(year: number): Array<[Holiday, Date]> {
  const novemberFirst = new Date(year, 10, 1).getDay();
  const thanksgiving = 1 + ((4 - novemberFirst + 7) % 7) + 21;
  return [
    ["new-year", new Date(year, 0, 1)],
    ["valentines", new Date(year, 1, 14)],
    ["easter", easterSunday(year)],
    ["halloween", new Date(year, 9, 31)],
    ["thanksgiving", new Date(year, 10, thanksgiving)],
    ["christmas", new Date(year, 11, 25)],
  ];
}

function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function getHoliday(date: Date): Holiday | null {
  const today = calendarDay(date);
  for (const year of [date.getFullYear(), date.getFullYear() + 1]) {
    for (const [holiday, holidayDate] of holidayDates(year)) {
      const daysUntil = calendarDay(holidayDate) - today;
      if (daysUntil >= 0 && daysUntil <= 6) return holiday;
    }
  }
  return null;
}
