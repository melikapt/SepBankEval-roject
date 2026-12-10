export function bindUtcDate(
  parameters: Record<string, string | null>,
  name: string,
  date: Date | null,
): () => string {
  // SQL Server converts the UTC text without interpreting the process time zone.
  parameters[name] = date?.toISOString() ?? null;
  return () => `CONVERT(datetime2(3), :${name}, 127)`;
}
