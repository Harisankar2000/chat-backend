import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { FirestoreMessageStore } from '../src/repositories/firestore/messageStore';

/**
 * Lightweight mock of Firestore API surface to verify FirestoreMessageStore's
 * query ordering, FieldPath read receipts, lastSeen updates, and transaction guards.
 */
function createMockFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  let autoId = 0;

  const makeSnap = (path: string) => {
    const data = docs.get(path);
    const id = path.split('/').pop() ?? '';
    return {
      id,
      exists: data !== undefined,
      data: () => (data ? { ...data } : undefined)
    };
  };

  const makeDocRef = (path: string): unknown => ({
    id: path.split('/').pop() ?? '',
    path,
    async set(data: Record<string, unknown>) {
      const normalized: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(data)) {
        if (k === 'createdAt') {
          normalized[k] = Timestamp.fromMillis(Date.now() + autoId * 10);
        } else if (k === 'readBy' && typeof v === 'object' && v !== null) {
          const rb: Record<string, Timestamp> = {};
          for (const rk of Object.keys(v as Record<string, unknown>)) {
            rb[rk] = Timestamp.now();
          }
          normalized[k] = rb;
        } else {
          normalized[k] = v;
        }
      }
      docs.set(path, normalized);
    },
    async get() {
      return makeSnap(path);
    },
    collection(sub: string) {
      return makeCollectionRef(`${path}/${sub}`);
    }
  });

  const makeCollectionRef = (colPath: string): unknown => ({
    doc(id?: string) {
      const docId = id ?? `msg-${++autoId}`;
      return makeDocRef(`${colPath}/${docId}`);
    },
    orderBy(field: string, direction: 'asc' | 'desc') {
      let limitCount = 50;
      let cursorId: string | null = null;
      const queryObj = {
        limit(n: number) {
          limitCount = n;
          return queryObj;
        },
        startAfter(snap: { id: string }) {
          cursorId = snap.id;
          return queryObj;
        },
        async get() {
          const prefix = `${colPath}/`;
          let entries = [...docs.entries()]
            .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
            .map(([k, v]) => ({ id: k.slice(prefix.length), data: v }));

          entries.sort((a, b) => {
            const ta = (a.data[field] as Timestamp).toMillis();
            const tb = (b.data[field] as Timestamp).toMillis();
            return direction === 'desc' ? tb - ta : ta - tb;
          });

          if (cursorId) {
            const idx = entries.findIndex((e) => e.id === cursorId);
            if (idx !== -1) {
              entries = entries.slice(idx + 1);
            }
          }

          return {
            docs: entries.slice(0, limitCount).map((e) => ({
              id: e.id,
              exists: true,
              data: () => ({ ...e.data })
            }))
          };
        }
      };
      return queryObj;
    },
    async get() {
      const prefix = `${colPath}/`;
      const entries = [...docs.entries()]
        .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
        .map(([k, v]) => ({
          id: k.slice(prefix.length),
          exists: true,
          data: () => ({ ...v })
        }));
      return { docs: entries };
    }
  });

  const firestore = {
    collection(name: string) {
      return makeCollectionRef(name);
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        async get(docRef: { path: string }) {
          return makeSnap(docRef.path);
        },
        set(docRef: { path: string }, data: Record<string, unknown>) {
          docs.set(docRef.path, { ...data });
        },
        update(
          docRef: { path: string },
          fieldOrObj: unknown,
          maybeVal?: unknown
        ) {
          const existing = docs.get(docRef.path) ?? {};
          if (maybeVal !== undefined && fieldOrObj instanceof FieldPath) {
            const rawSegments = (
              fieldOrObj as unknown as { segments: string[] }
            ).segments;
            const [root, key] = rawSegments;
            if (root === 'readBy' && key) {
              const prevReadBy = (existing.readBy as Record<string, unknown> | undefined) ?? {};
              existing.readBy = { ...prevReadBy, [key]: maybeVal };
            }
          } else if (typeof fieldOrObj === 'object' && fieldOrObj !== null) {
            Object.assign(existing, fieldOrObj);
          }
          docs.set(docRef.path, existing);
        }
      };
      return fn(tx);
    }
  };

  return firestore as unknown as ConstructorParameters<typeof FirestoreMessageStore>[0];
}

describe('FirestoreMessageStore unit tests', () => {
  it('persists messages, reverses desc window for asc ordering, updates readBy & lastSeen, and enforces sender checks', async () => {
    const store = new FirestoreMessageStore(createMockFirestore());

    const m1 = await store.sendMessage('chat-1', 'alice', 'First');
    const m2 = await store.sendMessage('chat-1', 'bob', 'Second');
    const m3 = await store.sendMessage('chat-1', 'alice', 'Third');

    const ascMessages = await store.getMessages('chat-1', {
      limit: 2,
      order: 'asc'
    });
    expect(ascMessages.map((m) => m.text)).toEqual(['Second', 'Third']);

    const descMessages = await store.getMessages('chat-1', {
      limit: 2,
      order: 'desc'
    });
    expect(descMessages.map((m) => m.text)).toEqual(['Third', 'Second']);

    const receipt = await store.markMessageRead('chat-1', m3.id, 'bob');
    expect(receipt.userId).toBe('bob');

    const fetched = await store.getMessageById('chat-1', m3.id);
    expect(fetched?.readBy).toHaveProperty('bob');

    const lastSeen = await store.updateLastSeen('chat-1', 'bob', m2.id);
    expect(lastSeen.messageId).toBe(m2.id);

    const allLastSeen = await store.getLastSeen('chat-1');
    expect(allLastSeen).toHaveLength(1);

    await expect(
      store.editMessage('chat-1', m1.id, 'bob', 'Unauthorized')
    ).rejects.toThrow(/Only the message sender/);

    const edited = await store.editMessage('chat-1', m1.id, 'alice', 'Edited');
    expect(edited.isEdited).toBe(true);
    expect(edited.text).toBe('Edited');

    const deleted = await store.deleteMessage('chat-1', m1.id, 'alice');
    expect(deleted.isDeleted).toBe(true);
    expect(deleted.text).toBe('');
  });
});
