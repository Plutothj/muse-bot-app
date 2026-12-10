/** Presentation only: storage keys stay exactly as returned by the server. */
export type ProfileField = {
  key: string;
  label: string;
  ask: string;
  why: string;
  contextual?: boolean;
  group?: string;
  optional?: boolean;
  category?: string;
};

export type ProfileFilled = {
  key: string;
  label: string;
  content: string;
  confidence?: number;
  sourceRef?: string | null;
  updatedAt?: string;
};
export type ProfileResponse = {
  completeness: number;
  settled: boolean;
  fields: ProfileField[];
  filled: ProfileFilled[];
  missing: ProfileField[];
};

function plainLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*+•]\s+|\d+\.\s+)/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

export function cleanMemoryLabel(label: string): string {
  return plainLine(label).replace(/\s*[:：]\s*$/, '').trim();
}

function withoutLabel(line: string, label: string): string | undefined {
  const separator = line.search(/[:：]/);
  if (separator < 0) return undefined;
  if (cleanMemoryLabel(line.slice(0, separator)) !== cleanMemoryLabel(label)) return undefined;
  return line.slice(separator + 1).trim();
}

function readableStructuredValue(source: string, place: boolean): string | undefined {
  const candidate = source.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!candidate.startsWith('{') && !candidate.startsWith('[')) return undefined;
  try {
    const value: unknown = JSON.parse(candidate);
    if (!place && value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      if (typeof record.title === 'string' && typeof record.date === 'string' && ['gregorian', 'lunar', 'unknown'].includes(String(record.calendar)) && ['yearly', 'once'].includes(String(record.repeat))) {
        const calendar = record.calendar === 'gregorian' ? '公历' : record.calendar === 'lunar' ? '农历' : '历法待确认';
        return [record.title, typeof record.person === 'string' ? record.person : '', record.date, calendar, record.repeat === 'yearly' ? '每年' : '单次'].filter(Boolean).join(' · ');
      }
    }
    if (place && value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      const text = (key: string) => typeof record[key] === 'string' ? record[key].trim() : '';
      const name = text('name') || text('label');
      const address = text('address') || text('formattedAddress') || text('formatted_address');
      if (name || address) return [...new Set([name, address].filter(Boolean))].join(' · ');
      const lat = record.lat ?? record.latitude;
      const lng = record.lng ?? record.longitude;
      if (typeof lat === 'number' && typeof lng === 'number') {
        return `纬度 ${lat.toFixed(4)}，经度 ${lng.toFixed(4)}`;
      }
      return '已保存地点，可在常去地点中查看';
    }
    return undefined;
  } catch {
    // Keep prose intact when a note merely starts with a bracket.
    return undefined;
  }
}

export function formatMemoryContent(
  content: string,
  label: string,
  displayContent?: string,
  factKey = '',
): string {
  const source = displayContent?.trim() || content.trim();
  const structured = readableStructuredValue(source, factKey.startsWith('place:'));
  if (structured !== undefined) return structured;
  return source.split(/\r?\n/).map((line) => {
    const plain = plainLine(line);
    return withoutLabel(plain, label) ?? plain;
  }).join('\n').trim();
}

export function formatProfileContent(content: string, label: string): string {
  const lines = content.split(/\r?\n/).map(plainLine);
  // Legacy working memory can contain a whole Markdown block in each slot.
  // Pick only this field's line rather than displaying all the other fields.
  const match = lines.map((line) => withoutLabel(line, label)).find((value) => value !== undefined);
  return match ?? formatMemoryContent(content, label);
}

/**
 * Legacy servers can return wake/sleep fields backed by the same `schedule`
 * key. A display label cannot safely invent a new API key: block mutations on
 * ambiguous keys until the server migrates them to independent storage.
 */
export function presentProfile(profile?: ProfileResponse) {
  const labelsByKey = new Map<string, Set<string>>();
  for (const field of [...(profile?.fields ?? []), ...(profile?.filled ?? []), ...(profile?.missing ?? [])]) {
    const labels = labelsByKey.get(field.key) ?? new Set<string>();
    labels.add(cleanMemoryLabel(field.label));
    labelsByKey.set(field.key, labels);
  }
  const ambiguousKeys = new Set(
    [...labelsByKey].filter(([, labels]) => labels.size > 1).map(([key]) => key),
  );
  const filled = (profile?.filled ?? []).map((item, index) => ({
    ...item,
    label: cleanMemoryLabel(item.label),
    content: formatProfileContent(item.content, item.label),
    group: profile?.fields?.find((field) => field.key === item.key)?.group ?? 'identity',
    category: profile?.fields?.find((field) => field.key === item.key)?.category,
    id: `${item.key}:${item.label}:${index}`,
    editable: !ambiguousKeys.has(item.key),
  })).filter((item) => item.content.length > 0);
  const missing = (profile?.missing ?? []).map((field, index) => ({
    ...field,
    label: cleanMemoryLabel(field.label),
    id: `${field.key}:${field.label}:${index}`,
    editable: !ambiguousKeys.has(field.key),
  }));
  return { filled, missing, ambiguousKeys };
}
