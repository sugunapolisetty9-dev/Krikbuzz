import { MongoClient } from 'mongodb';
import { config } from './config.js';

let client = null;
let db = null;

export async function connectDb(uri = config.mongoUri) {
  if (db) return db;
  client = new MongoClient(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 8000,
  });
  await client.connect();
  db = client.db();

  await Promise.all([
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('balls').createIndex({ matchId: 1, seq: 1 }, { unique: true }),
    db.collection('balls').createIndex({ matchId: 1, cycle: 1, innings: 1, over: 1 }),
    db.collection('predictions').createIndex(
      { matchId: 1, cycle: 1, userId: 1, innings: 1, over: 1 },
      { unique: true }
    ),
    db.collection('predictions').createIndex({ matchId: 1, status: 1, innings: 1, over: 1 }),
    db.collection('chat_messages').createIndex({ matchId: 1, createdAt: -1 }),
  ]);

  return db;
}

export function getDb() {
  if (!db) {
    throw new Error('Database not connected. Call connectDb() first.');
  }
  return db;
}

export function collections() {
  const database = getDb();
  return {
    users: database.collection('users'),
    matches: database.collection('matches'),
    balls: database.collection('balls'),
    predictions: database.collection('predictions'),
    chatMessages: database.collection('chat_messages'),
  };
}

export async function closeDb() {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}
