// Splits streaming markdown into stable blocks plus one active tail block,
// and repairs unclosed inline/code syntax so nothing flashes mid-stream.

export type StreamBlocks = {
  stable: string[];
  active: string;
};

const FENCE = '```';

export function splitBlocks(text: string): StreamBlocks {
  const lines = text.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let insideFence = false;

  for (const line of lines) {
    if (line.trimStart().startsWith(FENCE)) {
      insideFence = !insideFence;
      current.push(line);
      continue;
    }

    if (!insideFence && line.trim() === '') {
      if (current.length > 0) {
        blocks.push(current.join('\n'));
        current = [];
      }
      continue;
    }

    current.push(line);
  }

  if (current.length > 0) {
    const joined = current.join('\n');
    if (insideFence) {
      // Unterminated code fence: keep the whole open block active.
      return { stable: blocks, active: joined };
    }
    // Last block is still growing.
    const active = joined;
    return { stable: blocks, active };
  }

  return { stable: blocks, active: '' };
}

function countOccurrences(text: string, token: string): number {
  let count = 0;
  let index = 0;
  while (true) {
    const next = text.indexOf(token, index);
    if (next === -1) break;
    count += 1;
    index = next + token.length;
  }
  return count;
}

export function repairIncompleteSyntax(text: string): string {
  let repaired = text;

  // Unterminated code fence.
  if (countOccurrences(repaired, FENCE) % 2 === 1) {
    repaired += '\n```';
  }

  // Unterminated bold. Strip fenced code regions before counting.
  const withoutCode = repaired.replace(/```[\s\S]*?```/g, '');
  if (countOccurrences(withoutCode, '**') % 2 === 1) {
    repaired += '**';
  }

  return repaired;
}
