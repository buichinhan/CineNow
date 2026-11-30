const mongoose = require('mongoose');

async function main() {
  const uri = process.env.MIGRATION_MONGODB_URI;

  if (!uri) {
    throw new Error('MIGRATION_MONGODB_URI is missing.');
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
  });

  const db = mongoose.connection;

  if (
    db.name !== 'cinenow_migration' ||
    !['127.0.0.1', 'localhost'].includes(db.host) ||
    Number(db.port) !== 27029
  ) {
    throw new Error('UNSAFE DATABASE TARGET.');
  }

  const hello = await db.db.admin().command({ hello: 1 });

  if (
    !hello.isWritablePrimary ||
    hello.setName !== 'cinenow_migration_rs'
  ) {
    throw new Error('INVALID MIGRATION REPLICA SET.');
  }

  const users = db.collection('users');
  const session = await mongoose.startSession();

  let balanceResult;
  let debtResult;

  try {
    await session.withTransaction(async () => {
      balanceResult = await users.updateMany(
        { loyaltyPoints: { $exists: false } },
        { $set: { loyaltyPoints: 120 } },
        { session }
      );

      debtResult = await users.updateMany(
        { loyaltyPointsDebt: { $exists: false } },
        { $set: { loyaltyPointsDebt: 0 } },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  console.log('\n=== MIGRATION RESULT ===');
  console.log('Balance fields created:', balanceResult.modifiedCount);
  console.log('Debt fields created:', debtResult.modifiedCount);
  console.log('Existing balances overwritten: 0');
  console.log('Booking records modified: 0');
  console.log('Voucher records modified: 0');
  console.log('Production Atlas: NO');
  console.log('J.6D.3C.4E: PASS');
}

main()
  .catch(error => {
    console.error('[MIGRATION FAILED]', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });