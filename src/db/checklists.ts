import { getDb, serializeWrite } from './schema';

/**
 * Local shopping checklists.
 *
 * Device-local on purpose: the list is something the phone reads at the
 * supermarket, and it stays useful offline. The cloud copy is the chat message
 * that created it.
 */
export type ChecklistItem = {
  id: string;
  text: string;
  done: boolean;
};

export type Checklist = {
  id: string;
  title: string;
  items: ChecklistItem[];
  createdAt: string;
  updatedAt: string;
};

type Row = {
  id: string;
  title: string;
  items_json: string;
  created_at: string;
  updated_at: string;
};

function fromRow(row: Row): Checklist {
  let items: ChecklistItem[] = [];
  try {
    const parsed = JSON.parse(row.items_json) as unknown;
    if (Array.isArray(parsed)) items = parsed as ChecklistItem[];
  } catch {
    items = [];
  }
  return {
    id: row.id,
    title: row.title,
    items,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function saveChecklist(input: {
  title: string;
  items: string[];
}): Promise<Checklist> {
  return serializeWrite(async () => {
    const db = await getDb();
    const now = new Date().toISOString();
    const checklist: Checklist = {
      id: `list-${Date.now()}`,
      title: input.title,
      items: input.items.map((text, index) => ({
        id: `item-${index + 1}`,
        text,
        done: false,
      })),
      createdAt: now,
      updatedAt: now,
    };
    await db.runAsync(
      'INSERT INTO checklists (id, title, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      checklist.id,
      checklist.title,
      JSON.stringify(checklist.items),
      checklist.createdAt,
      checklist.updatedAt,
    );
    return checklist;
  });
}

export async function listChecklists(limit = 20): Promise<Checklist[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM checklists ORDER BY updated_at DESC LIMIT ?',
    limit,
  );
  return rows.map(fromRow);
}

export async function toggleChecklistItem(
  checklistId: string,
  itemId: string,
): Promise<Checklist | null> {
  return serializeWrite(async () => {
    const db = await getDb();
    const rows = await db.getAllAsync<Row>('SELECT * FROM checklists WHERE id = ?', checklistId);
    const row = rows[0];
    if (!row) return null;
    const checklist = fromRow(row);
    const items = checklist.items.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item,
    );
    const updatedAt = new Date().toISOString();
    await db.runAsync(
      'UPDATE checklists SET items_json = ?, updated_at = ? WHERE id = ?',
      JSON.stringify(items),
      updatedAt,
      checklistId,
    );
    return { ...checklist, items, updatedAt };
  });
}
