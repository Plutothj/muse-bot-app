// RFC 6901 JSON Pointer helpers used by the A2UI data model.

function unescapeToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function parsePointer(pointer: string): string[] {
  if (pointer === '' || pointer === '/') return [];
  if (!pointer.startsWith('/')) {
    throw new Error(`Invalid JSON Pointer: ${pointer}`);
  }
  return pointer.split('/').slice(1).map(unescapeToken);
}

export function getByPointer<T = unknown>(obj: unknown, pointer: string): T | undefined {
  const tokens = parsePointer(pointer);
  let current: any = obj;
  for (const token of tokens) {
    if (current == null) return undefined;
    current = current[token];
  }
  return current as T;
}

export function setByPointer(obj: unknown, pointer: string, value: unknown): unknown {
  const tokens = parsePointer(pointer);
  if (tokens.length === 0) return value;

  const root: any = obj == null ? {} : structuredClone(obj);
  let current: any = root;

  for (let index = 0; index < tokens.length - 1; index += 1) {
    const token = tokens[index];
    const nextToken = tokens[index + 1];
    if (current[token] == null || typeof current[token] !== 'object') {
      current[token] = /^\d+$/.test(nextToken) ? [] : {};
    }
    current = current[token];
  }

  current[tokens[tokens.length - 1]] = value;
  return root;
}

export function resolveBinding<T = unknown>(
  dataModel: unknown,
  binding:
    | { path?: string; literalString?: string; literalNumber?: number; literalBoolean?: boolean }
    | undefined,
): T | undefined {
  if (!binding) return undefined;
  if (binding.path !== undefined) return getByPointer<T>(dataModel, binding.path);
  if (binding.literalString !== undefined) return binding.literalString as unknown as T;
  if (binding.literalNumber !== undefined) return binding.literalNumber as unknown as T;
  if (binding.literalBoolean !== undefined) return binding.literalBoolean as unknown as T;
  return undefined;
}
