/**
 * What an object says so far while its JSON is still being written: the values that are there, with the last
 * text cut where it stops. Undefined while there is nothing to read yet.
 */
export function objectSoFar(json: string): Record<string, unknown> | undefined {
  const open: string[] = [];
  let inText = false;
  let escaped = false;
  // Where the last value that is whole ends, and what closes the object there.
  let whole = '';
  for (let i = 0; i < json.length; i++) {
    const c = json[i] ?? '';
    if (inText) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inText = false;
      continue;
    }
    if (c === '"') inText = true;
    else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') open.pop();
    else if (c === ',') whole = json.slice(0, i) + open.toReversed().join('');
  }
  const closing = open.toReversed().join('');
  const text = inText ? `${json.replace(/\\(u[0-9a-fA-F]{0,3})?$/, '')}"` : json;
  return parsed(text + closing) ?? parsed(whole);
}

function parsed(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
