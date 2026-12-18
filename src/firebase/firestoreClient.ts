import fs from 'node:fs';
import path from 'node:path';
import {
  type App,
  type ServiceAccount,
  applicationDefault,
  cert,
  getApps,
  initializeApp
} from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import { env } from '../config/env';

function resolveServiceAccount(): ServiceAccount | null {
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount;
  }

  if (env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    const resolved = path.resolve(env.FIREBASE_SERVICE_ACCOUNT_PATH);
    const raw = fs.readFileSync(resolved, 'utf8');
    return JSON.parse(raw) as ServiceAccount;
  }

  return null;
}

export function getFirebaseApp(): App {
  const existing = getApps()[0];
  if (existing) {
    return existing;
  }

  if (env.FIRESTORE_EMULATOR_HOST) {
    return initializeApp({
      projectId: env.FIREBASE_PROJECT_ID
    });
  }

  const serviceAccount = resolveServiceAccount();
  if (serviceAccount) {
    return initializeApp({
      credential: cert(serviceAccount),
      projectId: serviceAccount.projectId ?? env.FIREBASE_PROJECT_ID
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    projectId: env.FIREBASE_PROJECT_ID
  });
}

export function createFirestoreClient(): Firestore {
  const app = getFirebaseApp();
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  return db;
}
