import {
  FieldPath,
  FieldValue,
  type Firestore,
  Timestamp
} from 'firebase-admin/firestore';
import type {
  LastSeenRecord,
  Message,
  ReadReceiptMap,
  ReadReceiptResult
} from '../../types/domain';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../../utils/errors';
import type { GetMessagesOptions, IMessageStore } from '../interfaces';

interface FirestoreMessageDoc {
  chatId: string;
  senderId: string;
  text: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  isEdited: boolean;
  isDeleted: boolean;
  deletedAt: Timestamp | null;
  readBy?: Record<string, Timestamp>;
}

interface FirestoreLastSeenDoc {
  chatId: string;
  userId: string;
  messageId: string;
  seenAt: Timestamp | null;
}

function timestampToIso(ts: Timestamp | null | undefined): string | null {
  if (!ts) {
    return null;
  }
  return ts.toDate().toISOString();
}

function mapReadBy(raw: Record<string, Timestamp> | undefined): ReadReceiptMap {
  if (!raw) {
    return {};
  }
  const mapped: ReadReceiptMap = {};
  for (const [userId, ts] of Object.entries(raw)) {
    const iso = timestampToIso(ts);
    if (iso) {
      mapped[userId] = iso;
    }
  }
  return mapped;
}

function mapMessageDoc(id: string, data: FirestoreMessageDoc): Message {
  return {
    id,
    chatId: data.chatId,
    senderId: data.senderId,
    text: data.text,
    createdAt: timestampToIso(data.createdAt) ?? new Date().toISOString(),
    updatedAt: timestampToIso(data.updatedAt),
    isEdited: data.isEdited,
    isDeleted: data.isDeleted,
    deletedAt: timestampToIso(data.deletedAt),
    readBy: mapReadBy(data.readBy)
  };
}

export class FirestoreMessageStore implements IMessageStore {
  constructor(private readonly db: Firestore) {}

  private messagesCollection(chatId: string) {
    return this.db.collection('chats').doc(chatId).collection('messages');
  }

  private lastSeenCollection(chatId: string) {
    return this.db.collection('chats').doc(chatId).collection('lastSeen');
  }

  async sendMessage(
    chatId: string,
    senderId: string,
    text: string
  ): Promise<Message> {
    const messagesRef = this.messagesCollection(chatId);
    const docRef = messagesRef.doc();

    await docRef.set({
      chatId,
      senderId,
      text,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: null,
      isEdited: false,
      isDeleted: false,
      deletedAt: null,
      readBy: {
        [senderId]: FieldValue.serverTimestamp()
      }
    });

    const snapshot = await docRef.get();
    const data = snapshot.data() as FirestoreMessageDoc | undefined;
    if (!data) {
      throw new Error('Failed to retrieve persisted Firestore message');
    }

    return mapMessageDoc(snapshot.id, data);
  }

  async getMessages(
    chatId: string,
    options: GetMessagesOptions
  ): Promise<Message[]> {
    const messagesRef = this.messagesCollection(chatId);

    // Fetch latest N messages ordered descending when ascending order is requested,
    // then reverse in memory so callers get the most recent window in chronological order.
    let query = messagesRef.orderBy('createdAt', 'desc').limit(options.limit);

    if (options.beforeMessageId) {
      const cursorSnap = await messagesRef.doc(options.beforeMessageId).get();
      if (!cursorSnap.exists) {
        throw new NotFoundError(
          `Cursor message ${options.beforeMessageId} not found in chat ${chatId}`
        );
      }
      query = query.startAfter(cursorSnap);
    }

    const snapshot = await query.get();
    const messages = snapshot.docs.map((doc) =>
      mapMessageDoc(doc.id, doc.data() as FirestoreMessageDoc)
    );

    if (options.order === 'asc') {
      messages.reverse();
    }

    return messages;
  }

  async getMessageById(
    chatId: string,
    messageId: string
  ): Promise<Message | null> {
    const snap = await this.messagesCollection(chatId).doc(messageId).get();
    if (!snap.exists) {
      return null;
    }
    return mapMessageDoc(snap.id, snap.data() as FirestoreMessageDoc);
  }

  async markMessageRead(
    chatId: string,
    messageId: string,
    userId: string
  ): Promise<ReadReceiptResult> {
    const docRef = this.messagesCollection(chatId).doc(messageId);
    const readAt = Timestamp.now();

    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new NotFoundError(
          `Message ${messageId} not found in chat ${chatId}`
        );
      }
      tx.update(docRef, new FieldPath('readBy', userId), readAt);
    });

    return {
      chatId,
      messageId,
      userId,
      readAt: readAt.toDate().toISOString()
    };
  }

  async updateLastSeen(
    chatId: string,
    userId: string,
    messageId: string
  ): Promise<LastSeenRecord> {
    const messageRef = this.messagesCollection(chatId).doc(messageId);
    const lastSeenRef = this.lastSeenCollection(chatId).doc(userId);
    const seenAt = Timestamp.now();

    await this.db.runTransaction(async (tx) => {
      const messageSnap = await tx.get(messageRef);
      if (!messageSnap.exists) {
        throw new NotFoundError(
          `Message ${messageId} not found in chat ${chatId}`
        );
      }

      tx.set(lastSeenRef, {
        chatId,
        userId,
        messageId,
        seenAt
      });
    });

    return {
      chatId,
      userId,
      messageId,
      seenAt: seenAt.toDate().toISOString()
    };
  }

  async getLastSeen(chatId: string): Promise<LastSeenRecord[]> {
    const snap = await this.lastSeenCollection(chatId).get();
    return snap.docs.map((doc) => {
      const data = doc.data() as FirestoreLastSeenDoc;
      return {
        chatId: data.chatId,
        userId: data.userId,
        messageId: data.messageId,
        seenAt: timestampToIso(data.seenAt) ?? new Date().toISOString()
      };
    });
  }

  async editMessage(
    chatId: string,
    messageId: string,
    senderId: string,
    text: string
  ): Promise<Message> {
    const docRef = this.messagesCollection(chatId).doc(messageId);

    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new NotFoundError(
          `Message ${messageId} not found in chat ${chatId}`
        );
      }
      const data = snap.data() as FirestoreMessageDoc;
      if (data.senderId !== senderId) {
        throw new ForbiddenError('Only the message sender can edit this message');
      }
      if (data.isDeleted) {
        throw new BadRequestError('Cannot edit a deleted message');
      }

      tx.update(docRef, {
        text,
        isEdited: true,
        updatedAt: Timestamp.now()
      });
    });

    const updatedSnap = await docRef.get();
    return mapMessageDoc(
      updatedSnap.id,
      updatedSnap.data() as FirestoreMessageDoc
    );
  }

  async deleteMessage(
    chatId: string,
    messageId: string,
    senderId: string
  ): Promise<Message> {
    const docRef = this.messagesCollection(chatId).doc(messageId);

    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new NotFoundError(
          `Message ${messageId} not found in chat ${chatId}`
        );
      }
      const data = snap.data() as FirestoreMessageDoc;
      if (data.senderId !== senderId) {
        throw new ForbiddenError(
          'Only the message sender can delete this message'
        );
      }
      if (data.isDeleted) {
        return;
      }

      tx.update(docRef, {
        text: '',
        isDeleted: true,
        deletedAt: Timestamp.now()
      });
    });

    const updatedSnap = await docRef.get();
    return mapMessageDoc(
      updatedSnap.id,
      updatedSnap.data() as FirestoreMessageDoc
    );
  }
}
