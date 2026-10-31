export function validDay(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function shiftDay(day: string, delta: number) {
  if (!validDay(day)) throw new Error("Invalid calendar date.");
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
export function browserDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function stepSummary(
  rows: { date: string; steps: number }[],
  today: string,
) {
  const completed = rows.filter(
    (r) => r.date < today && r.date >= shiftDay(today, -7),
  );
  const byDay = new Map(completed.map((r) => [r.date, r.steps]));
  return {
    from: shiftDay(today, -7),
    through: shiftDay(today, -1),
    recordedDays: byDay.size,
    expectedDays: 7,
    average: byDay.size
      ? Math.round([...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size)
      : null,
  };
}

/** Activity calendar for this single-user app; timestamps remain UTC. */
export function activityToday(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
