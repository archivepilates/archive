const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

type DutyDay = { weekday: typeof WEEKDAYS[number]; name: string; role: string; color: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const validLabel = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max && value.trim() === value &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);

export function parseCleaningDutyRoster(value: unknown): DutyDay[] | undefined {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.days) || value.days.length !== WEEKDAYS.length) {
    return undefined;
  }
  const days: DutyDay[] = [];
  for (const [index, weekday] of WEEKDAYS.entries()) {
    const day: unknown = value.days[index];
    if (!isRecord(day) || day.weekday !== weekday || !validLabel(day.name, 40) || !validLabel(day.role, 24) ||
      typeof day.color !== "string" || !/^#[0-9a-f]{6}$/i.test(day.color)) return undefined;
    days.push({ weekday, name: day.name, role: day.role, color: day.color });
  }
  return days;
}

export async function readCleaningDutyRoster(
  date: string, today: string, load: () => Promise<unknown>,
): Promise<DutyDay[] | undefined> {
  if (date !== today) return undefined;
  try {
    return parseCleaningDutyRoster(await load());
  } catch {
    // A roster outage must not block cleaning records or expose configuration details.
    return undefined;
  }
}
