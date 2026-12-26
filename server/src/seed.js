import bcrypt from 'bcryptjs';
import { collections, connectDb, closeDb } from './db.js';
import { config } from './config.js';
import { ensureDemoMatch } from './services/matchService.js';

export async function seedDefaults() {
  const { users } = collections();
  const existingAdmin = await users.findOne({ email: config.adminEmail });
  if (!existingAdmin) {
    const passwordHash = await bcrypt.hash(config.adminPassword, 10);
    await users.insertOne({
      email: config.adminEmail,
      name: config.adminName,
      passwordHash,
      role: 'admin',
      createdAt: new Date(),
    });
  } else if (existingAdmin.role !== 'admin') {
    await users.updateOne({ _id: existingAdmin._id }, { $set: { role: 'admin' } });
  }

  await ensureDemoMatch();
}

// Run directly via `npm run seed`
const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectRun) {
  connectDb()
    .then(() => seedDefaults())
    .then(() => {
      console.log('Seeded admin user and demo match successfully.');
      return closeDb();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
